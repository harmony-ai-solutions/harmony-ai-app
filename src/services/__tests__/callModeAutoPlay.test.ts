/**
 * Call-mode auto-play queue: enabled only in call mode, one at a time, queued in
 * order, failures skip to the next queued utterance.
 */

import type { AudioPlaybackEvent } from '../AudioPlayer';
import {
  CallModeAutoPlayer,
  type AutoPlayMessage,
  type CallModeAutoPlayerDeps,
} from '../callModeAutoPlay';

const message = (id: string): AutoPlayMessage => ({
  id,
  sender_entity_id: 'char-entity',
  audio_data: null,
  audio_mime_type: 'audio/wav',
  content: `text-${id}`,
  message_type: 'combined',
});

function stateEvent(
  messageId: string,
  playing: boolean,
  reason: AudioPlaybackEvent['reason'],
): AudioPlaybackEvent {
  return {
    kind: 'state',
    playing,
    reason,
    messageId,
    entityId: 'char-entity',
    drivesAvatar: true,
    durationSeconds: 1.5,
    at: 0,
  };
}

async function flush() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

function harness(overrides: Partial<CallModeAutoPlayerDeps> = {}) {
  let listener: ((event: AudioPlaybackEvent) => void) | null = null;
  const calls: string[] = [];
  const deps: CallModeAutoPlayerDeps = {
    fetchAudio: jest.fn(async (m: AutoPlayMessage) => {
      calls.push(`fetch:${m.id}`);
      return `bytes-${m.id}`;
    }),
    isMessageLoaded: jest.fn(() => false),
    loadAudio: jest.fn(async (m: AutoPlayMessage) => {
      calls.push(`load:${m.id}`);
    }),
    resume: jest.fn(async () => {
      calls.push('resume');
    }),
    stop: jest.fn(async () => {
      calls.push('stop');
    }),
    subscribePlayback: jest.fn((l: (event: AudioPlaybackEvent) => void) => {
      listener = l;
      return () => {
        listener = null;
      };
    }),
    onActiveMessageChange: jest.fn(id => {
      calls.push(`active:${id ?? 'null'}`);
    }),
    onPlaybackStart: jest.fn(m => calls.push(`start:${m.id}`)),
    onPlaybackEnd: jest.fn((m, reason) => calls.push(`end:${m.id}:${reason}`)),
    ...overrides,
  };
  const player = new CallModeAutoPlayer(deps);
  return {
    player,
    deps,
    calls,
    emit: (event: AudioPlaybackEvent) => listener?.(event),
    unsubscribed: () => listener === null,
  };
}

describe('CallModeAutoPlayer', () => {
  it('does nothing while call mode is not enabled', async () => {
    const h = harness();
    h.player.enqueue(message('a'));
    await flush();

    expect(h.deps.fetchAudio).not.toHaveBeenCalled();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();
    expect(h.deps.resume).not.toHaveBeenCalled();
  });

  it('plays one utterance at a time, then the queued next in arrival order', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.enqueue(message('a'));
    h.player.enqueue(message('b'));
    await flush();

    expect(h.calls).toEqual([
      'fetch:a',
      'load:a',
      'resume',
      'active:a',
      'start:a',
    ]);
    expect((h.deps.loadAudio as jest.Mock).mock.calls[0][0].id).toBe('a');

    h.player.enqueue(message('a')); // duplicate ignored while active
    h.emit(stateEvent('a', false, 'ended'));
    await flush();

    expect(h.calls.slice(5)).toEqual([
      'active:null',
      'end:a:ended',
      'fetch:b',
      'load:b',
      'resume',
      'active:b',
      'start:b',
    ]);

    h.emit(stateEvent('b', false, 'ended'));
    await flush();
    expect(h.calls.slice(12)).toEqual(['active:null', 'end:b:ended']);
    expect(h.deps.resume).toHaveBeenCalledTimes(2);
  });

  it('ignores the load-time reset stopped event, so a second reply arriving mid-playback waits in order', async () => {
    const h = harness();
    // AudioPlayer.loadAudioForMessage claims the message id before
    // TrackPlayer.reset(), which emits a `stopped` state for the loading
    // message before resume.
    (h.deps.loadAudio as jest.Mock).mockImplementation(async (m: AutoPlayMessage) => {
      h.calls.push(`load:${m.id}`);
      h.emit(stateEvent(m.id, false, 'stopped'));
    });

    h.player.setEnabled(true);
    h.player.enqueue(message('a'));
    await flush();

    expect(h.calls).toEqual([
      'fetch:a',
      'load:a',
      'resume',
      'active:a',
      'start:a',
    ]);

    // The second reply arrives while a is playing: it must wait.
    h.player.enqueue(message('b'));
    await flush();
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(c => c[0].id)).toEqual(['a']);
    expect(h.deps.resume).toHaveBeenCalledTimes(1);

    h.emit(stateEvent('a', false, 'ended'));
    await flush();
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(c => c[0].id)).toEqual([
      'a',
      'b',
    ]);
    expect(h.deps.resume).toHaveBeenCalledTimes(2);
    expect(h.calls.slice(-3)).toEqual(['resume', 'active:b', 'start:b']);
  });

  it('skips a failed fetch and plays the next queued utterance', async () => {
    const fetchAudio = jest.fn(async (m: AutoPlayMessage) => {
      if (m.id === 'a') throw new Error('offline');
      return `bytes-${m.id}`;
    });
    const h = harness({ fetchAudio });
    h.player.setEnabled(true);
    h.player.enqueue(message('a'));
    h.player.enqueue(message('b'));
    await flush();

    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(c => c[0].id)).toEqual([
      'b',
    ]);
    expect(h.deps.resume).toHaveBeenCalledTimes(1);
  });

  it('drops the queue and stops the active auto-play when call mode is left', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.enqueue(message('a'));
    h.player.enqueue(message('b'));
    await flush();

    h.player.setEnabled(false);
    await flush();

    expect(h.deps.stop).toHaveBeenCalledTimes(1);
    expect(h.deps.onPlaybackEnd).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a' }),
      'stopped',
    );
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(c => c[0].id)).toEqual([
      'a',
    ]);
  });

  it('lets an external tap steal the player: drops the auto queue', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.enqueue(message('a'));
    h.player.enqueue(message('b'));
    await flush();

    h.emit({
      kind: 'loaded',
      playing: false,
      reason: 'loaded',
      messageId: 'tapped-message',
      entityId: 'char-entity',
      drivesAvatar: true,
      durationSeconds: 1,
      at: 0,
    });
    await flush();

    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(c => c[0].id)).toEqual([
      'a',
    ]);
    expect(h.deps.resume).toHaveBeenCalledTimes(1);
  });

  it('dispose unsubscribes playback events', () => {
    const h = harness();
    expect(h.unsubscribed()).toBe(false);
    h.player.dispose();
    expect(h.unsubscribed()).toBe(true);
  });
});
