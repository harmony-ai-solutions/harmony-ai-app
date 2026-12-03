/**
 * MarketplaceService — app-facing typed API over the marketplace-service.
 *
 * This is the ONLY module the marketplace screens import. It is the swap seam
 * (D-MKT-16): the public surface below is UNCHANGED from the stub-era version,
 * but the internals now call the real backend in `marketplaceCloudBackend`
 * (soulbits-api-client-js over `/v1/marketplace/*`).
 *
 * Key design decisions:
 *   - **Module-level functions** (like the repos it replaced).
 *   - **Publishing = upload-copy** (A4 ruling): `publishListing` sends the
 *     per-kind payload to the backend; the local character and its card are
 *     NEVER touched. The returned `status` is the honest moderation outcome.
 *   - **Honest errors**: listings throw `MarketplaceError` (404 not_found,
 *     409 listing_not_available, 503 network_error/backend_unavailable);
 *     `acquire` throws `InsufficientCreditsError` (a 402 `quota_exceeded`
 *     MarketplaceError carrying the remaining balance). No fake success.
 *   - **No stub fallback**: a failed network call THROWS. The in-memory stub is
 *     retained only as a test fixture (`marketplaceStubBackend`), never
 *     consulted by any function in this file.
 *
 * ── Wire-type changes landed with Phase 09.1 (D-MKT-15) ───────────────────
 *   - `MarketplaceListingKind` is the SIX-kind wire taxonomy.
 *   - `MarketplaceListingDetail.snapshot` is `CharacterSnapshot | null`: the
 *     backend omits it for non-creators, so it is absent, not empty. Code that
 *     assumed presence was a latent leak (T-09.1-09-01).
 *   - `PublishListingDraft` gains `visibility` plus the structured `payload`
 *     and the preview-image pair.
 *   - `ListingUpdateChanges` gains `visibility`.
 */

import { createLogger } from '../../utils/logger';
import * as cloudBackend from './marketplaceCloudBackend';
import { InsufficientCreditsError, MarketplaceError } from '../stub/StubServiceError';
import type {
  InferencePresetPayload,
  ImagePackPayload,
  MarketplaceListingKind,
  MarketplaceVisibilityValue,
  StructuredPayload,
  TextPackPayload,
  VoiceDesignPayload,
} from '../../utils/marketTypes';

const log = createLogger('[Marketplace]');

// Re-export the kind vocabulary so screens importing service types keep a
// single import root (the union lives in marketTypes, which is dependency-free).
export type { MarketplaceListingKind, MarketplaceVisibilityValue };
export type { StructuredPayload, TextPackPayload, ImagePackPayload };
export type { VoiceDesignPayload, InferencePresetPayload };

// ── Types (REST-shaped, documented for the backend) ──────────────────────

/**
 * Frozen character-card payload stored with a `character_card` listing at
 * publish time (KIND-SCHEMAS A3: the flat 11-field snapshot, verbatim).
 */
export interface CharacterSnapshot {
  name: string;
  description: string | null;
  personality: string | null;
  base_prompt: string | null;
  scenario: string | null;
  mes_example: string | null;
  voice_characteristics: string | null;
  typing_speed_wpm: number | null;
  audio_response_chance_percent: number | null;
  image_data: string | null;
  image_mime: string | null;
}

export type MarketplaceListingStatus = 'active' | 'pending' | 'removed';

/**
 * Why a listing was removed, as the wire reports it to its creator
 * (D-MKT-08). `code` is the CLOSED machine vocabulary the moderation path
 * stores (`sexual_content`, `copyright`, `account_deleted`, …) — never
 * free text. `note` is the moderator's optional explanation.
 */
export interface ListingRemovalReason {
  code: string;
  note?: string;
}

/** Public market-feed card (the wire summary shape). */
export interface MarketplaceListingSummary {
  id: string;
  title: string;
  creatorName: string;
  creatorAvatarText?: string;
  priceCoins: number;
  thumbnailText?: string;
  status: MarketplaceListingStatus;
  /** Asset family — the six-kind wire taxonomy (the wire summary carries it). */
  kind?: MarketplaceListingKind;
  /** Internal popularity counter — drives the 'popular' sort. */
  salesCount: number;
  /** ISO 8601 timestamp. */
  createdAt: string;
  /**
   * CREATOR-ONLY, and only on the My-Listings response: present when the
   * listing was removed (or flagged into `pending`) with a recorded reason.
   * Absent — not empty — when there was no reason to record.
   */
  removalReason?: ListingRemovalReason | null;
}

/**
 * Full listing detail (summary + description, tags and the frozen snapshot).
 *
 * `snapshot` is NULLABLE and the absence is MEANINGFUL: the backend populates it
 * for the creator and for nobody else (not even a buyer, whose copy arrives via
 * the asset endpoint). A non-creator therefore always sees `null` here and must
 * render from the preview fields — never assume the card is present.
 */
export interface MarketplaceListingDetail extends MarketplaceListingSummary {
  description: string;
  tags: string[];
  /** Creator-only frozen card. `null` when the caller is not the creator. */
  snapshot: CharacterSnapshot | null;
  /** Asset family — the six-kind wire taxonomy. */
  kind?: MarketplaceListingKind;
  /**
   * Availability classification (D-MKT-09). ALWAYS present on the wire detail;
   * optional here only so older cached shapes keep type-checking.
   */
  visibility?: MarketplaceVisibilityValue;
  /** Detail-screen teaser (preview context shown before acquisition). */
  previewText?: string | null;
  /** Base64 preview image (rendered only when present). */
  previewImageData?: string | null;
  /** MIME type of `previewImageData`. */
  previewMimeType?: string | null;
  /**
   * Plain URL of the public preview image. This is what the wire actually
   * serves (`previewImageUrl`, composed from the public preview key); the
   * base64 pair above is the legacy shape and stays null on a cloud read.
   */
  previewImageUrl?: string | null;
}

/** Query options for the public feed. */
export interface MarketplaceListingQuery {
  search?: string;
  sort?: 'recent' | 'price' | 'popular';
  /** Optional kind filter — the server validates it (unknown kind is a 400). */
  kind?: MarketplaceListingKind;
  /** 1-based page. Defaults server-side. */
  page?: number;
}

/**
 * Draft payload for publishing (upload-copy).
 *
 * `kind` selects the delivered asset family. `character_card` carries the frozen
 * `cardSnapshot`; the four structured kinds carry `payload`; `theme` carries its
 * body in `payload`. `visibility` is the explicit D-MKT-09 field — free-ness is
 * derived from `priceCoins == 0`, never from visibility.
 */
export interface PublishListingDraft {
  title: string;
  description: string;
  priceCoins: number;
  tags?: string[];
  /**
   * Frozen character card. REQUIRED for `character_card` (default kind);
   * ignored for the structured kinds, which send `payload` instead.
   */
  cardSnapshot?: CharacterSnapshot;
  /** Asset family — defaults to 'character_card'. */
  kind?: MarketplaceListingKind;
  /** Structured per-kind payload (text_pack / image_pack / voice_design / inference_preset). */
  payload?: StructuredPayload | Record<string, unknown> | null;
  /** Detail-screen teaser (preview context shown before acquisition). */
  previewText?: string | null;
  /** Base64 (or data-URL) preview image, ≤2 MiB decoded. */
  previewImageData?: string | null;
  /** MIME of `previewImageData` — required when it is not a data URL. */
  previewImageMime?: string | null;
  /** Availability classification (D-MKT-09). */
  visibility?: MarketplaceVisibilityValue;
  /** Local character profile this listing is published FROM (chat-lock linkage). */
  sourceProfileId?: string | null;
}

/** Owner-only listing edits (updateListing). */
export interface ListingUpdateChanges {
  title?: string;
  description?: string;
  priceCoins?: number;
  tags?: string[];
  /** Pass null to clear the teaser. */
  previewText?: string | null;
  /** Availability classification (D-MKT-09). */
  visibility?: MarketplaceVisibilityValue;
}

/**
 * Result of a successful acquisition (throws MarketplaceError on failure).
 * `deliveredEntryId` / `deliveredAssetId` let the UI deep-link into MyLibrary
 * right after acquiring.
 */
export interface AcquireResult {
  ok: true;
  listingId: string;
  /** Library entry (ownership row) id of the delivered asset. */
  deliveredEntryId?: string;
  /** Content-asset id inside the delivered library entry. */
  deliveredAssetId?: string;
}

/**
 * A delivered asset in the user's library.
 *
 * `kind` is the six-kind wire taxonomy. `snapshot` is nullable: the library
 * response carries metadata only, and the bytes arrive via `getContentAsset`.
 */
export interface ContentAsset {
  id: string;
  title: string;
  /**
   * Asset family — which payload shape the body decodes as.
   *
   * OPTIONAL BY THE WIRE, and deliberately so: the presigned asset endpoint
   * (`GET /v1/marketplace/assets/{id}`) returns only `{url, expiresAt}`. The
   * kind lives on the OWNERSHIP/LIBRARY row, which `getLibrary` populates.
   * `getContentAsset` therefore returns `undefined` here rather than guessing —
   * a guessed kind silently decoded text packs / themes / voices / presets as
   * character cards and created junk profiles on apply.
   */
  kind?: MarketplaceListingKind;
  /** Frozen character-card payload (kind === 'character_card'). */
  snapshot?: CharacterSnapshot | null;
  /**
   * Payload body. For `theme` / `text_pack` this is the text body; for a
   * presigned asset lookup it carries the short-lived download URL.
   */
  text?: string | null;
  thumbnailText?: string | null;
  /** ISO 8601 timestamp. */
  createdAt: string;
}

/**
 * The raw status of the SOURCE listing a library entry came from. This is the
 * migration 000047 vocabulary — never `hidden` (hiding is local state on the
 * ownership row, and a hidden entry never reaches this response at all).
 */
export type OwnedLibraryEntryListingStatus = 'active' | 'pending' | 'removed';

/** One entry in the user's library (how the asset was obtained + the asset). */
export interface OwnedLibraryEntry {
  /** Library entry (ownership row) id. */
  id: string;
  /**
   * The source listing's current status (phase 09.2, ECO-17). REQUIRED on the
   * wire: `GET /v1/marketplace/library` always projects it.
   *
   * This is the RAW status and is deliberately NOT what drives the punitive
   * "Removed from Market" label — a creator self-delist also yields
   * `'removed'`. Use {@link listingRemoved} for the label; use this only when
   * the UI genuinely needs the raw vocabulary (e.g. distinguishing `pending`
   * from `active`).
   */
  listingStatus: OwnedLibraryEntryListingStatus;
  /**
   * True ONLY when the source listing was removed by MODERATION — the money
   * policy from the backend (`db.LibraryEntryListingRemoved`), and the sole
   * signal the buyer-side "Removed from Market" label may key off.
   *
   * REQUIRED on the wire and never omitted, so `=== true` is a sound test.
   * FALSE for a creator self-delist (status `removed`, no moderation reason),
   * FALSE for an ordinary active/pending listing, and FALSE for a hidden
   * library entry (which never reaches this response anyway).
   *
   * This is the value that must reach `LibraryItemRow.removedFromMarket`; do
   * NOT derive the label from `listingStatus === 'removed'`, which would
   * wrongly punish buyers of a creator-delisted listing (D-ECO-10).
   */
  listingRemoved: boolean;
  /**
   * The newest MODERATOR-APPROVED version this entry could move to (Option D).
   * `max(servedVersion, payloadVersion)` as computed by the backend, so it is
   * NEVER lower than the version the buyer currently holds.
   *
   * REQUIRED on the wire and projected by the mapper. If you add a field to
   * `OwnedLibraryEntry` on the backend and forget it here, the client silently
   * drops it — that is exactly how `listingRemoved` went missing once already.
   */
  latestAvailableVersion: number;
  /**
   * True ONLY when a newer approved version exists. It is an OFFER, not an
   * action: the buyer keeps `payloadVersion` until they explicitly opt in by
   * calling {@link updateLibraryEntry}.
   *
   * Do NOT derive this from `listingStatus` or from a version arithmetic done
   * client-side; the backend owns the rule (it knows about `served_version`).
   */
  updateAvailable: boolean;
  /** The marketplace listing this entry came from. */
  listingId: string;
  title: string;
  /** How the entry was obtained. */
  kind: 'purchase' | 'free' | 'own';
  /** ISO 8601 timestamp. */
  acquiredAt: string;
  /** The delivered content asset. */
  asset: ContentAsset;
}

// ── Public API (14 functions — the preserved seam) ───────────────────────

/**
 * The public market feed — active listings only, newest first by default.
 * Search and sort run SERVER-side (the backend is the query engine; a
 * client-side scan is explicitly refused).
 */
export async function getListings(
  query?: MarketplaceListingQuery,
): Promise<MarketplaceListingSummary[]> {
  return cloudBackend.listListings(query);
}

/**
 * Full listing detail by id.
 * @throws {MarketplaceError} 404 `not_found` when the id is unknown OR when a
 *   non-creator asks for a non-`active` listing (the preview lock).
 */
export async function getListing(id: string): Promise<MarketplaceListingDetail> {
  return cloudBackend.getListing(id);
}

/**
 * Publish a listing — upload-copy semantics. The server validates, stores the
 * payload verbatim, and runs auto pre-moderation. The returned `status` is the
 * HONEST outcome:
 *
 *   `active`  → it passed and is live now
 *   `pending` → it is awaiting review (or failed the automated check)
 *
 * @throws {MarketplaceError} 400/422 `invalid_draft` for a rejected draft;
 *   401 `unauthorized` when signed out; 503 when the backend is unreachable.
 */
export async function publishListing(
  draft: PublishListingDraft,
): Promise<MarketplaceListingSummary> {
  const title = draft.title.trim();
  if (!title) {
    throw new MarketplaceError(400, 'listing title is required', { code: 'invalid_draft' });
  }
  if (!Number.isFinite(draft.priceCoins) || draft.priceCoins < 0) {
    throw new MarketplaceError(400, 'listing price must be a non-negative number of Bits', {
      code: 'invalid_draft',
    });
  }
  const kind = draft.kind ?? 'character_card';
  if (kind === 'character_card' && !draft.cardSnapshot) {
    throw new MarketplaceError(400, 'character_card listings require a card snapshot', {
      code: 'invalid_draft',
    });
  }
  if (kind !== 'character_card' && !draft.payload) {
    throw new MarketplaceError(400, `${kind} listings require a payload`, {
      code: 'invalid_draft',
    });
  }

  const summary = await cloudBackend.publishListing({ ...draft, title, kind });
  log.info(`Published listing "${summary.title}" (${summary.id}) — ${summary.status}`);
  return summary;
}

/**
 * Delist one of the caller's listings (creator soft-delete → `removed`).
 * Existing owners keep their copy; only new acquires stop.
 *
 * @throws {MarketplaceError} 404 `not_found` | 403 `forbidden`.
 */
export async function delistListing(id: string): Promise<void> {
  await cloudBackend.delistListing(id);
  log.info(`Delisted listing ${id}`);
}

/**
 * Owner-only listing edit. A CONTENT-changing edit re-enters moderation; a
 * metadata-only edit does not (the server decides from the content hash).
 *
 * @throws {MarketplaceError} 400 `invalid_draft` | 403 `forbidden` |
 *   404 `not_found`.
 */
export async function updateListing(
  id: string,
  changes: ListingUpdateChanges,
): Promise<MarketplaceListingDetail> {
  if (changes.title !== undefined && !changes.title.trim()) {
    throw new MarketplaceError(400, 'listing title is required', { code: 'invalid_draft' });
  }
  if (
    changes.priceCoins !== undefined &&
    (!Number.isFinite(changes.priceCoins) || changes.priceCoins < 0)
  ) {
    throw new MarketplaceError(400, 'listing price must be a non-negative number of Bits', {
      code: 'invalid_draft',
    });
  }

  const detail = await cloudBackend.updateListing(id, changes);
  log.info(`Updated listing ${id}`);
  return detail;
}

/**
 * Re-list a removed listing. ONLY `removed` → (re-classified) is allowed; any
 * other status is a 409.
 *
 * @throws {MarketplaceError} 403 `forbidden` | 404 `not_found` |
 *   409 `listing_not_available`.
 */
export async function relistListing(id: string): Promise<MarketplaceListingDetail> {
  const detail = await cloudBackend.relistListing(id);
  log.info(`Relisted listing ${id}`);
  return detail;
}

/**
 * Remove an entry from the caller's library.
 *
 * THIS IS A SOFT HIDE (KIND-SCHEMAS A5), NOT A REVOCATION. Ownership is
 * permanent, the buyer keeps their copy, and re-acquiring un-hides at zero
 * cost. This differs from the retired stub, which revoked ownership and
 * allowed a re-purchase; the money-safe behaviour wins (no double charge).
 *
 * @throws {MarketplaceError} 404 `not_found` | 403 `forbidden`.
 */
export async function removeLibraryEntry(entryId: string): Promise<void> {
  await cloudBackend.removeLibraryEntry(entryId);
  log.info(`Removed library entry ${entryId} (entitlement retained)`);
}

/**
 * Opt in to the newest MODERATOR-APPROVED version of content the caller already
 * owns (Option D).
 *
 * NOT a purchase: nothing is charged, no ledger row is written, and the receipt
 * keeps its original price and date. The buyer's version is frozen at purchase
 * by default; this is the ONLY path that advances it, and only forward.
 *
 * Idempotent — calling it when already current succeeds and changes nothing.
 *
 * @throws {MarketplaceError} 404 `not_found` | 403 `forbidden`.
 */
export async function updateLibraryEntry(
  entryId: string,
): Promise<cloudBackend.LibraryUpdateResult> {
  return cloudBackend.updateLibraryEntry(entryId);
}

/**
 * The listing published from a local character profile, or null.
 *
 * The endpoint is CREATOR-SCOPED, so it can only ever resolve the caller's own
 * listing; an unknown or foreign profile id is a 404 → `null`.
 */
export async function getListingForProfile(
  profileId: string,
): Promise<MarketplaceListingDetail | null> {
  return cloudBackend.getListingForProfile(profileId);
}

/**
 * Chat-lock rule — architecturally `false`, not "not yet wired".
 *
 * The product intent (viewable free, chat locked until acquired) is not
 * expressible from this side of the API:
 *
 *   • `getListingForProfile` is CREATOR-SCOPED server-side
 *     (`WHERE creator_user_id = ? AND source_profile_id = ?`), so a resolved
 *     listing ALWAYS belongs to the caller. A foreign profile id is a 404.
 *   • The wire WITHHOLDS `sourceProfileId` from non-creators (it is one of the
 *     owner-only fields omitted from the detail response), so a foreign
 *     listing cannot even be attributed to a profile on this device.
 *
 * A creator is never locked out of, or charged for, their own content, so for
 * every listing this predicate can observe the only correct answer is `false`.
 * That is a property of the contract, not a TODO, a bug, or a missing branch.
 * It becomes answerable only if the API exposes a non-creator-visible ownership
 * signal — a separate product/backend decision, deliberately not invented here.
 *
 * The real paid-content gate for a non-creator lives in the server response
 * itself (owner-only fields absent + non-`active` 404 + ownership-gated asset
 * presigns). There is no server chat gate and none is called (Pitfall 3), so
 * this stays a client-side predicate — retained as the seam a future lock would
 * plug into, and it must never be described as an active gate.
 */
export async function isChatLocked(profileId: string): Promise<boolean> {
  const listing = await cloudBackend.getListingForProfile(profileId);
  // No listing → nothing to lock. A listing we can read is OUR OWN → the
  // creator is never locked out. Both branches are deliberate; reaching here
  // with a foreign listing is impossible by construction, not by luck.
  if (!listing) return false;
  return false;
}

/**
 * Acquire a listing.
 *
 * Money is entirely server-side: paid acquire debits the ledger and grants
 * ownership in ONE transaction, idempotent on the ownership row. This method does
 * NOT touch the local wallet (doing so would double-debit).
 *
 * @throws {MarketplaceError} 404 `not_found` | 409 `listing_not_available`.
 * @throws {InsufficientCreditsError} 402 `quota_exceeded`, carrying the
 *   remaining balance in `coinsAvailable`.
 */
export async function acquire(listingId: string): Promise<AcquireResult> {
  const result = await cloudBackend.acquire(listingId);
  log.info(`Acquired listing ${listingId}`);
  return result;
}

/** Listings published by the current user (all statuses, newest first). */
export async function getMyListings(): Promise<MarketplaceListingSummary[]> {
  return cloudBackend.getMyListings();
}

/** The caller's owned library. */
export async function getLibrary(): Promise<OwnedLibraryEntry[]> {
  return cloudBackend.getLibrary();
}

/**
 * Fetch a content asset by id (ContentAssetScreen's data path).
 *
 * `id` is the DELIVERED ASSET ID (the ownership row id). The backend mints a
 * short-lived presigned URL only after the ownership check.
 *
 * @throws {MarketplaceError} 404 `not_found` | 403 `forbidden`.
 */
export async function getContentAsset(id: string): Promise<ContentAsset> {
  return cloudBackend.getContentAsset(id);
}

/**
 * Re-fetch marketplace data (pull-to-refresh).
 *
 * There is no client-side cache to invalidate any more — every read above goes
 * to the network — so a refresh is expressed by the caller simply re-invoking
 * the read it cares about. Kept as an exported no-op so the existing screens'
 * refresh handlers still compile and to document that the stub's fixture
 * re-seeding is gone.
 */
export async function refresh(): Promise<void> {
  log.info('Marketplace refresh requested (no client cache; reads are live)');
}

// Re-exported for callers that previously reached for the stub-era error type.
export { InsufficientCreditsError, MarketplaceError };
