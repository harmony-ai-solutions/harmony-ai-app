/**
 * NotificationSettings — the single source of truth for the app's outreach
 * notification preferences (plan 7-12 §2/§4d, §5).
 *
 * Three values, all persisted in AsyncStorage under the app's reserved
 * `@soulbits_setting_*` key convention (mirrors SettingsScreen's toggles +
 * `BiometricLockService`):
 *
 *   - `notification_transport: auto | direct | cloud | off` (default `auto`).
 *     In THIS phase the enforced effect is: `off` silences all local/in-app
 *     notifications; the other three allow them. The direct/cloud distinction
 *     becomes meaningful in steps 5/7 (wake relay + Firebase) — those agents
 *     read this SAME module.
 *   - "Hide content on lock screen" (default OFF = preview shown). When ON,
 *     local notification bodies use generic text instead of `body_preview`;
 *     in-app rendering is unaffected. Later steps (wake-relay composer) read
 *     this SAME preference.
 *   - Per-type SOCIAL notification toggles (phase 09.4, D-NTF-11): one boolean
 *     per notification-taxonomy type (ten, including `update_available`),
 *     default ON. These gate OS push DISPLAY only — the in-app feed and the
 *     bell badge stay complete, and a second device keeps its own settings.
 *     Read by the FCM social handler at receive time; there is deliberately no
 *     server preference API and no cross-device sync in v1.
 *
 * Values are cached in memory after the first read and kept current by the
 * setters, so a per-event read (the events-WS path) never hits AsyncStorage
 * more than once per process (best-effort: a storage failure falls back to the
 * default and never throws).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createLogger } from '../../utils/logger';

const log = createLogger('[NotificationSettings]');

/** The user-facing transport preference (plan 7-12 §5). */
export type NotificationTransport = 'auto' | 'direct' | 'cloud' | 'off';

/** AsyncStorage key for {@link NotificationTransport}. */
export const NOTIFICATION_TRANSPORT_KEY = '@soulbits_setting_notification_transport';
/** AsyncStorage key for the "hide content on lock screen" toggle. */
export const NOTIFICATION_HIDE_CONTENT_KEY = '@soulbits_setting_notification_hide_content';
/**
 * AsyncStorage key for the per-type social-notification toggles (D-NTF-11).
 * One JSON object mapping each {@link SocialNotificationType} to a boolean.
 * On-device only — there is deliberately NO server preference API and no
 * cross-device sync in v1.
 */
export const SOCIAL_NOTIFICATION_TYPES_KEY = '@soulbits_setting_social_notification_types';

/** Default transport — never force a path; `auto` picks the best available. */
export const DEFAULT_NOTIFICATION_TRANSPORT: NotificationTransport = 'auto';
/** Default lock-screen behavior — show the message preview. */
export const DEFAULT_HIDE_CONTENT_ON_LOCK_SCREEN = false;

const TRANSPORTS: readonly NotificationTransport[] = ['auto', 'direct', 'cloud', 'off'];

/** Type guard for a stored/parsed transport value. */
export function isNotificationTransport(value: unknown): value is NotificationTransport {
  return typeof value === 'string' && (TRANSPORTS as readonly string[]).includes(value);
}

let cachedTransport: NotificationTransport | null = null;
let cachedHideContent: boolean | null = null;

/** The current transport preference (default `auto`). Never throws. */
export async function getNotificationTransport(): Promise<NotificationTransport> {
  if (cachedTransport !== null) return cachedTransport;
  try {
    const raw = await AsyncStorage.getItem(NOTIFICATION_TRANSPORT_KEY);
    cachedTransport = isNotificationTransport(raw) ? raw : DEFAULT_NOTIFICATION_TRANSPORT;
  } catch (e) {
    log.warn('getNotificationTransport failed; defaulting to auto', e);
    cachedTransport = DEFAULT_NOTIFICATION_TRANSPORT;
  }
  return cachedTransport;
}

/** Persist the transport preference (updates the in-memory cache first). */
export async function setNotificationTransport(value: NotificationTransport): Promise<void> {
  cachedTransport = value;
  try {
    await AsyncStorage.setItem(NOTIFICATION_TRANSPORT_KEY, value);
  } catch (e) {
    log.warn('setNotificationTransport failed', e);
  }
}

/** Whether lock-screen bodies hide content (default OFF = preview shown). */
export async function getHideContentOnLockScreen(): Promise<boolean> {
  if (cachedHideContent !== null) return cachedHideContent;
  try {
    const raw = await AsyncStorage.getItem(NOTIFICATION_HIDE_CONTENT_KEY);
    cachedHideContent = raw === 'true';
  } catch (e) {
    log.warn('getHideContentOnLockScreen failed; defaulting to preview', e);
    cachedHideContent = DEFAULT_HIDE_CONTENT_ON_LOCK_SCREEN;
  }
  return cachedHideContent;
}

/** Persist the lock-screen hide-content preference (updates the cache first). */
export async function setHideContentOnLockScreen(value: boolean): Promise<void> {
  cachedHideContent = value;
  try {
    await AsyncStorage.setItem(NOTIFICATION_HIDE_CONTENT_KEY, value ? 'true' : 'false');
  } catch (e) {
    log.warn('setHideContentOnLockScreen failed', e);
  }
}

/** Prime the in-memory cache (best-effort; used by the settings screen). */
export async function loadNotificationSettings(): Promise<{
  transport: NotificationTransport;
  hideContentOnLockScreen: boolean;
}> {
  const [transport, hideContentOnLockScreen] = await Promise.all([
    getNotificationTransport(),
    getHideContentOnLockScreen(),
  ]);
  return { transport, hideContentOnLockScreen };
}

// ── Per-type social notification toggles (D-NTF-11) ────────────────────────
//
// v1 SEMANTICS, STATED HONESTLY: these toggles affect **OS push display only**.
// Every type still produces a server-side push and still lands in the in-app
// feed and the bell badge — a disabled type is discarded on the DEVICE at
// render time, not on the server. Consequences the UI must not misrepresent:
//   - the feed and badge stay complete for a disabled type;
//   - a SECOND device with its own settings still buzzes for it.
// A server-side preference store + cross-device sync is the deferred v2 item.

/**
 * The ten-value notification taxonomy (09.4-NTF-SCHEMAS.md §4) — verbatim.
 * Nine match `StubNotificationType`; `update_available` is the 09.4 addition
 * for marketplace `listing.updated` buyer fan-out.
 */
export type SocialNotificationType =
  | 'welcome'
  | 'follow'
  | 'profile_like'
  | 'image_like'
  | 'image_comment'
  | 'post_like'
  | 'post_comment'
  | 'listing_sold'
  | 'listing_purchased'
  | 'update_available';

/** Every type, in taxonomy order (the settings list + defaults derive from this). */
export const SOCIAL_NOTIFICATION_TYPES: readonly SocialNotificationType[] = [
  'welcome',
  'follow',
  'profile_like',
  'image_like',
  'image_comment',
  'post_like',
  'post_comment',
  'listing_sold',
  'listing_purchased',
  'update_available',
];

/** Default ON for every type — "all types push by default" (D-NTF-11). */
export const DEFAULT_SOCIAL_NOTIFICATION_TYPES: Readonly<Record<SocialNotificationType, boolean>> =
  SOCIAL_NOTIFICATION_TYPES.reduce(
    (acc, type) => {
      acc[type] = true;
      return acc;
    },
    {} as Record<SocialNotificationType, boolean>,
  );

/** Type guard for a taxonomy value (an unknown wire value is NOT a member). */
export function isSocialNotificationType(value: unknown): value is SocialNotificationType {
  return typeof value === 'string' && (SOCIAL_NOTIFICATION_TYPES as readonly string[]).includes(value);
}

let cachedTypes: Record<SocialNotificationType, boolean> | null = null;

/**
 * The per-type toggle map. Always returns a COMPLETE map (every taxonomy type
 * present) — an absent or partial stored value falls back to `true` per type,
 * so a newly-added type is enabled rather than silently muted.
 */
export async function getSocialNotificationTypes(): Promise<
  Record<SocialNotificationType, boolean>
> {
  if (cachedTypes !== null) return { ...cachedTypes };
  try {
    const raw = await AsyncStorage.getItem(SOCIAL_NOTIFICATION_TYPES_KEY);
    cachedTypes = parseTypes(raw);
  } catch (e) {
    log.warn('getSocialNotificationTypes failed; defaulting to all-enabled', e);
    cachedTypes = { ...DEFAULT_SOCIAL_NOTIFICATION_TYPES };
  }
  return { ...cachedTypes };
}

/** Whether pushes of `type` may be displayed on this device (default true). */
export async function isSocialNotificationTypeEnabled(
  type: SocialNotificationType,
): Promise<boolean> {
  const types = await getSocialNotificationTypes();
  return types[type] !== false;
}

/** Persist one type's toggle (updates the in-memory cache first). */
export async function setSocialNotificationTypeEnabled(
  type: SocialNotificationType,
  enabled: boolean,
): Promise<void> {
  const current = await getSocialNotificationTypes();
  current[type] = enabled;
  cachedTypes = current;
  try {
    await AsyncStorage.setItem(SOCIAL_NOTIFICATION_TYPES_KEY, JSON.stringify(current));
  } catch (e) {
    log.warn('setSocialNotificationTypeEnabled failed', e);
  }
}

/** Persist the whole toggle map at once (settings-screen bulk save). */
export async function setSocialNotificationTypes(
  types: Record<SocialNotificationType, boolean>,
): Promise<void> {
  const merged: Record<SocialNotificationType, boolean> = { ...DEFAULT_SOCIAL_NOTIFICATION_TYPES };
  for (const type of SOCIAL_NOTIFICATION_TYPES) {
    merged[type] = types[type] !== false;
  }
  cachedTypes = merged;
  try {
    await AsyncStorage.setItem(SOCIAL_NOTIFICATION_TYPES_KEY, JSON.stringify(merged));
  } catch (e) {
    log.warn('setSocialNotificationTypes failed', e);
  }
}

/** Parse a stored map, filling every taxonomy type (unknown keys dropped). */
function parseTypes(raw: string | null): Record<SocialNotificationType, boolean> {
  const merged: Record<SocialNotificationType, boolean> = { ...DEFAULT_SOCIAL_NOTIFICATION_TYPES };
  if (!raw) return merged;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return merged;
    for (const type of SOCIAL_NOTIFICATION_TYPES) {
      const value = (parsed as Record<string, unknown>)[type];
      if (typeof value === 'boolean') merged[type] = value;
    }
  } catch (e) {
    log.warn('Stored social notification types were unparseable; using defaults', e);
  }
  return merged;
}

/** Test-only: drop the cache so suites are order-independent. */
export function __resetNotificationSettingsForTests(): void {
  cachedTransport = null;
  cachedHideContent = null;
  cachedTypes = null;
}

export default {
  getNotificationTransport,
  setNotificationTransport,
  getHideContentOnLockScreen,
  setHideContentOnLockScreen,
  loadNotificationSettings,
  isNotificationTransport,
  getSocialNotificationTypes,
  setSocialNotificationTypes,
  setSocialNotificationTypeEnabled,
  isSocialNotificationTypeEnabled,
  isSocialNotificationType,
};
