/**
 * Per-chat call-mode microphone mute preference.
 *
 * The HUD mute control is remembered for each conversation (keyed by the
 * engine-aligned participantKey). App-local AsyncStorage; no engine change.
 * Default is unmuted (false) so entering call mode opens the microphone.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createLogger } from '../utils/logger';

const log = createLogger('[CallModeMicPrefs]');

export const CALL_MIC_MUTED_PREFIX = '@soulbits_chat_call_mic_muted_';

const mirror = new Map<string, boolean>();

function storageKey(participantKey: string): string {
  return `${CALL_MIC_MUTED_PREFIX}${participantKey}`;
}

/** Synchronous mirror if this key was already read/written this process. */
export function getCallMicMutedSync(participantKey: string | null | undefined): boolean {
  if (!participantKey) return false;
  return mirror.get(participantKey) ?? false;
}

/** Whether the synchronous mirror already knows this chat's value. */
export function hasCallMicMutedSync(participantKey: string | null | undefined): boolean {
  return !!participantKey && mirror.has(participantKey);
}

export async function getCallMicMuted(
  participantKey: string | null | undefined,
): Promise<boolean> {
  if (!participantKey) return false;
  if (mirror.has(participantKey)) return mirror.get(participantKey) === true;
  try {
    const raw = await AsyncStorage.getItem(storageKey(participantKey));
    const muted = raw === '1' || raw === 'true';
    mirror.set(participantKey, muted);
    return muted;
  } catch (error) {
    log.warn('Failed to read call microphone mute preference:', error);
    return false;
  }
}

export async function setCallMicMuted(
  participantKey: string | null | undefined,
  muted: boolean,
): Promise<void> {
  if (!participantKey) return;
  const value = muted === true;
  mirror.set(participantKey, value);
  try {
    await AsyncStorage.setItem(storageKey(participantKey), value ? '1' : '0');
  } catch (error) {
    log.warn('Failed to persist call microphone mute preference:', error);
  }
}

/** Test seam: forget the in-memory mirror. */
export function resetCallMicPrefsForTests(): void {
  mirror.clear();
}

export default {
  getCallMicMuted,
  setCallMicMuted,
  getCallMicMutedSync,
  hasCallMicMutedSync,
};
