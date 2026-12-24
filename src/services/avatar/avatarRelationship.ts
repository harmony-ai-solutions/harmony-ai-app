/**
 * Relationship projection normalizer (avatar feature phases 8-5/8-6).
 *
 * Mirrors the two app-consumed fields of
 * `GET /api/avatar/entities/:id/relationships/:partnerId`
 * (`management/routes_avatar_state.go`, `relationshipResponse`):
 *
 *   - `tier_badge` — the highest satisfied relationship level recomputed from
 *     the engine's own state (lowercase preset name, `''` when none);
 *   - `unlocks` — permanently unlocked DESIGN (library item) ids for THIS
 *     partner only; never null on the wire, normalized to `[]`.
 *
 * The app never renders meters, baselines, achievements or mechanics.
 */

export interface AvatarRelationship {
  entityId: string;
  partnerId: string;
  hasHistory: boolean;
  unlocks: string[];
  /** Designs the partner may wear (additive engine field, optional until shipped). */
  available_designs?: string[];
  /** `''` when no level is satisfied; lowercase engine preset name otherwise. */
  tierBadge: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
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

/** Normalize the raw relationship wire payload into the app model. */
export function normalizeAvatarRelationship(
  raw: unknown,
  fallbackEntityId = '',
  fallbackPartnerId = '',
): AvatarRelationship {
  const record = asRecord(raw);
  const availableDesigns =
    Array.isArray(record.available_designs) &&
    record.available_designs.every(entry => typeof entry === 'string')
      ? [...(record.available_designs as string[])]
      : undefined;
  return {
    entityId: nonEmptyString(record.entity_id) ?? fallbackEntityId,
    partnerId: nonEmptyString(record.partner_id) ?? fallbackPartnerId,
    hasHistory: record.has_history === true,
    unlocks: stringList(record.unlocks),
    ...(availableDesigns !== undefined
      ? { available_designs: availableDesigns }
      : {}),
    tierBadge: nonEmptyString(record.tier_badge)?.toLowerCase() ?? '',
  };
}
