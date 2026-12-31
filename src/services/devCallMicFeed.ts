/**
 * DEV ONLY — generated-speech feed for the call-mode open microphone.
 *
 * The Android emulator has no real microphone input, so the open-mic loop can
 * be exercised by pushing a 16 kHz mono 16-bit PCM WAV to the app's external
 * files directory and letting the dev build feed it into the stream instead of
 * `AudioRecorder` + `subscribeLivePcm`.
 *
 * ## Gating (release-safe, off by default)
 *
 *  - Build gate: dev builds only — `__DEV__`, or the dev flavour's build-time
 *    `APP_ENV=dev` / `IS_BETA=true` (same environment gate as the stage
 *    console). Production release builds (`APP_ENV=prod`, `IS_BETA=false`,
 *    not `__DEV__`) always return `null` BEFORE touching the filesystem.
 *  - Opt-in by default: even in a dev build, nothing is fed unless the WAV
 *    file exists at the path below. No app setting or engine message can turn
 *    this on in a release build.
 *
 * ## Using it on the emulator
 *
 *   adb push speech.wav /sdcard/Android/data/ai.soulbits.chat.dev/files/soulbits-call-mic-feed.wav
 *
 * (On Android `ExternalDirectoryPath` is that files directory; it falls back to
 * `DocumentDirectoryPath` on platforms without it.) The file must be a PCM WAV
 * at 16 kHz / mono / 16-bit — exactly ElevenLabs `pcm_16000` wrapped in a RIFF
 * header. It is fed in 100 ms chunks in real time once, then the stream waits
 * silently as the mic would.
 */

import Config from 'react-native-config';
import RNFS from 'react-native-fs';
import type { CallModeDevFeed } from './callModeOpenMic';
import { parseWavPcmBase64, type PcmWavParams } from '../utils/audioFormat';
import { createLogger } from '../utils/logger';

const log = createLogger('[DevCallMicFeed]');

export const DEV_CALL_MIC_FEED_FILENAME = 'soulbits-call-mic-feed.wav';
const FEED_FORMAT: PcmWavParams = { channels: 1, bitDepth: 16, sampleRate: 16000 };
const CHUNK_INTERVAL_MS = 100;

export interface DevCallMicFeedEnvironment {
  dev?: boolean;
  appEnv?: string;
  isBeta?: boolean;
}

export interface DevCallMicFeedLoadOptions {
  environment?: DevCallMicFeedEnvironment;
  path?: string;
  exists?: (path: string) => Promise<boolean>;
  readFile?: (path: string) => Promise<string>;
  intervalMs?: number;
}

/** Read the build/runtime signals that decide whether the dev feed may exist. */
export function readDevCallMicFeedEnvironment(): DevCallMicFeedEnvironment {
  const dev = typeof __DEV__ !== 'undefined' && __DEV__ === true;
  const config = Config as unknown as { APP_ENV?: unknown; IS_BETA?: unknown } | undefined;
  const appEnv = typeof config?.APP_ENV === 'string' ? config.APP_ENV : undefined;
  const isBeta = config?.IS_BETA === true || config?.IS_BETA === 'true';
  return { dev, appEnv, isBeta };
}

/** Pure build gate: dev builds only; production releases return false. */
export function isDevCallMicFeedEnabled(env: DevCallMicFeedEnvironment): boolean {
  if (env.dev === true) return true;
  return env.appEnv === 'dev' || env.isBeta === true;
}

export function getDevCallMicFeedPath(): string {
  const root =
    (RNFS as unknown as { ExternalDirectoryPath?: string }).ExternalDirectoryPath ||
    RNFS.DocumentDirectoryPath ||
    '';
  return root ? `${root}/${DEV_CALL_MIC_FEED_FILENAME}` : DEV_CALL_MIC_FEED_FILENAME;
}

/**
 * Feed a WAV payload in real time as 100 ms PCM chunks until the end of the
 * file or until the returned cleanup runs.
 */
export function startDevPcmFeed(
  pcm: Uint8Array,
  params: PcmWavParams,
  onPcm: (pcm: Uint8Array) => void,
  intervalMs: number = CHUNK_INTERVAL_MS,
): () => void {
  const blockAlign = params.channels * (params.bitDepth / 8);
  const bytesPerSecond = params.sampleRate * blockAlign;
  const chunkBytes = Math.max(blockAlign, Math.round((bytesPerSecond * intervalMs) / 1000));
  let offset = 0;
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped) return;
    if (offset >= pcm.byteLength) {
      clearInterval(timer);
      return;
    }
    const end = Math.min(pcm.byteLength, offset + chunkBytes);
    const slice = pcm.slice(offset, end);
    offset = end;
    try {
      onPcm(slice);
    } catch (error) {
      log.warn('Dev feed chunk handler failed:', error);
    }
    if (offset >= pcm.byteLength) clearInterval(timer);
  }, intervalMs);

  return () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
  };
}

/**
 * Load the dev feed when (and only when) the build gate is on and the opt-in
 * WAV file exists. Production release builds return `null` without any I/O.
 */
export async function loadDevCallMicFeed(
  options: DevCallMicFeedLoadOptions = {},
): Promise<CallModeDevFeed | null> {
  const env = options.environment ?? readDevCallMicFeedEnvironment();
  if (!isDevCallMicFeedEnabled(env)) return null;

  const path = options.path ?? getDevCallMicFeedPath();
  const exists = options.exists ?? (async (filePath: string) => RNFS.exists(filePath));
  const readFile =
    options.readFile ?? (async (filePath: string) => RNFS.readFile(filePath, 'base64'));

  try {
    if (!(await exists(path))) return null;
    const base64 = await readFile(path);
    const parsed = parseWavPcmBase64(base64);
    if (!parsed) {
      log.warn(`Dev feed ${path} is not a PCM WAV — ignoring`);
      return null;
    }
    const { channels, bitDepth, sampleRate } = parsed.params;
    if (
      channels !== FEED_FORMAT.channels ||
      bitDepth !== FEED_FORMAT.bitDepth ||
      sampleRate !== FEED_FORMAT.sampleRate
    ) {
      log.warn(
        `Dev feed must be ${FEED_FORMAT.sampleRate} Hz / ${FEED_FORMAT.channels} ch / ${FEED_FORMAT.bitDepth}-bit; got ${sampleRate} Hz / ${channels} ch / ${bitDepth}-bit — ignoring`,
      );
      return null;
    }
    const intervalMs = options.intervalMs ?? CHUNK_INTERVAL_MS;
    return {
      start: (onPcm: (pcm: Uint8Array) => void) =>
        startDevPcmFeed(parsed.pcm, parsed.params, onPcm, intervalMs),
    };
  } catch (error) {
    log.warn('Failed to load dev call microphone feed:', error);
    return null;
  }
}

export default loadDevCallMicFeed;
