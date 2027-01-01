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
    stop: jest.fn(async (cause?: string) => {
      calls.push(cause ? `stop:${cause}` : 'stop');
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
    onPlaybackSuperseded: jest.fn(m => calls.push(`superseded:${m.id}`)),
    onMessageHeld: jest.fn(m => calls.push(`held-signal:${m.id}`)),
    onHeldMessageIdsChange: jest.fn(ids => calls.push(`held:${ids.join(',')}`)),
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
    expect(h.deps.stop).toHaveBeenCalledWith('hangup');
    expect(h.deps.onPlaybackEnd).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a' }),
      'stopped',
    );
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(c => c[0].id)).toEqual([
      'a',
    ]);
  });

  it('threads an explicit stop cause through the disable path', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.enqueue(message('a'));
    await flush();

    h.player.setEnabled(false, 'left');
    await flush();

    expect(h.deps.stop).toHaveBeenCalledTimes(1);
    expect(h.deps.stop).toHaveBeenCalledWith('left');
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

  it('holds a reply while speech is suppressed, signals the moment once, and does not promote at speech-stop', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.setSpeechSuppressed(true);

    h.player.enqueue(message('held'));
    h.player.enqueue(message('held'));
    await flush();

    expect(h.deps.fetchAudio).not.toHaveBeenCalled();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();
    expect(h.deps.resume).not.toHaveBeenCalled();
    expect(h.deps.onHeldMessageIdsChange).toHaveBeenLastCalledWith(['held']);
    expect(h.deps.onMessageHeld).toHaveBeenCalledTimes(1);
    expect(h.deps.onMessageHeld).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'held' }),
    );

    h.player.setSpeechSuppressed(false);
    await flush();

    expect(h.deps.fetchAudio).not.toHaveBeenCalled();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();
    expect(h.deps.resume).not.toHaveBeenCalled();
    expect(h.deps.onHeldMessageIdsChange).toHaveBeenLastCalledWith(['held']);
    expect(h.player.getHeldMessageIds()).toEqual(['held']);
    expect(h.deps.onPlaybackSuperseded).not.toHaveBeenCalled();
  });

  it('suspends for an external interruption without releasing held replies and resumes without playing anything by itself', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.setSpeechSuppressed(true);
    h.player.enqueue(message('held'));
    await flush();
    expect(h.player.getHeldMessageIds()).toEqual(['held']);

    h.player.suspendForInterruption();
    h.player.resumeAfterInterruption();
    await flush();

    expect(h.deps.fetchAudio).not.toHaveBeenCalled();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();
    expect(h.deps.resume).not.toHaveBeenCalled();
    expect(h.player.getHeldMessageIds()).toEqual(['held']);
    expect(h.player.isSpeechSuppressed()).toBe(false);

    // A later reply can play normally; the held reply stays held.
    h.player.enqueue(message('later'));
    await flush();
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'later',
    ]);
    expect(h.player.getHeldMessageIds()).toEqual(['held']);
  });

  it('sends no done for held replies when a later reply starts playing', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.setSpeechSuppressed(true);

    h.player.enqueue(message('held-a'));
    h.player.enqueue(message('held-b'));
    await flush();

    h.player.setSpeechSuppressed(false);
    await flush();
    expect(h.deps.fetchAudio).not.toHaveBeenCalled();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();
    expect(h.deps.resume).not.toHaveBeenCalled();
    expect(h.deps.onPlaybackSuperseded).not.toHaveBeenCalled();

    h.player.enqueue(message('later'));
    await flush();

    expect((h.deps.fetchAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'later',
    ]);
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'later',
    ]);
    expect(h.deps.resume).toHaveBeenCalledTimes(1);
    expect(h.deps.onPlaybackSuperseded).not.toHaveBeenCalled();
    expect(h.deps.onHeldMessageIdsChange).toHaveBeenLastCalledWith([
      'held-a',
      'held-b',
    ]);
    expect(h.player.getHeldMessageIds()).toEqual(['held-a', 'held-b']);
    expect(h.deps.onPlaybackStart).toHaveBeenCalledTimes(1);
    expect(h.deps.onPlaybackStart).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'later' }),
    );
  });

  it('leaves the playback under way untouched by speech-start and holds the next reply', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.enqueue(message('a'));
    await flush();
    expect(h.deps.resume).toHaveBeenCalledTimes(1);

    h.player.setSpeechSuppressed(true);
    expect(h.deps.stop).not.toHaveBeenCalled();
    expect(h.deps.onPlaybackEnd).not.toHaveBeenCalled();

    h.player.enqueue(message('b'));
    await flush();
    expect(h.deps.loadAudio).toHaveBeenCalledTimes(1);
    expect(h.deps.fetchAudio).toHaveBeenCalledTimes(1);

    // The active reply finishes while the user is still speaking: the held
    // reply does not start until speech-stop (and even then it stays held).
    h.emit(stateEvent('a', false, 'ended'));
    await flush();
    expect(h.deps.onPlaybackEnd).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a' }),
      'ended',
    );
    expect(h.deps.loadAudio).toHaveBeenCalledTimes(1);

    h.player.setSpeechSuppressed(false);
    await flush();
    expect(h.deps.loadAudio).toHaveBeenCalledTimes(1);
    expect(h.player.getHeldMessageIds()).toEqual(['b']);

    // A later reply starts playing; the held one gets no done and stays held.
    h.player.enqueue(message('c'));
    await flush();
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'a',
      'c',
    ]);
    expect(h.deps.resume).toHaveBeenCalledTimes(2);
    expect(h.deps.onPlaybackSuperseded).not.toHaveBeenCalled();
    expect(h.player.getHeldMessageIds()).toEqual(['b']);
  });

  it('releases a short false transition in arrival order without superseding anything', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.setSpeechSuppressed(true);

    h.player.enqueue(message('a'));
    h.player.enqueue(message('b'));
    await flush();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();
    expect(h.deps.onMessageHeld).toHaveBeenCalledTimes(2);

    h.player.setSpeechSuppressed(false, { shortTransition: true });
    await flush();

    expect(h.deps.onPlaybackSuperseded).not.toHaveBeenCalled();
    expect(h.player.getHeldMessageIds()).toEqual([]);
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'a',
    ]);

    h.emit(stateEvent('a', false, 'ended'));
    await flush();
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('plays the named held reply in full when released by TTS_PLAY_HELD', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.setSpeechSuppressed(true);
    h.player.enqueue(message('held'));
    await flush();

    h.player.setSpeechSuppressed(false);
    await flush();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();

    expect(h.player.playHeld('missing')).toBe(false);
    expect(h.player.playHeld('held')).toBe(true);
    await flush();

    expect((h.deps.fetchAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'held',
    ]);
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'held',
    ]);
    expect(h.deps.resume).toHaveBeenCalledTimes(1);
    expect(h.deps.onPlaybackStart).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'held' }),
    );
    expect(h.deps.onPlaybackSuperseded).not.toHaveBeenCalled();
    expect(h.player.getHeldMessageIds()).toEqual([]);
    expect(h.player.playHeld('held')).toBe(false);

    h.emit(stateEvent('held', false, 'ended'));
    await flush();
    expect(h.deps.onPlaybackEnd).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'held' }),
      'ended',
    );
  });

  it('plays only the named reply from several held ones without signalling the rest', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.setSpeechSuppressed(true);
    h.player.enqueue(message('held-a'));
    h.player.enqueue(message('held-b'));
    h.player.enqueue(message('held-c'));
    await flush();
    h.player.setSpeechSuppressed(false);
    await flush();

    expect(h.player.playHeld('held-b')).toBe(true);
    await flush();

    expect((h.deps.fetchAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'held-b',
    ]);
    expect((h.deps.loadAudio as jest.Mock).mock.calls.map(call => call[0].id)).toEqual([
      'held-b',
    ]);
    expect(h.deps.resume).toHaveBeenCalledTimes(1);
    expect(h.deps.onPlaybackStart).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'held-b' }),
    );
    expect(h.deps.onPlaybackSuperseded).not.toHaveBeenCalled();
    expect(h.player.getHeldMessageIds()).toEqual(['held-a', 'held-c']);
    expect(h.deps.onHeldMessageIdsChange).toHaveBeenLastCalledWith([
      'held-a',
      'held-c',
    ]);
  });

  it('does not release or hide a held reply on an unrelated playback event', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.setSpeechSuppressed(true);
    h.player.enqueue(message('held'));
    await flush();
    h.player.setSpeechSuppressed(false);
    await flush();
    expect(h.player.getHeldMessageIds()).toEqual(['held']);

    h.emit({
      kind: 'loaded',
      playing: false,
      reason: 'loaded',
      messageId: 'held',
      entityId: 'char-entity',
      drivesAvatar: true,
      durationSeconds: 1.5,
      at: 0,
    });
    await flush();

    expect(h.player.getHeldMessageIds()).toEqual(['held']);
    expect(h.deps.onPlaybackSuperseded).not.toHaveBeenCalled();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();
    expect(h.deps.resume).not.toHaveBeenCalled();
  });

  it('releases nothing late when call mode is left while a reply is held', async () => {
    const h = harness();
    h.player.setEnabled(true);
    h.player.setSpeechSuppressed(true);
    h.player.enqueue(message('held'));
    await flush();
    expect(h.deps.fetchAudio).not.toHaveBeenCalled();
    expect(h.deps.onMessageHeld).toHaveBeenCalledTimes(1);

    h.player.setEnabled(false);
    await flush();

    expect(h.deps.fetchAudio).not.toHaveBeenCalled();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();
    expect(h.deps.resume).not.toHaveBeenCalled();
    expect(h.deps.onPlaybackSuperseded).not.toHaveBeenCalled();
    expect(h.player.getHeldMessageIds()).toEqual([]);

    // A late release and a re-enable must not resurrect the cleared held reply.
    h.player.setSpeechSuppressed(false);
    h.player.setEnabled(true);
    await flush();
    expect(h.deps.fetchAudio).not.toHaveBeenCalled();
    expect(h.deps.loadAudio).not.toHaveBeenCalled();
    expect(h.deps.resume).not.toHaveBeenCalled();
  });
});
