/**
 * Call-mode open microphone loop.
 *
 * While call mode is active and the user has not muted it, this controller:
 *  - opens the streaming STT session for the character entity using the phone
 *    device type and the engine's automatic detector (the entity's VAD slot);
 *  - registers the live PCM feed before the recorder starts (the same ordering
 *    as the speech test panel);
 *  - tracks each detector phrase (STT_SPEECH_STARTED → STT_SPEECH_STOPPED),
 *    captures its audio, and sends transcripts whose phrase lasted at least
 *    `MIN_PHRASE_DURATION_MS` through the chat's own voice-message path;
 *  - forwards the listening/speech transitions to the avatar stage.
 *
 * No end-of-turn pause is added: a phrase is sent as soon as the detector
 * closes it (plan decision 3, as the plugin does). A development-only source
 * can replace the microphone/recorder for emulator runs (see devCallMicFeed).
 */

import type { StageEvent } from '@soulbitsai/avatar-stage';
import type {
  AudioFormat,
  AudioStreamHandle,
  StartAudioStreamOptions,
  StreamTranscript,
} from './streaming/types';
import { buildWavBase64 } from '../utils/audioFormat';
import { toStageEvent } from './avatar/avatarStageEvents';
import { createLogger } from '../utils/logger';

const log = createLogger('[CallModeOpenMic]');

export const CALL_MIC_AUDIO_FORMAT: AudioFormat = {
  channels: 1,
  bitDepth: 16,
  sampleRate: 16000,
};

/** Phrases shorter than this are treated as noise and dropped. */
export const MIN_PHRASE_DURATION_MS = 400;

/** Pre-roll included in a captured phrase (covers the detector's 500 ms chunk latency). */
const PRE_ROLL_MS = 1000;

/** Hard cap on one captured phrase's audio (30 s) so a stuck VAD cannot grow memory. */
const MAX_PHRASE_MS = 30_000;

export type CallModeOpenMicState =
  | 'idle'
  | 'starting'
  | 'live'
  | 'stopping'
  | 'error';

export interface CallPhrase {
  text: string;
  messageId?: string;
  /** Base64 WAV containing the captured phrase audio. */
  audioBase64: string;
  mimeType: 'audio/wav';
  durationSeconds: number;
  phraseDurationMs: number;
}

export interface CallModeOpenMicStats {
  phrasesSent: number;
  shortPhrasesDropped: number;
}

export interface CallModeDevFeed {
  start(onPcm: (pcm: Uint8Array) => void): (() => void) | Promise<() => void>;
}

export interface SpeechSuppressionInfo {
  durationMs: number;
  /** True when the transition is shorter than the phrase threshold. */
  shortTransition: boolean;
}

export interface CallModeOpenMicDeps {
  entityId: string;
  startStream: (options: StartAudioStreamOptions) => Promise<AudioStreamHandle>;
  subscribeLivePcm: (onChunk: (pcm: Uint8Array) => void) => () => void;
  startRecorder: () => Promise<void>;
  stopRecorder: () => Promise<void>;
  sendPhrase: (phrase: CallPhrase) => Promise<void>;
  /** Development-only: when present, feed generated speech instead of the mic. */
  devFeed?: CallModeDevFeed | null;
  dispatchStageEvent?: (event: StageEvent) => void;
  onStateChange?: (state: CallModeOpenMicState) => void;
  onShortPhraseDropped?: (durationMs: number, transcript: StreamTranscript) => void;
  /** Detector speech starts suppress playback; speech stops lift it. */
  onSpeechSuppressionChange?: (
    suppressed: boolean,
    info?: SpeechSuppressionInfo,
  ) => void;
  onError?: (error: Error, phase: 'stream' | 'recorder' | 'send' | 'devFeed') => void;
  format?: AudioFormat;
  now?: () => number;
}

interface CompletedPhrase {
  durationMs: number;
  pcm: Uint8Array;
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];
  let total = 0;
  for (const chunk of chunks) total += chunk.byteLength;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export class CallModeOpenMic {
  private readonly format: AudioFormat;
  private readonly now: () => number;
  private state: CallModeOpenMicState = 'idle';
  private generation = 0;
  private handle: AudioStreamHandle | null = null;
  private cleanupSource: (() => void) | null = null;
  private sourceKind: 'mic' | 'dev' | null = null;
  private stageListening = false;
  private speechSuppressed = false;
  /** External interruption (2-6): stream stays open, microphone source pauses. */
  private interrupted = false;
  private recorderRunning = false;

  private voiceStartedAt: number | null = null;
  private activePhraseChunks: Uint8Array[] = [];
  private recentChunks: Uint8Array[] = [];
  private recentBytes = 0;
  private completedPhrases: CompletedPhrase[] = [];
  private seenTranscriptIds = new Set<string>();
  private sendChain: Promise<void> = Promise.resolve();
  private stats: CallModeOpenMicStats = {
    phrasesSent: 0,
    shortPhrasesDropped: 0,
  };

  constructor(private readonly deps: CallModeOpenMicDeps) {
    this.format = deps.format ?? CALL_MIC_AUDIO_FORMAT;
    this.now = deps.now ?? (() => Date.now());
  }

  getState(): CallModeOpenMicState {
    return this.state;
  }

  isLive(): boolean {
    return this.state === 'live';
  }

  getStats(): CallModeOpenMicStats {
    return { ...this.stats };
  }

  /** True while the open microphone is paused for an external interruption. */
  isPausedForInterruption(): boolean {
    return this.interrupted;
  }

  /**
   * Pause the microphone for an external interruption without ending the
   * stream: keeps the stream handle open and stops the recorder source (or
   * gates the dev feed) until `resumeFromInterruption`.
   */
  async pauseForInterruption(): Promise<void> {
    if (this.interrupted) return;
    if (this.state !== 'live' && this.state !== 'starting') return;
    this.interrupted = true;
    const wasSpeaking = this.voiceStartedAt !== null;
    this.voiceStartedAt = null;
    this.activePhraseChunks = [];
    this.recentChunks = [];
    this.recentBytes = 0;
    // The interruption handler owns auto-player suppression during the pause;
    // clear the local tracker without calling back (held replies stay held,
    // and the tracker must not mask the next real speech start on resume).
    this.speechSuppressed = false;
    if (wasSpeaking) this.dispatchStage('STT_SPEECH_STOPPED');
    if (this.sourceKind === 'mic' && this.recorderRunning) {
      this.recorderRunning = false;
      try {
        await this.deps.stopRecorder();
      } catch (error) {
        log.warn('Recorder pause failed:', error);
      }
    }
  }

  /** Resume the microphone after the external interruption ends. */
  async resumeFromInterruption(): Promise<void> {
    if (!this.interrupted) return;
    this.interrupted = false;
    if (this.state !== 'live' && this.state !== 'starting') return;
    if (this.sourceKind === 'mic' && !this.recorderRunning) {
      await this.deps.startRecorder();
      if (this.interrupted) {
        // Interrupted again while restarting: keep the recorder paused.
        this.recorderRunning = false;
        try {
          await this.deps.stopRecorder();
        } catch (error) {
          log.warn('Recorder re-pause failed:', error);
        }
        return;
      }
      this.recorderRunning = true;
    }
  }

  /** Subscribe callback used by tests/callers to await queued phrase sends. */
  flushSends(): Promise<void> {
    return this.sendChain;
  }

  async start(): Promise<void> {
    if (this.state === 'starting' || this.state === 'live') return;
    const generation = ++this.generation;
    this.resetStreamState();
    this.interrupted = false;
    this.setState('starting');

    let handle: AudioStreamHandle;
    try {
      handle = await this.deps.startStream({
        entityId: this.deps.entityId,
        deviceType: 'phone',
        format: this.format,
        autoVad: true,
        resultMode: 'return',
        onTranscript: transcript => this.handleTranscript(transcript),
        onVoiceActivity: (speaking, timestampMs) =>
          this.handleVoiceActivity(speaking, timestampMs),
        onError: error => this.deps.onError?.(asError(error), 'stream'),
      });
    } catch (error) {
      if (generation === this.generation) this.setState('error');
      throw error;
    }

    if (generation !== this.generation) {
      try {
        await handle.stop();
      } catch {
        // already stopping
      }
      return;
    }

    this.handle = handle;

    try {
      if (this.deps.devFeed) {
        this.sourceKind = 'dev';
        const cleanup = await this.deps.devFeed.start(pcm => this.handlePcm(pcm));
        if (generation !== this.generation) {
          try {
            cleanup?.();
          } catch {
            // ignore cleanup errors during teardown
          }
          this.sourceKind = null;
          this.handle = null;
          try {
            await handle.stop();
          } catch {
            // ignore
          }
          return;
        }
        this.cleanupSource = cleanup ?? null;
      } else {
        this.sourceKind = 'mic';
        // Register the PCM feed BEFORE the recorder starts so no early chunk is
        // lost (the speech test panel uses the same ordering).
        const unsubscribe = this.deps.subscribeLivePcm(pcm => this.handlePcm(pcm));
        this.cleanupSource = unsubscribe;
        try {
          await this.deps.startRecorder();
          this.recorderRunning = true;
        } catch (error) {
          this.recorderRunning = false;
          try {
            unsubscribe();
          } catch {
            // ignore
          }
          if (this.cleanupSource === unsubscribe) this.cleanupSource = null;
          throw error;
        }
      }
    } catch (error) {
      this.cleanupSource?.();
      this.cleanupSource = null;
      this.sourceKind = null;
      if (this.handle === handle) this.handle = null;
      try {
        await handle.stop();
      } catch {
        // ignore
      }
      if (generation === this.generation) this.setState('error');
      this.deps.onError?.(asError(error), this.deps.devFeed ? 'devFeed' : 'recorder');
      throw error;
    }

    if (generation !== this.generation) {
      this.cleanupSource?.();
      this.cleanupSource = null;
      if (this.sourceKind === 'mic' && this.recorderRunning) {
        this.recorderRunning = false;
        try {
          await this.deps.stopRecorder();
        } catch {
          // ignore
        }
      }
      this.sourceKind = null;
      if (this.handle === handle) this.handle = null;
      try {
        await handle.stop();
      } catch {
        // ignore
      }
      return;
    }

    this.setState('live');
    this.dispatchStage('STT_START_LISTEN');
    if (this.interrupted && this.sourceKind === 'mic' && this.recorderRunning) {
      this.recorderRunning = false;
      try {
        await this.deps.stopRecorder();
      } catch (error) {
        log.warn('Recorder pause after start failed:', error);
      }
    }
  }

  async stop(): Promise<void> {
    const hadStream = this.handle !== null;
    const hadSource = this.cleanupSource !== null || this.sourceKind !== null;
    this.generation += 1;
    if (!hadStream && !hadSource && this.state === 'idle') {
      this.resetStreamState();
      return;
    }
    this.setState('stopping');

    const cleanup = this.cleanupSource;
    this.cleanupSource = null;
    if (cleanup) {
      try {
        cleanup();
      } catch (error) {
        log.warn('PCM source cleanup failed:', error);
      }
    }

    if (this.sourceKind === 'mic' && this.recorderRunning) {
      this.recorderRunning = false;
      try {
        await this.deps.stopRecorder();
      } catch (error) {
        log.warn('Recorder stop failed:', error);
      }
    }
    this.sourceKind = null;

    const handle = this.handle;
    this.handle = null;
    if (handle) {
      try {
        await handle.stop();
      } catch (error) {
        log.warn('Audio stream stop failed:', error);
      }
    }

    this.resetStreamState();
    if (this.stageListening) {
      this.stageListening = false;
      this.dispatchStage('STT_STOP_LISTEN');
    }
    this.setState('idle');
  }

  private resetStreamState(): void {
    this.voiceStartedAt = null;
    this.activePhraseChunks = [];
    this.recentChunks = [];
    this.recentBytes = 0;
    this.completedPhrases = [];
    this.seenTranscriptIds.clear();
    this.speechSuppressed = false;
    this.interrupted = false;
    this.recorderRunning = false;
  }

  private updateSpeechSuppression(
    suppressed: boolean,
    info?: SpeechSuppressionInfo,
  ): void {
    // Detector events during stop grace still complete a final phrase, but
    // must not release/alter suppression after the call is being torn down.
    if (this.state === 'stopping' || this.state === 'idle' || this.state === 'error') {
      return;
    }
    if (this.speechSuppressed === suppressed) return;
    this.speechSuppressed = suppressed;
    try {
      this.deps.onSpeechSuppressionChange?.(suppressed, info);
    } catch (error) {
      log.warn('Speech suppression handler failed:', error);
    }
  }

  private setState(next: CallModeOpenMicState): void {
    if (this.state === next) return;
    this.state = next;
    this.deps.onStateChange?.(next);
  }

  private dispatchStage(type: 'STT_START_LISTEN' | 'STT_STOP_LISTEN' | 'STT_SPEECH_STARTED' | 'STT_SPEECH_STOPPED'): void {
    if (!this.deps.dispatchStageEvent) return;
    const event = toStageEvent(
      type,
      { entity_id: this.deps.entityId },
      this.now(),
    );
    if (!event) return;
    try {
      this.deps.dispatchStageEvent(event);
      if (type === 'STT_START_LISTEN') this.stageListening = true;
    } catch (error) {
      log.warn(`Failed to dispatch stage event ${type}:`, error);
    }
  }

  private get bytesPerMillisecond(): number {
    const bytesPerSample = this.format.bitDepth / 8;
    const blockAlign = this.format.channels * bytesPerSample;
    return (this.format.sampleRate * blockAlign) / 1000;
  }

  private pushRecent(pcm: Uint8Array): void {
    this.recentChunks.push(pcm);
    this.recentBytes += pcm.byteLength;
    const maxBytes = Math.round(this.bytesPerMillisecond * PRE_ROLL_MS);
    while (this.recentBytes > maxBytes && this.recentChunks.length > 1) {
      const removed = this.recentChunks.shift();
      if (removed) this.recentBytes -= removed.byteLength;
    }
  }

  private handlePcm(pcm: Uint8Array): void {
    if (this.interrupted) return;
    if (!pcm || pcm.byteLength === 0) return;
    this.pushRecent(pcm);
    if (this.voiceStartedAt !== null) {
      const maxPhraseBytes = Math.round(this.bytesPerMillisecond * MAX_PHRASE_MS);
      const activeBytes = this.activePhraseChunks.reduce(
        (sum, chunk) => sum + chunk.byteLength,
        0,
      );
      if (activeBytes < maxPhraseBytes) {
        this.activePhraseChunks.push(pcm);
      }
    }
    try {
      this.handle?.feedAudio(pcm);
    } catch (error) {
      this.deps.onError?.(asError(error), 'stream');
    }
  }

  private handleVoiceActivity(speaking: boolean, timestampMs: number): void {
    if (this.interrupted) return;
    if (speaking) {
      if (this.voiceStartedAt !== null) return;
      this.voiceStartedAt = timestampMs;
      // Include the recent pre-roll because the detector reports speech one
      // analysis chunk after the audio was fed.
      this.activePhraseChunks = this.recentChunks.slice();
      this.updateSpeechSuppression(true);
      this.dispatchStage('STT_SPEECH_STARTED');
      return;
    }

    if (this.voiceStartedAt === null) return;
    const durationMs = Math.max(0, timestampMs - this.voiceStartedAt);
    const pcm = concatChunks(this.activePhraseChunks);
    this.completedPhrases.push({ durationMs, pcm });
    this.voiceStartedAt = null;
    this.activePhraseChunks = [];
    this.updateSpeechSuppression(false, {
      durationMs,
      shortTransition: durationMs < MIN_PHRASE_DURATION_MS,
    });
    this.dispatchStage('STT_SPEECH_STOPPED');
  }

  private handleTranscript(transcript: StreamTranscript): void {
    const text = typeof transcript?.text === 'string' ? transcript.text : '';
    const messageId =
      transcript?.messageId !== undefined ? String(transcript.messageId) : undefined;
    if (messageId) {
      if (this.seenTranscriptIds.has(messageId)) return;
      this.seenTranscriptIds.add(messageId);
    }

    const completed = this.completedPhrases.shift();
    const durationMs = completed?.durationMs ?? 0;
    if (durationMs < MIN_PHRASE_DURATION_MS) {
      this.stats.shortPhrasesDropped += 1;
      this.deps.onShortPhraseDropped?.(durationMs, transcript);
      log.debug(
        `Dropped short phrase (${Math.round(durationMs)} ms < ${MIN_PHRASE_DURATION_MS} ms)`,
      );
      return;
    }

    const pcm = completed?.pcm ?? new Uint8Array(0);
    const audioBase64 = buildWavBase64(pcm, this.format);
    const bytesPerSecond =
      this.format.sampleRate *
      this.format.channels *
      (this.format.bitDepth / 8);
    const capturedSeconds = pcm.byteLength / bytesPerSecond;
    const durationSeconds =
      capturedSeconds > 0 ? capturedSeconds : durationMs / 1000;

    const phrase: CallPhrase = {
      text,
      ...(messageId !== undefined ? { messageId } : {}),
      audioBase64,
      mimeType: 'audio/wav',
      durationSeconds,
      phraseDurationMs: durationMs,
    };

    this.sendChain = this.sendChain.then(async () => {
      try {
        await this.deps.sendPhrase(phrase);
        this.stats.phrasesSent += 1;
      } catch (error) {
        this.deps.onError?.(asError(error), 'send');
      }
    });
  }
}

export default CallModeOpenMic;
