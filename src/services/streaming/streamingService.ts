/**
 * streamingService — reusable live audio streaming orchestrator
 * (persona-modules 5-2).
 *
 * ## Engine PULL protocol (verified in engine `modules/stt.go` + VNGE
 *    `speech_to_text.py` — do not invent events)
 *
 *  1. client → engine  `STT_START_LISTEN`  `{auto_vad, result_mode, channels,
 *     bit_depth, sample_rate}` (`result_mode` = "return" | "process").
 *  2. engine → client  `STT_FETCH_MICROPHONE` (status SUCCESS) with
 *     `{start_byte, bytes_count}` — sequential, fixed time-sliced ranges; the
 *     next pull is only issued after the previous chunk is answered.
 *  3. client → engine  `STT_FETCH_MICROPHONE_RESULT` (status NEW) with an
 *     `AudioChunk` `{audio_bytes: base64 PCM, channels, bit_depth, sample_rate}`
 *     sliced from a local RING BUFFER; if the engine reads ahead of the mic the
 *     responder WAITS inside the ring-buffer slice call (non-blocking).
 *  4. engine → client  `STT_OUTPUT_TEXT` (status NEW) with
 *     `{message_id, type, content}` — the single transcript event in return mode
 *     (engine `onTranscriptionFinished` → RESULT_MODE_RETURN). Consumed exactly
 *     this way.
 *  5. client → engine  `STT_STOP_LISTEN` `{}` ends the stream; this service then
 *     answers every pending fetch immediately with the buffered range padded
 *     with silence, and guarantees teardown (disconnect).
 *
 * ## Reusable, video-extensible
 *
 * The track is generic (audio v1) and the session source is parameterized: the
 * module-test panel opens a transient `debug` session, while a future voice/
 * video call passes its own `deviceType`. The mic source is injected from
 * outside via `feedAudio`, so the service never hardcodes a recorder.
 */

import { Buffer } from 'buffer';
import { openTestSession } from '../voiceInput/moduleTestSessionService';
import type { ModuleTestSession } from '../voiceInput/moduleTestSessionService';
import { AudioRingBuffer } from './audioRingBuffer';
import type {
  AudioFormat,
  AudioStreamHandle,
  StartAudioStreamOptions,
} from './types';
import { createLogger } from '../../utils/logger';

const log = createLogger('[streamingService]');

/** Default PCM format — the app records 16 kHz / 16-bit / mono. */
const DEFAULT_FORMAT: AudioFormat = { channels: 1, bitDepth: 16, sampleRate: 16000 };

/** Ring-buffer capacity in seconds (VNGE `buffer_clip_duration`). */
const DEFAULT_BUFFER_SECONDS = 10;

/** Grace after stop to keep the session open for the engine's final transcript. */
export const STOP_TRANSCRIPT_GRACE_MS = 3000;

/** Extra grace after the first transcript before teardown. */
const STOP_TRANSCRIPT_GRACE_TAIL_MS = 150;

interface PendingFetch {
  startByte: number;
  bytesCount: number;
  settled: boolean;
}

export class AudioStreamingService {
  /**
   * Start a live audio stream against `entityId` (its SYNCED STT config), open
   * the engine session, send STT_START_LISTEN and return a live handle. Do not
   * await streaming completion — the stream runs until `handle.stop()`.
   */
  async startAudioStream(options: StartAudioStreamOptions): Promise<AudioStreamHandle> {
    const format = options.format ?? DEFAULT_FORMAT;
    const deviceType = options.deviceType ?? 'debug';
    const autoVad = options.autoVad ?? true;
    const resultMode = options.resultMode ?? 'return';
    const bytesPerSample = format.bitDepth / 8;
    const blockAlign = format.channels * bytesPerSample;
    const bytesPerSecond = format.sampleRate * blockAlign;
    const bufferDurationSeconds = options.bufferDurationSeconds ?? DEFAULT_BUFFER_SECONDS;

    // Rolling PCM buffer sized to a few seconds of audio; the engine reads
    // ahead of the mic so the responder waits (non-blocking) for growth.
    const ringBuffer = new AudioRingBuffer({
      maxBytes: bytesPerSecond * bufferDurationSeconds,
      blockAlign,
    });

    const onStateChange = options.onStateChange ?? (() => undefined);
    onStateChange('starting');

    const session = await openTestSession(options.entityId, { deviceType });
    onStateChange('listening');

    const pendingFetches = new Set<PendingFetch>();
    const graceTasks = new Set<Promise<void>>();
    let stopped = false;
    let stopping = false;
    let transcriptSeenDuringStop = false;
    let graceFinished = false;
    let graceResolve: (() => void) | null = null;
    let graceMaxTimer: ReturnType<typeof setTimeout> | null = null;
    let graceTailTimer: ReturnType<typeof setTimeout> | null = null;
    const abortController = new AbortController();

    const finishGrace = () => {
      if (graceFinished) return;
      graceFinished = true;
      if (graceMaxTimer) {
        clearTimeout(graceMaxTimer);
        graceMaxTimer = null;
      }
      if (graceTailTimer) {
        clearTimeout(graceTailTimer);
        graceTailTimer = null;
      }
      const resolve = graceResolve;
      graceResolve = null;
      resolve?.();
    };

    const noteTranscriptDuringGrace = () => {
      if (!stopping || transcriptSeenDuringStop || graceFinished) return;
      transcriptSeenDuringStop = true;
      if (graceMaxTimer) {
        clearTimeout(graceMaxTimer);
        graceMaxTimer = null;
      }
      if (!graceTailTimer) {
        graceTailTimer = setTimeout(finishGrace, STOP_TRANSCRIPT_GRACE_TAIL_MS);
      }
    };

    const waitForTranscriptGrace = () => {
      if (graceFinished) return Promise.resolve();
      return new Promise<void>((resolve) => {
        graceResolve = resolve;
        if (!transcriptSeenDuringStop) {
          graceMaxTimer = setTimeout(finishGrace, STOP_TRANSCRIPT_GRACE_MS);
        } else if (!graceTailTimer) {
          graceTailTimer = setTimeout(finishGrace, STOP_TRANSCRIPT_GRACE_TAIL_MS);
        }
      });
    };

    const unsubscribe = session.subscribeEvents((event) => {
      if (event.event_type === 'STT_FETCH_MICROPHONE') {
        const payload = (event.payload ?? {}) as { start_byte?: unknown; bytes_count?: unknown };
        const startByte = Number(payload.start_byte);
        const bytesCount = Number(payload.bytes_count);
        if (Number.isFinite(startByte) && Number.isFinite(bytesCount) && bytesCount > 0) {
          if (stopping) {
            // A fetch arriving during/after stop (the engine's fetch loop and
            // stop handler run concurrently) is settled immediately during the
            // transcript grace instead of waiting for read-ahead.
            const task = this.answerFetchFromBuffer(
              session,
              ringBuffer,
              format,
              startByte,
              bytesCount,
            );
            graceTasks.add(task);
            void task.finally(() => graceTasks.delete(task));
            return;
          }
          // Fire-and-forget: a slow mic makes this promise WAIT (read-ahead) while
          // the event loop keeps processing other events. If stop() begins first,
          // it settles this pending range itself after STT_STOP_LISTEN.
          const pending: PendingFetch = { startByte, bytesCount, settled: false };
          pendingFetches.add(pending);
          void this.respondToFetch(
            session,
            ringBuffer,
            format,
            startByte,
            bytesCount,
            abortController.signal,
            pending,
            () => stopping,
          ).finally(() => {
            if (pending.settled) pendingFetches.delete(pending);
          });
        }
      } else if (event.event_type === 'STT_OUTPUT_TEXT') {
        const payload = (event.payload ?? {}) as { message_id?: unknown; content?: unknown };
        const transcript = {
          text: String(payload.content ?? ''),
          ...(payload.message_id !== undefined ? { messageId: String(payload.message_id) } : {}),
        };
        try {
          options.onTranscript(transcript);
        } catch (err) {
          log.error('onTranscript handler threw:', err);
          options.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
        noteTranscriptDuringGrace();
      } else if (
        event.event_type === 'STT_SPEECH_STARTED' ||
        event.event_type === 'STT_SPEECH_STOPPED'
      ) {
        // Engine AutoVAD gate (modules/stt.go). The session is already scoped to
        // `options.entityId`; when the envelope carries an entity id, honour it
        // (never surface another entity's activity on this stream).
        const eventEntity = event.entity_id ?? event.entityId;
        if (eventEntity !== undefined && String(eventEntity) !== options.entityId) return;
        const speaking = event.event_type === 'STT_SPEECH_STARTED';
        try {
          options.onVoiceActivity?.(speaking, Date.now());
        } catch (err) {
          log.error('onVoiceActivity handler threw:', err);
          options.onError?.(err instanceof Error ? err : new Error(String(err)));
        }
      }
    });

    try {
      await session.sendEvent({
        event_type: 'STT_START_LISTEN',
        status: 'NEW',
        payload: {
          auto_vad: autoVad,
          result_mode: resultMode,
          channels: format.channels,
          bit_depth: format.bitDepth,
          sample_rate: format.sampleRate,
        },
      });
    } catch (err) {
      onStateChange('error');
      unsubscribe();
      await session.disconnect();
      const wrapped = err instanceof Error ? err : new Error(String(err));
      options.onError?.(wrapped);
      throw wrapped;
    }

    return {
      entityId: options.entityId,
      feedAudio: (pcmBytes) => ringBuffer.append(pcmBytes),
      stop: async () => {
        if (stopped) return;
        stopped = true;
        stopping = true;
        try {
          await session.sendEvent({ event_type: 'STT_STOP_LISTEN', status: 'NEW', payload: {} });
        } catch (err) {
          log.warn('Failed to send STT_STOP_LISTEN:', err);
        }
        try {
          // Settle every pending fetch immediately with whatever the buffer
          // holds (padded to bytes_count with silence) so the engine's stop
          // completes without waiting for its three-second fetch timeout.
          await this.settlePendingFetches(session, ringBuffer, format, pendingFetches);
          // Keep the subscription/session open for the engine's final
          // transcript: up to 3 s from now, or 150 ms after the first one.
          await waitForTranscriptGrace();
        } finally {
          while (graceTasks.size > 0) {
            await Promise.allSettled(Array.from(graceTasks));
          }
          // Cancel any still-waiting read-ahead now that its fetch is answered.
          abortController.abort();
          onStateChange('ended');
          unsubscribe();
          await session.disconnect();
        }
      },
    };
  }

  /** Answer one STT_FETCH_MICROPHONE by slicing the ring buffer (read-ahead). */
  private async respondToFetch(
    session: ModuleTestSession,
    ringBuffer: AudioRingBuffer,
    format: AudioFormat,
    startByte: number,
    bytesCount: number,
    signal: AbortSignal | undefined,
    pending: PendingFetch,
    isStopping: () => boolean,
  ): Promise<void> {
    let chunk: Uint8Array;
    try {
      chunk = await ringBuffer.fetchSlice(startByte, bytesCount, signal);
    } catch (err) {
      if (pending.settled || signal?.aborted || isStopping()) return;
      pending.settled = true;
      log.error('Failed to answer STT_FETCH_MICROPHONE:', err);
      return;
    }

    if (pending.settled) return;
    // stop() settles pending fetches itself, after STT_STOP_LISTEN.
    if (isStopping()) return;
    // A range that was already dropped is irrecoverable — don't answer empty
    // in the waiting path (stop() is the one place a silence reply is sent).
    if (chunk.length === 0) {
      pending.settled = true;
      return;
    }

    pending.settled = true;
    try {
      await this.sendFetchResult(session, format, chunk);
    } catch (err) {
      log.error('Failed to answer STT_FETCH_MICROPHONE:', err);
    }
  }

  /** Settle pending fetches on stop with available bytes padded with silence. */
  private async settlePendingFetches(
    session: ModuleTestSession,
    ringBuffer: AudioRingBuffer,
    format: AudioFormat,
    pendingFetches: Set<PendingFetch>,
  ): Promise<void> {
    for (const pending of Array.from(pendingFetches)) {
      if (pending.settled) {
        pendingFetches.delete(pending);
        continue;
      }
      pending.settled = true;
      pendingFetches.delete(pending);
      await this.answerFetchFromBuffer(
        session,
        ringBuffer,
        format,
        pending.startByte,
        pending.bytesCount,
      );
    }
  }

  /** Immediately answer a fetch during stop with available bytes + silence. */
  private async answerFetchFromBuffer(
    session: ModuleTestSession,
    ringBuffer: AudioRingBuffer,
    format: AudioFormat,
    startByte: number,
    bytesCount: number,
  ): Promise<void> {
    const available = ringBuffer.readAvailable(startByte, bytesCount);
    const chunk = this.padWithSilence(available, bytesCount);
    try {
      await this.sendFetchResult(session, format, chunk);
    } catch (err) {
      log.error('Failed to answer STT_FETCH_MICROPHONE on stop:', err);
    }
  }

  private padWithSilence(chunk: Uint8Array, bytesCount: number): Uint8Array {
    if (chunk.length === bytesCount) return chunk;
    const padded = new Uint8Array(bytesCount);
    padded.set(chunk.subarray(0, Math.min(chunk.length, bytesCount)), 0);
    return padded;
  }

  private async sendFetchResult(
    session: ModuleTestSession,
    format: AudioFormat,
    chunk: Uint8Array,
  ): Promise<void> {
    const audioBytes = Buffer.from(chunk).toString('base64');
    await session.sendEvent({
      event_type: 'STT_FETCH_MICROPHONE_RESULT',
      status: 'NEW',
      payload: {
        audio_bytes: audioBytes,
        channels: format.channels,
        bit_depth: format.bitDepth,
        sample_rate: format.sampleRate,
      },
    });
  }
}

const streamingService = new AudioStreamingService();

/**
 * @see AudioStreamingService.startAudioStream — the standalone entry point.
 */
export async function startAudioStream(options: StartAudioStreamOptions): Promise<AudioStreamHandle> {
  return streamingService.startAudioStream(options);
}

export default streamingService;
