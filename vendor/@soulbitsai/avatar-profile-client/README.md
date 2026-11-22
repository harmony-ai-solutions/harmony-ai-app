# @soulbitsai/avatar-profile-client

Typed client for the Soulbits avatar **management REST surface**, plus the
**expression-set editor model** and the **v1 gating authoring helpers** shared by
both hosts.

One package, two runtimes:

- **Desktop** (Wails webview) uses the default fetch transport against the
  same-origin management API.
- **App** (React Native) injects its own loopback transport (same shape).

Nothing in the core imports React, React Native or any host API. There is no
cache and no optimistic state: the client is plain request/response, and hosts
own their state layers.

> **Status: 0.x.** Semver applies from `0.1.0`: breaking changes bump the minor
> while the major is `0`. The wire contract (the engine's JSON tags and the
> expression-set schema) is versioned independently — see
> [Contract checks](#contract-checks).

```bash
npm install @soulbitsai/avatar-profile-client
```

## Model

```
host state ──► createAvatarClient({transport}) ──► engine management API
                     │                                  (/api/avatar/...)
                     ├── wire.ts      snake_case in/out, camelCase at the boundary
                     ├── expressionSet.ts  schema + editor model + idle rules
                     └── gating.ts    v1 plaintext gate authoring (author UX)
```

### 1. Client — `src/client.ts`

```ts
import { createAvatarClient } from "@soulbitsai/avatar-profile-client";

const client = createAvatarClient();           // same-origin fetch
// app:  createAvatarClient({ transport: loopbackTransport })
// other origin: createAvatarClient({ baseUrl: "http://127.0.0.1:8787" })

const items = await client.listLibrary();
const manifest = await client.getLibraryManifest(items[0].id);

await client.createAppearance(profileId, {
  libraryItemId: items[0].id,
  label: "Casual",
  visibility: "private",
  gatingText: "available once we have talked for a while",
  expressionKeys: ["joy", "neutral"],   // null = every key the vocabulary offers
  isActive: true,
});

const state = await client.getEntityState(entityId);
const bond = await client.getEntityRelationship(entityId, partnerId);
```

| area | methods |
| --- | --- |
| library | `listLibrary`, `getLibraryItem`, `createLibraryItem`, `updateLibraryItem`, `deleteLibraryItem`, `getLibraryManifest`, `exportLibraryItemBundle`, `installBundle`, `importLibraryAssets` |
| appearances | `listAppearances`, `createAppearance`, `updateAppearance`, `deleteAppearance` |
| assets (read) | `assetPath`, `assetPosterPath`, `assetThumbPath`, `assetMetaPath`, `getAssetMeta` |
| entity reads | `getEntityState`, `getEntityExpressionSet`, `getEntityRelationship` |

**Asset bytes are capability URLs, not client fetches.** `assetPath(id)` returns
`/api/avatar/assets/<id>`; the host draws it with its own authenticated loader and
caches it (the engine serves those bytes `immutable`). **The app hydrates asset
bytes on demand and caches them locally** — this client deliberately never pulls
them. Use `resolveUrl(path)` when the client has a `baseUrl` and the host needs an
absolute URL.

**Export** is the one binary call: `exportLibraryItemBundle(id)` returns the
`.sba` zip bytes (`Uint8Array`). The transport request carries `binary: true`; the
engine commits to the zip stream after the 404 check, so a mid-stream failure
surfaces as a truncated archive rather than an HTTP error.

**Imports are multipart.** Each `MultipartFile.field` is its multipart name; the
engine reads `kind_<field>` (or a shared `kind`), `background_token_<field>` and
`stacked_<field>` beside it:

```ts
await client.importLibraryAssets(itemId, {
  files: [{ field: "clip", filename: "idle.mp4", data: bytes }],
  fields: { kind_clip: "clip" },
});
```

### 2. Errors — typed rejects, never silent

Every failure (including a transport rejection) is an `AvatarClientError`:

```ts
interface AvatarClientError {
  code: string;         // engine reject code, or an HTTP class code
  reason?: string;      // the engine's `error` message
  fields?: Record<string, unknown>;  // structured extras (import per-file results)
  status?: number;
  body?: unknown;
}
```

Precedence: **an engine-sent `code` always wins over the HTTP class.** A 422 from
an import therefore surfaces `code: "too_long"`, not `unprocessable`, and its
`fields.results` carries the per-file outcome (`usable`, `reasons`, `warnings`).

Reject vocabulary (phase 1-3 gates + bundle installer, exported as
`REJECT_REASON_CODES`):

```
audio_track  interlaced  bit_depth  too_long  too_many_frames
oversize_dimensions  oversize_bytes  not_faststart  animated_still
sole_webm_source  watermark_detected  invalid_container  licence_missing
```

HTTP-class codes used when the engine sent no typed code: `bad_request`,
`unauthorized`, `forbidden`, `not_found`, `conflict`, `unprocessable`,
`server_error`, `unavailable`, `network_error`, `invalid_response`.

An import that is stored-but-unusable is **not** an error object per file: the
asset exists, flagged `usable: false` with reasons; use it to render the reject
badges. A 422 throws because the whole request wants the author's attention.

### 3. Expression-set editor — `src/expressionSet.ts`

`parse(raw)` mirrors the engine's Go validator (`avatar/registry.go`) rule for
rule, so both hosts get the same rejects without a round trip:

- version `1` only; unknown fields rejected at every level; keys match
  `^[a-z][a-z0-9_]{0,31}$`; `normal` (the legacy alias of `neutral`) rejected;
  duplicates rejected;
- `kind` is `expression | stance` (default `expression`); a core key can never be
  a stance;
- `source` is derived: core key ⇒ `core`, anything else ⇒ `custom`. A
  contradicting authored `source` is rejected;
- every non-core entry **requires a description** (it feeds vector selection and
  the classifier prompt);
- the nine **core.v1 keys** (Ekman8 + `neutral`) are materialized as
  always-present entries: **hideable, never removable**. A **visible
  expression-kind `neutral` must survive** — it is the one-step fallback floor;
- idle rules: `when.emotion` is an Ekman8 name **or `neutral`** (the engine's
  `Ekman8Emotions` map includes it) or `missing` (bounded `[0,1]`, the emotions
  `[0,10]`), `when.op` is `>=` or `<=`, `then.key` a visible expression and
  `then.stance` (when present) a visible stance;
- caps: 256 authored entries, 64 idle rules.

```ts
import { parse, serialize, validate, tryParse } from "@soulbitsai/avatar-profile-client";

const doc = parse(rawExpressionSet); // the "character.expressions" value; null = no registry
const issues = validate(rawExpressionSet); // [] when valid; fail-fast, like the engine
serialize(doc);                            // canonical engine JSON; throws if invalid
serialize(null);                           // "null" — clears the namespace
```

Validation is **fail-fast** exactly like Go: the first issue is the one the
engine would report (`ExpressionSetValidationError.code`). The issue codes mirror
the Go sentinels:

```
expression_set_schema   expression_set_version   expression_set_neutral
expression_entry_key    expression_entry_duplicate   expression_entry_kind
expression_entry_source expression_entry_description   expression_idle_rule
```

plus three editor-only codes the engine never reports: `expression_entry_locked`
(removing a core key), `expression_entry_unknown`, `expression_idle_rule_unknown`.

#### Editor model (pure, with undo/redo)

Every operation takes an `ExpressionSetEditorState` and returns a **new** state;
the previous documents ride in `past`/`future`. Every commit is re-validated, so
the model can never hold (or serialize) a document the engine would reject.

```ts
import {
  addEntry, setDescription, toggleHidden, removeEntry,
  addIdleRule, editIdleRule, removeIdleRule,
  idleRule, undo, redo, canUndo, canRedo, createEditorState, serializeEditor,
} from "@soulbitsai/avatar-profile-client";

let state = createEditorState(profileSetRaw);      // absent → empty core set
state = addEntry(state, { key: "smirk", description: "a knowing half-smile" });
state = toggleHidden(state, "disgust");
state = setDescription(state, "joy", "a warm, open smile");
state = addIdleRule(state, idleRule({ emotion: "joy", op: ">=", value: 6, key: "joy" }));
state = undo(state);
const json = serializeEditor(state);
```

`idleRule()` bounds-checks `emotion`/`op`/`value` (`idleRuleValueBounds()` exposes
the per-signal bounds); key visibility is checked when the rule joins a document.
`visibleExpressionKeys(doc)` / `visibleStanceKeys(doc)` feed the tiered pickers.

Constants exported for both editor tiers: `EKMAN8_NAMES`, `CORE_EXPRESSION_KEYS`,
`IDLE_RULE_EMOTIONS`, `RULE_OPS`, `MAX_EXPRESSION_ENTRIES`, `MAX_IDLE_RULES`.

### 4. Gating helpers — `src/gating.ts`

v1 gates are **inline plaintext per appearance binding**
(`character_appearances.gating_text`) and are prompt material. These helpers are
**author UX only**:

```ts
import { lintGatingText, GATING_TEXT_MAX_LENGTH } from "@soulbitsai/avatar-profile-client";

const lint = lintGatingText(text, { partners: ["Alexandra"] });
lint.ok;       // false only for an error-severity issue (length guard)
lint.issues;   // [{ code: "gating_text_mentions_another_partner", severity: "warning", ... }]
```

- **Length guard** (`gating_text_too_long`, error): default 280 Unicode code
  points. The engine column is unbounded `TEXT`; this is the author budget chosen
  so one gate stays a sentence or two inside the availability block. Override with
  `{ maxLength }`.
- **"Mentions another partner"** (`gating_text_mentions_another_partner`,
  warning): a heuristic over a small phrase list plus the display names the host
  passes (`partners`, names shorter than three characters ignored). A false
  positive costs one look; a true positive is the mistake that reads fine while
  editing one character and leaks in front of everyone else.

**This is not an isolation mechanism.** Engine-side partner isolation is
**structural**: `entity_relationships` is keyed `(entity_id, partner_id)` and the
availability block is computed for the session's partner only. Nothing authored
here can make partner B read partner A's progress, and no lint can weaken that.

## Wire contract and naming

The engine's REST payloads use Go `json` tags verbatim — **snake_case**
(`library_item_id`, `manifest_json`, `expression_keys_json`, `is_active`,
`reject_reasons`, `already_installed`, `missing_elapsed_days`, ...). `src/wire.ts`
mirrors them exactly and documents the **only** place they are unwrapped:
responses come back as camelCase `Avatar*` objects, and request bodies are built
with the snake_case keys. No snake_case key leaks out of `createAvatarClient`, and
no camelCase key is ever sent.

Two deliberate asymmetries, both the engine's:

- `expression_keys_json` / `stance_keys_json` are **sent** as a JSON array or
  `null`, but the row models render them as a JSON **string** containing the array
  (or `"null"`). The mappers accept both; `null` at the boundary means "every key
  the vocabulary offers".
- `is_active` rides the wire as `0`/`1` (the sync convention) and is a `boolean`
  at the boundary.

`Avatar*` string unions (`variant`, `kind`, `visibility`) are engine-constrained
today; the mappers tolerate unknown future values rather than throwing.
`visibility` may also be `""` — the engine's CHECK allows an unset coarse gate.

One known widening in the validator: JavaScript's `JSON.parse` discards the
numeric literal, so `{"version": 1.0}` is accepted as version `1` while Go's
`int` decoder rejects it (`cannot unmarshal number 1.0`). The client refuses every
version value it can still distinguish; hosts should write `1`, which is what
`serialize()` emits.

## Contract checks

Engine payload tags and the expression-set schema are **manually mirrored**. When
the engine changes either:

1. change the Go tag/validator rule,
2. change the sample or document in `test/fixtures/`,
3. change the TypeScript interface/validator (and the key list in
   `test/payload-fidelity.test.ts` when a field was added/removed),
4. all in the same coordinated change.

`test/payload-fidelity.test.ts` pins the **exact key set** of every REST fixture
and the snake_case naming; `test/expression-set.test.ts` replays the engine's whole
rejection table. A rename fails CI instead of shipping silently. This is manual
until schema generation from Go exists — see `test/fixtures/README.md` for the
per-fixture Go source of record.

## Development

```bash
npm install
npm run typecheck   # tsc --noEmit, strict
npm test            # vitest (pure logic, no DOM required)
npm run build       # tsup -> dist/index.js (ESM) + dist/index.cjs + .d.ts/.d.cts
```

CI (`.github/workflows/ci.yml`) runs typecheck, tests and the build on Node 20 and
22 for every push to `main` and every pull request.

### Publishing

**Publishing is gated on the operator.** Tagging `v<version>` (matching
`package.json`) triggers `.github/workflows/publish.yml`, which:

1. re-runs typecheck, tests and the build,
2. verifies the tag matches the package version,
3. **fails with a clear error when `NPM_TOKEN` is not configured**, and
4. publishes `@soulbitsai/avatar-profile-client` (`--access public`) only then.

The job also sits behind the `npm-publish` environment, so a manual reviewer can
be required. Before the first publish the operator has to create/hold the
`@soulbitsai` npm scope and add the `NPM_TOKEN` repository secret. Provenance
(`--provenance`) can be enabled afterwards; it is intentionally not on while the
wiring is pending.

## License

Apache-2.0 — see [LICENSE](./LICENSE). That file is the upstream Apache-2.0 text
and does not require a separate `NOTICE`; source files carry no per-file license
header (the repository-level license governs). Do not edit `LICENSE`.
