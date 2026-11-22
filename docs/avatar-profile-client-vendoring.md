# Vendoring `@soulbitsai/avatar-profile-client` (app)

> Avatar feature phase 5-1. Same arrangement as
> [`avatar-stage`](./avatar-stage-vendoring.md) and the desktop host's copy.

## Why

The shared avatar **management client** (typed client for the avatar library /
appearance REST surface + the expression-set editor model) is unpublished, so
the app consumes its built `dist/` through a `file:` dependency:

```json
"@soulbitsai/avatar-profile-client": "file:./vendor/@soulbitsai/avatar-profile-client"
```

## Refresh

```bash
npm run sync:avatar-profile-client            # rebuild in the source repo, then copy
npm run sync:avatar-profile-client -- --copy  # copy the existing dist as-is
```

Source checkout: `$AVATAR_PROFILE_CLIENT_DIR`, else
`../../SoulbitsAI/avatar-profile-client`.

Then `npm install` (only when the dependency changed) → `npm run test:unit` →
commit `vendor/` + `package.json` + `package-lock.json` together.

## Current use in the app

Phase 5-1 vendors it so the avatar **library / appearance authoring** surfaces
(later phases) can call it without another dependency change. The stage path
does not use it: the stage's snapshot + manifest reads go through the app's own
loopback management client (`src/services/engine/EngineApiClient.ts`,
`src/services/avatar/avatarService.ts`), which owns the loopback token.

Because nothing imports it yet, the library/appearance REST routes are
deliberately **not** in `REQUIRED_ENGINE_ENDPOINTS` (that manifest is "the
surface the app's TS layer depends on today" and is exercised end-to-end by the
loopback smoke).
