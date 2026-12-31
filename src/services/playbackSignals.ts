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
