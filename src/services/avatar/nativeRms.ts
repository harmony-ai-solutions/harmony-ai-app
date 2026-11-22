/* eslint-disable no-bitwise -- PCM sample packing and the FFT's index math are inherently bitwise. */
/**
 * Host RMS / band tap for TTS lip sync (avatar feature 5-3).
 *
 * Emits, at the stage's frame cadence, the SAME feature vector the desktop
 * analyzer (`frontend/src/services/avatar/rmsAnalyzer.js`) feeds the shared
 * viseme classifier:
 *
 *   { rms: 0..1, bands: { low, midMid, midHigh, high }, t: hostClockMs }
 *
 * ── THE 5-3 TAP DECISION (why this file has no native module) ──────────────
 *
 * The plan asked for the smallest audio tap that can produce this vector from
 * the app's TTS playback (`react-native-track-player`). The options were
 * investigated in the plan's preference order, on the INSTALLED package
 * (`react-native-track-player@5.0.0-alpha0-nightly-cad7f4b`, `lib/typescript`):
 *
 *   (a) A track-player amplitude/waveform hook — DOES NOT EXIST. The public
 *       surface is `trackPlayer.d.ts` + `hooks/*`: progress, volume, rate,
 *       queue, playback state. `grep -i 'amplitude|waveform|fft|rms'` over the
 *       installed typings and the Android sources returns nothing but
 *       `setVolume`/`getVolume`. `getProgress()` gives position only.
 *   (b) JS-side analysis of bytes the app already holds — VIABLE, and the
 *       smallest surface. `AudioPlayer` is the app's single playback choke
 *       point; it holds the base64 TTS payload and sniffs its container
 *       (`utils/audioFormat.ts`), and the engine's TTS is WAV in practice
 *       (declared mp3, WAV bytes — documented at the top of `AudioPlayer.ts`
 *       and `audioFormat.ts`). Decoding 16-bit PCM from a RIFF header is ~60
 *       lines, needs no dependency, and one windowed 1024-point FFT per frame
 *       (~30 Hz) gives the same four coarse bands desktop's `AnalyserNode`
 *       bins do. Everything is unit-testable in jest; no permission, no native
 *       build, both platforms behave identically. **Chosen.**
 *   (c) A minimal native module — REJECTED as strictly larger. There is no
 *       accessible player audio session to tap: RNTP v5 keeps
 *       `QueuedAudioPlayer` private inside `MusicService`, exposes no
 *       `audioSessionId`, and has no Visualizer/AVAudioEngine hook. An
 *       Android `Visualizer` needs the ExoPlayer session id plus RECORD_AUDIO,
 *       and iOS has no output-mix analyzer (it would need an
 *       `MTAudioProcessingTap` patched onto RNTP's own `AVPlayerItem`). A
 *       self-decoding module would duplicate this decoder in Kotlin + Swift,
 *       require manual pbxproj/package registration, and — unlike this file —
 *       could not be exercised by the 2942-test unit suite on this machine.
 *       It buys format coverage beyond WAV, which is a documented v1
 *       limitation below, at many times the surface and risk.
 *   (d) Routing TTS through the stage WebView's WebAudio — NOT IMPLEMENTED
 *       (the plan forbids it). It would make the stage own the audio pipeline,
 *       invert the host/WebView contract and break background playback.
 *
 * ── FORMAT DEGRADATION (documented v1) ────────────────────────────────────
 *
 * Only integer/float PCM WAV is decoded. For mp3/ogg/flac — and for a WAV
 * header we cannot read — `prepare()` returns `false`, logs ONCE, and
 * `start()` refuses to schedule: no frames are emitted, so the classifier and
 * the stage stay at `sil` and the mouth remains CLOSED while the audio plays.
 * That is deliberately honest: a band-less frame (rms with no spectrum) is
 * classified `sil` by the shared classifier anyway, so emitting `null` bands
 * at 30 Hz would be pure noise, never a lip shape. Follow-up if the engine
 * ever ships real mp3: a native decoder is the place to add it, behind this
 * same `NativeRmsTap` interface, with no change to `lipSyncApp.ts`.
 *
 * ── SYNC ──────────────────────────────────────────────────────────────────
 *
 * The analyzer is not attached to the audio device; it reads the same PCM the
 * player is sounding, keyed by the player's own position
 * (`readPositionMs`, wired to `AudioPlayer.getProgress()` in `lipSyncApp`).
 * Between reads the position is extrapolated monotonically from the wall clock
 * and re-anchored every `positionResyncMs` (~4 Hz); lipsync is decoration, so
 * a few tens of ms of drift is invisible. A paused/ended window closes the
 * window (see `lipSyncApp.end`), so no stale position can open the mouth.
 *
 * The tap lifecycle mirrors desktop's analyzer:
 *   `prepare()` (attach: decode the file once) → `start()` (playing) →
 *   `stop()` (paused/ended; PCM kept for replay) → `release()` (detach).
 */

import { Buffer } from 'buffer';
import { createLogger } from '../../utils/logger';
import { detectAudioFormat } from '../../utils/audioFormat';

const log = createLogger('[nativeRms]');

/** Coarse analyzer bands — the same ranges desktop's `DEFAULT_BAND_RANGES` uses. */
export const RMS_BAND_RANGES = Object.freeze({
  low: Object.freeze([60, 260] as const),
  midMid: Object.freeze([260, 800] as const),
  midHigh: Object.freeze([800, 1800] as const),
  high: Object.freeze([1800, 4500] as const),
});

/** One frame's coarse spectrum, each 0..1 (absolute mean amplitude of the band). */
export interface VoiceBands {
  low: number;
  midMid: number;
  midHigh: number;
  high: number;
}

/** One analyzer frame. `bands` is `null` only when a source cannot supply one. */
export interface RmsFrame {
  rms: number;
  bands: VoiceBands | null;
  t: number;
}

/** Decoded mono PCM, normalised to -1..1. */
export interface WavPcm {
  sampleRate: number;
  sourceChannels: number;
  samples: Float32Array;
  durationSeconds: number;
}

/** Timer surface (injectable for deterministic tests). */
export interface RmsTimers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

/** Default timers. */
export const defaultRmsTimers: RmsTimers = {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: handle => clearInterval(handle as ReturnType<typeof setInterval>),
};

/** Tap cadence: 30 Hz. The bridge caps at 60 Hz, so this is comfortably inside. */
export const RMS_FRAME_INTERVAL_MS = 1000 / 30;

/** Analysis window per frame: long enough for a stable 60 Hz band split. */
export const RMS_WINDOW_MS = 46;

/** How often the wall-clock position is re-anchored to the player's own read. */
export const RMS_POSITION_RESYNC_MS = 250;

/** Refuse absurd installs: 5 minutes of decoded mono PCM is already ~58 MB @ 192 kHz. */
export const RMS_MAX_DECODED_SECONDS = 300;

export interface NativeRmsOptions {
  /** Host clock for frame timestamps and extrapolation. */
  now?: () => number;
  /** Timer implementation (tests). */
  timers?: RmsTimers;
  /** Frame cadence. Default {@link RMS_FRAME_INTERVAL_MS} (~30 Hz). */
  frameIntervalMs?: number;
  /** Analysis window. Default {@link RMS_WINDOW_MS}. */
  windowMs?: number;
  /** Position re-anchor cadence. Default {@link RMS_POSITION_RESYNC_MS}. */
  positionResyncMs?: number;
  /** Playback position in ms; `null`/rejection leaves the wall-clock anchor. */
  readPositionMs?: () => Promise<number | null>;
}

/** The tap handle. */
export interface NativeRmsTap {
  /**
   * Decode (attach) one utterance's bytes. Returns `false` when the container
   * is not decodable PCM WAV; the previous PCM is released in that case.
   */
  prepare(base64Audio: string, mimeType?: string): boolean;
  /** Is decoded PCM ready to analyze? */
  hasAudio(): boolean;
  /** Begin emitting frames. `false` when no PCM was prepared. */
  start(listener: (frame: RmsFrame) => void): boolean;
  /** Stop emitting (PCM is kept for a replay of the same utterance). */
  stop(): void;
  /** Drop the decoded PCM (detach). */
  release(): void;
  /** Is the frame timer running? */
  isRunning(): boolean;
  /** Sample one frame at an explicit position (tests / manual probing). */
  sampleAt(positionMs: number, t?: number): RmsFrame | null;
}

/** Clamp a possibly-hostile number into 0..1. */
function clamp01(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/** Strip an accidental data-URI prefix. */
function base64Payload(base64Audio: string): string {
  if (typeof base64Audio !== 'string') return '';
  const comma = base64Audio.indexOf(',');
  return base64Audio.startsWith('data:') && comma >= 0
    ? base64Audio.slice(comma + 1)
    : base64Audio;
}

/** Read a 24-bit little-endian signed sample. */
function readInt24LE(buffer: Buffer, offset: number): number {
  const value = buffer[offset] | (buffer[offset + 1] << 8) | (buffer[offset + 2] << 16);
  return (value & 0x800000) !== 0 ? value - 0x1000000 : value;
}

/**
 * Decode a PCM WAV payload into mono float samples.
 *
 * Supports RIFF/WAVE with `fmt ` audio formats 1 (integer PCM, 8/16/24/32 bit)
 * and 3 (32-bit IEEE float). Chunk walking tolerates extra chunks and odd
 * padding. Returns `null` for anything else (compressed containers, malformed
 * or truncated headers, absurd durations) — the caller keeps the mouth shut.
 */
export function decodeWavToPcm(
  base64Audio: string,
  options: { maxSeconds?: number } = {},
): WavPcm | null {
  const maxSeconds = options.maxSeconds ?? RMS_MAX_DECODED_SECONDS;
  if (detectAudioFormat(base64Audio) !== 'wav') return null;

  let buffer: Buffer;
  try {
    buffer = Buffer.from(base64Payload(base64Audio), 'base64');
  } catch {
    return null;
  }
  if (buffer.length < 12) return null;

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;

  // Chunks start at 12: 4-byte ASCII id + 4-byte LE size, payload, pad to even.
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const payload = offset + 8;
    if (payload + size > buffer.length) break; // truncated payload
    if (id === 'fmt ' && size >= 16) {
      audioFormat = buffer.readUInt16LE(payload);
      channels = buffer.readUInt16LE(payload + 2);
      sampleRate = buffer.readUInt32LE(payload + 4);
      bitsPerSample = buffer.readUInt16LE(payload + 14);
    } else if (id === 'data') {
      dataOffset = payload;
      dataSize = size;
    }
    offset = payload + size + (size % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) return null;
  if (audioFormat !== 1 && audioFormat !== 3) return null;
  if (channels <= 0 || channels > 8) return null;
  if (!Number.isFinite(sampleRate) || sampleRate < 4000 || sampleRate > 192000) return null;

  const bytesPerSample = bitsPerSample / 8;
  if (!Number.isInteger(bytesPerSample) || bytesPerSample < 1 || bytesPerSample > 4) return null;
  if (audioFormat === 3 && bitsPerSample !== 32) return null;

  const frameBytes = channels * bytesPerSample;
  if (frameBytes <= 0) return null;
  const frames = Math.floor(dataSize / frameBytes);
  if (frames <= 0) return null;

  const durationSeconds = frames / sampleRate;
  if (durationSeconds > maxSeconds) return null;

  const samples = new Float32Array(frames);
  const scale =
    audioFormat === 3
      ? 1
      : bitsPerSample === 8
        ? 128
        : Math.pow(2, bitsPerSample - 1);

  for (let frame = 0; frame < frames; frame += 1) {
    const base = dataOffset + frame * frameBytes;
    let sum = 0;
    for (let channel = 0; channel < channels; channel += 1) {
      const at = base + channel * bytesPerSample;
      let value = 0;
      if (audioFormat === 3) {
        value = buffer.readFloatLE(at);
      } else if (bitsPerSample === 8) {
        // 8-bit WAV is UNSIGNED (128 = silence).
        value = (buffer[at] - 128) / scale;
      } else if (bitsPerSample === 16) {
        value = buffer.readInt16LE(at) / scale;
      } else if (bitsPerSample === 24) {
        value = readInt24LE(buffer, at) / scale;
      } else {
        value = buffer.readInt32LE(at) / scale;
      }
      sum += value;
    }
    samples[frame] = sum / channels;
  }

  return { sampleRate, sourceChannels: channels, samples, durationSeconds };
}

/**
 * One windowed FFT's scratch buffers, keyed by size. `analyzePcmWindow` is
 * single-threaded (the RN JS thread), so reuse is safe and keeps the 30 Hz
 * analysis allocation-free after the first frame of each size.
 */
interface FftScratch {
  re: Float64Array;
  im: Float64Array;
  window: Float64Array;
  reverse: Uint32Array;
}

const fftScratch = new Map<number, FftScratch>();

/** Largest power of two ≤ `value`, clamped to a sane analysis size. */
function fftSizeFor(windowSamples: number): number {
  let size = 256;
  while (size * 2 <= windowSamples && size < 2048) size *= 2;
  return size;
}

/** Hann window + bit-reversal table for one FFT size. */
function scratchFor(size: number): FftScratch {
  const cached = fftScratch.get(size);
  if (cached) return cached;
  const window = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
  }
  const bits = Math.round(Math.log2(size));
  const reverse = new Uint32Array(size);
  for (let i = 0; i < size; i += 1) {
    let value = i;
    let reversed = 0;
    for (let bit = 0; bit < bits; bit += 1) {
      reversed = (reversed << 1) | (value & 1);
      value >>= 1;
    }
    reverse[i] = reversed;
  }
  const scratch = { re: new Float64Array(size), im: new Float64Array(size), window, reverse };
  fftScratch.set(size, scratch);
  return scratch;
}

/** In-place iterative radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array, size: number, reverse: Uint32Array): void {
  for (let i = 0; i < size; i += 1) {
    const j = reverse[i];
    if (j > i) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let half = 1; half < size; half *= 2) {
    const angle = -Math.PI / half;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let start = 0; start < size; start += half * 2) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < half; j += 1) {
        const evenRe = re[start + j];
        const evenIm = im[start + j];
        const oddRe = re[start + j + half];
        const oddIm = im[start + j + half];
        const vRe = oddRe * curRe - oddIm * curIm;
        const vIm = oddRe * curIm + oddIm * curRe;
        re[start + j] = evenRe + vRe;
        im[start + j] = evenIm + vIm;
        re[start + j + half] = evenRe - vRe;
        im[start + j + half] = evenIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

/**
 * Coarse band levels (0..1) for one window: the same measurement desktop's
 * `bandEnergies` makes over `AnalyserNode` bins — the mean magnitude of every
 * FFT bin whose centre falls inside the band range, scaled so a full-scale
 * sine reads ≈ 0.5.
 */
function bandLevels(
  samples: Float32Array,
  start: number,
  windowSamples: number,
  sampleRate: number,
): VoiceBands {
  const size = fftSizeFor(Math.max(256, windowSamples));
  const scratch = scratchFor(size);
  const { re, im, window } = scratch;
  for (let i = 0; i < size; i += 1) {
    const at = start + i;
    const sample = at >= 0 && at < samples.length ? samples[at] : 0;
    re[i] = sample * window[i];
    im[i] = 0;
  }
  fft(re, im, size, scratch.reverse);

  const binHz = sampleRate / size;
  const scale = 2 / size; // full-scale sine (amplitude 1) ≈ 0.5 with Hann
  const levelFor = (range: readonly [number, number]): number => {
    const first = Math.max(1, Math.ceil(range[0] / binHz));
    const last = Math.min(size / 2 - 1, Math.floor(range[1] / binHz));
    if (last < first) return 0;
    let sum = 0;
    for (let bin = first; bin <= last; bin += 1) {
      sum += Math.hypot(re[bin], im[bin]) * scale;
    }
    return clamp01(sum / (last - first + 1));
  };

  return {
    low: levelFor(RMS_BAND_RANGES.low),
    midMid: levelFor(RMS_BAND_RANGES.midMid),
    midHigh: levelFor(RMS_BAND_RANGES.midHigh),
    high: levelFor(RMS_BAND_RANGES.high),
  };
}

/**
 * Root-mean-square level of a PCM window (0..1, full scale = 1). The shared
 * classifier's `silenceRms` / `quietRmsMax` gates are expressed in this unit,
 * so this matches desktop's `rmsFromWaveform`.
 */
export function windowRms(samples: Float32Array, start: number, length: number): number {
  if (length <= 0 || start < 0 || start >= samples.length) return 0;
  const end = Math.min(samples.length, start + length);
  let sum = 0;
  for (let i = start; i < end; i += 1) {
    const value = samples[i];
    sum += value * value;
  }
  const count = end - start;
  if (count <= 0) return 0;
  const rms = Math.sqrt(sum / count);
  if (!Number.isFinite(rms) || rms <= 0) return 0;
  return clamp01(rms);
}

/**
 * RMS + four coarse band levels for one PCM window.
 *
 * Bands are absolute mean amplitudes (not shares); the shared classifier
 * normalises them to shares itself, exactly as it does for desktop's
 * `AnalyserNode` bins.
 */
export function analyzePcmWindow(
  pcm: Pick<WavPcm, 'samples' | 'sampleRate'>,
  startSample: number,
  windowSamples: number,
): { rms: number; bands: VoiceBands } {
  const length = Math.max(1, Math.min(windowSamples, pcm.samples.length));
  const start = Math.max(0, Math.min(startSample, Math.max(0, pcm.samples.length - 1)));
  return {
    rms: windowRms(pcm.samples, start, length),
    bands: bandLevels(pcm.samples, start, length, pcm.sampleRate),
  };
}

/** The unsupported-format INFO line is worth once per process. */
let unsupportedLogged = false;

/**
 * Create the host RMS tap. Every side effect (clock, timers, position read) is
 * injected so the lifecycle is deterministic under jest.
 */
export function createNativeRmsTap(options: NativeRmsOptions = {}): NativeRmsTap {
  const clock = options.now ?? (() => Date.now());
  const timers = options.timers ?? defaultRmsTimers;
  const frameIntervalMs =
    Number.isFinite(options.frameIntervalMs) && (options.frameIntervalMs as number) > 0
      ? Math.max(1, options.frameIntervalMs as number)
      : RMS_FRAME_INTERVAL_MS;
  const windowMs =
    Number.isFinite(options.windowMs) && (options.windowMs as number) > 0
      ? (options.windowMs as number)
      : RMS_WINDOW_MS;
  const positionResyncMs =
    Number.isFinite(options.positionResyncMs) && (options.positionResyncMs as number) > 0
      ? (options.positionResyncMs as number)
      : RMS_POSITION_RESYNC_MS;
  const readPosition = options.readPositionMs ?? null;

  let pcm: WavPcm | null = null;
  let listener: ((frame: RmsFrame) => void) | null = null;
  let timer: unknown = null;
  let anchorPositionMs = 0;
  let anchorAt = 0;
  let lastResyncAt = 0;
  let resyncInFlight = false;

  const positionMs = (now: number): number => {
    const elapsed = Math.max(0, now - anchorAt);
    const estimated = anchorPositionMs + elapsed;
    if (!pcm) return estimated;
    return Math.min(estimated, pcm.durationSeconds * 1000);
  };

  const resync = (now: number): void => {
    if (!readPosition || resyncInFlight) return;
    if (now - lastResyncAt < positionResyncMs) return;
    lastResyncAt = now;
    resyncInFlight = true;
    const requestedAt = now;
    let pending: Promise<number | null>;
    try {
      pending = Promise.resolve(readPosition());
    } catch {
      resyncInFlight = false;
      return;
    }
    pending
      .then(position => {
        resyncInFlight = false;
        if (typeof position === 'number' && Number.isFinite(position) && position >= 0) {
          anchorPositionMs = position;
          // Anchor at the REQUEST time: the player kept advancing while the
          // read was in flight, and the estimate adds that elapsed time.
          anchorAt = requestedAt;
        }
      })
      .catch(() => {
        resyncInFlight = false;
      });
  };

  const tap: NativeRmsTap = {
    prepare(base64Audio, _mimeType) {
      const decoded = decodeWavToPcm(base64Audio);
      if (!decoded) {
        pcm = null;
        if (!unsupportedLogged) {
          unsupportedLogged = true;
          log.info(
            'TTS audio is not PCM WAV — lip sync stays at sil for this and later non-WAV playback',
          );
        }
        return false;
      }
      pcm = decoded;
      return true;
    },

    hasAudio() {
      return pcm !== null;
    },

    start(nextListener) {
      if (typeof nextListener !== 'function' || !pcm) return false;
      listener = nextListener;
      const now = clock();
      anchorPositionMs = 0;
      anchorAt = now;
      lastResyncAt = 0;
      resync(now);
      if (timer === null) {
        timer = timers.setInterval(() => {
          if (!listener || !pcm) return;
          const at = clock();
          resync(at);
          const windowSamples = Math.max(
            1,
            Math.round((windowMs / 1000) * pcm.sampleRate),
          );
          const startSample = Math.round((positionMs(at) / 1000) * pcm.sampleRate);
          const analysis = analyzePcmWindow(pcm, startSample, windowSamples);
          listener({ rms: analysis.rms, bands: analysis.bands, t: at });
        }, frameIntervalMs);
      }
      return true;
    },

    stop() {
      listener = null;
      if (timer !== null) {
        timers.clearInterval(timer);
        timer = null;
      }
      resyncInFlight = false;
    },

    release() {
      tap.stop();
      pcm = null;
    },

    isRunning() {
      return timer !== null;
    },

    sampleAt(position, t) {
      if (!pcm) return null;
      const at = typeof t === 'number' && Number.isFinite(t) ? t : clock();
      const ms = Number.isFinite(position) ? Math.max(0, position) : 0;
      const windowSamples = Math.max(1, Math.round((windowMs / 1000) * pcm.sampleRate));
      const startSample = Math.round((ms / 1000) * pcm.sampleRate);
      const analysis = analyzePcmWindow(pcm, startSample, windowSamples);
      return { rms: analysis.rms, bands: analysis.bands, t: at };
    },
  };

  return tap;
}
