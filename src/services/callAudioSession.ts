/**
 * callAudioSession — JS wrapper around the native CallAudio session modules
 * (realtime-stage 2-1b).
 *
 * Call mode enters on `avatarMode === 'fullscreen'` and leaves when the mode
 * ends. This wrapper:
 *  - switches the Android recorder source to VOICE_COMMUNICATION on enter and
 *    restores VOICE_RECOGNITION on leave (the iOS recorder ignores the source;
 *    its category is owned by the shared playAndRecord session instead);
 *  - calls the native `CallAudio` module (`android/.../audio/CallAudioModule.kt`
 *    and `ios/CallAudio/CallAudioSessionModule.swift`);
 *  - on Android, when the native side reports that a Bluetooth SCO headset is
 *    available but BLUETOOTH_CONNECT is not granted, asks for that permission
 *    with the caller's reason and re-enters once if granted (a refusal leaves
 *    the speaker/wired route in place and never breaks call mode).
 *
 * A missing native module (jest / web / bare environment) is a logged no-op so
 * the call-mode UI keeps working; the wrapper never throws into render paths.
 */

import { NativeModules } from 'react-native';
import AudioRecorder from './AudioRecorder';
import {
  checkPermission,
  PERMISSIONS,
  PermissionResult,
  requestPermission,
  type PermissionRationale,
} from '../utils/permissions';
import { createLogger } from '../utils/logger';

const log = createLogger('[CallAudioSession]');

// MediaRecorder.AudioSource values (kept local so partial test doubles of
// AudioRecorder need only the method, not extra exports).
const ANDROID_AUDIO_SOURCE_VOICE_COMMUNICATION = 7;
const ANDROID_AUDIO_SOURCE_VOICE_RECOGNITION = 6;

const DEFAULT_BLUETOOTH_RATIONALE: PermissionRationale = {
  title: 'Use a Bluetooth headset in calls',
  message:
    'Call mode can route the call audio to your Bluetooth headset. Allow Bluetooth access while call mode is open?',
  buttonPositive: 'Allow',
};

export type CallAudioRoute =
  | 'speaker'
  | 'wired_headset'
  | 'bluetooth_sco'
  | 'bluetooth_headset'
  | 'receiver'
  | 'other'
  | string;

export interface CallAudioSessionResult {
  platform?: string;
  route?: CallAudioRoute;
  mode?: string;
  category?: string;
  aecAvailable?: boolean;
  bluetoothPermissionRequired?: boolean;
  bluetoothPermissionGranted?: boolean;
  [key: string]: unknown;
}

export interface EnterCallAudioSessionOptions {
  bluetoothRationale?: PermissionRationale;
}

interface CallAudioBridge {
  enterCallMode(): Promise<CallAudioSessionResult | null | undefined>;
  leaveCallMode(): Promise<unknown>;
}

let missingBridgeLogged = false;
let sessionEpoch = 0;
let sessionActive = false;

function getBridge(): CallAudioBridge | null {
  const mod = (NativeModules as Record<string, unknown>).CallAudio as
    | Partial<CallAudioBridge>
    | undefined;
  if (
    !mod ||
    typeof mod.enterCallMode !== 'function' ||
    typeof mod.leaveCallMode !== 'function'
  ) {
    return null;
  }
  return mod as CallAudioBridge;
}

function logMissingBridgeOnce(): void {
  if (missingBridgeLogged) return;
  missingBridgeLogged = true;
  log.info(
    'CallAudio native module unavailable — call audio session routing is off',
  );
}

function normalizeResult(
  value: CallAudioSessionResult | null | undefined,
): CallAudioSessionResult | null {
  if (!value || typeof value !== 'object') return null;
  return value;
}

async function callEnter(
  bridge: CallAudioBridge,
  epoch: number,
): Promise<CallAudioSessionResult | null> {
  try {
    const result = normalizeResult(await bridge.enterCallMode());
    if (epoch !== sessionEpoch || !sessionActive) return null;
    return result;
  } catch (error) {
    log.warn('CallAudio.enterCallMode failed:', error);
    return null;
  }
}

async function ensureBluetoothConnectPermission(
  rationale: PermissionRationale,
): Promise<boolean> {
  try {
    if (await checkPermission(PERMISSIONS.BLUETOOTH_CONNECT)) return true;
    const result = await requestPermission(
      PERMISSIONS.BLUETOOTH_CONNECT,
      rationale,
    );
    return result === PermissionResult.GRANTED;
  } catch (error) {
    log.warn('BLUETOOTH_CONNECT permission request failed:', error);
    return false;
  }
}

/**
 * Enter call mode's audio session. Idempotent at the native layer; JS bumps an
 * epoch so a leave during an in-flight permission prompt/enter cannot re-enter.
 */
export async function enterCallAudioSession(
  options: EnterCallAudioSessionOptions = {},
): Promise<CallAudioSessionResult | null> {
  const epoch = ++sessionEpoch;
  sessionActive = true;

  // Android only (the recorder method itself is a no-op off Android): the
  // call-mode source must be in effect before the open microphone starts.
  AudioRecorder.setAndroidAudioSource?.(ANDROID_AUDIO_SOURCE_VOICE_COMMUNICATION);

  const bridge = getBridge();
  if (!bridge) {
    logMissingBridgeOnce();
    return null;
  }

  let result = await callEnter(bridge, epoch);
  if (!result) return null;

  if (result.bluetoothPermissionRequired === true) {
    const rationale =
      options.bluetoothRationale ?? DEFAULT_BLUETOOTH_RATIONALE;
    const granted = await ensureBluetoothConnectPermission(rationale);
    if (epoch !== sessionEpoch || !sessionActive) return result;
    result = { ...result, bluetoothPermissionGranted: granted };
    if (granted) {
      const retried = await callEnter(bridge, epoch);
      if (retried) {
        result = { ...retried, bluetoothPermissionGranted: true };
      }
    } else {
      log.info('BLUETOOTH_CONNECT denied — keeping the non-Bluetooth call route');
    }
  }

  log.info(
    `Call audio session entered (route=${String(result.route ?? 'unknown')}, ` +
      `aec=${String(result.aecAvailable ?? 'n/a')})`,
  );
  return result;
}

/** Leave call mode's audio session and restore the recorder source. */
export async function leaveCallAudioSession(): Promise<void> {
  sessionEpoch += 1;
  sessionActive = false;

  AudioRecorder.setAndroidAudioSource?.(ANDROID_AUDIO_SOURCE_VOICE_RECOGNITION);

  const bridge = getBridge();
  if (!bridge) {
    logMissingBridgeOnce();
    return;
  }
  try {
    await bridge.leaveCallMode();
  } catch (error) {
    log.warn('CallAudio.leaveCallMode failed:', error);
  }
}

/** Test/diagnostic seam: whether call mode currently believes the session is held. */
export function isCallAudioSessionActive(): boolean {
  return sessionActive;
}

/** Test seam: forget module state and the one-time missing-bridge log. */
export function resetCallAudioSessionForTests(): void {
  missingBridgeLogged = false;
  sessionEpoch = 0;
  sessionActive = false;
}
