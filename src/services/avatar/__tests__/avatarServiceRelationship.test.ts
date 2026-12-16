/**
 * avatarService.getEntityRelationship — relationship level + unlock ledger
 * read path (phases 8-5/8-6). The engine client returns the raw relationship
 * DTO; the service normalizes the two app-consumed fields and keeps only the
 * caller's ids as fallbacks. Meters and baselines are never exposed to the UI.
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
  it('calls the engine with both ids and keeps only level and unlocks', async () => {
    mockGetAvatarRelationship.mockResolvedValue({
      entity_id: 'char-1',
      partner_id: 'user-1',
      has_history: true,
      unlocks: ['avli-2', 'avli-2', ''],
      tier_badge: 'Close',
      meters: { trust: 1.5, affection: 2.5, interactions_count: 21 },
      achievements: { appearance_unlocks: ['avli-2'], milestones: [] },
      effective_baselines: { trust: 1.5, affection: 2.5 },
    });

    const rel = await getEntityRelationship('char-1', 'user-1');

    expect(mockGetAvatarRelationship).toHaveBeenCalledWith('char-1', 'user-1');
    expect(rel).toEqual({
      entityId: 'char-1',
      partnerId: 'user-1',
      hasHistory: true,
      unlocks: ['avli-2'],
      tierBadge: 'close',
    });
    expect(rel as unknown as Record<string, unknown>).not.toHaveProperty('meters');
    expect(rel as unknown as Record<string, unknown>).not.toHaveProperty(
      'effectiveBaselines',
    );
  });

  it('degrades malformed fields to empty values and falls back to caller ids', async () => {
    mockGetAvatarRelationship.mockResolvedValue({
      unlocks: 'not-an-array',
      tier_badge: '  ',
    });

    await expect(getEntityRelationship('char-1', 'user-1')).resolves.toEqual({
      entityId: 'char-1',
      partnerId: 'user-1',
      hasHistory: false,
      unlocks: [],
      tierBadge: '',
    });
  });

  it('propagates engine failures to the caller', async () => {
    mockGetAvatarRelationship.mockRejectedValue(new Error('engine down'));
    await expect(getEntityRelationship('char-1', 'user-1')).rejects.toThrow(
      'engine down',
    );
  });
});
