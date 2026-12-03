/**
 * marketplaceCloudBackend — the REAL marketplace backend (Phase 09.1, D-MKT-16).
 *
 * This module serves the same seam contract `marketplaceStubBackend` used to
 * serve, but every method is a call to the first-party marketplace-service over
 * the regenerated `@harmony-ai-solutions/soulbits-api-client`. It is selected by
 * `MarketplaceService` at import time; the stub is NOT in the runtime path (no
 * silent fallback to fixtures when the network fails — a failed call surfaces as
 * an honest `MarketplaceError`, never fake success or stale stub data).
 *
 * ── WIRE CONTRACT NOTES (verified against the shipped spec) ────────────────
 *
 *   • `GET /v1/marketplace/listings` returns the `DiscoverPage` envelope
 *     `{items,total,page,page_size}`; `items` is `[]` (never null) when empty.
 *
 *   • `GET /v1/marketplace/listings/{id}` OMITS owner-only fields
 *     (`snapshot`, `payload`, `payload_key`, `contentHash`, `sourceProfileId`,
 *     `payload_version`) for a non-creator — ABSENT, not null. The mapping
 *     below therefore tests for KEY PRESENCE and yields `snapshot: null` when
 *     absent, so no screen can mistake "withheld" for "empty card".
 *
 *   • `POST .../acquire` answers 402 with `error_code: quota_exceeded` and a
 *     `coins_available` integer. The JS client's `APIError` does NOT surface
 *     that field (it maps the inference-gateway `soul_credits_available`), so
 *     this module reads the raw non-throwing result body rather than the thrown
 *     error. That is the only way to preserve the balance the UI needs.
 *
 *   • `GET /v1/marketplace/assets/{id}` returns `{url, expiresAt}` — a
 *     short-lived presigned GET, NOT the asset bytes. See getContentAsset.
 *
 * Per-kind payload shapes live in 09.1-KIND-SCHEMAS.md and are modelled in
 * `src/utils/marketTypes.ts`.
 */

import { APIError } from '@harmony-ai-solutions/soulbits-api-client';
import AuthService from '../auth/AuthService';
import { buildSoulbitsClient } from '../cloud/soulbitsClient';
import { CLOUD_HOSTS } from '../../config/cloud';
import { InsufficientCreditsError, MarketplaceError } from '../stub/StubServiceError';
import { generateId } from '../../utils/uuid';
import { createLogger } from '../../utils/logger';
import type { MarketplaceListingKind } from '../../utils/marketTypes';
import type {
  AcquireResult,
  CharacterSnapshot,
  ContentAsset,
  ListingRemovalReason,
  ListingUpdateChanges,
  MarketplaceListingDetail,
  MarketplaceListingQuery,
  MarketplaceListingStatus,
  MarketplaceListingSummary,
  OwnedLibraryEntry,
  OwnedLibraryEntryListingStatus,
  PublishListingDraft,
} from './MarketplaceService';

const log = createLogger('[Marketplace/cloud]');

/** Default page size for the Discover feed (the server enforces its own max). */
const DISCOVER_PAGE_SIZE = 50;

// ── Client plumbing ──────────────────────────────────────────────────────

/**
 * Build a marketplace client bound to the caller's current PASETO.
 *
 * The marketplace-service lives behind the SAME gateway host as auth in cloud
 * mode (`/v1/marketplace/*` is an ALB path rule — KIND-SCHEMAS OQ5), so the
 * client's `cloudURL` is `CLOUD_HOSTS.auth`. In local dev the marketplace
 * container publishes on host 18093, but the app's split-port config has no
 * marketplace entry yet; see the SUMMARY's deferred items.
 */
async function buildClient() {
  const paseto = await AuthService.getToken();
  if (!paseto) {
    throw new MarketplaceError(401, 'sign in to use the marketplace', {
      code: 'unauthorized',
    });
  }
  return buildSoulbitsClient({ paseto, cloudURL: CLOUD_HOSTS.auth });
}

/** True when an unknown value is an `APIError` from the JS client. */
function isAPIError(error: unknown): error is APIError {
  return error instanceof APIError;
}

/** The HTTP status carried by an unknown error, when it has one. */
function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * Map a client `APIError` (or any thrown value) onto the app-local
 * `MarketplaceError` taxonomy the UI already branches on.
 *
 * The app never imports the client's error type in UI code — the swap seam
 * stays app-owned — so this boundary translation is mandatory.
 */
function toMarketplaceError(error: unknown, fallbackMessage: string): MarketplaceError {
  if (error instanceof MarketplaceError) return error;

  if (isAPIError(error)) {
    const code = error.code ?? defaultCodeForStatus(error.status);
    return new MarketplaceError(error.status, error.message || fallbackMessage, {
      code,
      upgradeUrl: error.upgradeUrl,
      currentTier: error.currentTier,
      requiredTier: error.requiredTier,
      taskId: error.taskId,
    });
  }

  const status = statusOf(error);
  if (typeof status === 'number') {
    return new MarketplaceError(status, fallbackMessage, {
      code: defaultCodeForStatus(status),
    });
  }

  // Transport failure (DNS, offline, TLS): 503 is the honest answer — the
  // caller may retry. Never a fake success.
  log.warn(`marketplace call failed: ${String(error)}`);
  return new MarketplaceError(503, fallbackMessage, { code: 'network_error' });
}

/** Best-effort machine code for a status when the body carried none. */
function defaultCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'invalid_request';
    case 401:
      return 'unauthorized';
    case 403:
      return 'forbidden';
    case 404:
      return 'not_found';
    case 409:
      return 'listing_not_available';
    case 422:
      return 'invalid_draft';
    case 429:
      return 'rate_limited';
    default:
      return status >= 500 ? 'backend_unavailable' : 'request_failed';
  }
}

// ── Wire → app type mapping ──────────────────────────────────────────────

/** The subset of the wire summary the app's card shape needs. */
interface WireSummary {
  id: string;
  kind?: string;
  title: string;
  previewText?: string;
  tags?: string[];
  priceCoins: number;
  status?: string;
  creatorName?: string;
  salesCount?: number;
  previewImageUrl?: string;
  createdAt: string;
  updatedAt?: string;
  /** Creator-only. Absent when the listing carries no recorded reason. */
  removalReason?: { code?: string; note?: string } | null;
}

/** The wire detail additionally carries the owner-only (often absent) fields. */
interface WireDetail extends WireSummary {
  description?: string;
  snapshot?: unknown;
  payload?: unknown;
  sourceProfileId?: string | null;
  payload_version?: number | null;
}

/**
 * Normalise the wire status onto the app union.
 * The wire has exactly `active | pending | removed`; an unexpected value is
 * treated as `pending` (the fail-safe default the server itself uses).
 */
function toStatus(raw: string | undefined): MarketplaceListingStatus {
  if (raw === 'active' || raw === 'removed' || raw === 'pending') return raw;
  return 'pending';
}

/**
 * Normalise the wire kind onto the six-kind union, or `null` when it cannot be
 * named.
 *
 * A pre-09.1 server (or a legacy row) may still say `'text'`, which is
 * superseded by `text_pack` — that mapping is a REAL wire equivalence and is
 * kept.
 *
 * Everything else that is not one of the six kinds yields `null`. This used to
 * fall back to `'character_card'`, which is the same trapdoor that made every
 * library item decode as a card: a guessed family renders the wrong body and,
 * on apply, creates a junk character profile. The screens already carry honest
 * unknown-kind states (`ContentAssetScreen` dead-ends; `LibraryItemRow` drops
 * its label and icon), so returning `null` degrades visibly rather than
 * silently. The detail/discover screens keep their own explicit fallback for a
 * `null` — they never receive a fabricated kind from this boundary.
 */
function toKind(raw: string | undefined): MarketplaceListingKind | null {
  switch (raw) {
    case 'character_card':
    case 'theme':
    case 'text_pack':
    case 'image_pack':
    case 'voice_design':
    case 'inference_preset':
      return raw;
    case 'text':
      return 'text_pack';
    default:
      return null;
  }
}

/** Author initials for the card avatar (`creatorName` is optional on the wire). */
function avatarTextFor(creatorName: string | undefined): string | undefined {
  if (!creatorName) return undefined;
  const initials = creatorName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part.charAt(0).toUpperCase())
    .join('');
  return initials || undefined;
}

/** Map a wire summary row onto the app's card shape. */
function toSummary(wire: WireSummary): MarketplaceListingSummary {
  return {
    id: wire.id,
    title: wire.title,
    creatorName: wire.creatorName ?? '',
    creatorAvatarText: avatarTextFor(wire.creatorName),
    priceCoins: wire.priceCoins ?? 0,
    // `previewText` is the wire's teaser; the card shows it as its thumbnail
    // caption. There is no separate thumbnail text on the wire.
    thumbnailText: wire.previewText,
    status: toStatus(wire.status),
    // The wire summary carries the kind; the feed's filter vocabulary needs it
    // (plan 09.1-10). An UNRESOLVABLE kind is left absent (`undefined`) rather
    // than guessed — see toKind. The card then renders its neutral family and
    // the kind filter simply never matches it.
    kind: toKind(wire.kind) ?? undefined,
    salesCount: wire.salesCount ?? 0,
    createdAt: wire.createdAt,
    removalReason: toRemovalReason(wire.removalReason),
  };
}

/**
 * Narrow the creator-only `removalReason` object.
 *
 * Returns `null` when the field is absent or carries no usable code — the
 * manager row then renders its neutral "reason unavailable" line rather than
 * inventing a reason. `note` is preserved verbatim when present.
 */
function toRemovalReason(
  raw: { code?: string; note?: string } | null | undefined,
): ListingRemovalReason | null {
  if (!raw || typeof raw !== 'object') return null;
  const code = typeof raw.code === 'string' ? raw.code.trim() : '';
  if (!code) return null;
  const note = typeof raw.note === 'string' ? raw.note : undefined;
  return { code, note };
}

/**
 * Map a wire detail onto the app's detail shape.
 *
 * `snapshot` becomes `null` when the field is ABSENT (the non-creator case),
 * which is the honest representation: the caller is not entitled to the card.
 * A present-but-null value also yields `null` — both halves of the wire
 * contract (`nullable` + `not required`) collapse to "no card for you".
 */
function toDetail(wire: WireDetail): MarketplaceListingDetail {
  return {
    ...toSummary(wire),
    description: wire.description ?? '',
    tags: Array.isArray(wire.tags) ? [...wire.tags] : [],
    snapshot: toSnapshot(wire.snapshot),
    // Absent stays absent — never a guessed `character_card`.
    kind: toKind(wire.kind) ?? undefined,
    previewText: wire.previewText ?? null,
    // The wire exposes a public `previewImageUrl` (a plain URL composed from the
    // public preview key), NOT base64 — so the URL is surfaced on
    // `previewImageUrl` and the base64 pair stays null. The detail screen
    // renders the URL directly and falls back to the icon tile when absent
    // (E14 partial-preview rule: no broken image frame).
    previewImageData: null,
    previewMimeType: null,
    previewImageUrl: wire.previewImageUrl ?? null,
  };
}

/**
 * Narrow the wire's permissive `snapshot` (`Record<string, never> | null`) onto
 * the frozen flat `CharacterSnapshot`. Returns null when absent/null so a
 * locked detail renders from preview fields only (D-MKT-10 / T-09.1-09-01).
 */
function toSnapshot(raw: unknown): CharacterSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  // A stored document that carries no `name` is not a character card (the other
  // five kinds leave `snapshot` absent entirely). Treat it as withheld.
  if (typeof obj.name !== 'string') return null;
  return {
    name: obj.name,
    description: asStringOrNull(obj.description),
    personality: asStringOrNull(obj.personality),
    base_prompt: asStringOrNull(obj.base_prompt),
    scenario: asStringOrNull(obj.scenario),
    mes_example: asStringOrNull(obj.mes_example),
    voice_characteristics: asStringOrNull(obj.voice_characteristics),
    typing_speed_wpm: asNumberOrNull(obj.typing_speed_wpm),
    audio_response_chance_percent: asNumberOrNull(obj.audio_response_chance_percent),
    image_data: asStringOrNull(obj.image_data),
    image_mime: asStringOrNull(obj.image_mime),
  };
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// ── Listing queries ──────────────────────────────────────────────────────

/**
 * The public Discover feed.
 *
 * The search/sort work happens SERVER-side (the backend refuses to be a
 * client-side scan): `search` LIKE-matches title/creator, `sort` is validated
 * against the executed query map, and an unknown `kind` is a 400 rather than
 * "return everything".
 */
export async function listListings(
  query?: MarketplaceListingQuery & { kind?: MarketplaceListingKind; page?: number },
): Promise<MarketplaceListingSummary[]> {
  try {
    const client = await buildClient();
    const data = await client.marketplace.discoverListingsOrThrow({
      search: query?.search?.trim() || undefined,
      kind: query?.kind,
      sort: query?.sort,
      page: query?.page,
      page_size: DISCOVER_PAGE_SIZE,
    });
    const items = (data?.items ?? []) as unknown as WireSummary[];
    return items.map(toSummary);
  } catch (error) {
    throw toMarketplaceError(error, 'could not load the marketplace');
  }
}

/**
 * Full listing detail by id.
 *
 * A non-creator receives a 404 for any non-`active` listing (the preview lock),
 * and owner-only fields are ABSENT rather than null — hence the null snapshot.
 */
export async function getListing(id: string): Promise<MarketplaceListingDetail> {
  try {
    const client = await buildClient();
    const data = await client.marketplace.getListingOrThrow(id);
    return toDetail(data as unknown as WireDetail);
  } catch (error) {
    throw toMarketplaceError(error, `could not load listing ${id}`);
  }
}

/** Listings published by the current user — every status, newest first. */
export async function getMyListings(): Promise<MarketplaceListingSummary[]> {
  try {
    const client = await buildClient();
    const rows = await client.marketplace.getMyListingsOrThrow();
    const items = (rows ?? []) as unknown as WireSummary[];
    return items.map(toSummary);
  } catch (error) {
    throw toMarketplaceError(error, 'could not load your listings');
  }
}

/**
 * The caller's own listing published from a local profile, or null.
 *
 * This endpoint can ONLY ever return the caller's own listing (the query is
 * creator-scoped), and a foreign/unknown profile id is a 404 — so a 404 maps to
 * `null`, not an error. Any other failure is honest.
 */
export async function getListingForProfile(
  profileId: string,
): Promise<MarketplaceListingDetail | null> {
  try {
    const client = await buildClient();
    const data = await client.marketplace.getListingForProfileOrThrow(profileId);
    return toDetail(data as unknown as WireDetail);
  } catch (error) {
    if (statusOf(error) === 404) return null;
    throw toMarketplaceError(error, `could not resolve listing for profile ${profileId}`);
  }
}

// ── Publish / update / lifecycle ─────────────────────────────────────────

/**
 * Publish a listing (upload-copy). The server stores the payload VERBATIM after
 * per-kind validation and then runs auto pre-moderation:
 *
 *   passing verdict           → `active`
 *   flagged / mistagged       → `pending`
 *   classifier error or unset → `pending`   (never a 5xx, never active)
 *
 * The returned status is the HONEST outcome the publish screen must show — that
 * is why this returns the full summary rather than a boolean.
 */
export async function publishListing(
  draft: PublishListingDraft,
): Promise<MarketplaceListingSummary> {
  try {
    const client = await buildClient();
    const body = {
      kind: draft.kind ?? 'character_card',
      title: draft.title.trim(),
      description: draft.description || undefined,
      previewText: draft.previewText ?? undefined,
      tags: draft.tags?.length ? draft.tags : undefined,
      priceCoins: draft.priceCoins,
      visibility: draft.visibility,
      sourceProfileId: draft.sourceProfileId ?? undefined,
      payload: buildPublishPayload(draft),
      previewImageData: draft.previewImageData ?? undefined,
      previewImageMime: normalizePreviewMime(draft.previewImageMime),
    };
    const data = await client.marketplace.publishListingOrThrow(
      body as unknown as Parameters<typeof client.marketplace.publishListingOrThrow>[0],
    );
    log.info(`Published "${draft.title}" → ${(data as unknown as WireSummary).status}`);
    // The publish response is the DETAIL shape (it carries the owner's own
    // snapshot/payload), so map it as a detail summary via `toSummary`.
    return toSummary(data as unknown as WireSummary);
  } catch (error) {
    throw toMarketplaceError(error, 'could not publish this listing');
  }
}

/**
 * Build the per-kind `payload` object from the draft.
 *
 * `character_card` sends the flat `CharacterSnapshot` verbatim (KIND-SCHEMAS
 * A3) — the frozen 11-field document, which the server stores as-is.
 * `theme` and the four structured kinds send `draft.payload`, which the wizard
 * has already assembled and validated.
 */
function buildPublishPayload(draft: PublishListingDraft): Record<string, unknown> | undefined {
  if (draft.payload) return draft.payload as Record<string, unknown>;
  if (draft.kind === 'character_card' || draft.kind === undefined) {
    return draft.cardSnapshot as unknown as Record<string, unknown>;
  }
  return undefined;
}

/** The wire accepts only the three image MIMEs; anything else is dropped. */
function normalizePreviewMime(
  mime: string | null | undefined,
): 'image/png' | 'image/jpeg' | 'image/webp' | undefined {
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/webp') return mime;
  return undefined;
}

/** Delist (creator soft-delete → `removed`). Deletes no ownership row. */
export async function delistListing(id: string): Promise<void> {
  try {
    const client = await buildClient();
    await client.marketplace.delistListingOrThrow(id);
    log.info(`Delisted listing ${id}`);
  } catch (error) {
    throw toMarketplaceError(error, `could not delist listing ${id}`);
  }
}

/**
 * Owner-only partial update. A CONTENT-changing edit re-enters moderation; a
 * metadata-only edit does not — the server decides from the content hash.
 */
export async function updateListing(
  id: string,
  changes: ListingUpdateChanges,
): Promise<MarketplaceListingDetail> {
  try {
    const client = await buildClient();
    const body: Record<string, unknown> = {};
    if (changes.title !== undefined) body.title = changes.title.trim();
    if (changes.description !== undefined) body.description = changes.description;
    if (changes.priceCoins !== undefined) body.priceCoins = changes.priceCoins;
    if (changes.tags !== undefined) body.tags = changes.tags;
    if (changes.previewText !== undefined) {
      // The wire has no "clear" sentinel for previewText: an empty string is
      // the closest honest representation of "remove the teaser".
      body.previewText = changes.previewText ?? '';
    }
    if (changes.visibility !== undefined) body.visibility = changes.visibility;

    const data = await client.marketplace.updateListingOrThrow(id, body);
    log.info(`Updated listing ${id}`);
    return toDetail(data as unknown as WireDetail);
  } catch (error) {
    throw toMarketplaceError(error, `could not update listing ${id}`);
  }
}

/** Relist a `removed` listing. Anything not `removed` is a 409 server-side. */
export async function relistListing(id: string): Promise<MarketplaceListingDetail> {
  try {
    const client = await buildClient();
    const data = await client.marketplace.relistListingOrThrow(id);
    log.info(`Relisted listing ${id}`);
    return toDetail(data as unknown as WireDetail);
  } catch (error) {
    throw toMarketplaceError(error, `could not relist listing ${id}`);
  }
}

// ── Acquire ──────────────────────────────────────────────────────────────

/**
 * Acquire a listing.
 *
 * Money semantics are entirely server-side: paid acquire debits the coin ledger
 * and grants ownership in ONE transaction, idempotent on the ownership row (a
 * retry is a no-op; a second charge is unrepresentable). The app therefore does
 * NOT touch `walletService` here — the old stub did, and doing so now would
 * double-debit.
 *
 * 402 → `InsufficientCreditsError` carrying `coins_available`. The client's
 * `APIError` drops that field, so this method inspects the raw result body
 * (using the non-throwing `acquireListing`) to preserve the balance.
 */
export async function acquire(listingId: string): Promise<AcquireResult> {
  const client = await buildClient();
  const result = await client.marketplace.acquireListing(listingId);

  if (result.error) {
    const body = result.error as Record<string, unknown>;
    const status = result.response.status;
    const code = (body.error_code as string | undefined) ?? (body.error as string | undefined);
    const message = (body.message as string | undefined) ?? `HTTP ${status}`;

    if (status === 402) {
      // Preserve the balance. `coins_available: 0` MUST survive as 0 — the UI's
      // "you have 0 Bits right now" line depends on it being a number.
      const coins = body.coins_available;
      if (typeof coins === 'number' && Number.isFinite(coins)) {
        throw new InsufficientCreditsError(coins);
      }
      // A 402 with no balance read: still a definitive refusal, but we cannot
      // claim a number. Fall through to the quota error without a balance.
      throw new MarketplaceError(402, message, { code: code ?? 'quota_exceeded' });
    }

    throw new MarketplaceError(status, message, { code: code ?? defaultCodeForStatus(status) });
  }

  const data = result.data as unknown as {
    ok: boolean;
    listingId: string;
    deliveredEntryId: string;
    deliveredAssetId: string;
  };
  log.info(`Acquired listing ${listingId} (entry ${data.deliveredEntryId})`);
  return {
    ok: true,
    listingId: data.listingId ?? listingId,
    deliveredEntryId: data.deliveredEntryId,
    deliveredAssetId: data.deliveredAssetId,
  };
}

// ── Library / content assets ─────────────────────────────────────────────

/**
 * The caller's owned content. Returns a bare array (`[]` when empty); hidden
 * rows are excluded server-side.
 *
 * The wire carries only listing-level metadata (no payload), so the delivered
 * `asset` this seam promises is reconstructed from that metadata. The actual
 * bytes arrive via `getContentAsset`.
 */
export async function getLibrary(): Promise<OwnedLibraryEntry[]> {
  try {
    const client = await buildClient();
    const rows = await client.marketplace.getLibraryOrThrow();
    // `listingStatus` and `listingRemoved` are REQUIRED on the regenerated
    // wire (ECO-17). They are projected here rather than re-derived so the
    // money policy stays single-sourced on the backend: `listingRemoved` is
    // true ONLY for a moderation takedown, so a creator self-delist
    // (`listingStatus: 'removed'`, `listingRemoved: false`) must NOT trip the
    // buyer's punitive label.
    const items = (rows ?? []) as unknown as {
      entryId: string;
      listingId: string;
      kind: string;
      listingKind: string;
      title: string;
      creatorName?: string;
      previewImageUrl?: string;
      pricePaid: number;
      payloadVersion: number;
      // Option D — REQUIRED on the wire. A field the backend adds but this
      // hand-written projection omits is silently dropped on the floor; that is
      // exactly how `listingRemoved` went missing once. Read them here and
      // pass them through below.
      latestAvailableVersion: number;
      updateAvailable: boolean;
      acquiredAt: string;
      listingStatus: OwnedLibraryEntryListingStatus;
      listingRemoved: boolean;
    }[];
    return items.map(row => {
      // A kind we cannot name stays UNDEFINED — the library row then renders
      // without a family label/icon and ContentAssetScreen dead-ends honestly
      // instead of decoding the payload as the wrong family (the bug that made
      // every item a character card).
      const kind = toKind(row.listingKind) ?? undefined;
      const asset: ContentAsset = {
        // The library and the asset endpoint address the entry by the OWNERSHIP
        // row id, so that id is the asset id the screen passes to getContentAsset.
        id: row.entryId,
        title: row.title,
        kind,
        // Payload bytes are NOT on this response; ContentAssetScreen fetches the
        // presigned URL through getContentAsset(entryId).
        snapshot: null,
        text: null,
        thumbnailText: row.previewImageUrl ?? null,
        createdAt: row.acquiredAt,
      };
      return {
        id: row.entryId,
        listingId: row.listingId,
        title: row.title,
        kind: row.kind as OwnedLibraryEntry['kind'],
        acquiredAt: row.acquiredAt,
        listingStatus: row.listingStatus,
        // Passed through verbatim — never derived from `listingStatus`.
        listingRemoved: row.listingRemoved === true,
        // Option D — both passed through VERBATIM. `updateAvailable` is the
        // backend's money policy (served_version > acquired); do not recompute
        // it here, and do not fall back to `false`, because that would hide a
        // real offer behind a dropped field.
        latestAvailableVersion:
          typeof row.latestAvailableVersion === 'number'
            ? row.latestAvailableVersion
            : row.payloadVersion,
        updateAvailable: row.updateAvailable === true,
        asset,
      };
    });
  } catch (error) {
    throw toMarketplaceError(error, 'could not load your library');
  }
}

/**
 * Remove a library entry. THIS IS A SOFT HIDE (KIND-SCHEMAS A5): ownership is
 * permanent, the buyer keeps their copy, and re-acquiring un-hides at zero cost.
 *
 * NOTE the semantic shift from the stub, which revoked ownership: after this
 * fails to revoke, the copy stays deliverable — that is the money-safe ruling,
 * recorded in KIND-SCHEMAS A5 and flagged here.
 */
export async function removeLibraryEntry(entryId: string): Promise<void> {
  try {
    const client = await buildClient();
    await client.marketplace.removeLibraryEntryOrThrow(entryId);
    log.info(`Hid library entry ${entryId} (entitlement retained)`);
  } catch (error) {
    throw toMarketplaceError(error, `could not remove library entry ${entryId}`);
  }
}

/** The post-update state returned by the opt-in endpoint. */
export interface LibraryUpdateResult {
  entryId: string;
  /** The version the buyer NOW holds. */
  payloadVersion: number;
  /** The newest approved version (>= payloadVersion). */
  latestAvailableVersion: number;
  /** False once the caller is current. */
  updateAvailable: boolean;
}

/**
 * Opt in to the newest MODERATOR-APPROVED version of content the caller already
 * owns (Option D).
 *
 * THIS IS NOT A PURCHASE. No coins are charged, no ledger row is written, and
 * the receipt's price and acquisition date are unchanged — it is "give me the
 * newest approved copy of what I already own", free. The target is the approved
 * `served_version`, never a creator's unreviewed upload.
 *
 * Idempotent: calling it when already current succeeds and changes nothing.
 *
 * `entryId` is the OWNERSHIP row id (the library's `entryId`), not the listing.
 */
export async function updateLibraryEntry(entryId: string): Promise<LibraryUpdateResult> {
  try {
    const client = await buildClient();
    const res = await client.marketplace.updateMarketplaceLibraryEntryOrThrow(entryId);
    const data = res as unknown as {
      entryId: string;
      payloadVersion: number;
      latestAvailableVersion: number;
      updateAvailable: boolean;
    };
    log.info(
      `Updated library entry ${entryId} to v${data.payloadVersion} (approved v${data.latestAvailableVersion})`,
    );
    return {
      entryId: data.entryId ?? entryId,
      payloadVersion: data.payloadVersion,
      latestAvailableVersion: data.latestAvailableVersion,
      updateAvailable: data.updateAvailable === true,
    };
  } catch (error) {
    throw toMarketplaceError(error, `could not update library entry ${entryId}`);
  }
}

/**
 * Mint a short-lived download URL for owned content.
 *
 * `id` is the DELIVERED ASSET ID (the ownership row id the library returned),
 * not the listing id. The server mints the presigned GET only AFTER the
 * ownership check, and the URL lives only in this body.
 *
 * ── WHY kind/title ARE ABSENT HERE ───────────────────────────────────────
 *
 * `AssetResponse` is `{url, expiresAt}` on the wire (assets.go). The presigned
 * endpoint deliberately carries NEITHER the kind nor the listing title: both
 * live on the ownership/library row, not on the asset response.
 *
 * This function therefore returns `kind: undefined` and `title: ''`. It must
 * NEVER fabricate a kind — a hardcoded `'character_card'` here made every
 * non-card asset decode as a character card (creating a junk profile on apply)
 * and made image packs undecodable. Callers carry the kind down the route from
 * `getLibrary`; `ContentAssetScreen` falls back to a by-entryId library lookup
 * and shows an honest unknown-kind state when even that cannot resolve one.
 */
export async function getContentAsset(id: string): Promise<ContentAsset> {
  try {
    const client = await buildClient();
    const data = await client.marketplace.getContentAssetOrThrow(id);
    return {
      id,
      title: '',
      // Honest absence: the wire has no kind. See getLibrary for the real one.
      kind: undefined,
      snapshot: null,
      text: data.url,
      thumbnailText: data.expiresAt,
      createdAt: new Date().toISOString(),
    };
  } catch (error) {
    throw toMarketplaceError(error, `could not fetch content asset ${id}`);
  }
}

// ── Chat lock (DORMANT predicate — own content is permanently unlocked) ──

/**
 * Chat-lock rule, client-side by design (Pitfall 3 — there is no server chat
 * gate and none is called). NO caller uses it to gate a chat today: the store
 * predicate `isChatLocked` ignores it and always answers `false`.
 *
 * It would be true only when the profile's listing is `active`, was published
 * FROM this profile, is NOT the local user's own, and is NOT owned.
 * `getListingForProfile` is creator-scoped server-side, so a non-null result
 * here means the caller IS the creator — which makes the lock permanently
 * false for own listings, i.e. for every listing this predicate can be given.
 *
 * Kept as a pure predicate over an already-resolved listing so the caller
 * decides when to spend the round trip.
 */
export function isChatLockedForListing(listing: MarketplaceListingDetail): boolean {
  // Creator's own listing → never locked (creator bypass).
  if (listing.creatorName === '') return false;
  return listing.status === 'active' && !listing.snapshot;
}

// ── Store facade ─────────────────────────────────────────────────────────

/**
 * The backend object `MarketplaceService` binds to. Every method is the real
 * network call above; there is no fallback path.
 */
export const cloudBackend = {
  listListings,
  getListing,
  getMyListings,
  getListingForProfile,
  publishListing,
  delistListing,
  updateListing,
  relistListing,
  acquire,
  getLibrary,
  removeLibraryEntry,
  getContentAsset,
  isChatLockedForListing,
};

export type MarketplaceCloudBackend = typeof cloudBackend;

/**
 * Identifier of the live backend, exported so tests and the SUMMARY can assert
 * the stub is not in the runtime path.
 */
export const BACKEND_KIND = 'cloud' as const;
