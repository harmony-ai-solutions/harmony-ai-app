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
});
