/**
 * callAudioSession — JS wrapper around the native CallAudio session modules
 * (realtime-stage 2-1b and 2-6).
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
 *    the speaker/wired route in place and never breaks call mode);
 *  - subscribes to the native `callAudioInterrupted` notice (2-6) and exposes
 *    the route re-assertion used when an external interruption ends;
 *  - tells the native module when app playback starts/ends (2-6 focus
 *    ownership): the module holds call focus for call mode and media focus for
 *    chat previews, while the player itself no longer requests focus.
 *
 * A missing native module (jest / web / bare environment) is a logged no-op so
 * the call-mode UI keeps working; the wrapper never throws into render paths.
 */

import { NativeEventEmitter, NativeModules } from 'react-native';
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

export type CallInterruptionCause =
  | 'phone_call'
  | 'another_app'
  | 'route_change'
  | 'other';

export type CallAudioInterruptionPhase = 'began' | 'ended';

export interface CallAudioInterruptedEvent {
  phase: CallAudioInterruptionPhase;
  cause: CallInterruptionCause;
  willResume: boolean;
}

export const CALL_AUDIO_INTERRUPTED_EVENT = 'callAudioInterrupted';

const CALL_INTERRUPTION_CAUSES: ReadonlySet<string> = new Set([
  'phone_call',
  'another_app',
  'route_change',
  'other',
]);

/** Validate one native `callAudioInterrupted` notice; unknown causes map to `other`. */
export function normalizeCallAudioInterruptedEvent(
  raw: unknown,
): CallAudioInterruptedEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const phase =
    value.phase === 'began' || value.phase === 'ended' ? value.phase : null;
  if (!phase) return null;
  const rawCause = typeof value.cause === 'string' ? value.cause : '';
  const cause: CallInterruptionCause = CALL_INTERRUPTION_CAUSES.has(rawCause)
    ? (rawCause as CallInterruptionCause)
    : 'other';
  return {
    phase,
    cause,
    willResume: value.willResume === true,
  };
}

interface CallAudioBridge {
  enterCallMode(): Promise<CallAudioSessionResult | null | undefined>;
  leaveCallMode(): Promise<unknown>;
  beginPlayback?(): Promise<unknown>;
  endPlayback?(): Promise<unknown>;
  addListener?(eventName: string): void;
  removeListeners?(count: number): void;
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

/**
 * Re-assert the native session/route after an external interruption ends.
 * `enterCallMode` is idempotent: while active it re-applies the communication
 * mode and pins the current route without re-saving/overwriting the saved
 * state or re-requesting permissions.
 */
export async function reassertCallAudioRoute(): Promise<CallAudioSessionResult | null> {
  if (!sessionActive) return null;
  const bridge = getBridge();
  if (!bridge) return null;
  return callEnter(bridge, sessionEpoch);
}

/**
 * Subscribe to native external-interruption notices. Returns an unsubscribe
 * function; a missing bridge is a logged no-op subscriber.
 */
export function subscribeCallAudioInterrupted(
  listener: (event: CallAudioInterruptedEvent) => void,
): () => void {
  if (typeof listener !== 'function') return () => {};
  const bridge = getBridge();
  if (!bridge) {
    logMissingBridgeOnce();
    return () => {};
  }
  let subscription: { remove?: () => void } | null = null;
  try {
    const emitter = new NativeEventEmitter(bridge as any);
    subscription = emitter.addListener(
      CALL_AUDIO_INTERRUPTED_EVENT,
      (raw: unknown) => {
        const event = normalizeCallAudioInterruptedEvent(raw);
        if (!event) {
          log.warn('Ignored malformed callAudioInterrupted event');
          return;
        }
        try {
          listener(event);
        } catch (error) {
          log.warn('CallAudio interruption listener failed:', error);
        }
      },
    );
  } catch (error) {
    log.warn('CallAudio interruption listener unavailable:', error);
    return () => {};
  }
  return () => {
    try {
      subscription?.remove?.();
    } catch (error) {
      log.warn('CallAudio interruption unsubscribe failed:', error);
    }
  };
}

/**
 * Tell the native module the app started a playback track (chat tap,
 * preview, or call-mode auto-play). The module owns the one focus request:
 * inside call mode the call focus is already held and this changes nothing;
 * outside call mode it requests the media focus before the player starts.
 */
export async function beginCallAudioPlayback(): Promise<void> {
  const bridge = getBridge();
  if (!bridge?.beginPlayback) return;
  try {
    await bridge.beginPlayback();
  } catch (error) {
    log.warn('CallAudio.beginPlayback failed:', error);
  }
}

/** Tell the native module the app playback ended/stopped; releases media focus. */
export async function endCallAudioPlayback(): Promise<void> {
  const bridge = getBridge();
  if (!bridge?.endPlayback) return;
  try {
    await bridge.endPlayback();
  } catch (error) {
    log.warn('CallAudio.endPlayback failed:', error);
  }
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
