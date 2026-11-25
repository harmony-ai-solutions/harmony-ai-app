/**
 * notificationCloudBackend — the REAL notification feed (phase 09.4, D-NTF-14).
 *
 * A thin facade over `client.notifications.*` from the regenerated
 * `@harmony-ai-solutions/soulbits-api-client`. It follows the
 * `marketplaceCloudBackend` pattern (9.1-09): build a PASETO-bound client per
 * call from `AuthService.getToken()`, map the wire to the app's row shape, and
 * surface failures as the app's error convention rather than fake success.
 *
 * ## No rendered sentence, ever
 *
 * `NotificationItem` carries STRUCTURED INGREDIENTS — `type`, `actorName`,
 * `targetName`, `actorCount` — and the client composes the localized string
 * from its own i18n bundle (D-NTF-17). This module therefore never invents a
 * `text` field: the row it returns leaves display to the screen.
 *
 * ## Pagination
 *
 * Keyset, opaque cursor. `nextCursor` is `null` EXACTLY when the feed is
 * exhausted, so callers stop on `null` rather than on a short page.
 *
 * ## Errors
 *
 * The client throws `APIError` (with `status`/`code`/`isAuthError`). At this
 * boundary they are re-thrown as {@link NotificationFeedError} carrying the
 * same fields, so a screen can branch on `err.status === 401` without importing
 * the client's error class.
 */

import { APIError } from '@harmony-ai-solutions/soulbits-api-client';
import type {
  NotificationItemDTO,
  NotificationType,
} from '@harmony-ai-solutions/soulbits-api-client';
import AuthService from '../auth/AuthService';
import { buildSoulbitsClient } from '../cloud/soulbitsClient';
import { createLogger } from '../../utils/logger';

const log = createLogger('[Notifications/cloud]');

/** Default page size — matches the server's default and keeps the first paint quick. */
export const NOTIFICATIONS_PAGE_SIZE = 20;

/** App-local error so screens do not depend on the client's error class. */
export class NotificationFeedError extends Error {
  constructor(
    public readonly action: string,
    message: string,
    public readonly status?: number,
    public readonly code?: string,
  ) {
    super(`Notifications ${action} failed: ${message}`);
    this.name = 'NotificationFeedError';
  }
}

function toFeedError(action: string, e: unknown): NotificationFeedError {
  if (e instanceof APIError) {
    return new NotificationFeedError(action, e.code ?? e.message, e.status, e.code);
  }
  if (e instanceof NotificationFeedError) return e;
  const message = e instanceof Error ? e.message : String(e);
  return new NotificationFeedError(action, message);
}

/** One notification row as the app consumes it (camelCase, wire-verbatim). */
export interface CloudNotificationRow {
  id: string;
  type: NotificationType;
  /** `null` for system rows (`welcome`). */
  actorUserId: string | null;
  /** Display-name SNAPSHOT at event time — never re-resolved. */
  actorName: string;
  /** Deep-link target (post/image/profile/listing/user id). */
  targetId: string;
  /** Domain title, or `""` when the source has no title. */
  targetName: string;
  /** Like-aggregation count; `1` for non-like rows. */
  actorCount: number;
  isRead: boolean;
  createdAt: string;
}

/** One page of the feed. */
export interface CloudNotificationPage {
  rows: CloudNotificationRow[];
  /** `null` when exhausted — stop on `null`, not on a short page. */
  nextCursor: string | null;
}

async function client() {
  const paseto = await AuthService.getToken();
  return buildSoulbitsClient({ paseto });
}

function mapRow(item: NotificationItemDTO): CloudNotificationRow {
  return {
    id: item.id,
    type: item.type,
    // Normalise BOTH absent and empty-string to null (WR-07). The server now
    // emits an explicit null for system rows, but `?? null` alone does not
    // catch a legacy/edge `""` - and an empty string is not a usable actor
    // id, it is the pre-fix shape. Collapsing it here preserves the invariant
    // the type already promises: actorUserId is either a real id or null.
    actorUserId: item.actorUserId || null,
    actorName: item.actorName,
    targetId: item.targetId,
    targetName: item.targetName,
    actorCount: item.actorCount,
    isRead: item.isRead,
    createdAt: item.createdAt,
  };
}

/**
 * Read one page of the caller's feed, newest first.
 *
 * @param opts.limit Page size (server enforces 1..100; default 20).
 * @param opts.cursor The opaque `nextCursor` from a previous page.
 * @throws {NotificationFeedError} 400 `invalid_limit`/`invalid_cursor`, 401, 429.
 */
export async function list(opts: {
  limit?: number;
  cursor?: string | null;
} = {}): Promise<CloudNotificationPage> {
  const params: { limit?: number; cursor?: string } = {
    limit: opts.limit ?? NOTIFICATIONS_PAGE_SIZE,
  };
  if (opts.cursor) params.cursor = opts.cursor;
  try {
    const api = await client();
    const page = await api.notifications.listNotifications(params);
    return {
      rows: page.notifications.map(mapRow),
      nextCursor: page.nextCursor ?? null,
    };
  } catch (e) {
    const err = toFeedError('list', e);
    log.warn('list failed:', err.message);
    throw err;
  }
}

/**
 * The caller's unread total, computed server-side at read time and passed
 * through the same block filter as the list, so badge and feed agree.
 *
 * @throws {NotificationFeedError} 401, 429, 500.
 */
export async function getUnreadCount(): Promise<number> {
  try {
    const api = await client();
    return await api.notifications.getUnreadCount();
  } catch (e) {
    const err = toFeedError('getUnreadCount', e);
    log.warn('getUnreadCount failed:', err.message);
    throw err;
  }
}

/**
 * Mark one owned row read. Idempotent server-side.
 *
 * @throws {NotificationFeedError} 400 `invalid_id`, 404 `notification_not_found`.
 */
export async function markRead(id: string): Promise<void> {
  try {
    const api = await client();
    await api.notifications.markNotificationRead(id);
  } catch (e) {
    const err = toFeedError('markRead', e);
    log.warn('markRead failed:', err.message);
    throw err;
  }
}

/**
 * Mark every owned row read (the feed's mark-all-on-open, D-NTF-16).
 *
 * @throws {NotificationFeedError} 401, 429, 500.
 */
export async function markAllRead(): Promise<void> {
  try {
    const api = await client();
    await api.notifications.markAllNotificationsRead();
  } catch (e) {
    const err = toFeedError('markAllRead', e);
    log.warn('markAllRead failed:', err.message);
    throw err;
  }
}

export default {
  list,
  getUnreadCount,
  markRead,
  markAllRead,
  NotificationFeedError,
  NOTIFICATIONS_PAGE_SIZE,
};
