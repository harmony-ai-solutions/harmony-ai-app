/**
 * nativeRms — the 5-3 host RMS/band tap.
 *
 * These tests pin the tap contract the lip-sync runtime depends on:
 *
 *   - PCM WAV decode (the TTS de-facto container) and a HONEST `null` for
 *     everything else (no fake bands, no silent garbage);
 *   - window RMS + four band levels with the right spectral emphasis;
 *   - the lifecycle (`prepare` → `start` → `stop` → `release`) at the 30 Hz
 *     cadence, anchored to the player's own position read.
 *
 * The classifier itself is NOT tested here — it is the shared package's and is
 * exercised through `lipSyncApp.test.ts`.
 */

import {
  analyzePcmWindow,
  createNativeRmsTap,
  decodeWavToPcm,
  RMS_FRAME_INTERVAL_MS,
  RMS_POSITION_RESYNC_MS,
  type RmsFrame,
} from '../nativeRms';

/** Build a PCM WAV base64 payload from mono sample values (-1..1). */
function makePcmWav(
  samples: readonly number[],
  options: { sampleRate?: number; channels?: number } = {},
): string {
  const sampleRate = options.sampleRate ?? 24000;
  const channels = options.channels ?? 1;
  const frameCount = Math.floor(samples.length / channels);
  const dataSize = frameCount * channels * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * 2, 28);
  buffer.writeUInt16LE(channels * 2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < frameCount * channels; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i] ?? 0));
    buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  return buffer.toString('base64');
}

/** `seconds` of a sine at `frequency` Hz, amplitude 0.5. */
function tone(frequency: number, seconds = 0.5, sampleRate = 24000): number[] {
  const count = Math.round(seconds * sampleRate);
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(0.5 * Math.sin((2 * Math.PI * frequency * i) / sampleRate));
  }
  return out;
}

describe('decodeWavToPcm', () => {
  it('decodes 16-bit mono PCM into normalised samples', () => {
    const pcm = decodeWavToPcm(makePcmWav([0, 0.5, -0.5, 1, -1], { sampleRate: 16000 }));
    expect(pcm).not.toBeNull();
    expect(pcm?.sampleRate).toBe(16000);
    expect(pcm?.sourceChannels).toBe(1);
    expect(pcm?.samples.length).toBe(5);
    expect(pcm?.durationSeconds).toBeCloseTo(5 / 16000, 9);
    expect(pcm?.samples[1]).toBeCloseTo(0.5, 3);
    expect(pcm?.samples[2]).toBeCloseTo(-0.5, 3);
    expect(pcm?.samples[3]).toBeCloseTo(1, 3);
  });

  it('downmixes stereo to mono', () => {
    const pcm = decodeWavToPcm(makePcmWav([0.8, 0.2, -0.6, -0.2], { channels: 2 }));
    expect(pcm?.sourceChannels).toBe(2);
    expect(pcm?.samples.length).toBe(2);
    expect(pcm?.samples[0]).toBeCloseTo(0.5, 3);
    expect(pcm?.samples[1]).toBeCloseTo(-0.4, 3);
  });

  it('refuses non-WAV containers instead of inventing bands', () => {
    const mp3 = Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000', 'ascii').toString('base64');
    expect(decodeWavToPcm(mp3)).toBeNull();
    expect(decodeWavToPcm('')).toBeNull();
    expect(decodeWavToPcm('not base64 at all')).toBeNull();
  });

  it('refuses a WAV without a usable data chunk or fmt', () => {
    const headerOnly = Buffer.alloc(44);
    headerOnly.write('RIFF', 0, 'ascii');
    headerOnly.writeUInt32LE(36, 4);
    headerOnly.write('WAVE', 8, 'ascii');
    headerOnly.write('fmt ', 12, 'ascii');
    headerOnly.writeUInt32LE(16, 16);
    headerOnly.writeUInt16LE(1, 20);
    headerOnly.writeUInt16LE(1, 22);
    headerOnly.writeUInt32LE(24000, 24);
    headerOnly.writeUInt32LE(48000, 28);
    headerOnly.writeUInt16LE(2, 32);
    headerOnly.writeUInt16LE(16, 34);
    // no `data` chunk at all
    expect(decodeWavToPcm(headerOnly.toString('base64'))).toBeNull();
  });

  it('supports 8-bit unsigned PCM (128 = silence)', () => {
    const sampleRate = 8000;
    const dataSize = 8;
    const buffer = Buffer.alloc(44 + dataSize);
    buffer.write('RIFF', 0, 'ascii');
    buffer.writeUInt32LE(36 + dataSize, 4);
    buffer.write('WAVE', 8, 'ascii');
    buffer.write('fmt ', 12, 'ascii');
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20);
    buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate, 28);
    buffer.writeUInt16LE(1, 32);
    buffer.writeUInt16LE(8, 34);
    buffer.write('data', 36, 'ascii');
    buffer.writeUInt32LE(dataSize, 40);
    buffer[44] = 128;
    buffer[45] = 192;
    const pcm = decodeWavToPcm(buffer.toString('base64'));
    expect(pcm).not.toBeNull();
    expect(pcm?.samples[0]).toBeCloseTo(0, 6);
    expect(pcm?.samples[1]).toBeCloseTo(0.5, 2);
  });
});

describe('analyzePcmWindow', () => {
  it('puts a low tone in the low band and a sibilant tone in the high band', () => {
    const lowTone = decodeWavToPcm(makePcmWav(tone(200), { sampleRate: 24000 }));
    const highTone = decodeWavToPcm(makePcmWav(tone(3200), { sampleRate: 24000 }));
    expect(lowTone && highTone).toBeTruthy();

    const low = analyzePcmWindow(lowTone!, 2000, 1024);
    const high = analyzePcmWindow(highTone!, 2000, 1024);

    // RMS is the true window level: amplitude 0.5 → ~0.354.
    expect(low.rms).toBeGreaterThan(0.3);
    expect(low.rms).toBeLessThan(0.4);

    const lowTotal = low.bands.low + low.bands.midMid + low.bands.midHigh + low.bands.high;
    expect(low.bands.low / lowTotal).toBeGreaterThan(0.8);

    const highTotal = high.bands.low + high.bands.midMid + high.bands.midHigh + high.bands.high;
    expect(high.bands.high / highTotal).toBeGreaterThan(0.5);
    expect(high.bands.low / highTotal).toBeLessThan(0.1);
  });

  it('reports silence as zero rms and zero bands', () => {
    const silent = decodeWavToPcm(makePcmWav(new Array(4800).fill(0)));
    const frame = analyzePcmWindow(silent!, 0, 1024);
    expect(frame.rms).toBe(0);
    expect(frame.bands).toEqual({ low: 0, midMid: 0, midHigh: 0, high: 0 });
  });

  it('clamps a window that starts past the end of the PCM instead of throwing', () => {
    const pcm = decodeWavToPcm(makePcmWav(tone(200, 0.1)));
    const frame = analyzePcmWindow(pcm!, 999999, 1024);
    expect(Number.isFinite(frame.rms)).toBe(true);
    expect(frame.rms).toBeGreaterThanOrEqual(0);
  });
});

describe('createNativeRmsTap lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('emits frames at the 30 Hz cadence only while started', () => {
    const tap = createNativeRmsTap();
    expect(tap.prepare(makePcmWav(tone(200, 0.5)))).toBe(true);
    expect(tap.hasAudio()).toBe(true);

    const frames: RmsFrame[] = [];
    expect(tap.start(frame => frames.push(frame))).toBe(true);
    expect(tap.isRunning()).toBe(true);

    jest.advanceTimersByTime(RMS_FRAME_INTERVAL_MS * 3);
    expect(frames.length).toBe(3);
    expect(frames.every(frame => frame.bands !== null)).toBe(true);

    tap.stop();
    expect(tap.isRunning()).toBe(false);
    jest.advanceTimersByTime(RMS_FRAME_INTERVAL_MS * 5);
    expect(frames.length).toBe(3);
    // PCM survives a stop: a replay of the same utterance re-animates.
    expect(tap.hasAudio()).toBe(true);
  });

  it('refuses to start without decodable PCM (mp3, empty)', () => {
    const tap = createNativeRmsTap();
    expect(tap.prepare('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000')).toBe(false);
    expect(tap.hasAudio()).toBe(false);
    expect(tap.start(() => {})).toBe(false);
    expect(tap.isRunning()).toBe(false);
  });

  it('releases the decoded PCM on detach', () => {
    const tap = createNativeRmsTap();
    tap.prepare(makePcmWav(tone(200, 0.2)));
    tap.start(() => {});
    tap.release();
    expect(tap.hasAudio()).toBe(false);
    expect(tap.isRunning()).toBe(false);
    expect(tap.sampleAt(0)).toBeNull();
  });

  it('anchors frames to the player position read, not the wall clock alone', async () => {
    // First half silent, second half a tone: the position read decides which
    // half a frame sees.
    const silence = new Array(12000).fill(0);
    const beep = tone(200, 0.5);
    const tap = createNativeRmsTap({
      readPositionMs: async () => 500,
      positionResyncMs: 0,
    });
    expect(tap.prepare(makePcmWav([...silence, ...beep], { sampleRate: 24000 }))).toBe(true);

    const frames: RmsFrame[] = [];
    tap.start(frame => frames.push(frame));
    // The initial resync is a microtask; let it land, then advance.
    await Promise.resolve();
    await Promise.resolve();
    jest.advanceTimersByTime(RMS_FRAME_INTERVAL_MS);
    expect(frames.length).toBe(1);
    expect(frames[0].rms).toBeGreaterThan(0.3);

    tap.release();
  });

  it('falls back to elapsed time when the position read fails', () => {
    const tap = createNativeRmsTap({
      readPositionMs: () => Promise.reject(new Error('track player unavailable')),
    });
    tap.prepare(makePcmWav(tone(200, 1)));
    const frames: RmsFrame[] = [];
    tap.start(frame => frames.push(frame));
    jest.advanceTimersByTime(RMS_FRAME_INTERVAL_MS * 2);
    expect(frames.length).toBe(2);
    expect(frames[0].rms).toBeGreaterThan(0.3);
    tap.release();
  });

  it('caps the resync read at roughly 4 Hz', async () => {
    const readPositionMs = jest.fn(async () => 100);
    const tap = createNativeRmsTap({ readPositionMs });
    tap.prepare(makePcmWav(tone(200, 1)));
    tap.start(() => {});
    await Promise.resolve();
    await Promise.resolve();

    jest.advanceTimersByTime(RMS_FRAME_INTERVAL_MS * 2);
    const afterStart = readPositionMs.mock.calls.length;
    expect(afterStart).toBeGreaterThanOrEqual(1);

    // Two more frames stay inside the 250 ms resync window.
    jest.advanceTimersByTime(RMS_FRAME_INTERVAL_MS * 2);
    expect(readPositionMs.mock.calls.length).toBe(afterStart);

    await Promise.resolve();
    jest.advanceTimersByTime(RMS_POSITION_RESYNC_MS);
    await Promise.resolve();
    expect(readPositionMs.mock.calls.length).toBeGreaterThan(afterStart);
    tap.release();
  });
});
