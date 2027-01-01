/**
 * AudioRecorder — Android call-mode source switch and voice-note continuity.
 *
 * The voice-note recorder keeps its capture path; call mode changes only the
 * Android source to VOICE_COMMUNICATION (7) and leaving restores
 * VOICE_RECOGNITION (6), including a source change while a recording is live.
 */

import { Platform } from 'react-native';
import AudioRecord from 'react-native-audio-record';
import RNFS from 'react-native-fs';
import { AudioRecorder } from '../AudioRecorder';

jest.mock('../../utils/permissions', () => ({
  PERMISSIONS: { RECORD_AUDIO: 'android.permission.RECORD_AUDIO' },
  checkAndRequestPermission: jest.fn(() => Promise.resolve(true)),
  checkPermission: jest.fn(() => Promise.resolve(true)),
}));

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

const mockAudioRecord = AudioRecord as unknown as {
  init: jest.Mock;
  start: jest.Mock;
  stop: jest.Mock;
};
const mockRNFS = RNFS as unknown as {
  readFile: jest.Mock;
  unlink: jest.Mock;
};

describe('AudioRecorder Android source follows call mode', () => {
  const originalPlatform = (Platform as unknown as { OS: string }).OS;

  beforeEach(() => {
    jest.clearAllMocks();
    (Platform as unknown as { OS: string }).OS = 'android';
    mockAudioRecord.init.mockReset();
    mockAudioRecord.start.mockReset();
    mockAudioRecord.stop.mockReset();
    mockAudioRecord.stop.mockResolvedValue('/mock/documents/temp_recording.wav');
    mockRNFS.readFile.mockReset();
    mockRNFS.readFile.mockResolvedValue('UklGRg==');
    mockRNFS.unlink.mockReset();
    mockRNFS.unlink.mockResolvedValue(undefined);
  });

  afterEach(() => {
    (Platform as unknown as { OS: string }).OS = originalPlatform;
  });

  it('records a voice note on VOICE_RECOGNITION, uses VOICE_COMMUNICATION in a call, and restores afterwards', async () => {
    const recorder = new AudioRecorder();

    await recorder.startRecording();
    await recorder.stopRecording();
    expect(mockAudioRecord.init).toHaveBeenLastCalledWith(
      expect.objectContaining({ audioSource: 6 }),
    );

    recorder.setAndroidAudioSource(7);
    expect(recorder.getAndroidAudioSource()).toBe(7);
    await recorder.startRecording();
    await recorder.stopRecording();
    expect(mockAudioRecord.init).toHaveBeenLastCalledWith(
      expect.objectContaining({ audioSource: 7 }),
    );

    recorder.setAndroidAudioSource(6);
    expect(recorder.getAndroidAudioSource()).toBe(6);
    await recorder.startRecording();
    const afterCall = await recorder.stopRecording();

    expect(mockAudioRecord.init).toHaveBeenLastCalledWith(
      expect.objectContaining({ audioSource: 6 }),
    );
    expect(mockAudioRecord.init).toHaveBeenCalledTimes(3);
    expect(afterCall).toEqual(
      expect.objectContaining({ data: 'UklGRg==', mimeType: 'audio/wav' }),
    );
  });

  it('re-initializes after a source change that happened during a recording', async () => {
    const recorder = new AudioRecorder();

    await recorder.startRecording();
    recorder.setAndroidAudioSource(7);
    await recorder.stopRecording();

    await recorder.startRecording();
    await recorder.stopRecording();

    const sources = mockAudioRecord.init.mock.calls.map(call => call[0].audioSource);
    expect(sources).toEqual([6, 7]);
  });

  it('leaves the iOS recorder untouched by the Android source switch', async () => {
    (Platform as unknown as { OS: string }).OS = 'ios';
    const recorder = new AudioRecorder();

    recorder.setAndroidAudioSource(7);
    await recorder.startRecording();
    await recorder.stopRecording();

    expect(recorder.getAndroidAudioSource()).toBe(6);
    expect(mockAudioRecord.init).toHaveBeenCalledWith(
      expect.objectContaining({ audioSource: undefined }),
    );
  });
});
