# Testing Strategy

> **UPDATE (2026-11-17, voice & context UX):** the `.current_work/tts-voice-ux/`
> plan (Phases 1-7) added data-layer suites (`modelCapabilities`,
> `useProviderCapabilityCatalog`, `EngineApiClient`, `engineApiMappers`,
> `engineContractConformance`, `engineRepositories`), config-UI suites
> (`ProviderSlotSection`, `TtsTestPanel`, `TtsTagPickerModal`,
> `ttsVoiceOptions`) and chat-UI suites (`chatDisplayPrefs`, `useEmotionState`,
> `EmotionBars`, `CharacterStateSheet`, `ChatSettingsSheet`, `MemoriesTab`,
> `KnowledgeTab`, `DocumentDetailsSheet`, `ChatConversationMenuModal`,
> `chatDetailCharacterState`). Current baseline: **247 unit suites / 2611 tests**
> (single `unit` project). The jest process still exits 1 with teardown noise
> ("Jest did not exit one second after the test run has completed") — judge by
> `Test Suites: N passed`, not the exit code. Prefer `--runInBand`: the full
> suite with 45 workers has known `chatDetail*` timeout flakes. RNTL v14
> `render`/`fireEvent` return Promises — await them.

> **UPDATE (2026-10-23, cloud engine-key ensure):** the `soulbitscloud` engine
> credential moved from the ≤1h account PASETO to a long-lived `sb_cloud_*` API
> key named "Soulbits Engine". New suite
> `src/services/cloud/__tests__/engineKeyEnsure.test.ts` covers
> find-and-reuse, mint-on-missing, newest-wins on duplicate names, write-once,
> the 5-key cap (no retry), signed-out no-op and single-flight. The
> `soulbitsTokenSync` and provider `seeding` suites were reworked to the new
> behavior (the stale-PASETO skip no longer applies to the key path; signed-out
> remains a no-op). Current baseline: **220 unit suites / 2231 tests** (single
> `unit` project).

> **UPDATE (2026-10-19, provider-registry 7-1):** the suite grew with the
> provider-registry workstream. New/updated suites cover the shared **provider
> accounts** model (`ProvidersScreen`, `AccountForm`, the `providers` repository
> adapter), the **catalog-backed pickers** (`CatalogModelSelect`,
> `SamplingPresetSelect`, `usePresets`), the **seeding ensure-flow**
> (`src/services/providers/__tests__/seeding.test.ts`), the account/capability
> schema split (`accountFieldSchemas`, `providerFieldSections`) and the
> reactivated provider pickers (`moduleConfiguration`). The **engine-contract
> gates** moved to contract version **1.6.0** (the accounts / verify / models /
> capabilities surface) — see [`docs/provider-registry.md`](provider-registry.md)
> for the architecture and
> [`docs/engine-contract-gates.md`](engine-contract-gates.md) for the gate
> mechanics. Three competitor providers were removed (R9).
>
> **UPDATE (2026-10-12, task 3-4):** the **integration** project and the
> **schema-parity / SQLite-driver** sections below are **historical**. The
> `__tests__/integration/` sync-protocol suites, the node SQLite shim
> (`better-sqlite3`) and the schema-parity tooling were deleted with the TS
> SQLite/sync stack. There is now a single jest project — **`unit`**:
>
> ```
> npm test          # = jest --selectProjects unit  (src/** + __tests__/**)
> ```
>
> The app's data layer is the embedded engine's management API; the engine
> adapter suites live under `src/services/engine/**`.
>
> **UPDATE (2026-10-12, task 5-1):** the retired schema-parity gate is replaced
> by **engine-contract gates** — see
> [`docs/engine-contract-gates.md`](engine-contract-gates.md). They live in the
> `unit` project (`engineContractConformance.test.ts` + `engineLoopbackSmoke.test.ts`)
> and run with `npm test`; no extra CI job is required. The `--maxWorkers`
> guidance below is retained only as history (the `better-sqlite3` cross-worker
> contamination it guarded against is gone with the SQLite stack).
>
> **UPDATE (2026-10-13, plan 7-11):** the suite is now **135 unit suites /
> 1146 tests**. The engine-log viewer added `EngineLogStream` (WS client),
> `EngineLogScreen` (view logic + render), `buildDiagnosticsReport` /
> `shareDiagnostics`, the `EngineApiClient` log-method tests, and the
> `engineContractConformance` / `engineLoopbackSmoke` additions for the 7 log
> endpoints.
>
> **UPDATE (2026-10-12, task 5-2):** the current suite is **124 unit suites /
> 998 tests** (single `unit` project), covering the embedded-engine work:
> engine host + lifecycle (`EngineHost`, `EngineService`, `EngineLifecycle`,
> `EngineDbKey`), iOS blind-tick (`IOSLifecycleWakeHandler`,
> `IOSMaintenanceScheduler`, `IOSLifecycleBridge`, `IOSLifecycleTelemetry`,
> `PushRelayClient`), backup (`BackupOrchestrator` + targets), the
> engine-contract gates (`engineContractConformance`, `engineLoopbackSmoke`),
> and the notification-permission module. The Integration / Migration rows in the
> tables below are **RETIRED** (their suites were deleted with the TS stack) —
> kept for history only. Every `src/database/**` reference below is likewise
> historical: the data layer is the embedded engine's management API
> (`src/services/engine/**`).

This document describes how the HarmonyAIChat React Native app is tested,
what kinds of tests exist, and how to add new ones.

## Test Pyramid

```
        ┌────────────────┐
        │   E2E (~3%)    │  Maestro in Docker (Android) + macOS runner (iOS)
        ├────────────────┤
        │ Integration    │  Jest + real SQLite (better-sqlite3) + jest-websocket-mock
        │   (~14%)       │  22 tests / 7 suites
        ├────────────────┤
        │  Unit (~86%)   │  Jest + RNTL
        │  132 tests     │  11 suites (repositories, migrations, compat, smoke)
        └────────────────┘
```

**Total: 154 tests (153 passing, 1 known-skipped)** across 18 suites.

## Where Tests Live

| Layer | Directory | Run Command |
|---|---|---|
| Unit | `src/**/__tests__/*.test.ts(x)`, `__tests__/**/*.test.ts(x)` (excl. integration) | `npx jest --selectProjects unit` |
| ~~Integration~~ (RETIRED) | ~~`__tests__/integration/**/*.test.ts`~~ | deleted with the TS stack (3-4) |
| ~~Migration~~ (RETIRED) | ~~`src/database/__tests__/migrations.*.test.ts`~~ | deleted with the TS stack (3-4) |
| E2E (Android) | `e2e/.maestro/*.yaml` | `docker compose -f e2e/docker-compose.yml up` |
| E2E (iOS) | `e2e/.maestro/*.yaml` | macOS GitHub Actions runner (nightly) |

### Unit Test Suites (11)

| Suite | File | Tests | What It Covers |
|---|---|---|---|
| Smoke | `nodeDatabase.smoke.test.ts` | 3 | `NodeDatabase` basic CRUD |
| Compat | `compat/nodeSide.test.ts` | 23 | NodeDatabase vs RN behavior compatibility |
| Snapshot | `migrations.snapshot.test.ts` | 3 | Migration schema snapshots (10 snapshots) |
| Roll-forward | `migrations.rollforward.test.ts` | 42 | All 44 migrations run forward, verify schema |
| Entities | `repositories/entities.test.ts` | 11 | Entity CRUD, CASCADE deletes |
| Characters | `repositories/characters.test.ts` | 14 | Character profile CRUD |
| Modules | `repositories/modules.test.ts` | 7 | Module config CRUD |
| Providers | `repositories/providers.test.ts` | 16 | Provider config CRUD (11 ported + 5 new) |
| Memories | `repositories/memories.test.ts` | 4 | Orphaned memory cleanup |
| Cross-repo | `repositories/cross-repo.test.ts` | 7 | Cross-repository referential integrity |
| App | `__tests__/App.test.tsx` | 1 | Root component smoke test (react-test-renderer) |

### Integration Test Suites (7)

| Suite | File | Tests | What It Covers |
|---|---|---|---|
| WSS Smoke | `wss.smoke.integration.test.ts` | 1 | WebSocket connection establishes |
| Sync Service | `syncService.integration.test.ts` | 8 | Happy-path sync flow |
| Conflicts | `sync.conflict.test.ts` | 3 | Conflict detection and resolution |
| Network | `sync.network.test.ts` | 3 | Reconnection and network resilience |
| Clock | `sync.clock.test.ts` | 3 | Clock drift handling |
| Failures | `sync.failures.test.ts` | 3 (1 skipped) | Error handling scenarios |
| Concurrent | `sync.concurrent.test.ts` | 2 | Concurrent sync sessions |

> **Note (2026-09-07):** the counts and suite tables above are the original test-framework-overhaul baseline
> and are no longer exhaustive — the suite has since grown to **146 unit suites / ~1300 tests + 13
> integration suites**, and migrations now run to **000046**. Waves since the overhaul added suites for, a.o.:
> sync version gating & rebuild (`syncVersionGating`, `syncRebuildRequired`, `wipeRebuild*`,
> `DatabaseContext.wipe`), critical sync waits (`syncAndWaitCritical`, D55 cases in `CharacterChatService`),
> tombstone-GC table parity (`syncGcTablesParity`), entity-ID minting (`entityIdUtils`), UTC timestamp
> parsing (`timestampUtc`), participant-key vectors (`interactionsParticipantKey`), failed-session/chat
> connection UX (`chatDetailConnectionState`, `chatDetailSessionError`, `EntitySession*`), and migration
> placeholders/roll-forward coverage. For the current per-feature coverage map see
> [`.current_work/entity-id-tombstone-integrity/6-1-CrossRepoVerification.md`](../.current_work/entity-id-tombstone-integrity/6-1-CrossRepoVerification.md).

## Running Tests Locally

### All Tests

```bash
npm test
```

Runs `test:unit` (isolated — see [Known Issue](#known-issue-better-sqlite3-cross-worker-contamination)) then `test:integration`.

### Unit Tests Only

```bash
npm run test:unit
```

This is the **recommended** way to run unit tests. It passes `--maxWorkers=16`.
The `--maxWorkers` value is a plain parallelism knob today — the
`better-sqlite3` cross-worker contamination it once guarded against is gone with
the SQLite stack (see the historical note below). It was lowered 45 → 16 after
the suite grew past ~250 files: at 45 workers the heavy RNTL screen suites
(ChatDetailScreen and friends) intermittently exceeded their per-test timeout
from scheduler starvation. The unit project also raises `testTimeout` to 15 s
for the same reason; raise the worker count only with evidence that the hosts
have the memory for it.

### Integration Tests Only

```bash
npm run test:integration
```

### Raw Jest (no isolation guard)

```bash
npm run test:raw
```

Equivalent to the old `jest` invocation — both projects, Jest's default worker
pool. Only use this when you specifically want the unmodified Jest behaviour;
it can trigger the contamination known issue.

### Known Issue: better-sqlite3 cross-worker contamination (historical)

> **Historical (task 3-4):** `better-sqlite3` and the `NodeDatabase` test shim
> were deleted with the SQLite stack, so this issue no longer exists. The note is
> retained for context; the `--maxWorkers` knob is now a plain parallelism
> setting.

The unit suites that exercise the real SQLite engine via `better-sqlite3`
(`NodeDatabase` — the smoke, compat, snapshot, roll-forward, repository and
cross-repo suites) can **intermittently fail with "Received function did not
throw"** on UNIQUE / FK / transaction-rollback assertions when two or more of
those files are assigned to the **same Jest worker**.

- **Symptom**: `expect(...).rejects.toThrow()` reports the DB operation did not
  throw, even though the same test passes in isolation.
- **Root cause**: a native-addon (better-sqlite3 12.x on Node 25) state
  interaction when multiple `:memory:` databases are created and torn down
  inside one worker process. Bisection ruled out `:memory:` sharing, global
  UNIQUE disabling, SQL-text collision, and the transaction implementation
  itself — the failure is GC/native-timing dependent and only manifests across
  a file boundary within a shared worker.
- **Trigger**: the default `jest` worker pool can place several DB test files
  in one worker; `--detectOpenHandles` (which forces serial execution) makes it
  deterministic.
- **Fix / workaround**: run unit tests with `--maxWorkers` greater than or equal
  to the number of unit test files so each file gets its own worker (no sharing
  → no contamination). The `test:unit` script sets `--maxWorkers=16` today
  (lowered from 45 once the DB stack was removed and the suite grew past 250
  files; see the parallelism note above).
- **Related fix**: `NodeDatabase` no longer applies `PRAGMA journal_mode = WAL`
  to `:memory:` databases — WAL is meaningless for in-memory DBs and asking
  better-sqlite3 to switch an in-memory DB into WAL mode hangs the native
  addon outright (reproduced standalone). WAL is still applied to file-backed
  test databases.

### Migration Tests (Snapshot + Roll-forward)

```bash
npx jest --selectProjects unit --testPathPatterns migrations
```

When you intentionally change the schema, update snapshots:

```bash
npx jest --selectProjects unit --testPathPatterns migrations --updateSnapshot
```

Review the diff carefully before committing.

### Type Check

```bash
npx tsc --noEmit
```

### E2E Tests (Android)

Requires Docker Desktop with KVM support (validated on Windows 11 + WSL2 + Docker Desktop, July 2026).

```bash
# 1. Build APK with E2E gradle properties (use the helper script)
./e2e/build-apk.sh              # Linux/macOS/WSL
# .\e2e\build-apk.ps1           # Windows PowerShell
# This builds the JS-bundled devRelease APK and copies it to e2e/app-debug.apk

# 2. Build Soulbits Engine image locally (in harmony-link-private repo)
cd ../harmony-link-private
docker build -t soulbits/harmony-link:latest .

# 3. Start the stack
cd ../harmony-ai-app
docker compose -f e2e/docker-compose.yml up
```

> **Note:** The compose file uses the locally-built image
> `soulbits/harmony-link:latest` with `pull_policy: never` (it is not published
> to a Docker registry — build it first, as above). CI does the same:
> `.github/workflows/e2e-android.yml` checks out `harmony-link-private` and runs
> `docker build`. Engine configuration uses the `SE_*` env namespace (plan 7-13).

### E2E Tests (iOS — currently deferred)

> **Status (July 2026):** The `.github/workflows/e2e-ios.yml` workflow exists
> but is **not triggered**. iOS E2E is excluded until the Android stack is
> validated end-to-end. See `docs/future-work.md` item #21.

macOS only. Runs via GitHub Actions on the macos-latest runner. See `e2e/README.md` for manual invocation instructions.

## CI

### Workflows

| Workflow | Trigger | What It Runs |
|---|---|---|
| `.github/workflows/test.yml` | Every PR | TypeScript type check, unit tests (incl. engine-contract gates), lint; plus the optional `contract-drift` job (engine-repo version check, runs when `HARMONY_LINK_REPO_PAT` is set) |
| `.github/workflows/e2e-android.yml` | Nightly (03:00 UTC) + manual | Full Android E2E suite in Docker |
| `.github/workflows/e2e-ios.yml` | Nightly (03:00 UTC) + manual | Full iOS E2E suite on macOS runner |
| `.github/workflows/build-release.yml` | Tag push | Release build (gated on `test`) |

> The former `schema-parity.yml` workflow was deleted with the TS stack (3-4); its
> role is now covered by the engine-contract gates documented in
> [`docs/engine-contract-gates.md`](engine-contract-gates.md).

### Run Cadence

- **Every PR**: type-check + unit tests (incl. engine-contract conformance + loopback smoke) + lint
- **Nightly (03:00 UTC)**: full Android E2E (Docker) + iOS E2E (macOS runner)
- **Pre-release**: all of the above must pass before the release build starts

## Architecture Decisions

These are deliberate, not accidental. Read this section before proposing changes.

### Stay on Jest 30 (not Vitest)

Vitest's React Native support is still beta as of mid-2026 (`vitest-native` plugin achieves ~85% pass rate on real-world suites). Jest 30 + `@react-native/jest-preset` is the canonical path endorsed by the React Native team. **Re-evaluate Vitest in ~12 months** (see `docs/future-work.md`).

### `better-sqlite3` as Node SQLite driver (not `node:sqlite`)

`node:sqlite` (Node 22+, Stability 1.1) does not support SQLCipher and has a different API shape. `better-sqlite3` is synchronous, fast, and has no RN-native dependencies. It wraps the same SQLite C library that `react-native-sqlite-storage` uses on device. **Re-evaluate `node:sqlite` when it reaches Stability 2** (see `docs/future-work.md`).

### Database abstraction via interface

Production uses `react-native-sqlite-storage` with SQLCipher via the `ReactNativeDatabase` adapter (`src/database/reactNativeDatabase.ts`). Tests cannot use this (it requires the native RN runtime). The `Database` interface (`src/database/types.ts`) lets production and tests share repository code while swapping the underlying driver. Tests use `NodeDatabase` (`src/database/__test_utils__/nodeDatabase.ts`) backed by `better-sqlite3`, injected via Jest's `moduleNameMapper`.

### SQLCipher verified by on-device smoke test only

SQLCipher encryption is not supported by any Node SQLite driver. Most repository and migration tests don't depend on encryption behavior — they care about SQL semantics, which are identical with or without encryption. A small on-device smoke test (see `docs/future-work.md`) verifies encryption end-to-end before each release.

### Engine-contract gates (replaced schema parity)

The app no longer keeps a schema, so there is nothing to keep "in parity" — but
every read/write goes over the embedded engine's management REST API. The retired
dump-and-diff parity gate is replaced by the **engine-contract gates**: a
contract-version pin (`ENGINE_CONTRACT_VERSION`), shared management-API wire
fixtures with mapper conformance, an endpoint manifest and a loopback-transport
smoke. See [`docs/engine-contract-gates.md`](engine-contract-gates.md).

### Maestro over Detox for E2E

Detox officially supports React Native 0.77–0.84. This repo is on RN 0.86. Maestro works at the black-box UI level and is not tied to a specific RN version. Android E2E runs in Docker Compose (budtmo/docker-android emulator + harmony-link backend + maestro-runner). iOS E2E runs on macOS GitHub Actions runners.

## Adding a New Test

### Walkthrough: Unit Test for a Repository

```typescript
// src/database/__tests__/repositories/<name>.test.ts
import {useFreshDatabase} from '../repositoryFixtures';
import * as repo from '../../repositories/<name>';

describe('<name> repository', () => {
  const {getDb} = useFreshDatabase();

  it('creates a record', async () => {
    const result = await repo.create({id: 'test-1', ...});
    expect(result).toBeDefined();
    expect(result.id).toBe('test-1');
  });

  it('deletes a record', async () => {
    await repo.create({id: 'test-1', ...});
    await repo.delete('test-1');
    const found = await repo.get('test-1');
    expect(found).toBeNull();
  });
});
```

Run: `npx jest --selectProjects unit`.

### Walkthrough: Integration Test for a Sync Scenario

```typescript
// __tests__/integration/sync.<scenario>.test.ts
import {HarmonyLinkMockServer} from './helpers';
import {runFullSync} from './helpers';

describe('sync <scenario>', () => {
  let server: HarmonyLinkMockServer;

  beforeEach(() => { server = new HarmonyLinkMockServer(); });
  afterEach(() => server.close());

  it('handles the scenario', async () => {
    // Configure mock server expectations
    server.expectMessage('sync:request', () => ({status: 'ok'}));
    await runFullSync();
    expect(server.receivedEvents).toContainEqual(
      expect.objectContaining({type: 'sync:completed'})
    );
  });
});
```

Run: `npx jest --selectProjects integration`.

### Walkthrough: Maestro E2E Flow

1. Create `e2e/.maestro/<NN>-<name>.yaml` (NN = next available number, e.g., `04-send-message.yaml`)
2. Use `launchApp: clearState: true` for isolation
3. Test locally: `docker compose -f e2e/docker-compose.yml up maestro-runner`

Example flow:

```yaml
appId: ai.soulbits.chat
---
- launchApp:
    clearState: true
- tapOn: "Connect"
- assertVisible: "Connection Status"
```

### Walkthrough: Migration Change (historical — the app no longer keeps a schema)

> The app has no migrations or schema since task 3-4; the engine owns them. This
> walkthrough is retained for historical context.

1. Add a new numbered file in `src/database/migrations/`: `000029_description.ts`
2. Export the SQL string
3. Register it in `src/database/migrations.ts`
4. Run snapshot update: `npx jest --selectProjects unit --testPathPatterns migrations --updateSnapshot`
5. Review the snapshot diff carefully
6. If the schema changed, coordinate with the Go team — update `harmony-link-private` migration too
7. (Retired — `npm run schema:dump` and `schema/rn-schema.json` were deleted with the parity tooling.)
8. Commit both the migration and the updated snapshots/baseline

## Troubleshooting

### "Cannot find module 'better-sqlite3'"

Install dev dependencies:

```bash
npm install
```

### "better-sqlite3 build failed"

This is a native module. Install build tools:

- **Windows**: Visual Studio Build Tools (select "Desktop development with C++")
- **macOS**: `xcode-select --install`
- **Linux**: `apt install build-essential python3`

### Snapshot Test Fails After Migration Change

The snapshot test is working as designed. Review the diff — if the change is intentional:

```bash
npx jest --selectProjects unit --testPathPatterns migrations --updateSnapshot
```

Commit the updated snapshot together with the migration.

### Integration Test Times Out

Check that `HarmonyLinkMockServer` is responding to all expected messages. Use `mockServer.receivedEvents` to see what the client actually sent. Default timeout is 10s; increase with `jest.setTimeout(20000)` if the scenario legitimately takes longer.

### E2E Test Hangs on "Waiting for Emulator..."

The Android emulator in Docker takes 1–5 minutes to boot. If it exceeds 5 minutes:

- Check KVM availability on the host: `ls -la /dev/kvm` (Linux)
- On Windows, ensure Hyper-V / WSL2 is enabled and virtualization is on in BIOS
- On macOS, Docker Desktop handles this automatically via Apple Hypervisor

### "A worker process has failed to exit gracefully"

This is caused by active timers not being cleaned up. Known occurrence in `SyncService.sendSyncDataWithConfirmation` (the `.unref()` fix is in the backlog — see `docs/future-work.md`). The test suite still passes; this warning is informational.

## See Also

- [`.current_work/test-framework-overhaul/summary.md`](../.current_work/test-framework-overhaul/summary.md) — full implementation plan for this framework
- [`e2e/README.md`](../e2e/README.md) — E2E setup and CI schedule details
- [`docs/future-work.md`](future-work.md) — known gaps, deferred items, and improvement roadmap
