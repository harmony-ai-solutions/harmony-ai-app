/**
 * CallModeOpenMic — the open-microphone loop of task 2-1.
 *
 * Pins:
 *  - stream opened with phone device type + auto VAD/return mode, PCM feed
 *    registered before the recorder starts;
 *  - phrases lasting >= 400 ms are sent once, in order, with WAV audio + text;
 *  - shorter phrases are dropped and counted;
 *  - stop tears down source/recorder/stream and emits STT_STOP_LISTEN;
 *  - the dev feed replaces the microphone/recorder (no recorder start/stop);
 *  - stage listening/speech events follow the stream + voice activity.
 */

import type { StartAudioStreamOptions } from '../streaming/types';
import {
  CALL_MIC_AUDIO_FORMAT,
  CallModeOpenMic,
  MIN_PHRASE_DURATION_MS,
  type CallPhrase,
} from '../callModeOpenMic';
import { parseWavPcmBase64 } from '../../utils/audioFormat';
import type { StageEvent } from '@soulbitsai/avatar-stage';

function makePcmChunk(ms = 500): Uint8Array {
  const bytesPerMs =
    (CALL_MIC_AUDIO_FORMAT.sampleRate *
      CALL_MIC_AUDIO_FORMAT.channels *
      (CALL_MIC_AUDIO_FORMAT.bitDepth / 8)) /
    1000;
  return new Uint8Array(Math.round(bytesPerMs * ms)).fill(1);
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

function makeHarness(overrides: Partial<ConstructorParameters<typeof CallModeOpenMic>[0]> = {}) {
  const order: string[] = [];
  const stageEvents: StageEvent[] = [];
  let streamOptions: StartAudioStreamOptions | null = null;
  const handle = {
    entityId: 'claire',
    feedAudio: jest.fn(),
    stop: jest.fn().mockResolvedValue(undefined),
  };
  const unsubscribePcm = jest.fn();
  let pcmListener: ((pcm: Uint8Array) => void) | null = null;
  const startStream = jest.fn(async (options: StartAudioStreamOptions) => {
    order.push('startStream');
    streamOptions = options;
    return handle;
  });
  const subscribeLivePcm = jest.fn((listener: (pcm: Uint8Array) => void) => {
    order.push('subscribeLivePcm');
    pcmListener = listener;
    return unsubscribePcm;
  });
  const startRecorder = jest.fn(async () => {
    order.push('startRecorder');
  });
  const stopRecorder = jest.fn(async () => {
    order.push('stopRecorder');
  });
  const sendPhrase = jest.fn(async (_phrase: CallPhrase) => undefined);

  const deps: ConstructorParameters<typeof CallModeOpenMic>[0] = {
    entityId: 'claire',
    startStream,
    subscribeLivePcm,
    startRecorder,
    stopRecorder,
    sendPhrase,
    dispatchStageEvent: event => stageEvents.push(event),
    ...overrides,
  };
  const controller = new CallModeOpenMic(deps);
  return {
    controller,
    order,
    stageEvents,
    handle,
    startStream,
    subscribeLivePcm,
    unsubscribePcm,
    startRecorder,
    stopRecorder,
    sendPhrase,
    get streamOptions() {
      return streamOptions;
    },
    emitPcm(pcm: Uint8Array) {
      if (pcmListener) pcmListener(pcm);
      else {
        const opts = streamOptions;
        if (opts) {
          const direct = (overrides as any).devFeed;
          if (direct) {
            // dev feed tests drive their own onPcm callback
          }
        }
      }
    },
  };
}

describe('CallModeOpenMic', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('opens the phone stream with auto VAD, registers PCM before recorder start, and feeds audio', async () => {
    const h = makeHarness();
    await h.controller.start();

    expect(h.controller.isLive()).toBe(true);
    expect(h.startStream).toHaveBeenCalledTimes(1);
    const opts = h.streamOptions!;
    expect(opts.entityId).toBe('claire');
    expect(opts.deviceType).toBe('phone');
    expect(opts.autoVad).toBe(true);
    expect(opts.resultMode).toBe('return');
    expect(opts.format).toEqual(CALL_MIC_AUDIO_FORMAT);

    expect(h.order).toEqual(['startStream', 'subscribeLivePcm', 'startRecorder']);
    expect(h.handle.feedAudio).not.toHaveBeenCalled();
    const chunk = makePcmChunk(100);
    h.emitPcm(chunk);
    expect(h.handle.feedAudio).toHaveBeenCalledWith(chunk);

    expect(h.stageEvents.map(e => e.type)).toEqual(['STT_START_LISTEN']);
    expect(h.stageEvents[0].payload).toMatchObject({ entity_id: 'claire' });
  });

  it('sends phrases lasting >= 400 ms once, in order, with WAV audio and transcription', async () => {
    const sendGates: Array<() => void> = [];
    const seen: CallPhrase[] = [];
    const h = makeHarness({
      sendPhrase: jest.fn(
        (phrase: CallPhrase) =>
          new Promise<void>(resolve => {
            seen.push(phrase);
            sendGates.push(resolve);
          }),
      ),
    });
    await h.controller.start();
    const opts = h.streamOptions!;

    // First phrase: 600 ms.
    h.emitPcm(makePcmChunk(500));
    opts.onVoiceActivity?.(true, 1000);
    h.emitPcm(makePcmChunk(200));
    opts.onVoiceActivity?.(false, 1600);
    opts.onTranscript?.({ text: 'first phrase', messageId: 'm1' });
    // Duplicate transcript event must not send a second message.
    opts.onTranscript?.({ text: 'first phrase', messageId: 'm1' });

    // Second phrase: exactly 400 ms (at the threshold, kept).
    h.emitPcm(makePcmChunk(100));
    opts.onVoiceActivity?.(true, 5000);
    h.emitPcm(makePcmChunk(100));
    opts.onVoiceActivity?.(false, 5000 + MIN_PHRASE_DURATION_MS);
    opts.onTranscript?.({ text: 'second phrase', messageId: 'm2' });

    await flushMicrotasks();
    // First send starts; the second is queued behind it (strict order).
    expect(seen).toHaveLength(1);
    expect(seen[0].text).toBe('first phrase');
    expect(seen[0].phraseDurationMs).toBe(600);
    expect(seen[0].mimeType).toBe('audio/wav');
    const parsed = parseWavPcmBase64(seen[0].audioBase64);
    expect(parsed).not.toBeNull();
    expect(parsed?.params).toEqual(CALL_MIC_AUDIO_FORMAT);
    expect(parsed!.pcm.byteLength).toBeGreaterThan(0);
    expect(seen[0].durationSeconds).toBeGreaterThan(0);

    sendGates[0]();
    await flushMicrotasks();
    expect(seen).toHaveLength(2);
    expect(seen[1].text).toBe('second phrase');
    expect(seen[1].phraseDurationMs).toBe(400);

    sendGates[1]();
    await h.controller.flushSends();
    expect(h.controller.getStats()).toEqual({
      phrasesSent: 2,
      shortPhrasesDropped: 0,
    });

    const stageTypes = h.stageEvents.map(e => e.type);
    expect(stageTypes).toEqual([
      'STT_START_LISTEN',
      'STT_SPEECH_STARTED',
      'STT_SPEECH_STOPPED',
      'STT_SPEECH_STARTED',
      'STT_SPEECH_STOPPED',
    ]);
  });

  it('drops phrases shorter than 400 ms and counts them', async () => {
    const onShortPhraseDropped = jest.fn();
    const h = makeHarness({
      onShortPhraseDropped,
      sendPhrase: jest.fn(async () => undefined),
    });
    await h.controller.start();
    const opts = h.streamOptions!;

    opts.onVoiceActivity?.(true, 1000);
    opts.onVoiceActivity?.(false, 1000 + MIN_PHRASE_DURATION_MS - 1);
    opts.onTranscript?.({ text: 'too short', messageId: 'short-1' });
    await h.controller.flushSends();

    expect(h.sendPhrase).not.toHaveBeenCalled();
    expect(onShortPhraseDropped).toHaveBeenCalledTimes(1);
    expect(onShortPhraseDropped.mock.calls[0][0]).toBe(MIN_PHRASE_DURATION_MS - 1);
    expect(h.controller.getStats()).toEqual({
      phrasesSent: 0,
      shortPhrasesDropped: 1,
    });
  });

  it('stops the source, recorder and stream and forwards STT_STOP_LISTEN', async () => {
    const h = makeHarness();
    await h.controller.start();
    await h.controller.stop();
    await h.controller.stop(); // idempotent

    expect(h.unsubscribePcm).toHaveBeenCalledTimes(1);
    expect(h.stopRecorder).toHaveBeenCalledTimes(1);
    expect(h.handle.stop).toHaveBeenCalledTimes(1);
    expect(h.stageEvents.map(e => e.type)).toEqual([
      'STT_START_LISTEN',
      'STT_STOP_LISTEN',
    ]);
    expect(h.controller.isLive()).toBe(false);
    expect(h.controller.getState()).toBe('idle');
  });

  it('uses the development feed instead of microphone and recorder', async () => {
    let feedListener: ((pcm: Uint8Array) => void) | null = null;
    const stopFeed = jest.fn();
    const devFeed = {
      start: jest.fn(async (onPcm: (pcm: Uint8Array) => void) => {
        feedListener = onPcm;
        return stopFeed;
      }),
    };
    const h = makeHarness({ devFeed });
    await h.controller.start();

    expect(devFeed.start).toHaveBeenCalledTimes(1);
    expect(h.subscribeLivePcm).not.toHaveBeenCalled();
    expect(h.startRecorder).not.toHaveBeenCalled();

    const chunk = makePcmChunk(100);
    feedListener!(chunk);
    expect(h.handle.feedAudio).toHaveBeenCalledWith(chunk);

    await h.controller.stop();
    expect(stopFeed).toHaveBeenCalledTimes(1);
    expect(h.stopRecorder).not.toHaveBeenCalled();
    expect(h.handle.stop).toHaveBeenCalledTimes(1);
  });

  it('signals speech suppression on voice activity with short-transition info', async () => {
    const onSpeechSuppressionChange = jest.fn();
    const h = makeHarness({ onSpeechSuppressionChange });
    await h.controller.start();
    const opts = h.streamOptions!;

    opts.onVoiceActivity?.(true, 1000);
    opts.onVoiceActivity?.(false, 1600);
    opts.onVoiceActivity?.(true, 2000);
    opts.onVoiceActivity?.(false, 2100);

    expect(onSpeechSuppressionChange.mock.calls).toEqual([
      [true, undefined],
      [false, { durationMs: 600, shortTransition: false }],
      [true, undefined],
      [false, { durationMs: 100, shortTransition: true }],
    ]);
  });

  it('does not emit a late suppression release while stopping', async () => {
    const onSpeechSuppressionChange = jest.fn();
    const h = makeHarness({ onSpeechSuppressionChange });
    await h.controller.start();
    const opts = h.streamOptions!;

    opts.onVoiceActivity?.(true, 1000);
    expect(onSpeechSuppressionChange).toHaveBeenCalledTimes(1);

    const stopPromise = h.controller.stop();
    opts.onVoiceActivity?.(false, 1600);
    await stopPromise;

    expect(onSpeechSuppressionChange).toHaveBeenCalledTimes(1);
  });

  it('sends a final phrase whose transcript arrives while handle.stop() is in its grace', async () => {
    const h = makeHarness();
    let resolveHandleStop!: () => void;
    h.handle.stop.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          resolveHandleStop = resolve;
        }),
    );

    await h.controller.start();
    const opts = h.streamOptions!;
    h.emitPcm(makePcmChunk(500));
    opts.onVoiceActivity?.(true, 1000);

    const stopPromise = h.controller.stop();
    await flushMicrotasks();
    expect(h.handle.stop).toHaveBeenCalledTimes(1);

    // Engine's stop grace closes the open phrase and delivers its transcript
    // while CallModeOpenMic still awaits handle.stop().
    opts.onVoiceActivity?.(false, 1600);
    opts.onTranscript?.({ text: 'final words', messageId: 'final-1' });
    await flushMicrotasks();

    expect(h.sendPhrase).toHaveBeenCalledTimes(1);
    const phrase = h.sendPhrase.mock.calls[0][0] as CallPhrase;
    expect(phrase.text).toBe('final words');
    expect(phrase.messageId).toBe('final-1');
    expect(phrase.phraseDurationMs).toBe(600);
    expect(phrase.mimeType).toBe('audio/wav');
    const parsed = parseWavPcmBase64(phrase.audioBase64);
    expect(parsed).not.toBeNull();
    expect(parsed!.pcm.byteLength).toBeGreaterThan(0);

    resolveHandleStop();
    await stopPromise;
    await h.controller.flushSends();
    expect(h.controller.getStats()).toEqual({
      phrasesSent: 1,
      shortPhrasesDropped: 0,
    });
  });

  it('pauses and resumes the microphone for an external interruption without ending the stream', async () => {
    const h = makeHarness();
    await h.controller.start();
    const opts = h.streamOptions!;
    const chunk = makePcmChunk(100);
    h.emitPcm(chunk);
    expect(h.handle.feedAudio).toHaveBeenCalledTimes(1);

    await h.controller.pauseForInterruption();
    expect(h.controller.isPausedForInterruption()).toBe(true);
    expect(h.stopRecorder).toHaveBeenCalledTimes(1);
    expect(h.handle.stop).not.toHaveBeenCalled();
    expect(h.stageEvents.map(e => e.type)).toEqual(['STT_START_LISTEN']);

    h.emitPcm(chunk);
    opts.onVoiceActivity?.(true, 1000);
    expect(h.handle.feedAudio).toHaveBeenCalledTimes(1);

    await h.controller.resumeFromInterruption();
    expect(h.controller.isPausedForInterruption()).toBe(false);
    expect(h.startRecorder).toHaveBeenCalledTimes(2);
    expect(h.handle.stop).not.toHaveBeenCalled();

    h.emitPcm(chunk);
    expect(h.handle.feedAudio).toHaveBeenCalledTimes(2);

    await h.controller.stop();
    expect(h.stopRecorder).toHaveBeenCalledTimes(2);
    expect(h.handle.stop).toHaveBeenCalledTimes(1);
  });

  it('stops a stream that resolves after stop was requested', async () => {
    let resolveStream!: (handle: any) => void;
    const handle = {
      entityId: 'claire',
      feedAudio: jest.fn(),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    const h = makeHarness({
      startStream: jest.fn(
        () =>
          new Promise(resolve => {
            resolveStream = resolve;
          }),
      ) as any,
    });
    const startPromise = h.controller.start();
    await h.controller.stop();
    resolveStream(handle);
    await startPromise;

    expect(handle.stop).toHaveBeenCalledTimes(1);
    expect(h.subscribeLivePcm).not.toHaveBeenCalled();
    expect(h.startRecorder).not.toHaveBeenCalled();
  });
});
