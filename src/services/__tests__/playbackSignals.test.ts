/**
 * Playback signal mapping/reporting: partner utterance playback start and end
 * reach the engine once each; pauses and non-avatar audio do not.
 */

import type { AudioPlaybackEvent } from '../AudioPlayer';
import {
  buildPlaybackInterruptedSignal,
  createPlaybackSignalReporter,
  playbackCutSignalForEvent,
  playbackSignalForEvent,
} from '../playbackSignals';

function event(over: Partial<AudioPlaybackEvent> = {}): AudioPlaybackEvent {
  return {
    kind: 'state',
    playing: true,
    reason: 'playing',
    messageId: 'm1',
    entityId: 'char-entity',
    drivesAvatar: true,
    durationSeconds: 2,
    at: 100,
    ...over,
  };
}

describe('playback signals', () => {
  it('maps partner playback start and genuine ends only', () => {
    expect(playbackSignalForEvent(event())).toBe('started');
    expect(playbackSignalForEvent(event({ playing: false, reason: 'ended' }))).toBe('done');
    expect(playbackSignalForEvent(event({ playing: false, reason: 'stopped' }))).toBe('done');
    expect(playbackSignalForEvent(event({ playing: false, reason: 'error' }))).toBe('done');
    expect(playbackSignalForEvent(event({ playing: false, reason: 'paused' }))).toBeNull();
    expect(playbackSignalForEvent(event({ drivesAvatar: false }))).toBeNull();
    expect(playbackSignalForEvent(event({ messageId: null }))).toBeNull();
    expect(
      playbackSignalForEvent(event({ kind: 'loaded', playing: false, reason: 'loaded' })),
    ).toBeNull();
  });

  it('reports start once and done once, surviving promise rejections', async () => {
    const send = jest.fn().mockRejectedValue(new Error('socket closed'));
    const onError = jest.fn();
    const reporter = createPlaybackSignalReporter({ send, onError });

    expect(reporter.handle(event())).toBe('started');
    expect(reporter.handle(event())).toBeNull(); // duplicate playing tick
    expect(send).toHaveBeenCalledTimes(1);

    expect(reporter.handle(event({ playing: false, reason: 'paused' }))).toBeNull();
    expect(reporter.handle(event({ playing: true, reason: 'playing' }))).toBeNull();

    expect(reporter.handle(event({ playing: false, reason: 'ended' }))).toBe('done');
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map(call => call[0])).toEqual(['started', 'done']);
    await Promise.resolve();
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('ignores a stopped event emitted by the load-time reset before playback starts', () => {
    const send = jest.fn();
    const reporter = createPlaybackSignalReporter({ send });

    expect(
      reporter.handle(event({ playing: false, reason: 'stopped' })),
    ).toBeNull();
    expect(send).not.toHaveBeenCalled();

    expect(reporter.handle(event())).toBe('started');
    expect(reporter.handle(event({ playing: false, reason: 'stopped' }))).toBe('done');
    expect(send.mock.calls.map(call => call[0])).toEqual(['started', 'done']);
  });

  it('builds interrupted payloads for held and cut with rounded played_ms', () => {
    expect(buildPlaybackInterruptedSignal('m1', 'char-entity', 'held')).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 0,
      state: 'held',
    });
    expect(buildPlaybackInterruptedSignal('m1', 'char-entity', 'cut', 1234.6)).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 1235,
      state: 'cut',
    });
    expect(buildPlaybackInterruptedSignal('m1', 'char-entity', 'cut', -5)).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 0,
      state: 'cut',
    });
    expect(buildPlaybackInterruptedSignal('', 'char-entity', 'cut', 100)).toBeNull();
    expect(buildPlaybackInterruptedSignal('m1', '', 'cut', 100)).toBeNull();
  });

  it('builds the cut signal from a stopped partner playback event at the player position', () => {
    expect(
      playbackCutSignalForEvent(
        event({ playing: false, reason: 'stopped' }),
        2.345,
      ),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 2345,
      state: 'cut',
    });
    expect(
      playbackCutSignalForEvent(
        event({ playing: false, reason: 'stopped' }),
        2.345,
        'user-entity',
      ),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 2345,
      state: 'cut',
      participant_id: 'user-entity',
    });
    expect(
      playbackCutSignalForEvent(event({ playing: false, reason: 'ended' }), 2),
    ).toBeNull();
    expect(
      playbackCutSignalForEvent(event({ playing: true, reason: 'playing' }), 2),
    ).toBeNull();
    expect(
      playbackCutSignalForEvent(
        event({ playing: false, reason: 'stopped', drivesAvatar: false }),
        2,
      ),
    ).toBeNull();
    expect(
      playbackCutSignalForEvent(
        event({ playing: false, reason: 'stopped', messageId: null }),
        2,
      ),
    ).toBeNull();
  });

  it('builds held, unheard and cut payloads with participant_id', () => {
    expect(
      buildPlaybackInterruptedSignal('m1', 'char-entity', 'held', 0, 'user-entity'),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 0,
      state: 'held',
      participant_id: 'user-entity',
    });
    expect(
      buildPlaybackInterruptedSignal('m1', 'char-entity', 'unheard', 0, 'user-entity'),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 0,
      state: 'unheard',
      participant_id: 'user-entity',
    });
    expect(
      buildPlaybackInterruptedSignal('m1', 'char-entity', 'cut', 50, 'user-entity'),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 50,
      state: 'cut',
      participant_id: 'user-entity',
    });
  });

  it('adds cause to cut payloads only, never to held or unheard', () => {
    expect(
      buildPlaybackInterruptedSignal(
        'm1',
        'char-entity',
        'cut',
        50,
        'user-entity',
        'hangup',
      ),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 50,
      state: 'cut',
      participant_id: 'user-entity',
      cause: 'hangup',
    });
    expect(
      buildPlaybackInterruptedSignal(
        'm1',
        'char-entity',
        'held',
        0,
        'user-entity',
        'hangup',
      ),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 0,
      state: 'held',
      participant_id: 'user-entity',
    });
    expect(
      buildPlaybackInterruptedSignal(
        'm1',
        'char-entity',
        'unheard',
        0,
        'user-entity',
        'left',
      ),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 0,
      state: 'unheard',
      participant_id: 'user-entity',
    });
    expect(
      playbackCutSignalForEvent(
        event({ playing: false, reason: 'stopped', cause: 'replaced' }),
        2.345,
      ),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 2345,
      state: 'cut',
      cause: 'replaced',
    });
    expect(
      playbackCutSignalForEvent(
        event({ playing: false, reason: 'stopped' }),
        2,
        'user-entity',
        'left',
      ),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 2000,
      state: 'cut',
      participant_id: 'user-entity',
      cause: 'left',
    });
    expect(
      buildPlaybackInterruptedSignal(
        'm1',
        'char-entity',
        'cut',
        100,
        'user-entity',
        'interruption',
      ),
    ).toEqual({
      message_id: 'm1',
      entity_id: 'char-entity',
      played_ms: 100,
      state: 'cut',
      participant_id: 'user-entity',
      cause: 'interruption',
    });
  });

  it('passes the cut cause through the reporter from event or getCutCause', async () => {
    const send = jest.fn();
    const sendCut = jest.fn();
    const reporter = createPlaybackSignalReporter({
      send,
      sendCut,
      getParticipantId: () => 'user-entity',
      getCutCause: e => (e.messageId === 'm2' ? 'other' : e.cause),
    });

    expect(reporter.handle(event({ messageId: 'm1' }))).toBe('started');
    expect(
      reporter.handle(
        event({
          messageId: 'm1',
          playing: false,
          reason: 'stopped',
          positionSeconds: 1,
          cause: 'hangup',
        }),
      ),
    ).toBe('done');
    await Promise.resolve();
    expect(sendCut).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message_id: 'm1',
        state: 'cut',
        cause: 'hangup',
      }),
      expect.anything(),
    );

    expect(reporter.handle(event({ messageId: 'm2' }))).toBe('started');
    expect(
      reporter.handle(
        event({
          messageId: 'm2',
          playing: false,
          reason: 'stopped',
          positionSeconds: 0,
          cause: 'left',
        }),
      ),
    ).toBe('done');
    await Promise.resolve();
    expect(sendCut).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message_id: 'm2',
        state: 'cut',
        cause: 'other',
      }),
      expect.anything(),
    );
  });

  it('sends only one cut when a stopped event repeats for the same message', async () => {
    const send = jest.fn();
    const sendCut = jest.fn();
    const reporter = createPlaybackSignalReporter({
      send,
      sendCut,
      getParticipantId: () => 'user-entity',
    });

    expect(reporter.handle(event({ messageId: 'm1' }))).toBe('started');
    const stopped = event({
      messageId: 'm1',
      playing: false,
      reason: 'stopped',
      positionSeconds: 1.25,
      cause: 'hangup',
    });
    expect(reporter.handle(stopped)).toBe('done');
    expect(reporter.handle(stopped)).toBeNull();
    await Promise.resolve();

    expect(sendCut).toHaveBeenCalledTimes(1);
    expect(sendCut).toHaveBeenCalledWith(
      expect.objectContaining({
        message_id: 'm1',
        state: 'cut',
        cause: 'hangup',
      }),
      expect.anything(),
    );
    expect(send.mock.calls.map(call => call[0])).toEqual(['started', 'done']);
  });

  it('reports cut on an active stopped track but not on a natural end or a pause', async () => {
    const send = jest.fn();
    const sendCut = jest.fn();
    const reporter = createPlaybackSignalReporter({
      send,
      sendCut,
      getParticipantId: () => 'user-entity',
    });

    expect(reporter.handle(event())).toBe('started');
    expect(reporter.handle(event({ playing: false, reason: 'paused' }))).toBeNull();
    expect(sendCut).not.toHaveBeenCalled();

    // Resume is not a second start; the paused track is still active.
    expect(reporter.handle(event({ playing: true, reason: 'playing' }))).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);

    expect(
      reporter.handle(
        event({ playing: false, reason: 'ended', positionSeconds: 2 }),
      ),
    ).toBe('done');
    expect(sendCut).not.toHaveBeenCalled();

    // A new started track stops at its position: cut with participant_id.
    expect(reporter.handle(event({ messageId: 'm2' }))).toBe('started');
    expect(
      reporter.handle(
        event({
          messageId: 'm2',
          playing: false,
          reason: 'stopped',
          positionSeconds: 0,
        }),
      ),
    ).toBe('done');
    expect(sendCut).toHaveBeenCalledTimes(1);
    expect(sendCut).toHaveBeenCalledWith(
      {
        message_id: 'm2',
        entity_id: 'char-entity',
        played_ms: 0,
        state: 'cut',
        participant_id: 'user-entity',
      },
      expect.objectContaining({ reason: 'stopped', messageId: 'm2' }),
    );

    // Pause then stop: still active, cut at the position.
    expect(reporter.handle(event({ messageId: 'm3' }))).toBe('started');
    expect(
      reporter.handle(event({ messageId: 'm3', playing: false, reason: 'paused' })),
    ).toBeNull();
    expect(
      reporter.handle(
        event({
          messageId: 'm3',
          playing: false,
          reason: 'stopped',
          positionSeconds: 1.5,
        }),
      ),
    ).toBe('done');
    expect(sendCut).toHaveBeenCalledTimes(2);
    expect(sendCut).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message_id: 'm3',
        played_ms: 1500,
        state: 'cut',
        participant_id: 'user-entity',
      }),
      expect.anything(),
    );
  });

  it('ignores a stopped event for a track that never started and falls back to player position', async () => {
    const send = jest.fn();
    const sendCut = jest.fn();
    const getPositionSeconds = jest.fn().mockResolvedValue(1.234);
    const reporter = createPlaybackSignalReporter({
      send,
      sendCut,
      getParticipantId: () => 'user-entity',
      getPositionSeconds,
    });

    // Load-time reset stopped before started: no done, no cut.
    expect(
      reporter.handle(event({ playing: false, reason: 'stopped', positionSeconds: 0 })),
    ).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(sendCut).not.toHaveBeenCalled();

    expect(reporter.handle(event())).toBe('started');
    expect(
      reporter.handle(event({ playing: false, reason: 'stopped' })),
    ).toBe('done');
    await Promise.resolve();
    expect(getPositionSeconds).toHaveBeenCalledTimes(1);
    expect(sendCut).toHaveBeenCalledWith(
      expect.objectContaining({
        message_id: 'm1',
        played_ms: 1234,
        state: 'cut',
        participant_id: 'user-entity',
      }),
      expect.anything(),
    );
  });
});
