/**
 * fcmHandler tests — the social push branch (phase 09.4).
 *
 * Covers the plan's behaviour matrix:
 *   1. payload contract — the six snake_case keys; a message missing `type` or
 *      `unread_count` is ignored safely (no throw)
 *   2. discard — a disabled type renders NOTHING but still updates the badge
 *      (feed + badge stay complete, v1 semantics); an enabled type renders via
 *      the local poster with localized copy
 *   3. badge — every handled message emits the unread count into the in-app
 *      emitter
 *   4. module scope — the background handler is installed by
 *      `FirebaseMessaging.installBackgroundHandler`, not by any component
 *   5. routing — the tap route is a FIXED per-type map, never payload-supplied
 */

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

// i18n: a deterministic stub so assertions do not depend on the real bundle.
jest.mock('../../contexts/I18nContext', () => ({
  __esModule: true,
  default: {
    t: (key: string, opts?: Record<string, unknown>) => {
      if (key.endsWith('.pluralBody')) {
        const count = opts?.count;
        if (typeof count === 'number' && count > 1) {
          return `PLURAL_BODY count=${count}`;
        }
        return '';
      }
      if (opts && typeof opts === 'object' && 'actor' in opts) {
        return `BODY actor=${String(opts.actor)}`;
      }
      return `TITLE ${key}`;
    },
  },
}));


import {
  composeSocialLocalNotification,
  composeSocialNotificationText,
  handleSocialDataMessage,
  isSocialPushData,
  parseSocialPushData,
  routeForType,
} from './fcmHandler';
import type { FcmHandlerDeps, SocialPushPayload } from './fcmHandler';
import type { LocalNotificationPayload } from '../notifications/LocalNotifications';

/** A valid six-key data bag. */
function dataBag(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'post_comment',
    target_id: 'post-123',
    actor_name: 'Ada',
    target_name: 'My garden post',
    actor_count: '1',
    unread_count: '4',
    ...overrides,
  };
}

/** Deps capturing calls, with everything enabled by default. */
function makeDeps(overrides: Partial<FcmHandlerDeps> = {}): {
  deps: FcmHandlerDeps;
  posted: LocalNotificationPayload[];
  badges: number[];
  unread: number[];
} {
  const posted: LocalNotificationPayload[] = [];
  const badges: number[] = [];
  const unread: number[] = [];
  const deps: FcmHandlerDeps = {
    isTypeEnabled: async () => true,
    postLocal: (payload: LocalNotificationPayload) => {
      posted.push(payload);
    },
    setBadgeCount: (count: number) => {
      badges.push(count);
    },
    emitUnread: (count: number) => {
      unread.push(count);
    },
    ...overrides,
  };
  return { deps, posted, badges, unread };
}

describe('parseSocialPushData — payload contract (Test 1)', () => {
  it('accepts the six snake_case keys', () => {
    const parsed = parseSocialPushData(dataBag());
    expect(parsed).toEqual<SocialPushPayload>({
      type: 'post_comment',
      targetId: 'post-123',
      actorName: 'Ada',
      targetName: 'My garden post',
      actorCount: 1,
      unreadCount: 4,
    });
  });

  it('ignores a message missing type (returns null, no throw)', () => {
    const { type: _omitted, ...withoutType } = dataBag();
    expect(() => parseSocialPushData(withoutType)).not.toThrow();
    expect(parseSocialPushData(withoutType)).toBeNull();
  });

  it('parses a message missing unread_count, with unreadCount null (WR-04)', () => {
    // D-NTF-11: the badge must never starve the render path. type + target_id
    // + actor_name + actor_count is fully renderable, so an absent badge value
    // must NOT discard the notification. null is 'unknown', never 0.
    const { unread_count: _omitted, ...withoutUnread } = dataBag();
    expect(() => parseSocialPushData(withoutUnread)).not.toThrow();
    const parsed = parseSocialPushData(withoutUnread);
    expect(parsed).not.toBeNull();
    expect(parsed!.unreadCount).toBeNull();
    expect(parsed!.type).toBe('post_comment');
    expect(parsed!.targetId).toBe('post-123');
    expect(parsed!.actorName).toBe('Ada');
  });

  it('ignores an unknown type rather than crashing (forward compatibility)', () => {
    expect(parseSocialPushData(dataBag({ type: 'future_thing' }))).toBeNull();
  });

  it('treats an unparseable unread_count as unknown, not fatal (WR-04)', () => {
    // The message still renders; only the badge is suppressed. A negative or
    // fractional value is not a usable badge number, so it degrades to null.
    for (const bad of ['abc', '-1', '1.5']) {
      const parsed = parseSocialPushData(dataBag({ unread_count: bad }));
      // A message with a junk badge value must still render.
      expect(parsed).not.toBeNull();
      expect(parsed!.unreadCount).toBeNull();
    }
  });

  it('tolerates absent optional fields and defaults actorCount to 1', () => {
    const parsed = parseSocialPushData({
      type: 'welcome',
      unread_count: '1',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.targetId).toBe('');
    expect(parsed?.actorName).toBe('');
    expect(parsed?.actorCount).toBe(1);
  });

  it('never throws on null / non-object input', () => {
    expect(parseSocialPushData(null)).toBeNull();
    expect(parseSocialPushData(undefined)).toBeNull();
    expect(parseSocialPushData('nope')).toBeNull();
    expect(parseSocialPushData(42)).toBeNull();
  });
});

describe('isSocialPushData — routing discrimination', () => {
  it('is true only for a taxonomy type', () => {
    expect(isSocialPushData(dataBag())).toBe(true);
    expect(isSocialPushData({ kind: 'keepalive' })).toBe(false);
    expect(isSocialPushData({ message_id: 'm1' })).toBe(false);
    expect(isSocialPushData({ type: 'not_a_real_type' })).toBe(false);
    expect(isSocialPushData(null)).toBe(false);
  });
});

describe('handleSocialDataMessage — discard + badge (Tests 2 and 3)', () => {
  it('renders nothing for a disabled type but STILL updates the badge', async () => {
    const { deps, posted, badges, unread } = makeDeps({
      isTypeEnabled: async () => false,
    });

    await handleSocialDataMessage(dataBag({ type: 'post_like', unread_count: '9' }), deps);

    expect(posted).toHaveLength(0);
    expect(badges).toEqual([9]);
    expect(unread).toEqual([9]);
  });

  it('renders an enabled type via the local poster with localized copy', async () => {
    const calls: Array<{ title: string; body: string }> = [];
    const { deps } = makeDeps({
      isTypeEnabled: async () => true,
      postLocal: (payload: LocalNotificationPayload) => {
        calls.push({ title: payload.title, body: payload.body });
      },
    });

    await handleSocialDataMessage(dataBag({ type: 'post_comment' }), deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].body).toContain('Ada');
  });

  it('updates the badge for every handled message regardless of type', async () => {
    for (const type of ['follow', 'post_like', 'listing_sold', 'update_available']) {
      const { deps, badges, unread } = makeDeps();
      await handleSocialDataMessage(dataBag({ type, unread_count: '3' }), deps);
      expect(badges).toEqual([3]);
      expect(unread).toEqual([3]);
    }
  });

  it('renders a payload with no unread_count but leaves the badge untouched (WR-04)', async () => {
    // The pre-fix behaviour dropped this message entirely, losing a renderable
    // alert to protect a number. Now the render happens and the badge is NOT
    // driven to a bogus value (neither 0 nor a stale guess).
    const { deps, posted, badges, unread } = makeDeps();
    await handleSocialDataMessage(
      { type: 'post_like', target_id: 'post-9', actor_name: 'Ada' },
      deps,
    );
    expect(posted).toHaveLength(1);
    expect(posted[0].title).toBeTruthy();
    expect(badges).toHaveLength(0);
    expect(unread).toHaveLength(0);
  });

  it('treats an unreadable preference as ENABLED (never silently mutes)', async () => {
    // Only the preference read fails; the capturing poster stays in place so
    // the assertion actually observes the render.
    const { deps, posted } = makeDeps({
      isTypeEnabled: async () => {
        throw new Error('storage down');
      },
    });
    await expect(handleSocialDataMessage(dataBag(), deps)).resolves.toBeUndefined();
    expect(posted).toHaveLength(1);
  });

  it('never throws when a render seam rejects', async () => {
    const { deps } = makeDeps({
      postLocal: () => {
        throw new Error('native exploded');
      },
    });
    await expect(handleSocialDataMessage(dataBag(), deps)).resolves.toBeUndefined();
  });
});

describe('composeSocialNotificationText — singular vs plural (D-NTF-17)', () => {
  it('uses the singular body when actorCount is 1', () => {
    const text = composeSocialNotificationText({
      type: 'post_like',
      targetId: 'p1',
      actorName: 'Ada',
      targetName: 'Nyx Noir',
      actorCount: 1,
      unreadCount: 1,
    });
    expect(text.body).toBe('BODY actor=Ada');
  });

  it('uses the plural body when actorCount > 1 and counts the OTHERS', () => {
    const text = composeSocialNotificationText({
      type: 'post_like',
      targetId: 'p1',
      actorName: 'Ada',
      targetName: 'Nyx Noir',
      actorCount: 7,
      unreadCount: 1,
    });
    expect(text.body).toBe('PLURAL_BODY count=6');
  });

  it('renders update_available from its own key', () => {
    const text = composeSocialNotificationText({
      type: 'update_available',
      targetId: 'l1',
      actorName: '',
      targetName: 'Nyx Noir',
      actorCount: 1,
      unreadCount: 1,
    });
    expect(text.title).toBe('TITLE notifications.types.update_available.title');
  });
});

describe('routeForType — a FIXED map, never payload-supplied (T-09.4-26)', () => {
  it('routes a listing type with a target to the listing detail', () => {
    expect(
      routeForType({
        type: 'listing_sold',
        targetId: 'listing-1',
        actorName: 'Ada',
        targetName: 'Nyx',
        actorCount: 1,
        unreadCount: 1,
      }),
    ).toEqual({ name: 'MarketplaceItemDetail', params: { listingId: 'listing-1' } });
  });

  it('falls back to the feed for a listing type with no target', () => {
    expect(
      routeForType({
        type: 'update_available',
        targetId: '',
        actorName: '',
        targetName: '',
        actorCount: 1,
        unreadCount: 1,
      }),
    ).toEqual({ name: 'Notifications' });
  });

  it('routes every social type to the feed (no detail screen exists)', () => {
    for (const type of [
      'welcome',
      'follow',
      'profile_like',
      'image_like',
      'image_comment',
      'post_like',
      'post_comment',
    ] as const) {
      expect(
        routeForType({
          type,
          targetId: 'x',
          actorName: 'Ada',
          targetName: '',
          actorCount: 1,
          unreadCount: 1,
        }),
      ).toEqual({ name: 'Notifications' });
    }
  });
});

describe('composeSocialLocalNotification', () => {
  it('uses a stable replace-key so a redelivered push replaces, not stacks', () => {
    const payload: SocialPushPayload = {
      type: 'post_like',
      targetId: 'post-9',
      actorName: 'Ada',
      targetName: '',
      actorCount: 1,
      unreadCount: 2,
    };
    const first = composeSocialLocalNotification(payload);
    const second = composeSocialLocalNotification(payload);
    expect(first.messageId).toBe(second.messageId);
    expect(first.messageId).toBe('social:post_like:post-9');
  });
});

// ── WR-04: an absent badge value must not discard the notification ──

describe('WR-04 — the badge must never starve the render path', () => {
  it('renders when unread_count is ABSENT and does not touch the badge', async () => {
    const { deps, posted, badges, unread } = makeDeps();
    const data = {
      type: 'post_like',
      target_id: 'post-9',
      actor_name: 'Ada',
      target_name: 'My garden post',
      actor_count: '7',
      // unread_count deliberately omitted
    };

    await handleSocialDataMessage(data, deps);

    expect(posted).toHaveLength(1);
    expect(badges).toHaveLength(0);
    expect(unread).toHaveLength(0);
  });

  it('never sets the badge to 0 for an unknown count', async () => {
    const { deps, badges, unread } = makeDeps();
    await handleSocialDataMessage({ type: 'follow', actor_name: 'Bo' }, deps);
    // 0 would be a fabricated, user-visible lie: 'you have no unread items'.
    expect(badges).not.toContain(0);
    expect(unread).not.toContain(0);
  });

  it('still updates the badge normally when unread_count IS present', async () => {
    const { deps, badges, unread } = makeDeps();
    await handleSocialDataMessage(dataBag({ unread_count: '5' }), deps);
    expect(badges).toEqual([5]);
    expect(unread).toEqual([5]);
  });
});
