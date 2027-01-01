/**
 * Playback signal mapping for chat playback.
 *
 * Only a track that belongs to the partner's voice (`drivesAvatar`) and has a
 * message id signals the engine. Start is reported once per utterance; a
 * genuine end (ended / stopped / error) is reported as done. Paused is an
 * interruption, not an end, so a resume does not duplicate the start.
 *
 * A stopped partner playback that had started also reports `cut` at the
 * player's current position (2-5). Natural ends and pauses never report cut;
 * a pause followed by a stop does (the track is still active until stop).
 * A cut also carries an optional `cause` (`hangup` / `left` / `replaced` /
 * `interruption` / `other`) so the engine can word its cut marker; held and
 * unheard stay unchanged and never carry a cause.
 */

import type { AudioPlaybackEvent } from './AudioPlayer';

export type PlaybackSignal = 'started' | 'done';

export type PlaybackInterruptionState = 'held' | 'cut' | 'unheard';

export type PlaybackInterruptionCause =
  | 'hangup'
  | 'left'
  | 'replaced'
  | 'interruption'
  | 'other';

const PLAYBACK_INTERRUPTION_CAUSES: ReadonlySet<string> = new Set([
  'hangup',
  'left',
  'replaced',
  'interruption',
  'other',
]);

export interface PlaybackInterruptedPayload {
  message_id: string;
  entity_id: string;
  played_ms: number;
  state: PlaybackInterruptionState;
  /** D358: the participant on whose side the playback is reported. */
  participant_id?: string;
  /** Cut only: why playback stopped; absent on held/unheard or when unknown. */
  cause?: PlaybackInterruptionCause;
}

/**
 * Build the `TTS_PLAYBACK_INTERRUPTED` payload.
 *
 * `held` is sent when a reply is held unplayed at 0 ms; `cut` is sent when a
 * playing reply is stopped at the player's current position; `unheard` is
 * sent before the user's next turn for a reply that was never started.
 * `played_ms` is rounded to whole milliseconds and never negative.
 * `participant_id` is included whenever the caller supplies it (the app's own
 * entity id for the user in the interaction — D358). `cause` is attached
 * only for a cut and only when it is one of the four known causes; held
 * and unheard payloads never carry it.
 */
export function buildPlaybackInterruptedSignal(
  messageId: string | null | undefined,
  entityId: string | null | undefined,
  state: PlaybackInterruptionState,
  playedMs: number = 0,
  participantId?: string | null,
  cause?: PlaybackInterruptionCause | null,
): PlaybackInterruptedPayload | null {
  if (!messageId || !entityId) return null;
  const safeMs = Number.isFinite(playedMs) ? Math.max(0, Math.round(playedMs)) : 0;
  const payload: PlaybackInterruptedPayload = {
    message_id: messageId,
    entity_id: entityId,
    played_ms: safeMs,
    state,
  };
  if (typeof participantId === 'string' && participantId.length > 0) {
    payload.participant_id = participantId;
  }
  if (
    state === 'cut' &&
    typeof cause === 'string' &&
    PLAYBACK_INTERRUPTION_CAUSES.has(cause)
  ) {
    payload.cause = cause as PlaybackInterruptionCause;
  }
  return payload;
}

/**
 * Cut-signal builder: a playing partner reply stopped at the player's current
 * position (seconds). A paused reply that is later stopped is still active
 * and yields a cut at its position; a stop at zero yields 0 ms.
 */
export function playbackCutSignalForEvent(
  event: AudioPlaybackEvent,
  positionSeconds: number,
  participantId?: string | null,
  cause?: PlaybackInterruptionCause | null,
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
    participantId,
    cause ?? event.cause ?? null,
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
  /** Optional: additionally send the cut signal when an active track stops. */
  sendCut?: (
    payload: PlaybackInterruptedPayload,
    event: AudioPlaybackEvent,
  ) => Promise<void> | void;
  /** D358 participant id placed in the cut payload. */
  getParticipantId?: () => string | null | undefined;
  /** Cut cause override/fallback; the stopped event's own cause is used otherwise. */
  getCutCause?: (
    event: AudioPlaybackEvent,
  ) => PlaybackInterruptionCause | null | undefined;
  /** Position (seconds) fallback when the stopped event carries none. */
  getPositionSeconds?: (event: AudioPlaybackEvent) => number | Promise<number>;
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
  let lastStoppedMessageId: string | null = null;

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

  const reportCut = (event: AudioPlaybackEvent): void => {
    if (!options.sendCut) return;
    const participantId = options.getParticipantId?.() ?? undefined;
    const start = async (): Promise<void> => {
      let positionSeconds = event.positionSeconds;
      if (typeof positionSeconds !== 'number' || !Number.isFinite(positionSeconds)) {
        const fallback = options.getPositionSeconds
          ? await options.getPositionSeconds(event)
          : 0;
        positionSeconds = typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : 0;
      }
      const cause = options.getCutCause?.(event) ?? event.cause ?? null;
      const payload = playbackCutSignalForEvent(
        event,
        positionSeconds,
        participantId,
        cause,
      );
      if (!payload) return;
      await options.sendCut?.(payload, event);
    };
    try {
      const result = start();
      result.catch(error => options.onError?.(error));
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
        lastStoppedMessageId = null;
        send(signal, event);
        return signal;
      }

      // A stopped event that follows another stopped event for the same
      // message in the same leaving/stop sequence must not yield a second cut.
      if (
        event.reason === 'stopped' &&
        !!event.messageId &&
        lastStoppedMessageId === event.messageId
      ) {
        return null;
      }
      // Ignore end states for a track that never started (for example the
      // `stopped` event TrackPlayer.reset() emits while loading a message).
      if (activeMessageId !== event.messageId) return null;
      activeMessageId = null;
      if (event.reason === 'stopped') {
        lastStoppedMessageId = event.messageId ?? null;
      }
      send(signal, event);
      // A stop of an active started partner track is a cut at its position;
      // natural ends (`ended`) and pauses never enter this branch.
      if (event.reason === 'stopped') {
        reportCut(event);
      }
      return signal;
    },
    reset(): void {
      activeMessageId = null;
      lastStoppedMessageId = null;
    },
  };
}
