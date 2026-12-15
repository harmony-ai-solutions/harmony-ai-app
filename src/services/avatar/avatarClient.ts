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
  mapBundleInstallResult,
  mapImportResult,
  mapLibraryItem,
} from '@soulbitsai/avatar-profile-client';
import type {
  AppearanceCreateInput,
  AppearanceUpdateInput,
  AssetImportInput,
  AvatarAppearance,
  AvatarClient,
  AvatarClientErrorCode,
  AvatarLibraryItem as VendorAvatarLibraryItem,
  AvatarVariant,
  AvatarVisibility,
  BundleInstallResult as VendorBundleInstallResult,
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

import { createDataURL, uint8ArrayToBase64 } from '../../database/base64';
import type { CharacterProfile } from '../../database/models';
import { onEngineConnectionChange } from '../engine/EngineService';
import {
  getCharacterProfile,
  updateCharacterProfile,
} from '../engine/repositories/characters';
import { getAvatarAssetConnection } from './avatarService';
import type { AvatarAssetConnection } from './avatarService';

export { AvatarClientError, isAvatarClientError };
export type {
  AppearanceCreateInput,
  AppearanceUpdateInput,
  AvatarAppearance,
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
}

/** A `.sba` install result whose `item` keeps the description. */
export interface BundleInstallResult
  extends Omit<VendorBundleInstallResult, 'item'> {
  item?: AvatarLibraryItem;
}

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

function mapLibraryItemWithDescription(
  wire: Record<string, unknown>,
): AvatarLibraryItem {
  const mapped = mapLibraryItem(wire);
  const description =
    typeof wire.description === 'string' ? wire.description : '';
  return { ...mapped, description };
}

function avatarErrorFromResponse(
  response: TransportResponse,
): AvatarClientError {
  const body = response.body;
  const record = isWireRecord(body) ? body : {};
  const reason = typeof record.error === 'string' ? record.error : undefined;
  const engineCode =
    typeof record.code === 'string' ? record.code.trim() : '';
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
  const mapped = mapBundleInstallResult(body);
  const result: BundleInstallResult = {
    alreadyInstalled: mapped.alreadyInstalled,
    bundleSha256: mapped.bundleSha256,
    assetsImported: mapped.assetsImported,
    assetsReused: mapped.assetsReused,
    warnings: mapped.warnings,
  };
  if (isWireRecord(body.item)) {
    result.item = mapLibraryItemWithDescription(body.item);
  }
  return result;
}

// ── Appearance bindings ────────────────────────────────────────────────────

/** Every binding of one character profile. */
export function listAppearances(
  profileId: string,
): Promise<AvatarAppearance[]> {
  return getAvatarClient().listAppearances(profileId);
}

/** Create one binding (the engine deactivates the others when active). */
export function createAppearance(
  profileId: string,
  input: AppearanceCreateInput,
): Promise<AvatarAppearance> {
  return getAvatarClient().createAppearance(profileId, input);
}

/** Update one binding (label/gating/visibility/keys/active/sort order). */
export function updateAppearance(
  profileId: string,
  appearanceId: string,
  input: AppearanceUpdateInput,
): Promise<AvatarAppearance> {
  return getAvatarClient().updateAppearance(profileId, appearanceId, input);
}

/** Soft-delete one binding (the library item is untouched). */
export function deleteAppearance(
  profileId: string,
  appearanceId: string,
): Promise<DeleteResult> {
  return getAvatarClient().deleteAppearance(profileId, appearanceId);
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
