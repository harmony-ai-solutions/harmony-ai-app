/**
 * avatarService.getEntityRelationship — the Bond card read path (phase 8-5).
 * The engine client returns the raw relationship DTO; the service normalizes it
 * through `normalizeAvatarRelationship` and preserves the caller's ids as
 * fallbacks.
 */

const mockGetAvatarRelationship = jest.fn();

jest.mock('../../engine/EngineApiClient', () => ({
  engineApiClient: {
    getAvatarRelationship: (...args: unknown[]) =>
      mockGetAvatarRelationship(...args),
  },
}));

jest.mock('../../engine/EngineService', () => ({
  getEngineConnection: jest.fn(() => ({ adminBaseUrl: '', adminToken: '' })),
}));

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

import { getEntityRelationship } from '../avatarService';

beforeEach(() => {
  jest.clearAllMocks();
});

describe('getEntityRelationship', () => {
  it('calls the engine with both ids and normalizes the response', async () => {
    mockGetAvatarRelationship.mockResolvedValue({
      entity_id: 'char-1',
      partner_id: 'user-1',
      has_history: true,
      unlocks: ['avli-2'],
      tier_badge: 'close',
      meters: { trust: 1.5, affection: 2.5, interactions_count: 21 },
      achievements: { appearance_unlocks: ['avli-2'], milestones: [] },
      effective_baselines: { trust: 1.5, affection: 2.5 },
    });

    const rel = await getEntityRelationship('char-1', 'user-1');

    expect(mockGetAvatarRelationship).toHaveBeenCalledWith('char-1', 'user-1');
    expect(rel).toMatchObject({
      entityId: 'char-1',
      partnerId: 'user-1',
      tierBadge: 'close',
      unlocks: ['avli-2'],
      meters: { trust: 1.5, affection: 2.5, interactionsCount: 21 },
    });
    expect(rel.effectiveBaselines).toEqual({ trust: 1.5, affection: 2.5 });
  });

  it('propagates engine failures to the caller', async () => {
    mockGetAvatarRelationship.mockRejectedValue(new Error('engine down'));
    await expect(getEntityRelationship('char-1', 'user-1')).rejects.toThrow(
      'engine down',
    );
  });
});
