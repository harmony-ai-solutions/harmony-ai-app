/**
 * EngineApiClient — the management-API HTTP client (task 3-2).
 *
 * A thin, typed transport over the embedded engine's local management REST API
 * (`http://127.0.0.1:<adminPort>`). It carries the loopback token parsed from
 * the sidecar readiness line as `X-Loopback-Token` (falling back to
 * `X-Admin-API-Key` for non-loopback binds — desktop parity).
 *
 * Scope (3-1b consolidated surface — the former `/api/mobile/*` group dissolved):
 *   - entity conversation reads: `/api/entities/chat-list` (global inbox) and
 *     `/api/entities/:id/{interactions,emotion,memories,emoji-actions}` and
 *     `/api/entities/:id/conversations/:participantKey/messages`
 *   - message writes + byte endpoints: `/api/messages/:id` (PATCH/DELETE) and
 *     `/api/messages/:id/{audio,image}`
 *   - entity conversation writes: clear / mark-read / chat-settings / emoji CRUD
 *   - the existing entity / character-profile / module-config / provider reads
 *   - the existing entity / character-profile CRUD writes
 *
 * The client returns **wire DTOs** (snake_case, exactly the engine's JSON);
 * mapping to the app's domain models is the mappers' job
 * (`engineApiMappers.ts`) so the wire→domain split stays explicit (a regression
 * lesson from the memory bank: Go silently drops unknown camelCase keys, so we
 * always speak snake_case on the wire).
 *
 * No local caching: the engine is local, so only in-memory request-level
 * memoization is allowed (and only where a screen provably re-reads the same
 * page in one tick — currently none).
 */

import { uint8ArrayToBase64 } from '../../database/base64';
import type { LanSyncPairingPayload, SyncPairingPayload } from '../sync/syncCloudTypes';
import { requireEngineConnection } from './EngineService';
import type { EngineConnection } from './EngineService';

// ── Errors ───────────────────────────────────────────────────────────────

/** An error from the management API (non-2xx) or a transport failure. */
export class EngineApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly body: unknown;

  constructor(message: string, status: number, path: string, body: unknown = null) {
    super(message);
    this.name = 'EngineApiError';
    this.status = status;
    this.path = path;
    this.body = body;
  }

  /** True when the resource was absent (404). */
  get isNotFound(): boolean {
    return this.status === 404;
  }
}

/** Thrown when the API-backed layer is asked to do something the engine has no
 * endpoint for yet (write paths without a management route — see the 3-2 doc's
 * "writes audit"). Distinct so callers can fall back deliberately. */
export class EngineApiUnsupportedError extends Error {
  constructor(operation: string) {
    super(`Management API has no endpoint for "${operation}" yet (see 3-2 write audit)`);
    this.name = 'EngineApiUnsupportedError';
  }
}

// ── Wire DTOs (snake_case, exactly the engine JSON) ──────────────────────
// Times are RFC3339 strings; nullable Go pointers are `T | null`; `omitempty`
// fields are optional.

export interface ConversationMessageDto {
  id: string;
  entity_id: string;
  sender_entity_id: string;
  interaction_id?: string | null;
  content: string;
  audio_duration?: number | null;
  message_type: string;
  audio_data?: string | null;
  audio_mime_type?: string | null;
  image_data?: string | null;
  image_mime_type?: string | null;
  vl_model?: string | null;
  vl_model_interpretation?: string | null;
  emotional_state_bits: number;
  is_recon_followup: boolean;
  is_edited: boolean;
  edit_of_message_id?: string | null;
  reply_to_message_id?: string | null;
  /** 1.24.0 playback interruption record; 1.25.0 adds "unheard". */
  playback_state?: 'cut' | 'held' | 'unheard' | null;
  /** 1.24.0 playback position in milliseconds when playback_state was recorded. */
  played_ms?: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  reactions_json?: string | null;
  is_pinned?: boolean | null;
  is_read?: boolean | null;
}

export interface InteractionDto {
  id: string;
  entity_id: string;
  interaction_scope: string;
  participant_key: string | null;
  participant_ids: string;
  presence_type: string;
  status: string;
  started_at: string;
  last_activity_at: string;
  ended_at: string | null;
  memory_id?: string | null;
  continued_interaction_id?: string | null;
  metadata: string | null;
  summary?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface EmojiActionDto {
  id: string;
  entity_id: string;
  emoji_native: string;
  emotion_effect?: string | null;
  metabolism_vector?: string | null;
  substitution_text?: string | null;
  auto_generated: boolean;
  is_default: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EmotionStateDto {
  entity_id: string;
  last_update: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  joy_intensity: number;
  sadness_intensity: number;
  trust_intensity: number;
  disgust_intensity: number;
  fear_intensity: number;
  anger_intensity: number;
  surprise_intensity: number;
  anticipation_intensity: number;
  joy_baseline: number;
  sadness_baseline: number;
  trust_baseline: number;
  disgust_baseline: number;
  fear_baseline: number;
  anger_baseline: number;
  surprise_baseline: number;
  anticipation_baseline: number;
  joy_crystallize_start: string | null;
  sadness_crystallize_start: string | null;
  trust_crystallize_start: string | null;
  disgust_crystallize_start: string | null;
  fear_crystallize_start: string | null;
  anger_crystallize_start: string | null;
  surprise_crystallize_start: string | null;
  anticipation_crystallize_start: string | null;
  decay_tau: number;
  high_threshold: number;
  low_threshold: number;
  crystallize_intensity: number;
  crystallize_min_hours: number;
}

export interface MemoryDto {
  id: string;
  entity_id: string;
  compaction_level: number;
  content: string;
  emotional_state_bits: number;
  start_date?: string | null;
  end_date?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** One chat-list row (`GET /api/entities/chat-list`, the global inbox). */
export interface ChatListRowDto {
  interaction_id: string;
  participant_key: string;
  interaction_scope: string;
  participant_ids: string;
  last_message: ConversationMessageDto | null;
  last_message_at: string | null;
  unread_count: number;
  pinned: boolean;
  archived: boolean;
  reply_mode: string;
}

/**
 * One row of the GLOBAL inbox (`GET /api/entities/chat-list`, task 02-1).
 *
 * Additive on top of {@link ChatListRowDto}: the global route fills the
 * companion metadata (`entity_id`, `muted`, `entity_disabled`,
 * `partner_display_name`, `partner_profile_id`) so the inbox renders without a
 * second request.
 */
export interface GlobalChatListRowDto extends ChatListRowDto {
  /** The AI companion that owns the thread. */
  entity_id: string;
  last_activity_at?: string | null;
  muted?: boolean;
  entity_disabled?: boolean;
  /** The other side of a 1:1 thread (the persona), not the companion. */
  partner_entity_id?: string;
  partner_display_name?: string;
  partner_profile_id?: string;
}

export interface GlobalChatListResponseDto {
  conversations: GlobalChatListRowDto[];
  /**
   * Present only with `include_archived=1`: archived threads in a SEPARATE
   * bounded array (engine caps it), same row shape as `conversations`.
   */
  archived?: GlobalChatListRowDto[];
  has_more: boolean;
  next_offset: number | null;
}

export interface MessagesResponseDto {
  messages: ConversationMessageDto[];
  has_more: boolean;
  next_cursor: string | null;
}

export interface InteractionsResponseDto {
  interactions: InteractionDto[];
  has_more: boolean;
  next_offset: number | null;
}

export interface EmojiActionsResponseDto {
  emoji_actions: EmojiActionDto[];
}

/** One engine-derived active emotional dyad (`emotion_derived.active_dyads[]`). */
export interface ActiveDyadDto {
  keyword: string;
  /** `primary` or `secondary` (engine taxonomy). */
  type: string;
  source_emotions: string[];
  source_intensities: number[];
  combined_intensity: number;
  description: string;
}

/** One engine-derived top emotion (`emotion_derived.top_emotions[]`). */
export interface TopEmotionDto {
  emotion: string;
  intensity: number;
  label: string;
}

/**
 * The engine's DERIVED emotional view (A2: the engine is the single source of
 * truth; the app only renders it). Same wire casing as the rest of the data
 * layer (snake_case JSON tags on the engine side).
 */
export interface EmotionDerivedDto {
  dominant_emotion: string;
  dominant_intensity: number;
  intensity_label: string;
  /** All 8 Ekman names → their intensity label. */
  intensity_labels: Record<string, string>;
  active_dyads: ActiveDyadDto[];
  top_emotions: TopEmotionDto[];
}

export interface EmotionResponseDto {
  emotion_state: EmotionStateDto | null;
  /**
   * Derived view. Older engines omit the key entirely (and it is `null` when
   * `emotion_state` is null) — treat absent as `null`.
   */
  emotion_derived?: EmotionDerivedDto | null;
}

export interface MemoriesResponseDto {
  memories: MemoryDto[];
  has_more: boolean;
  next_offset: number | null;
}

// ── RAG collection browser (Phase 6 of tts-voice-ux) ─────────────────────
// NOTE: unlike the snake_case data-layer DTOs above, these RAG shapes are
// **camelCase** on the wire — the engine's `modules/rag/base.go` types carry
// explicit camelCase JSON tags. Keys must match EXACTLY (Go silently drops
// unknown keys). Routes: `management/server.go:648-678`.

/** One RAG vector collection (`rag.CollectionInfo`). */
export interface CollectionInfoDto {
  name: string;
  documentCount: number;
  /** RFC3339 timestamp. */
  lastUpdated: string;
  embeddingDim: number;
}

/** Per-collection breakdown statistics (`rag.CollectionStats`). */
export interface CollectionStatsDto {
  name: string;
  totalDocuments: number;
  /** archetype → document count. */
  archetypeBreakdown: Record<string, number>;
  /** archetype → (category → count). */
  categoryBreakdown: Record<string, Record<string, number>>;
  /** document name → count. */
  nameBreakdown: Record<string, number>;
  embeddingDimension: number;
  /** RFC3339 timestamp. */
  lastUpdated: string;
}

/** One document in a collection, metadata-only (`rag.DocumentInfo`). */
export interface DocumentInfoDto {
  id: string;
  content: string;
  metadata: Record<string, string>;
  archetype: string;
  category: string;
  name: string;
  /** RFC3339 timestamp. */
  createdAt: string;
}

/**
 * Document details (`rag.DocumentDetails`): `DocumentInfo` plus the stored
 * embedding vector. The vector is for diagnostics only — UI never renders it.
 */
export interface DocumentDetailsDto extends DocumentInfoDto {
  embedding: number[];
}

/** One similarity-query hit (`rag.QueryResult`). */
export interface QueryResultDto {
  documentId: string;
  content: string;
  metadata: Record<string, string>;
  similarity: number;
  archetype: string;
  category: string;
  name: string;
}

/** One archetype+name group of a grouped collection view (`rag.ArchetypeGroup`). */
export interface ArchetypeGroupDto {
  archetype: string;
  name: string;
  documentCount: number;
  /** category → count. */
  categories: Record<string, number>;
  /** RFC3339 timestamp. */
  lastUpdated: string;
}

/** Grouped collection perspective (`rag.GroupedCollectionView`). */
export interface GroupedCollectionViewDto {
  collectionName: string;
  /** archetype → archetype groups. */
  groups: Record<string, ArchetypeGroupDto[]>;
  totalDocuments: number;
  /** Whether grouped views are supported for this collection. */
  supported: boolean;
}

/** `POST /api/entities/:id/rag/collections/:name/test-query` body. */
export interface TestQueryRequestDto {
  /** Must be non-empty (the engine requires it). */
  query: string;
  /** The engine defaults to 10 when ≤ 0. */
  limit: number;
  archetype?: string;
  category?: string;
}

/** `GET .../rag/collections` response. */
export interface RagCollectionsResponseDto {
  collections: CollectionInfoDto[];
}

/** `GET .../rag/collections/:name` response (info + statistics). */
export interface RagCollectionDetailResponseDto {
  info: CollectionInfoDto | null;
  stats: CollectionStatsDto | null;
}

/** `GET .../rag/collections/:name/documents` response (unpaginated). */
export interface RagDocumentsResponseDto {
  documents: DocumentInfoDto[];
  total: number;
}

/** `POST .../rag/collections/:name/test-query` response. */
export interface RagTestQueryResponseDto {
  query: string;
  results: QueryResultDto[];
}

/**
 * Plan-name aliases (`.current_work/tts-voice-ux/6-MemoryAndRagBrowser.md`).
 * The wire DTOs keep this file's `Dto` suffix convention; these aliases let
 * consumers use the plan's names verbatim.
 */
export type CollectionInfo = CollectionInfoDto;
export type CollectionStats = CollectionStatsDto;
export type DocumentInfo = DocumentInfoDto;
export type DocumentDetails = DocumentDetailsDto;
export type QueryResult = QueryResultDto;
export type GroupedCollectionView = GroupedCollectionViewDto;
export type TestQueryRequest = TestQueryRequestDto;

/**
 * A character profile as returned by `/api/character-profiles` (config DTO).
 *
 * 3-1b additive read fields: `is_favorite` (0/1 JSON number) and the row
 * timestamps are now populated on management reads.
 */
export interface CharacterProfileDto {
  id: string;
  name: string;
  description: string;
  personality: string;
  /** Optional gender option: female | male | non-binary | '' (unspecified). */
  gender?: string;
  scenario?: string;
  first_mes?: string;
  mes_example?: string;
  alternate_greetings?: string;
  post_history_instructions?: string;
  creator_notes?: string;
  creator?: string;
  character_version?: string;
  nickname?: string;
  tags?: string;
  group_only_greetings?: string;
  extensions?: string;
  assets?: string;
  card_provenance?: string;
  character_book?: string;
  voice_characteristics?: string;
  /**
   * Engine-derived vocal expressiveness level (`subdued|natural|expressive`,
   * blank ⇒ natural). READ-ONLY in the app: the engine derives it from
   * personality (owner decision) and marshals it on the profile read.
   */
  vocal_expressiveness?: string;
  base_prompt?: string;
  typing_speed_wpm?: number;
  audio_response_chance_percent?: number;
  vision_config_id?: string;
  lifecycle_config?: string;
  /** Additive read field (3-1b): 0/1 JSON number. */
  is_favorite?: number;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
}

/**
 * An entity config as returned by `/api/entities` (map value) / `/:id`.
 *
 * 3-1b additive read fields: the top-level raw `character_profile_id`, the row
 * timestamps and `rag_reindex_required` are now populated on management reads.
 */
export interface EntityConfigDto {
  character_profile: CharacterProfileDto;
  modules: Record<string, unknown>;
  lifecycle_config: string;
  alias: string;
  entity_type: string;
  is_muted: boolean;
  is_disabled: boolean;
  /** Additive read field (3-1b): the raw FK, alongside the nested profile. */
  character_profile_id?: string;
  rag_reindex_required?: boolean;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
}

export interface CharacterImageInfoDto {
  id: string;
  character_profile_id: string;
  mime_type: string;
  description: string;
  is_primary: boolean;
  display_order: number;
  /**
   * Contract 1.8.0 tri-state of the derived 512px preview:
   *  - `ready` — stored; `?variant=thumb` serves it.
   *  - `pending` — legacy row (`thumbnail_mime IS NULL`); the first
   *    `?variant=thumb` generates + persists it.
   *  - `unavailable` — generation failed/unsupported; the thumb route 404s.
   * Optional for older engines.
   */
  thumbnail_state?: 'ready' | 'pending' | 'unavailable';
  /**
   * Contract 1.8.0 legacy flag: exactly `thumbnail_state === 'ready'`.
   * Optional for older engines. Prefer {@link thumbnail_state}.
   */
  has_thumbnail?: boolean;
  created_at?: string;
  [key: string]: unknown;
}

/**
 * A user-defined character CATEGORY (`/api/character-categories`).
 *
 * Since engine plan step 5 ("path b") `character_categories` +
 * `character_category_members` are on the CHANGESET SYNC surface: the tables are
 * the shared source of truth for the phone, and these management routes are the
 * write path (the read path is this same list — the app has no local SQL
 * replica). `member_count` / `profile_ids` are repository PROJECTIONS on the
 * engine side, not columns: they make the chip count and the "Add to category"
 * checkbox list need ONE request. `deleted_at` is deliberately not on the wire
 * (the engine soft-deletes; a tombstone simply disappears from the list).
 */
export interface CharacterCategoryDto {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  /** Projection: how many profiles are members. */
  member_count?: number;
  /** Projection: the member profile ids (complete membership). */
  profile_ids?: string[] | null;
}

/** Bytes fetched from a character-image route (original or thumbnail). */
export interface CharacterImageBytesDto {
  /** Base64-encoded bytes (no `data:` prefix). */
  data: string;
  /**
   * The response `Content-Type` (e.g. `image/jpeg` for a thumbnail of an
   * `image/gif` original). Empty when the engine did not send one.
   */
  contentType: string;
}

/** Create/update body for `/api/entities/:id/emoji-actions` (snake_case). */
export interface EmojiActionWriteDto {
  id?: string;
  emoji_native: string;
  emotion_effect?: string | null;
  metabolism_vector?: string | null;
  substitution_text?: string | null;
  auto_generated?: boolean;
  is_default?: boolean;
}

/** PATCH body for `/api/messages/:id` (snake_case; at least one field). */
export interface MessagePatchDto {
  content?: string;
  is_pinned?: boolean;
  reactions_json?: string | null;
  is_edited?: boolean;
  edit_of_message_id?: string | null;
}

/** Persisted conversation settings row (`PUT /api/entities/:id/chat-settings/:participantKey`). */
export interface ChatSettingsDto {
  participant_key: string;
  entity_id: string | null;
  pinned: number;
  archived: number;
  reply_mode: 'instant' | 'realistic';
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** PUT body for `/api/entities/:id/chat-settings/:participantKey` (≥1 field). */
export interface ChatSettingsWriteDto {
  pinned?: boolean;
  archived?: boolean;
  reply_mode?: 'instant' | 'realistic';
}

// ── Provider accounts (provider-registry 3-2/5-1/6-1) ────────────────────
// The management API re-targeted from the per-type `provider_config_*` tables to
// the unified `provider_accounts` surface. `GET /api/providers` returns
// account-shaped rows grouped by type; `GET /api/providers/:id` returns the
// MERGED object (account + capability overlay, top-level `id`) when the account
// is referenced by a live module config, else the account-shaped row. Writes use
// `{type, account}` (create) / `{account}` (update).

/** One shared provider account (`provider_accounts` *Sync row, snake_case). */
export interface ProviderAccountDto {
  id: string;
  type: string;
  name: string;
  api_key: string;
  base_url: string;
  /** Typed account-level extras as a JSON string. */
  extra: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** Partial account write body (`POST /api/providers` `account`, `PUT` body). */
export interface ProviderAccountWriteDto {
  name?: string;
  api_key?: string;
  base_url?: string;
  /** Typed account-level extras (object or JSON string; engine tolerates both). */
  extra?: unknown;
}

export interface ProviderListResponseDto {
  /** Account-shaped rows grouped by provider type (types with no rows: `[]`). */
  providers: Record<string, ProviderAccountDto[]>;
}

export interface ProviderGetResponseDto {
  provider: string;
  config: unknown;
}

/** Response of the provider CRUD routes (`{provider, config}`). */
export interface ProviderWriteResponseDto {
  provider: string;
  config: unknown;
}

/**
 * One provider account reference in the `DELETE /api/providers/:id` 409 body
 * (`referencing_configs`) — the module configs that block a soft delete.
 */
export interface ReferencingConfigDto {
  module: string;
  name: string;
  id: string;
}

/** `DELETE /api/providers/:id` 409 body (`provider_in_use`). */
export interface ProviderInUseBodyDto {
  error: string;
  referencing_configs: ReferencingConfigDto[];
}

// ── Provider verify / models / capabilities (provider-registry 5-1/5-2/6-1) ─
// The R10 management surface. `POST /api/providers/verify` is a stateless
// credential check; `POST /api/providers/models` executes the provider's
// discovery recipe; `GET /api/providers/capabilities` serves the tier-2 catalog.

/** The verify state taxonomy (SYNTHESIS §1 — held across every provider type). */
export type ProviderVerifyState =
  | 'valid'
  | 'invalid'
  | 'throttled'
  | 'blocked'
  | 'scope_limited'
  | 'unreachable';

/** Shared body for the verify/models probe routes. */
export interface ProviderProbeRequestDto {
  type: string;
  api_key?: string;
  base_url?: string;
  /** Typed account-level extras (object or JSON string). */
  extra?: unknown;
  /** Model-filter selector for `/models` (the old POST /api/models behavior). */
  module?: string;
  /** Optional account id hint for the fingerprint write (`/models` only). */
  account_id?: string;
}

/**
 * `POST /api/providers/verify` result. HTTP 200 for every verdict (a non-valid
 * state is a legitimate result, not an HTTP error); 400 for a malformed body /
 * unusable config.
 */
export interface ProviderVerifyResultDto {
  state: ProviderVerifyState;
  detail?: string;
  /** Provider-specific extras for the UI (tier/quota/version/budgets/…). */
  payload?: Record<string, unknown>;
}

/**
 * A discovered model descriptor (`modules/common.ModelInfo`, plan §3.4). Only
 * `id` is mandatory; the richer fields are populated as the discovery tier
 * provides them (live > catalog > user override).
 */
export interface ModelInfoDto {
  id: string;
  label?: string;
  context?: number;
  output_limit?: number;
  modalities?: string[];
  capabilities?: string[];
  param_support?: string[];
  source?: 'live' | 'catalog' | string;
  provenance?: 'detected' | 'known' | 'assumed' | 'overridden' | string;
  /** Provider-specific extras (openrouter pricing, xai version, …). */
  meta?: Record<string, unknown>;
}

/** One entry of a voice's `verified_languages` array. */
export interface VoiceLanguageInfoDto {
  language?: string;
  model_id?: string;
  accent?: string;
  locale?: string;
  preview_url?: string;
}

/** An account-scoped voice descriptor (ElevenLabs; live-only, never catalogued). */
export interface VoiceInfoDto {
  voice_id: string;
  name: string;
  category?: string;
  description?: string;
  labels?: Record<string, string>;
  preview_url?: string;
  is_owner?: boolean;
  settings?: Record<string, unknown>;
  verified_languages?: VoiceLanguageInfoDto[];
}

/**
 * `POST /api/providers/models` response. A listing failure is reported as HTTP
 * 200 with an empty list + `error` (mirroring the retired route).
 */
export interface ProviderModelsResponseDto {
  models: ModelInfoDto[];
  /** Present only for providers exposing an account voice catalog (ElevenLabs). */
  voices?: VoiceInfoDto[];
  error?: string;
}

/**
 * One kind block of the engine's kinded `audio_tags` capability schema
 * (`config/audio_tags.go:AudioTagKindCapabilities`).
 *
 * `mode` is `none` | `closed` | `open`; `vocabulary` lists the kind's words
 * WITHOUT provider brackets (the engine wraps them with `syntax`). Absent kind
 * = mode `none`. Loose string types on purpose: the engine owns the enum and
 * the app folds unknown values to `none` (`modelCapabilities.ts`).
 */
export interface AudioTagKindDto {
  mode?: string;
  vocabulary?: string[];
}

/**
 * The kinded `audio_tags` block of a catalog model
 * (`config/audio_tags.go:AudioTagCapabilities`, `providers/catalog.go`).
 *
 * Present on the wire only for models the engine seeds tags for (Eleven v3/v4
 * open cues/tones/breaks; Chatterbox Turbo closed cues/tones). Absent block ⇒
 * every kind is `none` — never fabricate capabilities.
 */
export interface AudioTagCapabilitiesDto {
  /** Provider tag template (`[{}]`) the engine substitutes a cue into. */
  syntax?: string;
  cues?: AudioTagKindDto;
  tones?: AudioTagKindDto;
  breaks?: AudioTagKindDto;
}

/**
 * One model entry of the engine's tier-2 catalog
 * (`providers.<type>.models.<modelId>` — `providers/catalog.go:CatalogModel`).
 *
 * The catalog vocabulary is SEMANTIC: `capabilities` carries high-level tags
 * like `text_to_speech` / `speech_to_text`, not the app's module names.
 */
export interface CatalogModelDto {
  label?: string;
  family?: string;
  context?: number;
  output_limit?: number;
  modalities?: string[];
  capabilities?: string[];
  param_support?: string[];
  reasoning_effort?: string[];
  unsupported_params?: string[];
  /** Catalog freshness (`current` / `deprecated` / …). */
  status?: string;
  /** Entry provenance (`curated` / `tier2`). */
  source?: string;
  /** TTS capability tree (operation modes, voices, languages, …). */
  speech_options?: Record<string, unknown>;
  /**
   * Kinded audio-tag capability block (cues / tones / breaks ×
   * `none|closed|open`). Resolved by (provider type, model id) from THIS
   * tier-2 catalog — live discovery descriptors do not carry it.
   */
  audio_tags?: AudioTagCapabilitiesDto;
}

/**
 * One canonical→wire param mapping entry (`providers.<type>.wire.<param>`).
 * `route` is `native` (provider names the field directly), `extra` (folded into
 * the provider's extra params) or `drop` (canonical param the provider cannot
 * take — never forwarded).
 */
export interface ProviderCapabilityWireDto {
  wire: string;
  route: string;
}

/** One editable field of an account-less provider (e.g. the local VAD). */
export interface ProviderCapabilityFieldDto {
  type: string;
  default: unknown;
  min?: number;
  max?: number;
}

/** One provider's slice of the tier-2 capability payload. */
export interface ProviderCapabilitySliceDto {
  /** Canonical param → provider wire field. */
  wire?: Record<string, ProviderCapabilityWireDto>;
  strict?: boolean;
  strict_allowed?: string[];
  temperature_max?: number;
  /** Model catalog keyed by model id (a MAP, not an array). */
  models?: Record<string, CatalogModelDto>;
  /** Module slot an account-less provider serves (e.g. `vad` for `local`). */
  slot?: string;
  /** True when the provider needs the downloaded local speech model. */
  requires_speech_model?: boolean;
  /** Editable settings and their defaults/ranges for an account-less provider. */
  fields?: Record<string, ProviderCapabilityFieldDto>;
}

/**
 * `GET /api/providers/capabilities` response (tier-2 catalog, phase 5-2).
 *
 * `providers` is the engine's REAL payload shape
 * (`providers/catalog.go:CapabilitiesPayload`): per-provider slices with the
 * model MAP, the wire param map, strictness and the temperature ceiling. The
 * legacy `catalog` / `param_mapping` fields are retained for older engines and
 * older fixtures; new consumers prefer `providers`.
 */
export interface ProviderCapabilitiesDto {
  /** Snapshot metadata (source/license/date/hashes/generator). */
  meta?: {
    source?: string;
    license?: string;
    license_notice?: string;
    snapshot_date?: string;
    snapshot_etag?: string;
    snapshot_sha256?: string;
    generator?: string;
    [key: string]: unknown;
  };
  providers?: Record<string, ProviderCapabilitySliceDto>;
  /** LEGACY pre-`providers` shape: model lists keyed by provider type. */
  catalog?: Record<string, ModelInfoDto[]>;
  /** LEGACY pre-`providers` shape: per-provider param mapping. */
  param_mapping?: Record<string, Record<string, string>>;
  [key: string]: unknown;
}

// ── Local speech model (local Silero VAD, contract 1.23.0) ──────────────

/** One local speech model status payload (`GET/POST /api/models/vad*`). */
export interface VadModelStatusDto {
  status: 'absent' | 'downloading' | 'ready' | 'failed' | string;
  version?: string;
  size?: number;
  sha256?: string;
  /** Failure reason when `status === 'failed'`. */
  error?: string;
}

// ── Sampling presets (provider-registry 2-2) ─────────────────────────────
// The engine's existing preset system (YAML presets, boot-time cache,
// server-side application via `sampling_preset_name`). Wire shapes mirror
// `management/routes_presets.go` EXACTLY: `PresetListItem` / `PresetListResponse`
// and `PresetDetailResponse`. Per plan §11 A3 a preset supplies DEFAULTS; the
// config's explicit local values override it engine-side.

/** One preset summary row (`GET /api/presets` → `presets[]`). */
export interface PresetListItemDto {
  name: string;
  /** Origin bucket (`bundled` / `user`, engine-defined string). */
  source: string;
  /** Number of parameters the preset overrides (`param_count`). */
  param_count: number;
  /** `omitempty` — absent when the preset carries no description. */
  description?: string;
}

export interface PresetListResponseDto {
  presets: PresetListItemDto[];
}

/** `GET /api/presets/:name` — the preset detail INCLUDING its override map. */
export interface PresetDetailResponseDto {
  name: string;
  source: string;
  description?: string;
  /** The override values the preset supplies (`params`). */
  params: Record<string, unknown>;
}

/** `POST /api/presets` response (`201 Created`). */
export interface PresetSaveResponseDto {
  name: string;
  status: string;
}

/** `DELETE /api/presets/:name` response (`200 OK`). */
export interface PresetDeleteResponseDto {
  name: string;
  status: string;
}

// ── Voice configurations, speaker embedding & direct TTS (Phase 2-4 / 3-5) ──
// The engine exposes named voice profiles at `/api/voices` for the providers
// with server-side voice config files (`soulvoice` / `soulbitscloud`). Shapes
// are intentionally loose: the engine's `config.VoiceConfig` carries
// provider-specific keys the app round-trips opaquely.

/** One named voice configuration (`GET /api/voices` row). */
export interface VoiceConfigDto {
  name: string;
  description?: string;
  /** The provider-specific voice config payload. */
  config?: Record<string, unknown>;
  [key: string]: unknown;
}

/** `GET /api/voices` response. */
export interface VoiceConfigListResponseDto {
  voices: VoiceConfigDto[];
}

/** `POST /api/module-configs/tts/embed-speaker` body. */
export interface SpeakerEmbeddingRequestDto {
  provider?: string;
  provider_account_id?: string | null;
  model?: string;
  capability_json?: Record<string, unknown> | string;
  /** Base64-encoded reference audio (raw base64 or data URI). */
  input_audio?: string;
  audio?: string;
  [key: string]: unknown;
}

/** `POST /api/module-configs/tts/embed-speaker` response. */
export interface SpeakerEmbeddingResponseDto {
  status?: string;
  /** Base64-encoded speaker embedding vector (float32 little-endian array). */
  data: string;
  [key: string]: unknown;
}

/** `POST /api/module-configs/tts/test-speech` body (stateless synthesis). */
export interface TtsSpeechTestRequestDto {
  text: string;
  provider?: string;
  provider_account_id?: string | null;
  model?: string;
  capability_json?: Record<string, unknown> | string;
  voice_config_file?: string;
  format?: string;
  [key: string]: unknown;
}

/** `POST /api/module-configs/tts/test-speech` response. */
export interface TtsSpeechTestResponseDto {
  status?: string;
  /** Base64-encoded synthesized audio returned by `/api/module-configs/tts/test-speech`. */
  audio_base64?: string;
  /** Fallback alias if returned as `data` or `audio`. */
  data?: string;
  audio?: string;
  format?: string;
  /** The text the engine actually synthesized (user input echo). */
  input_text?: string;
  /**
   * The EXACT provider-bound string (the engine's `*asterisks*` → `[brackets]`
   * translation, `strings.Join(pieces, " ")`). Display-only: never persist it
   * into chat text.
   */
  text?: string;
  [key: string]: unknown;
}

/** `POST /api/providers/elevenlabs/voices/clone` body (Instant Voice Cloning). */
export interface ElevenLabsVoiceCloneRequestDto {
  name: string;
  description?: string;
  /** Base64-encoded reference samples (1–3). */
  audio_files: string[];
  filenames?: string[];
  remove_background_noise?: boolean;
  provider_account_id?: string | null;
  [key: string]: unknown;
}

/** `POST /api/providers/elevenlabs/voices/clone` response. */
export interface ElevenLabsVoiceCloneResponseDto {
  status?: string;
  data?: {
    voice_id: string;
    requires_verification?: boolean;
    [key: string]: unknown;
  };
  voice_id?: string;
  [key: string]: unknown;
}

/** `POST /api/providers/elevenlabs/voices/design` body (Voice Design). */
export interface ElevenLabsVoiceDesignRequestDto {
  action?: 'preview' | 'save';
  voice_name?: string;
  voice_description?: string;
  /** The preview voice id returned by `create-previews`. */
  generated_voice_id?: string;
  /** Design sample text. */
  text?: string;
  auto_generate_text?: boolean;
  loudness?: number;
  quality?: number;
  guidance_scale?: number;
  seed?: number;
  provider_account_id?: string | null;
  [key: string]: unknown;
}

/** `POST /api/providers/elevenlabs/voices/design` response. */
export interface ElevenLabsVoiceDesignResponseDto {
  status?: string;
  data?: {
    voice_id?: string;
    name?: string;
    previews?: Array<{
      generated_voice_id: string;
      audio_base_64: string;
      media_type?: string;
      duration_secs?: number;
      [key: string]: unknown;
    }>;
    [key: string]: unknown;
  };
  voice_id?: string;
  previews?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

/** One entity's aggregated social stats (`GET /api/stats/characters`). */
export interface CharacterStatDto {
  likes: number;
  chats: number;
}

export interface CharacterStatsResponseDto {
  stats: Record<string, CharacterStatDto>;
}

/**
 * `POST/PUT /api/module-configs/:module` body. Canonical 3-2 shape is FLAT:
 * `{name, provider, provider_account_id, capability_json, …module fields}` (stt
 * carries two slots under `transcription`/`vad`). The legacy `{name, config}`
 * envelope is still accepted engine-side until 6-3, but the app sends the flat
 * shape. Index signature carries the per-module scalar fields.
 */
export interface ModuleConfigWriteDto {
  name: string;
  provider?: string;
  provider_account_id?: string | null;
  capability_json?: unknown;
  [key: string]: unknown;
}

/** `GET /public/appversion` response (mirrors the engine's `constants.AppVersion`). */
export interface AppVersionDto {
  appVersion: string;
}

// ── Engine logs (plan 7-11) ──────────────────────────────────────────────
// The embedded engine's Dev-Tools log surface, now reachable with the loopback
// token (the handlers moved onto the app-facing /api group; paths unchanged).
// Wire shapes mirror the engine's `logging.LogEntry` / `logging.LogFilter` /
// `logging.LogLevelConfig` EXACTLY — note the log entry is camelCase
// (`entityId`/`isPrompt`/`promptType`), unlike the snake_case data-layer DTOs.

/** One ring-buffer log entry (`logging.LogEntry`). */
export interface EngineLogEntryDto {
  id: number;
  timestamp: string;
  level: string;
  component: string;
  entityId: string;
  subSystem?: string;
  message: string;
  /** Structured fields attached to the entry (`omitempty`). */
  data?: Record<string, unknown> | null;
  isPrompt: boolean;
  promptType?: string;
  promptSummary?: string;
}

/** Filter set for `GET /api/development/logs` (query params). */
export interface EngineLogQuery {
  component?: string;
  entityId?: string;
  minLevel?: string;
  search?: string;
  /** RFC3339 timestamp; only entries after this time. */
  since?: string;
  limit?: number;
  offset?: number;
  /** `true` = only prompts, `false` = exclude prompts, omitted = all. */
  isPrompt?: boolean;
  promptType?: string;
}

/** `GET /api/development/logs` response envelope. */
export interface EngineLogsResponseDto {
  entries: EngineLogEntryDto[];
  count: number;
  offset: number;
  limit: number;
}

/** `GET/PUT /api/development/logs/level` (`logging.LogLevelConfig`). */
export interface EngineLogLevelConfigDto {
  defaultLevel: string;
  componentLevels: Record<string, string>;
  promptVerbosity: string;
}

// ── Sync client (task 3-5) ───────────────────────────────────────────────
// The engine's changeset-v1 desktop↔phone sync role, driven live over
// `/api/sync/client*` (loopback-authed). Wire shapes are exactly the engine's
// snake_case JSON.

/** The observable client states (`state` in the status object). */
export type SyncClientState =
  | 'idle'
  | 'pairing'
  | 'connecting'
  | 'pending_approval'
  | 'rejected'
  | 'syncing'
  | 'promoted'
  | 'backoff'
  | 'stopped'
  | 'auth_needed'
  | 'quota_exceeded';

/** The sync transport (plan 7-2). `lan` = direct 2-4 dial; `relay` = cloud relay. */
export type SyncClientTransport = 'lan' | 'relay';

/** The sync-group membership state (plan 7-2). */
export type SyncGroupState = 'uninitialized' | 'member' | 'key_pending';

/** The observable relay-connection state (plan 7-2; `relay` in the status). */
export interface RelayStatusDto {
  connected: boolean;
  auth_needed: boolean;
  last_seq: number;
  last_seq_age_ms: number;
  acked_seq: number;
  buffered_frames: number;
  buffered_bytes: number;
  cap: number;
  overflow: boolean;
  rejected_frames: number;
  decrypt_failures: number;
  /**
   * Tier sync-buffer quota in MB from the relay welcome (plan 7-6).
   * `0` = unlimited.
   */
  sync_buffer_mb: number;
  /** Tier device cap for the sync group from the relay welcome (plan 7-6). `0` = unlimited. */
  sync_devices: number;
  /** Tier hosted-backup storage quota in MB from the relay welcome (plan 7-6). `0` = unlimited. */
  backup_storage_mb: number;
}

/** The persisted sync-client config block (status.config). */
export interface SyncClientConfigDto {
  enabled: boolean;
  transport: SyncClientTransport;
  peer_address: string;
  peer_wss_address: string;
  security_mode: string;
  relay_url: string;
  relay_token: string;
  device_id: string;
  dataset_id: string;
  group_join_pending: boolean;
  device_name: string;
  device_type: string;
  device_platform: string;
  /**
   * The persisted TOFU pin for the peer's WSS certificate (plan 7-15),
   * canonical `sha256:AB:CD:…`. Echoed on reads; enforced fail-closed on WSS
   * dials when set. The write-only `lan_pairing_secret` is never echoed.
   */
  peer_fingerprint?: string;
}

/** `GET /api/sync/client/status` response. */
export interface SyncClientStatusDto {
  enabled: boolean;
  state: SyncClientState;
  last_error: string | null;
  local_authoritative: boolean;
  baseline_path: string | null;
  dataset_id: string;
  pending_writes: number;
  /** The sync-group membership state (plan 7-2). */
  sync_group: SyncGroupState;
  /** The portal-triggered rotation-pending flag the app relays to the engine. */
  rotation_required: boolean;
  /**
   * Where cognition runs for this engine's dataset (plan 7-8): `'local'` when
   * this engine holds write authority, else the authority device id, else null.
   */
  cognition_authority: string | null;
  /** True when local narration is paused because the authority lease expired (plan 7-8). */
  narration_paused: boolean;
  /** Relay-connection observability; null in LAN mode. */
  relay: RelayStatusDto | null;
  /**
   * True when the relay transport is enabled without a sync-group key and no
   * live relay client (contract 1.9.0, 2026-10-22 incident fix): the engine is
   * WAITING for the group key another device must escrow into the account —
   * a truthful "waiting for sync key" state. OPTIONAL for graceful
   * degradation against older engines (absent = false; the app falls back to
   * the `sync_group` state).
   */
  awaiting_group_key?: boolean;
  config: SyncClientConfigDto;
}

/**
 * `PUT /api/sync/client` body — any subset (≥1 field). `pairing_token` is
 * TRANSIENT: applied in-memory for the next relay connect only, never persisted.
 */
export interface SyncClientConfigPatchDto {
  enabled?: boolean;
  transport?: SyncClientTransport;
  peer_address?: string;
  peer_wss_address?: string;
  security_mode?: string;
  relay_url?: string;
  relay_token?: string;
  device_id?: string;
  dataset_id?: string;
  group_join_pending?: boolean;
  device_name?: string;
  device_type?: string;
  device_platform?: string;
  /**
   * TOFU pin for the peer WSS certificate (`sha256:AB:CD:…`); when set, WSS
   * dials verify the fingerprint and fail closed on mismatch (plan 7-15).
   */
  peer_fingerprint?: string;
  /**
   * Single-use LAN pairing secret presented in the device-approval handshake
   * (plan 7-15). WRITE-ONLY + transient: never persisted and never echoed in
   * the status config.
   */
  lan_pairing_secret?: string;
  /** One-time relay pairing credential presented on the next connect (transient). */
  pairing_token?: string;
}

// ── Sync-group key lifecycle (plan 7-2, consumed by 7-3) ────────────────
// Loopback-authed `/api/sync/group/*`. `group_key_base64` is the RAW group key
// and is returned ONLY by the mutating routes (init/import/rotate) so the app
// can wrap + escrow it; key-status never returns it.

/** `GET /api/sync/group/key-status` + the mutating routes' response. */
export interface SyncGroupKeyStatusDto {
  state: SyncGroupState;
  has_key: boolean;
  /** Non-secret sha256 identifier of the current key. */
  fingerprint?: string;
  rotation_required: boolean;
  /** RAW group key (init/import/rotate responses only). */
  group_key_base64?: string;
  /** True after a rotate — prior frames are unreadable and the engines re-baseline. */
  baseline_required?: boolean;
  created?: boolean;
  imported?: boolean;
  rotated?: boolean;
}

// ── QR pairing mint + desktop cloud identity (plan 7-15, contract 1.5.0) ─
// Desktop-first surfaces on the same management API. The phone consumes the LAN
// pairing payload (parser v2) and the enrollment block; the cloud pairing payload
// keeps the portal shape. All admin-key authed like the rest of `/api/sync/*`.

/** `GET /api/cloud/account` (plan 7-15 E2). NEVER carries a token. */
export interface CloudAccountStatusDto {
  signed_in: boolean;
  /** Masked signed-in identifier (`u***@example.com`); empty when signed out. */
  account_hint: string;
  /** The full signed-in email; omitted when signed out. */
  email?: string;
  /** The stable desktop device id. */
  device_id?: string;
  device_authorized: boolean;
  device_authorization_pending: boolean;
}

/**
 * `POST /api/cloud/signin/start` → the portal connect URL the frontend opens
 * (plan 7-15 E2; E2b reworked desktop sign-in to a portal-connect + loopback flow,
 * so `url` is the Soulbits portal `/connect` page rather than a provider consent
 * URL).
 */
export interface CloudSignInStartDto {
  url: string;
}

// ── Backup & restore (plan 2-6) ──────────────────────────────────────────
// The engine stages/snapshots and moves bytes to the caller-supplied target;
// W1 account escrow is the app's own call (see services/backup).

/**
 * The backup conflict policy for `POST /api/backup/artifact` (owner ruling
 * 2026-10-17, generation guard). `hold` (the default) refuses to overwrite a
 * cloud manifest another device wrote and returns a `held` result instead;
 * `overwrite` is the explicit user "push mine" decision.
 */
export type BackupConflictPolicy = 'hold' | 'overwrite';

/** A target descriptor (engine BackupTarget selection + auth material). */
export interface BackupTargetDescriptor {
  type: string;
  destDir?: string;
  baseUrl?: string;
  username?: string;
  password?: string;
  accessToken?: string;
  inboxDir?: string;
  /** The hosted target's backup slot id (plan 7-5; `soulbits-cloud` only). */
  device?: string;
}

/** One content-addressed object reference in the manifest. */
export interface BackupObjectRefDto {
  key: string;
  plainSha256: string;
  objectSha256: string;
  plainSize: number;
  objectSize: number;
  kind: string;
  name?: string;
}

/** A DEK wrap entry (W1/W2 informational; W3/W4 carry wrapped bytes). */
export interface BackupWrapEntryDto {
  kind: string;
  nonce?: string;
  wrapped?: string;
  hint?: string;
}

/** The artifact manifest (the single commit point). */
export interface BackupManifestDto {
  formatVersion: number;
  engineSchemaVersion: number;
  createdAt: string;
  deviceLabel: string;
  targetAccount?: string;
  dataVersion: string;
  generation: number;
  baseline: BackupObjectRefDto;
  sideObjects: BackupObjectRefDto[] | null;
  aead: { algo: string; nonceSize: number };
  wraps: BackupWrapEntryDto[] | null;
}

/**
 * The engine's generation-guard "held" result (owner ruling 2026-10-17): the
 * cloud manifest belongs to a different generation, so the engine uploaded
 * NOTHING. Present on `BackupCreateResponseDto.held` on a held run (HTTP 200,
 * `skipped: false`). The app persists this as a pending conflict and surfaces
 * the modal.
 */
export interface BackupHeldDto {
  /** The generation the cloud manifest currently holds (the other device's). */
  remoteGeneration: number;
  /** The data version the cloud manifest currently holds. */
  remoteDataVersion: string;
  /** A human label for the device that wrote the cloud manifest. */
  remoteDeviceLabel?: string;
  /** When that device synced (RFC3339). */
  remoteSyncedAt?: string;
  /** The sync-group fingerprint of the cloud manifest (empty when none). */
  remoteSyncGroupFingerprint?: string;
}

export interface BackupCreateResponseDto {
  skipped: boolean;
  recoveryCode: string;
  recoveryCodeIsNew: boolean;
  dataVersion: string;
  uploadedObjects: number;
  dedupedObjects: number;
  totalBytes: number;
  manifest: BackupManifestDto;
  /**
   * Present when the generation guard HELD the backup: another device wrote the
   * cloud manifest, nothing was uploaded, and the user must resolve it.
   */
  held?: BackupHeldDto;
}

export interface BackupRestoreResponseDto {
  unwrapKind: string;
  dataVersion: string;
  schemaVersion: number;
  sideObjects: number;
  dbRows: number;
  dataDir: string;
  dbPath: string;
  manifest: BackupManifestDto;
}

export interface BackupKeyResponseDto {
  recoveryCode: string;
  dekBase64: string;
  /**
   * Canonical aliases (owner ruling 2026-10-17): the shared-account escrow
   * payload is built from both the DEK and the recovery code. `dekBase64` /
   * `recoveryCode` are kept for backward compatibility.
   */
  dek?: string;
  code?: string;
}

/** Result of `POST /api/backup/key/adopt` (shared-account DEK adoption). */
export interface BackupAdoptResponseDto {
  /** True when a (different) account key replaced the local lineage key. */
  adopted: boolean;
  /** True when the engine minted a fresh code and the caller must re-escrow. */
  reEscrowNeeded: boolean;
  /** Mirrors reEscrowNeeded: a fresh code was generated. */
  codeGenerated: boolean;
}

export interface BackupTargetStatusDto {
  available: boolean;
  account?: string;
  detail?: string;
}

export interface BackupTargetInfoDto {
  type: string;
  label: string;
  v1: boolean;
  note?: string;
}

// ── Avatar (avatar feature 1-3/1-4; contract 1.13.0/1.14.0) ──────────────

/**
 * One appearance binding (`database/models.CharacterAppearanceSync`), as the
 * avatar snapshot/CRUD routes serve it.
 */
export interface AvatarAppearanceDto {
  id: string;
  character_profile_id: string;
  library_item_id: string;
  label: string;
  gating_text: string;
  visibility: string;
  /** JSON-encoded string array; the literal `"null"` = every profile key. */
  expression_keys_json: string;
  /** JSON-encoded string array; the literal `"null"` = every profile key. */
  stance_keys_json: string;
  /** JSON array of garment library item ids switched off (`[]` = all on). */
  garments_off_json?: string;
  /** `0`/`1` (the wire pins the JSON-number convention). */
  is_active: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** One garment listed on a snapshot appearance (form B, outfit order). */
export interface AvatarStateGarmentDto {
  library_item_id: string;
  name: string;
}

/**
 * One snapshot appearance: the binding wire twin plus the outfit-row fields
 * and the form B garment split (engine phase 8-1).
 */
export interface AvatarStateAppearanceDto extends AvatarAppearanceDto {
  outfit_row_id?: string | null;
  outfit_id?: string | null;
  set_id?: string | null;
  stance_looks?: Record<string, string>;
  nsfw?: boolean;
  disabled?: boolean;
  /** The outfit's garments in order (all of them, on and off). */
  garments?: AvatarStateGarmentDto[];
  /** Library item ids of the garments currently switched off. */
  garments_off?: string[];
}

/** One registered presence inside `expression_set_ref`. */
export interface AvatarPresenceSummaryDto {
  plugin_id: string;
  expressions: number;
  stances: number;
}

/** The vocabulary the snapshot expression was validated against. */
export interface AvatarExpressionSetRefDto {
  set: string;
  plugin_id?: string;
  registry: boolean;
  presences: AvatarPresenceSummaryDto[];
}

/**
 * `GET /api/avatar/entities/:id/state` — the stage snapshot / replay source
 * (`management/routes_avatar_state.go`). `current_expression` is the engine-side
 * anchor in the extended `AI_EXPRESSION_UPDATE` shape (null = neutral).
 */
export interface AvatarStateDto {
  entity_id: string;
  current_expression: Record<string, unknown> | null;
  active_appearance: AvatarStateAppearanceDto | null;
  available_appearances: AvatarStateAppearanceDto[];
  expression_set_ref: AvatarExpressionSetRefDto;
}

/** One library item (`AvatarLibraryItem`) — a device-wide avatar design. */
export interface AvatarLibraryItemDto {
  id: string;
  name: string;
  /** Optional plain-text description (phase 8-6; omitted when empty). */
  description?: string;
  variant: string;
  /** JSON-encoded authored manifest. */
  manifest_json: string;
  /** JSON-encoded provenance blob (import source, author, bundle sha). */
  provenance_json: string;
  poster_asset_id: string | null;
  thumb_asset_id: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** `GET /api/avatar/library` — page of library items. */
export interface AvatarLibraryPageDto {
  items: AvatarLibraryItemDto[];
}

/** One row of the multipart asset-import result (`AvatarImportResponse`). */
export interface AvatarAssetImportResultDto {
  asset: {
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
  };
  filename: string;
  usable: boolean;
  warnings: string[];
  flags: Record<string, unknown>;
}

/** `POST /api/avatar/library/:id/assets` — per-file import results. */
export interface AvatarImportResultDto {
  results: AvatarAssetImportResultDto[];
  poster_asset_id?: string | null;
  thumb_asset_id?: string | null;
}

/** `POST /api/avatar/library/install-bundle` — idempotent `.sba` install. */
export interface AvatarBundleInstallResultDto {
  item: AvatarLibraryItemDto;
  already_installed: boolean;
  bundle_sha256: string;
  assets_imported: number;
  assets_reused: number;
  warnings: string[];
}

/** One asset row inside a resolved manifest (`AvatarAssetLink`). */export interface AvatarManifestAssetDto {
  id: string;
  kind?: string;
  mime?: string;
  width?: number | null;
  height?: number | null;
  duration_ms?: number | null;
  byte_size?: number;
  content_sha256?: string;
  url?: string;
  poster_url?: string;
  thumb_url?: string;
  usable?: boolean;
  flags?: Record<string, unknown>;
  reject_reasons?: string[];
  warnings?: string[];
  [key: string]: unknown;
}

/** `GET /api/avatar/library/:id/manifest` — the resolved variant manifest. */
export interface AvatarManifestDto {
  library_item_id: string;
  name?: string;
  /** Optional plain-text description (phase 8-6; omitted when empty). */
  description?: string;
  variant: string;
  manifest?: unknown;
  provenance?: Record<string, unknown>;
  poster_asset_id?: string;
  thumb_asset_id?: string;
  assets?: AvatarManifestAssetDto[];
  [key: string]: unknown;
}

/** `GET /api/avatar/entities/:id/expression-set` (REST fallback for the preload). */
export interface AvatarExpressionSetDto {
  entity_id: string;
  plugin_id: string;
  effective_set: {
    expressions: Array<{ key: string; description?: string; source?: string; plugin_id?: string }>;
    stances: Array<{ key: string; description?: string; source?: string; plugin_id?: string }>;
  };
  merge_note: string[] | null;
}

/** `emotion.RelationshipMeters` — compute-on-read bond projection. */
export interface AvatarRelationshipMetersDto {
  interactions_count: number;
  voice_minutes: number;
  active_days: number;
  messages_count: number;
  trust: number;
  affection: number;
  missing: number;
  missing_elapsed_days: number;
}

/** `relationshipsRepo.Achievements` on the relationship wire. */
export interface AvatarRelationshipAchievementsDto {
  appearance_unlocks: string[];
  milestones: string[];
}

/**
 * `GET /api/avatar/entities/:id/relationships/:partnerId` — the Bond card
 * projection (phase 8-5). `effective_baselines` is additive/optional: older
 * engines omit it, in which case the meters are shown as served (raw).
 */
export interface AvatarRelationshipDto {
  entity_id: string;
  partner_id: string;
  has_history: boolean;
  /** Permanently unlocked design (library item) ids for THIS partner only. */
  unlocks: string[];
  /** Designs the partner may wear; additive and omitted until the engine ships it. */
  available_designs?: string[];
  /** Highest satisfied tier preset, or "" when none; recomputed on read. */
  tier_badge: string;
  meters: AvatarRelationshipMetersDto;
  achievements: AvatarRelationshipAchievementsDto;
  first_interaction_at?: string;
  last_interaction_at?: string;
  live?: Record<string, number>;
  baselines?: Record<string, number>;
  effective_baselines?: Record<string, number>;
}

// ── Query helpers ────────────────────────────────────────────────────────

export type QueryValue = string | number | boolean | null | undefined;

export function buildQuery(params: Record<string, QueryValue>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

/** Minimal fetch surface the client needs (injectable for tests). */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

// ── Client ───────────────────────────────────────────────────────────────

export class EngineApiClient {
  private readonly getConnection: () => EngineConnection;
  private fetchImpl: FetchLike;
  private adminApiKey = '';

  constructor(
    getConnection: () => EngineConnection = requireEngineConnection,
    fetchImpl: FetchLike = (typeof fetch !== 'undefined' ? fetch : (undefined as unknown as FetchLike)),
  ) {
    this.getConnection = getConnection;
    this.fetchImpl = fetchImpl;
  }

  /** Configure the `X-Admin-API-Key` fallback (desktop/non-loopback binds). */
  setAdminApiKey(key: string): void {
    this.adminApiKey = key;
  }

  /** Replace the fetch implementation (test seam). */
  setFetchImpl(fetchImpl: FetchLike): void {
    this.fetchImpl = fetchImpl;
  }

  private authHeaders(connection: EngineConnection): Record<string, string> {
    if (connection.token) {
      return { 'X-Loopback-Token': connection.token };
    }
    if (this.adminApiKey) {
      return { 'X-Admin-API-Key': this.adminApiKey };
    }
    return {};
  }

  private url(connection: EngineConnection, path: string): string {
    return `${connection.adminBaseUrl}${path}`;
  }

  private async request(
    path: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const connection = this.getConnection();
    const url = this.url(connection, path);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...this.authHeaders(connection),
      ...((init.headers as Record<string, string>) ?? {}),
    };
    let response: Response;
    try {
      response = await this.fetchImpl(url, { ...init, headers });
    } catch (e) {
      throw new EngineApiError(
        `Engine request failed: ${path} (${(e as Error)?.message ?? e})`,
        0,
        path,
      );
    }
    if (!response.ok) {
      const body = await safeJson(response);
      const message =
        (body && typeof body === 'object' && 'error' in body
          ? String((body as { error: unknown }).error)
          : '') || `Engine request failed (${response.status})`;
      throw new EngineApiError(message, response.status, path, body);
    }
    return response;
  }

  private async getJson<T>(path: string): Promise<T> {
    const response = await this.request(path);
    return (await response.json()) as T;
  }

  private async sendJson<T>(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const response = await this.request(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  // ── Entity conversation reads (3-1b consolidated) ──────────────────────

  /**
   * GLOBAL inbox: every conversation across ALL companions in one call
   * (`GET /api/entities/chat-list`, task 02-1). Rows are ordered pinned DESC,
   * last-message time DESC (message-less last) by the engine — clients must not
   * re-sort. Archived threads come back in a separate bounded `archived` array
   * when `includeArchived` is set.
   *
   * `povEntityId` pivots the dedupe (and the unread count) on that entity —
   * the screen passes the impersonated persona. Omit it for the historic
   * companion-pivoted behaviour.
   *
   * This is the ONLY inbox route: the per-entity chat-list route is gone, so a
   * 404 is a real contract failure (mapped to
   * {@link EngineApiUnsupportedError} by the repository).
   */
  globalChatList(
    opts: {
      povEntityId?: string;
      limit?: number;
      offset?: number;
      includeArchived?: boolean;
    } = {},
  ): Promise<GlobalChatListResponseDto> {
    const q = buildQuery({
      pov_entity_id: opts.povEntityId,
      limit: opts.limit,
      offset: opts.offset,
      include_archived: opts.includeArchived ? 1 : undefined,
    });
    return this.getJson<GlobalChatListResponseDto>(`/api/entities/chat-list${q}`);
  }

  /**
   * Paginated, blob-free, chronological message window. The participant key is
   * a PATH SEGMENT (a `+` must be encoded `%2B`; `encodeURIComponent` does this);
   * `before` is the OPAQUE `next_cursor` from the previous page.
   */
  entityMessages(
    entityId: string,
    participantKey: string,
    opts: { limit?: number; before?: string } = {},
  ): Promise<MessagesResponseDto> {
    const q = buildQuery({ limit: opts.limit, before: opts.before });
    return this.getJson<MessagesResponseDto>(
      `/api/entities/${encodeURIComponent(entityId)}/conversations/${encodeURIComponent(
        participantKey,
      )}/messages${q}`,
    );
  }

  entityInteractions(
    entityId: string,
    filters: {
      presence_type?: string;
      scope?: string;
      status?: string;
      participant_key?: string;
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<InteractionsResponseDto> {
    const q = buildQuery(filters);
    return this.getJson<InteractionsResponseDto>(
      `/api/entities/${encodeURIComponent(entityId)}/interactions${q}`,
    );
  }

  entityEmojiActions(entityId: string): Promise<EmojiActionsResponseDto> {
    return this.getJson<EmojiActionsResponseDto>(
      `/api/entities/${encodeURIComponent(entityId)}/emoji-actions`,
    );
  }

  entityEmotion(entityId: string): Promise<EmotionResponseDto> {
    return this.getJson<EmotionResponseDto>(
      `/api/entities/${encodeURIComponent(entityId)}/emotion`,
    );
  }

  entityMemories(
    entityId: string,
    opts: { limit?: number; offset?: number } = {},
  ): Promise<MemoriesResponseDto> {
    const q = buildQuery({ limit: opts.limit, offset: opts.offset });
    return this.getJson<MemoriesResponseDto>(
      `/api/entities/${encodeURIComponent(entityId)}/memories${q}`,
    );
  }

  // ── Entity RAG collections (read-only browser + similarity test) ────────
  // Routes: `management/server.go:648-678`; wire shapes are camelCase
  // (`modules/rag/base.go:145-246`). No write paths here — the browser's v1
  // scope is read + test-query (editing is deferred).

  /** List an entity's RAG collections (`GET .../rag/collections`). */
  entityRagCollections(entityId: string): Promise<RagCollectionsResponseDto> {
    return this.getJson<RagCollectionsResponseDto>(
      `/api/entities/${encodeURIComponent(entityId)}/rag/collections`,
    );
  }

  /** Collection info + statistics (`GET .../rag/collections/:name`). */
  entityRagCollection(
    entityId: string,
    collectionName: string,
  ): Promise<RagCollectionDetailResponseDto> {
    return this.getJson<RagCollectionDetailResponseDto>(
      `/api/entities/${encodeURIComponent(entityId)}/rag/collections/${encodeURIComponent(
        collectionName,
      )}`,
    );
  }

  /**
   * Every document of a collection (`GET .../rag/collections/:name/documents`).
   * The engine returns the FULL list (`total` = `len(documents)`), so no
   * pagination parameters exist.
   */
  entityRagDocuments(
    entityId: string,
    collectionName: string,
    filters: { archetype?: string; category?: string } = {},
  ): Promise<RagDocumentsResponseDto> {
    const q = buildQuery({
      archetype: filters.archetype,
      category: filters.category,
    });
    return this.getJson<RagDocumentsResponseDto>(
      `/api/entities/${encodeURIComponent(entityId)}/rag/collections/${encodeURIComponent(
        collectionName,
      )}/documents${q}`,
    );
  }

  /** One document with its embedding vector (`GET .../documents/:docId`). */
  entityRagDocument(
    entityId: string,
    collectionName: string,
    documentId: string,
  ): Promise<DocumentDetailsDto> {
    return this.getJson<DocumentDetailsDto>(
      `/api/entities/${encodeURIComponent(entityId)}/rag/collections/${encodeURIComponent(
        collectionName,
      )}/documents/${encodeURIComponent(documentId)}`,
    );
  }

  /** Grouped archetype/name view (`GET .../rag/collections/:name/groups`). */
  entityRagGroups(
    entityId: string,
    collectionName: string,
  ): Promise<GroupedCollectionViewDto> {
    return this.getJson<GroupedCollectionViewDto>(
      `/api/entities/${encodeURIComponent(entityId)}/rag/collections/${encodeURIComponent(
        collectionName,
      )}/groups`,
    );
  }

  /** Similarity test query (`POST .../rag/collections/:name/test-query`). */
  entityRagTestQuery(
    entityId: string,
    collectionName: string,
    body: TestQueryRequestDto,
  ): Promise<RagTestQueryResponseDto> {
    return this.sendJson<RagTestQueryResponseDto>(
      'POST',
      `/api/entities/${encodeURIComponent(entityId)}/rag/collections/${encodeURIComponent(
        collectionName,
      )}/test-query`,
      body,
    );
  }

  // ── Message writes + byte endpoints (`/api/messages`) ──────────────────

  /**
   * Patch a message (`PATCH /api/messages/:id`). Updatable fields: content,
   * is_pinned, reactions_json, is_edited, edit_of_message_id (≥1). A content
   * change marks the row `is_edited` engine-side. NOT patchable:
   * message_type, audio_duration, blobs, interaction_id.
   */
  patchMessage(messageId: string, body: MessagePatchDto): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>(
      'PATCH',
      `/api/messages/${encodeURIComponent(messageId)}`,
      body,
    );
  }

  /** Soft-delete a single message (`DELETE /api/messages/:id`). */
  deleteMessage(messageId: string): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>(
      'DELETE',
      `/api/messages/${encodeURIComponent(messageId)}`,
    );
  }

  /**
   * Fetch raw audio/image bytes for a message. Returns null when the message
   * has no such blob (404) so the two-phase loader can treat "no audio" as a
   * normal empty result rather than an error.
   */
  async fetchMessageBytes(
    messageId: string,
    kind: 'audio' | 'image',
  ): Promise<Uint8Array | null> {
    try {
      const response = await this.request(
        `/api/messages/${encodeURIComponent(messageId)}/${kind}`,
        { headers: { Accept: '*/*' } },
      );
      const buffer = await response.arrayBuffer();
      return new Uint8Array(buffer);
    } catch (e) {
      if (e instanceof EngineApiError && e.isNotFound) return null;
      throw e;
    }
  }

  /** Base64 audio bytes for a message (empty string when none). */
  async fetchMessageAudioBase64(messageId: string): Promise<string> {
    const bytes = await this.fetchMessageBytes(messageId, 'audio');
    return bytes ? uint8ArrayToBase64(bytes) : '';
  }

  /** Base64 image bytes for a message (empty string when none). */
  async fetchMessageImageBase64(messageId: string): Promise<string> {
    const bytes = await this.fetchMessageBytes(messageId, 'image');
    return bytes ? uint8ArrayToBase64(bytes) : '';
  }

  // ── Local speech model (local Silero VAD, contract 1.23.0) ──────────────

  /**
   * Read the local speech model status (`GET /api/models/vad`).
   * `404` means an engine older than 1.23.0 — callers treat it as unknown.
   */
  getVadModelStatus(): Promise<VadModelStatusDto> {
    return this.getJson<VadModelStatusDto>('/api/models/vad');
  }

  /**
   * Start the verified local speech model download
   * (`POST /api/models/vad/download`). The response is the current status
   * (`downloading` while the engine fetches/verifies; poll the status route for
   * progress).
   */
  downloadVadModel(): Promise<VadModelStatusDto> {
    return this.sendJson<VadModelStatusDto>('POST', '/api/models/vad/download');
  }

  // ── Entity conversation writes ─────────────────────────────────────────

  /** Clear a conversation: tombstone its messages + interactions + settings. */
  clearConversation(
    entityId: string,
    participantKey: string,
  ): Promise<{ status: string; interactions: number; messages: number }> {
    return this.sendJson<{ status: string; interactions: number; messages: number }>(
      'DELETE',
      `/api/entities/${encodeURIComponent(entityId)}/conversations/${encodeURIComponent(
        participantKey,
      )}/messages`,
    );
  }

  /**
   * Mark a conversation read (`read: true`, optional `up_to_message_id`) or the
   * last partner-sent message unread (`read: false`). `read` is required.
   */
  markConversationRead(
    entityId: string,
    participantKey: string,
    body: { up_to_message_id?: string; read: boolean },
  ): Promise<{ status: string; updated: number }> {
    return this.sendJson<{ status: string; updated: number }>(
      'POST',
      `/api/entities/${encodeURIComponent(entityId)}/conversations/${encodeURIComponent(
        participantKey,
      )}/read`,
      body,
    );
  }

  /**
   * Merge-preserving partial upsert of a conversation's pin/archive flags and
   * reply pacing mode (`PUT /api/entities/:id/chat-settings/:participantKey`).
   */
  upsertChatSettings(
    entityId: string,
    participantKey: string,
    body: ChatSettingsWriteDto,
  ): Promise<ChatSettingsDto> {
    return this.sendJson<ChatSettingsDto>(
      'PUT',
      `/api/entities/${encodeURIComponent(entityId)}/chat-settings/${encodeURIComponent(
        participantKey,
      )}`,
      body,
    );
  }

  // ── Emoji action CRUD ──────────────────────────────────────────────────

  createEmojiAction(entityId: string, body: EmojiActionWriteDto): Promise<unknown> {
    return this.sendJson<unknown>(
      'POST',
      `/api/entities/${encodeURIComponent(entityId)}/emoji-actions`,
      body,
    );
  }

  updateEmojiAction(
    entityId: string,
    actionId: string,
    body: EmojiActionWriteDto,
  ): Promise<unknown> {
    return this.sendJson<unknown>(
      'PUT',
      `/api/entities/${encodeURIComponent(entityId)}/emoji-actions/${encodeURIComponent(
        actionId,
      )}`,
      body,
    );
  }

  deleteEmojiAction(entityId: string, actionId: string): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>(
      'DELETE',
      `/api/entities/${encodeURIComponent(entityId)}/emoji-actions/${encodeURIComponent(
        actionId,
      )}`,
    );
  }

  /** Delete all emoji actions, or only defaults with `scope: 'default'`. */
  deleteEmojiActions(
    entityId: string,
    scope?: 'default',
  ): Promise<{ status: string; deleted: number }> {
    const q = buildQuery({ scope });
    return this.sendJson<{ status: string; deleted: number }>(
      'DELETE',
      `/api/entities/${encodeURIComponent(entityId)}/emoji-actions${q}`,
    );
  }

  // ── Entity / profile / module / provider reads ─────────────────────────

  /** All entities keyed by id (the engine returns a map, not an array). */
  listEntities(): Promise<Record<string, EntityConfigDto>> {
    return this.getJson<Record<string, EntityConfigDto>>('/api/entities');
  }

  getEntityConfig(entityId: string): Promise<EntityConfigDto> {
    return this.getJson<EntityConfigDto>(`/api/entities/${encodeURIComponent(entityId)}`);
  }

  listCharacterProfiles(): Promise<CharacterProfileDto[]> {
    return this.getJson<CharacterProfileDto[]>('/api/character-profiles');
  }

  getCharacterProfile(profileId: string): Promise<CharacterProfileDto> {
    return this.getJson<CharacterProfileDto>(
      `/api/character-profiles/${encodeURIComponent(profileId)}`,
    );
  }

  /**
   * The profile's image list. The engine is Go: an empty slice marshals to JSON
   * `null`, so normalize here — callers freely `.map`/`.find`/iterate the result.
   */
  listCharacterImages(profileId: string): Promise<CharacterImageInfoDto[]> {
    return this.getJson<CharacterImageInfoDto[] | null>(
      `/api/character-profiles/${encodeURIComponent(profileId)}/images`,
    ).then(dtos => dtos ?? []);
  }

  /**
   * Raw image bytes for a character image (`GET .../images/:image_id`).
   *
   * Contract 1.8.0: pass `{ variant: 'thumb' }` for the derived 512px preview
   * (`?variant=thumb`). The response `Content-Type` is returned alongside the
   * bytes because the thumbnail's mime can differ from the original's
   * (`image/jpeg`/`image/png` vs `image/gif`, `image/webp`, …). The original
   * (no variant) remains byte-identical so animations keep animating.
   *
   * The `Accept` header negotiates the engine's base64 JSON envelope
   * (`application/vnd.soulbits.image-base64+json`): the engine then transfers
   * the image as text, which avoids RN's `Response.arrayBuffer()` bridge
   * (BlobModule → FileReaderModule → JS base64 decode) and is dramatically
   * cheaper on device. Engines/mocks that answer with raw bytes keep working:
   * the binary `arrayBuffer()` path is the fallback.
   */
  async fetchCharacterImageBytes(
    profileId: string,
    imageId: string,
    options: { variant?: 'thumb' } = {},
  ): Promise<CharacterImageBytesDto> {
    const query = buildQuery({ variant: options.variant });
    const response = await this.request(
      `/api/character-profiles/${encodeURIComponent(profileId)}/images/${encodeURIComponent(
        imageId,
      )}${query}`,
      { headers: { Accept: 'application/vnd.soulbits.image-base64+json, */*' } },
    );
    const contentType =
      response.headers?.get?.('content-type')?.split(';')[0]?.trim() ?? '';
    if (contentType === 'application/vnd.soulbits.image-base64+json') {
      const payload = (await response.json()) as { data?: string; mime_type?: string };
      return {
        data: payload.data ?? '',
        contentType: payload.mime_type ?? '',
      };
    }
    const buffer = await response.arrayBuffer();
    return { data: uint8ArrayToBase64(new Uint8Array(buffer)), contentType };
  }

  /**
   * Base64 image bytes (kept for callers that only need the payload). Use
   * {@link fetchCharacterImageBytes} when the mime type matters (thumbnails).
   */
  async fetchCharacterImageBase64(
    profileId: string,
    imageId: string,
    options: { variant?: 'thumb' } = {},
  ): Promise<string> {
    return (await this.fetchCharacterImageBytes(profileId, imageId, options)).data;
  }

  /**
   * Upload a character image as `multipart/form-data`
   * (`POST /api/character-profiles/:id/images`, form field `file` + optional
   * `description`). The engine always stores the image with `is_primary=false`;
   * callers that need a primary image follow up with
   * {@link setCharacterImagePrimary}.
   *
   * React Native transport: a JS `Blob` built from an ArrayBuffer/typed array
   * throws in RN's XHR (`Creating blobs from 'ArrayBuffer' and
   * 'ArrayBufferView' are not supported`). The working RN shape — the same one
   * `buildAvatarFormData` (services/avatar/avatarClient.ts) uses — is the
   * native file descriptor `{ uri, name, type }`, which the platform multipart
   * layer streams from the local `file://` URI. Callers therefore write the
   * bytes to a cache file and pass its URI (`createCharacterImage` owns that
   * temp-file lifecycle).
   */
  async uploadCharacterImage(
    profileId: string,
    image: {
      /** Local `file://` URI of the image bytes (RN file descriptor part). */
      fileUri: string;
      mimeType: string;
      description?: string;
      fileName?: string;
    },
  ): Promise<{ id: string }> {
    const form: any = new FormData();
    form.append('file', {
      uri: image.fileUri,
      name: image.fileName ?? 'image',
      type: image.mimeType || 'application/octet-stream',
    });
    if (image.description) form.append('description', image.description);
    const response = await this.request(
      `/api/character-profiles/${encodeURIComponent(profileId)}/images`,
      { method: 'POST', body: form },
    );
    const text = await response.text();
    return (text ? JSON.parse(text) : {}) as { id: string };
  }

  /** Update an image's metadata (`PUT .../images/:image_id`, JSON). */
  updateCharacterImageMetadata(
    profileId: string,
    imageId: string,
    body: { description?: string; display_order?: number },
  ): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>(
      'PUT',
      `/api/character-profiles/${encodeURIComponent(profileId)}/images/${encodeURIComponent(imageId)}`,
      body,
    );
  }

  /** Soft-delete an image (`DELETE .../images/:image_id`). */
  deleteCharacterImage(profileId: string, imageId: string): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>(
      'DELETE',
      `/api/character-profiles/${encodeURIComponent(profileId)}/images/${encodeURIComponent(imageId)}`,
    );
  }

  /** Set an image as the profile's primary (`PUT .../images/:image_id/set-primary`). */
  setCharacterImagePrimary(profileId: string, imageId: string): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>(
      'PUT',
      `/api/character-profiles/${encodeURIComponent(profileId)}/images/${encodeURIComponent(imageId)}/set-primary`,
    );
  }

  listModuleConfigs(module: string): Promise<unknown[]> {
    return this.getJson<unknown[]>(`/api/module-configs/${encodeURIComponent(module)}`);
  }

  getModuleConfig(module: string, id: string): Promise<unknown> {
    return this.getJson<unknown>(
      `/api/module-configs/${encodeURIComponent(module)}/${encodeURIComponent(id)}`,
    );
  }

  // ── Module-config writes (existing management endpoints) ───────────────
  // The body is `{name, config}` where `config` is the module's own (nested)
  // config model — NOT the app's flat module row. Callers map both ways.

  createModuleConfig(
    module: string,
    body: ModuleConfigWriteDto,
  ): Promise<{ id: string; status: string }> {
    return this.sendJson<{ id: string; status: string }>(
      'POST',
      `/api/module-configs/${encodeURIComponent(module)}`,
      body,
    );
  }

  updateModuleConfig(
    module: string,
    id: string,
    body: ModuleConfigWriteDto,
  ): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>(
      'PUT',
      `/api/module-configs/${encodeURIComponent(module)}/${encodeURIComponent(id)}`,
      body,
    );
  }

  deleteModuleConfig(module: string, id: string): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>(
      'DELETE',
      `/api/module-configs/${encodeURIComponent(module)}/${encodeURIComponent(id)}`,
    );
  }

  /** Provider configs grouped by type (`?type=` restricts to one type). */
  listProviders(type?: string): Promise<ProviderListResponseDto> {
    const q = buildQuery({ type });
    return this.getJson<ProviderListResponseDto>(`/api/providers${q}`);
  }

  /** A single provider config by id across all provider types. */
  getProvider(id: string): Promise<ProviderGetResponseDto> {
    return this.getJson<ProviderGetResponseDto>(`/api/providers/${encodeURIComponent(id)}`);
  }

  // ── Sampling presets (provider-registry 2-2) ───────────────────────────

  /**
   * List the engine's sampling presets (`GET /api/presets`) — name + source +
   * `param_count` (and an optional description). Backs the module-config form's
   * preset dropdown; the engine applies a named preset server-side via
   * `sampling_preset_name` (preset supplies defaults, locals override — §11 A3).
   */
  listPresets(): Promise<PresetListResponseDto> {
    return this.getJson<PresetListResponseDto>('/api/presets');
  }

  /**
   * A single preset's detail INCLUDING its `params` override map
   * (`GET /api/presets/:name`). Backs the form's "which values does this preset
   * set?" preview chips. A 404 (unknown preset) surfaces as an
   * {@link EngineApiError}.
   */
  getPreset(name: string): Promise<PresetDetailResponseDto> {
    return this.getJson<PresetDetailResponseDto>(
      `/api/presets/${encodeURIComponent(name)}`,
    );
  }

  /**
   * Create or overwrite a TextGen WebUI YAML preset on the engine
   * (`POST /api/presets`). The engine validates `content` against
   * `config.SamplingPreset` and writes `<DataDir>/presets/<name>.yaml`.
   */
  savePreset(name: string, content: string): Promise<PresetSaveResponseDto> {
    return this.sendJson<PresetSaveResponseDto>('POST', '/api/presets', {
      name,
      content,
    });
  }

  /** Delete a sampling preset by name (`DELETE /api/presets/:name`). */
  deletePreset(name: string): Promise<PresetDeleteResponseDto> {
    return this.sendJson<PresetDeleteResponseDto>(
      'DELETE',
      `/api/presets/${encodeURIComponent(name)}`,
    );
  }

  // ── Named voice configurations (`/api/voices`, Phase 3-5) ──────────────

  /** List the engine's named voice configurations (`GET /api/voices`). */
  async listVoiceConfigs(): Promise<VoiceConfigListResponseDto> {
    const res = await this.getJson<
      VoiceConfigListResponseDto | Array<VoiceConfigDto | string>
    >('/api/voices');
    const rawList = Array.isArray(res) ? res : (res?.voices ?? []);
    const voices: VoiceConfigDto[] = rawList.map((item) =>
      typeof item === 'string' ? { name: item } : item,
    );
    return { voices };
  }

  /** One named voice configuration (`GET /api/voices/:name`). */
  getVoiceConfig(name: string): Promise<VoiceConfigDto> {
    return this.getJson<VoiceConfigDto>(`/api/voices/${encodeURIComponent(name)}`);
  }

  /** Create a named voice configuration (`POST /api/voices`). */
  createVoiceConfig(
    name: string,
    config: Record<string, unknown>,
  ): Promise<VoiceConfigDto> {
    return this.sendJson<VoiceConfigDto>('POST', '/api/voices', { name, config });
  }

  /** Update a named voice configuration (`PUT /api/voices/:name`). */
  updateVoiceConfig(
    name: string,
    config: Record<string, unknown>,
  ): Promise<VoiceConfigDto> {
    return this.sendJson<VoiceConfigDto>(
      'PUT',
      `/api/voices/${encodeURIComponent(name)}`,
      { name, config },
    );
  }

  /** Delete a named voice configuration (`DELETE /api/voices/:name`). */
  deleteVoiceConfig(name: string): Promise<{ name: string; status: string }> {
    return this.sendJson<{ name: string; status: string }>(
      'DELETE',
      `/api/voices/${encodeURIComponent(name)}`,
    );
  }

  // ── Direct TTS test + speaker embedding (Phase 2-4 / 3-5) ──────────────

  /**
   * Run `EmbedSpeaker` against a reference audio sample
   * (`POST /api/module-configs/tts/embed-speaker` → `POST /v1/embed/speaker`).
   */
  embedSpeaker(
    payload: SpeakerEmbeddingRequestDto,
  ): Promise<SpeakerEmbeddingResponseDto> {
    return this.sendJson<SpeakerEmbeddingResponseDto>(
      'POST',
      '/api/module-configs/tts/embed-speaker',
      payload,
    );
  }

  /**
   * Stateless direct synthesis for the TTS test studio
   * (`POST /api/module-configs/tts/test-speech`) — works without an active
   * entity session / saved module config.
   */
  testTtsSpeech(
    payload: TtsSpeechTestRequestDto,
  ): Promise<TtsSpeechTestResponseDto> {
    return this.sendJson<TtsSpeechTestResponseDto>(
      'POST',
      '/api/module-configs/tts/test-speech',
      payload,
    );
  }

  // ── ElevenLabs voice cloning & design (Phase 2-4 / 3-5) ────────────────

  /** Instant Voice Cloning (`POST /api/providers/elevenlabs/voices/clone`). */
  cloneElevenLabsVoice(
    payload: ElevenLabsVoiceCloneRequestDto,
  ): Promise<ElevenLabsVoiceCloneResponseDto> {
    return this.sendJson<ElevenLabsVoiceCloneResponseDto>(
      'POST',
      '/api/providers/elevenlabs/voices/clone',
      payload,
    );
  }

  /** Voice Design (`POST /api/providers/elevenlabs/voices/design`). */
  designElevenLabsVoice(
    payload: ElevenLabsVoiceDesignRequestDto,
  ): Promise<ElevenLabsVoiceDesignResponseDto> {
    return this.sendJson<ElevenLabsVoiceDesignResponseDto>(
      'POST',
      '/api/providers/elevenlabs/voices/design',
      payload,
    );
  }

  // ── Engine identity (plan 7-10 §3) ─────────────────────────────────────

  /**
   * The running engine's advertised version (`GET /public/appversion` →
   * `{"appVersion":"v0.3.0-dev"}`). A loopback-PUBLIC route (no auth change);
   * the client still attaches the token header. Backs the About block via
   * `EngineService.refreshEngineVersion` (informational; the contract match is
   * a build-time gate).
   */
  engineAppVersion(): Promise<AppVersionDto> {
    return this.getJson<AppVersionDto>('/public/appversion');
  }

  // ── Engine logs (plan 7-11) ────────────────────────────────────────────

  /**
   * Query the engine's ring-buffer log history (`GET /api/development/logs`).
   * Newest-first; `limit` caps at the buffer capacity (10 000 engine-side).
   */
  engineLogs(params: EngineLogQuery = {}): Promise<EngineLogsResponseDto> {
    const q = buildQuery({
      component: params.component,
      entityId: params.entityId,
      minLevel: params.minLevel,
      search: params.search,
      since: params.since,
      limit: params.limit,
      offset: params.offset,
      isPrompt: params.isPrompt,
      promptType: params.promptType,
    });
    return this.getJson<EngineLogsResponseDto>(`/api/development/logs${q}`);
  }

  /** Total visible entry count in the engine's ring buffer. */
  engineLogCount(): Promise<{ count: number }> {
    return this.getJson<{ count: number }>('/api/development/logs/count');
  }

  /** Unique component names present in the buffer (+ registered components). */
  engineLogComponents(): Promise<{ components: string[] }> {
    return this.getJson<{ components: string[] }>('/api/development/logs/components');
  }

  /** Unique entity ids present in the buffer. */
  engineLogEntities(): Promise<{ entities: string[] }> {
    return this.getJson<{ entities: string[] }>('/api/development/logs/entities');
  }

  /** Unique prompt types among the buffer's prompt entries. */
  engineLogPromptTypes(): Promise<{ promptTypes: string[] }> {
    return this.getJson<{ promptTypes: string[] }>('/api/development/logs/prompt-types');
  }

  /** The engine's current log-level configuration (runtime verbosity). */
  engineLogLevels(): Promise<EngineLogLevelConfigDto> {
    return this.getJson<EngineLogLevelConfigDto>('/api/development/logs/level');
  }

  /** Apply a log-level configuration (`PUT /api/development/logs/level`). */
  setEngineLogLevels(config: Partial<EngineLogLevelConfigDto>): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>('PUT', '/api/development/logs/level', config);
  }

  // ── Provider account writes (provider-registry 3-2/6-1) ────────────────

  /**
   * Create a provider account of the named type (`POST /api/providers`,
   * body `{type, account}`). The engine mints the id; the response carries it
   * as `config.id`.
   */
  createProvider(type: string, account: ProviderAccountWriteDto): Promise<ProviderWriteResponseDto> {
    return this.sendJson<ProviderWriteResponseDto>('POST', '/api/providers', {
      type,
      account,
    });
  }

  /**
   * Partial account update (`PUT /api/providers/:id`, body `{account}`). The
   * engine resolves the type from the id; omitted account fields keep their
   * current values.
   */
  updateProvider(id: string, account: ProviderAccountWriteDto): Promise<ProviderWriteResponseDto> {
    return this.sendJson<ProviderWriteResponseDto>(
      'PUT',
      `/api/providers/${encodeURIComponent(id)}`,
      { account },
    );
  }

  /**
   * Delete a provider account (`DELETE /api/providers/:id`). Throws an
   * {@link EngineApiError} with status 409 when a live module config still
   * references it — the body carries `{error:"provider_in_use",
   * referencing_configs:[{module,name,id}]}` — or 404 when absent.
   */
  deleteProvider(id: string): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>(
      'DELETE',
      `/api/providers/${encodeURIComponent(id)}`,
    );
  }

  // ── Provider verify / models / capabilities (provider-registry 5-1/5-2) ─

  /**
   * Stateless credential/connectivity check (`POST /api/providers/verify`).
   * Returns the structured verify result — HTTP 200 for every verdict (a
   * non-valid state is a legitimate result, not an error). Never writes the DB;
   * never blocks a save (plan §3.4). 400 on a malformed body / unusable config.
   */
  verifyProvider(body: ProviderProbeRequestDto): Promise<ProviderVerifyResultDto> {
    return this.sendJson<ProviderVerifyResultDto>('POST', '/api/providers/verify', body);
  }

  /**
   * Execute the provider's live model-discovery recipe
   * (`POST /api/providers/models`) → `{models, voices?}`. `module` filters the
   * list (the retired POST /api/models behavior); providers with an
   * account-scoped voice catalog (ElevenLabs) add `voices`. A listing failure
   * surfaces as HTTP 200 with an empty list + `error`.
   */
  listProviderModels(body: ProviderProbeRequestDto): Promise<ProviderModelsResponseDto> {
    return this.sendJson<ProviderModelsResponseDto>('POST', '/api/providers/models', body);
  }

  /**
   * The engine's tier-2 capability catalog + param-name mapping
   * (`GET /api/providers/capabilities`) for offline pickers / param filtering
   * (plan §6.3). Served by engine phase 5-2.
   */
  getProviderCapabilities(): Promise<ProviderCapabilitiesDto> {
    return this.getJson<ProviderCapabilitiesDto>('/api/providers/capabilities');
  }

  // ── Sync client runtime control (task 3-5) ─────────────────────────────

  /**
   * Read the sync-client status (`GET /api/sync/client/status`): the live state,
   * last error, authority flag, staged baseline path, dataset id, the buffered
   * `pending_writes` count and the persisted config block.
   */
  getSyncClientStatus(): Promise<SyncClientStatusDto> {
    return this.getJson<SyncClientStatusDto>('/api/sync/client/status');
  }

  /**
   * Merge a partial sync-client config (`PUT /api/sync/client`, ≥1 field),
   * applied live and persisted. Returns the post-apply status.
   */
  updateSyncClientConfig(partial: SyncClientConfigPatchDto): Promise<SyncClientStatusDto> {
    return this.sendJson<SyncClientStatusDto>('PUT', '/api/sync/client', partial);
  }

  /**
   * Hand write authority to the connected peer (`POST /api/sync/client/yield`).
   * Throws an {@link EngineApiError} with status 409 when the client is not
   * connected.
   *
   * NOTE (2026-11, client-role hygiene): the embedded phone engine is ALWAYS the
   * client — the desktop owns the cognition authority and its lease. This
   * method exists only because it is part of the management contract; the
   * phone UI must never call it (the Desktop Sync screen's hand-over control
   * was removed for the same reason). See
   * `services/sync/syncClientConfigApply` for the authority-free patch policy.
   */
  yieldSyncClient(): Promise<{ status: string; state: SyncClientState }> {
    return this.sendJson<{ status: string; state: SyncClientState }>(
      'POST',
      '/api/sync/client/yield',
    );
  }

  /**
   * Stop the client but keep `enabled=true` persisted
   * (`POST /api/sync/client/disconnect`). Returns the status object.
   */
  disconnectSyncClient(): Promise<SyncClientStatusDto> {
    return this.sendJson<SyncClientStatusDto>('POST', '/api/sync/client/disconnect');
  }

  // ── Sync-group key lifecycle (plan 7-2, consumed by 7-3) ───────────────

  /**
   * Read the sync-group key state (`GET /api/sync/group/key-status`):
   * `uninitialized` (no key), `key_pending` (joining, awaiting the escrowed
   * key) or `member` (holds the key). Never returns key material.
   */
  getSyncGroupKeyStatus(): Promise<SyncGroupKeyStatusDto> {
    return this.getJson<SyncGroupKeyStatusDto>('/api/sync/group/key-status');
  }

  /**
   * Mint the dataset's 256-bit sync-group key (`POST /api/sync/group/init`).
   * Returns the RAW `group_key_base64` so the app can wrap + escrow it (W1
   * account-escrow style). Throws an {@link EngineApiError} with status 409 when
   * a key already exists (use {@link rotateSyncGroup}).
   */
  initSyncGroup(): Promise<SyncGroupKeyStatusDto> {
    return this.sendJson<SyncGroupKeyStatusDto>('POST', '/api/sync/group/init');
  }

  /**
   * Install a RAW sync-group key recovered from the account escrow
   * (`POST /api/sync/group/import`) — the join path.
   */
  importSyncGroup(groupKeyBase64: string): Promise<SyncGroupKeyStatusDto> {
    return this.sendJson<SyncGroupKeyStatusDto>('POST', '/api/sync/group/import', {
      group_key_base64: groupKeyBase64,
    });
  }

  /**
   * Rotate the sync-group key (`POST /api/sync/group/rotate`). Returns the RAW
   * `group_key_base64` for the app to re-wrap + re-escrow; `baseline_required`
   * is true (prior frames become unreadable; engines re-baseline on reconnect).
   */
  rotateSyncGroup(): Promise<SyncGroupKeyStatusDto> {
    return this.sendJson<SyncGroupKeyStatusDto>('POST', '/api/sync/group/rotate');
  }

  /**
   * Relay the portal-triggered rotation-required flag to the engine
   * (`POST /api/sync/group/rotation-required`). Does not change the key.
   */
  setSyncGroupRotationRequired(required: boolean): Promise<SyncGroupKeyStatusDto> {
    return this.sendJson<SyncGroupKeyStatusDto>('POST', '/api/sync/group/rotation-required', {
      required,
    });
  }

  // ── QR pairing mint + desktop cloud identity (plan 7-15, contract 1.5.0) ─

  /**
   * Mint the LAN QR pairing payload (`POST /api/sync/pairing/lan`) — the
   * desktop management surface. Returns the v2 LAN payload the phone parses.
   */
  mintLanPairing(): Promise<LanSyncPairingPayload> {
    return this.sendJson<LanSyncPairingPayload>('POST', '/api/sync/pairing/lan');
  }

  /** Mint the cloud QR pairing payload (`POST /api/sync/pairing/cloud`). */
  mintCloudPairing(): Promise<SyncPairingPayload> {
    return this.sendJson<SyncPairingPayload>('POST', '/api/sync/pairing/cloud');
  }

  /** Desktop cloud-account status (`GET /api/cloud/account`; never a token). */
  cloudAccount(): Promise<CloudAccountStatusDto> {
    return this.getJson<CloudAccountStatusDto>('/api/cloud/account');
  }

  /** Start the loopback browser-OAuth sign-in (`POST /api/cloud/signin/start`). */
  startCloudSignIn(): Promise<CloudSignInStartDto> {
    return this.sendJson<CloudSignInStartDto>('POST', '/api/cloud/signin/start');
  }

  /** Sign out of Soulbits Cloud (`POST /api/cloud/signin/signout`). */
  cloudSignOut(): Promise<{ status: string }> {
    return this.sendJson<{ status: string }>('POST', '/api/cloud/signin/signout');
  }

  // ── Cross-entity stats (task 3-4 engine follow-up) ─────────────────────

  /**
   * Per-entity `{likes, chats}` for every live entity
   * (`GET /api/stats/characters`). Backs the app's `getCharacterStats`.
   */
  characterStats(): Promise<CharacterStatsResponseDto> {
    return this.getJson<CharacterStatsResponseDto>('/api/stats/characters');
  }

  /**
   * Refresh the api_key (and optional base_url) on every live `soulbitscloud`
   * provider config in the embedded engine — the on-device equivalent of the
   * cloud-mode token seed. Called during cloud-mode startup (task 2-5) and on
   * every cloud token refresh so a rotated PASETO takes effect immediately.
   *
   * REQUIRED ENGINE-SIDE CONTRACT (prerequisite — see the 2-5 report):
   *   `POST /api/providers/soulbitscloud/refresh-token`
   *   body `{ "api_key": string, "base_url"?: string }`
   *   → `{ "updated": number }` (count of refreshed rows)
   *
   * The engine mirrors its cloud-mode `RefreshAllActiveTokens` seed behind this
   * route. Until the route exists the call returns 404 and cloud-mode
   * orchestration logs it as non-fatal (the engine's own default soulbitscloud
   * rows still exist; only the fresh token is not injected).
   */
  refreshSoulbitsCloudProviderConfigs(
    apiKey: string,
    baseUrl?: string,
  ): Promise<{ updated: number }> {
    return this.sendJson<{ updated: number }>(
      'POST',
      '/api/providers/soulbitscloud/refresh-token',
      { api_key: apiKey, base_url: baseUrl },
    );
  }

  /** Toggle a character profile's favorite bit (`PUT .../favorite`). */
  setCharacterProfileFavorite(
    profileId: string,
    isFavorite: boolean,
  ): Promise<{ id: string; is_favorite: boolean }> {
    return this.sendJson<{ id: string; is_favorite: boolean }>(
      'PUT',
      `/api/character-profiles/${encodeURIComponent(profileId)}/favorite`,
      { is_favorite: isFavorite },
    );
  }

  // ── Character categories (sync-surface step 5, "path b") ───────────────
  //
  // `character_categories` + `character_category_members` are the SHARED
  // source of truth for the phone (they ride the changeset sync). The app reads
  // the list below and writes ONLY through these routes — never local SQL.
  // Status-code contract (engine): 400 bad body/name, 404 absent, 409 live name
  // conflict, 200/201 with the current category so the caller reconciles
  // without a second GET.

  /**
   * Every live category in the user's drag order, with its member count and
   * member profile ids. The engine may marshal an empty slice as `null`, so the
   * result is normalized to `[]`.
   */
  listCharacterCategories(): Promise<CharacterCategoryDto[]> {
    return this.getJson<CharacterCategoryDto[] | null>(
      '/api/character-categories',
    ).then(dtos => dtos ?? []);
  }

  /** Create a category (`POST {name}`); 409 when a LIVE category owns the name. */
  createCharacterCategory(name: string): Promise<CharacterCategoryDto> {
    return this.sendJson<CharacterCategoryDto>('POST', '/api/character-categories', {
      name,
    });
  }

  /** Rename a category (`PATCH /:id {name}`); 404 absent, 409 live name clash. */
  renameCharacterCategory(
    categoryId: string,
    name: string,
  ): Promise<CharacterCategoryDto> {
    return this.sendJson<CharacterCategoryDto>(
      'PATCH',
      `/api/character-categories/${encodeURIComponent(categoryId)}`,
      { name },
    );
  }

  /** Soft-delete a category (`DELETE /:id`) — never touches character profiles. */
  deleteCharacterCategory(categoryId: string): Promise<{ status: string; id: string }> {
    return this.sendJson<{ status: string; id: string }>(
      'DELETE',
      `/api/character-categories/${encodeURIComponent(categoryId)}`,
    );
  }

  /**
   * Persist a new drag order (`POST /reorder {ordered_ids}`). Ids the engine no
   * longer knows are skipped, so a stale drag never fails wholesale. Returns
   * the re-ordered list.
   */
  reorderCharacterCategories(orderedIds: string[]): Promise<CharacterCategoryDto[]> {
    return this.sendJson<CharacterCategoryDto[] | null>(
      'POST',
      '/api/character-categories/reorder',
      { ordered_ids: orderedIds },
    ).then(dtos => dtos ?? []);
  }

  /**
   * Replace a category's COMPLETE membership (`POST /:id/members {profile_ids}`).
   * Unchecking everything needs no separate call — an empty array clears it.
   */
  setCharacterCategoryMembers(
    categoryId: string,
    profileIds: string[],
  ): Promise<CharacterCategoryDto> {
    return this.sendJson<CharacterCategoryDto>(
      'POST',
      `/api/character-categories/${encodeURIComponent(categoryId)}/members`,
      { profile_ids: profileIds },
    );
  }

  /**
   * Remove ONE membership (`DELETE /:id/members/:profileId`). Removing a
   * membership that does not exist is a success (the intent already holds).
   */
  removeCharacterCategoryMember(
    categoryId: string,
    profileId: string,
  ): Promise<{ status: string; category_id: string; profile_id: string }> {
    return this.sendJson<{ status: string; category_id: string; profile_id: string }>(
      'DELETE',
      `/api/character-categories/${encodeURIComponent(categoryId)}/members/${encodeURIComponent(
        profileId,
      )}`,
    );
  }

  // ── Writes (existing management endpoints) ─────────────────────────────

  createEntity(body: {
    name: string;
    character_profile_id?: string | null;
    entity_type?: string;
    dedupe_id_if_taken?: boolean;
  }): Promise<{ id: string; alias: string; entity_type: string; character_profile_id: string | null }> {
    return this.sendJson('POST', '/api/entities', body);
  }

  updateEntity(
    entityId: string,
    body: {
      character_profile_id?: string | null;
      lifecycle_config?: string;
      alias?: string;
      is_disabled?: boolean;
      /**
       * 3-4: `PUT /api/entities/:id` now accepts optional `is_muted` (mirrors
       * `is_disabled` exactly). Present → updates `entities.is_muted`
       * (suppresses engine-side outreach/push delivery; lifecycle continues);
       * absent → untouched. An unknown id surfaces as 500 (no 404 branch).
       */
      is_muted?: boolean;
    },
  ): Promise<unknown> {
    return this.sendJson('PUT', `/api/entities/${encodeURIComponent(entityId)}`, body);
  }

  updateEntityMappings(
    entityId: string,
    body: Record<string, string | null>,
  ): Promise<unknown> {
    return this.sendJson(
      'PUT',
      `/api/entities/${encodeURIComponent(entityId)}/mappings`,
      body,
    );
  }

  deleteEntity(entityId: string): Promise<unknown> {
    return this.sendJson('DELETE', `/api/entities/${encodeURIComponent(entityId)}`);
  }

  duplicateEntity(entityId: string): Promise<{ id: string; alias: string; entity_type: string }> {
    return this.sendJson('POST', `/api/entities/${encodeURIComponent(entityId)}/duplicate`);
  }

  createCharacterProfile(body: CharacterProfileDto): Promise<CharacterProfileDto> {
    return this.sendJson('POST', '/api/character-profiles', body);
  }

  updateCharacterProfile(profileId: string, body: CharacterProfileDto): Promise<CharacterProfileDto> {
    return this.sendJson(
      'PUT',
      `/api/character-profiles/${encodeURIComponent(profileId)}`,
      body,
    );
  }

  deleteCharacterProfile(profileId: string): Promise<unknown> {
    return this.sendJson(
      'DELETE',
      `/api/character-profiles/${encodeURIComponent(profileId)}`,
    );
  }

  /** Full-card copy of a profile (`POST /api/character-profiles/:id/duplicate`). */
  duplicateCharacterProfile(profileId: string, name?: string): Promise<CharacterProfileDto> {
    return this.sendJson<CharacterProfileDto>(
      'POST',
      `/api/character-profiles/${encodeURIComponent(profileId)}/duplicate`,
      name ? { name } : {},
    );
  }

  // ── Backup & restore (plan 2-6) ────────────────────────────────────────

  /**
   * Create a backup artifact and upload it to the target
   * (`POST /api/backup/artifact`). The engine snapshots the DB, builds the
   * content-addressed objects, and commits the manifest. Returns the manifest
   * summary + the recovery code (W3).
   */
  createBackupArtifact(
    target: BackupTargetDescriptor,
    opts: {
      deviceLabel?: string;
      targetAccount?: string;
      passphrase?: string;
      force?: boolean;
      dryRun?: boolean;
      includeSideObjects?: boolean;
      /**
       * Generation-guard conflict policy (owner ruling 2026-10-17). Defaults to
       * `hold` engine-side; `overwrite` is the explicit "push mine" decision.
       */
      onConflict?: BackupConflictPolicy;
    } = {},
  ): Promise<BackupCreateResponseDto> {
    return this.sendJson<BackupCreateResponseDto>('POST', '/api/backup/artifact', {
      target,
      deviceLabel: opts.deviceLabel,
      targetAccount: opts.targetAccount,
      passphrase: opts.passphrase,
      force: opts.force,
      dryRun: opts.dryRun,
      includeSideObjects: opts.includeSideObjects,
      onConflict: opts.onConflict,
    });
  }

  /**
   * Restore an artifact from the target (`POST /api/backup/restore`). The
   * artifact is assembled into `destDataDir` (defaults to a staging dir under
   * the engine data dir — a live DB is never clobbered).
   */
  restoreBackupArtifact(
    target: BackupTargetDescriptor,
    opts: {
      recoveryCode?: string;
      passphrase?: string;
      dekBase64?: string;
      destDataDir?: string;
      skipSideObjects?: boolean;
    } = {},
  ): Promise<BackupRestoreResponseDto> {
    return this.sendJson<BackupRestoreResponseDto>('POST', '/api/backup/restore', {
      target,
      recoveryCode: opts.recoveryCode,
      passphrase: opts.passphrase,
      dekBase64: opts.dekBase64,
      destDataDir: opts.destDataDir,
      skipSideObjects: opts.skipSideObjects,
    });
  }

  /** Read the DB's skip-if-unchanged marker (`GET /api/backup/data-version`). */
  backupDataVersion(): Promise<{ dataVersion: string }> {
    return this.getJson<{ dataVersion: string }>('/api/backup/data-version');
  }

  /** Re-read the recovery code + DEK (`GET /api/backup/key`). */
  backupKey(): Promise<BackupKeyResponseDto> {
    return this.getJson<BackupKeyResponseDto>('/api/backup/key');
  }

  /** Reset the backup key (`POST /api/backup/key/reset`). */
  resetBackupKey(): Promise<BackupKeyResponseDto> {
    return this.sendJson<BackupKeyResponseDto>('POST', '/api/backup/key/reset');
  }

  /**
   * Adopt the account's shared lineage key (`POST /api/backup/key/adopt`). The
   * app forwards the W1 escrow blob it fetched from the cloud; the engine
   * decodes it (both payload shapes) and reconciles the local DEK + recovery
   * code — all policy lives engine-side (owner ruling 2026-10-17).
   */
  adoptBackupKey(payload: string): Promise<BackupAdoptResponseDto> {
    return this.sendJson<BackupAdoptResponseDto>('POST', '/api/backup/key/adopt', { payload });
  }

  /** List selectable target types (`GET /api/backup/targets`). */
  listBackupTargets(): Promise<{ targets: BackupTargetInfoDto[] }> {
    return this.getJson<{ targets: BackupTargetInfoDto[] }>('/api/backup/targets');
  }

  /** Probe a target's availability + account (`POST /api/backup/targets/probe`). */
  probeBackupTarget(target: BackupTargetDescriptor): Promise<BackupTargetStatusDto> {
    return this.sendJson<BackupTargetStatusDto>('POST', '/api/backup/targets/probe', target);
  }

  // ── Avatar reads (avatar feature 5-1: stage snapshot + manifest) ───────

  /**
   * The stage's snapshot-replay seed (`GET /api/avatar/entities/:id/state`).
   *
   * Read-only: posture, expression, stance and the bound appearance all come
   * back from here, and the stage never assumes warm state across a mount.
   */
  getAvatarState(entityId: string): Promise<AvatarStateDto> {
    return this.getJson<AvatarStateDto>(
      `/api/avatar/entities/${encodeURIComponent(entityId)}/state`,
    );
  }

  /** The resolved variant manifest (`GET /api/avatar/library/:id/manifest`). */
  getAvatarManifest(libraryItemId: string): Promise<AvatarManifestDto> {
    return this.getJson<AvatarManifestDto>(
      `/api/avatar/library/${encodeURIComponent(libraryItemId)}/manifest`,
    );
  }

  /**
   * The REST fallback for the `EXPRESSION_SET` preload
   * (`GET /api/avatar/entities/:id/expression-set?presence=<pluginID>`).
   */
  getAvatarExpressionSet(entityId: string, presence: string): Promise<AvatarExpressionSetDto> {
    return this.getJson<AvatarExpressionSetDto>(
      `/api/avatar/entities/${encodeURIComponent(entityId)}/expression-set${buildQuery({
        presence,
      })}`,
    );
  }

  /**
   * The Bond card projection (`GET /api/avatar/entities/:id/relationships/:partnerId`).
   * Compute-on-read: reading never mutates the bond.
   */
  getAvatarRelationship(
    entityId: string,
    partnerId: string,
  ): Promise<AvatarRelationshipDto> {
    return this.getJson<AvatarRelationshipDto>(
      `/api/avatar/entities/${encodeURIComponent(entityId)}/relationships/${encodeURIComponent(
        partnerId,
      )}`,
    );
  }
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Shared singleton used by the API-backed repositories. */
export const engineApiClient = new EngineApiClient();
