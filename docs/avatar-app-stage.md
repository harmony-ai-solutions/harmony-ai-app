# Avatar stage in the app (phases 5-1 + 3-3)

The app hosts the shared avatar stage in a **single lazily-created
`react-native-webview`** per chat screen. Everything protocol- or
mode-related is delegated to the shared package; the app owns layout,
lifecycle and the host side of the bridge.

## Layers

| piece | file | responsibility |
| --- | --- | --- |
| Mode contract | `@soulbitsai/avatar-stage` (vendored) | `resolveStageMode`, `stageTransitionAction`, `resolveModeSwitcher`, capability flags — never re-implemented |
| Store | `src/store/avatarStageStore.ts` + `avatarStageUtils.ts` | per-entity mode, global `avatarsOff`, snapshot cache, expression/lip-sync feeds, stage-handle registry + dispatch queue. Persistence in AsyncStorage under `hl.avatar.stagePrefs` (same key as desktop) |
| Engine wiring | `src/services/avatar/avatarStageEvents.ts` + `EntitySessionService` cases | `AI_EXPRESSION_UPDATE`, `APPEARANCE_UPDATE`, `EXPRESSION_SET`, `AVATAR_V1_REQUEST_CAPABILITIES`, `AVATAR_V1_PRESENCE_REJECTED` |
| Host bridge | `src/services/avatar/stageBridge.ts` | envelope codec (from the shared package), ≤60 Hz queued flush via `injectJavaScript`, `onMessage` decode, clock handshake on `stage/ready` |
| Stage host | `src/components/avatar/AvatarStageWebView.tsx` | lazy mount gate, snapshot+manifest seeding, poster placeholder, fail-open |
| Chrome | `src/components/avatar/CallModeHUD.tsx`, `ModePill.tsx` | call-mode HUD (mic FAB, ⚑ flags, transcript toggle), compact mode pill |
| Screen | `src/screens/ChatDetailScreen.tsx` | three layouts (chat-only / split / call) |
| Settings | `src/screens/settings/AvatarSettingsScreen.tsx` | "avatars off" + per-character mode preference |

## The three layouts (mode contract §1)

- **chat-only** — nothing is rendered and nothing is created. The guard is
  `shouldMountStage` (mode + appearances + avatarsOff + surface), and RN's
  unmount is the contract's `destroy()`.
- **side-by-side** — `flex` column: stage ≈40 % top, chat body ≈60 %.
- **fullscreen (call mode)** — stage full-bleed, `ScreenHeader` hidden, HUD on
  top; the existing message list + composer move into a bottom-sheet transcript
  (`52 %`, reveal via the HUD handle or an edge swipe). Mount stays the same
  instance: stage-mode → stage-mode is a layout change only.

## WebView bundle pipeline

`npm run build:stage-assets` (`scripts/build-stage-assets.cjs`):

```
stage-web/index.html + stage-web/stage.js
  + vendor/@soulbitsai/avatar-stage (ESM dist + adapters/sheet)
        │ esbuild (iife, es2019, minified)
        ▼
android/app/src/main/assets/stage/{index.html,stage.js,stage-version.json}
ios/StageAssets/{index.html,stage.js,stage-version.json,README.md}
```

- Wired into `preandroid`, `preandroid-prod`, `preios`, `prebuild:e2e:android`
  and `build:e2e:ios`, so the bundle can never drift from the vendored package.
- Both outputs are **generated** and gitignored.
- The bundle is loaded as `file:///android_asset/stage/index.html` (Android) and
  `file://<main bundle>/StageAssets/index.html` (iOS).

### iOS: one-time Xcode step (required)

Xcode must copy `ios/StageAssets` into the app bundle as a **folder
reference**:

1. Open `ios/HarmonyAIChat.xcworkspace`.
2. Drag `ios/StageAssets` into the `HarmonyAIChat` group → **Create folder
   references**, tick the app target.
3. Confirm `Build Phases ▸ Copy Bundle Resources` lists `StageAssets`.

Deviation from the brief: the build script does **not** edit
`project.pbxproj` (UUID churn/merge conflicts make that fragile from Node);
instead it emits the folder plus `ios/StageAssets/README.md` with the steps
above. Without the reference the stage fails open (poster placeholder, chat
unaffected).

## Bridge (2-1 protocol)

Envelopes only: `{v:1, type:'stage/event'|'stage/state'|'stage/ready'|'host/clock'}`.

```
RN host                                        WebView (stage-web/stage.js)
  ├─ injectedJavaScriptBeforeContentLoaded ───▶ window.__AVATAR_STAGE_INIT__
  │    {v,entityId,variant,manifest,snapshot,posterUrl,baseUrl,token,transitionMs}
  │                                            createStage(sheet) → applySnapshot → start()
  │◀──────────────────── stage/ready ───────────┤  (variant, manifestId, transitionMs)
  ├───────────── host/clock {t} ───────────────▶│  shared-clock offset
  ├── injectJavaScript(__avatarStageReceive) ──▶│  stage/event (batched ≤60 Hz, latest-wins,
  │                                             │  viseme coalesced by window peak)
  │◀──────────────────── stage/state ───────────┤  telemetry → store `speakingByEntity`
```

- The host uses the shared `encodeEnvelope`/`decodeEnvelope`/`createBridgeBatcher`
  — no second codec.
- The stage never talks to the engine. It receives the manifest inline (the host
  fetched `GET …/state` + `GET /api/avatar/library/:id/manifest` **before** the
  WebView exists) and resolves asset URLs against `baseUrl` with the loopback
  token.
- Seed is snapshot-replay on every mount (contract §5.2): no warm state, no
  cached vocabulary.

## Presence registration (`soulbits.app.ui`)

The app answers `AVATAR_V1_REQUEST_CAPABILITIES` on the **delivering socket**
with `AVATAR_V1_REGISTER_EXPRESSIONS` / `..._REGISTER_STANCES`
(`{plugin_id:'soulbits.app.ui', entries:[{key}]}`), built from the bound
appearance's `expression_keys_json` / `stance_keys_json`.

**Silence rule:** the literal `"null"` key list means "every key the profile
offers" — those keys are not on the wire, so the presence sends nothing and the
engine keeps owning the set. No appearance = nothing to declare = silence.

## Lifecycle & fail-open

- Backgrounding (`AppState` → not `active`) tears the stage down; foregrounding
  re-mounts from a fresh seed per mode. Snapshot-restore optimisation is 9-1.
- Any failure (seed fetch, WebView load, missing iOS bundle) keeps the poster
  placeholder and never blocks chat rendering. A 12 s mount timeout flips the
  placeholder to the "unavailable" treatment.
- WebView props are pinned by R4: `allowsInlineMediaPlayback`,
  `mediaPlaybackRequiresUserAction={false}`, `opaque`.

## Tests

| suite | covers |
| --- | --- |
| `src/services/avatar/__tests__/stageBridge.test.ts` | codec symmetry vs the package, clock offset math, batching/coalescing, malformed frames |
| `src/store/__tests__/avatarStageStore.test.ts` | `MODE_RESOLUTION_CASES` / `STAGE_TRANSITION_CASES` / `MODE_SWITCHER_CASES` / `CAPABILITY_FLAG_SNAPSHOT`, persistence, dispatch queue |
| `src/services/avatar/__tests__/avatarStageEvents.test.ts` | payload validation, register rules incl. the `"null"` silence |
| `src/services/__tests__/entitySessionAvatarWiring.test.ts` | the five engine-event cases end-to-end through `handleEntityEvent` |
| `src/components/avatar/__tests__/AvatarStageWebView.test.tsx` | lazy mount gate, seeding, ready/handle, teardown, background |
| `src/components/avatar/__tests__/avatarChrome.test.tsx` | pill hidden/disabled/writes, HUD ⚑ disabled-with-reason, mic/transcript presses |

## Manual (device-only) verification

- Android and iOS device builds (the bundled page + WebView type surface cannot
  be exercised under Jest): live chat on a sheet-bound entity, all three
  layouts, background/foreground teardown/restore, airplane-mode chat (stage
  degrades to the poster), and the iOS folder-reference copy step.
