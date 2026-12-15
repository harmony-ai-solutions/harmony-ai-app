/**
 * Bond card model + normalizer (avatar feature phases 8-5/8-6).
 *
 * Mirrors `GET /api/avatar/entities/:id/relationships/:partnerId`
 * (`management/routes_avatar_state.go`, `relationshipResponse`) field for field:
 *
 *   - `unlocks` — permanently unlocked DESIGN (library item) ids for THIS
 *     partner only; never null on the wire, normalized to `[]`;
 *   - `tier_badge` — the highest satisfied preset recomputed on every read
 *     (`""` when none); it can STEP DOWN as the bond fades;
 *   - `meters` — the compute-on-read projection (trust/affection are effective
 *     on phase 8-5 engines);
 *   - `baselines` (raw persisted) and `effective_baselines` (effective
 *     projection; additive/optional, `omitempty` in Go);
 *   - `achievements`, optional interaction timestamps and the raw/live Ekman8
 *     maps.
 *
 * Fallback rule: on an engine that predates phase 8-5, `effective_baselines`
 * is absent and the meters are the raw projection — the card shows the served
 * `meters` as-is (never blanks or invents a value).
 */

export const BOND_BASELINE_CAP = 5;

export interface BondMeters {
  interactionsCount: number;
  voiceMinutes: number;
  activeDays: number;
  messagesCount: number;
  trust: number;
  affection: number;
  missing: number;
  missingElapsedDays: number;
}

export interface BondAchievements {
  appearanceUnlocks: string[];
  milestones: string[];
}

/** The app's normalized view of one partner's bond. */
export interface BondRelationship {
  entityId: string;
  partnerId: string;
  hasHistory: boolean;
  unlocks: string[];
  /** `""` when no tier is satisfied; lowercase engine preset name otherwise. */
  tierBadge: string;
  meters: BondMeters;
  achievements: BondAchievements;
  firstInteractionAt?: string;
  lastInteractionAt?: string;
  live?: Record<string, number>;
  baselines?: Record<string, number>;
  effectiveBaselines?: Record<string, number>;
}

/** Which trust/affection values the card is showing. */
export interface BondAxes {
  trust: number;
  affection: number;
  /**
   * `effective` when the engine sent `effective_baselines` (phase 8-5);
   * `raw` when the field is absent (older engine: the served meters are raw).
   */
  source: 'effective' | 'raw';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const text = nonEmptyString(entry);
    if (text !== null && !out.includes(text)) out.push(text);
  }
  return out;
}

function numberMap(value: unknown): Record<string, number> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const out: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'number' && Number.isFinite(entry)) out[key] = entry;
  }
  return out;
}

/** Normalize the raw relationship wire payload into the app model. */
export function normalizeAvatarRelationship(
  raw: unknown,
  fallbackEntityId = '',
  fallbackPartnerId = '',
): BondRelationship {
  const record = asRecord(raw);
  const meters = asRecord(record.meters);
  const achievements = asRecord(record.achievements);
  const relationship: BondRelationship = {
    entityId: nonEmptyString(record.entity_id) ?? fallbackEntityId,
    partnerId: nonEmptyString(record.partner_id) ?? fallbackPartnerId,
    hasHistory: record.has_history === true,
    unlocks: stringList(record.unlocks),
    tierBadge: nonEmptyString(record.tier_badge)?.toLowerCase() ?? '',
    meters: {
      interactionsCount: finiteNumber(meters.interactions_count),
      voiceMinutes: finiteNumber(meters.voice_minutes),
      activeDays: finiteNumber(meters.active_days),
      messagesCount: finiteNumber(meters.messages_count),
      trust: finiteNumber(meters.trust),
      affection: finiteNumber(meters.affection),
      missing: finiteNumber(meters.missing),
      missingElapsedDays: finiteNumber(meters.missing_elapsed_days),
    },
    achievements: {
      appearanceUnlocks: stringList(achievements.appearance_unlocks),
      milestones: stringList(achievements.milestones),
    },
  };
  const first = nonEmptyString(record.first_interaction_at);
  const last = nonEmptyString(record.last_interaction_at);
  if (first !== null) relationship.firstInteractionAt = first;
  if (last !== null) relationship.lastInteractionAt = last;
  const live = numberMap(record.live);
  if (live !== undefined) relationship.live = live;
  const baselines = numberMap(record.baselines);
  if (baselines !== undefined) relationship.baselines = baselines;
  const effectiveBaselines = numberMap(record.effective_baselines);
  if (effectiveBaselines !== undefined) {
    relationship.effectiveBaselines = effectiveBaselines;
  }
  return relationship;
}

/**
 * Effective trust/affection for the Bond card, falling back to the served
 * (raw) meters when the engine omits `effective_baselines`.
 */
export function resolveBondAxes(
  relationship: Pick<BondRelationship, 'meters' | 'effectiveBaselines'> | null | undefined,
): BondAxes {
  const trust = finiteNumber(relationship?.meters?.trust);
  const affection = finiteNumber(relationship?.meters?.affection);
  return {
    trust,
    affection,
    source:
      relationship?.effectiveBaselines !== undefined ? 'effective' : 'raw',
  };
}

/** Clamp a meter value into [0, BOND_BASELINE_CAP] for a progress bar. */
export function bondMeterPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(0, Math.min(BOND_BASELINE_CAP, value));
  return (clamped / BOND_BASELINE_CAP) * 100;
}
