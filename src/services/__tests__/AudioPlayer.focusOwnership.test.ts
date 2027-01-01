/**
 * AudioPlayer — native focus ownership (realtime-stage 2-6 fix).
 *
 * The CallAudio native module owns the app's ONE Android audio focus request:
 * the player must notify it when playback starts/ends and must not request or
 * handle focus itself. Outside call mode a transient focus loss pauses and the
 * gain resumes, a permanent loss stops; inside call mode the AudioPlayer stays
 * out of the call interruption path (ChatDetail cuts with cause interruption).
 */

import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import TrackPlayer from 'react-native-track-player';
import RNFS from 'react-native-fs';
import { AudioPlayer, type AudioPlaybackEvent } from '../AudioPlayer';
import { enterCallAudioSession, resetCallAudioSessionForTests } from '../callAudioSession';

jest.mock('react-native-track-player', () => ({
  __esModule: true,
  default: {
    setupPlayer: jest.fn().mockResolvedValue(undefined),
    updateOptions: jest.fn().mockResolvedValue(undefined),
    reset: jest.fn().mockResolvedValue(undefined),
    add: jest.fn().mockResolvedValue(undefined),
    play: jest.fn().mockResolvedValue(undefined),
    pause: jest.fn().mockResolvedValue(undefined),
    stop: jest.fn().mockResolvedValue(undefined),
    getProgress: jest.fn().mockResolvedValue({ position: 0, duration: 12, buffered: 0 }),
    getPlaybackState: jest.fn().mockResolvedValue({ state: 'playing' }),
    addEventListener: jest.fn(),
  },
  State: {
    None: 'none',
    Ready: 'ready',
    Playing: 'playing',
    Paused: 'paused',
    Stopped: 'stopped',
    Buffering: 'buffering',
    Loading: 'loading',
    Ended: 'ended',
    Error: 'error',
  },
  Capability: { Play: 'play', Pause: 'pause', Stop: 'stop' },
}));

jest.mock('react-native-fs', () => ({
  __esModule: true,
  default: {
    CachesDirectoryPath: '/mock/caches',
    exists: jest.fn().mockResolvedValue(true),
    mkdir: jest.fn().mockResolvedValue(undefined),
    writeFile: jest.fn().mockResolvedValue(undefined),
    readDir: jest.fn().mockResolvedValue([]),
    unlink: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../AudioRecorder', () => ({
  __esModule: true,
  default: { setAndroidAudioSource: jest.fn() },
}));

jest.mock('../../utils/permissions', () => ({
  PERMISSIONS: { BLUETOOTH_CONNECT: 'android.permission.BLUETOOTH_CONNECT' },
  PermissionResult: { GRANTED: 'granted' },
  checkPermission: jest.fn().mockResolvedValue(true),
  requestPermission: jest.fn().mockResolvedValue('granted'),
}));

const mockTrackPlayer = TrackPlayer as unknown as Record<string, jest.Mock>;
const WAV_BASE64 = 'UklGRiQAAABXQVZF';

let players: AudioPlayer[] = [];
const originalPlatform = (Platform as unknown as { OS: string }).OS;

function createBridge() {
  return {
    enterCallMode: jest.fn().mockResolvedValue({ route: 'speaker', aecAvailable: true }),
    leaveCallMode: jest.fn().mockResolvedValue({ left: true }),
    beginPlayback: jest.fn().mockResolvedValue(null),
    endPlayback: jest.fn().mockResolvedValue(null),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
  }
}

function emitFocus(
  phase: 'began' | 'ended',
  cause: 'phone_call' | 'another_app' | 'route_change' | 'other',
  willResume: boolean,
): void {
  DeviceEventEmitter.emit('callAudioInterrupted', { phase, cause, willResume });
}

async function startLoadedPlayback(
  player: AudioPlayer,
): Promise<AudioPlaybackEvent[]> {
  const events: AudioPlaybackEvent[] = [];
  player.subscribePlayback(event => events.push(event));
  await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', {
    entityId: 'char-1',
    drivesAvatar: true,
  });
  await player.resume();
  await flush();
  return events;
}

describe('AudioPlayer native focus ownership (2-6)', () => {
  let bridge: ReturnType<typeof createBridge>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockTrackPlayer.setupPlayer.mockResolvedValue(undefined);
    mockTrackPlayer.updateOptions.mockResolvedValue(undefined);
    mockTrackPlayer.reset.mockResolvedValue(undefined);
    mockTrackPlayer.add.mockResolvedValue(undefined);
    mockTrackPlayer.play.mockResolvedValue(undefined);
    mockTrackPlayer.pause.mockResolvedValue(undefined);
    mockTrackPlayer.stop.mockResolvedValue(undefined);
    mockTrackPlayer.getProgress.mockResolvedValue({ position: 0, duration: 12, buffered: 0 });
    (RNFS as any).exists.mockResolvedValue(true);
    resetCallAudioSessionForTests();
    bridge = createBridge();
    (NativeModules as Record<string, unknown>).CallAudio = bridge;
    (Platform as unknown as { OS: string }).OS = 'android';
    players = [];
  });

  afterEach(() => {
    for (const player of players) player.dispose();
    players = [];
    resetCallAudioSessionForTests();
    delete (NativeModules as Record<string, unknown>).CallAudio;
    (Platform as unknown as { OS: string }).OS = originalPlatform;
  });

  function newPlayer(): AudioPlayer {
    const player = new AudioPlayer();
    players.push(player);
    return player;
  }

  it('configures the player not to handle focus itself and notifies the module on play/pause/stop', async () => {
    const player = newPlayer();
    await player.initialize();
    expect(mockTrackPlayer.setupPlayer).toHaveBeenCalledWith(
      expect.objectContaining({ autoHandleInterruptions: false }),
    );
    expect(bridge.beginPlayback).not.toHaveBeenCalled();

    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav');
    await player.resume();
    expect(bridge.beginPlayback).toHaveBeenCalledTimes(1);

    await player.pause();
    expect(bridge.endPlayback).toHaveBeenCalledTimes(1);

    await player.resume();
    expect(bridge.beginPlayback).toHaveBeenCalledTimes(2);

    await player.stop();
    expect(bridge.endPlayback).toHaveBeenCalledTimes(2);
  });

  it('pauses on a transient loss and resumes on the gain without re-requesting focus', async () => {
    const player = newPlayer();
    const events = await startLoadedPlayback(player);
    const playCallsBefore = mockTrackPlayer.play.mock.calls.length;
    expect(bridge.beginPlayback).toHaveBeenCalledTimes(1);

    emitFocus('began', 'phone_call', true);
    await flush();

    expect(mockTrackPlayer.pause).toHaveBeenCalledTimes(1);
    expect(player.isFocusInterrupted()).toBe(true);
    expect(bridge.endPlayback).not.toHaveBeenCalled();
    expect(events.some(e => e.reason === 'paused')).toBe(true);

    // A tap-resume while focus is still lost must not play over the call.
    await player.resume();
    expect(mockTrackPlayer.play).toHaveBeenCalledTimes(playCallsBefore);

    emitFocus('ended', 'phone_call', true);
    await flush();

    expect(player.isFocusInterrupted()).toBe(false);
    expect(mockTrackPlayer.play).toHaveBeenCalledTimes(playCallsBefore + 1);
    expect(bridge.beginPlayback).toHaveBeenCalledTimes(1);
    expect(bridge.endPlayback).not.toHaveBeenCalled();
    expect(events[events.length - 1].reason).toBe('playing');
  });

  it('stops playback and releases focus on a permanent loss', async () => {
    const player = newPlayer();
    await startLoadedPlayback(player);
    mockTrackPlayer.stop.mockClear();
    mockTrackPlayer.reset.mockClear();

    emitFocus('began', 'another_app', false);
    await flush();

    expect(mockTrackPlayer.stop).toHaveBeenCalledTimes(1);
    expect(mockTrackPlayer.reset).toHaveBeenCalledTimes(1);
    expect(bridge.endPlayback).toHaveBeenCalledTimes(1);
    expect(player.isFocusInterrupted()).toBe(false);

    emitFocus('ended', 'another_app', false);
    await flush();
    expect(mockTrackPlayer.play).toHaveBeenCalledTimes(1); // initial resume only
  });

  it('in call mode a playback start uses the module focus without cutting/pausing, and ChatDetail keeps ownership', async () => {
    await enterCallAudioSession();
    const player = newPlayer();
    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav');
    await player.resume();
    await flush();

    // The module was told playback began; because call mode already owns the
    // focus, native does not issue a second request (no self-loss event).
    expect(bridge.beginPlayback).toHaveBeenCalledTimes(1);
    expect(bridge.enterCallMode).toHaveBeenCalledTimes(1);
    expect(mockTrackPlayer.pause).not.toHaveBeenCalled();
    expect(mockTrackPlayer.stop).not.toHaveBeenCalled();

    // Outside-call handling stays off while call mode is active: ChatDetail
    // performs the cut with cause interruption and sends CALL_INTERRUPTED.
    emitFocus('began', 'phone_call', true);
    await flush();
    expect(mockTrackPlayer.pause).not.toHaveBeenCalled();
    expect(mockTrackPlayer.stop).not.toHaveBeenCalled();
  });
});
