/**
 * avatarBond — relationship wire normalizer + effective/raw axes (8-5/8-6).
 *
 * Mirrors `GET /api/avatar/entities/:id/relationships/:partnerId` and pins:
 *   - unlocks are normalized to a deduped non-empty string list (never null);
 *   - tier_badge is lowercased and may be empty (no tier);
 *   - `effective_baselines` present → axes provenance `effective`;
 *     absent → fallback to the served (raw) meters with provenance `raw`;
 *   - malformed values degrade to zeros instead of throwing.
 */

import {
  BOND_BASELINE_CAP,
  bondMeterPercent,
  normalizeAvatarRelationship,
  resolveBondAxes,
} from '../avatarBond';

const wire = (overrides: Record<string, unknown> = {}) => ({
  entity_id: 'char-1',
  partner_id: 'user-1',
  has_history: true,
  unlocks: ['avli-2', 'avli-3'],
  tier_badge: 'Trusted',
  meters: {
    interactions_count: 24,
    voice_minutes: 12.5,
    active_days: 4,
    messages_count: 120,
    trust: 2.75,
    affection: 3.5,
    missing: 1.2,
    missing_elapsed_days: 0.5,
  },
  achievements: {
    appearance_unlocks: ['avli-2', 'avli-3'],
    milestones: ['first_talk'],
  },
  first_interaction_at: '2026-11-01T10:00:00Z',
  last_interaction_at: '2026-11-22T10:00:00Z',
  live: { trust: 1.1, affection: 2.2 },
  baselines: { trust: 2.0, affection: 2.0 },
  effective_baselines: { trust: 2.75, affection: 3.5 },
  ...overrides,
});

describe('normalizeAvatarRelationship', () => {
  it('maps the full wire payload including effective_baselines', () => {
    const rel = normalizeAvatarRelationship(wire());
    expect(rel).toMatchObject({
      entityId: 'char-1',
      partnerId: 'user-1',
      hasHistory: true,
      unlocks: ['avli-2', 'avli-3'],
      // tier_badge is lowercased for the i18n keys.
      tierBadge: 'trusted',
      meters: {
        interactionsCount: 24,
        voiceMinutes: 12.5,
        activeDays: 4,
        messagesCount: 120,
        trust: 2.75,
        affection: 3.5,
        missing: 1.2,
        missingElapsedDays: 0.5,
      },
      achievements: {
        appearanceUnlocks: ['avli-2', 'avli-3'],
        milestones: ['first_talk'],
      },
      firstInteractionAt: '2026-11-01T10:00:00Z',
      lastInteractionAt: '2026-11-22T10:00:00Z',
      live: { trust: 1.1, affection: 2.2 },
      baselines: { trust: 2, affection: 2 },
      effectiveBaselines: { trust: 2.75, affection: 3.5 },
    });
  });

  it('omits effectiveBaselines when the older engine does not send it', () => {
    const raw = wire();
    delete (raw as Record<string, unknown>).effective_baselines;
    const rel = normalizeAvatarRelationship(raw);
    expect(rel.effectiveBaselines).toBeUndefined();
    expect(rel.meters.trust).toBe(2.75);
  });

  it('normalizes a null/garbage unlocks list to an empty array and dedupes', () => {
    expect(normalizeAvatarRelationship({ unlocks: null }).unlocks).toEqual([]);
    expect(
      normalizeAvatarRelationship({ unlocks: ['a', 'a', ' ', 3, 'b'] }).unlocks,
    ).toEqual(['a', 'b']);
  });

  it('keeps an empty tier badge and falls back to the given ids', () => {
    const rel = normalizeAvatarRelationship(
      { tier_badge: '  ', has_history: 'yes' },
      'char-x',
      'user-y',
    );
    expect(rel.tierBadge).toBe('');
    expect(rel.hasHistory).toBe(false);
    expect(rel.entityId).toBe('char-x');
    expect(rel.partnerId).toBe('user-y');
  });

  it('degrades malformed/non-finite values to zeros instead of throwing', () => {
    const rel = normalizeAvatarRelationship({
      meters: { trust: 'NaN', affection: null, messages_count: Infinity },
    });
    expect(rel.meters).toEqual({
      interactionsCount: 0,
      voiceMinutes: 0,
      activeDays: 0,
      messagesCount: 0,
      trust: 0,
      affection: 0,
      missing: 0,
      missingElapsedDays: 0,
    });
    expect(normalizeAvatarRelationship(null).unlocks).toEqual([]);
    expect(normalizeAvatarRelationship('nope').achievements.milestones).toEqual(
      [],
    );
  });
});

describe('resolveBondAxes', () => {
  it('reports effective provenance when effective_baselines is present', () => {
    const rel = normalizeAvatarRelationship(wire());
    expect(resolveBondAxes(rel)).toEqual({
      trust: 2.75,
      affection: 3.5,
      source: 'effective',
    });
  });

  it('falls back to the served raw meters when effective_baselines is absent', () => {
    const raw = wire({ meters: { trust: 4.1, affection: 0.4 } });
    delete (raw as Record<string, unknown>).effective_baselines;
    const rel = normalizeAvatarRelationship(raw);
    expect(resolveBondAxes(rel)).toEqual({
      trust: 4.1,
      affection: 0.4,
      source: 'raw',
    });
  });

  it('treats null/undefined as zero raw axes', () => {
    expect(resolveBondAxes(null)).toEqual({
      trust: 0,
      affection: 0,
      source: 'raw',
    });
  });
});

describe('bondMeterPercent', () => {
  it('clamps to [0, 5] and guards non-finite values', () => {
    expect(BOND_BASELINE_CAP).toBe(5);
    expect(bondMeterPercent(0)).toBe(0);
    expect(bondMeterPercent(2.5)).toBe(50);
    expect(bondMeterPercent(5)).toBe(100);
    expect(bondMeterPercent(9)).toBe(100);
    expect(bondMeterPercent(-3)).toBe(0);
    expect(bondMeterPercent(Number.NaN)).toBe(0);
  });
});
