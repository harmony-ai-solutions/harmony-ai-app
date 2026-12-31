/**
 * DEV-only generated-speech feed — release-safe gate + opt-in file behavior.
 */

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

import {
  isDevCallMicFeedEnabled,
  loadDevCallMicFeed,
  type DevCallMicFeedEnvironment,
} from '../devCallMicFeed';
import { buildWavBase64, parseWavPcmBase64 } from '../../utils/audioFormat';

const DEV_ENV: DevCallMicFeedEnvironment = { dev: true };
const PROD_RELEASE_ENV: DevCallMicFeedEnvironment = {
  dev: false,
  appEnv: 'prod',
  isBeta: false,
};

function makeWavBase64(ms = 200): string {
  const params = { channels: 1, bitDepth: 16, sampleRate: 16000 };
  const bytesPerSec = 16000 * 2;
  const pcm = new Uint8Array(Math.round((bytesPerSec * ms) / 1000)).fill(3);
  return buildWavBase64(pcm, params);
}

describe('devCallMicFeed gating', () => {
  it('is enabled only for dev builds (Metro dev or dev flavour), never production release', () => {
    expect(isDevCallMicFeedEnabled({ dev: true })).toBe(true);
    expect(isDevCallMicFeedEnabled({ dev: false, appEnv: 'dev' })).toBe(true);
    expect(isDevCallMicFeedEnabled({ dev: false, isBeta: true })).toBe(true);

    expect(isDevCallMicFeedEnabled(PROD_RELEASE_ENV)).toBe(false);
    expect(isDevCallMicFeedEnabled({ dev: false, appEnv: 'prod' })).toBe(false);
    expect(isDevCallMicFeedEnabled({ dev: false, appEnv: 'prod', isBeta: true })).toBe(true);
    expect(isDevCallMicFeedEnabled({})).toBe(false);
  });

  it('production release builds never touch the filesystem even when the file "exists"', async () => {
    const exists = jest.fn(async () => true);
    const readFile = jest.fn(async () => makeWavBase64());
    const feed = await loadDevCallMicFeed({
      environment: PROD_RELEASE_ENV,
      exists,
      readFile,
      path: '/some/file.wav',
    });
    expect(feed).toBeNull();
    expect(exists).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
  });

  it('is off by default in dev when the opt-in WAV file is absent', async () => {
    const readFile = jest.fn(async () => makeWavBase64());
    const feed = await loadDevCallMicFeed({
      environment: DEV_ENV,
      exists: jest.fn(async () => false),
      readFile,
      path: '/missing.wav',
    });
    expect(feed).toBeNull();
    expect(readFile).not.toHaveBeenCalled();
  });

  it('rejects a WAV that is not 16 kHz mono 16-bit', async () => {
    const wav = buildWavBase64(new Uint8Array(400), {
      channels: 2,
      bitDepth: 16,
      sampleRate: 44100,
    });
    const feed = await loadDevCallMicFeed({
      environment: DEV_ENV,
      exists: jest.fn(async () => true),
      readFile: jest.fn(async () => wav),
      path: '/wrong.wav',
    });
    expect(feed).toBeNull();
  });

  it('feeds a valid generated WAV in real-time chunks and stops cleanly', async () => {
    const wav = makeWavBase64(250);
    const feed = await loadDevCallMicFeed({
      environment: DEV_ENV,
      exists: jest.fn(async () => true),
      readFile: jest.fn(async () => wav),
      path: '/speech.wav',
      intervalMs: 100,
    });
    expect(feed).not.toBeNull();

    const chunks: Uint8Array[] = [];
    jest.useFakeTimers();
    try {
      const stop = await feed!.start(pcm => chunks.push(pcm));
      jest.advanceTimersByTime(100);
      expect(chunks).toHaveLength(1);
      jest.advanceTimersByTime(200);
      expect(chunks.length).toBeGreaterThanOrEqual(2);

      // Stop mid-file: no further chunks arrive.
      stop();
      const count = chunks.length;
      jest.advanceTimersByTime(1000);
      expect(chunks.length).toBe(count);

      const totalBytes = chunks.reduce((sum, c) => sum + c.byteLength, 0);
      expect(totalBytes).toBeGreaterThan(0);
      expect(totalBytes).toBeLessThanOrEqual(
        parseWavPcmBase64(wav)!.pcm.byteLength,
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('WAV build/parse round-trips PCM at the recorder format', () => {
    const params = { channels: 1, bitDepth: 16, sampleRate: 16000 };
    const pcm = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const parsed = parseWavPcmBase64(buildWavBase64(pcm, params));
    expect(parsed).not.toBeNull();
    expect(parsed!.params).toEqual(params);
    expect(Array.from(parsed!.pcm)).toEqual(Array.from(pcm));
  });
});
