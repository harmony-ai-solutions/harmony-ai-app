/**
 * NotificationService — the user's notification feed, now backed by the CLOUD.
 *
 * ## What changed in phase 09.4 (D-NTF-14, NOT-22)
 *
 * The in-memory stub (seeded from `constants/socialFixtures.ts`) is gone: reads
 * and mutations are now async calls through {@link notificationCloudBackend},
 * which talks to the four regenerated client operations.
 *
 * ## What deliberately did NOT change — the badge seam
 *
 * `HeaderNotificationButton` (the badge consumer) is untouched. It calls
 *
 *   const unsubscribe = notificationService.subscribe(count => setUnread(count));
 *   setUnread(notificationService.getUnreadCount());
 *
 * so `subscribe()` and a SYNCHRONOUS `getUnreadCount()` must both survive
 * verbatim. They do: the service keeps a private cached unread count that
 * `refreshUnread()` and `setUnreadCountFromPush()` update, and every change
 * emits `'unread'` through the same EventEmitter. Only the FEED reads became
 * async — the badge contract is unchanged, which is what makes this an
 * additive swap rather than a regression.
 *
 * ## Rows are structured ingredients
 *
 * There is no `text` field. A row is `{type, actorName, targetName,
 * actorCount, …}` and the screen composes the localized sentence from its own
 * i18n bundle (D-NTF-17) — so one row renders in any language and no server
 * sentence is ever trusted.
 *
 * ## Push tokens
 *
 * `registerPushToken` is retired as a sink. The token now reaches the backend
 * through `DeviceAuthService.registerDevice({pushToken})`, driven by
 * `FirebaseMessaging`. The method remains as a deprecated no-op so any old
 * caller still compiles and nothing silently regresses.
 *
 * Singleton — use `notificationService` (the exported instance).
 */

import EventEmitter from 'eventemitter3';
import { createLogger } from '../../utils/logger';
import * as backend from './notificationCloudBackend';
import type { CloudNotificationRow, CloudNotificationPage } from './notificationCloudBackend';
import type { NotificationType } from '@harmony-ai-solutions/soulbits-api-client';

const log = createLogger('[Notifications]');

// ── Types ─────────────────────────────────────────────────────────────────

/**
 * The ten-value notification taxonomy (09.4-NTF-SCHEMAS.md §4). Nine match the
 * old `StubNotificationType`; `update_available` is the 09.4 addition that the
 * server may emit and older client builds must ignore rather than crash on.
 */
export type NotificationTypeValue = NotificationType;

/** @deprecated Kept as an alias for the pre-09.4 name. Use {@link NotificationTypeValue}. */
export type StubNotificationType = NotificationTypeValue;

/**
 * A notification row as the app renders it — STRUCTURED INGREDIENTS, no
 * prebuilt sentence.
 */
export interface NotificationRow {
  id: string;
  type: NotificationTypeValue;
  /** `null` for system rows (`welcome`). */
  actorUserId: string | null;
  /** Display-name SNAPSHOT at event time (latest contributor for likes). */
  actorName: string;
  /** Deep-link target. */
  targetId: string;
  /** Domain title, or `""`. */
  targetName: string;
  /** Like-aggregation count; `1` for non-like rows. */
  actorCount: number;
  isRead: boolean;
  /** ISO 8601 timestamp. */
  createdAt: string;
}

/** @deprecated Kept as an alias for the pre-09.4 name. Use {@link NotificationRow}. */
export type StubNotification = NotificationRow;

interface NotificationEvents {
  unread: (count: number) => void;
}

/** Options for {@link NotificationServiceClass.list}. */
export interface ListNotificationsOptions {
  limit?: number;
  /** Opaque cursor from a previous page. */
  cursor?: string | null;
}

// ── Service ───────────────────────────────────────────────────────────────

export class NotificationServiceClass extends EventEmitter<NotificationEvents> {
  private static instance: NotificationServiceClass | null = null;

  /**
   * Cached unread total. Kept in memory so `getUnreadCount()` stays SYNCHRONOUS
   * for the badge consumer. Updated by `refreshUnread()` (server) and
   * `setUnreadCountFromPush()` (FCM data payload).
   */
  private unreadCount = 0;

  private constructor() {
    super();
  }

  static getInstance(): NotificationServiceClass {
    if (!NotificationServiceClass.instance) {
      NotificationServiceClass.instance = new NotificationServiceClass();
    }
    return NotificationServiceClass.instance;
  }

  // ── Feed (async, cloud-backed) ───────────────────────────────────────────

  /**
   * Read one page of the feed, newest first.
   *
   * @throws {NotificationFeedError} on transport/auth failure — callers render
   *   an honest error state; this never returns stale stub data.
   */
  async list(opts: ListNotificationsOptions = {}): Promise<CloudNotificationPage> {
    return backend.list(opts);
  }

  /**
   * Mark one row read. Emits `unread` only when the cached count actually
   * changes, so no spurious re-renders.
   *
   * Optimistic: the cache decrements immediately (the badge must feel instant),
   * then the server call runs. A failed call restores the previous count and
   * re-emits, so the badge never lies persistently.
   */
  async markRead(id: string): Promise<void> {
    const before = this.unreadCount;
    if (before > 0) {
      this.unreadCount = before - 1;
      this.emit('unread', this.unreadCount);
    }
    try {
      await backend.markRead(id);
    } catch (e) {
      log.warn('markRead failed; restoring badge count', e);
      if (this.unreadCount !== before) {
        this.unreadCount = before;
        this.emit('unread', this.unreadCount);
      }
      throw e;
    }
  }

  /**
   * Mark every owned row read (the feed's mark-all-on-open, D-NTF-16). Clears
   * the badge optimistically for the same reason as {@link markRead}.
   */
  async markAllRead(): Promise<void> {
    const before = this.unreadCount;
    if (before !== 0) {
      this.unreadCount = 0;
      this.emit('unread', 0);
    }
    try {
      await backend.markAllRead();
    } catch (e) {
      log.warn('markAllRead failed; restoring badge count', e);
      if (before !== 0) {
        this.unreadCount = before;
        this.emit('unread', before);
      }
      throw e;
    }
  }

  /**
   * Re-read the unread total from the server and emit if it changed.
   *
   * Called on screen focus / refresh. Never throws: a failure leaves the cached
   * value alone (the badge keeps its last known truth rather than flickering
   * to zero because the network blinked).
   */
  async refreshUnread(): Promise<number> {
    try {
      const count = await backend.getUnreadCount();
      this.applyUnreadCount(count);
      return count;
    } catch (e) {
      log.warn('refreshUnread failed; keeping cached count', e);
      return this.unreadCount;
    }
  }

  /**
   * Apply an unread count carried by an FCM data payload (D-NTF-06) — the
   * badge path that needs no socket and no user action.
   */
  setUnreadCountFromPush(count: number): void {
    if (!Number.isFinite(count) || count < 0) return;
    this.applyUnreadCount(Math.trunc(count));
  }

  /**
   * The current unread total. SYNCHRONOUS by contract — the badge consumer
   * reads it once on mount. Use {@link refreshUnread} to bring it up to date.
   */
  getUnreadCount(): number {
    return this.unreadCount;
  }

  /**
   * Subscribe to unread-count changes. Returns an unsubscribe function.
   */
  subscribe(cb: (count: number) => void): () => void {
    this.on('unread', cb);
    return () => {
      this.off('unread', cb);
    };
  }

  // ── Push tokens (retired sink) ───────────────────────────────────────────

  /**
   * @deprecated The push-token sink moved to the device surface:
   *   `FirebaseMessaging` → `DeviceAuthService.registerDevice({pushToken})`.
   * Kept as a resolving no-op so pre-09.4 callers still compile; it no longer
   * stores anything, because an in-memory token list reached no backend.
   */
  async registerPushToken(_token: string): Promise<void> {
    log.info('registerPushToken is deprecated — the token registers via registerDevice');
  }

  // ── Test-only hooks ─────────────────────────────────────────────────────

  /** Test-only: drop the cached count (the feed is server-side now). */
  __resetForTests(): void {
    this.unreadCount = 0;
    this.removeAllListeners('unread');
  }

  /** Test-only: seed the cached unread count without a network call. */
  __setUnreadCountForTests(count: number): void {
    this.unreadCount = count;
  }

  // ── Internals ───────────────────────────────────────────────────────────

  private applyUnreadCount(count: number): void {
    if (count === this.unreadCount) return;
    this.unreadCount = count;
    this.emit('unread', count);
  }
}

// ── Singleton export ──────────────────────────────────────────────────────

export const notificationService = NotificationServiceClass.getInstance();
export default notificationService;

/** The row shape, re-exported so screens import from one place. */
export type { CloudNotificationRow, CloudNotificationPage };
