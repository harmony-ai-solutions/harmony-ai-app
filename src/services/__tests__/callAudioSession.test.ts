/**
 * callAudioSession — JS wrapper for the native CallAudio session modules.
 *
 * Pins enter/leave ordering, Android recorder-source switch/restore, the
 * headset-only BLUETOOTH_CONNECT request with its reason, and the graceful
 * missing-bridge no-op.
 */

import { DeviceEventEmitter, NativeModules } from 'react-native';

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
  CALL_AUDIO_INTERRUPTED_EVENT,
  beginCallAudioPlayback,
  endCallAudioPlayback,
  enterCallAudioSession,
  leaveCallAudioSession,
  normalizeCallAudioInterruptedEvent,
  reassertCallAudioRoute,
  resetCallAudioSessionForTests,
  subscribeCallAudioInterrupted,
} from '../callAudioSession';
import { PERMISSIONS, PermissionResult } from '../../utils/permissions';

const RATIONALE = {
  title: 'Use a Bluetooth headset in calls',
  message: 'Allow Bluetooth access while call mode is open?',
  buttonPositive: 'Allow',
};

type Bridge = {
  enterCallMode: jest.Mock;
  leaveCallMode: jest.Mock;
  beginPlayback: jest.Mock;
  endPlayback: jest.Mock;
  addListener: jest.Mock;
  removeListeners: jest.Mock;
};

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
      beginPlayback: jest.fn().mockResolvedValue(null),
      endPlayback: jest.fn().mockResolvedValue(null),
      addListener: jest.fn(),
      removeListeners: jest.fn(),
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

  it('maps every native interruption cause and phase onto the JS event', () => {
    for (const cause of ['phone_call', 'another_app', 'route_change', 'other']) {
      expect(
        normalizeCallAudioInterruptedEvent({
          phase: 'began',
          cause,
          willResume: true,
        }),
      ).toEqual({ phase: 'began', cause, willResume: true });
      expect(
        normalizeCallAudioInterruptedEvent({
          phase: 'ended',
          cause,
          willResume: false,
        }),
      ).toEqual({ phase: 'ended', cause, willResume: false });
    }
    expect(
      normalizeCallAudioInterruptedEvent({ phase: 'began', cause: 'weird' }),
    ).toEqual({ phase: 'began', cause: 'other', willResume: false });
    expect(normalizeCallAudioInterruptedEvent({ phase: 'sideways' })).toBeNull();
    expect(normalizeCallAudioInterruptedEvent(null)).toBeNull();
  });

  it('subscribes to callAudioInterrupted events and maps their native payloads', async () => {
    const listener = jest.fn();
    const unsubscribe = subscribeCallAudioInterrupted(listener);

    DeviceEventEmitter.emit(CALL_AUDIO_INTERRUPTED_EVENT, {
      phase: 'began',
      cause: 'another_app',
      willResume: false,
    });
    DeviceEventEmitter.emit(CALL_AUDIO_INTERRUPTED_EVENT, {
      phase: 'ended',
      cause: 'route_change',
      willResume: true,
    });

    expect(listener.mock.calls.map(call => call[0])).toEqual([
      { phase: 'began', cause: 'another_app', willResume: false },
      { phase: 'ended', cause: 'route_change', willResume: true },
    ]);

    unsubscribe();
    DeviceEventEmitter.emit(CALL_AUDIO_INTERRUPTED_EVENT, {
      phase: 'began',
      cause: 'phone_call',
      willResume: false,
    });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(bridge.addListener).toHaveBeenCalledWith(CALL_AUDIO_INTERRUPTED_EVENT);
  });

  it('tells the native focus owner when playback begins and ends', async () => {
    await beginCallAudioPlayback();
    await endCallAudioPlayback();
    expect(bridge.beginPlayback).toHaveBeenCalledTimes(1);
    expect(bridge.endPlayback).toHaveBeenCalledTimes(1);

    setBridge(undefined);
    await expect(beginCallAudioPlayback()).resolves.toBeUndefined();
    await expect(endCallAudioPlayback()).resolves.toBeUndefined();
  });

  it('re-asserts the native route only while call mode is active', async () => {
    expect(await reassertCallAudioRoute()).toBeNull();
    await enterCallAudioSession();
    expect(bridge.enterCallMode).toHaveBeenCalledTimes(1);

    await reassertCallAudioRoute();
    expect(bridge.enterCallMode).toHaveBeenCalledTimes(2);

    await leaveCallAudioSession();
    await reassertCallAudioRoute();
    expect(bridge.enterCallMode).toHaveBeenCalledTimes(2);
  });
});
