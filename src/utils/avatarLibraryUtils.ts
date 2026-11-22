/**
 * Pure helpers for the Avatar Library grid and the filtered appearance picker
 * (avatar feature 5-2; desktop 4-2 parity).
 *
 * The library is GLOBAL (decision #1): a character's appearance picker is a
 * filtered view over these rows, never a second ownership layer. Keeping the
 * filter/derivation rules here means the grid and the picker cannot disagree
 * about what "matching" means.
 *
 * Input rows are the shared client's camelCase `AvatarLibraryItem`s (and the
 * resolved manifest's assets), so no snake_case column ever reaches a screen.
 */

import type {
  AvatarLibraryItem,
  AvatarVariant,
  ResolvedManifestAsset,
} from '@soulbitsai/avatar-profile-client';

/** Library variants the engine accepts today (`validateAvatarVariant`). */
export const AVATAR_VARIANTS = Object.freeze(['sheet', 'vrm', 'rive']);

/** Provenance source badges (rev 9: only these two ship). */
export const PROVENANCE_SOURCES = Object.freeze(['import', 'marketplace']);

/** The provenance badge value. */
export type ProvenanceSource = 'import' | 'marketplace';

/**
 * The asset id whose thumb endpoint previews a library item.
 *
 * The list DTO carries `thumbAssetId` / `posterAssetId` (asset ROW ids, not
 * URLs). Either may be absent on an item that was created but never imported;
 * `null` means "render the placeholder".
 */
export function libraryItemPreviewAssetId(
  item:
    | Pick<AvatarLibraryItem, 'thumbAssetId' | 'posterAssetId'>
    | null
    | undefined,
): string | null {
  if (!item) return null;
  if (typeof item.thumbAssetId === 'string' && item.thumbAssetId !== '') {
    return item.thumbAssetId;
  }
  if (typeof item.posterAssetId === 'string' && item.posterAssetId !== '') {
    return item.posterAssetId;
  }
  return null;
}

/**
 * The provenance source badge. `marketplace` is explicit; anything else (a
 * locally-created item, a `.sba` imported by hand) is `import`.
 */
export function provenanceSourceOf(
  item: { provenance?: unknown } | null | undefined,
): ProvenanceSource {
  const provenance = item?.provenance;
  const source =
    typeof provenance === 'object' && provenance !== null
      ? (provenance as Record<string, unknown>).source
      : null;
  return source === 'marketplace' ? 'marketplace' : 'import';
}

/**
 * Rights line for the card: author and licence, from `provenance_json`.
 * Empty string when neither is present.
 */
export function provenanceRightsLine(
  item: { provenance?: unknown } | null | undefined,
): string {
  const provenance = item?.provenance;
  if (typeof provenance !== 'object' || provenance === null) return '';
  const record = provenance as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ['author', 'licence', 'license']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '')
      parts.push(value.trim());
  }
  return Array.from(new Set(parts)).join(' · ');
}

/** Rights URL from `provenance_json`, when present. */
export function provenanceRightsUrl(
  item: { provenance?: unknown } | null | undefined,
): string | null {
  const provenance = item?.provenance;
  if (typeof provenance !== 'object' || provenance === null) return null;
  const record = provenance as Record<string, unknown>;
  for (const key of ['rights_url', 'rightsUrl']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

/** Count usable / unusable assets on a resolved manifest. */
export function manifestAssetCounts(
  manifest: { assets?: Array<{ usable?: boolean }> } | null | undefined,
): { total: number; usable: number; unusable: number } {
  const assets = Array.isArray(manifest?.assets) ? manifest!.assets : [];
  const usable = assets.filter(asset => asset?.usable !== false).length;
  return { total: assets.length, usable, unusable: assets.length - usable };
}

/**
 * Filter library rows for the grid toolbar and the appearance picker.
 *
 * Rules, in order:
 *   - search matches the item name (case-insensitive substring);
 *   - `variant` restricts to one variant (`all` / empty = every variant);
 *   - `source` restricts to one provenance badge (`all` / empty = every source).
 *
 * Returns a new array; the input is never mutated.
 */
export function filterLibraryItems<
  T extends { name: string; variant: AvatarVariant | string },
>(
  items: readonly T[] | null | undefined,
  {
    query = '',
    variant = '',
    source = '',
  }: { query?: string; variant?: string; source?: string } = {},
): T[] {
  const list = Array.isArray(items) ? items : [];
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  return list.filter(item => {
    if (!item) return false;
    if (variant && variant !== 'all' && item.variant !== variant) return false;
    if (source && source !== 'all' && provenanceSourceOf(item) !== source) {
      return false;
    }
    if (needle !== '') {
      const name = typeof item.name === 'string' ? item.name.toLowerCase() : '';
      return name.includes(needle);
    }
    return true;
  });
}

/**
 * True when the item can be bound as an appearance: it exists and is not
 * soft-deleted. (The engine enforces this too; the picker just avoids offering
 * a dead row.)
 */
export function isBindableLibraryItem(
  item: { id?: string; deletedAt?: string | null } | null | undefined,
): boolean {
  return Boolean(item && item.id && !item.deletedAt);
}

/** A compact label for one asset row's validation state, for the detail list. */
export function assetStateBadge(asset: Partial<ResolvedManifestAsset>): {
  tone: 'ok' | 'warn';
  code: string | null;
} {
  if (asset?.usable !== false) return { tone: 'ok', code: null };
  const code =
    Array.isArray(asset.rejectReasons) && asset.rejectReasons.length > 0
      ? asset.rejectReasons[0]
      : null;
  return { tone: 'warn', code };
}
