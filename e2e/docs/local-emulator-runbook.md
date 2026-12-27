# Local Android emulator runbook (Windows host)

**Single source of truth** for running the *embedded-engine* app on a locally booted
Android emulator on this Windows machine, and driving the existing Maestro flows
against it. Companion to [`../README.md`](../README.md), which describes the
all-in-Docker stack; read that first for the architecture, then come back here when
you want the emulator on the Windows host (the path that actually works on Windows —
see ["Windows Developers"](../README.md#windows-developers-emulator-on-host-fallback)).

Validated end-to-end on 2026-12-14 (draconia-pilot phase 1-1) on
`feat/soulbits-avatars` of both `harmony-ai-app` and `harmony-link-private`.

---

## 0. What is different from the all-Docker path

| | all-Docker (`e2e/README.md`) | this runbook |
|---|---|---|
| Android emulator | `budtmo/docker-android` in Docker (needs KVM in WSL2) | **host emulator** (`Medium_Phone_2`, x86_64, hardware accelerated) |
| Engine under test | container `soulbits-engine` + the app's embedded engine pairs with it | **only the app's embedded engine** (`libengine.so` sidecar inside the APK) |
| `-PE2E_ENGINE_PEER_*` build flags | set (embedded engine dials `10.0.2.2:28080`) | **not set** — there is no container engine to dial, so the override would only retry a dead port and leave the sync client in `backoff` |
| Maestro | `docker compose up` (services depend on each other) | `docker compose run --rm --no-deps` against the host emulator via `ADB_TARGET` |

The APK is the same variant the CI builds (`devRelease` + `-PE2E_DEBUG_SIGNING=true`),
so it is JS-bundled and needs **no Metro**.

---

## 1. Contract pin (check this before building anything)

The app refuses to ship against an engine whose management-API contract is older than
the one it was written against.

```powershell
# app side
Select-String -Path src\services\engine\engineContract.ts -Pattern "ENGINE_CONTRACT_VERSION ="
# engine side
Select-String -Path ..\harmony-link-private\docs\api\management\openapi.yaml -Pattern "^  version:"

# the gate the build runs (exit 0 = match, exit 1 = drift)
node scripts\check-engine-contract-build.cjs
```

Expected (2026-12-14): both **`1.14.0`**, and the gate prints
`✓ engine-contract versions match`.

---

## 2. Toolchain (versions this was validated with)

| Tool | Version | Notes |
|---|---|---|
| JDK | OpenJDK **17.0.2** (`JAVA_HOME=C:\Program Files\OpenJDK\jdk-17.0.2`) | Gradle/AGP requirement |
| Node | **v26.13.1** | `npm` must be called as `npm.cmd` under a Restricted execution policy |
| Go | **go1.25.2 windows/amd64** | engine sidecar cross-compile |
| Android SDK | `C:\Users\sge20\AppData\Local\Android\Sdk` (`ANDROID_HOME`) | platforms 34/35/36, build-tools 35.0.0/36.0.0/36.1.0 |
| NDK | **27.1.12297006** | required by the engine build script |
| platform-tools / adb | **36.0.2-14143358** | |
| Docker Desktop | **28.5.1** (WSL2 backend, `docker-desktop` distro) | only for the Maestro runner image |
| Emulator | `emulator.exe` from the SDK | AVDs: `Medium_Phone_2`, `Medium_Phone_Senju_Test` |

**PowerShell execution policy.** This machine is `Restricted`, so a bare
`.\some-script.ps1` fails with *"running scripts is disabled on this system"*. Always:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File <script.ps1> <args>
```

Also beware nested quoting: `powershell -Command "…$var…"` is interpolated by the
*caller* first. Put anything with `$` in a small wrapper `.ps1` file instead of
inlining it.

---

## 3. AVD and ABI choice

```powershell
& "$env:ANDROID_HOME\emulator\emulator.exe" -list-avds
```

Use **`Medium_Phone_2`** — `hw.cpu.arch=x86_64`, `image.sysdir.1=system-images\android-36.1\google_apis_playstore\x86_64`,
4 cores, 12 GB data partition.

* **Do not touch `Medium_Phone_Senju_Test`** (owned by another workstream), and never
  wipe an existing AVD's user data. If you need a pristine *device*, create a new AVD;
  if you only need a pristine *app*, `adb shell pm clear ai.soulbits.chat.dev` (or
  Maestro's `launchApp: clearState: true`, which does exactly that) is enough.
* **x86_64** is the right ABI: the host is x86_64, so an x86_64 AVD is the only one
  that runs hardware-accelerated here, and the engine build script produces exactly
  `build/android/x86_64/libengine.so` (Go `GOARCH=amd64`) for it. `arm64` artifacts
  are also built so the same APK can be sideloaded on a physical phone.

Boot (cold, from the existing userdata — this does **not** wipe data):

```powershell
& "$env:ANDROID_HOME\emulator\emulator.exe" -avd Medium_Phone_2 `
    -no-boot-anim -no-snapshot-load -memory 4096
# wait for it
adb wait-for-device
adb shell getprop sys.boot_completed   # -> 1
```

---

## 4. Build the engine sidecar (`harmony-link-private`)

```powershell
$env:ANDROID_NDK_HOME = "$env:ANDROID_HOME\ndk\27.1.12297006"
Set-Location C:\Users\sge20\go\src\github.com\harmony-ai-solutions\harmony-link-private

powershell -NoProfile -ExecutionPolicy Bypass -File .\build_sidecar_android.ps1 -Version v0.4.31-dev
```

* `-Version` is **required** (the script refuses to build an unstamped sidecar). Use
  the version already in `wails.json` (`"productVersion"`) so the stamp is a no-op and
  the engine working tree stays clean; the script rewrites `wails.json` +
  `versioninfo.json`, so any other value leaves them modified.
* Outputs `build\android\arm64\libengine.so` (~60 MB) and
  `build\android\x86_64\libengine.so` (~65 MB). Measured **57 s** for both ABIs.
* The script defaults to `API=24` (`x86_64-linux-android24-clang`) — fine for the
  app's `minSdkVersion`.

> **`scripts/build-engine-sidecar.cjs` now does this for you.** It reads the version
> from the engine's `wails.json` (`info.productVersion`) and passes it to the engine
> build script, so `npm run android` / `preandroid` refresh a **stamped** sidecar
> (fixed in 2-6). Override with `ENGINE_SIDECAR_VERSION` if you deliberately want a
> different stamp. The manual invocation above remains the fallback when you want to
> watch the compile output.

## 5. Vendor the sidecar + build the APK (`harmony-ai-app`)

```powershell
Set-Location C:\Users\sge20\go\src\github.com\harmony-ai-solutions\harmony-ai-app
$eng = 'C:\Users\sge20\go\src\github.com\harmony-ai-solutions\harmony-link-private'

# 5a. vendor the freshly built sidecars (jniLibs is gitignored; Gradle's
#     vendorEngineSidecar task skips ABIs whose file is already present, so it
#     will NOT refresh a stale one — copy them yourself)
Copy-Item "$eng\build\android\x86_64\libengine.so" android\app\src\main\jniLibs\x86_64\libengine.so -Force
Copy-Item "$eng\build\android\arm64\libengine.so"   android\app\src\main\jniLibs\arm64-v8a\libengine.so -Force

# 5b. the two gates the npm e2e pre-hook runs (build-apk.ps1 does not run them)
node scripts\check-engine-contract-build.cjs
node scripts\build-stage-assets.cjs        # bundles the avatar stage WebView assets

# 5c. the documented E2E build
powershell -NoProfile -ExecutionPolicy Bypass -File .\e2e\build-apk.ps1
# -> e2e\app-debug.apk  (devRelease, debug-signed, JS bundled)
```

Measured: **3 m 24 s** cold (first Gradle build), **17 s** incremental.

### Build variant notes

* `e2e\build-apk.ps1` injects `-PE2E_ENGINE_PEER_WS_URL=10.0.2.2:28080` /
  `-PE2E_ENGINE_PEER_WSS_URL=10.0.2.2:28443` (the container engine). With **no**
  container engine running, the embedded sync client retries `10.0.2.2:28080` and
  goes to `state:"backoff"` (`GET /api/sync/client/status` shows
  `last_error: … connect: connection refused`), which shows up as a desktop-sync
  error on the phone. For the host-emulator setup build the same variant without the
  peer override:

  ```powershell
  Push-Location android
  .\gradlew.bat assembleDevRelease "-PE2E_DEBUG_SIGNING=true"
  Pop-Location
  Copy-Item android\app\build\outputs\apk\dev\release\app-dev-release.apk e2e\app-debug.apk -Force
  ```

* `devDebug` is **not** usable here: it is in `debuggableVariants`, so JS is not
  bundled and the app needs Metro. `devRelease` + `-PE2E_DEBUG_SIGNING=true` bundles
  JS and signs with the debug keystore.

> **Repo hygiene warning.** `e2e/app-debug.apk` and `e2e/reports/junit-report.xml`
> are **tracked in git** even though `e2e/README.md` calls them gitignored
> (`.gitignore` has no `e2e/` rules). Every build therefore dirties the working tree.
> Never `git add` them.

## 6. Install and launch

```powershell
adb install -r e2e\app-debug.apk            # measured 27 s
adb shell am start -n ai.soulbits.chat.dev/ai.soulbits.chat.MainActivity
# (the activity is ai.soulbits.chat.MainActivity inside package ai.soulbits.chat.dev —
#  `.MainActivity` shorthand resolves to the wrong class and fails with "type 3")
```

First launch starts the sidecar from `nativeLibraryDir`; the app shows a loading
screen until the engine answers. Sanity check on the device:

```powershell
adb shell "ps -A | grep libengine"          # -> one libengine.so process
```

---

## 7. Reach the embedded engine's management API from the host

The sidecar binds **three loopback-only** ports chosen at random per start
(`--ws-port`, `--wss-port`, `--admin-port`): event server, WSS, and the management
API. Nothing is logged to `logcat` (the `ENGINE_READY {…}` line, which carries the
per-boot loopback token, goes to the app's private stdout), so **discover the ports
from the device's socket table** and identify them by probing:

```powershell
# 1. loopback ports the engine is listening on
adb shell netstat -ltn | Select-String "127.0.0.1:(\d+)"
#    -> e.g. 40969 (management), 34301 (WSS), 34357 (event server/health)

# 2. forward them (repeat per port)
adb forward tcp:40969 tcp:40969

# 3. identify the management port: /health answers on the EVENT server, and
#    /api/sync/client/status answers 200 only on the MANAGEMENT API
$h = @{ "X-Admin-API-Key" = "admin" }
Invoke-WebRequest http://127.0.0.1:40969/api/sync/client/status -Headers $h -UseBasicParsing
```

**Auth.** The management API accepts either

* `X-Admin-API-Key: admin` — the engine's built-in default admin key
  (`config/defaults.go: DefaultAdminConfig()`); the app does not pass
  `--admin-api-key`, so this default is what an embedded engine runs with, **or**
* `X-Loopback-Token: <per-boot token>` — only accepted from loopback peers
  (`management/mobile_auth.go`); the token is minted per boot and never logged.

Use the admin key for host-side tooling: it is a documented default, not a secret.
`adb forward` connections arrive from the device's loopback, so either header works.
**Never paste a loopback token into a report.**

> **Where the readiness line actually goes.** `libengine.so`'s stdout/stderr *are*
> mirrored into logcat by the native manager, verbatim, under
> `EngineSidecarController` — including the `ENGINE_READY {…, "token":"…"}` line:
>
> ```powershell
> adb logcat -d -s EngineSidecarController:V | Select-String "ENGINE_READY"
> ```
>
> That is how you recover the per-boot loopback token if you ever need it. It is a
> per-boot secret: do not paste it into a report, a commit, or a screenshot.

---

## 8. Run the Maestro flows

Docker Desktop must be running (`docker ps` must answer). The compose service builds
the runner image from `e2e/Dockerfile.maestro` and expects to talk to *its own*
emulator container, so when the emulator is on the host you must:

1. **skip the dependencies** (`--no-deps`) — otherwise compose starts
   `soulbits-engine` and `android-emulator` as well, and
2. **override `ADB_TARGET`**, and
3. **mount the host adb keypair** — the emulator enforces `adb` authentication and
   the container's own key is not authorised (`failed to authenticate to
   host.docker.internal:5555`).

```powershell
docker compose -f e2e/docker-compose.yml run --rm --no-deps `
  -v C:/Users/sge20/.android:/root/.android `
  -e ADB_TARGET=host.docker.internal:5555 `
  maestro-runner
```

The service command then does `adb connect` → `adb wait-for-device` →
`adb install -r /app/app.apk` → `maestro test /app/.maestro --format junit
--output /app/reports/junit-report.xml`.

Reports land in **`e2e\reports\`**: `junit-report.xml` plus a `maestro-tests-<n>\`
folder with per-command screenshots.

> **`.dockerignore`.** The compose build uses `context: ..` (the repo root) and there
> was no `.dockerignore`, so every runner build uploaded ~12.9 GB (node_modules,
> Gradle outputs, the APK, .git). A root `.dockerignore` now trims that to a few MB.
> If you build the image without it, build it with `-f e2e/Dockerfile.maestro` and
> context `e2e/` instead (the Dockerfile COPYs nothing).

> **Stray containers.** An old run can leave `e2e-maestro-runner-run-*` containers
> behind; compose warns about them. `docker rm -f <name>` them, or add
> `--remove-orphans`.

---

## 8a. Bundle-format flows (03–08) and host-side API check

The bundle flows (`03-import-bundle` through `08-garment-switches`) prove the `.sba`
format end to end on this host-emulator path. They run **in order in one
Maestro invocation** and each continues the data state the previous flow
leaves; do not run 04–08 on their own after a fresh install (flow 04 starts
from the Avatar library screen flow 03 leaves behind; flow 08 uses the clothes
set flow 07 installed, bound and left on the appearances screen). Flow 03 also proves the
set is listed once (an `assertNotVisible` on the set-card UUID pattern at index
1), and flow 07 proves the clothes set's base body look id (its
`GET /api/avatar/library` row has role `body`) is not offered as a picker item
or in any outfit's garment list, and that no `avatar-library-set-look-<id>`
row is shown because a body is not a library design of its own. Flow 08 then
activates the clothes default outfit, asserts one garment chip per garment
(`appearance-garments`), toggles the top and then every garment off while
checking the stage snapshots (top off, all off), restores all chips and
captures the active card with its moved `Wear` / `Take off` button. Clear the app
once before the run:

```powershell
adb shell pm clear ai.soulbits.chat.dev
```

### Fixtures

Use these source files from the `avatar-assets` repository:

- `draconia/production/sba/soulbits.draconia.default.sba` (Rive set, 11 looks)
- `draconia/production/sba/soulbits.draconia.vrm-solid.sba` (simple VRM)
- `draconia/production/sba/soulbits.draconia.vrm-clothes.sba` (complex VRM)
- `draconia/card/draconia_malfoy_postwar.png` (changed card)

Build the changed-card update bundle in its own folder under a temp fixtures
directory from a copy of `tools/sba-set/descriptors/draconia-default.json` with
`card` pointed at the postwar PNG (paths made absolute; the file name stays
`soulbits.draconia.default.sba`):

```powershell
$fixtures = 'C:\Users\sge20\AppData\Local\Temp\opencode\7-1-E2eBundleFlows\fixtures'
# ... descriptor copy + card override; then from tools/sba-set:
C:\Python313\python.exe -m sba_set build <descriptor-copy> --out "$fixtures\update-card"
```

Push the four files DocumentsUI needs with distinct device names (the engine
does not trust the file name; identity is the manifest content digest):

```powershell
$push = 'e2e\scripts\bundle-push.ps1'
powershell -NoProfile -ExecutionPolicy Bypass -File $push -BundlePath <...\soulbits.draconia.default.sba> -DeviceName draconia-default.sba
powershell -NoProfile -ExecutionPolicy Bypass -File $push -BundlePath "$fixtures\update-card\soulbits.draconia.default.sba" -DeviceName draconia-update.sba
powershell -NoProfile -ExecutionPolicy Bypass -File $push -BundlePath <...\soulbits.draconia.vrm-solid.sba> -DeviceName vrm-solid.sba
powershell -NoProfile -ExecutionPolicy Bypass -File $push -BundlePath <...\soulbits.draconia.vrm-clothes.sba> -DeviceName vrm-clothes.sba
```

`bundle-push.ps1` pushes to `/sdcard/Download/<DeviceName>` and sends the
`MEDIA_SCANNER_SCAN_FILE` broadcast so DocumentsUI lists the file.

# The APK build refreshes the embedded engine sidecar, contract gate and stage
# assets first; the embedded engine version is printed by the build.
powershell -NoProfile -ExecutionPolicy Bypass -File e2e\build-apk.ps1

### Host relay for flows 04, 06, 07 and 08

The embedded engine listens on a random loopback port discovered per boot
(§7). Maestro flows 04 (ten stances), 06 (card profile assertions), 07
(appearance ids) and 08 (garment chips ids from the entity snapshot) call the engine's management API from inside the container.
Start the host relay in a separate PowerShell window:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File e2e\scripts\bundle-relay.ps1 -Port 37242
```

With no `-TargetUrl`, the relay scans the device's loopback listeners over adb,
probes them through a temporary `adb forward`, caches the management port, and
injects the default `X-Admin-API-Key: admin` on every forwarded request. This
keeps working even though the compose run reinstalls the APK and the embedded
engine therefore picks a new port after the relay starts.

**Binding:** by default the relay does **not** bind every interface. It listens
on `127.0.0.1` plus the auto-detected WSL/Docker virtual adapter IPv4
address(es) (the `vEthernet (WSL …)` / Hyper-V virtual adapters; the startup
line prints the exact bound addresses). Use `-BindAddress <ip>` to replace the
non-loopback auto-detected address(es) (loopback remains bound), or `-BindAll`
as an explicit opt-in that prints a warning and binds `0.0.0.0`. Before a run,
probe the relay from inside the maestro-runner container (a tiny Maestro flow
calling `http.get('http://host.docker.internal:37242/api/avatar/sets')` must
return 200) to confirm the narrow binding is reachable. Stop the relay when the
run is over (Ctrl+C or `Stop-Process -Id <pid>`).

### Run the bundle flows

```powershell
$env:MAESTRO_INCLUDE_TAGS = 'bundle'              # flows 03..08 (flow 07 also has 'vrm')
$env:BUNDLE_API_URL = 'http://host.docker.internal:37242'
docker compose -f e2e/docker-compose.yml run --rm --no-deps `
  -v C:/Users/sge20/.android:/root/.android `
  -e ADB_TARGET=host.docker.internal:5555 `
  maestro-runner
Remove-Item Env:MAESTRO_INCLUDE_TAGS, Env:BUNDLE_API_URL
```

`MAESTRO_INCLUDE_TAGS=vrm` selects flow 07 alone. For local iteration without
reinstalling the APK (and without restarting the engine), set
`MAESTRO_SKIP_INSTALL=1` and point `MAESTRO_TEST_TARGET` at one flow file, e.g.
`/app/.maestro/06-card-changed.yaml`; app data is preserved either way unless
`pm clear` is run.

The service writes `e2e\reports\junit-report.xml` and per-flow debug output
under `e2e\reports\debug\`; the accepted bundle run's JUnit and screenshots are
kept under `e2e\reports\bundle\`.

### Host-side bundle API check

The API check expects a fresh app state (the first install must answer
`already_installed=false`). Boot the app, discover and forward the management
port as in §7, then run:

```powershell
adb shell pm clear ai.soulbits.chat.dev
adb shell am start -n ai.soulbits.chat.dev/ai.soulbits.chat.MainActivity
# wait for the shell, discover the management port (netstat + /api/avatar/sets), then:
adb forward tcp:<management-port> tcp:<management-port>

powershell -NoProfile -ExecutionPolicy Bypass -File e2e\scripts\bundle-api-check.ps1 `
  -BaseUrl http://127.0.0.1:<management-port> `
  -BundlePath <fixtures>\source\soulbits.draconia.default.sba `
  -ClothesBundlePath <fixtures>\source\soulbits.draconia.vrm-clothes.sba
```

It checks: `inspect-bundle` writes nothing; `install-bundle` installs
(`already_installed=false`); a repeat install answers `already_installed=true`;
two exports have the same SHA-256; installing an export over the installed set
answers `already_installed=true`; a copy with `format_version: 2` answers 422
`unsupported_format_version`; a copy with a dangling outfit look answers 422
`invalid_manifest`; and neither broken bundle changes the sets/library. It also
installs and binds the VRM clothes bundle, switches one garment off through the
appearance update route and asserts it is under the manifest's `garments_off`
and gone from `garments`; an unknown garment id answers 422 `unknown_garment`;
a non-empty list on the Rive (non-form-B) default appearance answers 422
`no_garments`; and an empty list restores all garments. `-ClothesBundlePath` is
optional when `soulbits.draconia.vrm-clothes.sba` sits next to `BundlePath`.
This replaces the plan's "file hash equals the build report" wording per spec §7:
export bytes need not equal the installed bytes; identity is the manifest
content digest.

## 9. Import character cards

Two ways, both validated. Prefer the app UI when you are testing the UI; use the
engine API when you need deterministic, scriptable import.

### 9a. App UI (document picker)

```powershell
adb push <card>.png /sdcard/Download/<card>.png

# DocumentsUI's "Recent" is MediaStore-backed; an `adb push`ed file is NOT there.
# Nudge the media scanner so the picker can see it:
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE `
  -d file:///sdcard/Download/<card>.png
```

Then in the app: **Characters** tab → the **＋ FAB** → **Import Card** →
system DocumentsUI (`Recent` now lists the file) → tap the file → the
**Review imported card** sheet → **Save imported card**.

Tap coordinates on the 1080×2400 `Medium_Phone_2` AVD (2026-12-14 UI):

| target | how to hit it |
|---|---|
| Characters tab | `id=tab-characters` → `tap 151 2143` |
| ＋ FAB (`testID="add-ai-partner"`) | **not in the accessibility tree** (icon-only FAB) → `tap 960 1960` |
| Import Card row | `id=import-character-card` → `tap 540 2170` |
| Save imported card | sheet button → `tap 770 2248` |

> **Known defect at this build (2026-12-14, `feat/soulbits-avatars`).** The review
> sheet detects everything correctly (opening greeting, 7 alternate greetings,
> 24 lorebook entries incl. 8 constant, 9 tags, provenance), but **Save fails**:
> the profile row IS created (the engine gets a `POST /api/character-profiles`) and
> then the embedded-image step throws, so the UI shows
> *"Import failed — Could not read this character card"* and the profile is left
> without a portrait. The message is misleading (it is a persist failure, not a
> parse failure). Recorded in
> `.current_work/avatar-feature/draconia-pilot/1-1-EmulatorEnvironmentAndE2E.md`;
> until it is fixed use 9b for a complete profile.

### 9b. Engine management API (same engine code path as `POST /api/character-profiles/import`)

```powershell
# multipart field name is `file`; the response carries the created profile +
# `dropped_fields` (non-spec card keys the mapper discards)
curl.exe -s -X POST `
  -H "X-Admin-API-Key: admin" `
  -F "file=@C:\path\to\card.png" `
  "http://127.0.0.1:<mgmt-port>/api/character-profiles/import"
```

Query options (`management/routes_character_profiles.go: handleImportCharacterCard`):
`?on_conflict=error|copy` (default `copy`, i.e. name collisions become `"Name 2"`),
`?name=<variant>` (explicit copy name), `?dry_run=1` (preview, writes nothing).

Read back what the engine stored:

```powershell
Invoke-WebRequest "http://127.0.0.1:<mgmt-port>/api/character-profiles/<id>" -Headers $h -UseBasicParsing
# first_mes / alternate_greetings (JSON array *as a string*) / scenario / character_book / tags / extensions
```

`alternate_greetings` and `character_book` come back as **JSON text inside a JSON
string field**. In Windows PowerShell 5.1 use

```powershell
$altsParsed = ConvertFrom-Json -InputObject $profile.alternate_greetings   # assign FIRST
@($altsParsed).Count                                                       # -> 7
```

`@(ConvertFrom-Json -InputObject $s)` reports **1** (it wraps the array as a single
pipeline item) and the `$s | ConvertFrom-Json` pipeline form does the same.

A full worked example (both draconia cards, all greetings, scenario, all 24 lorebook
entries with keys) is in
`C:\Users\sge20\go\src\github.com\SoulbitsAI\avatar-assets\draconia\pilot-evidence\engine-stored-profiles.md`.

---

## 10. Cleanup

```powershell
# stop everything this runbook leaves running, innermost first
# (host relay from section 8a: Ctrl+C, or Stop-Process -Id <pid>)
adb forward --remove-all                       # drop the management-API forwards
adb emu kill                                   # graceful emulator shutdown (keeps userdata)
# or: Get-Process -Name qemu-system-x86_64* | Stop-Process

docker rm -f $(docker ps -aq --filter "name=e2e-maestro-runner-run")   # if any survived
Get-Process -Name java -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -like "*jdk-17*" } | Stop-Process        # Gradle daemon (optional)
```

Common one-off resets:

```powershell
adb shell pm clear ai.soulbits.chat.dev        # wipe the app (and its engine DB)
adb uninstall ai.soulbits.chat.dev
```

---

## 11. Pitfalls seen on this machine

1. **Execution policy** blocks `.ps1` — always `-ExecutionPolicy Bypass -File`.
2. **Nested quoting**: `powershell -Command "…$x…"` is expanded by the caller. Use a
   wrapper `.ps1`.
3. **`scripts/build-engine-sidecar.cjs` versions itself** (fixed in 2-6): it reads
   `wails.json` `info.productVersion` and passes `-Version` to the engine script. If
   that key is missing the helper refuses to build an unstamped sidecar and warns — set
   `ENGINE_SIDECAR_VERSION` to override.
4. **Stale sidecars win.** Gradle's `vendorEngineSidecar` skips an ABI whose
   `jniLibs/<abi>/libengine.so` already exists, and `build-engine-sidecar.cjs` only
   rebuilds when the *arm64* artifact is older than the newest engine source. Delete
   `android/app/src/main/jniLibs/*/libengine.so` (or copy over them) after pulling
   engine changes.
5. **Docker Desktop does not auto-start** here and can take ~60 s to bring the Linux
   engine pipe up. `docker ps` failing with `dockerDesktopLinuxEngine … not found`
   just means "not ready yet".
6. **ADB auth into the container** — mount `%USERPROFILE%\.android` (see §8).
7. **`docker compose run` starts dependencies** unless you pass `--no-deps`; that
   would pull in the container engine and a second emulator.
8. **The dev-channel update dialog** (`Update available / Download and install app
   vX now?`) covers the app on **every cold start** of a sideloaded `dev` build. It is
   session-only by design (`src/components/updates/UpdatePrompt.tsx`), so scripts must
   dismiss it: tap **Cancel**, or `adb shell input keyevent KEYCODE_BACK`. Maestro's
   smoke flow does this conditionally.
9. **The bottom tab bar only responds at the icon row** (~y 2111–2176 on the
   1080×2400 AVD). Taps on the *label* row (~y 2184–2221) are swallowed — this cost
   an hour of "the tab doesn't switch" debugging. Maestro's `tapOn: "Chat"` hits the
   label, so prefer `tapOn: point:` or the icon's accessibility label.
10. **The engine's ports are random per boot** — never hard-code 28081; discover them
    (§7).
11. **A fresh launch does not land on the Chat tab.** Both the old flow ("Chats") and
    a Characters-title assertion were wrong; the shell assertion in
    `e2e/.maestro/01-smoke-boot.yaml` is tab-agnostic on purpose.
12. **`e2e/app-debug.apk` + `e2e/reports/junit-report.xml` are tracked in git** —
    builds always dirty the tree; do not stage them.
13. **`uiautomator dump` in a tight loop ANRs this app.** Polling the hierarchy every
    few seconds (as `adb shell uiautomator dump` + a manual loop does) makes the app
    miss input-dispatch deadlines: *"ANR in … Reason: Input dispatching timed out
    (… Waited 5000ms for FocusEvent)"*. Dump once, at rest, and prefer Maestro (which
    paces its own polling). This is a tooling artifact, not an app crash.
14. **The dev-channel update dialog races `when: visible` guards.** It is raised
    asynchronously (a few seconds after launch), so a guard evaluated immediately
    after `launchApp` misses it. Wait for `"<shell>|Update available"` and *then*
    dismiss (see the smoke flow). Tapping its "Cancel" label with `adb shell input
    tap` did **not** dismiss it; `KEYCODE_BACK` / `pressKey: Back` does.
15. **The ＋ FAB is invisible to uiautomator/Maestro.** `testID="add-ai-partner"` does
    not appear in the hierarchy (icon-only FAB), so `tapOn: id:` cannot reach it —
    tap the point (960,1960) on a 1080×2400 device.
16. **`adb push`ed files are not in DocumentsUI's "Recent".** Broadcast
    `MEDIA_SCANNER_SCAN_FILE` for the file first, or the picker shows "No items".
17. **The chat's first view does not show the stored greeting** (observed
    2026-12-14): opening a chat from a freshly imported card renders *"This character
    has no greeting yet — start the conversation your way."* even though
    `first_mes` (534 chars) and the entity's embedded `character_profile` are present
    engine-side. Captured in
    `avatar-assets\draconia\pilot-evidence\02-chat-draconia-base-first-view.png`.
    Do not treat an "empty" first chat as a broken import — check
    `GET /api/character-profiles/<id>` first.
