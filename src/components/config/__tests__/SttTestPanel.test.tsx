/**
 * SttTestPanel — STT/VAD recorder test block (persona-modules 2-2, reworked).
 *
 * Verifies:
 *  - the pure parseWavAudioParams helper (WAV header → channels/bit_depth/sample_rate)
 *  - the pure computeVadBars helper (clamping / empty / duration bounds)
 *  - offline state renders "Connect to Soulbits Engine to test" and never records
 *  - the record → stop → transcribe state machine drives AudioRecorder + the
 *    ModuleTestSessionService (both mocked): resolves the active persona, sends
 *    STT_INPUT_AUDIO with the pinned event contract, renders the transcript
 *  - the session-service error message surfaces in the error state
 */

import React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react-native';
import { SttTestPanel, computeVadBars, parseWavAudioParams } from '../SttTestPanel';

afterEach(cleanup);
beforeEach(cleanup);

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../../../utils/haptics', () => ({ hapticLightPress: jest.fn() }));

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return ({ name, ...props }: any) => React.createElement(Text, { ...props }, name);
});

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#7c3aed', secondary: '#a78bfa' },
        background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e' },
        border: { default: '#333333' },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        status: { success: '#22c55e', warning: '#f59e0b', error: '#ef4444' },
      },
    },
  }),
}));

let mockIsConnected = true;
jest.mock('../../../contexts/SyncConnectionContext', () => ({
  useSyncConnection: () => ({ isConnected: mockIsConnected, connectionStatus: {} }),
}));

jest.mock('../../themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, ThemedText: ({ children, style, ...props }: any) =>
    React.createElement(Text, { style, ...props }, children) };
});
jest.mock('../../themed/ThemedButton', () => {
  const React = require('react');
  const { Text, TouchableOpacity } = require('react-native');
  return { __esModule: true, ThemedButton: ({ label, onPress, testID, disabled, ...props }: any) =>
    React.createElement(TouchableOpacity, { testID, onPress: () => onPress(), disabled, accessibilityRole: 'button', ...props },
      React.createElement(Text, null, label)) };
});

jest.mock('../../../services/AudioRecorder', () => ({
  __esModule: true,
  default: {
    startRecording: jest.fn(),
    stopRecording: jest.fn(),
    subscribeLivePcm: jest.fn(),
    getRecordingStatus: jest.fn(() => false),
  },
}));

jest.mock('../../../services/ChatPreferencesService', () => ({
  __esModule: true,
  default: { getGlobalImpersonatedEntity: jest.fn().mockResolvedValue('claire') },
}));

jest.mock('../../../services/engine/repositories/userEntities', () => ({
  resolvePersonaId: jest.fn().mockResolvedValue('claire'),
}));

let mockRunTest: jest.Mock;
let mockCapturedSendEvents: any[];
jest.mock('../../../services/voiceInput/moduleTestSessionService', () => {
  const actual = jest.requireActual('../../../services/voiceInput/moduleTestSessionService');
  class ModuleTestSessionError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'ModuleTestSessionError';
    }
  }
  return {
    __esModule: true,
    runTest: jest.fn(),
    ModuleTestSessionError: actual.ModuleTestSessionError ?? ModuleTestSessionError,
  };
});

jest.mock('../../../services/streaming/streamingService', () => ({
  __esModule: true,
  startAudioStream: jest.fn(),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import AudioRecorder from '../../../services/AudioRecorder';
import ChatPreferencesService from '../../../services/ChatPreferencesService';
import { resolvePersonaId } from '../../../services/engine/repositories/userEntities';
import { runTest, ModuleTestSessionError } from '../../../services/voiceInput/moduleTestSessionService';
import { startAudioStream } from '../../../services/streaming/streamingService';
import {
  LOCAL_VAD_MODEL_PROMPT_CHOICE_KEY,
  refreshLocalVadModelStatus,
  resetLocalVadModelServiceForTests,
  setLocalVadModelClientForTests,
  setLocalVadModelPollIntervalForTests,
} from '../../../services/vad/localVadModelService';

const mockStartRecording = (AudioRecorder as any).startRecording as jest.Mock;
const mockStopRecording = (AudioRecorder as any).stopRecording as jest.Mock;
const mockSubscribeLivePcm = (AudioRecorder as any).subscribeLivePcm as jest.Mock;
mockRunTest = runTest as jest.Mock;
const mockStartAudioStream = startAudioStream as jest.Mock;

async function flush() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

// ── WAV fixture: minimal 44-byte mono / 16-bit / 16 kHz RIFF header ──────────
function makeWavBase64(header: Partial<{ channels: number; sampleRate: number; bitDepth: number }> = {}): string {
  const channels = header.channels ?? 1;
  const sampleRate = header.sampleRate ?? 16000;
  const bitDepth = header.bitDepth ?? 16;
  const bytesPerSample = bitDepth / 8;
  const byteRate = sampleRate * channels * bytesPerSample;
  const blockAlign = channels * bytesPerSample;
  const buffer = Buffer.alloc(44);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitDepth, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(0, 40);
  return buffer.toString('base64');
}

const wavBase64 = makeWavBase64();

describe('parseWavAudioParams — pure WAV header helper', () => {
  it('reads channels / sample_rate / bit_depth from a RIFF/WAVE header', () => {
    expect(parseWavAudioParams(wavBase64)).toEqual({ channels: 1, sampleRate: 16000, bitDepth: 16 });
    const stereo48k = makeWavBase64({ channels: 2, sampleRate: 48000, bitDepth: 24 });
    expect(parseWavAudioParams(stereo48k)).toEqual({ channels: 2, sampleRate: 48000, bitDepth: 24 });
  });

  it('returns null for a short or non-RIFF payload', () => {
    expect(parseWavAudioParams('QUJDRA==')).toBeNull(); // "ABCD", 4 bytes
    expect(parseWavAudioParams(Buffer.from('not a wav file at all').toString('base64'))).toBeNull();
  });
});

describe('computeVadBars — pure VAD layout helper', () => {
  it('maps segments to percentage left/width against the duration', () => {
    expect(
      computeVadBars(
        [
          { start_ms: 0, end_ms: 1000 },
          { start_ms: 1000, end_ms: 2000 },
        ],
        2000,
      ),
    ).toEqual([
      { left: 0, width: 50 },
      { left: 50, width: 50 },
    ]);
  });

  it('clamps segments outside [0, duration] and returns a non-negative width', () => {
    const bars = computeVadBars([{ start_ms: -100, end_ms: 5000 }], 2000);
    expect(bars).toEqual([{ left: 0, width: 100 }]);
  });

  it('returns [] for empty segments or a zero duration', () => {
    expect(computeVadBars([], 2000)).toEqual([]);
    expect(computeVadBars([{ start_ms: 0, end_ms: 1000 }], 0)).toEqual([]);
  });
});

describe('SttTestPanel — state machine + offline handling', () => {
  let liveStreamHandle: {
    entityId: string;
    feedAudio: jest.Mock;
    stop: jest.Mock;
  };
  const liveHandle = () => ({
    entityId: 'claire',
    feedAudio: jest.fn(),
    stop: jest.fn().mockResolvedValue(undefined),
  });

  let mockGetVadStatus: jest.Mock;
  let mockDownloadVad: jest.Mock;

  const flushTimers = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await flush();
  };

  const localVadDto = (status: string, extra: Record<string, unknown> = {}) => ({
    status,
    version: '6.3',
    size: 1250932,
    sha256: '59892301a48e373121ff29ef512598b4e5ff7ebba1a461e05d490fb3c21b354b',
    ...extra,
  });

  beforeEach(() => {
    mockIsConnected = true;
    jest.clearAllMocks();
    resetLocalVadModelServiceForTests();
    setLocalVadModelPollIntervalForTests(0);
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    mockGetVadStatus = jest.fn().mockResolvedValue(localVadDto('absent'));
    mockDownloadVad = jest.fn();
    setLocalVadModelClientForTests({
      getVadModelStatus: mockGetVadStatus,
      downloadVadModel: mockDownloadVad,
    });
    mockCapturedSendEvents = [];
    liveStreamHandle = liveHandle();
    mockStartRecording.mockResolvedValue(undefined);
    mockStopRecording.mockResolvedValue({ data: wavBase64, mimeType: 'audio/wav', duration: 1.5 });
    mockSubscribeLivePcm.mockReturnValue(() => undefined);
    mockStartAudioStream.mockResolvedValue(liveStreamHandle);
    mockRunTest.mockImplementation(async (_entityId: string, fn: any) => {
      mockCapturedSendEvents = [];
      return fn({
        sendEvent: async (ev: any) => { mockCapturedSendEvents.push(ev); },
        awaitEvent: async () => {
          const stt = mockCapturedSendEvents.find((e: any) => e.event_type === 'STT_INPUT_AUDIO');
          const messageId = stt?.payload?.message_id;
          return { event_type: 'STT_OUTPUT_TEXT', status: 'NEW', payload: { message_id: messageId, content: 'hello world' } };
        },
      });
    });
  });

  it('renders the offline state and never records when disconnected', async () => {
    mockIsConnected = false;
    const utils = await render(<SttTestPanel />);
    await flush();

    expect(utils.getByText('offlineTitle')).toBeTruthy();
    // No record button is offered offline.
    expect(utils.queryByTestId('stt-record-button')).toBeNull();
    expect(mockStartRecording).not.toHaveBeenCalled();
  });

  // ── Live test (default primary mode) ─────────────────────────────────────────
  it('live mode opens a streaming session, feeds LIVE PCM, teardown on stop', async () => {
    const utils = await render(<SttTestPanel enabled />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    // The streaming service is called with the resolved persona entity + the
    // engine's pinned format + pull options.
    expect(mockStartAudioStream).toHaveBeenCalledTimes(1);
    const opts = mockStartAudioStream.mock.calls[0][0];
    expect(opts.entityId).toBe('claire');
    expect(opts.deviceType).toBe('debug');
    expect(opts.format).toEqual({ channels: 1, bitDepth: 16, sampleRate: 16000 });
    expect(opts.autoVad).toBe(true);
    expect(opts.resultMode).toBe('return');

    // The mic feed is wired live: subscribeLivePcm → handle.feedAudio.
    expect(AudioRecorder.startRecording).toHaveBeenCalledTimes(1);
    expect(mockSubscribeLivePcm).toHaveBeenCalledTimes(1);
    const feed = mockSubscribeLivePcm.mock.calls[0][0];
    feed(new Uint8Array([1, 2, 3, 4]));
    expect(liveStreamHandle.feedAudio).toHaveBeenCalledWith(new Uint8Array([1, 2, 3, 4]));

    // A streamed transcript accumulates live.
    const onTranscript = mockStartAudioStream.mock.calls[0][0].onTranscript;
    await act(async () => onTranscript({ text: 'hello live' }));
    expect(utils.getByTestId('stt-live-transcript')).toBeTruthy();
    expect(utils.getByText('hello live')).toBeTruthy();

    // Stop → STOP_LISTEN teardown + mic release.
    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    expect(liveStreamHandle.stop).toHaveBeenCalledTimes(1);
    expect(mockStopRecording).toHaveBeenCalledTimes(1);
    // One-shot path not used.
    expect(mockRunTest).not.toHaveBeenCalled();
  });

  it('tracks STT_SPEECH_STARTED / STOPPED and accumulates live VAD segment bars', async () => {
    const utils = await render(<SttTestPanel enabled />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    const opts = mockStartAudioStream.mock.calls[0][0];
    expect(typeof opts.onVoiceActivity).toBe('function');

    const base = Date.now();
    await act(async () => opts.onVoiceActivity(true, base));
    expect(utils.getByText(/STT_SPEECH_STARTED · Voice Detected/)).toBeTruthy();

    await act(async () => opts.onVoiceActivity(false, base + 500));
    expect(utils.getByText(/STT_SPEECH_STOPPED · Waiting for voice/)).toBeTruthy();

    // The completed [start, end] interval populates the live timeline.
    expect(utils.getByTestId('stt-vad-timeline')).toBeTruthy();
    expect(utils.getByTestId('stt-live-vad-bar-0')).toBeTruthy();

    // A second utterance accumulates a second bar.
    await act(async () => opts.onVoiceActivity(true, base + 800));
    await act(async () => opts.onVoiceActivity(false, base + 1200));
    expect(utils.getByTestId('stt-live-vad-bar-1')).toBeTruthy();
  });

  it('live mode uses the explicit entityId override (skips persona resolution)', async () => {
    const utils = await render(<SttTestPanel enabled entityId="ai-entity-1" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    expect(mockStartAudioStream.mock.calls[0][0].entityId).toBe('ai-entity-1');
    expect(ChatPreferencesService.getGlobalImpersonatedEntity).not.toHaveBeenCalled();
    expect(resolvePersonaId).not.toHaveBeenCalled();
  });

  // ── Quick test (secondary one-shot path) ─────────────────────────────────────
  it('quick mode resolves the active persona, sends STT_INPUT_AUDIO, renders the transcript', async () => {
    const utils = await render(<SttTestPanel />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-mode-quick'));
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    expect(mockStartRecording).toHaveBeenCalledTimes(1);

    // Record → stop (the same button now says Stop).
    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    expect(mockStopRecording).toHaveBeenCalledTimes(1);
    expect(mockStartAudioStream).not.toHaveBeenCalled(); // one-shot path, not live

    // The session service is called with the resolved persona entity id.
    expect(ChatPreferencesService.getGlobalImpersonatedEntity).toHaveBeenCalledTimes(1);
    expect(resolvePersonaId).toHaveBeenCalledWith('claire');
    expect(mockRunTest).toHaveBeenCalledWith('claire', expect.any(Function));

    // The STT_INPUT_AUDIO event matches the pinned eventserver contract.
    const sttEvent = mockCapturedSendEvents.find((e: any) => e.event_type === 'STT_INPUT_AUDIO');
    expect(sttEvent).toBeTruthy();
    expect(sttEvent.payload.result_mode).toBe('return');
    expect(sttEvent.payload.audio_data).toEqual({
      audio_bytes: wavBase64,
      channels: 1,
      bit_depth: 16,
      sample_rate: 16000,
    });

    expect(utils.getByTestId('stt-transcript')).toBeTruthy();
    expect(utils.getByText('hello world')).toBeTruthy();
  });

  it('quick mode uses the explicit entityId override when present (skips persona resolution)', async () => {
    const utils = await render(<SttTestPanel enabled entityId="ai-entity-1" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-mode-quick'));
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    // No persona resolution — the explicit entity context wins.
    expect(ChatPreferencesService.getGlobalImpersonatedEntity).not.toHaveBeenCalled();
    expect(resolvePersonaId).not.toHaveBeenCalled();
    expect(mockRunTest).toHaveBeenCalledWith('ai-entity-1', expect.any(Function));
  });

  it('quick mode renders the "no VAD segments" note (one-shot mode has no live VAD segments)', async () => {
    const utils = await render(<SttTestPanel />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-mode-quick'));
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    expect(utils.getByText('noVadSegments')).toBeTruthy();
    expect(utils.queryByTestId('stt-vad-timeline')).toBeNull();
  });

  it('quick mode surfaces the session-service error message', async () => {
    mockRunTest.mockRejectedValue(new ModuleTestSessionError('undecodable audio'));
    const utils = await render(<SttTestPanel />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-mode-quick'));
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    expect(utils.getByTestId('stt-error')).toBeTruthy();
    expect(utils.getByText(/undecodable audio/)).toBeTruthy();
  });

  // ── Local Silero VAD model gate ───────────────────────────────────────────
  it('local provider with the model absent blocks the live test and offers the prompt', async () => {
    mockGetVadStatus.mockResolvedValue(localVadDto('absent'));
    const utils = await render(<SttTestPanel enabled vadProvider="local" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    expect(mockStartAudioStream).not.toHaveBeenCalled();
    expect(utils.getByTestId('stt-local-model-gate')).toBeTruthy();
    expect(utils.getByText('localModelLiveGateAbsent')).toBeTruthy();
    expect(utils.getByTestId('local-vad-model-prompt')).toBeTruthy();
    expect(utils.getByTestId('local-vad-model-prompt-line')).toBeTruthy();
    expect(utils.getByTestId('local-vad-model-prompt-source')).toBeTruthy();
    expect(utils.getByTestId('local-vad-model-prompt-download')).toBeTruthy();
  });

  it('local provider prompt is shown once and not again after the choice', async () => {
    mockGetVadStatus.mockResolvedValue(localVadDto('absent'));
    const utils = await render(<SttTestPanel enabled vadProvider="local" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    expect(utils.getByTestId('local-vad-model-prompt')).toBeTruthy();

    await fireEvent.press(utils.getByTestId('local-vad-model-prompt-dismiss'));
    await flush();
    expect(utils.queryByTestId('local-vad-model-prompt')).toBeNull();
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      LOCAL_VAD_MODEL_PROMPT_CHOICE_KEY,
      'dismissed',
    );

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    expect(utils.queryByTestId('local-vad-model-prompt')).toBeNull();
    expect(utils.getByTestId('stt-local-model-gate')).toBeTruthy();
    expect(mockStartAudioStream).not.toHaveBeenCalled();
  });

  it('local provider with the model ready runs the live test', async () => {
    mockGetVadStatus.mockResolvedValue(localVadDto('ready'));
    const utils = await render(<SttTestPanel enabled vadProvider="local" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    expect(utils.queryByTestId('local-vad-model-prompt')).toBeNull();
    expect(utils.queryByTestId('stt-local-model-gate')).toBeNull();
    expect(mockStartAudioStream).toHaveBeenCalledTimes(1);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
  });

  it('local provider shows download progress, then the failure with a retry', async () => {
    let pollStatus = 'absent';
    let pollError: string | undefined;
    mockGetVadStatus.mockImplementation(() =>
      Promise.resolve(localVadDto(pollStatus, pollError ? { error: pollError } : {})),
    );
    mockDownloadVad.mockResolvedValue(localVadDto('downloading'));
    const utils = await render(<SttTestPanel enabled vadProvider="local" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    setLocalVadModelPollIntervalForTests(10);
    pollStatus = 'downloading';
    await fireEvent.press(utils.getByTestId('local-vad-model-prompt-download'));
    await flush();
    expect(utils.getByTestId('local-vad-model-prompt-progress')).toBeTruthy();
    expect(utils.getByText('localModelDownloading')).toBeTruthy();
    await flushTimers();

    // The next poll reports a failed download; the prompt explains it + retry.
    pollStatus = 'failed';
    pollError = 'hash mismatch';
    await flushTimers();
    expect(utils.getByTestId('local-vad-model-prompt-error')).toBeTruthy();
    expect(utils.getByTestId('local-vad-model-prompt-retry')).toBeTruthy();
    expect(mockStartAudioStream).not.toHaveBeenCalled();

    // Retry reaches ready → the prompt closes and the waiting live start runs.
    pollStatus = 'ready';
    pollError = undefined;
    mockDownloadVad.mockResolvedValue(localVadDto('ready'));
    await fireEvent.press(utils.getByTestId('local-vad-model-prompt-retry'));
    await flushTimers();
    await flush();
    expect(utils.queryByTestId('local-vad-model-prompt')).toBeNull();
    expect(mockStartAudioStream).toHaveBeenCalledTimes(1);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
  });

  it('auto-starts the waiting live test exactly once when the model becomes ready', async () => {
    let ready = false;
    mockGetVadStatus.mockImplementation(() =>
      Promise.resolve(localVadDto(ready ? 'ready' : 'absent')),
    );
    mockDownloadVad.mockImplementation(() => {
      ready = true;
      return Promise.resolve(localVadDto('ready'));
    });
    const utils = await render(<SttTestPanel enabled vadProvider="local" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    expect(utils.getByTestId('local-vad-model-prompt')).toBeTruthy();
    expect(mockStartAudioStream).not.toHaveBeenCalled();

    // A second press while waiting does not queue a second start.
    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    expect(mockStartAudioStream).not.toHaveBeenCalled();

    await fireEvent.press(utils.getByTestId('local-vad-model-prompt-download'));
    await flushTimers();
    await flush();

    expect(utils.queryByTestId('local-vad-model-prompt')).toBeNull();
    expect(utils.queryByTestId('stt-local-model-gate')).toBeNull();
    expect(mockStartAudioStream).toHaveBeenCalledTimes(1);
    expect(mockStartRecording).toHaveBeenCalledTimes(1);
  });

  it('Not now forgets the waiting start so model readiness starts nothing', async () => {
    let ready = false;
    mockGetVadStatus.mockImplementation(() =>
      Promise.resolve(localVadDto(ready ? 'ready' : 'absent')),
    );
    const utils = await render(<SttTestPanel enabled vadProvider="local" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    expect(utils.getByTestId('local-vad-model-prompt')).toBeTruthy();

    await fireEvent.press(utils.getByTestId('local-vad-model-prompt-dismiss'));
    await flush();
    expect(utils.queryByTestId('local-vad-model-prompt')).toBeNull();

    ready = true;
    await act(async () => {
      await refreshLocalVadModelStatus();
    });
    await flush();

    expect(mockStartAudioStream).not.toHaveBeenCalled();
    expect(mockStartRecording).not.toHaveBeenCalled();
  });

  it('older engine 404 is unknown: no prompt, live test still attempted', async () => {
    mockGetVadStatus.mockRejectedValue(Object.assign(new Error('not found'), { status: 404 }));
    const utils = await render(<SttTestPanel enabled vadProvider="local" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();

    expect(utils.queryByTestId('local-vad-model-prompt')).toBeNull();
    expect(utils.queryByTestId('stt-local-model-gate')).toBeNull();
    expect(mockStartAudioStream).toHaveBeenCalledTimes(1);
  });

  // Kept last: manual cleanup inside a test leaves the RNTL root unmounted for
  // any test that renders after it in this suite.
  it('leaving the panel forgets the waiting start', async () => {
    let ready = false;
    mockGetVadStatus.mockImplementation(() =>
      Promise.resolve(localVadDto(ready ? 'ready' : 'absent')),
    );
    const utils = await render(<SttTestPanel enabled vadProvider="local" />);
    await flush();

    await fireEvent.press(utils.getByTestId('stt-record-button'));
    await flush();
    expect(utils.getByTestId('local-vad-model-prompt')).toBeTruthy();

    cleanup();
    ready = true;
    await act(async () => {
      await refreshLocalVadModelStatus();
    });
    await flush();

    expect(mockStartAudioStream).not.toHaveBeenCalled();
  });
});
