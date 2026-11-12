/**
 * earningsService — the creator-earnings read seam (phase 09.2, ECO-17 app half).
 *
 * Two authenticated reads, both scoped to the CALLER by the server:
 *
 *   GET /v1/marketplace/earnings/summary   → EarningsSummary
 *   GET /v1/marketplace/earnings/listings  → EarningsListingsPage (keyset)
 *
 * Neither takes a creator id. There is no `creator_user_id` parameter anywhere
 * in this module, and the server would ignore one if there were: the filter is
 * the authenticated identity (T-09.2-01, the IDOR guard). That is a deliberate
 * property of this surface, not an omission — this screen is PRIVATE to the
 * creator by construction.
 *
 * ── WIRE CONTRACT (09.2-06 regenerated client, verified on disk) ───────────
 *
 *   EarningsSummary        { totalEarnedCoins, pendingCoins, reversedCoins,
 *                           lifetimeSalesCount }
 *   EarningsListing        { listingId, title, kind, status, salesCount,
 *                           landedCoins, pendingCoins, reversedCoins }
 *   EarningsListingsPage   { listings: EarningsListing[], nextCursor: string }
 *
 * Every coin figure is a WHOLE NUMBER OF COINS (int64 on the wire). Never a
 * fiat amount, never a rate, never a derived valuation — D-ECO-02 forbids the
 * client from computing one and this module holds no field to put one in.
 *
 * The four summary values are ALWAYS present: a creator with no sales gets
 * explicit zeros and `listings: []`, never nulls. `nextCursor` is the EMPTY
 * STRING on the last page (not absent), so `if (!nextCursor) stop` is correct.
 *
 * ── HONEST STATES ─────────────────────────────────────────────────────────
 *
 * A failed read throws the app-local `MarketplaceError` carrying the real HTTP
 * status. It is NEVER swallowed into a zero total: a fabricated 0 would read to
 * a creator as "you earned nothing", which is a worse lie than an error row.
 *
 * ── WHY THIS IS A SEPARATE MODULE ─────────────────────────────────────────
 *
 * `MarketplaceService` is the preserved 14-function seam (listings, library,
 * assets). Earnings is a distinct additive surface with its own failure modes
 * and its own pagination, so it lives beside it rather than widening that
 * contract. It reuses the same client factory and the same error taxonomy, so
 * callers branch on one error family.
 */

import { MarketplaceError } from '../stub/StubServiceError';
import { buildSoulbitsClient } from '../cloud/soulbitsClient';
import { CLOUD_HOSTS } from '../../config/cloud';
import AuthService from '../auth/AuthService';
import { createLogger } from '../../utils/logger';
import type { MarketplaceListingKind } from '../../utils/marketTypes';
import type { MarketplaceListingStatus } from './MarketplaceService';

const log = createLogger('[Earnings]');

/** Default page size for the per-listing breakdown. */
const EARNINGS_PAGE_SIZE = 50;

// ── Types ─────────────────────────────────────────────────────────────────

/**
 * Lifetime creator earnings, all in whole coins.
 *
 * `totalEarnedCoins` counts LANDED earnings ONLY. `pendingCoins` is held and is
 * NOT part of it, so the two may legitimately be added to reach "everything
 * this creator ever sold". `reversedCoins` is reported separately rather than
 * netted out of the total, so a clawback is visible as an event instead of a
 * number quietly shrinking (D-ECO-10).
 */
export interface EarningsSummary {
  /** Coins from LANDED earnings only. */
  totalEarnedCoins: number;
  /** Coins held in `pending` earnings — not part of `totalEarnedCoins`. */
  pendingCoins: number;
  /** Coins clawed back by a moderation burn (`reversed`). */
  reversedCoins: number;
  /** Count of earnings rows in ANY state. */
  lifetimeSalesCount: number;
}

/**
 * One listing's aggregated earnings.
 *
 * The three coin figures are INDEPENDENT sums by state — `landedCoins` is not
 * "sales total minus pending", because a reversed row is neither landed nor
 * pending.
 */
export interface EarningsListing {
  listingId: string;
  title: string;
  kind?: MarketplaceListingKind;
  status?: MarketplaceListingStatus;
  /** Earnings rows for this listing, in any state. */
  salesCount: number;
  landedCoins: number;
  pendingCoins: number;
  reversedCoins: number;
}

/** One keyset page of the per-listing breakdown. */
export interface EarningsListingsPage {
  listings: EarningsListing[];
  /** EMPTY STRING on the last page — `if (!nextCursor) stop` is correct. */
  nextCursor: string;
}

// ── Client plumbing ───────────────────────────────────────────────────────

/**
 * Build a marketplace client bound to the caller's current PASETO.
 *
 * Mirrors `marketplaceCloudBackend.buildClient`: `/v1/marketplace/*` is an ALB
 * path rule onto the auth/gateway host in cloud mode, so `CLOUD_HOSTS.auth` is
 * the correct base. A missing token is an honest 401 rather than an anonymous
 * read that would silently return another user's zeroes.
 */
async function buildClient() {
  const paseto = await AuthService.getToken();
  if (!paseto) {
    throw new MarketplaceError(401, 'sign in to see your earnings', {
      code: 'unauthorized',
    });
  }
  return buildSoulbitsClient({ paseto, cloudURL: CLOUD_HOSTS.auth });
}

/** Read an unknown error's HTTP status when it carries one. */
function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * Map a thrown value onto the app-local error taxonomy the UI branches on.
 *
 * Kept local (not imported from `marketplaceCloudBackend`, which does not
 * export it) so this module has no coupling to that module's internals.
 */
function toEarningsError(error: unknown, fallbackMessage: string): MarketplaceError {
  if (error instanceof MarketplaceError) return error;

  const code = (error as { code?: unknown } | null | undefined)?.code;
  const status = statusOf(error);
  if (typeof status === 'number') {
    return new MarketplaceError(status, fallbackMessage, {
      code: typeof code === 'string' ? code : undefined,
    });
  }

  // Transport failure (DNS, offline, TLS): 503 is the honest answer, and the
  // caller renders an error row with retry — never a zero total.
  log.warn(`earnings read failed: ${String(error)}`);
  return new MarketplaceError(503, fallbackMessage, { code: 'network_error' });
}

// ── Wire → app mapping ────────────────────────────────────────────────────

/** A finite number, or the documented default when the wire omitted it. */
function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/**
 * Normalise one wire listing row.
 *
 * A row missing an OPTIONAL field (kind, status) keeps the field ABSENT rather
 * than being defaulted — the screen renders an explicit '—' from absence, and a
 * guessed kind would mislabel a creator's own listing.
 */
function toEarningsListing(row: unknown): EarningsListing {
  const r = (row ?? {}) as Record<string, unknown>;
  const listing: EarningsListing = {
    listingId: str(r.listingId),
    title: str(r.title),
    salesCount: num(r.salesCount),
    landedCoins: num(r.landedCoins),
    pendingCoins: num(r.pendingCoins),
    reversedCoins: num(r.reversedCoins),
  };
  const kind = str(r.kind);
  if (kind) listing.kind = kind as MarketplaceListingKind;
  const status = str(r.status);
  if (status) listing.status = status as MarketplaceListingStatus;
  return listing;
}

// ── Public API ────────────────────────────────────────────────────────────

/**
 * The caller's lifetime creator earnings.
 *
 * A non-creator receives explicit zeros rather than a 404, so the screen can
 * distinguish "no sales yet" (a valid, populated read) from "the read failed"
 * (an error row).
 *
 * @throws {MarketplaceError} with the upstream HTTP status.
 */
export async function getEarningsSummary(): Promise<EarningsSummary> {
  try {
    const client = await buildClient();
    const raw = (await client.marketplace.getEarningsSummaryOrThrow()) as unknown;
    const r = (raw ?? {}) as Record<string, unknown>;
    return {
      // Explicit zeros are the wire's own empty answer — preserved, not invented.
      totalEarnedCoins: num(r.totalEarnedCoins),
      pendingCoins: num(r.pendingCoins),
      reversedCoins: num(r.reversedCoins),
      lifetimeSalesCount: num(r.lifetimeSalesCount),
    };
  } catch (error) {
    throw toEarningsError(error, 'could not load your earnings');
  }
}

/**
 * One page of the caller's per-listing earnings breakdown.
 *
 * @param cursor `nextCursor` from the previous page. Omit for the first page.
 * @throws {MarketplaceError} with the upstream HTTP status.
 */
export async function getEarningsListings(cursor?: string): Promise<EarningsListingsPage> {
  try {
    const client = await buildClient();
    const params = cursor ? { cursor, limit: EARNINGS_PAGE_SIZE } : { limit: EARNINGS_PAGE_SIZE };
    const raw = (await client.marketplace.getEarningsListingsOrThrow(params)) as unknown;
    const r = (raw ?? {}) as Record<string, unknown>;
    const rows = Array.isArray(r.listings) ? r.listings : [];
    return {
      // `[]` on an empty read, never null — the caller maps without a null check.
      listings: rows.map(toEarningsListing),
      // '' means "last page". Preserved verbatim rather than coerced to absent.
      nextCursor: str(r.nextCursor),
    };
  } catch (error) {
    throw toEarningsError(error, 'could not load your listing earnings');
  }
}

/**
 * Every page of the breakdown.
 *
 * Bounded, because an unbounded "load all" against a paginated money endpoint is
 * a client-side memory and request-storm hazard. The default cap is high enough
 * that no realistic creator hits it, and a caller that needs more should render
 * the paginated list instead.
 *
 * @param maxPages Hard page cap (default 20 → up to 1000 listings).
 */
export async function getAllEarningsListings(maxPages = 20): Promise<EarningsListing[]> {
  const all: EarningsListing[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await getEarningsListings(cursor);
    all.push(...result.listings);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return all;
}

export const earningsService = {
  getEarningsSummary,
  getEarningsListings,
  getAllEarningsListings,
};

export default earningsService;
