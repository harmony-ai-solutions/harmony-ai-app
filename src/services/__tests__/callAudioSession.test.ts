/**
 * callAudioSession — JS wrapper for the native CallAudio session modules.
 *
 * Pins enter/leave ordering, Android recorder-source switch/restore, the
 * headset-only BLUETOOTH_CONNECT request with its reason, and the graceful
 * missing-bridge no-op.
 */

import { NativeModules } from 'react-native';

const mockSetAndroidAudioSource = jest.fn();

jest.mock('../AudioRecorder', () => ({
  __esModule: true,
  default: {
    setAndroidAudioSource: (...args: any[]) => mockSetAndroidAudioSource(...args),
  },
  ANDROID_AUDIO_SOURCE_VOICE_RECOGNITION: 6,
  ANDROID_AUDIO_SOURCE_VOICE_COMMUNICATION: 7,
}));

const mockCheckPermission = jest.fn();
const mockRequestPermission = jest.fn();

jest.mock('../../utils/permissions', () => {
  const actual = jest.requireActual('../../utils/permissions');
  return {
    ...actual,
    checkPermission: (...args: any[]) => mockCheckPermission(...args),
    requestPermission: (...args: any[]) => mockRequestPermission(...args),
  };
});

jest.mock('../../utils/logger', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  return { createLogger: () => logger, __logger: logger };
});

import {
  enterCallAudioSession,
  leaveCallAudioSession,
  resetCallAudioSessionForTests,
} from '../callAudioSession';
import { PERMISSIONS, PermissionResult } from '../../utils/permissions';

const RATIONALE = {
  title: 'Use a Bluetooth headset in calls',
  message: 'Allow Bluetooth access while call mode is open?',
  buttonPositive: 'Allow',
};

type Bridge = { enterCallMode: jest.Mock; leaveCallMode: jest.Mock };

function setBridge(bridge: Bridge | undefined) {
  if (bridge) {
    (NativeModules as Record<string, unknown>).CallAudio = bridge;
  } else {
    delete (NativeModules as Record<string, unknown>).CallAudio;
  }
}

describe('callAudioSession', () => {
  let bridge: Bridge;

  beforeEach(() => {
    jest.clearAllMocks();
    resetCallAudioSessionForTests();
    mockCheckPermission.mockResolvedValue(false);
    mockRequestPermission.mockResolvedValue(PermissionResult.DENIED);
    bridge = {
      enterCallMode: jest.fn().mockResolvedValue({ route: 'speaker', aecAvailable: false }),
      leaveCallMode: jest.fn().mockResolvedValue({ left: true }),
    };
    setBridge(bridge);
  });

  afterEach(() => {
    resetCallAudioSessionForTests();
    setBridge(undefined);
  });

  it('enters the session and switches the Android source, then restores on leave', async () => {
    const entered = await enterCallAudioSession({ bluetoothRationale: RATIONALE });

    expect(entered?.route).toBe('speaker');
    expect(mockSetAndroidAudioSource).toHaveBeenCalledWith(7);
    expect(bridge.enterCallMode).toHaveBeenCalledTimes(1);

    await leaveCallAudioSession();

    expect(bridge.leaveCallMode).toHaveBeenCalledTimes(1);
    expect(mockSetAndroidAudioSource).toHaveBeenLastCalledWith(6);
    expect(mockSetAndroidAudioSource.mock.calls.map(call => call[0])).toEqual([7, 6]);
  });

  it('asks BLUETOOTH_CONNECT with the reason only when a headset route is available, then re-enters on grant', async () => {
    bridge.enterCallMode
      .mockResolvedValueOnce({
        route: 'speaker',
        bluetoothPermissionRequired: true,
        aecAvailable: true,
      })
      .mockResolvedValueOnce({
        route: 'bluetooth_sco',
        bluetoothPermissionRequired: false,
        aecAvailable: true,
      });
    mockCheckPermission.mockResolvedValue(false);
    mockRequestPermission.mockResolvedValue(PermissionResult.GRANTED);

    const result = await enterCallAudioSession({ bluetoothRationale: RATIONALE });

    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    expect(mockRequestPermission).toHaveBeenCalledWith(
      PERMISSIONS.BLUETOOTH_CONNECT,
      RATIONALE,
    );
    expect(bridge.enterCallMode).toHaveBeenCalledTimes(2);
    expect(result?.route).toBe('bluetooth_sco');
    expect(result?.bluetoothPermissionGranted).toBe(true);
  });

  it('does not ask for Bluetooth when no headset route is reported', async () => {
    bridge.enterCallMode.mockResolvedValue({
      route: 'wired_headset',
      bluetoothPermissionRequired: false,
    });

    const result = await enterCallAudioSession({ bluetoothRationale: RATIONALE });

    expect(mockCheckPermission).not.toHaveBeenCalled();
    expect(mockRequestPermission).not.toHaveBeenCalled();
    expect(bridge.enterCallMode).toHaveBeenCalledTimes(1);
    expect(result?.route).toBe('wired_headset');
  });

  it('keeps the fallback route and does not re-enter when Bluetooth is refused', async () => {
    bridge.enterCallMode.mockResolvedValue({
      route: 'speaker',
      bluetoothPermissionRequired: true,
    });
    mockCheckPermission.mockResolvedValue(false);
    mockRequestPermission.mockResolvedValue(PermissionResult.DENIED);

    const result = await enterCallAudioSession({ bluetoothRationale: RATIONALE });

    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    expect(bridge.enterCallMode).toHaveBeenCalledTimes(1);
    expect(result?.route).toBe('speaker');
    expect(result?.bluetoothPermissionGranted).toBe(false);
  });

  it('is a no-op without the native bridge while still switching/restoring the source', async () => {
    setBridge(undefined);

    await expect(enterCallAudioSession()).resolves.toBeNull();
    await expect(leaveCallAudioSession()).resolves.toBeUndefined();
    expect(mockSetAndroidAudioSource.mock.calls.map(call => call[0])).toEqual([7, 6]);
  });
});
