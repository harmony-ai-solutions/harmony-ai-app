# Vendoring `@soulbitsai/avatar-stage` (app)

> Avatar feature phase 5-1. Mirrors the desktop host's vendoring arrangement
> (`harmony-link-private/frontend/docs/avatar-stage-vendoring.md`) so both hosts
> consume the same package bytes the same way.

## Why

`@soulbitsai/avatar-stage` is still unpublished (npm wiring pending). The app
consumes its **built** `dist/` through a `file:` dependency:

```json
"@soulbitsai/avatar-stage": "file:./vendor/@soulbitsai/avatar-stage"
```

`vendor/@soulbitsai/avatar-stage/` is the committed artifact: `package.json`
(pruned), `dist/`, `README.md`, `LICENSE` and `SYNCED-FROM.json` (version + git
SHA + sync date of the source checkout).

## Refresh

```bash
npm run sync:avatar-stage            # rebuild in the source repo, then copy
npm run sync:avatar-stage -- --copy  # copy the existing dist as-is
```

Source checkout: `$AVATAR_STAGE_DIR`, else `../../SoulbitsAI/avatar-stage`
(sibling org folder of this repo on the standard Go source layout).

After a sync, in this order:

1. `npm install` — only when the dependency itself changed (`file:` deps are
   copied into `node_modules` on install; a stale copy silently keeps the old
   dist).
2. `npm run build:stage-assets` — rebuilds the WebView bundle from the new
   vendored dist (wired into `preandroid` / `preios`).
3. `npm run test:unit` — the contract/store/bridge suites read the package's
   own conformance tables.
4. Commit `vendor/`, `package.json`/`package-lock.json` and any code the new
   version required, together.

## What the app imports

| import | used by |
| --- | --- |
| `@soulbitsai/avatar-stage` (root) | mode contract (`resolveStageMode`, `stageTransitionAction`, `resolveModeSwitcher`, capability flags), bridge codec (`encodeEnvelope`/`decodeEnvelope`/`createBridgeBatcher`/`hostClockHandshake`), event helpers (`fromEngineEvent`, `parseKeyList`), types |
| `@soulbitsai/avatar-stage/testdata` | jest conformance tables (`MODE_RESOLUTION_CASES`, `STAGE_TRANSITION_CASES`, `MODE_SWITCHER_CASES`, `CAPABILITY_FLAG_SNAPSHOT`) |
| `@soulbitsai/avatar-stage/adapters/sheet` | **only** inside `stage-web/stage.js` (the WebView bundle), never in the RN layer |

`vendor/**` is excluded from ESLint (`.eslintrc.js`): it is upstream build
output, not code authored here.

## Lockstep rules

- Never edit `vendor/` by hand — the sync script owns it.
- Never re-implement the mode contract or the bridge envelope format in the app.
  If the app needs a new rule, it belongs in the shared package.
- The WebView bundle is version-locked: `scripts/build-stage-assets.cjs` resolves
  the package to `vendor/…/dist` and writes `stage-version.json` next to the
  bundle so a device can be traced back to the package version.
