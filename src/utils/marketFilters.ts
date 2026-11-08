/**
 * marketFilters — pure filtering helpers for the marketplace catalog.
 * Unit-testable, no I/O.
 *
 * Two vocabularies coexist on purpose (D-MKT-15):
 *   - `kind`     — the SIX-KIND wire taxonomy the feed filter now speaks;
 *   - `itemType` — the legacy three-kind UI vocabulary, retained so older
 *                  call sites and cached values keep filtering.
 *
 * A listing whose kind is absent is not silently dropped: an unfiltered read
 * keeps it, and only an explicit kind filter narrows by kind.
 */

import type { MarketplaceListingSummary } from '../services/marketplace/MarketplaceService';
import type { MarketplaceItemType, MarketplaceListingKind } from './marketTypes';

export interface MarketFilterableListing extends MarketplaceListingSummary {
  /**
   * Legacy UI type. Callers that still supply it get the old behaviour; the
   * real feed now carries `kind` instead.
   */
  itemType?: MarketplaceItemType;
}

export interface MarketFilters {
  query?: string;
  /** Legacy UI type filter. */
  itemType?: MarketplaceItemType | 'free';
  /** Six-kind wire filter (the current vocabulary). */
  kind?: MarketplaceListingKind | 'free';
  /** Free-only chip (price === 0). */
  freeOnly?: boolean;
}

export function isFreeListing(listing: Pick<MarketplaceListingSummary, 'priceCoins'>): boolean {
  return listing.priceCoins === 0;
}

/**
 * Apply search + kind/type + free filters to a list of listings.
 * Search covers title / creator name (case-insensitive substring).
 */
export function applyMarketFilters(
  listings: MarketFilterableListing[],
  filters: MarketFilters,
): MarketFilterableListing[] {
  let out = listings;

  const q = filters.query?.trim().toLowerCase();
  if (q) {
    out = out.filter(l => {
      const haystack = [l.title, l.creatorName ?? ''].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }

  const kind = filters.kind;
  if (kind && kind !== 'free') {
    out = out.filter(l => l.kind === kind);
  }

  const type = filters.itemType;
  if (type && type !== 'free') {
    out = out.filter(l => l.itemType === type);
  }

  if (filters.freeOnly || kind === 'free' || type === 'free') {
    out = out.filter(l => isFreeListing(l));
  }

  return out;
}