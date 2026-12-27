/**
 * avatarClient — the app's avatar management data layer (avatar feature 5-2).
 *
 * Wraps the vendored `@soulbitsai/avatar-profile-client` with the app's LOOPBACK
 * transport so no screen ever talks to raw endpoints or re-implements wire
 * mapping: the shared client owns the typed REST surface, the camelCase boundary
 * mapping, the reject-code vocabulary and the error normalization
 * (`AvatarClientError`).
 *
 * ── TRANSPORT ───────────────────────────────────────────────────────────────
 *
 * The shared client's default transport is a same-origin `fetch` that builds
 * `FormData` from `Blob`s. On React Native that is the wrong shape twice over:
 *
 *   1. bytes never live in a JS `Blob` here — a document picker hands us a
 *      `file://` (or `content://`) URI and RN's multipart layer streams from it;
 *   2. the engine requires `X-Loopback-Token` (management auth).
 *
 * {@link createAvatarTransport} is that adapter: it resolves the live loopback
 * connection PER REQUEST (an engine restart re-issues the token), appends image
 * parts as RN file descriptors `{uri, name, type}`, and leaves serialization of
 * JSON bodies to itself. It never throws on an HTTP error status — the client
 * normalizes those — and rejects only on genuine transport failures, which the
 * client turns into `code: 'network_error'`.
 *
 * ── EXPRESSION-SET PERSISTENCE (Correction B) ───────────────────────────────
 *
 * The engine's expression-set route is **GET-only** (`1-4`,
 * `management/routes_avatar_state.go`) and the shared client likewise exposes
 * only `getEntityExpressionSet`. The authored document lives in
 * `character_profiles.extensions["character.expressions"]`
 * (`avatar/registry.go`, `ProfileExtensionsKey`), and the only writer of
 * `extensions` today is the full character-profile UPDATE.
 *
 * The read path uses the profile (the authored document); the write path is
 * isolated in ONE function ({@link saveExpressionSet}). When the engine grows a
 * dedicated PUT, only that function changes. Reported as a deviation.
 */

import {
  AvatarClientError,
  createAvatarClient,
  isAvatarClientError,
  isWireRecord,
  mapImportResult,
  mapLibraryItem,
} from '@soulbitsai/avatar-profile-client';
import type {
  AppearanceCreateInput,
  AppearanceUpdateInput,
  AssetImportInput,
  AvatarAppearance as VendorAvatarAppearance,
  AvatarClient,
  AvatarClientErrorCode,
  AvatarLibraryItem as VendorAvatarLibraryItem,
  AvatarVariant,
  AvatarVisibility,
  DeleteResult,
  ExpressionSetDoc,
  HttpErrorCode,
  ImportResult,
  MultipartBody,
  MultipartFile,
  ResolvedManifest,
  Transport,
  TransportRequest,
  TransportResponse,
} from '@soulbitsai/avatar-profile-client';

import {
  createDataURL,
  uint8ArrayToBase64,
} from '../../database/base64';
import type { CharacterProfile } from '../../database/models';
import { onEngineConnectionChange } from '../engine/EngineService';
import {
  getCharacterProfile,
  updateCharacterProfile,
} from '../engine/repositories/characters';
import { getAvatarAssetConnection } from './avatarService';
import type { AvatarAssetConnection } from './avatarService';
import {
  AVATAR_BUNDLE_ERROR_MESSAGE_KEYS,
  AVATAR_BUNDLE_UNSUPPORTED_FORMAT_MESSAGE,
  AVATAR_NSFW_GATE_MISSING_MESSAGE,
  avatarBundleErrorKey,
} from '../../utils/avatarRejectCodes';
import {
  documentLookId,
  parseAppearanceDocument,
  type AppearanceDocument,
} from '@soulbitsai/avatar-stage';

export { AvatarClientError, isAvatarClientError };
export type {
  AppearanceCreateInput,
  AppearanceUpdateInput,
  AvatarClient,
  AvatarVariant,
  AvatarVisibility,
  DeleteResult,
  ExpressionSetDoc,
  ImportResult,
  ResolvedManifest,
};

/**
 * One library item, with the optional plain-text description added by engine
 * phase 8-6. The vendored shared client predates that column and drops it in
 * its mapper, so the app maps the library wire shapes itself (still through the
 * SAME loopback transport) and keeps `description` as `''` when absent.
 */
export interface AvatarLibraryItem extends VendorAvatarLibraryItem {
  /** Optional trimmed plain text, at most 500 runes; `''` means none. */
  description: string;
  /** Set row id when the item belongs to an avatar set (bundle format). */
  setRowId: string | null;
  /** The look id inside its set (`front`, `seated`, …); null for loose items. */
  lookId: string | null;
  /** What the item is for in its set: `look`, `body` or `garment`. */
  role: string | null;
}

/** The set metadata a bundle summary reports. */
export interface AvatarBundleSummarySet {
  id: string;
  name: string;
  author: string;
  licence: string;
}

/** One look the bundle summary reports. */
export interface AvatarBundleSummaryLook {
  id: string;
  role: string;
  name: string;
  variant: string;
}

/** One outfit summary row. */
export interface AvatarBundleSummaryOutfit {
  id: string;
  label: string;
  lookCount: number;
  stanceCount: number;
  nsfw: boolean;
  disabled: boolean;
}

/** `POST /api/avatar/library/inspect-bundle` — summary before install. */
export interface BundleInspectResult {
  set: AvatarBundleSummarySet;
  characterCard: boolean;
  looks: AvatarBundleSummaryLook[];
  outfits: AvatarBundleSummaryOutfit[];
  wornFirst: string | null;
  counts: {
    looks: number;
    outfits: number;
    nsfw: number;
    disabled: number;
  };
}

/** Set metadata on a `.sba` install result. */
export interface BundleInstallSet {
  rowId: string;
  id: string;
  author: string;
  name: string;
  licence: string;
  version: number;
}

/** The character card outcome of an install or update. */
export interface BundleInstallCard {
  status: 'imported' | 'reused' | 'changed' | 'none' | string;
  profileId: string | null;
}

/** One installed look row. */
export interface BundleInstallLook {
  id: string;
  role: string;
  libraryItemId: string;
  name: string;
  created: boolean;
}

/** One outfit row the install bound (or left unbound). */
export interface BundleInstallOutfit {
  id: string;
  rowId: string;
  label: string;
  appearanceId: string | null;
  nsfw: boolean;
  disabled: boolean;
  bound: boolean;
  worn: boolean;
}

/** Install counters (`POST /api/avatar/library/install-bundle`). */
export interface BundleInstallCounts {
  looks: number;
  outfits: number;
  assetsImported: number;
  assetsReused: number;
  nsfw: number;
  disabled: number;
}

/** `POST /api/avatar/library/install-bundle` — a set, its looks and outfits. */
export interface BundleInstallResult {
  alreadyInstalled: boolean;
  bundleSha256: string;
  set: BundleInstallSet;
  characterCard: BundleInstallCard;
  looks: BundleInstallLook[];
  outfits: BundleInstallOutfit[];
  counts: BundleInstallCounts;
  warnings: string[];
  code: string | null;
}

/** One installed avatar set row (`GET /api/avatar/sets`). */
export interface AvatarSet {
  id: string;
  setId: string;
  author: string;
  name: string;
  description: string;
  licence: string;
  provenanceJson: string;
  bundleSha256: string;
  version: number;
  profileId: string | null;
  cardProfilesJson: string;
  cardSha256: string;
  lastResultJson: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** One outfit row of a set (`GET /api/avatar/sets/:id`). */
export interface AvatarOutfit {
  id: string;
  setId: string;
  outfitId: string;
  label: string;
  visibility: string;
  form: 'r' | 's' | 'b' | string;
  lookItemId: string | null;
  state: string | null;
  stanceLooks: Record<string, string>;
  bodyItemId: string | null;
  garmentItemIds: string[];
  nsfw: boolean;
  disabled: boolean;
  wornFirst: boolean;
  gatingText: string;
  gatingJson: string;
  expressionKeys: string[] | null;
  stanceKeys: string[] | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** One set with its library looks and outfit rows. */
export interface AvatarSetDetail extends AvatarSet {
  looks: AvatarLibraryItem[];
  outfits: AvatarOutfit[];
}

/** One bound outfit of a `bind-set` answer. */
export interface BindSetOutfit {
  id: string;
  rowId: string;
  label: string;
  appearanceId: string;
  worn: boolean;
  created: boolean;
}

/** `POST /api/avatar/characters/:profileId/appearances/bind-set`. */
export interface BindSetResult {
  outfits: BindSetOutfit[];
}

/** One garment listed on an outfit's snapshot appearance (form B, outfit order). */
export interface AvatarAppearanceGarment {
  libraryItemId: string;
  name: string;
}

/** One appearance binding, including the outfit-row fields (bundle format). */
export interface AvatarAppearance extends VendorAvatarAppearance {
  outfitRowId: string | null;
  outfitId: string | null;
  setId: string | null;
  stanceLooks: Record<string, string>;
  nsfw: boolean;
  disabled: boolean;
  /** Garment library item ids switched off (`[]` = every garment on). */
  garmentsOff: string[];
  /**
   * The outfit's garments in snapshot order (present once merged with the
   * entity snapshot; list/update responses carry only the off ids).
   */
  garments?: AvatarAppearanceGarment[];
}

/** Appearance update input plus the phase 8-1 garment switch list. */
export type AvatarAppearanceUpdateInput = AppearanceUpdateInput & {
  /** Library item ids of the outfit's garments that should be off. */
  garmentsOff?: string[];
};

/** Create input: an outfit row (bundle format) or a loose library item. */
export type AvatarAppearanceCreateInput = Omit<
  AppearanceCreateInput,
  'libraryItemId'
> & {
  libraryItemId?: string;
  outfitRowId?: string;
};

/** Which card action `POST /api/avatar/sets/:id/card` runs. */
export type AvatarSetCardAction = 'overwrite' | 'copy';

/** Result of a card action (200 overwrite or 201 copy). */
export interface SetCardActionResult {
  action: AvatarSetCardAction;
  profiles: Array<{ profileId: string; backupId: string | null }>;
  profileId: string | null;
}

/** One card backup metadata row. */
export interface CharacterCardBackup {
  id: string;
  profileId: string;
  setRowId: string | null;
  mime: string;
  sha256: string;
  reason: string;
  createdAt: string;
}

/** Downloaded backup bytes as base64 (ready for RNFS). */
export interface CardBackupDownload {
  data: string;
  fileName: string;
  mime: string;
}

/** Result of restoring a card backup. */
export interface RestoreCardBackupResult {
  profileId: string;
  backupId: string;
  restoredBackupId: string;
}

export {
  AVATAR_BUNDLE_ERROR_MESSAGE_KEYS,
  AVATAR_BUNDLE_UNSUPPORTED_FORMAT_MESSAGE,
  AVATAR_NSFW_GATE_MISSING_MESSAGE,
  avatarBundleErrorKey,
};

const AVATAR_BUNDLE_ERROR_REASONS: Readonly<Record<string, string>> =
  Object.freeze({
    unsupported_format_version: AVATAR_BUNDLE_UNSUPPORTED_FORMAT_MESSAGE,
    nsfw_gate_missing: AVATAR_NSFW_GATE_MISSING_MESSAGE,
  });

/** Create input: the library row (description included on phase 8-6 engines). */
export interface AvatarLibraryItemCreateInput {
  name: string;
  description?: string;
  variant: AvatarVariant;
  manifest?: Record<string, unknown>;
  provenance?: Record<string, unknown>;
}

/** Update input: omitted fields stay untouched; `description: ''` clears it. */
export interface AvatarLibraryItemUpdateInput {
  name?: string;
  description?: string;
  variant?: AvatarVariant;
  manifest?: Record<string, unknown>;
  provenance?: Record<string, unknown>;
}

/** The profile-extensions namespace the engine reads (`avatar/registry.go`). */
export const AVATAR_PROFILE_EXTENSIONS_KEY = 'character.expressions';

/** Minimal fetch surface the transport needs (injectable for tests). */
export type AvatarFetch = (
  url: string,
  init?: RequestInit,
) => Promise<Response>;

/**
 * A local file chosen from the device (document picker) or a byte buffer.
 *
 * RN parts carry a URI that the platform streams; the vendored `MultipartFile`
 * type only knows `Blob | Uint8Array | ArrayBuffer`, so upload helpers hand
 * these through and {@link createAvatarTransport} recognizes the `{uri}` shape.
 * A caller without a URI (tests, generated bytes) passes the raw buffer.
 */
export interface AvatarUploadFile {
  /** `file://` / `content://` URI (RN streams this part from disk). */
  uri?: string;
  /** Display filename the engine attributes the result to. */
  name: string;
  /** Best-effort MIME type (`image/png`, `video/mp4`, `application/zip`, …). */
  type?: string;
  /** Engine asset kind (`still`/`clip`/`poster`/`thumb`/`model`/`rive`/`manifest`); `''` = infer. */
  kind?: string;
  /** Raw bytes alternative to `uri` (tests, bundle bytes). */
  data?: Uint8Array | ArrayBuffer;
}

const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

/** Client-side HTTP class for one response status (mirrors the shared client). */
export function httpCodeForStatus(status: number): HttpErrorCode {
  switch (status) {
    case 400:
      return 'bad_request';
    case 401:
      return 'unauthorized';
    case 403:
      return 'forbidden';
    case 404:
      return 'not_found';
    case 409:
      return 'conflict';
    case 422:
      return 'unprocessable';
    case 503:
      return 'unavailable';
    default:
      return status >= 500 ? 'server_error' : 'bad_request';
  }
}

/** Resolve the fetch implementation lazily (RN installs it at runtime). */
function resolveFetch(fetchImpl?: AvatarFetch): AvatarFetch {
  if (fetchImpl) return fetchImpl;
  if (typeof fetch === 'function') return fetch as unknown as AvatarFetch;
  throw new AvatarClientError({
    code: 'network_error',
    reason: 'no fetch implementation available',
  });
}

/** True when a multipart part carries an RN file descriptor instead of bytes. */
function asUploadFile(data: unknown): AvatarUploadFile | null {
  if (!data || typeof data !== 'object') return null;
  const candidate = data as Partial<AvatarUploadFile>;
  return typeof candidate.uri === 'string' && candidate.uri !== ''
    ? (candidate as AvatarUploadFile)
    : null;
}

/** Wrap raw bytes as a Blob part (non-RN runtimes, tests, bundle bytes). */
function toBlob(data: MultipartFile['data']): Blob {
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data;
  if (typeof Blob === 'undefined') return data as unknown as Blob;
  // RN's Blob types narrow the parts array to `string | Blob`; the platform
  // implementation accepts typed arrays and ArrayBuffers, which is what tests
  // (and any generated bytes) hand it.
  const parts = [data] as unknown as Blob[];
  return new Blob(parts);
}

/**
 * Append one file part, keeping the filename.
 *
 * React Native's `FormData.append` accepts a second `filename` argument at
 * runtime (the DOM spec does too) but its type declaration only lists two, so
 * the call goes through a narrow typed shim.
 */
function appendFile(
  form: FormData,
  field: string,
  value: Blob | string,
  filename: string,
): void {
  const append = form.append as unknown as (
    this: FormData,
    name: string,
    part: Blob | string,
    fileName?: string,
  ) => void;
  append.call(form, field, value, filename);
}

/**
 * Build the RN `FormData` for a multipart request.
 *
 * File parts with a URI are appended as `{uri, name, type}` so the platform
 * streams them from disk (an 8 MiB clip never becomes a JS string); byte parts
 * fall back to a Blob (tests, generated bytes).
 */
export function buildAvatarFormData(multipart: MultipartBody): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(multipart.fields ?? {})) {
    form.append(name, value);
  }
  for (const file of multipart.files) {
    const ref = asUploadFile(file.data);
    if (ref) {
      form.append(file.field, {
        uri: ref.uri,
        name: file.filename || ref.name,
        type: file.contentType ?? ref.type ?? DEFAULT_CONTENT_TYPE,
      } as unknown as Blob);
      continue;
    }
    appendFile(form, file.field, toBlob(file.data), file.filename);
  }
  return form;
}

/** Parse a non-binary response body (JSON when the engine says so). */
async function readResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return null;
  const contentType = response.headers?.get?.('content-type') ?? '';
  if (contentType.toLowerCase().includes('json')) {
    const text = await response.text();
    if (text.trim() === '') return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  const text = await response.text();
  return text === '' ? null : text;
}

/** Options for {@link createAvatarTransport}. */
export interface AvatarTransportOptions {
  /** Resolve the live loopback connection; defaults to the engine's. */
  getConnection?: () => AvatarAssetConnection;
  /** Fetch implementation (tests, shims). */
  fetchImpl?: AvatarFetch;
}

/**
 * The app's loopback transport for the shared avatar client.
 *
 * Resolves the origin + `X-Loopback-Token` per request so an engine restart is
 * picked up without rebuilding the client. Multipart bodies go through
 * {@link buildAvatarFormData}; `binary: true` requests answer an `ArrayBuffer`.
 */
export function createAvatarTransport(
  options: AvatarTransportOptions = {},
): Transport {
  const getConnection = options.getConnection ?? getAvatarAssetConnection;
  return async (request: TransportRequest): Promise<TransportResponse> => {
    const connection = getConnection();
    if (!connection.baseUrl) {
      // The client maps a transport rejection to `network_error`.
      throw new AvatarClientError({
        code: 'network_error',
        reason: 'the avatar service needs a connected engine',
      });
    }
    const fetchImpl = resolveFetch(options.fetchImpl);
    const path = request.path.startsWith('/')
      ? request.path
      : `/${request.path}`;
    const headers: Record<string, string> = {
      Accept: 'application/json, */*',
      ...(connection.token ? { 'X-Loopback-Token': connection.token } : {}),
      ...(request.headers ?? {}),
    };
    let body: FormData | string | undefined;
    if (request.multipart !== undefined) {
      body = buildAvatarFormData(request.multipart);
    } else if (request.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(request.body);
    }
    const response = await fetchImpl(`${connection.baseUrl}${path}`, {
      method: request.method,
      headers,
      ...(body === undefined ? {} : { body }),
    });
    if (request.binary === true && response.ok) {
      return { status: response.status, body: await response.arrayBuffer() };
    }
    return { status: response.status, body: await readResponseBody(response) };
  };
}

// ── Client singleton ───────────────────────────────────────────────────────

let client: AvatarClient | null = null;
let avatarFetchImpl: AvatarFetch | null = null;

/** The shared client for this session (lazily created). */
export function getAvatarClient(): AvatarClient {
  if (client === null) {
    client = createAvatarClient({ transport: createAvatarTransport() });
  }
  return client;
}

/** Test seam: drop the singleton (also after an auth/config change). */
export function resetAvatarClient(): void {
  client = null;
}

/** Test seam: install an explicit client (a recording/fake transport). */
export function setAvatarClientForTests(next: AvatarClient | null): void {
  client = next;
}

/** Test seam: replace the fetch used for asset bytes. */
export function setAvatarFetchForTests(next: AvatarFetch | null): void {
  avatarFetchImpl = next;
}

/** Build a client against an explicit transport (tests, diagnostics). */
export function createAvatarProfileClient(transport: Transport): AvatarClient {
  return createAvatarClient({ transport });
}

// ── Library ────────────────────────────────────────────────────────────────

const LIBRARY_PATH = '/api/avatar/library';

function libraryItemPath(itemId: string): string {
  return `${LIBRARY_PATH}/${encodeURIComponent(itemId)}`;
}

function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function boolValue(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function numberValue(value: unknown, fallback = 0): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function parseJsonValue(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw ?? null;
  const text = raw.trim();
  if (text === '') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseKeyList(raw: unknown): string[] | null {
  const parsed = parseJsonValue(raw);
  if (!Array.isArray(parsed)) return null;
  return parsed.filter((entry): entry is string => typeof entry === 'string');
}

function parseStringArray(raw: unknown): string[] {
  return parseKeyList(raw) ?? [];
}

function parseStringRecord(raw: unknown): Record<string, string> {
  const parsed = parseJsonValue(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    if (typeof value === 'string' && value.trim() !== '') {
      out[key] = value.trim();
    }
  }
  return out;
}

function mapLibraryItemWithDescription(
  wire: Record<string, unknown>,
): AvatarLibraryItem {
  const mapped = mapLibraryItem(wire);
  const description =
    typeof wire.description === 'string' ? wire.description : '';
  return {
    ...mapped,
    description,
    setRowId: nullableString(wire.set_row_id),
    lookId: nullableString(wire.look_id),
    role: nullableString(wire.role),
  };
}

function parseAppearanceGarments(
  raw: unknown,
): AvatarAppearanceGarment[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: AvatarAppearanceGarment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const id =
      typeof record.library_item_id === 'string'
        ? record.library_item_id.trim()
        : '';
    if (id === '') continue;
    out.push({
      libraryItemId: id,
      name: typeof record.name === 'string' ? record.name : '',
    });
  }
  return out;
}

function mapAppearance(wire: Record<string, unknown>): AvatarAppearance {
  const rawVisibility = wire.visibility;
  const visibility: AvatarVisibility =
    rawVisibility === 'hidden' ||
    rawVisibility === 'private' ||
    rawVisibility === 'public'
      ? rawVisibility
      : '';
  const garments = parseAppearanceGarments(wire.garments);
  return {
    id: stringValue(wire.id),
    characterProfileId: stringValue(wire.character_profile_id),
    libraryItemId: stringValue(wire.library_item_id),
    outfitRowId: nullableString(wire.outfit_row_id),
    outfitId: nullableString(wire.outfit_id),
    setId: nullableString(wire.set_id),
    stanceLooks: parseStringRecord(wire.stance_looks),
    nsfw: boolValue(wire.nsfw),
    disabled: boolValue(wire.disabled),
    garmentsOff: parseStringArray(wire.garments_off_json),
    ...(garments !== undefined ? { garments } : {}),
    label: stringValue(wire.label),
    gatingText: stringValue(wire.gating_text),
    visibility,
    expressionKeys: parseKeyList(wire.expression_keys_json),
    stanceKeys: parseKeyList(wire.stance_keys_json),
    isActive: boolValue(wire.is_active),
    sortOrder: numberValue(wire.sort_order),
    createdAt: stringValue(wire.created_at),
    updatedAt: stringValue(wire.updated_at),
    deletedAt: nullableString(wire.deleted_at),
  };
}

function mapSet(wire: Record<string, unknown>): AvatarSet {
  return {
    id: stringValue(wire.id),
    setId: stringValue(wire.set_id),
    author: stringValue(wire.author),
    name: stringValue(wire.name),
    description: stringValue(wire.description),
    licence: stringValue(wire.licence),
    provenanceJson: stringValue(wire.provenance_json, '{}'),
    bundleSha256: stringValue(wire.bundle_sha256),
    version: numberValue(wire.version, 1),
    profileId: nullableString(wire.profile_id),
    cardProfilesJson: stringValue(wire.card_profiles_json, '[]'),
    cardSha256: stringValue(wire.card_sha256),
    lastResultJson: stringValue(wire.last_result_json, '{}'),
    createdAt: stringValue(wire.created_at),
    updatedAt: stringValue(wire.updated_at),
    deletedAt: nullableString(wire.deleted_at),
  };
}

function mapOutfit(wire: Record<string, unknown>): AvatarOutfit {
  return {
    id: stringValue(wire.id),
    setId: stringValue(wire.set_row_id),
    outfitId: stringValue(wire.outfit_id),
    label: stringValue(wire.label),
    visibility: stringValue(wire.visibility),
    form: stringValue(wire.form, 'r'),
    lookItemId: nullableString(wire.look_item_id),
    state: nullableString(wire.state),
    stanceLooks: parseStringRecord(wire.stance_looks_json),
    bodyItemId: nullableString(wire.body_item_id),
    garmentItemIds: parseStringArray(wire.garment_item_ids_json),
    nsfw: boolValue(wire.nsfw),
    disabled: boolValue(wire.disabled),
    wornFirst: boolValue(wire.worn_first),
    gatingText: stringValue(wire.gating_text),
    gatingJson: stringValue(wire.gating_json, '{}'),
    expressionKeys: parseKeyList(wire.expression_keys_json),
    stanceKeys: parseKeyList(wire.stance_keys_json),
    sortOrder: numberValue(wire.sort_order),
    createdAt: stringValue(wire.created_at),
    updatedAt: stringValue(wire.updated_at),
    deletedAt: nullableString(wire.deleted_at),
  };
}

function mapSetDetail(wire: Record<string, unknown>): AvatarSetDetail {
  const looks = Array.isArray(wire.looks) ? wire.looks : [];
  const outfits = Array.isArray(wire.outfits) ? wire.outfits : [];
  return {
    ...mapSet(wire),
    looks: looks
      .filter(isWireRecord)
      .map(row => mapLibraryItemWithDescription(row)),
    outfits: outfits.filter(isWireRecord).map(mapOutfit),
  };
}

function mapInspectResult(wire: Record<string, unknown>): BundleInspectResult {
  const set = isWireRecord(wire.set) ? wire.set : {};
  const counts = isWireRecord(wire.counts) ? wire.counts : {};
  const looks = Array.isArray(wire.looks) ? wire.looks : [];
  const outfits = Array.isArray(wire.outfits) ? wire.outfits : [];
  return {
    set: {
      id: stringValue(set.id),
      name: stringValue(set.name),
      author: stringValue(set.author),
      licence: stringValue(set.licence),
    },
    characterCard: boolValue(wire.character_card),
    looks: looks.filter(isWireRecord).map(look => ({
      id: stringValue(look.id),
      role: stringValue(look.role, 'look'),
      name: stringValue(look.name),
      variant: stringValue(look.variant),
    })),
    outfits: outfits.filter(isWireRecord).map(outfit => ({
      id: stringValue(outfit.id),
      label: stringValue(outfit.label),
      lookCount: numberValue(outfit.look_count),
      stanceCount: numberValue(outfit.stance_count),
      nsfw: boolValue(outfit.nsfw),
      disabled: boolValue(outfit.disabled),
    })),
    wornFirst: nullableString(wire.worn_first),
    counts: {
      looks: numberValue(counts.looks),
      outfits: numberValue(counts.outfits),
      nsfw: numberValue(counts.nsfw),
      disabled: numberValue(counts.disabled),
    },
  };
}

function mapInstallResult(wire: Record<string, unknown>): BundleInstallResult {
  const set = isWireRecord(wire.set) ? wire.set : {};
  const card = isWireRecord(wire.character_card) ? wire.character_card : {};
  const counts = isWireRecord(wire.counts) ? wire.counts : {};
  const looks = Array.isArray(wire.looks) ? wire.looks : [];
  const outfits = Array.isArray(wire.outfits) ? wire.outfits : [];
  return {
    alreadyInstalled: boolValue(wire.already_installed),
    bundleSha256: stringValue(wire.bundle_sha256),
    set: {
      rowId: stringValue(set.row_id),
      id: stringValue(set.id),
      author: stringValue(set.author),
      name: stringValue(set.name),
      licence: stringValue(set.licence),
      version: numberValue(set.version, 1),
    },
    characterCard: {
      status: stringValue(card.status, 'none'),
      profileId: nullableString(card.profile_id),
    },
    looks: looks.filter(isWireRecord).map(look => ({
      id: stringValue(look.id),
      role: stringValue(look.role, 'look'),
      libraryItemId: stringValue(look.library_item_id),
      name: stringValue(look.name),
      created: boolValue(look.created),
    })),
    outfits: outfits.filter(isWireRecord).map(outfit => ({
      id: stringValue(outfit.id),
      rowId: stringValue(outfit.row_id),
      label: stringValue(outfit.label),
      appearanceId: nullableString(outfit.appearance_id),
      nsfw: boolValue(outfit.nsfw),
      disabled: boolValue(outfit.disabled),
      bound: boolValue(outfit.bound),
      worn: boolValue(outfit.worn),
    })),
    counts: {
      looks: numberValue(counts.looks),
      outfits: numberValue(counts.outfits),
      assetsImported: numberValue(counts.assets_imported),
      assetsReused: numberValue(counts.assets_reused),
      nsfw: numberValue(counts.nsfw),
      disabled: numberValue(counts.disabled),
    },
    warnings: Array.isArray(wire.warnings)
      ? wire.warnings.filter(
          (warning): warning is string => typeof warning === 'string',
        )
      : [],
    code: nullableString(wire.code),
  };
}

function mapBindSetResult(wire: Record<string, unknown>): BindSetResult {
  const outfits = Array.isArray(wire.outfits) ? wire.outfits : [];
  return {
    outfits: outfits.filter(isWireRecord).map(outfit => ({
      id: stringValue(outfit.id),
      rowId: stringValue(outfit.row_id),
      label: stringValue(outfit.label),
      appearanceId: stringValue(outfit.appearance_id),
      worn: boolValue(outfit.worn),
      created: boolValue(outfit.created),
    })),
  };
}

function avatarErrorFromResponse(
  response: TransportResponse,
): AvatarClientError {
  const body = response.body;
  const record = isWireRecord(body) ? body : {};
  const rawReason = typeof record.error === 'string' ? record.error : undefined;
  const engineCode =
    typeof record.code === 'string' ? record.code.trim() : '';
  // Two bundle rejections have fixed user-facing wording (§11); keep the raw
  // engine body in `body` but expose the spec's message as `reason`.
  const reason = AVATAR_BUNDLE_ERROR_REASONS[engineCode] ?? rawReason;
  let fields: Record<string, unknown> | undefined;
  if (Array.isArray(record.results)) {
    const mapped = mapImportResult(record);
    fields = {
      results: mapped.results,
      posterAssetId: mapped.posterAssetId,
      thumbAssetId: mapped.thumbAssetId,
      warnings: mapped.warnings,
    };
  }
  const code = (
    engineCode !== '' ? engineCode : httpCodeForStatus(response.status)
  ) as AvatarClientErrorCode;
  return new AvatarClientError({
    code,
    ...(reason === undefined ? {} : { reason }),
    ...(fields === undefined ? {} : { fields }),
    status: response.status,
    body,
  });
}

async function dispatchAvatarRequest(
  request: TransportRequest,
): Promise<TransportResponse> {
  let response: TransportResponse;
  try {
    response = await getAvatarClient().transport(request);
  } catch (error) {
    throw new AvatarClientError({
      code: 'network_error',
      reason: error instanceof Error ? error.message : String(error),
      cause: error,
    });
  }
  if (response.status < 200 || response.status >= 300) {
    throw avatarErrorFromResponse(response);
  }
  return response;
}

function expectRecordBody(
  response: TransportResponse,
  request: TransportRequest,
): Record<string, unknown> {
  if (!isWireRecord(response.body)) {
    throw new AvatarClientError({
      code: 'invalid_response',
      reason: `${request.method} ${request.path} answered ${typeof response.body} instead of a JSON object`,
      body: response.body,
    });
  }
  return response.body;
}

/** Every live library item (soft-deleted rows are excluded engine-side). */
export async function listLibrary(): Promise<AvatarLibraryItem[]> {
  const request: TransportRequest = { method: 'GET', path: LIBRARY_PATH };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  const items = Array.isArray(body.items) ? body.items : [];
  return items.filter(isWireRecord).map(mapLibraryItemWithDescription);
}

/** One library item, including its asset rows. */
export async function getLibraryItem(
  itemId: string,
): Promise<AvatarLibraryItem> {
  const request: TransportRequest = {
    method: 'GET',
    path: libraryItemPath(itemId),
  };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  return mapLibraryItemWithDescription(body);
}

/** Create a library item (the import flow creates the row BEFORE uploading). */
export async function createLibraryItem(
  input: AvatarLibraryItemCreateInput,
): Promise<AvatarLibraryItem> {
  const body: Record<string, unknown> = {
    name: input.name,
    variant: input.variant,
  };
  if (input.description !== undefined) body.description = input.description;
  if (input.manifest !== undefined) body.manifest_json = input.manifest;
  if (input.provenance !== undefined) body.provenance_json = input.provenance;
  const request: TransportRequest = {
    method: 'POST',
    path: LIBRARY_PATH,
    body,
  };
  const response = await dispatchAvatarRequest(request);
  return mapLibraryItemWithDescription(expectRecordBody(response, request));
}

/** Update a library item's name/description/variant/manifest/provenance. */
export async function updateLibraryItem(
  itemId: string,
  input: AvatarLibraryItemUpdateInput,
): Promise<AvatarLibraryItem> {
  const body: Record<string, unknown> = {};
  if (input.name !== undefined) body.name = input.name;
  if (input.description !== undefined) body.description = input.description;
  if (input.variant !== undefined) body.variant = input.variant;
  if (input.manifest !== undefined) body.manifest_json = input.manifest;
  if (input.provenance !== undefined) body.provenance_json = input.provenance;
  const request: TransportRequest = {
    method: 'PUT',
    path: libraryItemPath(itemId),
    body,
  };
  const response = await dispatchAvatarRequest(request);
  return mapLibraryItemWithDescription(expectRecordBody(response, request));
}

/** Soft-delete one item (the engine keeps a tombstone). */
export function deleteLibraryItem(itemId: string): Promise<DeleteResult> {
  return getAvatarClient().deleteLibraryItem(itemId);
}

/** The resolved variant manifest (authored JSON + id-addressed asset rows). */
export function getLibraryManifest(itemId: string): Promise<ResolvedManifest> {
  return getAvatarClient().getLibraryManifest(itemId);
}

/** Thumb path for an asset row id (`null` when there is nothing to preview). */
export function avatarThumbPath(
  assetId: string | null | undefined,
): string | null {
  if (!assetId) return null;
  return getAvatarClient().assetThumbPath(assetId);
}

/** Poster path twin of {@link avatarThumbPath}. */
export function avatarPosterPath(
  assetId: string | null | undefined,
): string | null {
  if (!assetId) return null;
  return getAvatarClient().assetPosterPath(assetId);
}

/**
 * Upload asset files to one library item.
 *
 * The engine reads `kind_<field>` beside each part (or a shared `kind`) and
 * infers from the filename when neither is present. Each part gets its own field
 * name so the phone UI can set a per-file kind, exactly like the desktop.
 */
export function importLibraryAssets(
  itemId: string,
  files: AvatarUploadFile[],
): Promise<ImportResult> {
  const list = Array.isArray(files) ? files : [];
  const parts = list.map((file, index) => {
    const field = `file${index + 1}`;
    return {
      field,
      filename: file.name || `upload-${index + 1}`,
      data: file as unknown as Blob,
      kind: file.kind ?? '',
    };
  });
  const fields: Record<string, string> = {};
  for (const part of parts) {
    if (part.kind) fields[`kind_${part.field}`] = part.kind;
  }
  const input: AssetImportInput = {
    files: parts.map(part => ({
      field: part.field,
      filename: part.filename,
      data: part.data,
    })),
    fields,
  };
  return getAvatarClient().importLibraryAssets(itemId, input);
}

/** Install a `.sba` bundle (never auto-binds it to a character). */
export async function installLibraryBundle(
  file: AvatarUploadFile,
  { source = 'import' }: { source?: 'import' | 'marketplace' } = {},
): Promise<BundleInstallResult> {
  const contentType = file.type ?? DEFAULT_CONTENT_TYPE;
  const data = file.uri
    ? (file as unknown as Blob)
    : toBlob(file.data ?? new Uint8Array());
  const request: TransportRequest = {
    method: 'POST',
    path: `${LIBRARY_PATH}/install-bundle`,
    multipart: {
      fields: { source },
      files: [
        {
          field: 'bundle',
          filename: file.name || 'avatar.sba',
          data,
          contentType,
        },
      ],
    },
  };
  const response = await dispatchAvatarRequest(request);
  const body = expectRecordBody(response, request);
  return mapInstallResult(body);
}

/**
 * Inspect a `.sba` bundle without installing it: the §11 summary (set name,
 * author, licence, card presence, outfits with look counts, counts, worn first).
 * Same multipart transport and typed rejections as {@link installLibraryBundle}.
 */
export async function inspectBundle(
  file: AvatarUploadFile,
): Promise<BundleInspectResult> {
  const contentType = file.type ?? DEFAULT_CONTENT_TYPE;
  const data = file.uri
    ? (file as unknown as Blob)
    : toBlob(file.data ?? new Uint8Array());
  const request: TransportRequest = {
    method: 'POST',
    path: `${LIBRARY_PATH}/inspect-bundle`,
    multipart: {
      fields: { source: 'import' },
      files: [
        {
          field: 'bundle',
          filename: file.name || 'avatar.sba',
          data,
          contentType,
        },
      ],
    },
  };
  const response = await dispatchAvatarRequest(request);
  return mapInspectResult(expectRecordBody(response, request));
}

/** Export one library item as a `.sba` archive (409 `not_a_design` for non-designs). */
export async function exportLibraryBundle(itemId: string): Promise<Uint8Array> {
  const request: TransportRequest = {
    method: 'GET',
    path: `${libraryItemPath(itemId)}/export`,
    binary: true,
  };
  const response = await dispatchAvatarRequest(request);
  if (response.body instanceof ArrayBuffer) {
    return new Uint8Array(response.body);
  }
  if (response.body instanceof Uint8Array) return response.body;
  return new Uint8Array();
}

// ── Avatar sets ───────────────────────────────────────────────────────────

const SETS_PATH = '/api/avatar/sets';

function setPath(setRowId: string): string {
  return `${SETS_PATH}/${encodeURIComponent(setRowId)}`;
}

/** The installed avatar sets (`GET /api/avatar/sets`). */
export async function listSets(): Promise<AvatarSet[]> {
  const request: TransportRequest = { method: 'GET', path: SETS_PATH };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  const items = Array.isArray(body.items) ? body.items : [];
  return items.filter(isWireRecord).map(mapSet);
}

/** One installed set with its looks and outfit rows (`GET /api/avatar/sets/:id`). */
export async function getSet(setRowId: string): Promise<AvatarSetDetail> {
  const request: TransportRequest = { method: 'GET', path: setPath(setRowId) };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  return mapSetDetail(body);
}

/** Export a whole set as a deterministic `.sba` archive. */
export async function exportSet(setRowId: string): Promise<Uint8Array> {
  const request: TransportRequest = {
    method: 'GET',
    path: `${setPath(setRowId)}/export`,
    binary: true,
  };
  const response = await dispatchAvatarRequest(request);
  if (response.body instanceof ArrayBuffer) {
    return new Uint8Array(response.body);
  }
  if (response.body instanceof Uint8Array) return response.body;
  return new Uint8Array();
}

/** Remove a set (and its appearances/library items engine-side). */
export async function deleteSet(setRowId: string): Promise<DeleteResult> {
  const request: TransportRequest = {
    method: 'DELETE',
    path: setPath(setRowId),
  };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  return {
    status: stringValue(body.status, 'deleted'),
    id: stringValue(body.id, setRowId),
  };
}

/**
 * Run the changed-card action on a set (§6.1): `overwrite` replaces the card of
 * the profiles wearing the set (200 `profiles[]` with backup ids); `copy`
 * imports the card as a new profile (201 `profile_id`).
 */
export async function applySetCardAction(
  setRowId: string,
  action: AvatarSetCardAction,
): Promise<SetCardActionResult> {
  const request: TransportRequest = {
    method: 'POST',
    path: `${setPath(setRowId)}/card`,
    body: { action },
  };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  const profiles = Array.isArray(body.profiles) ? body.profiles : [];
  return {
    action,
    profiles: profiles.filter(isWireRecord).map(entry => ({
      profileId: stringValue(entry.profile_id),
      backupId: nullableString(entry.backup_id),
    })),
    profileId: nullableString(body.profile_id),
  };
}

// ── Character card backups ────────────────────────────────────────────────

function cardBackupsPath(profileId: string): string {
  return `/api/character-profiles/${encodeURIComponent(profileId)}/card-backups`;
}

/** A profile's live card backups, newest first. */
export async function listCardBackups(
  profileId: string,
): Promise<CharacterCardBackup[]> {
  const request: TransportRequest = {
    method: 'GET',
    path: cardBackupsPath(profileId),
  };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  const items = Array.isArray(body.items) ? body.items : [];
  return items.filter(isWireRecord).map(item => ({
    id: stringValue(item.id),
    profileId: stringValue(item.profile_id),
    setRowId: nullableString(item.set_row_id),
    mime: stringValue(item.mime),
    sha256: stringValue(item.sha256),
    reason: stringValue(item.reason),
    createdAt: stringValue(item.created_at),
  }));
}

/** Download one backup's stored card bytes (base64-ready for RNFS). */
export async function downloadCardBackup(
  profileId: string,
  backupId: string,
  mime = 'image/png',
): Promise<CardBackupDownload> {
  const request: TransportRequest = {
    method: 'GET',
    path: `${cardBackupsPath(profileId)}/${encodeURIComponent(backupId)}`,
    binary: true,
  };
  const response = await dispatchAvatarRequest(request);
  const bytes =
    response.body instanceof ArrayBuffer
      ? new Uint8Array(response.body)
      : response.body instanceof Uint8Array
        ? response.body
        : new Uint8Array();
  const ext = mime.toLowerCase().includes('json') ? 'json' : 'png';
  return {
    data: uint8ArrayToBase64(bytes),
    fileName: `character-card-backup-${backupId}.${ext}`,
    mime,
  };
}

/** Restore a card backup (an automatic restore point is kept engine-side). */
export async function restoreCardBackup(
  profileId: string,
  backupId: string,
): Promise<RestoreCardBackupResult> {
  const request: TransportRequest = {
    method: 'POST',
    path: `${cardBackupsPath(profileId)}/${encodeURIComponent(backupId)}/restore`,
  };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  return {
    profileId: stringValue(body.profile_id, profileId),
    backupId: nullableString(body.backup_id) ?? '',
    restoredBackupId: nullableString(body.restored_backup_id) ?? backupId,
  };
}

// ── Appearance bindings ────────────────────────────────────────────────────

function appearancesPath(profileId: string): string {
  return `/api/avatar/characters/${encodeURIComponent(profileId)}/appearances`;
}

/** Every binding of one character profile. */
export async function listAppearances(
  profileId: string,
): Promise<AvatarAppearance[]> {
  const request: TransportRequest = {
    method: 'GET',
    path: appearancesPath(profileId),
  };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  const items = Array.isArray(body.items) ? body.items : [];
  return items.filter(isWireRecord).map(mapAppearance);
}

/**
 * Create one binding (the engine deactivates the others when active).
 *
 * A set-backed outfit is passed as its outfit row id (string) or
 * `{outfitRowId}`; a loose library item as `{libraryItemId}` (legacy form).
 */
export async function createAppearance(
  profileId: string,
  input: AvatarAppearanceCreateInput | string,
): Promise<AvatarAppearance> {
  const normalized: AvatarAppearanceCreateInput =
    typeof input === 'string' ? { outfitRowId: input } : input;
  const body: Record<string, unknown> = {};
  if (normalized.outfitRowId !== undefined) {
    body.outfit_row_id = normalized.outfitRowId;
  }
  if (normalized.libraryItemId !== undefined) {
    body.library_item_id = normalized.libraryItemId;
  }
  if (normalized.label !== undefined) body.label = normalized.label;
  if (normalized.gatingText !== undefined) body.gating_text = normalized.gatingText;
  if (normalized.visibility !== undefined) body.visibility = normalized.visibility;
  if (normalized.expressionKeys !== undefined) {
    body.expression_keys_json = normalized.expressionKeys;
  }
  if (normalized.stanceKeys !== undefined) {
    body.stance_keys_json = normalized.stanceKeys;
  }
  if (normalized.isActive !== undefined) body.is_active = normalized.isActive;
  if (normalized.sortOrder !== undefined) body.sort_order = normalized.sortOrder;
  const request: TransportRequest = {
    method: 'POST',
    path: appearancesPath(profileId),
    body,
  };
  const response = await dispatchAvatarRequest(request);
  return mapAppearance(expectRecordBody(response, request));
}

/** Update one binding (label/gating/visibility/keys/active/sort order/garments). */
export async function updateAppearance(
  profileId: string,
  appearanceId: string,
  input: AvatarAppearanceUpdateInput,
): Promise<AvatarAppearance> {
  const body: Record<string, unknown> = {};
  if (input.label !== undefined) body.label = input.label;
  if (input.gatingText !== undefined) body.gating_text = input.gatingText;
  if (input.visibility !== undefined) body.visibility = input.visibility;
  if (input.expressionKeys !== undefined) {
    body.expression_keys_json = input.expressionKeys;
  }
  if (input.stanceKeys !== undefined) {
    body.stance_keys_json = input.stanceKeys;
  }
  if (input.garmentsOff !== undefined) body.garments_off = input.garmentsOff;
  if (input.isActive !== undefined) body.is_active = input.isActive;
  if (input.sortOrder !== undefined) body.sort_order = input.sortOrder;
  const request: TransportRequest = {
    method: 'PUT',
    path: `${appearancesPath(profileId)}/${encodeURIComponent(appearanceId)}`,
    body,
  };
  const response = await dispatchAvatarRequest(request);
  return mapAppearance(expectRecordBody(response, request));
}

/** Soft-delete one binding (the library item is untouched). */
export async function deleteAppearance(
  profileId: string,
  appearanceId: string,
): Promise<DeleteResult> {
  const request: TransportRequest = {
    method: 'DELETE',
    path: `${appearancesPath(profileId)}/${encodeURIComponent(appearanceId)}`,
  };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  return {
    status: stringValue(body.status, 'deleted'),
    id: stringValue(body.id, appearanceId),
  };
}

/**
 * The appearance-level document for one appearance at one stance (§10).
 * An empty or absent stance resolves to the outfit's default look.
 */
export async function fetchAppearanceDocument(
  profileId: string,
  appearanceId: string,
  stance = '',
): Promise<AppearanceDocument> {
  const trimmed = typeof stance === 'string' ? stance.trim() : '';
  const path =
    `${appearancesPath(profileId)}/${encodeURIComponent(appearanceId)}/manifest` +
    (trimmed === '' ? '' : `?stance=${encodeURIComponent(trimmed)}`);
  const request: TransportRequest = { method: 'GET', path };
  const body = expectRecordBody(await dispatchAvatarRequest(request), request);
  const document = parseAppearanceDocument(body);
  if (!document) {
    throw new AvatarClientError({
      code: 'invalid_response',
      reason: 'GET appearance manifest answered an invalid appearance document',
      body,
    });
  }
  return document;
}

/** Bind every outfit of a set to a profile (`bind-set`); 409 `nsfw_gate_missing`. */
export async function bindSet(
  profileId: string,
  setRowId: string,
): Promise<BindSetResult> {
  const request: TransportRequest = {
    method: 'POST',
    path: `${appearancesPath(profileId)}/bind-set`,
    body: { set_row_id: setRowId },
  };
  const response = await dispatchAvatarRequest(request);
  return mapBindSetResult(expectRecordBody(response, request));
}

/** The mounted look id of an appearance document, or `null`. */
export function appearanceDocumentLookId(
  document: AppearanceDocument | null | undefined,
): string | null {
  return document ? documentLookId(document) : null;
}

// ── Authenticated asset bytes (RN Image needs a data: URL) ─────────────────

/** Decoded bytes plus the response mime (a GIF thumb answers JPEG/PNG). */
export interface AvatarAssetBytes {
  data: string;
  contentType: string;
}

const ASSET_CACHE_MAX_ENTRIES = 64;
const ASSET_NEGATIVE_TTL_MS = 30_000;

const assetDataUrlCache = new Map<string, string>();
const assetInFlight = new Map<string, Promise<string | null>>();
const assetNegativeCache = new Map<string, number>();

/** Clear every cached asset preview + negative entry (tests, engine restart). */
export function clearAvatarAssetCache(): void {
  assetDataUrlCache.clear();
  assetInFlight.clear();
  assetNegativeCache.clear();
}

// The engine restarted/stopped → its bytes (and any remembered "no thumb") no
// longer apply. Registered lazily so importing this module stays free of side
// effects for partial EngineService test mocks.
let cacheLifecycleRegistered = false;
function ensureAssetCacheLifecycle(): void {
  if (cacheLifecycleRegistered) return;
  cacheLifecycleRegistered = true;
  onEngineConnectionChange(() => {
    clearAvatarAssetCache();
  });
}

/** Test seam: forget that the connection listener was registered. */
export function resetAvatarAssetCacheLifecycleForTests(): void {
  cacheLifecycleRegistered = false;
}

/**
 * Fetch an asset's bytes through the loopback transport.
 *
 * Throws `AvatarClientError` (HTTP class code) on a non-2xx response so callers
 * can distinguish "no preview yet" (404) from a real failure.
 */
export async function fetchAvatarAssetBytes(
  path: string,
  fetchImpl?: AvatarFetch,
): Promise<AvatarAssetBytes> {
  const connection = getAvatarAssetConnection();
  if (!connection.baseUrl) {
    throw new AvatarClientError({
      code: 'network_error',
      reason: 'the avatar assets need a connected engine',
    });
  }
  if (typeof path !== 'string' || path === '') {
    throw new AvatarClientError({
      code: 'bad_request',
      reason: 'an asset path is required',
    });
  }
  const response = await resolveFetch(
    fetchImpl ?? avatarFetchImpl ?? undefined,
  )(`${connection.baseUrl}${path}`, {
    headers: {
      Accept: 'image/*',
      ...(connection.token ? { 'X-Loopback-Token': connection.token } : {}),
    },
  });
  const contentType =
    (response.headers?.get?.('content-type') ?? '').split(';')[0].trim() ?? '';
  if (!response.ok) {
    throw new AvatarClientError({
      code: httpCodeForStatus(response.status),
      status: response.status,
    });
  }
  const buffer = await response.arrayBuffer();
  return {
    data: uint8ArrayToBase64(new Uint8Array(buffer)),
    contentType,
  };
}

/**
 * An asset preview as a `data:` URL, or `null` when the engine has none.
 *
 * This is the ONE byte path every avatar surface uses, turned into a data URL by
 * {@link createDataURL}: a URL + `source.headers` Image source is not an option
 * — the Fabric image loader drops the headers, so the engine's token check 401s
 * the GET and the tile stays blank with no JS error.
 *
 * In-flight requests for one path are deduped, a 404 is remembered briefly
 * (negative cache) and the data URLs sit in a bounded map.
 */
export async function loadAvatarAssetDataUrl(
  path: string | null | undefined,
): Promise<string | null> {
  if (!path) return null;
  ensureAssetCacheLifecycle();

  const cached = assetDataUrlCache.get(path);
  if (cached) return cached;

  const negativeUntil = assetNegativeCache.get(path);
  if (negativeUntil !== undefined) {
    if (negativeUntil > Date.now()) return null;
    assetNegativeCache.delete(path);
  }

  const inFlight = assetInFlight.get(path);
  if (inFlight) return inFlight;

  const pending = (async (): Promise<string | null> => {
    try {
      const bytes = await fetchAvatarAssetBytes(path);
      const url = createDataURL(bytes.data, bytes.contentType || 'image/png');
      if (assetDataUrlCache.size >= ASSET_CACHE_MAX_ENTRIES) {
        const oldest = assetDataUrlCache.keys().next().value;
        if (typeof oldest === 'string') assetDataUrlCache.delete(oldest);
      }
      assetDataUrlCache.set(path, url);
      return url;
    } catch (error) {
      if (isAvatarClientError(error) && error.status === 404) {
        assetNegativeCache.set(path, Date.now() + ASSET_NEGATIVE_TTL_MS);
        return null;
      }
      throw error;
    } finally {
      assetInFlight.delete(path);
    }
  })();
  assetInFlight.set(path, pending);
  return pending;
}

// ── Authored expression set (profile extensions) ───────────────────────────

/**
 * Read the raw `character.expressions` value out of a profile's extensions.
 *
 * @param extensions the stored JSON string or an already-parsed object
 * @returns the namespace value (object/string) or `null`
 */
export function expressionNamespaceOf(extensions: unknown): unknown {
  if (extensions === null || extensions === undefined) return null;
  let parsed: unknown = extensions;
  if (typeof extensions === 'string') {
    if (extensions.trim() === '') return null;
    try {
      parsed = JSON.parse(extensions);
    } catch {
      return null;
    }
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  return (
    (parsed as Record<string, unknown>)[AVATAR_PROFILE_EXTENSIONS_KEY] ?? null
  );
}

/** A profile plus the raw authored expression document it carries. */
export interface ExpressionSetSource {
  profile: CharacterProfile;
  raw: unknown;
}

/**
 * Load a profile and its authored expression document.
 *
 * The document is the stored `character.expressions` value (string, object or
 * `null`) — the editor model parses it.
 */
export async function loadExpressionSetSource(
  profileId: string,
): Promise<ExpressionSetSource> {
  const profile = await getCharacterProfile(profileId);
  if (!profile) {
    throw new AvatarClientError({
      code: 'not_found',
      reason: `character profile ${profileId} not found`,
    });
  }
  return { profile, raw: expressionNamespaceOf(profile.extensions) };
}

/**
 * Persist a validated expression-set document into the profile's extensions.
 *
 * ⚠ SEE THE MODULE HEADER: there is no dedicated expression-set write route in
 * the committed engine, so this uses the full character-profile UPDATE (the only
 * writer of `extensions`). The payload is the CURRENT profile with only the
 * `character.expressions` namespace replaced — the engine writes every column,
 * so omitting fields would zero them.
 *
 * @param doc a model document (camelCase); `null` removes the namespace
 * @param docJson the document already serialized by the model
 *   (`serialize(doc)`) — kept explicit so the caller owns validation
 */
export async function saveExpressionSet(
  profileId: string,
  doc: ExpressionSetDoc | null,
  docJson: string,
): Promise<CharacterProfile> {
  const profile = await getCharacterProfile(profileId);
  if (!profile) {
    throw new AvatarClientError({
      code: 'not_found',
      reason: `character profile ${profileId} not found`,
    });
  }
  let extensions: unknown = profile.extensions;
  if (typeof extensions === 'string') {
    try {
      extensions = extensions.trim() === '' ? {} : JSON.parse(extensions);
    } catch {
      extensions = {};
    }
  }
  if (typeof extensions !== 'object' || extensions === null) extensions = {};
  const nextExtensions: Record<string, unknown> = {
    ...(extensions as Record<string, unknown>),
  };
  if (doc === null) {
    delete nextExtensions[AVATAR_PROFILE_EXTENSIONS_KEY];
  } else {
    nextExtensions[AVATAR_PROFILE_EXTENSIONS_KEY] = JSON.parse(docJson);
  }
  return updateCharacterProfile({
    ...profile,
    extensions: JSON.stringify(nextExtensions),
  });
}
