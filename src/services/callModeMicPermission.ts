/**
 * Call-mode microphone permission: asked once, with the reason.
 *
 * The first time call mode needs the microphone, Android is asked for
 * RECORD_AUDIO with an explanation copy (the rationale title/message passed to
 * PermissionsAndroid.request). The fact that the request was already made is
 * remembered app-locally so subsequent call-mode entries do not ask again; a
 * grant in system settings is picked up by the normal checkPermission probe on
 * the next foreground/entry.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  checkPermission,
  PERMISSIONS,
  PermissionResult,
  requestPermission,
  type PermissionRationale,
} from '../utils/permissions';
import { createLogger } from '../utils/logger';

const log = createLogger('[CallModeMicPermission]');

export const CALL_MIC_PERMISSION_ASKED_KEY = '@soulbits_call_mic_permission_asked';

let askedCache: boolean | undefined;

async function getAsked(): Promise<boolean> {
  if (askedCache !== undefined) return askedCache;
  try {
    const raw = await AsyncStorage.getItem(CALL_MIC_PERMISSION_ASKED_KEY);
    askedCache = raw === '1' || raw === 'true';
  } catch (error) {
    log.warn('Failed to read call microphone permission marker:', error);
    askedCache = false;
  }
  return askedCache;
}

async function markAsked(): Promise<void> {
  askedCache = true;
  try {
    await AsyncStorage.setItem(CALL_MIC_PERMISSION_ASKED_KEY, '1');
  } catch (error) {
    log.warn('Failed to persist call microphone permission marker:', error);
  }
}

/**
 * Ensure RECORD_AUDIO for call mode. Returns true when already granted or
 * granted by this request. When already asked once and not granted, returns
 * false without prompting again.
 */
export async function ensureCallMicPermission(
  rationale: PermissionRationale,
): Promise<boolean> {
  const granted = await checkPermission(PERMISSIONS.RECORD_AUDIO);
  if (granted) return true;
  if (await getAsked()) return false;

  await markAsked();
  const result = await requestPermission(PERMISSIONS.RECORD_AUDIO, rationale);
  return result === PermissionResult.GRANTED;
}

/** Test seam: forget the in-memory "already asked" flag. */
export function resetCallMicPermissionForTests(): void {
  askedCache = undefined;
}

export default ensureCallMicPermission;
