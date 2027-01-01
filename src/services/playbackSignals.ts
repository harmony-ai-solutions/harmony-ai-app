/**
 * Playback signal mapping for chat playback.
 *
 * Only a track that belongs to the partner's voice (`drivesAvatar`) and has a
 * message id signals the engine. Start is reported once per utterance; a
 * genuine end (ended / stopped / error) is reported as done. Paused is an
 * interruption, not an end, so a resume does not duplicate the start.
 */

import type { AudioPlaybackEvent } from './AudioPlayer';

export type PlaybackSignal = 'started' | 'done';

export type PlaybackInterruptionState = 'held' | 'cut';

export interface PlaybackInterruptedPayload {
  message_id: string;
  entity_id: string;
  played_ms: number;
  state: PlaybackInterruptionState;
}

/**
 * Build the `TTS_PLAYBACK_INTERRUPTED` payload.
 *
 * `held` is sent when a reply is held unplayed at 0 ms; `cut` is sent when a
 * playing reply is stopped at the player's current position. `played_ms` is
 * rounded to whole milliseconds and never negative.
 */
export function buildPlaybackInterruptedSignal(
  messageId: string | null | undefined,
  entityId: string | null | undefined,
  state: PlaybackInterruptionState,
  playedMs: number = 0,
): PlaybackInterruptedPayload | null {
  if (!messageId || !entityId) return null;
  const safeMs = Number.isFinite(playedMs) ? Math.max(0, Math.round(playedMs)) : 0;
  return {
    message_id: messageId,
    entity_id: entityId,
    played_ms: safeMs,
    state,
  };
}

/**
 * Cut-signal builder: a playing partner reply stopped at the player's current
 * position (seconds). Wired for the echo decision; nothing calls it yet.
 */
export function playbackCutSignalForEvent(
  event: AudioPlaybackEvent,
  positionSeconds: number,
): PlaybackInterruptedPayload | null {
  if (!event || event.kind !== 'state' || event.playing) return null;
  if (event.reason !== 'stopped' || event.drivesAvatar !== true) return null;
  if (!event.messageId || !event.entityId) return null;
  const playedMs = Number.isFinite(positionSeconds) ? positionSeconds * 1000 : 0;
  return buildPlaybackInterruptedSignal(
    event.messageId,
    event.entityId,
    'cut',
    playedMs,
  );
}

export function playbackSignalForEvent(event: AudioPlaybackEvent): PlaybackSignal | null {
  if (!event || event.kind !== 'state') return null;
  if (!event.messageId || event.drivesAvatar !== true) return null;
  if (event.playing) return 'started';
  if (event.reason === 'ended' || event.reason === 'stopped' || event.reason === 'error') {
    return 'done';
  }
  return null;
}

export interface PlaybackSignalReporterOptions {
  send: (signal: PlaybackSignal, event: AudioPlaybackEvent) => Promise<void> | void;
  onError?: (error: unknown) => void;
}

export interface PlaybackSignalReporter {
  handle(event: AudioPlaybackEvent): PlaybackSignal | null;
  reset(): void;
}

export function createPlaybackSignalReporter(
  options: PlaybackSignalReporterOptions,
): PlaybackSignalReporter {
  let activeMessageId: string | null = null;

  const send = (signal: PlaybackSignal, event: AudioPlaybackEvent): void => {
    try {
      const result = options.send(signal, event);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(error => options.onError?.(error));
      }
    } catch (error) {
      options.onError?.(error);
    }
  };

  return {
    handle(event: AudioPlaybackEvent): PlaybackSignal | null {
      const signal = playbackSignalForEvent(event);
      if (!signal) return null;

      if (signal === 'started') {
        if (activeMessageId === event.messageId) return null;
        activeMessageId = event.messageId;
        send(signal, event);
        return signal;
      }

      // Ignore end states for a track that never started (for example the
      // `stopped` event TrackPlayer.reset() emits while loading a message).
      if (activeMessageId !== event.messageId) return null;
      activeMessageId = null;
      send(signal, event);
      return signal;
    },
    reset(): void {
      activeMessageId = null;
    },
  };
}
