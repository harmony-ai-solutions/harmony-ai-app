/**
 * The transport seam.
 *
 * The client never talks to a host API directly: it calls a `Transport`. The
 * browser/WebView host uses `createFetchTransport`; the React Native app injects
 * its own loopback transport (same shape), which is why the type is exported and
 * deliberately framework-free.
 *
 * A transport owns serialization and origin resolution only. It must NOT throw
 * on HTTP error statuses — it returns `{status, body}` and the client normalizes
 * failures into `AvatarClientError`. It may reject for genuine transport
 * failures (network down); the client maps those to `network_error`.
 */
type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";
/** One multipart file part. */
interface MultipartFile {
    /**
     * Form field name. The engine reads `kind_<field>` (or the shared `kind`)
     * beside each part, plus `background_token_<field>` / `stacked_<field>`.
     */
    field: string;
    filename: string;
    data: Blob | Uint8Array | ArrayBuffer;
    contentType?: string;
}
interface MultipartBody {
    fields?: Record<string, string>;
    files: MultipartFile[];
}
interface TransportRequest {
    method: HttpMethod;
    /** Absolute path beginning with `/`, resolved by the transport's origin. */
    path: string;
    /** JSON body (serialized by the transport). Mutually exclusive with `multipart`. */
    body?: unknown;
    /** Multipart body (never JSON). Mutually exclusive with `body`. */
    multipart?: MultipartBody;
    /** Ask for the response's raw bytes (`ArrayBuffer`) instead of a parsed body. */
    binary?: boolean;
    /** Extra request headers (merged over the transport's defaults). */
    headers?: Record<string, string>;
}
interface TransportResponse {
    status: number;
    /**
     * Parsed JSON (or text) for ordinary requests; an `ArrayBuffer` when the
     * request asked for `binary` and the response was not an error.
     */
    body: unknown;
}
type Transport = (req: TransportRequest) => Promise<TransportResponse>;
interface FetchTransportOptions {
    /** Injected fetch implementation (tests, RN shims). Defaults to global `fetch`. */
    fetchImpl?: typeof fetch;
}
/**
 * Create the default browser/WebView transport.
 *
 * `baseUrl` is optional: the desktop host calls the same-origin management API,
 * so relative paths (`/api/avatar/...`) are what it wants. Pass an absolute
 * origin only when the client and the engine are on different origins.
 */
declare function createFetchTransport(baseUrl?: string, options?: FetchTransportOptions): Transport;
/** Join an origin and an absolute path without doubling or dropping the slash. */
declare function joinPath(baseUrl: string, path: string): string;

/**
 * Wire shapes and the client-boundary mapping.
 *
 * JSON TAG FIDELITY: every engine REST payload uses the Go struct's snake_case
 * `json` tags (`library_item_id`, `manifest_json`, `expression_keys_json`,
 * `is_active`, `reject_reasons`, `already_installed`, ...). Those names are
 * mirrored exactly by the `Wire*` types below and are what the client sends and
 * reads on the wire.
 *
 * CAMELCASE AT THE BOUNDARY ONLY: the ergonomic `Avatar*` types returned by the
 * client use camelCase and decoded values (parsed JSON columns, booleans for
 * `is_active`, arrays for `expression_keys_json`). All unwrapping happens in this
 * module — no snake_case key leaks out of `createAvatarClient`, and no camelCase
 * key is ever sent to the engine.
 *
 * One asymmetry is the engine's, not ours: `expression_keys_json` /
 * `stance_keys_json` are SENT as a JSON array or `null`, but the row models
 * render them as a JSON *string* containing that array (or `"null"`). The mappers
 * accept both, because the read routes serialize the row model.
 */
type AvatarVariant = "vrm" | "rive" | "sheet" | "stream";
type AvatarAssetKind = "still" | "clip" | "poster" | "thumb" | "model" | "rive" | "manifest";
/**
 * The engine's `visibility` CHECK values; `""` is also legal and means "no
 * coarse gate was chosen" (the binding is still gated by its plaintext text).
 */
type AvatarVisibility = "hidden" | "private" | "public" | "";
/** One library item, with its assets on detail reads. */
interface AvatarLibraryItem {
    id: string;
    name: string;
    variant: AvatarVariant;
    /** Raw `manifest_json` column (a JSON string). */
    manifestJson: string;
    /** Decoded `manifest_json` (null when the column is not valid JSON). */
    manifest: unknown;
    /** Raw `provenance_json` column (a JSON string). */
    provenanceJson: string;
    /** Decoded `provenance_json`. */
    provenance: unknown;
    posterAssetId: string | null;
    thumbAssetId: string | null;
    createdAt: string;
    updatedAt: string;
    deletedAt: string | null;
    assets: AvatarAsset[];
}
/** One asset row, plus the resolved capability URLs when a DTO carries them. */
interface AvatarAsset {
    id: string;
    libraryItemId: string;
    contentSha256: string;
    kind: AvatarAssetKind;
    /** Path relative to the engine WorkingDir (POSIX separators). */
    path: string;
    byteSize: number;
    mime: string;
    width: number | null;
    height: number | null;
    durationMs: number | null;
    /** Decoded `flags_json` (an object; `{}` when absent or malformed). */
    flags: Record<string, unknown>;
    /** Raw `flags_json` column. */
    flagsJson: string;
    createdAt: string;
    updatedAt: string;
    deletedAt: string | null;
    /** `/api/avatar/assets/<id>` — present on library DTOs, absent on `/meta`. */
    url?: string;
    posterUrl?: string;
    thumbUrl?: string;
}
/** One asset in the resolved variant manifest. */
interface ResolvedManifestAsset {
    id: string;
    kind: AvatarAssetKind;
    mime: string;
    width: number | null;
    height: number | null;
    durationMs: number | null;
    byteSize: number;
    contentSha256: string;
    url: string;
    posterUrl: string;
    thumbUrl: string;
    flags: Record<string, unknown>;
    usable: boolean;
    /** Typed reject codes (`audio_track`, `too_long`, ...); empty when usable. */
    rejectReasons: string[];
    warnings: string[];
}
/** `GET /api/avatar/library/:id/manifest` (the resolved variant manifest). */
interface ResolvedManifest {
    libraryItemId: string;
    name: string;
    variant: AvatarVariant;
    /** Authored manifest JSON (never rewritten by the engine). */
    manifest: unknown;
    provenance: unknown;
    posterAssetId: string | null;
    thumbAssetId: string | null;
    assets: ResolvedManifestAsset[];
}
/**
 * One appearance binding. `expressionKeys`/`stanceKeys` are `null` when the
 * binding declares "every key the character's vocabulary offers" (the engine's
 * `"null"` sentinel).
 */
interface AvatarAppearance {
    id: string;
    characterProfileId: string;
    libraryItemId: string;
    label: string;
    /** Inline plaintext gate (v1) — prompt material, authored per binding. */
    gatingText: string;
    visibility: AvatarVisibility;
    expressionKeys: string[] | null;
    stanceKeys: string[] | null;
    isActive: boolean;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
    deletedAt: string | null;
}
/** One uploaded file's outcome from the import endpoint. */
interface ImportFileResult {
    asset: AvatarAsset | null;
    filename: string;
    usable: boolean;
    reasons: string[];
    warnings: string[];
    flags: Record<string, unknown>;
}
/** `POST /api/avatar/library/:id/assets` body (201, or 422 on a typed reject). */
interface ImportResult {
    /** First reject code on a 422 (absent on success). */
    code?: string;
    results: ImportFileResult[];
    posterAssetId: string | null;
    thumbAssetId: string | null;
    warnings: string[];
}
/** `POST /api/avatar/library/install-bundle` body. */
interface BundleInstallResult {
    alreadyInstalled: boolean;
    bundleSha256: string;
    assetsImported: number;
    assetsReused: number;
    warnings: string[];
    item?: AvatarLibraryItem;
}
/** A `DELETE` acknowledgement (`{status, id}`). */
interface DeleteResult {
    status: string;
    id: string;
}
interface ActiveDyad {
    keyword: string;
    type: string;
    sourceEmotions: string[];
    sourceIntensities: number[];
    combinedIntensity: number;
    description: string;
}
interface TopEmotionEntry {
    emotion: string;
    intensity: number;
    label: string;
}
/**
 * The engine-side expression anchor (`cognition.CharacterExpression`) as it
 * appears in the state snapshot. `null` means no expression has been selected
 * yet — the host falls back to `neutral`.
 */
interface CharacterExpression {
    emotionalState: string;
    facialExpression: string;
    expressionKey?: string;
    expressionSet?: string;
    stanceKey?: string;
    /** `"turn"` (classifier selection) or `"idle"` (registry when-rule). */
    source?: string;
    dominantEmotion?: string;
    dominantIntensity?: number;
    intensityLabel?: string;
    emotionIntensities?: Record<string, number>;
    emotionBaselines?: Record<string, number>;
    activeDyads?: ActiveDyad[];
    topEmotions?: TopEmotionEntry[];
    entityId?: string;
    messageId?: string;
}
interface PresenceSummary {
    pluginId: string;
    expressions: number;
    stances: number;
}
/** The vocabulary the snapshot's expression was validated against. */
interface ExpressionSetRef {
    set: string;
    pluginId?: string;
    registry: boolean;
    presences: PresenceSummary[];
}
/** `GET /api/avatar/entities/:id/state` (the stage snapshot source). */
interface EntityState {
    entityId: string;
    currentExpression: CharacterExpression | null;
    activeAppearance: AvatarAppearance | null;
    availableAppearances: AvatarAppearance[];
    expressionSetRef: ExpressionSetRef;
}
/**
 * One entry of the effective expression vocabulary. `source` is `core`,
 * `custom` or `plugin` (a registered presence's key, attributed to `pluginId`).
 */
interface EffectiveEntry {
    key: string;
    description?: string;
    source?: string;
    pluginId?: string;
}
/** `GET /api/avatar/entities/:id/expression-set?presence=<pluginId>`. */
interface EntityExpressionSet {
    entityId: string;
    pluginId: string;
    effectiveSet: {
        expressions: EffectiveEntry[];
        stances: EffectiveEntry[];
    };
    /** Merge/attribution notes from the presence registry. */
    mergeNote: string[];
}
/** Compute-on-read bond meters (0 when the pair never interacted). */
interface RelationshipMeters {
    interactionsCount: number;
    voiceMinutes: number;
    activeDays: number;
    messagesCount: number;
    trust: number;
    affection: number;
    /** Derived "misses you" strength in `[0,1]`. */
    missing: number;
    missingElapsedDays: number;
}
/** `GET /api/avatar/entities/:id/relationships/:partnerId`. */
interface EntityRelationship {
    entityId: string;
    partnerId: string;
    hasHistory: boolean;
    meters: RelationshipMeters;
    achievements: {
        appearanceUnlocks: string[];
        milestones: string[];
    };
    firstInteractionAt?: string;
    lastInteractionAt?: string;
    /** The raw two-layer Ekman8 state, keyed by Ekman8 name. */
    live?: Record<string, number>;
    baselines?: Record<string, number>;
}
interface WireLibraryItemSync {
    id: string;
    name: string;
    variant: string;
    manifest_json: string;
    provenance_json: string;
    poster_asset_id: string | null;
    thumb_asset_id: string | null;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
}
interface WireAssetSync {
    id: string;
    library_item_id: string;
    content_sha256: string;
    kind: string;
    path: string;
    byte_size: number;
    mime: string;
    width: number | null;
    height: number | null;
    duration_ms: number | null;
    flags_json: string;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
}
interface WireAssetDTO extends WireAssetSync {
    url: string;
    poster_url?: string;
    thumb_url?: string;
}
interface WireLibraryItemDTO extends WireLibraryItemSync {
    assets?: WireAssetDTO[];
}
interface WireLibraryListResponse {
    items: WireLibraryItemDTO[];
}
interface WireManifestAsset {
    id: string;
    kind: string;
    mime: string;
    width: number | null;
    height: number | null;
    duration_ms: number | null;
    byte_size: number;
    content_sha256: string;
    url: string;
    poster_url: string;
    thumb_url: string;
    flags: Record<string, unknown>;
    usable: boolean;
    reject_reasons?: string[];
    warnings?: string[];
}
interface WireManifestResponse {
    library_item_id: string;
    name: string;
    variant: string;
    manifest: unknown;
    provenance: unknown;
    poster_asset_id: string | null;
    thumb_asset_id: string | null;
    assets: WireManifestAsset[];
}
interface WireAppearanceSync {
    id: string;
    character_profile_id: string;
    library_item_id: string;
    label: string;
    gating_text: string;
    visibility: string;
    /** JSON *string* holding the declared key array, or the literal `"null"`. */
    expression_keys_json: string;
    stance_keys_json: string;
    /** 0/1 (the sync wire pins `is_active` as a JSON number). */
    is_active: number;
    sort_order: number;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
}
interface WireAppearanceListResponse {
    items: WireAppearanceSync[];
}
interface WireImportFileResult {
    asset: WireAssetSync | null;
    filename: string;
    usable: boolean;
    reasons?: string[];
    warnings?: string[];
    flags: Record<string, unknown>;
}
interface WireImportResponse {
    code?: string;
    results: WireImportFileResult[];
    poster_asset_id: string | null;
    thumb_asset_id: string | null;
    warnings?: string[];
}
interface WireBundleInstallResponse {
    already_installed: boolean;
    bundle_sha256: string;
    assets_imported: number;
    assets_reused: number;
    warnings?: string[];
    item?: WireLibraryItemSync;
}
interface WireCharacterExpression {
    emotional_state: string;
    facial_expression: string;
    expression_key?: string;
    expression_set?: string;
    stance_key?: string;
    source?: string;
    dominant_emotion?: string;
    dominant_intensity?: number;
    intensity_label?: string;
    emotion_intensities?: Record<string, number>;
    emotion_baselines?: Record<string, number>;
    active_dyads?: Array<Record<string, unknown>>;
    top_emotions?: Array<Record<string, unknown>>;
    entity_id?: string;
    message_id?: string;
}
interface WirePresenceSummary {
    plugin_id: string;
    expressions: number;
    stances: number;
}
interface WireExpressionSetRef {
    set: string;
    plugin_id?: string;
    registry: boolean;
    presences: WirePresenceSummary[] | null;
}
interface WireStateResponse {
    entity_id: string;
    current_expression: WireCharacterExpression | null;
    active_appearance: WireAppearanceSync | null;
    available_appearances: WireAppearanceSync[];
    expression_set_ref: WireExpressionSetRef;
}
interface WireEffectiveSetEntry {
    key: string;
    description?: string;
    source?: string;
    plugin_id?: string;
}
interface WireExpressionSetResponse {
    entity_id: string;
    plugin_id: string;
    effective_set: {
        expressions: WireEffectiveSetEntry[];
        stances: WireEffectiveSetEntry[];
    };
    merge_note: string[] | null;
}
interface WireRelationshipMeters {
    interactions_count: number;
    voice_minutes: number;
    active_days: number;
    messages_count: number;
    trust: number;
    affection: number;
    missing: number;
    missing_elapsed_days: number;
}
interface WireRelationshipResponse {
    entity_id: string;
    partner_id: string;
    has_history: boolean;
    meters: WireRelationshipMeters;
    achievements: {
        appearance_unlocks: string[];
        milestones: string[];
    };
    first_interaction_at?: string;
    last_interaction_at?: string;
    live?: Record<string, number>;
    baselines?: Record<string, number>;
}
interface WireDeleteResponse {
    status: string;
    id: string;
}
/** The engine's uniform error body (`{error}` plus `{code}` on typed rejects). */
interface WireErrorResponse {
    error?: string;
    code?: string;
}
type WireRecord = Record<string, unknown>;
declare function readString(record: WireRecord, key: string, fallback?: string): string;
declare function readNullableString(record: WireRecord, key: string): string | null;
declare function readNumber(record: WireRecord, key: string, fallback?: number): number;
declare function readNullableNumber(record: WireRecord, key: string): number | null;
declare function readBoolean(record: WireRecord, key: string, fallback?: boolean): boolean;
declare function readArray(record: WireRecord, key: string): unknown[];
declare function readStringArray(record: WireRecord, key: string): string[];
declare function readRecord(record: WireRecord, key: string): WireRecord;
declare function readNumberMap(record: WireRecord, key: string): Record<string, number> | undefined;
declare function isWireRecord(value: unknown): value is WireRecord;
/** Decode a JSON column/string; `null` when absent or malformed. */
declare function parseJsonColumn(raw: unknown): unknown;
/**
 * The key-subset columns are doubly encoded on read: the row model renders the
 * declared array as a JSON string (`"[]"`, `"[\"joy\"]"`) and the "all keys"
 * sentinel as `"null"`. Accept an already-rendered array too, for tolerance.
 */
declare function parseKeySubset(raw: unknown): string[] | null;
declare function mapAsset(wire: WireRecord): AvatarAsset;
declare function mapLibraryItem(wire: WireRecord): AvatarLibraryItem;
declare function mapManifestAsset(wire: WireRecord): ResolvedManifestAsset;
declare function mapManifest(wire: WireRecord): ResolvedManifest;
declare function mapAppearance(wire: WireRecord): AvatarAppearance;
declare function mapImportFileResult(wire: WireRecord): ImportFileResult;
declare function mapImportResult(wire: WireRecord): ImportResult;
declare function mapBundleInstallResult(wire: WireRecord): BundleInstallResult;
declare function mapDeleteResult(wire: WireRecord): DeleteResult;
declare function mapEntityState(wire: WireRecord): EntityState;
declare function mapEntityExpressionSet(wire: WireRecord): EntityExpressionSet;
declare function mapRelationship(wire: WireRecord): EntityRelationship;

/**
 * The typed avatar management client.
 *
 * One client, two runtimes: the desktop host uses the default browser transport
 * (same-origin management API), the app injects its own loopback transport. The
 * client is plain request/response — it owns no cache and no optimistic state;
 * hosts own their state layers.
 *
 * Error model: every non-2xx response and every transport failure becomes an
 * `AvatarClientError` carrying the engine's typed reject code when it sent one
 * (the 1-3/1-4 vocabulary: `audio_track`, `interlaced`, `bit_depth`, `too_long`,
 * `too_many_frames`, `oversize_dimensions`, `oversize_bytes`, `not_faststart`,
 * `animated_still`, `sole_webm_source`, `watermark_detected`,
 * `invalid_container`, `licence_missing`), else an HTTP class code.
 *
 * Wire fidelity: request bodies use the Go `json` tags verbatim
 * (`library_item_id`, `manifest_json`, `expression_keys_json`, `is_active`, ...);
 * responses are unwrapped to camelCase here and only here (see `wire.ts`).
 */

/** The engine's typed reject reasons, as carried by a 422 body's `code`. */
declare const REJECT_REASON_CODES: readonly ["audio_track", "interlaced", "bit_depth", "too_long", "too_many_frames", "oversize_dimensions", "oversize_bytes", "not_faststart", "animated_still", "sole_webm_source", "watermark_detected", "invalid_container", "licence_missing"];
type RejectReasonCode = (typeof REJECT_REASON_CODES)[number];
/** Client-side codes used when the engine sent no typed code. */
type HttpErrorCode = "bad_request" | "unauthorized" | "forbidden" | "not_found" | "conflict" | "unprocessable" | "server_error" | "unavailable" | "network_error" | "invalid_response";
type AvatarClientErrorCode = RejectReasonCode | HttpErrorCode;
interface AvatarClientErrorInit {
    code: AvatarClientErrorCode;
    /** Human-readable engine message (`error` body field) when there was one. */
    reason?: string;
    /** Structured extras from the engine body (e.g. an import's per-file results). */
    fields?: Record<string, unknown>;
    status?: number;
    /** The raw response body, for logging/diagnostics. */
    body?: unknown;
    cause?: unknown;
}
/**
 * One normalized client failure.
 *
 * Precedence: an engine-sent typed `code` always wins over the HTTP class, so a
 * 422 import surfaces `code: "too_long"` (not `unprocessable`).
 */
declare class AvatarClientError extends Error {
    readonly code: AvatarClientErrorCode;
    readonly reason: string | undefined;
    readonly fields: Record<string, unknown> | undefined;
    readonly status: number | undefined;
    readonly body: unknown;
    constructor(init: AvatarClientErrorInit);
}
/** True when `value` is an `AvatarClientError` (works across bundle copies). */
declare function isAvatarClientError(value: unknown): value is AvatarClientError;
interface LibraryItemCreateInput {
    name: string;
    variant: AvatarVariant;
    /** `manifest_json`: an authored JSON object (never a JSON string). */
    manifest?: Record<string, unknown>;
    /** `provenance_json`: an authored JSON object (source/author/licence/rights_url). */
    provenance?: Record<string, unknown>;
}
interface LibraryItemUpdateInput {
    name?: string;
    variant?: AvatarVariant;
    manifest?: Record<string, unknown>;
    provenance?: Record<string, unknown>;
}
interface AppearanceCreateInput {
    libraryItemId: string;
    label?: string;
    /** Inline plaintext gate (v1). */
    gatingText?: string;
    visibility?: AvatarVisibility;
    /**
     * Declared expression keys. Omit for "every key the vocabulary offers";
     * `null` is the explicit all-keys sentinel the engine stores.
     */
    expressionKeys?: string[] | null;
    stanceKeys?: string[] | null;
    isActive?: boolean;
    sortOrder?: number;
}
interface AppearanceUpdateInput {
    label?: string;
    gatingText?: string;
    visibility?: AvatarVisibility;
    expressionKeys?: string[] | null;
    stanceKeys?: string[] | null;
    isActive?: boolean;
    sortOrder?: number;
}
interface AssetImportInput {
    /** File parts. Each part's `field` is its multipart name. */
    files: MultipartFile[];
    /**
     * Extra form fields. The engine reads `kind_<field>` (or a shared `kind`),
     * `background_token_<field>` and `stacked_<field>` beside each part.
     */
    fields?: Record<string, string>;
}
type BundleInstallInput = {
    /** Install a `.sba` already dropped into the engine's bundle directory. */
    filename: string;
    source?: string;
} | {
    /** Upload the `.sba` bytes directly. */
    bundle: {
        filename: string;
        data: Blob | Uint8Array | ArrayBuffer;
        contentType?: string;
    };
    source?: string;
};
interface ExpressionSetQuery {
    /** Presence plugin id; omitted means "the character's own vocabulary". */
    presence?: string;
}
interface AvatarClientOptions {
    /** Origin to prefix onto request paths. Default `""` (same-origin). */
    baseUrl?: string;
    /** Injected transport (the app's loopback). Defaults to a fetch transport. */
    transport?: Transport;
    /** Fetch implementation for the default transport (tests, shims). */
    fetchImpl?: typeof fetch;
}
interface AvatarClient {
    /** The transport this client was built with (hosts may reuse it). */
    readonly transport: Transport;
    /** Prefix a path with the client's `baseUrl` (for `<img src>`-style use). */
    resolveUrl(path: string): string;
    listLibrary(): Promise<AvatarLibraryItem[]>;
    getLibraryItem(itemId: string): Promise<AvatarLibraryItem>;
    createLibraryItem(input: LibraryItemCreateInput): Promise<AvatarLibraryItem>;
    updateLibraryItem(itemId: string, input: LibraryItemUpdateInput): Promise<AvatarLibraryItem>;
    deleteLibraryItem(itemId: string): Promise<DeleteResult>;
    /** The resolved variant manifest (authored JSON + id-addressed asset URLs). */
    getLibraryManifest(itemId: string): Promise<ResolvedManifest>;
    /** The `.sba` export bytes (`GET .../export`). */
    exportLibraryItemBundle(itemId: string): Promise<Uint8Array>;
    installBundle(input: BundleInstallInput): Promise<BundleInstallResult>;
    /** Import one or more asset files; a 422 surfaces as `AvatarClientError`. */
    importLibraryAssets(itemId: string, input: AssetImportInput): Promise<ImportResult>;
    listAppearances(profileId: string): Promise<AvatarAppearance[]>;
    createAppearance(profileId: string, input: AppearanceCreateInput): Promise<AvatarAppearance>;
    updateAppearance(profileId: string, appearanceId: string, input: AppearanceUpdateInput): Promise<AvatarAppearance>;
    deleteAppearance(profileId: string, appearanceId: string): Promise<DeleteResult>;
    /** `/api/avatar/assets/<id>` — the asset's bytes. */
    assetPath(assetId: string): string;
    /** `/api/avatar/assets/<id>/poster` — the library item's poster. */
    assetPosterPath(assetId: string): string;
    /** `/api/avatar/assets/<id>/thumb` — the library item's thumbnail. */
    assetThumbPath(assetId: string): string;
    /** `/api/avatar/assets/<id>/meta` — the metadata row. */
    assetMetaPath(assetId: string): string;
    /** The metadata row (dimensions/duration/flags) without pulling bytes. */
    getAssetMeta(assetId: string): Promise<AvatarAsset>;
    getEntityState(entityId: string): Promise<EntityState>;
    getEntityExpressionSet(entityId: string, query?: ExpressionSetQuery): Promise<EntityExpressionSet>;
    getEntityRelationship(entityId: string, partnerId: string): Promise<EntityRelationship>;
}
/**
 * Create a client. With no options it talks to the same origin over `fetch`,
 * which is what the desktop (Wails webview) host wants; the app passes its own
 * `transport`.
 */
declare function createAvatarClient(options?: AvatarClientOptions): AvatarClient;

/**
 * The character expression-set schema and the host-agnostic editor model.
 *
 * This module mirrors the engine's Go validator (`avatar/registry.go`,
 * `ValidateExpressionSet`) rule for rule, so both hosts get the engine's
 * rejection behaviour without a round trip:
 *
 * - schema version 1 only;
 * - unknown fields rejected at every level (Go's `DisallowUnknownFields`);
 * - keys match `^[a-z][a-z0-9_]{0,31}$`, `normal` is the reserved legacy alias of
 *   `neutral` and is rejected, duplicates are rejected;
 * - kinds are `expression` | `stance` (default `expression`); a core key can
 *   never be a stance;
 * - sources are `core` | `custom` and are derived from the key (a core key is
 *   always `core`, anything else always `custom`);
 * - every non-core entry requires a description (it feeds vector selection and
 *   the classifier prompt);
 * - the nine core.v1 keys (the eight Ekman emotions, then `neutral`) are
 *   materialized as always-present entries: hideable, never removable;
 * - a VISIBLE expression-kind `neutral` must survive validation;
 * - idle rules: `when.emotion` is an Ekman8 name or `missing` (bounded `[0,1]`,
 *   the other emotions `[0,10]`), `when.op` is `>=` or `<=`, `then.key` is a
 *   visible expression key and `then.stance` (when present) a visible stance;
 * - at most 256 entries and 64 idle rules.
 *
 * Validation is fail-fast exactly like the Go validator: the first issue is the
 * one the engine would report. `parse` returns the normalized document (core
 * keys materialized, kinds/sources filled in); `serialize` refuses an invalid
 * document instead of writing something the engine would reject.
 *
 * WIRE SHAPE: the JSON document uses the engine's snake_case field names
 * (`idle_rules`, entry `key/kind/source/description/hidden/variants`). The
 * in-memory model uses camelCase (`idleRules`) — the unwrapping happens here and
 * only here.
 */
declare const EXPRESSION_SCHEMA_VERSION = 1;
/** The required fallback floor (one-step resolution, no fallback chains). */
declare const NEUTRAL_KEY = "neutral";
/** Reserved legacy alias of `neutral`; the engine rejects it as an entry key. */
declare const LEGACY_NEUTRAL_ALIAS = "normal";
declare const ENTRY_KIND_EXPRESSION = "expression";
declare const ENTRY_KIND_STANCE = "stance";
declare const ENTRY_SOURCE_CORE = "core";
declare const ENTRY_SOURCE_CUSTOM = "custom";
declare const RULE_OP_GTE = ">=";
declare const RULE_OP_LTE = "<=";
/**
 * The pseudo-signal an idle rule may test besides the eight Ekman emotions: the
 * derived "misses you" strength (`relationship_math.DeriveMissing`), in `[0,1]`.
 * It is not an emotion and is never stored.
 */
declare const IDLE_SIGNAL_MISSING = "missing";
declare const MAX_EXPRESSION_ENTRIES = 256;
declare const MAX_IDLE_RULES = 64;
/**
 * Canonical Ekman8 names, in the engine's order. Mirrors `emotion.Ekman8Names`
 * (`emotion/ekman8.go`) and `emotion.AllEkmanEmotions()`.
 */
declare const EKMAN8_NAMES: readonly ["joy", "sadness", "trust", "disgust", "fear", "anger", "surprise", "anticipation"];
/** The nine core.v1 keys in canonical order (Ekman8, then neutral). */
declare const CORE_EXPRESSION_KEYS: readonly ["joy", "sadness", "trust", "disgust", "fear", "anger", "surprise", "anticipation", "neutral"];
/**
 * The closed idle-rule signal vocabulary.
 *
 * This is the engine's `emotion.Ekman8Emotions` map (which — despite the name —
 * includes `neutral`) plus the derived `missing` signal: the nine names, then
 * `missing`. It is NOT `AllEkmanEmotions()`, which has eight entries.
 */
declare const IDLE_RULE_EMOTIONS: readonly ["joy", "sadness", "trust", "disgust", "fear", "anger", "surprise", "anticipation", "neutral", "missing"];
declare const RULE_OPS: readonly [">=", "<="];
/** The engine's key grammar (`avatar/registry.go`, expressionKeyPattern). */
declare const EXPRESSION_KEY_PATTERN: RegExp;
/** Pattern source string, for error messages and host-side hints. */
declare const EXPRESSION_KEY_PATTERN_SOURCE = "^[a-z][a-z0-9_]{0,31}$";
type Ekman8Name = (typeof EKMAN8_NAMES)[number];
type CoreExpressionKey = (typeof CORE_EXPRESSION_KEYS)[number];
type IdleRuleEmotion = (typeof IDLE_RULE_EMOTIONS)[number];
type EntryKind = typeof ENTRY_KIND_EXPRESSION | typeof ENTRY_KIND_STANCE;
type EntrySource = typeof ENTRY_SOURCE_CORE | typeof ENTRY_SOURCE_CUSTOM;
type RuleOp = (typeof RULE_OPS)[number];
/** One key in the vocabulary. `kind`/`source` are always normalized. */
interface ExpressionEntry {
    key: string;
    kind: EntryKind;
    source: EntrySource;
    /** Required for non-core entries; free-form intra-entry variants ride below. */
    description?: string;
    /** Hideable, never absent (core keys): a hidden key is not offered to adapters. */
    hidden?: boolean;
    variants?: Record<string, string>;
}
interface IdleRuleWhen {
    emotion: IdleRuleEmotion;
    op: RuleOp;
    value: number;
}
interface IdleRuleThen {
    /** A visible expression key. */
    key: string;
    /** Optional visible stance key. */
    stance?: string;
}
/** "when <emotion> is <op> <value>, emit <key> [with <stance>]". */
interface IdleRule {
    when: IdleRuleWhen;
    then: IdleRuleThen;
}
/**
 * The validated, normalized document. `idleRules` is always an array (empty
 * allowed); `entries` always carries the materialized core.v1 keys.
 */
interface ExpressionSetDoc {
    version: typeof EXPRESSION_SCHEMA_VERSION;
    entries: ExpressionEntry[];
    idleRules: IdleRule[];
}
/**
 * Issue codes. The first ten mirror the Go validation sentinels one for one;
 * the last three are editor-model-only codes (an operation the editor refuses,
 * which the engine never reports because the engine has no per-entry edits).
 */
type ExpressionSetIssueCode = "expression_set_schema" | "expression_set_version" | "expression_set_neutral" | "expression_entry_key" | "expression_entry_duplicate" | "expression_entry_kind" | "expression_entry_source" | "expression_entry_description" | "expression_idle_rule" | "expression_entry_locked" | "expression_entry_unknown" | "expression_idle_rule_unknown";
interface ExpressionSetIssue {
    code: ExpressionSetIssueCode;
    /** Human-readable message (the Go validator's wording where it has one). */
    message: string;
    /** JSON path of the offending value, e.g. `entries[2].key`. */
    path?: string;
}
/** Thrown by `parse`/`serialize`/editor operations when a document is invalid. */
declare class ExpressionSetValidationError extends Error {
    readonly code: ExpressionSetIssueCode;
    readonly issues: readonly ExpressionSetIssue[];
    constructor(issues: readonly ExpressionSetIssue[]);
}
type ParseResult = {
    ok: true;
    doc: ExpressionSetDoc | null;
} | {
    ok: false;
    issues: ExpressionSetIssue[];
};
/** True when `key` is one of the nine core.v1 keys (`core` source). */
declare function isCoreExpressionKey(key: string): boolean;
/**
 * Parse and validate a raw `character.expressions` value.
 *
 * Accepts the stored JSON string (as it lives in
 * `character_profiles.extensions`), an already-parsed object, or `null`. A
 * null/empty document means "no expression registry" and returns `null` — that
 * is a legitimate edit, not an error.
 *
 * Throws `ExpressionSetValidationError` when the document is invalid.
 */
declare function parse(raw: unknown): ExpressionSetDoc | null;
/** Non-throwing twin of `parse`. */
declare function tryParse(raw: unknown): ParseResult;
/** Validation issues (empty when valid; also empty for "no registry"). */
declare function validate(raw: unknown): ExpressionSetIssue[];
/** True when `raw` is a valid document (or absent). */
declare function isValidExpressionSet(raw: unknown): boolean;
/** Build the empty, valid, core-materialized document ("no authored entries"). */
declare function emptyExpressionSet(): ExpressionSetDoc;
/** Project the in-memory document onto the engine's snake_case wire shape. */
declare function toWireShape(doc: ExpressionSetDoc | null): unknown;
/**
 * Serialize a document to the canonical engine JSON string.
 *
 * Refuses invalid documents (`ExpressionSetValidationError`): a host can hand
 * an edited model back without risking an engine-side rejection. `null`
 * serializes to `"null"`, which clears the extension namespace.
 */
declare function serialize(doc: ExpressionSetDoc | null): string;
/**
 * Editor state. Every operation returns a NEW state; the previous documents ride
 * in `past` (undo) and `future` (redo). Nothing here touches host APIs, so the
 * same model backs a React store, a React Native reducer and a Wails view.
 */
interface ExpressionSetEditorState {
    readonly doc: ExpressionSetDoc;
    readonly past: readonly ExpressionSetDoc[];
    readonly future: readonly ExpressionSetDoc[];
}
interface AddEntryInput {
    key: string;
    /** Defaults to `expression`. */
    kind?: EntryKind;
    /** Required for non-core keys (the engine's rule). */
    description?: string;
    hidden?: boolean;
    variants?: Record<string, string>;
}
/**
 * Start an editor on `raw` (a stored document, an object, or nothing). An absent
 * document starts from the empty core-materialized document, so a new character
 * always edits a valid set.
 */
declare function createEditorState(raw?: unknown): ExpressionSetEditorState;
declare function canUndo(state: ExpressionSetEditorState): boolean;
declare function canRedo(state: ExpressionSetEditorState): boolean;
/**
 * Add an entry. Core keys are already materialized, so adding one is a duplicate;
 * a non-core entry without a description is refused — exactly the engine rules.
 */
declare function addEntry(state: ExpressionSetEditorState, input: AddEntryInput): ExpressionSetEditorState;
/**
 * Remove a custom entry. Core.v1 keys are locked present: they are hideable
 * (`toggleHidden`), never removable — the engine materializes them again anyway.
 */
declare function removeEntry(state: ExpressionSetEditorState, key: string): ExpressionSetEditorState;
/** Set (or, with an empty string, clear) an entry's description. */
declare function setDescription(state: ExpressionSetEditorState, key: string, description: string): ExpressionSetEditorState;
/**
 * Flip an entry's `hidden` flag. Hiding `neutral` leaves appearances with no
 * one-step fallback, so the edit is refused (the engine rejects it too).
 */
declare function toggleHidden(state: ExpressionSetEditorState, key: string): ExpressionSetEditorState;
/** Replace one idle rule (validated like the engine validates the document). */
declare function editIdleRule(state: ExpressionSetEditorState, index: number, rule: IdleRule): ExpressionSetEditorState;
declare function addIdleRule(state: ExpressionSetEditorState, rule: IdleRule): ExpressionSetEditorState;
declare function removeIdleRule(state: ExpressionSetEditorState, index: number): ExpressionSetEditorState;
/** Undo the last committed edit (a no-op at the bottom of the stack). */
declare function undo(state: ExpressionSetEditorState): ExpressionSetEditorState;
/** Redo the last undone edit (a no-op when nothing was undone). */
declare function redo(state: ExpressionSetEditorState): ExpressionSetEditorState;
/** Serialize the editor's current document (refuses invalid docs). */
declare function serializeEditor(state: ExpressionSetEditorState): string;
/** The visible expression keys, in document order (useful for pickers). */
declare function visibleExpressionKeys(doc: ExpressionSetDoc): string[];
/** The visible stance keys, in document order. */
declare function visibleStanceKeys(doc: ExpressionSetDoc): string[];
interface IdleRuleInput {
    emotion: string;
    op: string;
    value: number;
    key: string;
    stance?: string;
}
interface IdleRuleValueBounds {
    min: number;
    max: number;
}
/**
 * Value bounds for one idle-rule signal. The derived `missing` strength is a
 * `[0,1]` ratio; every Ekman emotion is an intensity in `[0,10]`.
 */
declare function idleRuleValueBounds(emotion: string): IdleRuleValueBounds;
/**
 * Build one idle rule, rejecting an unknown emotion/operator or an out-of-bounds
 * value with the engine's `expression_idle_rule` code. Key visibility is checked
 * when the rule is added to an editor state (`addIdleRule`), because the model
 * needs the document for that.
 */
declare function idleRule(input: IdleRuleInput): IdleRule;

/**
 * v1 plaintext gating authoring helpers.
 *
 * `character_appearances.gating_text` is inline plaintext per binding (phase 8
 * elaborates structured conditions; v1 has no parser). The text is prompt
 * material: the engine renders it in the partner-scoped availability block.
 *
 * WHAT THIS MODULE IS: author UX. A length guard (a pasted essay would bloat
 * every prompt) and a soft lint warning when the prose appears to talk about a
 * *different* partner ("mentions another partner") — the mistake that reads fine
 * to an author editing one character and leaks in front of everyone else.
 *
 * WHAT THIS MODULE IS NOT: an isolation mechanism. Engine-side partner isolation
 * is STRUCTURAL: `entity_relationships` is keyed `(entity_id, partner_id)` and
 * the availability block is computed for the session's partner only; nothing a
 * creator writes here can make partner B read partner A's progress. The lint is
 * a heuristic over prose and can neither enforce nor weaken that guarantee.
 */
/**
 * Default length guard, in Unicode code points. The engine column is unbounded
 * `TEXT`; this is the author-side budget chosen so one gate stays a sentence or
 * two inside the availability prompt block.
 */
declare const GATING_TEXT_MAX_LENGTH = 280;
type GatingIssueCode = "gating_text_too_long" | "gating_text_mentions_another_partner";
interface GatingIssue {
    code: GatingIssueCode;
    /** `error` blocks authoring; `warning` is advisory. */
    severity: "error" | "warning";
    message: string;
    /** The offending text (a partner name or a phrase) when there is one. */
    match?: string;
}
interface GatingLintResult {
    /** True when there is no error-severity issue (the host may save). */
    ok: boolean;
    /** Length in Unicode code points (emoji count once). */
    length: number;
    issues: GatingIssue[];
}
interface GatingLintOptions {
    /** Override the length guard. */
    maxLength?: number;
    /**
     * Display names of OTHER partners — the ones this gate must not name. The
     * host passes them from its own contact list; the engine never sees them.
     * Names shorter than three characters are ignored (too noisy to be honest).
     */
    partners?: readonly string[];
}
/**
 * Lint one plaintext gate. The length guard is an error; the other-partner
 * mention is a warning. Never throws, never mutates.
 */
declare function lintGatingText(text: string, options?: GatingLintOptions): GatingLintResult;
/** True when the text passes the length guard (warnings do not block saving). */
declare function gatingTextIsAuthorable(text: string, options?: GatingLintOptions): boolean;

export { type ActiveDyad, type AddEntryInput, type AppearanceCreateInput, type AppearanceUpdateInput, type AssetImportInput, type AvatarAppearance, type AvatarAsset, type AvatarAssetKind, type AvatarClient, AvatarClientError, type AvatarClientErrorCode, type AvatarClientErrorInit, type AvatarClientOptions, type AvatarLibraryItem, type AvatarVariant, type AvatarVisibility, type BundleInstallInput, type BundleInstallResult, CORE_EXPRESSION_KEYS, type CharacterExpression, type CoreExpressionKey, type DeleteResult, EKMAN8_NAMES, ENTRY_KIND_EXPRESSION, ENTRY_KIND_STANCE, ENTRY_SOURCE_CORE, ENTRY_SOURCE_CUSTOM, EXPRESSION_KEY_PATTERN, EXPRESSION_KEY_PATTERN_SOURCE, EXPRESSION_SCHEMA_VERSION, type EffectiveEntry, type Ekman8Name, type EntityExpressionSet, type EntityRelationship, type EntityState, type EntryKind, type EntrySource, type ExpressionEntry, type ExpressionSetDoc, type ExpressionSetEditorState, type ExpressionSetIssue, type ExpressionSetIssueCode, type ExpressionSetQuery, type ExpressionSetRef, ExpressionSetValidationError, type FetchTransportOptions, GATING_TEXT_MAX_LENGTH, type GatingIssue, type GatingIssueCode, type GatingLintOptions, type GatingLintResult, type HttpErrorCode, type HttpMethod, IDLE_RULE_EMOTIONS, IDLE_SIGNAL_MISSING, type IdleRule, type IdleRuleEmotion, type IdleRuleInput, type IdleRuleThen, type IdleRuleValueBounds, type IdleRuleWhen, type ImportFileResult, type ImportResult, LEGACY_NEUTRAL_ALIAS, type LibraryItemCreateInput, type LibraryItemUpdateInput, MAX_EXPRESSION_ENTRIES, MAX_IDLE_RULES, type MultipartBody, type MultipartFile, NEUTRAL_KEY, type ParseResult, type PresenceSummary, REJECT_REASON_CODES, RULE_OPS, RULE_OP_GTE, RULE_OP_LTE, type RejectReasonCode, type RelationshipMeters, type ResolvedManifest, type ResolvedManifestAsset, type RuleOp, type TopEmotionEntry, type Transport, type TransportRequest, type TransportResponse, type WireAppearanceListResponse, type WireAppearanceSync, type WireAssetDTO, type WireAssetSync, type WireBundleInstallResponse, type WireCharacterExpression, type WireDeleteResponse, type WireEffectiveSetEntry, type WireErrorResponse, type WireExpressionSetRef, type WireExpressionSetResponse, type WireImportFileResult, type WireImportResponse, type WireLibraryItemDTO, type WireLibraryItemSync, type WireLibraryListResponse, type WireManifestAsset, type WireManifestResponse, type WirePresenceSummary, type WireRecord, type WireRelationshipMeters, type WireRelationshipResponse, type WireStateResponse, addEntry, addIdleRule, canRedo, canUndo, createAvatarClient, createEditorState, createFetchTransport, editIdleRule, emptyExpressionSet, gatingTextIsAuthorable, idleRule, idleRuleValueBounds, isAvatarClientError, isCoreExpressionKey, isValidExpressionSet, isWireRecord, joinPath, lintGatingText, mapAppearance, mapAsset, mapBundleInstallResult, mapDeleteResult, mapEntityExpressionSet, mapEntityState, mapImportFileResult, mapImportResult, mapLibraryItem, mapManifest, mapManifestAsset, mapRelationship, parse, parseJsonColumn, parseKeySubset, readArray, readBoolean, readNullableNumber, readNullableString, readNumber, readNumberMap, readRecord, readString, readStringArray, redo, removeEntry, removeIdleRule, serialize, serializeEditor, setDescription, toWireShape, toggleHidden, tryParse, undo, validate, visibleExpressionKeys, visibleStanceKeys };
