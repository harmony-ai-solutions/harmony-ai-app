/**
 * notificationCloudBackend — actorUserId null normalisation (WR-07).
 *
 * The cloud feed's value type says `actorUserId: string | null`, and the frozen
 * OpenAPI contract declares the key required-and-nullable. The server now emits
 * an explicit `null` for system rows, but the app must not depend on that alone:
 * a legacy/edge empty string would otherwise survive the `?? null` mapper and
 * reach a value typed `string | null` that never actually held `null`.
 *
 * These tests pin the mapper's contract at the module boundary so a future
 * rewrite of `mapRow` cannot quietly reintroduce the "" shape.
 */

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../../auth/AuthService', () => ({
  __esModule: true,
  default: { getToken: jest.fn().mockResolvedValue('paseto-test-token') },
}));

const mockListNotifications = jest.fn();

jest.mock('../../cloud/soulbitsClient', () => ({
  buildSoulbitsClient: () => ({
    notifications: { listNotifications: mockListNotifications },
  }),
}));

import { list } from '../notificationCloudBackend';

function wireRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'n-1',
    type: 'welcome',
    actorUserId: null,
    actorName: 'Soulbits',
    targetId: 'welcome',
    targetName: 'Welcome to Soulbits',
    actorCount: 1,
    isRead: false,
    createdAt: '2026-11-25T00:00:00Z',
    ...overrides,
  };
}

function mockPage(row: Record<string, unknown>) {
  mockListNotifications.mockResolvedValue({ notifications: [row], nextCursor: null });
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('notificationCloudBackend — actorUserId (WR-07)', () => {
  it('maps a wire null to null (system row)', async () => {
    mockPage(wireRow({ actorUserId: null }));
    const page = await list();
    expect(page.rows[0].actorUserId).toBeNull();
  });

  it('maps a wire empty string to null, not ""', async () => {
    // The pre-fix server shape. `?? null` alone would let this through.
    mockPage(wireRow({ actorUserId: '' }));
    const page = await list();
    expect(page.rows[0].actorUserId).toBeNull();
    expect(page.rows[0].actorUserId).not.toBe('');
  });

  it('preserves a real actor id unchanged', async () => {
    mockPage(wireRow({ type: 'post_like', actorUserId: 'user-aurora' }));
    const page = await list();
    expect(page.rows[0].actorUserId).toBe('user-aurora');
  });

  it('maps an absent key to null rather than undefined', async () => {
    const row = wireRow();
    delete (row as Record<string, unknown>).actorUserId;
    mockPage(row);
    const page = await list();
    expect(page.rows[0].actorUserId).toBeNull();
  });
});
