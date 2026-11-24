/**
 * NotificationService tests (cloud-backed, phase 09.4).
 *
 * The feed is now server-side, so these tests stub `notificationCloudBackend`
 * and assert the properties that make the swap SAFE rather than the stub's old
 * fixture contents:
 *
 *   - the badge API the HeaderNotificationButton consumes is unchanged:
 *     `subscribe(cb)` + a SYNCHRONOUS `getUnreadCount()`
 *   - markRead / markAllRead emit only when the count actually changes
 *   - a failed mutation restores the previous count (the badge never lies
 *     persistently)
 *   - `refreshUnread` keeps the cached value when the network fails
 *   - `setUnreadCountFromPush` is the FCM badge path
 *   - `registerPushToken` is a resolving deprecated no-op (the sink moved to
 *     DeviceAuthService)
 */

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../notificationCloudBackend', () => ({
  list: jest.fn(),
  getUnreadCount: jest.fn(),
  markRead: jest.fn(),
  markAllRead: jest.fn(),
}));

import * as backend from '../notificationCloudBackend';
import { notificationService } from '../NotificationService';

const mockBackend = backend as jest.Mocked<typeof backend>;

beforeEach(() => {
  jest.clearAllMocks();
  notificationService.__resetForTests();
  mockBackend.getUnreadCount.mockResolvedValue(0);
  mockBackend.markRead.mockResolvedValue(undefined);
  mockBackend.markAllRead.mockResolvedValue(undefined);
  mockBackend.list.mockResolvedValue({ rows: [], nextCursor: null });
});

describe('NotificationService — badge API preserved (NOT-22)', () => {
  it('getUnreadCount is synchronous and returns the cached count', () => {
    notificationService.__setUnreadCountForTests(5);
    // No await, no promise — the badge consumer reads it once on mount.
    expect(notificationService.getUnreadCount()).toBe(5);
  });

  it('subscribe delivers unread changes and returns a working unsubscribe', () => {
    const cb = jest.fn();
    const unsubscribe = notificationService.subscribe(cb);

    notificationService.setUnreadCountFromPush(3);
    expect(cb).toHaveBeenLastCalledWith(3);

    unsubscribe();
    notificationService.setUnreadCountFromPush(7);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('does not emit when the count is unchanged', () => {
    const cb = jest.fn();
    const unsubscribe = notificationService.subscribe(cb);

    notificationService.setUnreadCountFromPush(4);
    notificationService.setUnreadCountFromPush(4);
    expect(cb).toHaveBeenCalledTimes(1);

    unsubscribe();
  });

  it('ignores a non-finite or negative push count', () => {
    notificationService.__setUnreadCountForTests(2);
    notificationService.setUnreadCountFromPush(-1);
    notificationService.setUnreadCountFromPush(Number.NaN);
    expect(notificationService.getUnreadCount()).toBe(2);
  });
});

describe('NotificationService — refreshUnread', () => {
  it('applies the server count and emits', async () => {
    const cb = jest.fn();
    const unsubscribe = notificationService.subscribe(cb);
    mockBackend.getUnreadCount.mockResolvedValue(6);

    await expect(notificationService.refreshUnread()).resolves.toBe(6);
    expect(notificationService.getUnreadCount()).toBe(6);
    expect(cb).toHaveBeenLastCalledWith(6);
    unsubscribe();
  });

  it('keeps the cached count when the network fails (never flickers to 0)', async () => {
    notificationService.__setUnreadCountForTests(4);
    mockBackend.getUnreadCount.mockRejectedValue(new Error('offline'));

    await expect(notificationService.refreshUnread()).resolves.toBe(4);
    expect(notificationService.getUnreadCount()).toBe(4);
  });
});

describe('NotificationService — markRead', () => {
  it('decrements optimistically, emits, and calls the backend', async () => {
    notificationService.__setUnreadCountForTests(3);
    const cb = jest.fn();
    const unsubscribe = notificationService.subscribe(cb);

    await notificationService.markRead('n1');

    expect(notificationService.getUnreadCount()).toBe(2);
    expect(cb).toHaveBeenLastCalledWith(2);
    expect(mockBackend.markRead).toHaveBeenCalledWith('n1');
    unsubscribe();
  });

  it('restores the previous count and rethrows when the call fails', async () => {
    notificationService.__setUnreadCountForTests(3);
    mockBackend.markRead.mockRejectedValue(new Error('boom'));

    await expect(notificationService.markRead('n1')).rejects.toThrow('boom');
    expect(notificationService.getUnreadCount()).toBe(3);
  });

  it('does not go below zero', async () => {
    notificationService.__setUnreadCountForTests(0);
    await notificationService.markRead('n1');
    expect(notificationService.getUnreadCount()).toBe(0);
  });
});

describe('NotificationService — markAllRead', () => {
  it('zeroes the badge and calls the read-all endpoint', async () => {
    notificationService.__setUnreadCountForTests(9);
    const cb = jest.fn();
    const unsubscribe = notificationService.subscribe(cb);

    await notificationService.markAllRead();

    expect(notificationService.getUnreadCount()).toBe(0);
    expect(cb).toHaveBeenLastCalledWith(0);
    expect(mockBackend.markAllRead).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('restores the count when the call fails', async () => {
    notificationService.__setUnreadCountForTests(5);
    mockBackend.markAllRead.mockRejectedValue(new Error('boom'));

    await expect(notificationService.markAllRead()).rejects.toThrow('boom');
    expect(notificationService.getUnreadCount()).toBe(5);
  });

  it('does not emit when there was nothing unread', async () => {
    const cb = jest.fn();
    const unsubscribe = notificationService.subscribe(cb);

    await notificationService.markAllRead();

    expect(cb).not.toHaveBeenCalled();
    unsubscribe();
  });
});

describe('NotificationService — list', () => {
  it('delegates to the cloud backend with the requested params', async () => {
    mockBackend.list.mockResolvedValue({
      rows: [
        {
          id: 'n1',
          type: 'post_like',
          actorUserId: 'u1',
          actorName: 'Ada',
          targetId: 'p1',
          targetName: 'My post',
          actorCount: 7,
          isRead: false,
          createdAt: '2026-11-22T21:00:00Z',
        },
      ],
      nextCursor: 'cursor-2',
    });

    const page = await notificationService.list({ limit: 20 });

    expect(mockBackend.list).toHaveBeenCalledWith({ limit: 20 });
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0].actorName).toBe('Ada');
    expect(page.nextCursor).toBe('cursor-2');
  });

  it('surfaces a backend failure instead of returning stale data', async () => {
    mockBackend.list.mockRejectedValue(new Error('unauthorized'));
    await expect(notificationService.list()).rejects.toThrow('unauthorized');
  });
});

describe('NotificationService — registerPushToken (retired sink)', () => {
  it('resolves without touching the backend', async () => {
    await expect(notificationService.registerPushToken('fcm-token-123')).resolves.toBeUndefined();
    expect(mockBackend.markRead).not.toHaveBeenCalled();
    expect(mockBackend.markAllRead).not.toHaveBeenCalled();
  });
});
