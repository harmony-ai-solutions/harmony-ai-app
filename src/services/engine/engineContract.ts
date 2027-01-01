/**
 * engineContract — the app-side engine management-API contract gate (task 5-1).
 *
 * ## Why this exists
 *
 * Phase 3-4 deleted the app's TS SQLite replica, its mirrored migrations and the
 * RN↔Go **schema-parity** tooling (`scripts/dump-schema.ts`,
 * `scripts/compare-schemas.py`, `scripts/parity-allowlist.json`,
 * `.github/workflows/schema-parity.yml`, the schema-parity test suites). With no
 * app-side schema left there is nothing to keep "in parity" — but the app is now
 * *more* coupled to the engine, not less: every read and write goes over the
 * embedded engine's management REST API (`EngineApiClient` + the 3-2 repository
 * adapters). The old parity gate is replaced by **engine-contract gates** that
 * cover the actual coupling surfaces (task 5-1):
 *
 *   1. **Contract version pinning** — {@link ENGINE_CONTRACT_VERSION} mirrors the
 *      engine repo's `docs/api/management/openapi.yaml` `info.version`; the app
 *      refuses to run against an engine artifact older than the contract it was
 *      written against ({@link checkContractVersion}).
 *   2. **Shared wire fixtures** — {@link REQUIRED_ENGINE_ENDPOINTS} + the golden
 *      fixtures in `__fixtures__/managementContract.fixtures.ts` are the single
 *      machine-checkable description of the wire surface; both the mappers and
 *      the transport smoke consume them (see `engineContractConformance.test.ts`
 *      and `engineLoopbackSmoke.test.ts`).
 *
 * ## Shared-fixture hosting
 *
 * The plan's design hosts the canonical fixtures in the engine repo and has the
 * app CI fetch a pinned path. The engine repo is a read-only reference in this
 * task, so the app **vendors** its copy under
 * `src/services/engine/__fixtures__/`; the engine-side canonical copy + the
 * cross-repo fetch are the orchestrator's to land (see
 * `docs/engine-contract-gates.md`). The vendored copy is what the app's tests
 * consume today, and it is typed as the wire DTOs, so `tsc --noEmit` already
 * fails if a fixture drifts from the app's declared DTO shape.
 *
 * No network, no engine binary: everything here is pure so it runs in the fast
 * `unit` jest project.
 */

/**
 * The engine management-API **contract version** this TS layer is written
 * against.
 *
 * MUST equal `info.version` in the engine repo's
 * `docs/api/management/openapi.yaml` (today: `1.25.0`). When the engine changes
 * the app-facing wire surface it bumps its openapi version and this constant is
 * bumped in the same coordinated change; the `engineContractConformance` canary
 * fails if only one side moves.
 *
 * 1.0.0 → 1.1.0 (plan 7-2/7-3): the relay transport + sync-group key lifecycle
 * moved the management openapi to 1.1.0. `SyncClientStatus`/`SyncClientConfig`
 * gained `transport`/`relay_*`/`device_id`/`dataset_id`/`group_join_pending`/
 * `sync_group`/`rotation_required`/`relay`, the state enum gained
 * `auth_needed`/`quota_exceeded`, and the `/api/sync/group/*` routes landed.
 *
 * 1.1.0 → 1.2.0 (plan 7-6): the `relay` block gained the tier-quota fields
 * `sync_buffer_mb`/`sync_devices`/`backup_storage_mb` (retained by the engine
 * from the relay welcome; `0` = unlimited) so the app can surface the limits
 * proactively.
 *
 * 1.2.0 → 1.3.0 (plan 7-8): `SyncClientStatus` gained `cognition_authority`
 * (`"local"` | device id | null — where cognition runs) and `narration_paused`
 * (the authority relay lease expired), so the desktop-sync status card and the
 * iOS wake/maintenance honest-limits surfaces can show them.
 *
 * 1.3.0 → 1.4.0 (plan 7-12): the outreach notification stream — a new
 * `GET /api/notifications/stream` management WebSocket (7-11 log-WS auth
 * pattern) carrying outreach/greeting events, plus the new
 * `outreachNotificationEvent` / `outreachNotificationLiveEvent` shared payload
 * fixtures. The WS is exercised by the app's outreach-notification client tests
 * (like the log stream, it is not a REST manifest entry).
 *
 * 1.4.0 → 1.5.0 (plan 7-15): desktop-first QR pairing + desktop cloud identity.
 * `SyncClientConfig` gained the persisted `peer_fingerprint` (TOFU pin) and the
 * write-only `lan_pairing_secret` (never echoed on reads); `SyncClientConfigPatch`
 * gained both. New routes: `POST /api/sync/pairing/lan` (LAN QR mint),
 * `POST /api/sync/pairing/cloud` (cloud QR mint), `GET /api/cloud/account`,
 * `POST /api/cloud/signin/start` and `POST /api/cloud/signin/signout`. (E2 added
 * a device-code verify route `POST /api/cloud/signin/device/verify`; the E2b
 * sign-in rework dropped it — desktop sign-in is now a pure portal-connect +
 * loopback flow — so the manifest shrank 39 → 38 endpoints within 1.5.0, and the
 * `cloudSignInStart` fixture value became the portal connect URL.) New shared
 * payload fixtures: `lanPairingPayload` / `lanPairingPayloadEnrolled` /
 * `cloudPairingPayload` / `cloudAccountStatus` / `cloudSignInStart`. The phone
 * consumes the LAN payload via parser v2 and the enrollment intake (the cloud QR
 * path is unchanged).
 *
 * 1.5.0 → 1.6.0 (provider-registry 3-2/5-1/5-2/6-1): the provider surface
 * re-targeted from the per-type `provider_config_*` tables to the unified
 * `provider_accounts` model. `GET /api/providers` returns account-shaped rows
 * grouped by type; `POST /api/providers` takes `{type, account}`; `PUT` takes
 * `{account}`; `DELETE` 409 carries `referencing_configs`; `GET
 * /api/providers/:id` returns the merged account+overlay object when referenced.
 * The retired `POST /api/validate-provider` + `POST /api/models` are replaced by
 * `POST /api/providers/verify` (`{state, detail?, payload?}`) and `POST
 * /api/providers/models` (`{models, voices?}`); `GET /api/providers/capabilities`
 * serves the tier-2 catalog. Module-config writes are flat
 * (`{provider_account_id, capability_json, …}`). New shared fixtures:
 * `providerList` (account rows) / `providerRefresh` / `providerVerify` /
 * `providerModels` / `providerCapabilities` / `moduleConfig` /
 * `moduleConfigCreate`.
 *
 * 1.6.0 → 1.7.0 (2-4 follow-up): the TTS voice-cloning/design surface the
 * provider config editor calls landed in the engine router without a spec entry.
 * Four stateless `/api` routes are now part of the versioned contract —
 * `POST /api/module-configs/tts/embed-speaker`,
 * `POST /api/module-configs/tts/test-speech`,
 * `POST /api/providers/elevenlabs/voices/clone` and
 * `POST /api/providers/elevenlabs/voices/design` — with the shared fixtures
 * `speakerEmbedding` / `ttsSpeechTest` / `elevenLabsVoiceClone` /
 * `elevenLabsVoiceDesign`. No existing shape changed (additive/MINOR).
 *
 * 1.7.0 → 1.8.0 (image previews): `GET /api/character-profiles/:id/images` is
 * **metadata-only by default** (no `data_url`, no blobs read; `?include_data=1`
 * opts the old base64 original back in) and each row gains a tri-state
 * `thumbnail_state` (`ready` / `pending` / `unavailable`) mirrored by the legacy
 * `has_thumbnail` flag (`state === "ready"`). `pending` marks a pre-1.8.0 legacy
 * row whose preview is generated by the first `?variant=thumb` read.
 * `GET …/images/:image_id?variant=thumb` serves a derived 256px JPEG/PNG
 * (generated on demand; 404 `{error, fallback:"original"}` when generation
 * cannot produce one). The original byte route is unchanged (byte-identical,
 * animation preserved). Endpoint manifest stays at 53 (byte routes carry no
 * fixture payload); fixtures: `characterImages` gained `thumbnail_state` +
 * `has_thumbnail`.
 * 1.8.0 → 1.9.0 (desktop-sync UX fix, 2026-10-22): `GET /api/sync/client/status`
 * and `PUT /api/sync/client` responses gained `awaiting_group_key` (boolean;
 * true = relay transport + enabled + no sync-group key + no live client) so
 * the app can render a truthful "waiting for sync key" state instead of a
 * generic "stopped". Additive/optional — older engines omit it and the app
 * degrades gracefully (treats absent as false, falls back to `sync_group`).
 * 1.9.0 → 1.10.0 (2026-10-31): the per-entity chat-list route is REMOVED from
 * the contract — the app's inbox reads the GLOBAL
 * `GET /api/entities/chat-list` exclusively. The engine is embedded in the app
 * and both ship together, so no older-engine fallback exists (and the
 * per-entity fan-out is gone from the client). Breaking/MAJOR-shaped surface
 * change, published as a MINOR bump because the app and engine version lockstep.
 *
 * 1.10.0 → 1.12.0 (opencodego provider, 2026-11-15): the app now ships with an
 * engine whose management contract is 1.12.0 — the **OpenCode Go** provider
 * type (`opencodego`) landed on top of the engine's tier-1 model catalog
 * release (1.11.0). At that release it covered the chat-family modules only
 * (RAG embeddings arrived in 1.16.0): a provider account row carries the
 * OpenCode Console `api_key` (required) + optional `base_url`, and a module
 * config's merged provider object carries the OpenAI-style capability overlay
 * (model + sampling + `n`). No app-facing route or existing shape changed; the
 * vendored fixtures gain the opencodego account, merged-provider and
 * models-probe samples so the conformance canary covers them.
 *
 * 1.12.0 → 1.14.0 (avatar feature, 2026-11-22): the avatar surface landed in
 * two engine releases — 1.13.0 (content-addressed asset store + immutable
 * serving routes) and 1.14.0 (library/appearance CRUD, per-variant import
 * gates, `.sba` install/export). New routes the app now consumes: the twelve
 * `/api/avatar/*` entries in {@link REQUIRED_ENGINE_ENDPOINTS} — library list/
 * create/get/update/delete/manifest/export/assets/install-bundle and the
 * per-profile appearance list/create/update/delete. New shared fixtures:
 * `avatarLibraryItem` / `avatarLibraryPage` / `avatarAppearance` /
 * `avatarAppearanceList` / `avatarManifest` / `avatarImportResult` /
 * `avatarBundleInstallResult`. The stage's snapshot endpoint
 * (`GET /api/avatar/entities/:id/state`) is an app-facing read route outside
 * the canonical fixture manifest (it answers live cognition state, not a
 * stored row), so it is exercised by the avatar service tests instead.
 *
 * Phase 8-5/8-6 host-screen additions (additive/optional, no version bump):
 * library items/manifests gain an optional `description`; the Bond card route
 * `GET /api/avatar/entities/:id/relationships/:partnerId` is now declared with
 * the `avatarRelationship` fixture (unlocks, recomputed `tier_badge`, meters,
 * optional `effective_baselines`).
 *
 * 1.14.0 → 1.15.0 (avatar feature, authored-opening selection, 2026-12-14): the
 * eventserver accepts a new event, `SELECT_GREETING` — see the engine's
 * `docs/Events-API.md` §SELECT_GREETING and the pilot record 2-2b. It seeds an
 * AUTHORED opening (`first_mes` or `alternate_greetings[n-1]`) or none (`-1`)
 * into the current interaction (replace-in-place) or into a new one (restart),
 * with no model call. **Spec-only for the REST surface**: no path, endpoint
 * manifest entry or shared fixture payload changed — the app's coordinated
 * change is this constant plus the fixture mirror (and the new
 * `EntitySessionService.selectGreeting` dispatch). The event is emitted over
 * the existing entity WebSocket like `GENERATE_GREETING` /
 * `START_NEW_SCENARIO`, so it carries no manifest row.
 *
 * 1.15.0 → 1.16.0 (OG-E1, OpenCode Go RAG embeddings, 2026-12-16): the
 * `opencodego` provider account is now also accepted for the RAG module as a
 * first-class embeddings provider. The OpenAPI RAG module-config schema
 * documents the `ProviderOpenCodeGo` sub-config (service-root `BaseURL`,
 * `ApiKey`, `EmbeddingModel`) and the capability overlay's `model` id maps to
 * `EmbeddingModel` (default `qwen3-embedding-8b`, 4,096 dimensions). The engine
 * catalog gains the curated `qwen3-embedding-8b` row with the `embedding` tag.
 * No REST path, endpoint manifest entry or shared fixture key changed; the
 * canonical/vendored fixtures move to `contractVersion` 1.16.0 in lockstep.
 *
 * 1.16.0 → 1.17.0 (DM-1A, cognition decision-model slot, 2026-12-16): a
 * cognition module config now accepts and returns an optional nested `decision`
 * object (provider, provider_account_id, capability_json, calls, merged
 * provider block). The OpenAPI schema documents `DecisionConfig` and the nested
 * decision object on module-config create/update/read. Empty/disabled means
 * off; no runtime cognition call uses it yet and no REST path, endpoint
 * manifest entry or shared fixture key changed — the canonical/vendored
 * fixtures move to `contractVersion` 1.17.0 in lockstep.
 *
 * 1.17.0 → 1.18.0 (DM-1D, additional decision-model dialects, 2026-12-16): the
 * cognition decision slot now accepts `openrouter` and `openaicompatible`
 * alongside `opencodego` (empty model allowed only for `openaicompatible`), and
 * the OpenAPI descriptions enumerate the accepted providers / merged blocks.
 * No REST path, endpoint manifest entry or shared fixture key changed ? the
 * canonical/vendored fixtures move to `contractVersion` 1.18.0 in lockstep.
 *
 * 1.18.0 → 1.21.0 (avatar bundle format, 2026-12-24): the avatar bundle phases
 * added the set routes (`/api/avatar/sets*`, card action + backups), bundle
 * inspect (`POST /api/avatar/library/inspect-bundle`), the appearance-level
 * document (`GET /api/avatar/characters/:profileId/appearances/:appearanceId/manifest`)
 * and bind-set, and reshaped the install result (`set`, `character_card`,
 * `looks[]`, `outfits[]`, `counts`, `warnings`, `code` — no single `item`).
 * Library items gain `set_row_id`/`look_id`/`role`; appearances gain
 * `outfit_row_id`/`gating_json`; the snapshot appearance gains the outfit-row
 * fields. New fixtures: `avatarAppearanceDocument`, `avatarBindSetResult`,
 * `avatarAppearanceNotADesign`, `avatarBundleInspectResult`, `avatarSet`,
 * `avatarSetList`, `avatarSetCardOverwrite`, `avatarSetCardCopy`,
 * `characterCardBackups`, `characterCardRestore`.
 *
 * 1.22.0 → 1.23.0 (local Silero VAD + chat-settings reply_mode, 2026-12-31):
 * the local speech model endpoints — `GET /api/models/vad` (status) and
 * `POST /api/models/vad/download` — with the shared `vadModelStatus` fixture;
 * the existing chat-settings PUT also accepts `reply_mode` (manifest entry
 * `entities.chatSettingsUpsert` + `chatSettings` fixture). Additive/MINOR; the
 * provider catalog also gains the account-less `local` VAD entry marked
 * `requires_speech_model`.
 *
 * 1.23.0 → 1.24.0 (realtime-stage 2-2b playback interruption record, 2027-01-01):
 * the canonical `ConversationMessageSync` projection gains two additive,
 * nullable fields that are always emitted: `playback_state` (`null`, `"cut"`
 * or `"held"`) and `played_ms` (integer milliseconds or `null`). The canonical and
 * vendored `conversationMessage` fixtures carry the fields and move to
 * `contractVersion` 1.24.0. No REST path, endpoint manifest entry or shared
 * fixture key changed; additive/MINOR.
 *
 * 1.24.0 → 1.25.0 (realtime-stage 2-2c / 2-5, 2027-01-01): the playback
 * interruption record's `playback_state` gains the third value `"unheard"` and
 * the interrupted signals carry `participant_id` (D358). No REST path,
 * endpoint manifest entry, fixture key or fixture shape changed; additive/MINOR.
 * The canonical and vendored fixtures move to `contractVersion` 1.25.0.
 */
export const ENGINE_CONTRACT_VERSION = '1.25.0';

/** Outcome of a contract-version comparison. */
export interface ContractVersionCheck {
  ok: boolean;
  /** Human-readable explanation, present only when `ok` is false. */
  reason?: string;
}

/** A parsed `MAJOR.MINOR[.PATCH]` tuple (missing patch = 0), or null. */
export type ParsedContractVersion = readonly [number, number, number];

/** Parse a `MAJOR.MINOR[.PATCH]` version string; returns null when malformed. */
export function parseContractVersion(version: string): ParsedContractVersion | null {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(version).trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

/**
 * The **embedding artifact pinning** gate (5-1 gate 3): the app requires an
 * engine artifact whose contract version is **greater than or equal to** the
 * version this TS layer is written against. A lower artifact version means the
 * app would call endpoints or read fields the engine does not serve, so the
 * build must fail rather than ship a mismatch.
 *
 * Returns `{ ok: true }` when the artifact satisfies the requirement, else
 * `{ ok: false, reason }`. Pure — the CI wrapper feeds it the engine artifact's
 * advertised version.
 */
export function checkContractVersion(
  artifactVersion: string,
  requiredVersion: string = ENGINE_CONTRACT_VERSION,
): ContractVersionCheck {
  const artifact = parseContractVersion(artifactVersion);
  if (!artifact) {
    return { ok: false, reason: `unparseable engine contract version "${artifactVersion}"` };
  }
  const required = parseContractVersion(requiredVersion);
  if (!required) {
    return { ok: false, reason: `unparseable required contract version "${requiredVersion}"` };
  }
  for (let i = 0; i < 3; i += 1) {
    if (artifact[i] > required[i]) return { ok: true };
    if (artifact[i] < required[i]) {
      return {
        ok: false,
        reason: `engine contract ${artifactVersion} < required ${requiredVersion}`,
      };
    }
  }
  return { ok: true };
}

/**
 * The **exact-equality drift canary** (5-1 verification gate): the vendored
 * shared fixtures advertise the contract version they were captured against;
 * this asserts it equals {@link ENGINE_CONTRACT_VERSION}. Bumping one side
 * without the other fails the `engineContractConformance` suite — the
 * "deliberate-drift canary" the plan calls for.
 */
export function checkContractVersionExact(
  fixtureVersion: string,
  requiredVersion: string = ENGINE_CONTRACT_VERSION,
): ContractVersionCheck {
  if (fixtureVersion === requiredVersion) return { ok: true };
  return {
    ok: false,
    reason: `shared-fixture contract version ${fixtureVersion} != ENGINE_CONTRACT_VERSION ${requiredVersion}`,
  };
}

/** One app-facing management endpoint the TS layer depends on. */
export interface ContractEndpoint {
  /** Stable id used to key the transport driver in the loopback smoke. */
  id: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /**
   * Path template with `:param` placeholders — the same shape the engine's
   * `docs/api/management/openapi.yaml` uses. The loopback smoke compiles these
   * to matchers, so a client whose request path drifts from the manifest fails.
   */
  path: string;
  /** Key into `CONTRACT_FIXTURES` for the representative response body. */
  fixture: string;
  /** Which app surface consumes it (kept for reviewers). */
  note: string;
}

/**
 * The management-API surface the app's TS layer depends on — the machine-checkable
 * half of the contract. Every entry is exercised end-to-end over the loopback
 * transport by `engineLoopbackSmoke.test.ts` (mock server built FROM this list),
 * so a client path/verb change without a manifest update fails the suite.
 *
 * Grouped by the 3-1b consolidated surface: `/api/entities/*`, `/api/messages/*`,
 * `/api/character-profiles/*`, `/api/providers`, `/api/module-configs/*`,
 * `/api/sync/client*`, `/api/sync/group/*` (7-2), `/api/stats/*`, `/api/backup/*`.
 */
export const REQUIRED_ENGINE_ENDPOINTS: ContractEndpoint[] = [
  // ── Entity reads ────────────────────────────────────────────────────────
  {
    id: 'entities.list',
    method: 'GET',
    path: '/api/entities',
    fixture: 'entitiesMap',
    note: 'entity list (map keyed by id)',
  },
  {
    id: 'entities.get',
    method: 'GET',
    path: '/api/entities/:id',
    fixture: 'entityConfig',
    note: 'entity config read',
  },
  {
    id: 'entities.messages',
    method: 'GET',
    path: '/api/entities/:id/conversations/:participantKey/messages',
    fixture: 'messagesPage',
    note: 'message window (participant key is a path segment)',
  },
  {
    id: 'entities.interactions',
    method: 'GET',
    path: '/api/entities/:id/interactions',
    fixture: 'interactionsPage',
    note: 'interactions by scope',
  },
  {
    id: 'entities.emojiActions',
    method: 'GET',
    path: '/api/entities/:id/emoji-actions',
    fixture: 'emojiActions',
    note: 'emoji action reads',
  },
  {
    id: 'entities.emotion',
    method: 'GET',
    path: '/api/entities/:id/emotion',
    fixture: 'emotion',
    note: 'emotion state read',
  },
  {
    id: 'entities.memories',
    method: 'GET',
    path: '/api/entities/:id/memories',
    fixture: 'memoriesPage',
    note: 'memory reads',
  },
  {
    id: 'entities.chatSettingsUpsert',
    method: 'PUT',
    path: '/api/entities/:id/chat-settings/:participantKey',
    fixture: 'chatSettings',
    note: 'pin / archive / reply_mode settings upsert',
  },

  // ── Message writes ──────────────────────────────────────────────────────
  {
    id: 'messages.patch',
    method: 'PATCH',
    path: '/api/messages/:id',
    fixture: 'statusOk',
    note: 'message edit/pin/react',
  },
  {
    id: 'messages.delete',
    method: 'DELETE',
    path: '/api/messages/:id',
    fixture: 'statusOk',
    note: 'message soft-delete',
  },

  // ── Character profiles ──────────────────────────────────────────────────
  {
    id: 'characterProfiles.list',
    method: 'GET',
    path: '/api/character-profiles',
    fixture: 'characterProfiles',
    note: 'character profile list',
  },
  {
    id: 'characterProfiles.get',
    method: 'GET',
    path: '/api/character-profiles/:id',
    fixture: 'characterProfile',
    note: 'character profile read',
  },
  {
    id: 'characterProfiles.images',
    method: 'GET',
    path: '/api/character-profiles/:id/images',
    fixture: 'characterImages',
    note: 'character image metadata list',
  },
  {
    id: 'characterProfiles.favorite',
    method: 'PUT',
    path: '/api/character-profiles/:id/favorite',
    fixture: 'favoriteToggle',
    note: 'favorite bit toggle (3-1b)',
  },

  // ── Config reads/writes ─────────────────────────────────────────────────
  {
    id: 'moduleConfigs.list',
    method: 'GET',
    path: '/api/module-configs/:module',
    fixture: 'moduleConfigList',
    note: 'module config list (schema-driven forms)',
  },
  // Static `tts/…` utilities declared BEFORE the `:module/:id` param route so the
  // loopback mock's first-match regex resolves them correctly.
  {
    id: 'moduleConfigs.ttsEmbedSpeaker',
    method: 'POST',
    path: '/api/module-configs/tts/embed-speaker',
    fixture: 'speakerEmbedding',
    note: 'stateless speaker embedding for voice cloning (2-4)',
  },
  {
    id: 'moduleConfigs.ttsTestSpeech',
    method: 'POST',
    path: '/api/module-configs/tts/test-speech',
    fixture: 'ttsSpeechTest',
    note: 'stateless direct synthesis for the TTS test studio (2-4)',
  },
  {
    id: 'moduleConfigs.get',
    method: 'GET',
    path: '/api/module-configs/:module/:id',
    fixture: 'moduleConfig',
    note: 'module config read (composite w/ merged provider)',
  },
  {
    id: 'moduleConfigs.create',
    method: 'POST',
    path: '/api/module-configs/:module',
    fixture: 'moduleConfigCreate',
    note: 'module config create (flat provider_account_id + capability_json)',
  },
  {
    id: 'moduleConfigs.update',
    method: 'PUT',
    path: '/api/module-configs/:module/:id',
    fixture: 'statusOk',
    note: 'module config update (overlay + module columns)',
  },
  {
    id: 'moduleConfigs.delete',
    method: 'DELETE',
    path: '/api/module-configs/:module/:id',
    fixture: 'statusOk',
    note: 'module config soft-delete',
  },

  // ── Provider accounts (provider-registry 3-2/6-1) ───────────────────────
  // Static `capabilities` route declared BEFORE the `:id` param route so the
  // loopback mock's first-match regex resolves it correctly.
  {
    id: 'providers.capabilities',
    method: 'GET',
    path: '/api/providers/capabilities',
    fixture: 'providerCapabilities',
    note: 'tier-2 capability registry (providers.<type>.models map + wire param map)',
  },
  {
    id: 'providers.list',
    method: 'GET',
    path: '/api/providers',
    fixture: 'providerList',
    note: 'provider account list (grouped by type, account-shaped)',
  },
  {
    id: 'providers.get',
    method: 'GET',
    path: '/api/providers/:id',
    fixture: 'providerWrite',
    note: 'provider account read (merged object when referenced)',
  },
  {
    id: 'providers.create',
    method: 'POST',
    path: '/api/providers',
    fixture: 'providerWrite',
    note: 'provider account create ({type, account})',
  },
  {
    id: 'providers.update',
    method: 'PUT',
    path: '/api/providers/:id',
    fixture: 'providerWrite',
    note: 'provider account partial update ({account})',
  },
  {
    id: 'providers.delete',
    method: 'DELETE',
    path: '/api/providers/:id',
    fixture: 'statusOk',
    note: 'provider account soft-delete (409 + referencing_configs)',
  },
  {
    id: 'providers.refreshToken',
    method: 'POST',
    path: '/api/providers/soulbitscloud/refresh-token',
    fixture: 'providerRefresh',
    note: 'soulbitscloud token refresh (cloud-mode seed/rotation)',
  },
  {
    id: 'providers.verify',
    method: 'POST',
    path: '/api/providers/verify',
    fixture: 'providerVerify',
    note: 'stateless credential/connectivity check (R10)',
  },
  {
    id: 'providers.models',
    method: 'POST',
    path: '/api/providers/models',
    fixture: 'providerModels',
    note: 'live model discovery recipe + account voices (R10)',
  },
  {
    id: 'providers.elevenlabsCloneVoice',
    method: 'POST',
    path: '/api/providers/elevenlabs/voices/clone',
    fixture: 'elevenLabsVoiceClone',
    note: 'Instant Voice Cloning — reference samples → voice id (2-4)',
  },
  {
    id: 'providers.elevenlabsVoiceDesign',
    method: 'POST',
    path: '/api/providers/elevenlabs/voices/design',
    fixture: 'elevenLabsVoiceDesign',
    note: 'Voice Design previews + save (2-4)',
  },

  // ── Sync client runtime (3-5) ───────────────────────────────────────────
  {
    id: 'syncClient.status',
    method: 'GET',
    path: '/api/sync/client/status',
    fixture: 'syncClientStatus',
    note: 'desktop-sync client status',
  },

  // ── Sync-group key lifecycle (7-2, consumed by 7-3) ─────────────────────
  {
    id: 'syncGroup.keyStatus',
    method: 'GET',
    path: '/api/sync/group/key-status',
    fixture: 'syncGroupKeyStatus',
    note: 'sync-group key state (never key material)',
  },
  {
    id: 'syncGroup.init',
    method: 'POST',
    path: '/api/sync/group/init',
    fixture: 'syncGroupKeyStatus',
    note: 'mint the group key (create sync group)',
  },
  {
    id: 'syncGroup.import',
    method: 'POST',
    path: '/api/sync/group/import',
    fixture: 'syncGroupKeyStatus',
    note: 'install an escrowed group key (join)',
  },
  {
    id: 'syncGroup.rotate',
    method: 'POST',
    path: '/api/sync/group/rotate',
    fixture: 'syncGroupKeyStatus',
    note: 'rotate the group key (reset sync key)',
  },
  {
    id: 'syncGroup.rotationRequired',
    method: 'POST',
    path: '/api/sync/group/rotation-required',
    fixture: 'syncGroupKeyStatus',
    note: 'relay the portal rotation-required flag',
  },

  // ── QR pairing mint + desktop cloud identity (plan 7-15, contract 1.5.0) ──
  // Desktop-first surfaces on the same management API (admin-key authed). The
  // phone consumes the LAN payload + the enrollment block; the cloud QR keeps
  // the portal shape. Declared here so the 1.5.0 endpoint manifest stays in
  // lockstep with the engine's canonical fixtures (drift CLI).
  {
    id: 'syncPairing.lan',
    method: 'POST',
    path: '/api/sync/pairing/lan',
    fixture: 'lanPairingPayload',
    note: 'mint the LAN QR pairing payload (desktop)',
  },
  {
    id: 'syncPairing.cloud',
    method: 'POST',
    path: '/api/sync/pairing/cloud',
    fixture: 'cloudPairingPayload',
    note: 'mint the cloud QR pairing payload (desktop)',
  },
  {
    id: 'cloud.account',
    method: 'GET',
    path: '/api/cloud/account',
    fixture: 'cloudAccountStatus',
    note: 'desktop cloud-account status (never a token)',
  },
  {
    id: 'cloud.signInStart',
    method: 'POST',
    path: '/api/cloud/signin/start',
    fixture: 'cloudSignInStart',
    note: 'start the loopback browser-OAuth sign-in (desktop)',
  },
  {
    id: 'cloud.signOut',
    method: 'POST',
    path: '/api/cloud/signin/signout',
    fixture: 'statusOk',
    note: 'clear the persisted desktop cloud session',
  },

  // ── Avatar (avatar feature 1-2/1-3; contract 1.13.0/1.14.0) ─────────────
  // The STAGE consumes exactly one avatar route today: the resolved manifest.
  // The snapshot (`GET /api/avatar/entities/:id/state`) is an app-facing read
  // outside the canonical fixture manifest, so it is covered by the avatar
  // service/store tests instead. Library + appearance CRUD live in the vendored
  // `@soulbitsai/avatar-profile-client` (not this transport manifest), so they
  // are deliberately absent here until a library surface consumes them.
  {
    id: 'avatarLibrary.list',
    method: 'GET',
    path: '/api/avatar/library',
    fixture: 'avatarLibraryPage',
    note: 'library list (set-backed and loose items)',
  },
  {
    id: 'avatarLibrary.create',
    method: 'POST',
    path: '/api/avatar/library',
    fixture: 'avatarLibraryItem',
    note: 'library item create (files import)',
  },
  {
    id: 'avatarLibrary.get',
    method: 'GET',
    path: '/api/avatar/library/:id',
    fixture: 'avatarLibraryItem',
    note: 'library item detail',
  },
  {
    id: 'avatarLibrary.update',
    method: 'PUT',
    path: '/api/avatar/library/:id',
    fixture: 'avatarLibraryItem',
    note: 'library item update (description/manifest)',
  },
  {
    id: 'avatarLibrary.delete',
    method: 'DELETE',
    path: '/api/avatar/library/:id',
    fixture: 'statusOk',
    note: 'library item soft-delete',
  },
  {
    id: 'avatarLibrary.manifest',
    method: 'GET',
    path: '/api/avatar/library/:id/manifest',
    fixture: 'avatarManifest',
    note: 'resolved variant manifest + id-addressed asset URLs (stage mount)',
  },
  {
    id: 'avatarLibrary.export',
    method: 'GET',
    path: '/api/avatar/library/:id/export',
    fixture: 'statusOk',
    note: 'single-look .sba export (409 not_a_design for non-designs)',
  },
  {
    id: 'avatarLibrary.importAssets',
    method: 'POST',
    path: '/api/avatar/library/:id/assets',
    fixture: 'avatarImportResult',
    note: 'multipart asset import',
  },
  {
    id: 'avatarLibrary.installBundle',
    method: 'POST',
    path: '/api/avatar/library/install-bundle',
    fixture: 'avatarBundleInstallResult',
    note: 'idempotent .sba install (set/looks/outfits/card)',
  },
  {
    id: 'avatarLibrary.inspectBundle',
    method: 'POST',
    path: '/api/avatar/library/inspect-bundle',
    fixture: 'avatarBundleInspectResult',
    note: 'summary before install (validates without extracting)',
  },
  {
    id: 'avatarSets.list',
    method: 'GET',
    path: '/api/avatar/sets',
    fixture: 'avatarSetList',
    note: 'installed avatar sets',
  },
  {
    id: 'avatarSets.get',
    method: 'GET',
    path: '/api/avatar/sets/:id',
    fixture: 'avatarSet',
    note: 'one set with its looks and outfit rows',
  },
  {
    id: 'avatarSets.export',
    method: 'GET',
    path: '/api/avatar/sets/:id/export',
    fixture: 'statusOk',
    note: 'whole-set .sba export',
  },
  {
    id: 'avatarSets.delete',
    method: 'DELETE',
    path: '/api/avatar/sets/:id',
    fixture: 'statusOk',
    note: 'remove a set',
  },
  {
    id: 'avatarSets.card',
    method: 'POST',
    path: '/api/avatar/sets/:id/card',
    fixture: 'avatarSetCardOverwrite',
    note: 'changed-card action (overwrite/copy)',
  },
  {
    id: 'characterProfiles.cardBackups',
    method: 'GET',
    path: '/api/character-profiles/:id/card-backups',
    fixture: 'characterCardBackups',
    note: 'a profile card backups list',
  },
  {
    id: 'characterProfiles.cardBackup',
    method: 'GET',
    path: '/api/character-profiles/:id/card-backups/:backupId',
    fixture: 'statusOk',
    note: 'download one card backup (binary)',
  },
  {
    id: 'characterProfiles.restoreCardBackup',
    method: 'POST',
    path: '/api/character-profiles/:id/card-backups/:backupId/restore',
    fixture: 'characterCardRestore',
    note: 'restore a card backup (keeps a restore point)',
  },
  {
    id: 'avatarAppearances.list',
    method: 'GET',
    path: '/api/avatar/characters/:profileId/appearances',
    fixture: 'avatarAppearanceList',
    note: 'appearance bindings of a profile',
  },
  {
    id: 'avatarAppearances.create',
    method: 'POST',
    path: '/api/avatar/characters/:profileId/appearances',
    fixture: 'avatarAppearance',
    note: 'create a binding (outfit_row_id or library_item_id)',
  },
  {
    id: 'avatarAppearances.update',
    method: 'PUT',
    path: '/api/avatar/characters/:profileId/appearances/:appearanceId',
    fixture: 'avatarAppearance',
    note: 'update a binding',
  },
  {
    id: 'avatarAppearances.delete',
    method: 'DELETE',
    path: '/api/avatar/characters/:profileId/appearances/:appearanceId',
    fixture: 'statusOk',
    note: 'soft-delete a binding',
  },
  {
    id: 'avatarAppearances.manifest',
    method: 'GET',
    path: '/api/avatar/characters/:profileId/appearances/:appearanceId/manifest',
    fixture: 'avatarAppearanceDocument',
    note: 'appearance-level document for a stance (stage seed/re-seed)',
  },
  {
    id: 'avatarAppearances.bindSet',
    method: 'POST',
    path: '/api/avatar/characters/:profileId/appearances/bind-set',
    fixture: 'avatarBindSetResult',
    note: 'bind every outfit of a set to a profile',
  },
  {
    id: 'avatarRelationship.get',
    method: 'GET',
    path: '/api/avatar/entities/:id/relationships/:partnerId',
    fixture: 'avatarRelationship',
    note: 'Bond card: effective meters, tier badge and permanent unlocks (8-5)',
  },

  // ── Cross-entity stats (3-4 follow-up) ──────────────────────────────────
  {
    id: 'stats.characters',
    method: 'GET',
    path: '/api/stats/characters',
    fixture: 'characterStats',
    note: 'per-entity likes/chats',
  },

  // ── Backup & restore (2-6) ──────────────────────────────────────────────
  {
    id: 'backup.dataVersion',
    method: 'GET',
    path: '/api/backup/data-version',
    fixture: 'dataVersion',
    note: 'skip-if-unchanged marker',
  },
  {
    id: 'backup.targets',
    method: 'GET',
    path: '/api/backup/targets',
    fixture: 'backupTargets',
    note: 'selectable target types',
  },

  // ── Engine logs (plan 7-11) ─────────────────────────────────────────────
  // The Dev-Tools log surface, re-scoped to the loopback token (paths
  // unchanged). Read + verbosity control; the WS stream is exercised
  // separately by EngineLogStream's tests (it is not a REST manifest entry).
  {
    id: 'engineLogs.list',
    method: 'GET',
    path: '/api/development/logs',
    fixture: 'engineLogsPage',
    note: 'ring-buffer log query (filters + pagination)',
  },
  {
    id: 'engineLogs.count',
    method: 'GET',
    path: '/api/development/logs/count',
    fixture: 'engineLogCount',
    note: 'visible ring-buffer entry count',
  },
  {
    id: 'engineLogs.components',
    method: 'GET',
    path: '/api/development/logs/components',
    fixture: 'engineLogComponents',
    note: 'unique component names',
  },
  {
    id: 'engineLogs.entities',
    method: 'GET',
    path: '/api/development/logs/entities',
    fixture: 'engineLogEntities',
    note: 'unique entity ids',
  },
  {
    id: 'engineLogs.promptTypes',
    method: 'GET',
    path: '/api/development/logs/prompt-types',
    fixture: 'engineLogPromptTypes',
    note: 'unique prompt types',
  },
  {
    id: 'engineLogs.getLevels',
    method: 'GET',
    path: '/api/development/logs/level',
    fixture: 'engineLogLevels',
    note: 'runtime verbosity config read',
  },
  {
    id: 'engineLogs.setLevels',
    method: 'PUT',
    path: '/api/development/logs/level',
    fixture: 'engineLogLevelOk',
    note: 'runtime verbosity config write',
  },

  // ── Local speech model (local Silero VAD, contract 1.23.0) ──────────────
  {
    id: 'models.vadStatus',
    method: 'GET',
    path: '/api/models/vad',
    fixture: 'vadModelStatus',
    note: 'local Silero speech model status (absent/downloading/ready/failed)',
  },
  {
    id: 'models.vadDownload',
    method: 'POST',
    path: '/api/models/vad/download',
    fixture: 'vadModelStatus',
    note: 'start the verified local speech model download',
  },
];
