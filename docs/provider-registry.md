# Provider Registry & Config UX

> **Workstream:** `provider-registry` (plan
> [`../.current_work/provider-registry/plan.md`](../.current_work/provider-registry/plan.md),
> summary [`../.current_work/provider-registry/summary.md`](../.current_work/provider-registry/summary.md)).
> Shipped as **one engine+app release on the dev channel** (owner ruling A4).
> This document is the app-side architecture note; the wire surface it depends
> on is pinned by the **engine-contract gates** at contract version **1.6.0**
> (see [`engine-contract-gates.md`](engine-contract-gates.md)).

The app is a thin client over the embedded engine's management API. Provider
configuration lives **entirely engine-side** — the app holds no schema and no
provider tables of its own. This note describes how the app models and edits
that configuration after the provider-registry workstream.

## The three layers: accounts vs overlays vs catalog

Provider configuration is split into three layers. Keeping them distinct is
the core of the redesign (plan §3.1/§3.2): a credential is entered **once** and
reused, while per-use tuning lives on the module config.

| Layer | What it is | Where it lives | Edited on |
|---|---|---|---|
| **Account** | A shared credential + endpoint for one provider *type* (`name`, `api_key`, `base_url`, typed `extra`). One row per real credential. | Engine `provider_accounts` table | **Providers** screen (`ProvidersScreen`) |
| **Overlay** | Per-module-config capability values: the `model` + sampling params + provider-specific params for *this* module's use of an account. | Module config's `capability_json` | **Module config editor** (`ModuleConfigEditScreen`) |
| **Catalog** | The tier-2 capability catalog — known models/voices with metadata (context, modalities, param support). Offline-first; the picker's default source. | `GET /api/providers/capabilities` | Read-only (picker + provenance chips) |

- **Accounts** are managed by `src/services/engine/repositories/providers.ts`
  (`listAccounts` / `getAccount` / `createAccount` / `updateAccount` /
  `deleteAccount` / `isAccountInUse`). The account-shaped API replaced the
  retired per-type `provider_config_*` surface.
- **Overlays** are the `capability_json` blob on each module config. Module
  configs reference their credential by `provider_account_id` (STT carries a
  pair: `transcription_provider_account_id` + `vad_provider_account_id`;
  cognition carries an optional second slot referenced by
  `decision_provider_account_id`).
- **The catalog** is served by the engine and consumed through
  `useProviderCapabilityCatalog` — a failed/unreachable fetch degrades to the
  bundled fallback so the pickers still render.

### The 14 provider types

Competitor removal (R9, plan §11) deleted three competitor providers entirely
— clients, configs, sync tables and every app-side trace — leaving **13**
provider types; **OpenCode Go** (`opencodego`, the OpenCode Go / Go Plus / Go
Teams subscription) joins as the 14th. It serves chat models for the four
chat-family modules and embeddings for RAG, but has no speech client, so the
provider pickers offer it for Backend, Cognition, Movement, Vision and RAG
only (never TTS, STT, VAD or Imagination):

`openai`, `anthropic`, `google`, `xai`, `mistral`, `openrouter`,
`elevenlabs`, `openaicompatible`, `opencodego`, `ollama`, `localai`,
`comfyui`, `soulvoice`, `soulbitscloud`.

`opencodego`'s account is a required **OpenCode Console key** plus an optional
`base_url` service-root override (empty = `https://opencode.ai/inference/go`;
the chat, models and embeddings paths derive from it). The same account is
reused by the chat modules, RAG (where the capability model id maps to the
embedding model and defaults to `qwen3-embedding-8b`) and the cognition
decision slot (`decision` capability, model defaults to `jev-1.14`). The stable
`x-opencode-session` header and the self-identifying User-Agent are
engine-owned, so the app carries no auth-style/fingerprint fields for it.

`soulbitscloud` is **system-managed**: its account is written automatically
when you sign in (see *Seeding* below) and is never user-editable
(`accountFieldSchemas.isAccountManaged`).

## The verify state machine

"Test key" runs `POST /api/providers/verify` — a stateless credential probe —
and maps the result onto a **6-state** taxonomy held across every provider type
(`ProviderVerifyState`). Every verdict is HTTP 200; a non-`valid` state is a
legitimate result, not a transport error.

| State | Meaning | Chip colour |
|---|---|---|
| `valid` | Credential accepted. | success |
| `invalid` | Credential rejected (bad key). | error |
| `blocked` | Account blocked / banned by the provider. | error |
| `throttled` | Rate-limited / quota exhausted. | warning |
| `scope_limited` | Key valid but lacks the scope the module needs. | warning |
| `unreachable` | Transport failure — provider could not be reached. | muted |

The response may carry a provider-specific `payload` (ElevenLabs tier +
character quota, OpenRouter budgets, ComfyUI VRAM, versions) which the
Providers screen renders alongside the chip. Verify **auto-runs once after
save**; `unreachable` is also the client-side fallback when the request itself
throws.

## Discovery recipes (live model / voice lists)

`POST /api/providers/models` executes the provider's **discovery recipe** and
returns `{models: ModelInfo[], voices?: VoiceInfo[]}`. The recipe is
provider-specific and owned by the engine:

- **ElevenLabs** returns its `voices` envelope (live-only, never catalogued).
- **ComfyUI** enumerates per-node `object_info`.
- **Soulvoice** fans out per capability.
- **SoulbitsCloud** returns the gateway catalog with `meta.model_type` /
  `meta.min_tier` (used by seeding's model selection).
- **OpenCode Go** reads the Go model list (`/inference/go/v1/models` — a
  different prefix from the chat base); free-tier models answer `403` from
  non-OpenCode clients and surface as `scope_limited`. Its live listing is
  chat/text descriptors only; the RAG embedding model `qwen3-embedding-8b`
  comes from the offline capability catalog (`embedding` tag).

The app wraps this in `src/services/providers/providerModelFetch.ts`, which
**caches** results keyed by `(type, module, base_url, api-key tail)` so
re-selecting an account reuses the last result instead of re-hitting the
provider. A provider-side listing failure comes back as HTTP 200 with an empty
list plus `error`, so a failed discovery degrades to `models: []` and the
picker keeps its free-text "Custom…" path. In the module form this is the
**"Fetch from provider"** action — the on-demand live refresh on top of the
offline-first catalog.

## The Providers screen

`ProvidersScreen` (Settings → **Providers**; `providers` i18n namespace) is the
central account-management surface (phase 6-2):

- Accounts **grouped by provider type** (variant-filtered), each row showing the
  name, a **masked key** (`sk-…1234`), the `base_url` when set, and an
  **in-use badge**.
- **Test key** → the verify chip + payload (above); auto-runs after save.
- **Delete** is guarded: a `409 provider_in_use` surfaces the engine's
  `referencing_configs` list ("Module configs referencing it must be updated
  first"), so an account that a live module config still points at cannot be
  removed by accident.

> The engine returns `api_key` **unmasked** to this single-user local client so
> a saved account can be re-verified without a second round-trip; the screen
> masks it in the UI.

The shared `AccountForm` (`src/components/providers/AccountForm.tsx`) renders
the per-type **account schema** (`src/constants/accountFieldSchemas.ts`) and is
reused by the module form's "Add account…" flow. The account/capability field
split is owned by two schema modules: `accountFieldSchemas.ts` (account fields)
and `providerFieldSchemas.ts` (capability-only fields).

## The module-config form

`ModuleConfigEditScreen` is the final 4-section shape (phases 2-2 + 6-3):

**Provider → Account → Capability → Module.**

- **Account picker** — existing accounts of the chosen type, with **"Add
  account…"** opening the shared `AccountForm`. It **auto-collapses to a
  caption** when only one account exists (`AccountPicker`).
- **Capability** — the **model picker is catalog-backed** (offline-first) with
  **"Fetch from provider"** as the on-demand live refresh (`CatalogModelSelect`),
  **provenance chips** (detected / known / assumed / overridden) and a retained
  **Custom…** escape. ElevenLabs voices come from the models-route `voices`
  envelope. The **preset dropdown** (`SamplingPresetSelect`) sits here too.
  The decision and RAG (embedding) slots guard their live lists in
  `liveModelsForModule`: the decision slot keeps only declared `decision`
  entries; the RAG slot keeps entries declaring `embedding` and entries with no
  capability information at all (untyped/local servers), hides entries that
  declare other capabilities (chat, text-to-speech, vision-only, …), and falls
  back to the offline catalogue when the guarded list is empty or the fetch
  errored. The RAG discovery request is unchanged (`module: 'rag'`), and no
  other slot's passthrough changes.
- **Param warnings** — unsupported parameters (from `ModelInfo.param_support` /
  capabilities) are hidden in Simple mode and shown as a warning chip in
  Advanced mode, but are **never hard-blocked** (R12). Sparse coverage ⇒
  undefined means no warning.
- **Account-switch revalidation** (plan §3.2) — switching account re-validates
  the overlay's model/voice refs against the new account's live list; stale refs
  are marked "re-fetch / choose replacement" and never silently dropped. Live
  fetches are debounced and cached.
- **STT dual-slot** — the STT module renders **two** full
  provider+account+capability sub-forms (transcription + VAD). The two slots no
  longer share one provider list: transcription offers every provider with a
  transcription client (incl. `soulvoice` and the experimental `ollama`),
  while **VAD offers only `soulbitscloud` + `soulvoice`** — the two providers
  with real VAD clients (`STT_SLOT_PROVIDER_OPTIONS`).
- **Cognition decision dual-slot** — the Cognition module may add an optional
  second provider slot for a **decision model** (`DECISION_PROVIDERS` /
  `COGNITION_DECISION_PROVIDER_OPTIONS`; in order `opencodego`, `openrouter`
  and `openaicompatible` — the local single-model server such as llama.cpp;
  `opencodego` seeds `jev-1.14`, the other two start with an empty model and
  OpenRouter requires one while the local server may save an empty model). It
  is a `Provider → Account → Capability` card below the main cognition LLM
  card with a model-only capability scope (`decision` tag; chat pickers exclude
  decision rows and decision models exclude chat rows — the decision slot's
  catalogue filter is strict: only rows declaring the `decision` capability are
  offered, so the general "unknown ⇒ don't hide" rule does not apply there), an
  `Off (use the chat model)` / `"disabled"` empty state, and a per-call
  **Use the decision model for** checklist of four switches, in order:
  **Expression selection (face + stance) and reveal choice** (default on) and
  the three further calls, default off — **Feelings** (`emotion`: *let the
  decision model score how this turn changes each of the eight feelings; the
  chat model still writes the reply*), **Recon / self-reflection** (`recon`:
  *let the decision model decide whether the character corrects its reply or
  adds a follow-up; the chat model still writes any added text*) and
  **Outreach** (`outreach`: *let the decision model decide whether the
  character wants to reach out and to whom; the chat model still writes the
  message and inner thoughts*). The persisted `decision_calls_json` carries all
  four flags (`expression`, `emotion`, `recon`, `outreach`) and an active slot
  saves all four; a body saved with only `expression` loads the three new
  switches off and saves all four. No floor/threshold fields are exposed in the
  screen (engine defaults). OpenCode Go and
  OpenRouter run live discovery with `module=decision` (on account selection
  with the usual debounce/revalidation, plus **Fetch from provider**), guard the
  result to entries declaring the `decision` capability, and fall back to the
  static catalogue's decision rows (by their labels, notes included) plus
  **Custom model…** when that leaves nothing or the fetch fails, errors or times
  out — so an engine without decision-aware discovery still shows the
  catalogue. Labels come from the live list when used, otherwise from the
  catalogue; a saved model absent from both stays visible as the current value.
  The local OpenAI-compatible server sends no discovery and uses the account's
  required base URL and optional key and a free-text model. The card carries
  the fallback sentence (*the chat model answers as usual*), the privacy notice
  (*these calls send the conversation's context to the provider chosen here*)
  and a provider-dependent cost notice: *decision models are billed per use on
  OpenCode Go, at list price* (default/off), *billed per use by OpenRouter, at
  each model's listed price*, or *these calls go to the server you configured;
  there is no per-use cost*. A store build filters the decision provider list
  to Soulbits Cloud (none today) and hides the slot; cognition configs wired to
  a non-cloud decision provider are filtered/locked like STT's slots. The
  engine wire shape is the nested `decision` object (`provider`,
  `provider_account_id`, `capability_json`, `calls`) introduced in management
  contract **1.17.0**, mapped by `repositories/modules.ts` to the flat
  `decision_provider`, `decision_provider_account_id`,
  `decision_capability_json` and `decision_calls_json` columns
  (`CognitionConfig`); an empty slot omits the nested object, a configured
  slot with a flat `decision_calls_json` of `'{}'` sends `{expression: true}`,
  and the screen writes all four flags for an active slot. Deleting an account a
  decision slot references is refused (409) and `isAccountInUse` counts
  decision account references. Seeding leaves the decision slot off/empty (no
  automatic decision account).

## Sampling presets

`sampling_preset_name` is a **dropdown** fed by the engine's
`GET /api/presets` (via `usePresets`), replacing the old free-text field.
Selecting a preset previews its values as chips.

> **Semantics (owner ruling A3):** a preset supplies **defaults**; explicit
> local values **override** it. The UI never claims the preset overrides local
> input, and local inputs stay enabled while a preset is selected.

## Seeding ensure-flow

Seeding is split (plan §5, ruling A9):

- **Engine = structural seeder** on an *empty* database: one `soulbitscloud`
  account with an empty `api_key`, plus one default config per seedable module
  type, **both** STT slots (transcription + VAD, VAD = `silero-vad`), the
  `qwen-35-9b` chat default, and imagination **skipped** (skip-when-no-model).
- **App = token + gap-fill** (`src/services/providers/seeding.ts`,
  `ensureSeededDefaults`). It runs on **every cloud authentication AND
  re-authentication / token renewal** (`auth:changed` + the bootstrap-signed-in
  path), and:
  1. **Token first — never flag-gated.** Ensure the `soulbitscloud` account
     exists and carries the *current* PASETO
     (`{api_key: <PASETO>, base_url: CLOUD_HOSTS.inference}`),
     update-if-exists (which subsumes rotation).
  2. **Gap-fill — guarded.** Per module type (×7) and per STT slot, if the user
     has **zero** live configs of that type/slot, create
     `Soulbits Cloud (default)` referencing the account, choosing the model from
     the gateway's `meta.model_type` / `meta.min_tier` with the static
     `SOULBITS_FALLBACK_MODELS` as the offline fallback. Existing configs are
     **never overwritten**; on fresh installs the engine already seeded
     everything, so this no-ops by design.

The gap-fill scan is gated by a persisted, **per-account** guard
(`seeding_done_v1:<accountId>`) so it runs once per account; failures log and
never block sign-in.

## Contract 1.6.0 — the wire surface

The provider surface re-targeted to `provider_accounts` and bumped the
management contract **1.5.0 → 1.6.0** (see
[`engine-contract-gates.md`](engine-contract-gates.md) for the gate mechanics).

| Endpoint | Purpose |
|---|---|
| `GET /api/providers` | Accounts grouped by type (account-shaped rows) |
| `GET /api/providers/:id` | Merged account+overlay object when referenced, else the account row |
| `POST /api/providers` | Create `{type, account}` (engine mints the id) |
| `PUT /api/providers/:id` | Partial merge `{account}` |
| `DELETE /api/providers/:id` | `409 provider_in_use` + `referencing_configs` |
| `POST /api/providers/verify` | Stateless credential check → `{state, detail?, payload?}` |
| `POST /api/providers/models` | Discovery recipe → `{models, voices?}` |
| `GET /api/providers/capabilities` | Tier-2 capability catalog |
| `GET /api/presets`, `GET /api/presets/:name` | Sampling presets (+ `params`) |

Module-config writes are **flat** (`{provider_account_id, capability_json, …}`)
— the engine resolves the account, so the app no longer mints provider-config
ids. The retired `POST /api/validate-provider` and `POST /api/models` routes are
gone.

## Where the code lives

| Concern | File |
|---|---|
| Accounts repository | `src/services/engine/repositories/providers.ts` |
| Verify / models / capabilities client | `src/services/engine/EngineApiClient.ts` |
| Live model/voice discovery + cache | `src/services/providers/providerModelFetch.ts` |
| Seeding ensure-flow | `src/services/providers/seeding.ts` |
| Account vs capability schemas | `src/constants/accountFieldSchemas.ts`, `providerFieldSchemas.ts` |
| Form section split | `src/constants/providerFieldSections.ts` |
| Providers screen | `src/screens/settings/ProvidersScreen.tsx` |
| Module config editor | `src/screens/config/ModuleConfigEditScreen.tsx` |
| Picker components | `src/components/config/{AccountPicker,CatalogModelSelect,SamplingPresetSelect,ProviderSlotSection}.tsx` |
| Shared account form | `src/components/providers/AccountForm.tsx` |
| Contract pin + endpoint manifest | `src/services/engine/engineContract.ts` |

## See also

- [`engine-contract-gates.md`](engine-contract-gates.md) — how the wire surface is pinned and gated.
- [`TESTING.md`](TESTING.md) — how the suites above are run.
- [`../.current_work/provider-registry/plan.md`](../.current_work/provider-registry/plan.md) — the approved design contract (R1–R12, A1–A11).
