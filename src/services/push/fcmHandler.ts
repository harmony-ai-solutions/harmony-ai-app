/**
 * fcmHandler — the SOCIAL branch of the app's FCM handling (phase 09.4).
 *
 * ## Why this is a branch, not a second handler
 *
 * `FirebaseMessaging.ts` already owns the one and only
 * `setBackgroundMessageHandler` registration (installed from `index.js` before
 * the root component mounts), the token acquisition/refresh → `registerDevice`
 * sink, and the outreach local-render path. Registering a SECOND background
 * handler here would mean two handlers competing for every message, so this
 * module is deliberately pure logic that `FirebaseMessaging` delegates to when
 * a payload is social-shaped.
 *
 * ## The wire (09.4-NTF-SCHEMAS.md §8, D-NTF-12)
 *
 * Data-only — there is no `notification` block, because the app is the display
 * owner (D-NTF-11) and composes the localized sentence itself (D-NTF-17):
 *
 * ```
 * { type, target_id, actor_name, target_name, actor_count, unread_count }
 * ```
 *
 * ## Trust boundary (T-09.4-26)
 *
 * A data message can originate from anywhere. Every field is treated as
 * untrusted: `type` must be a member of the closed ten-value taxonomy and
 * `unread_count` must parse to a non-negative integer, or the message is
 * dropped silently. Deep-link destinations come from a FIXED per-type map —
 * never from a payload-supplied URL.
 *
 * ## v1 settings semantics, honored honestly (D-NTF-11)
 *
 * A disabled type renders **nothing** on this device, but the badge still
 * updates. The feed and badge stay complete; a second device with its own
 * settings still buzzes. The toggle is applied at RENDER time, not at receive
 * time, precisely so the badge path cannot be silently starved.
 *
 * ## Two display surfaces, each with one job
 *
 *   - **Alert rendering** reuses the app's existing native bridge
 *     (`LocalNotifications.postLocalNotification` → `SoulbitsNotifications`,
 *     which already creates its Android channel once). No second alert path.
 *   - **OS badge** uses notifee's `setBadgeCount` — the native bridge has no
 *     badge API, so this is the one job notifee does here. It is entirely
 *     optional: an unlinked/mocked notifee resolves to a no-op.
 */

import i18n from '../../contexts/I18nContext';
import { createLogger } from '../../utils/logger';
import notificationService from '../social/NotificationService';
import { postLocalNotification } from '../notifications/LocalNotifications';
import type { LocalNotificationPayload } from '../notifications/LocalNotifications';
import {
  isSocialNotificationTypeEnabled,
  isSocialNotificationType,
} from '../notifications/NotificationSettings';
import type { SocialNotificationType } from '../notifications/NotificationSettings';

const log = createLogger('[FcmHandler]');

/** The i18n namespace this module renders from. */
const NS = 'notifications';

// ── Wire types ─────────────────────────────────────────────────────────────

/**
 * A validated social push payload. Only the fields this module actually uses —
 * `type` is guaranteed a taxonomy member and `unreadCount` a non-negative int.
 */
export interface SocialPushPayload {
  type: SocialNotificationType;
  /** Deep-link target (post/image/profile/listing id); `''` when absent. */
  targetId: string;
  /** Actor display-name SNAPSHOT; `''` when absent. */
  actorName: string;
  /** Domain title (post/listing title); `''` when absent. */
  targetName: string;
  /** Like-aggregation count; defaults to 1 when absent/unparseable. */
  actorCount: number;
  /**
   * The badge value carried by the push (D-NTF-06), or `null` when the field
   * was absent/unparseable (WR-04).
   *
   * `null` means "this message carries no trustworthy badge number" — NOT
   * "the badge is zero". The badge is therefore SKIPPED rather than driven
   * to a fabricated value, while the render below still happens: an
   * unrenderable badge must never starve a renderable alert (D-NTF-11).
   */
  unreadCount: number | null;
}

/**
 * Where a tapped social notification goes. A FIXED descriptor set — the router
 * never reads a URL or a route name out of the payload (T-09.4-26).
 *
 * Only destinations that EXIST in this app are representable. There is no
 * post/image detail screen yet, and the push payload carries no actor id, so
 * post/image/follow/profile rows open the feed rather than a fabricated route.
 * That is recorded as a known limitation, not worked around with a fake screen.
 */
export type SocialRoute =
  | { name: 'MarketplaceItemDetail'; params: { listingId: string } }
  | { name: 'Notifications' };

// ── Parsing ────────────────────────────────────────────────────────────────

/** Coerce an FCM data value (always string on the wire, sometimes a number) to string. */
function asString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** Parse a non-negative integer, or `null` when it is not one. */
function asNonNegativeInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

/**
 * True when a message's `data` looks like a social payload rather than an
 * outreach/relay/keepalive one. Used by `FirebaseMessaging` to route.
 *
 * Deliberately narrow: only the presence of a taxonomy `type` is authoritative,
 * so an outreach payload that happens to carry an unrelated `type` key is not
 * misclassified.
 */
export function isSocialPushData(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  return isSocialNotificationType((data as Record<string, unknown>).type);
}

/**
 * Validate a raw FCM `data` bag into a {@link SocialPushPayload}, or `null`.
 *
 * Total and never throws. Only two things make a message unparseable:
 *
 *   - `type` is not a member of the closed taxonomy. That is the
 *     forward-compatibility case the taxonomy file calls out: the server may
 *     emit a value this client build does not know, and it must be ignored
 *     rather than crash.
 *   - the input is not an object at all.
 *
 * `unread_count` is NOT a reason to drop the message (WR-04). A payload with
 * `type` + `target_id` + `actor_name` + `actor_count` is fully renderable; the
 * badge is one number we would rather omit than lose the whole alert over. An
 * absent/unparseable value therefore surfaces as `unreadCount: null` and the
 * badge path skips it — `null` is "unknown", never "zero", so this can never
 * drive the badge to a bogus value. This mirrors `actorCount`, which already
 * defaults rather than dropping the message.
 */
export function parseSocialPushData(data: unknown): SocialPushPayload | null {
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;

  const type = raw.type;
  if (!isSocialNotificationType(type)) return null;

  // null = unknown/untrustworthy. NOT 0, which would be a real badge value.
  const unreadCount = asNonNegativeInt(raw.unread_count);

  const actorCount = asNonNegativeInt(raw.actor_count) ?? 1;

  return {
    type,
    targetId: asString(raw.target_id),
    actorName: asString(raw.actor_name),
    targetName: asString(raw.target_name),
    actorCount: actorCount < 1 ? 1 : actorCount,
    unreadCount,
  };
}

// ── Rendering ──────────────────────────────────────────────────────────────

/**
 * The localized copy for a payload. Plural is chosen on `actorCount > 1`, per
 * D-NTF-17 — the row carries ingredients, the client composes the sentence.
 *
 * `count` in the plural string is the number of OTHERS (actorCount - 1), so
 * "Ada and 6 others" reads correctly for actorCount 7.
 */
export function composeSocialNotificationText(payload: SocialPushPayload): {
  title: string;
  body: string;
} {
  const base = `${NS}.types.${payload.type}`;
  const others = payload.actorCount - 1;
  const fields = {
    actor: payload.actorName || i18n.t(`${NS}.someone`),
    target: payload.targetName ? ` "${payload.targetName}"` : '',
    count: others,
  };

  if (payload.actorCount > 1) {
    const pluralBody = i18n.t(`${base}.pluralBody`, { ...fields, defaultValue: '' });
    if (pluralBody) {
      return {
        title: i18n.t(`${base}.title`),
        body: pluralBody,
      };
    }
  }

  return {
    title: i18n.t(`${base}.title`),
    body: i18n.t(`${base}.body`, fields),
  };
}

/** The fixed per-type destination map (see {@link SocialRoute}). */
export function routeForType(payload: SocialPushPayload): SocialRoute {
  switch (payload.type) {
    case 'listing_sold':
    case 'listing_purchased':
    case 'update_available':
      if (payload.targetId) {
        return {
          name: 'MarketplaceItemDetail',
          params: { listingId: payload.targetId },
        };
      }
      return { name: 'Notifications' };
    case 'welcome':
    case 'follow':
    case 'profile_like':
    case 'image_like':
    case 'image_comment':
    case 'post_like':
    case 'post_comment':
    default:
      return { name: 'Notifications' };
  }
}

/** Build the native-bridge payload for a social push. */
export function composeSocialLocalNotification(
  payload: SocialPushPayload,
): LocalNotificationPayload {
  const { title, body } = composeSocialNotificationText(payload);
  return {
    title,
    body,
    // Group by type so a burst of the same kind stacks as one thread.
    entityId: `notification:${payload.type}`,
    // Replace-key: a redelivered push replaces rather than stacks (§8's
    // "a redelivered job is a duplicate tray replace at worst").
    messageId: `social:${payload.type}:${payload.targetId || 'none'}`,
  };
}

// ── Injectable seams (so tests never touch native modules) ─────────────────

export interface FcmHandlerDeps {
  /** Read one type's on-device toggle (default NotificationSettings). */
  isTypeEnabled?: (type: SocialNotificationType) => Promise<boolean>;
  /** Post an OS notification (default the native bridge). */
  postLocal?: (payload: LocalNotificationPayload) => Promise<boolean> | void;
  /** Set the OS badge count (default notifee; a no-op when unavailable). */
  setBadgeCount?: (count: number) => Promise<void> | void;
  /** Emit the unread count to the in-app badge (default notificationService). */
  emitUnread?: (count: number) => void;
}

/**
 * Set the OS application badge. notifee is loaded through a guarded `require`
 * so a bare jest run (or a build without the pod/gradle module) is a no-op
 * rather than an import-time crash — the same fence `loadFirebaseMessagingApi`
 * uses for the Firebase SDK.
 */
export async function setOsBadgeCount(count: number): Promise<void> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const notifee = require('@notifee/react-native');
    const api = notifee?.default ?? notifee;
    if (api && typeof api.setBadgeCount === 'function') {
      await api.setBadgeCount(count);
    }
  } catch (e) {
    log.warn('setBadgeCount unavailable (notifee not linked):', e);
  }
}

// ── The handler ────────────────────────────────────────────────────────────

/**
 * Handle one social FCM data message.
 *
 * Order is load-bearing and mirrors the plan's behaviour matrix:
 *   1. validate (untrusted input) — a bad payload ends here, silently;
 *   2. BADGE ALWAYS — OS badge + in-app unread, even for a disabled type, so
 *      the feed/badge stay complete (v1 semantics);
 *   3. per-type toggle — disabled types render nothing and stop here;
 *   4. enabled types render locally with the localized copy.
 *
 * Never throws: a background handler that throws is a crash on a delivery path
 * the user never asked for.
 */
export async function handleSocialDataMessage(
  data: unknown,
  deps: FcmHandlerDeps = {},
): Promise<void> {
  const payload = parseSocialPushData(data);
  if (!payload) return;

  const isTypeEnabled = deps.isTypeEnabled ?? isSocialNotificationTypeEnabled;
  const postLocal = deps.postLocal ?? (p => postLocalNotification(p));
  const setBadge = deps.setBadgeCount ?? setOsBadgeCount;
  const emitUnread =
    deps.emitUnread ?? ((count: number) => notificationService.setUnreadCountFromPush(count));

  try {
    // (2) Badge first and unconditionally — a silenced type must not freeze
    // the bell. Both surfaces are best-effort: a failure here never blocks the
    // render below.
    // A payload whose unread_count was absent/unparseable has unreadCount
    // null. In that case the badge is LEFT ALONE rather than set to a
    // fabricated number: null is "unknown", and driving the bell to 0 would
    // tell the user they have no unread items when we simply do not know. The
    // render below still runs (D-NTF-11: the badge must never starve the
    // render path).
    if (payload.unreadCount !== null) {
      try {
        await setBadge(payload.unreadCount);
      } catch (e) {
        log.warn('OS badge update failed (non-fatal):', e);
      }
      try {
        emitUnread(payload.unreadCount);
      } catch (e) {
        log.warn('in-app unread emit failed (non-fatal):', e);
      }
    } else {
      log.info('Social push carried no usable unread_count; badge left unchanged, render continues');
    }

    // (3) Per-type discard. Deliberately AFTER the badge: v1 settings affect
    // OS push display only.
    let enabled = true;
    try {
      enabled = await isTypeEnabled(payload.type);
    } catch (e) {
      // An unreadable preference must not silence a notification; the default
      // is enabled (D-NTF-11 "all types push by default").
      log.warn('per-type preference read failed; treating as enabled:', e);
      enabled = true;
    }
    if (!enabled) {
      log.info(`Social push ${payload.type} silenced on this device (badge updated)`);
      return;
    }

    // (4) Render.
    await postLocal(composeSocialLocalNotification(payload));
  } catch (e) {
    log.warn('handleSocialDataMessage failed:', e);
  }
}

export default {
  isSocialPushData,
  parseSocialPushData,
  composeSocialNotificationText,
  composeSocialLocalNotification,
  routeForType,
  handleSocialDataMessage,
  setOsBadgeCount,
};
