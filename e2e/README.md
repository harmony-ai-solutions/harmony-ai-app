# E2E Tests — Soulbits

## Architecture

```
┌──────────────────────── Docker network: soulbits-e2e ──────────────────────────┐
│                                                                                │
│   soulbits-engine           android-emulator            maestro-runner          │
│   (Go backend)              (budtmo/docker-android)     (custom image)         │
│                                                                                │
│   ┌─────────────┐          ┌──────────────────┐        ┌─────────────────┐    │
│   │ HTTP :28080 │          │ ADB :5555         │        │ adb connect     │    │
│   │ WSS :28443  │          │ noVNC :6080       │        │ adb install     │    │
│   │ /health     │          │ Android 14        │        │ maestro test    │    │
│   └──────┬──────┘          └────────┬─────────┘        └────────┬────────┘    │
│          │                          │                          │              │
│          │              ┌───────────┘                          │              │
│          │              │  10.0.2.2:28443 (emulator→host)      │              │
│          │              │  ┌──────────────────┐                │              │
│          │              └──► App in emulator  │◄───────────────┘              │
│          │                 │ wss://10.0.2.2   │   ADB commands                 │
│          │                 │      :28443      │                                │
│          │                 └──────────────────┘                                │
│          │                                                                     │
│          └─────────────────────────────────────────────────────────────────────┘
│                               WSS (sync protocol)                              │
└─────────────────────────────────────────────────────────────────────────────────┘
```

## Prerequisites

- **Docker Desktop** with ≥4GB RAM allocated for the emulator
- **KVM acceleration** on the host:
  - Linux: `/dev/kvm` must exist (`ls -la /dev/kvm`)
  - Windows: WSL2 + Docker Desktop — `/dev/kvm` is exposed by default (validated July 2026)
  - macOS: not supported — use the iOS E2E workflow instead
- **Soulbits Engine image**: locally-built `soulbits/harmony-link:latest` (build from `harmony-link-private/Dockerfile`)
- **Debug APK** built with E2E gradle properties (see Quick Start)

## Quick Start (Linux or WSL2 with KVM)

> **Windows host?** WSL2 + nested KVM for the emulator is unreliable (see
> ["Windows Developers"](#windows-developers-emulator-on-host-fallback)). Use
> **[`docs/local-emulator-runbook.md`](docs/local-emulator-runbook.md)** instead: it runs
> the emulator on the Windows host with the app's **embedded engine sidecar** and drives
> the same flows through `docker compose run --rm --no-deps`. That runbook is the single
> source of truth for the host-emulator path (build → boot → install → Maestro → card
> import → cleanup), including the harness fixes this Docker stack needs on Windows
> (`.dockerignore`, the host `~/.android` adb-key mount, `ADB_TARGET`, Maestro debug
> output).

```bash
# 1. Build the Soulbits Engine image (one-time, rebuild after backend changes)
cd harmony-link-private && docker build -t soulbits/harmony-link:latest .

# 2. Build the debug APK with E2E gradle properties
./e2e/build-apk.sh
# (Windows PowerShell: .\e2e\build-apk.ps1)

# 3. Start the full stack (soulbits-engine + android-emulator + maestro-runner)
docker compose -f e2e/docker-compose.yml up --abort-on-container-exit

# 4. Check reports after run
ls e2e/reports/
```

## How to Run

| Command | What it does |
|---------|-------------|
| `docker compose -f e2e/docker-compose.yml up --abort-on-container-exit` | Start everything; exits when Maestro finishes |
| `docker compose -f e2e/docker-compose.yml up -d soulbits-engine android-emulator` | Start backend + emulator in background |
| `docker compose -f e2e/docker-compose.yml up maestro-runner` | Re-run the full test suite (uses the service's built-in `command:` — stack must already be running) |
| `docker compose -f e2e/docker-compose.yml run --rm maestro-runner maestro test /app/.maestro --include-tags smoke` | Run only smoke-tagged flows (uses `run` to override the service command) |
| `docker compose -f e2e/docker-compose.yml run --rm maestro-runner maestro studio` | Open Maestro Studio for interactive flow authoring (uses `run` to override the service command) |

> **`up` vs `run`:** Use `docker compose up maestro-runner` for the standard re-run — it attaches to the existing deployment and honours `depends_on` conditions (waits for soulbits-engine and android-emulator to be healthy). Use `docker compose run --rm` only when you need to **override** the service's default command (e.g. different Maestro flags, interactive studio).

## Avatar bundle flows (03–08)

The bundle format end-to-end flows live next to the older flows and are tagged
so they can be selected explicitly:

| Flow | Tags | Covers |
|---|---|---|
| `03-import-bundle.yaml` | `bundle` | import Draconia's default set, summary/result sheets, grouped library |
| `04-stances.yaml` | `bundle` | all ten stances re-seed the stage; clear returns to the front look |
| `05-outfit-picker.yaml` | `bundle` | one entry per outfit; stance looks are not entries |
| `06-card-changed.yaml` | `bundle` | changed-card update, overwrite and backup restore |
| `07-vrm-forms.yaml` | `bundle`, `vrm` | simple VRM solid set, complex VRM clothes set, outfit switching, garment lists, bare body not offered |
| `08-garment-switches.yaml` | `bundle` | active outfit garment chips, switch top/all garments off and restore, stage checks, moved `Wear` / `Take off` card |

They run **in order 03 → 08 in one Maestro invocation** and each continues the
state the previous flow leaves (clear the app once with
`adb shell pm clear ai.soulbits.chat.dev` before the run). On the Windows-host
path, flows 04/06/07/08 also call the embedded engine through the host relay
`e2e/scripts/bundle-relay.ps1`; the full fixture push, relay, command and
API-check procedure is in
[`docs/local-emulator-runbook.md`](docs/local-emulator-runbook.md#8a-bundle-format-flows-0307-and-host-side-api-check).

```powershell
# Run only the bundle flows (after the relay is running; see the runbook)
$env:MAESTRO_INCLUDE_TAGS = 'bundle'
$env:BUNDLE_API_URL = 'http://host.docker.internal:37242'
docker compose -f e2e/docker-compose.yml run --rm --no-deps `
  -v C:/Users/sge20/.android:/root/.android `
  -e ADB_TARGET=host.docker.internal:5555 `
  maestro-runner
```

`--include-tags vrm` selects flow 07 on its own. The host-side format check is
`e2e/scripts/bundle-api-check.ps1` (run it against the forwarded management
port on a fresh app state); the push helper is
`e2e/scripts/bundle-push.ps1`.

## CI Schedule

| Trigger | Scope | Workflow | Duration |
|---------|-------|----------|----------|
| Pull request (touches `e2e/**`) | Full E2E suite (Android + iOS) | `e2e-android.yml`, `e2e-ios.yml` | ~20 min (Android), ~20 min (iOS) |
| Pull request (touches `ios/**` or `e2e-ios.yml`) | iOS E2E only | `e2e-ios.yml` | ~20 min |
| Nightly 03:00 UTC | Full E2E suite (Android) | `e2e-android.yml` | ~20 min |
| Nightly 04:00 UTC | Full E2E suite (iOS) | `e2e-ios.yml` | ~20 min |
| Manual dispatch | Full E2E suite for selected platform | `e2e-android.yml` or `e2e-ios.yml` | ~20 min |
| Release tag `v*` | (none by default — nightly results are trusted) | — | — |

### Run E2E on demand

1. Go to Actions tab → **E2E (Android, Docker)** or **E2E (iOS, macOS runner)**.
2. Click **Run workflow** → choose branch → click **Run workflow**.
3. Wait ~20 minutes.
4. Download the `e2e-android-reports` or `e2e-ios-reports` artifact for JUnit XML.

### Cost

| Workflow | Runner | Cost estimate |
|----------|--------|---------------|
| Android E2E | `ubuntu-latest` (KVM-enabled) | Included in GitHub Actions Linux minutes (free tier: ~2000 min/mo) |
| iOS E2E | `macos-15` | ~$0.08/min (~$25-35/mo for nightly + occasional manual runs) |

See `.github/workflows/` for the GitHub Actions workflow definitions.

## File Structure

```
e2e/
├── docker-compose.yml              # Top-level orchestration
├── Dockerfile.maestro              # Maestro runner image
├── app-debug.apk                   # Built separately (gitignored)
├── .env.e2e                        # Android E2E build config
├── .env.e2e.ios                    # iOS Simulator E2E build config
├── .maestro/
│   ├── config.yaml                 # Maestro-wide configuration + tag notes
│   ├── 01-smoke-boot.yaml          # Smoke test: boot + tab shell
│   ├── 02-opening-picker.yaml      # Authored-opening picker
│   ├── 03-import-bundle.yaml       # Bundle: import, summary, result, library [bundle]
│   ├── 04-stances.yaml             # Bundle: ten stances re-seed the stage [bundle]
│   ├── 05-outfit-picker.yaml       # Bundle: outfit picker [bundle]
│   ├── 06-card-changed.yaml        # Bundle: changed card + backup restore [bundle]
│   ├── 07-vrm-forms.yaml           # Bundle: VRM solid/clothes forms [bundle, vrm]
│   └── scripts/                    # Maestro JS helpers for flows 04, 06, 07
├── scripts/
│   ├── bundle-push.ps1             # Push a .sba to Downloads + media scan
│   ├── bundle-relay.ps1            # Host relay to embedded management API
│   └── bundle-api-check.ps1        # Host-side bundle API checks
├── docs/
│   └── local-emulator-runbook.md   # Windows-host emulator runbook
├── reports/                        # JUnit XML + debug/screenshots (gitignored)
│   └── bundle/                     # Bundle-format run JUnit + screenshots
├── certs/                          # Self-signed CA + server cert (generated)
└── README.md                       # This file
```

## Debugging Tips

### View the emulator screen via noVNC

Open http://localhost:6080 in a browser while the stack is running.

### Tail logs

```bash
docker compose -f e2e/docker-compose.yml logs soulbits-engine -f
docker compose -f e2e/docker-compose.yml logs android-emulator -f
docker compose -f e2e/docker-compose.yml logs maestro-runner -f
```

### Re-run only the test runner (without restarting emulator)

```bash
docker compose -f e2e/docker-compose.yml up maestro-runner --force-recreate
```

### Check Soulbits Engine health

```bash
curl -f http://localhost:28080/health
```

### Check emulator ADB connectivity

```bash
docker exec android-emulator adb devices
```

### Use Maestro Studio for interactive flow authoring

```bash
docker compose -f e2e/docker-compose.yml run --rm maestro-runner maestro studio
```

This opens an interactive UI at http://localhost:8090 for recording flows against the running emulator.

## Windows Developers (Emulator-on-Host Fallback)

WSL2 + nested KVM is widely reported to be slow and unreliable for Android emulation.
The recommended approach for Windows is to run the Android emulator directly on the Windows host
(via Android Studio), while Docker containers handle soulbits-engine and maestro-runner.

### Setup

```powershell
# 1. Boot the emulator from Android Studio on Windows (any AVD)
# 2. Ensure ADB is accessible on the host
adb -a -P 5037 nodaemon server
adb devices   # confirm emulator is visible

# 3. Start only soulbits-engine in Docker
docker compose -f e2e/docker-compose.yml up -d soulbits-engine

# 4. Run Maestro against the host emulator (overrides ADB_TARGET)
docker compose -f e2e/docker-compose.yml run --rm ^
  -e ADB_TARGET=host.docker.internal:5555 ^
  maestro-runner
```

The `ADB_TARGET` env var tells the maestro-runner container to connect to the Windows
host's emulator via Docker's `host.docker.internal` DNS name.

### Why not emulator-in-WSL2?

- Requires `nestedVirtualization=true` in `.wslconfig`
- Requires manual KVM permission setup in `/etc/wsl.conf`
- Boot times are typically 3-5× slower than native
- Commonly reported to hang or crash

If you do want to try WSL2 + nested KVM:
1. Create `%UserProfile%\.wslconfig` with:
   ```ini
   [wsl2]
   nestedVirtualization=true
   ```
2. Inside WSL2, run: `sudo chmod 666 /dev/kvm`
3. Verify: `docker run --rm --privileged --device /dev/kvm budtmo/docker-android:emulator_14.0`

## iOS E2E (macOS only — currently deferred)

iOS Simulator cannot run in Docker (Apple EULA + technical reasons).
iOS E2E runs on macOS GitHub Actions runners.

> **Status (July 2026):** The `.github/workflows/e2e-ios.yml` workflow exists
> but is **not triggered**. iOS E2E is excluded until the Android stack is
> validated end-to-end. See `docs/future-work.md` item #21.

```bash
# Build the iOS Simulator .app
# (See .github/workflows/e2e-ios.yml for the full build invocation)
cd ios && xcodebuild
```

The same `e2e/.maestro/*.yaml` Maestro flows are reused for iOS.
Prefer `text:` selectors over `id:` for cross-platform compatibility.
Use Maestro's `platform:` filter for platform-specific steps.

See `.current_work/test-framework-overhaul/6-6-IOSMacOSRunner.md` for full details.

## Soulbits Engine Service

We use the **locally-built image** `soulbits/harmony-link:latest` (built from
`harmony-link-private/Dockerfile`). The compose file sets `pull_policy: never`
so Docker doesn't try to fetch it from a registry — build it first (Quick Start).
CI does the same: `.github/workflows/e2e-android.yml` checks out
`harmony-link-private` and runs `docker build -t soulbits/harmony-link:latest .`.

No separate Dockerfile.e2e is needed — the same image runs headless via `CMD ["disable-gui"]`
and accepts configuration via the engine's `SE_*` environment namespace
(plan 7-13: `SE_WS_PORT`, `SE_WSS_PORT`, `SE_ADMIN_PORT`, `SE_DATA_DIR`,
`SE_DATABASE_FILENAME`, `SE_DATABASE_ENCRYPTION`, `SE_ADMIN_API_KEY`). The old
`HL_*` names were never read and the `HARMONY_LINK_*` prefix never mapped the
nested config keys — both are gone.

### Device approval (auth is unconditionally enforced)

The engine has **no `CLOUD_MODE` bypass** any more (plan 7-13): the management
API, the event WS and device approval are always enforced. A device that pairs
with the engine registers as **PENDING** (`is_approved=0`) and cannot sync until
it is approved. Approve it over the engine's admin API with the
`X-Admin-API-Key` header (`SE_ADMIN_API_KEY`; the compose sets `e2e-admin`):

```bash
# List devices awaiting approval
curl -s -H "X-Admin-API-Key: e2e-admin" \
  http://localhost:28081/api/sync/devices/pending

# Approve one by its device_id
curl -s -X POST -H "X-Admin-API-Key: e2e-admin" \
  http://localhost:28081/api/sync/devices/<device_id>/approve
```

`e2e/approve-pending-devices.sh` wraps both for convenience. The current
`.maestro` suite only asserts the app boot path and never opens a sync session,
so nothing registers as pending during a boot-only run — this step is required
as soon as a pairing/sync flow is added under `e2e/.maestro/`.

### E2E-only engine-URL override (how the app pairs with the container engine)

A phone pairs with an authority engine via the changeset-v1 sync-client **LAN**
transport: the app's embedded engine dials the peer, sends `HANDSHAKE_REQUEST`,
registers PENDING, and syncs once a user approves (see above). The Docker stack
exercises that same flow against the container `soulbits-engine` — the app's
embedded engine is pointed at it by an **E2E-only, build-time** override:

```
gradle assembleDevRelease \
  -PE2E_DEBUG_SIGNING=true \
  -PE2E_ENGINE_PEER_WS_URL=10.0.2.2:28080 \
  -PE2E_ENGINE_PEER_WSS_URL=10.0.2.2:28443
```

`10.0.2.2` is the Android emulator's alias for its host (the compose `socat`
bridge forwards it to the `soulbits-engine` container — see `docker-compose.yml`).

- The two `-P` values become BuildConfig fields that are declared **only** for
  E2E builds (the `-PE2E_DEBUG_SIGNING` marker; see `android/app/build.gradle`),
  so they are absent from normal dev/prod builds.
- `src/services/engine/e2eEngineOverride.ts` reads them (react-native-config
  reflects the app's whole BuildConfig class), and once the embedded engine is
  ready it configures the sync client (`PUT /api/sync/client`, LAN transport,
  `insecure-ssl` for the engine's self-signed cert). That is the **only** thing
  the override does — the real device-approval handshake and JWT issuance run
  unchanged engine-side. There is **no auth shortcut in the app**.
- `-PE2E_DEBUG_SIGNING=true` without the two URL properties is harmless: the
  fields resolve empty and the override is a no-op.

**Precondition — the app must ship the engine sidecar.** The override configures
the app's *embedded* engine; if the APK is engine-less (no
`src/main/jniLibs/<abi>/libengine.so`), there is no engine to configure and the
override is a silent no-op. `e2e/build-apk.sh` / `.ps1` do not vendor a sidecar
by default (the engine release artifact is owner/CI-gated), so a full pairing
run needs the sidecar pinned too, e.g.:

```bash
./gradlew assembleDevRelease \
  -PE2E_DEBUG_SIGNING=true \
  -PE2E_ENGINE_PEER_WS_URL=10.0.2.2:28080 \
  -PE2E_ENGINE_PEER_WSS_URL=10.0.2.2:28443 \
  -PENGINE_SIDECAR_ARTIFACTS_DIR=<dir-with-<abi>/libengine.so>   # or VERSION+BASE_URL
```

Manual pairing sequence (without a Maestro flow):

```bash
# 1. Stack up (engine + emulator), APK built with the flags above
docker compose -f e2e/docker-compose.yml up -d soulbits-engine android-emulator
# 2. Install + launch the E2E APK (maestro-runner does `adb install` then the smoke flow)
docker compose -f e2e/docker-compose.yml up maestro-runner
# 3. Once the app's engine is ready the override dials the container engine;
#    the device registers PENDING. Approve it:
./e2e/approve-pending-devices.sh
# 4. Re-check on the app: Settings → Desktop Sync shows state "syncing"
```

### Why no Dockerfile.e2e?

- The production image already runs headless by default
- A separate Dockerfile would diverge from the tested production image and require ongoing sync work
- Self-signed cert generation is built into Go code (`auth/cert_manager.go`) — no shell script needed
- The `/health` endpoint already exists (`eventserver/request.go:42-50`) — returns 200 after DB migrations

## Self-Signed TLS

The E2E stack uses the app's existing `react-native-websocket-self-signed` library to bypass
certificate validation (Phase 6 simplification). The app connects to `wss://10.0.2.2:28443`
(Android) or `wss://localhost:28443` (iOS) where Harmony Link serves a self-signed cert
auto-generated at startup.

> **This is a known simplification.** The E2E test does not exercise the real TLS trust path.
> Phase 8 backlog includes hardening to push the E2E CA into the Android user cert store and
> configure `network_security_config.xml` for hostname-verified trust.

See `.current_work/test-framework-overhaul/6-4-SelfSignedTLSBootstrap.md` and
`.current_work/test-framework-overhaul/tls-current-state.md` for details.

## Maestro Flow Tuning

All Maestro flows use placeholder UI selectors (e.g., `text: "Connected"`). These **must** be
tuned against the real app UI before the flows can pass in CI. The recommended workflow:

1. Start the stack: `docker compose -f e2e/docker-compose.yml up -d soulbits-engine android-emulator`
2. Open Maestro Studio: `docker compose run --rm maestro-runner maestro studio`
3. Interactively record flows against the running emulator
4. Export and replace the placeholder YAML files

See `.current_work/test-framework-overhaul/6-5-MaestroFlows.md` for flow design details.

## Related Documentation

All Phase 6 planning documents are in `.current_work/test-framework-overhaul/`:

| Document | Topic |
|----------|-------|
| `6-1-DockerComposeStack.md` | Docker Compose architecture and design decisions |
| `6-2-HarmonyLinkService.md` | Harmony Link image reuse, cloud-mode config, healthcheck, cert generation |
| `6-3-AndroidEmulatorService.md` | Emulator configuration, KVM, device selection, WSL2 fallback |
| `6-4-SelfSignedTLSBootstrap.md` | TLS trust handling, WSS URL, cert injection |
| `6-5-MaestroFlows.md` | Maestro YAML flow design, coordination, orchestration |
| `6-6-IOSMacOSRunner.md` | iOS Simulator E2E strategy, macOS runner workflow, cost model |
| `tls-current-state.md` | Current TLS handling in the app (read-only audit) |
| `spike-results-6-3.md` | KVM/emulator validation spike results (deferred) |
