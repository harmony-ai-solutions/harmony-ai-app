#!/usr/bin/env node
/**
 * sync-avatar-stage.mjs — refresh the vendored `@soulbitsai/avatar-stage` copy.
 *
 * Why vendoring: the shared avatar-stage package is still unpublished (npm
 * wiring pending), so the app consumes its BUILT `dist/` through a `file:`
 * dependency — exactly the arrangement the desktop host ships. This script is
 * the only supported way to refresh that copy, so the committed bytes always
 * say where they came from: it writes
 * `vendor/@soulbitsai/avatar-stage/SYNCED-FROM.json` with the package version,
 * the source checkout's git SHA and the sync date.
 *
 * Usage (from the app repo root):
 *
 *   node scripts/sync-avatar-stage.mjs            # rebuild in the source repo, then copy
 *   node scripts/sync-avatar-stage.mjs --copy     # copy the existing dist as-is
 *   node scripts/sync-avatar-stage.mjs --no-build # alias of --copy
 *
 * Source checkout: `$AVATAR_STAGE_DIR`, else `../../SoulbitsAI/avatar-stage`
 * (sibling organisation checkout next to this repo's own org folder — the app
 * lives at `<GOPATH>/src/github.com/harmony-ai-solutions/harmony-ai-app`).
 *
 * Flow after a sync: `npm install` (only when the dependency itself changes) →
 * `npm run test:unit` → `npm run build:stage-assets` → commit the vendor dir
 * together with the package.json change. See `docs/avatar-stage-vendoring.md`.
 *
 * Node-only, no dependencies: it is run by humans and by CI, never bundled.
 */

import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(scriptDir, '..');

/** Default sibling checkout of the shared package. */
const DEFAULT_SOURCE_DIR = path.resolve(appRoot, '..', '..', 'SoulbitsAI', 'avatar-stage');

/** Package directory inside `node_modules` (and inside the vendor tree). */
const PACKAGE_PATH = ['@soulbitsai', 'avatar-stage'];

/** Files/directories copied from the source checkout, in copy order. */
const COPY_ENTRIES = ['package.json', 'dist', 'README.md', 'LICENSE'];

/** Built files the host imports; a missing one means the source was never built. */
const REQUIRED_DIST_FILES = [
    'index.js',
    'index.cjs',
    'testdata.js',
    'testdata.cjs',
    path.join('adapters', 'sheet', 'index.js'),
    path.join('adapters', 'rive', 'index.js'),
    path.join('adapters', 'vrm', 'index.js'),
];

const args = new Set(process.argv.slice(2));
const copyOnly = args.has('--copy') || args.has('--no-build');

const sourceDir = process.env.AVATAR_STAGE_DIR
    ? path.resolve(process.env.AVATAR_STAGE_DIR)
    : DEFAULT_SOURCE_DIR;

const vendorDir = path.join(appRoot, 'vendor', ...PACKAGE_PATH);

/** @param {string} target @returns {Promise<boolean>} */
async function exists(target) {
    try {
        await stat(target);
        return true;
    } catch {
        return false;
    }
}

/**
 * Run the package's build. Fails soft when the source checkout has no
 * node_modules yet (a fresh clone): the existing dist is copied and the caller
 * is told to `npm install && npm run build` there first.
 *
 * @param {string} cwd
 * @returns {Promise<boolean>} true when a fresh build ran.
 */
async function buildSource(cwd) {
    if (!(await exists(path.join(cwd, 'node_modules')))) {
        console.warn(
            `[avatar-stage] ${cwd} has no node_modules; copying the existing dist. ` +
                'Run `npm install` there to allow a fresh build.',
        );
        return false;
    }
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    console.log(`[avatar-stage] building in ${cwd}`);
    // Current Node on Windows refuses to spawn a `.cmd` directly without a
    // shell (spawnSync npm.cmd EINVAL). Run npm's CLI through this node binary
    // when npm exposes its JS entry point, else fall back to a shell on Windows.
    const npmExecPath = process.env.npm_execpath;
    if (
        process.platform === 'win32' &&
        npmExecPath &&
        npmExecPath.endsWith('.js')
    ) {
        execFileSync(process.execPath, [npmExecPath, 'run', 'build'], {
            cwd,
            stdio: 'inherit',
        });
    } else {
        execFileSync(npmCmd, ['run', 'build'], {
            cwd,
            stdio: 'inherit',
            ...(process.platform === 'win32' ? { shell: true } : {}),
        });
    }
    return true;
}

/** @param {string} cwd @returns {string|null} */
function gitSha(cwd) {
    try {
        return execFileSync('git', ['rev-parse', 'HEAD'], {
            cwd,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    } catch {
        return null;
    }
}

/** @param {string} file @returns {Promise<any>} */
async function readJson(file) {
    return JSON.parse(await readFile(file, 'utf8'));
}

async function main() {
    if (!(await exists(sourceDir))) {
        throw new Error(
            `avatar-stage source checkout not found at ${sourceDir}. ` +
                'Set AVATAR_STAGE_DIR to its location.',
        );
    }

    const sourcePkg = await readJson(path.join(sourceDir, 'package.json'));
    if (sourcePkg.name !== '@soulbitsai/avatar-stage') {
        throw new Error(`unexpected package at ${sourceDir}: ${sourcePkg.name ?? '(no name)'}`);
    }

    if (!copyOnly) {
        await buildSource(sourceDir);
    }

    for (const relative of REQUIRED_DIST_FILES) {
        const file = path.join(sourceDir, 'dist', relative);
        if (!(await exists(file))) {
            throw new Error(
                `missing ${path.join('dist', relative)} in ${sourceDir}; build the package first.`,
            );
        }
    }

    await rm(vendorDir, { recursive: true, force: true });
    await mkdir(vendorDir, { recursive: true });

    for (const entry of COPY_ENTRIES) {
        const from = path.join(sourceDir, entry);
        if (!(await exists(from))) {
            console.warn(`[avatar-stage] ${entry} is absent in the source; skipped.`);
            continue;
        }
        await cp(from, path.join(vendorDir, entry), { recursive: true });
    }

    // The vendored package is a BUILT artifact: strip the source-only fields so
    // `npm install` in this repo never resolves the package's dev toolchain
    // (tsup/vitest/jsdom) into our tree. `file:` dependencies expose their
    // package.json to the resolver, so leaving devDependencies there would add
    // ~100 unrelated packages to package-lock.json.
    const {
        devDependencies: _devDependencies,
        scripts: _scripts,
        files: _files,
        ...publishable
    } = sourcePkg;
    await writeFile(
        path.join(vendorDir, 'package.json'),
        `${JSON.stringify(publishable, null, 2)}\n`,
        'utf8',
    );

    const manifest = {
        name: sourcePkg.name,
        version: sourcePkg.version ?? null,
        gitSha: gitSha(sourceDir),
        date: new Date().toISOString(),
        source: sourceDir,
        rebuilt: !copyOnly,
    };
    await writeFile(
        path.join(vendorDir, 'SYNCED-FROM.json'),
        `${JSON.stringify(manifest, null, 2)}\n`,
        'utf8',
    );

    const entries = await readdir(vendorDir);
    console.log(
        `[avatar-stage] vendored ${sourcePkg.name}@${manifest.version} ` +
            `(${manifest.gitSha ?? 'unknown sha'}) → ${path.relative(appRoot, vendorDir)}`,
    );
    console.log(`[avatar-stage] entries: ${entries.join(', ')}`);
}

main().catch((error) => {
    console.error(`[avatar-stage] sync failed: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
});
