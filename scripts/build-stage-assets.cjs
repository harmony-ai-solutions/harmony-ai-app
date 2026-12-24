#!/usr/bin/env node
/**
 * scripts/build-stage-assets.cjs
 *
 * Bundle the avatar stage WebView page (avatar feature 5-1, step 2).
 *
 * WHAT
 *   `stage-web/index.html` + `stage-web/stage.js` (this repo's thin bootstrap)
 *   + the vendored `@soulbitsai/avatar-stage` ESM (bridge codec, reducer, mode
 *   contract, sheet adapter) → a single self-contained `stage.js`, written to
 *   BOTH platform asset locations:
 *
 *     android/app/src/main/assets/stage/   (loaded as file:///android_asset/stage/index.html)
 *     ios/StageAssets/                     (loaded from the app bundle; requires
 *                                           the one-time Xcode folder reference —
 *                                           see ios/StageAssets/README.md, which
 *                                           this script writes)
 *
 *   `stage-version.json` records the vendored package version + git SHA so a
 *   shipped bundle can be traced back to the package bytes it came from.
 *
 * WHY a build step (not hand-copied dist): the stage bundle is version-locked
 * to the vendored package. `npm run build:stage-assets` is wired into
 * `preandroid` / `preios` / the e2e builds, so the assets can never drift from
 * `vendor/@soulbitsai/avatar-stage`.
 *
 * RESOLUTION: the bundle resolves `@soulbitsai/avatar-stage` (and its
 * `/adapters/sheet` subpath) to the **vendored** dist, not `node_modules`, so
 * the emitted bundle is deterministic and does not depend on install state.
 *
 * USAGE
 *   node scripts/build-stage-assets.cjs            # build (default)
 *   node scripts/build-stage-assets.cjs --quiet    # only errors
 *
 * EXIT CODES: 0 = both outputs written; 1 = a required input is missing or the
 * bundle failed (a broken stage bundle must fail the native build that runs it).
 */

'use strict';

const fs = require('fs');
const path = require('path');

const APP_ROOT = path.resolve(__dirname, '..');
const STAGE_WEB_DIR = path.join(APP_ROOT, 'stage-web');
const VENDOR_STAGE_DIR = path.join(APP_ROOT, 'vendor', '@soulbitsai', 'avatar-stage');
const VENDOR_DIST = path.join(VENDOR_STAGE_DIR, 'dist');

const ANDROID_OUT =
  process.env.STAGE_ASSETS_ANDROID_OUT ||
  path.join(APP_ROOT, 'android', 'app', 'src', 'main', 'assets', 'stage');
const IOS_OUT =
  process.env.STAGE_ASSETS_IOS_OUT || path.join(APP_ROOT, 'ios', 'StageAssets');

/** The lazy Rive runtime shim aliased in place of the peer's bare import. */
const RIVE_SHIM = path.join(STAGE_WEB_DIR, 'rive-runtime-loader.js');

/** The optional peer runtime package (installed as an APP dependency). */
const RIVE_PACKAGE_DIR = path.join(
  APP_ROOT,
  'node_modules',
  '@rive-app',
  'canvas-advanced',
);

/** Files the stage bundle emits without Rive. */
const BASE_STAGE_FILES = Object.freeze(['index.html', 'stage.js']);

/** Extra files a Rive-capable stage bundle emits (phase 6-2). */
const RIVE_STAGE_FILES = Object.freeze([
  'rive-runtime.js',
  'rive.wasm',
  'rive_fallback.wasm',
]);

/**
 * Locate the installed Rive peer package.
 *
 * @param {string} [appRoot]
 * @returns {{dir: string, entry: string, wasm: string, fallbackWasm: string}|null}
 */
function resolveRivePackage(appRoot = APP_ROOT) {
  const dir = path.join(appRoot, 'node_modules', '@rive-app', 'canvas-advanced');
  const entry = path.join(dir, 'canvas_advanced.mjs');
  const wasm = path.join(dir, 'rive.wasm');
  const fallbackWasm = path.join(dir, 'rive_fallback.wasm');
  if (
    !fs.existsSync(entry) ||
    !fs.existsSync(wasm) ||
    !fs.existsSync(fallbackWasm)
  ) {
    return null;
  }
  return { dir, entry, wasm, fallbackWasm };
}

/**
 * The file list a build emits (exported for the build-script unit test).
 *
 * @param {{rive?: boolean}} [options]
 * @returns {string[]}
 */
function stageAssetFileNames({ rive = false } = {}) {
  return [...BASE_STAGE_FILES, ...(rive ? RIVE_STAGE_FILES : [])];
}

module.exports = { resolveRivePackage, stageAssetFileNames };

const argv = process.argv.slice(2);
const quiet = argv.includes('--quiet');
const log = (...args) => {
  if (!quiet) console.log('[stage-assets]', ...args);
};

function fail(message) {
  console.error(`[stage-assets] ✗ ${message}`);
  process.exit(1);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function ensureFile(file, label) {
  if (!fs.existsSync(file)) fail(`missing ${label}: ${path.relative(APP_ROOT, file)}`);
  return file;
}

const IOS_README = `# StageAssets (generated)

This folder is **generated** by \`npm run build:stage-assets\`
(\`scripts/build-stage-assets.cjs\`) and is gitignored. It holds the bundled
avatar stage WebView page (\`index.html\` + \`stage.js\`) that
\`src/components/avatar/AvatarStageWebView.tsx\` loads on iOS — plus, when the optional
Rive peer is installed, the lazy \`rive-runtime.js\`, \`rive.wasm\` and
\`rive_fallback.wasm\` the rive adapter loads on demand.

## One-time Xcode step (required once per checkout)

Xcode must copy this folder into the app bundle as a **folder reference**
(blue folder), not as individual files:

1. Open \`ios/HarmonyAIChat.xcworkspace\` in Xcode.
2. Drag \`ios/StageAssets\` into the \`HarmonyAIChat\` group in the Project
   navigator. In the dialog choose **"Create folder references"** (NOT "Create
   groups"), tick the \`HarmonyAIChat\` target, and press Finish.
3. Confirm \`Build Phases ▸ Copy Bundle Resources\` lists \`StageAssets\`.
4. Run the app once; the stage loads
   \`Bundle.main/StageAssets/index.html\`.

Notes:

- A folder reference survives \`build-stage-assets\` re-runs — the folder path is
  the stable contract, the contents are regenerated.
- The folder is intentionally NOT added to \`project.pbxproj\` by the build
  script: editing a pbxproj from Node is fragile (UUID churn, merge conflicts)
  and this is a one-time, reviewable project change.
- Without the reference the app still works: the stage fails open (poster
  placeholder, chat unaffected), and \`[avatarStage]\` logs the missing bundle
  path.
`;

async function main() {
  let esbuild;
  try {
    esbuild = require('esbuild');
  } catch {
    fail('esbuild is not installed — run `npm install` (it is a devDependency).');
  }

  ensureFile(path.join(STAGE_WEB_DIR, 'index.html'), 'stage host page');
  ensureFile(path.join(STAGE_WEB_DIR, 'stage.js'), 'stage bootstrap');
  ensureFile(path.join(VENDOR_DIST, 'index.js'), 'vendored avatar-stage ESM bundle');
  ensureFile(
    path.join(VENDOR_DIST, 'adapters', 'sheet', 'index.js'),
    'vendored sheet adapter bundle',
  );
  ensureFile(
    path.join(VENDOR_DIST, 'adapters', 'rive', 'index.js'),
    'vendored rive adapter bundle',
  );
  ensureFile(
    path.join(VENDOR_DIST, 'adapters', 'vrm', 'index.js'),
    'vendored vrm adapter bundle',
  );
  ensureFile(RIVE_SHIM, 'lazy rive runtime shim');

  const synced = fs.existsSync(path.join(VENDOR_STAGE_DIR, 'SYNCED-FROM.json'))
    ? readJson(path.join(VENDOR_STAGE_DIR, 'SYNCED-FROM.json'))
    : { name: '@soulbitsai/avatar-stage', version: null, gitSha: null };

  /** The optional Rive peer: the runtime bundle + WASM are skipped without it. */
  const rive = resolveRivePackage();
  if (!rive) {
    console.warn(
      '[stage-assets] ⚠ @rive-app/canvas-advanced is not installed; ' +
        'the bundle will register the rive variant but a rive mount cannot load ' +
        'its runtime. Run `npm install`.',
    );
  }

  fs.mkdirSync(ANDROID_OUT, { recursive: true });
  fs.mkdirSync(IOS_OUT, { recursive: true });

  const outfile = path.join(ANDROID_OUT, 'stage.js');
  log('bundling stage-web/stage.js + vendored avatar-stage …');
  await esbuild.build({
    entryPoints: [path.join(STAGE_WEB_DIR, 'stage.js')],
    outfile,
    bundle: true,
    format: 'iife',
    // Android WebView (Chrome 87+ on supported devices) and iOS 15 Safari.
    target: ['es2019'],
    platform: 'browser',
    legalComments: 'none',
    minify: true,
    sourcemap: false,
    logLevel: quiet ? 'silent' : 'warning',
    alias: {
      '@soulbitsai/avatar-stage': path.join(VENDOR_DIST, 'index.js'),
      '@soulbitsai/avatar-stage/adapters/sheet': path.join(
        VENDOR_DIST,
        'adapters',
        'sheet',
        'index.js',
      ),
      // Registration only; the heavy runtime stays in its own script.
      '@soulbitsai/avatar-stage/adapters/rive': path.join(
        VENDOR_DIST,
        'adapters',
        'rive',
        'index.js',
      ),
      // Registration side effect; `three` and `@pixiv/three-vrm` are resolved
      // from the app's node_modules and inlined by esbuild (phase 4-2).
      '@soulbitsai/avatar-stage/adapters/vrm': path.join(
        VENDOR_DIST,
        'adapters',
        'vrm',
        'index.js',
      ),
      // The adapter's lazy `import("@rive-app/canvas-advanced")` becomes the
      // small file://-safe shim; the package itself is NOT inlined here.
      '@rive-app/canvas-advanced': RIVE_SHIM,
    },
    define: { 'process.env.NODE_ENV': '"production"' },
  });

  const html = fs.readFileSync(path.join(STAGE_WEB_DIR, 'index.html'));

  let riveRuntimeBytes = 0;
  let riveWasmBytes = 0;
  if (rive) {
    log('bundling the lazy Rive runtime (separate script) …');
    await esbuild.build({
      entryPoints: [rive.entry],
      outfile: path.join(ANDROID_OUT, 'rive-runtime.js'),
      bundle: true,
      format: 'iife',
      globalName: '__avatarStageRiveModule',
      target: ['es2019'],
      platform: 'browser',
      legalComments: 'none',
      minify: true,
      sourcemap: false,
      logLevel: quiet ? 'silent' : 'warning',
      logOverride: { 'empty-import-meta': 'silent' },
      define: { 'process.env.NODE_ENV': '"production"' },
    });
    fs.copyFileSync(rive.wasm, path.join(ANDROID_OUT, 'rive.wasm'));
    fs.copyFileSync(
      rive.fallbackWasm,
      path.join(ANDROID_OUT, 'rive_fallback.wasm'),
    );
    riveRuntimeBytes = fs.statSync(
      path.join(ANDROID_OUT, 'rive-runtime.js'),
    ).size;
    riveWasmBytes = fs.statSync(path.join(ANDROID_OUT, 'rive.wasm')).size;
  }

  const emitted = stageAssetFileNames({ rive: Boolean(rive) });
  const sizes = {};
  for (const name of emitted) {
    sizes[name] =
      name === 'index.html'
        ? html.length
        : fs.statSync(path.join(ANDROID_OUT, name)).size;
  }

  const version = {
    package: synced.name || '@soulbitsai/avatar-stage',
    version: synced.version ?? null,
    gitSha: synced.gitSha ?? null,
    builtAt: new Date().toISOString(),
    /** Files this bundle contains (for a quick device-side sanity check). */
    files: emitted,
    /** Byte sizes for the same files (a rive runtime is expected to dominate). */
    sizes,
  };

  const writeAll = (dir) => {
    fs.writeFileSync(path.join(dir, 'index.html'), html);
    fs.writeFileSync(path.join(dir, 'stage-version.json'), `${JSON.stringify(version, null, 2)}\n`);
    if (dir === IOS_OUT) {
      fs.writeFileSync(path.join(dir, 'README.md'), IOS_README);
    }
  };

  // Android is the build target; iOS receives copies of every emitted file.
  for (const name of emitted) {
    if (name === 'index.html') continue;
    fs.copyFileSync(
      path.join(ANDROID_OUT, name),
      path.join(IOS_OUT, name),
    );
  }
  writeAll(ANDROID_OUT);
  writeAll(IOS_OUT);

  const bytes = sizes['stage.js'] ?? 0;
  log(
    `stage.js ${(bytes / 1024).toFixed(1)} KB from ${version.package}@${version.version ?? '?'} ` +
      `(${version.gitSha ? version.gitSha.slice(0, 12) : 'unknown sha'})`,
  );
  if (rive) {
    log(
      `rive-runtime.js ${(riveRuntimeBytes / 1024).toFixed(1)} KB (lazy, separate) · ` +
        `rive.wasm ${(riveWasmBytes / 1024 / 1024).toFixed(2)} MB ` +
        `(+ rive_fallback.wasm)`,
    );
  }
  log(`android → ${path.relative(APP_ROOT, ANDROID_OUT)}`);
  log(`ios     → ${path.relative(APP_ROOT, IOS_OUT)} (one-time Xcode folder ref in README.md)`);
}

if (require.main === module) {
  main().catch((error) => {
    fail(error instanceof Error ? (error.stack || error.message) : String(error));
  });
}
