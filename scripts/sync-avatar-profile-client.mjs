#!/usr/bin/env node
/**
 * sync-avatar-profile-client.mjs — refresh the vendored
 * `@soulbitsai/avatar-profile-client` copy.
 *
 * Why vendoring: the shared avatar management client is still unpublished (npm
 * wiring pending), so the app consumes its BUILT `dist/` through a `file:`
 * dependency — the same arrangement the desktop host ships. This script is the
 * only supported way to refresh that copy, so the committed bytes always say
 * where they came from: it writes
 * `vendor/@soulbitsai/avatar-profile-client/SYNCED-FROM.json` with the package
 * version, the source checkout's git SHA and the sync date.
 *
 * This mirrors `sync-avatar-stage.mjs` deliberately: same flow, same pruned
 * manifest, same required-dist check, same `--copy` escape hatch.
 *
 * Usage (from the app repo root):
 *
 *   node scripts/sync-avatar-profile-client.mjs            # rebuild in the source repo, then copy
 *   node scripts/sync-avatar-profile-client.mjs --copy     # copy the existing dist as-is
 *   node scripts/sync-avatar-profile-client.mjs --no-build # alias of --copy
 *
 * Source checkout: `$AVATAR_PROFILE_CLIENT_DIR`, else
 * `../../SoulbitsAI/avatar-profile-client`.
 *
 * Flow after a sync: `npm install` (only when the dependency itself changes) →
 * `npm run test:unit` → commit the vendor dir together with the package.json
 * change. See `docs/avatar-profile-client-vendoring.md`.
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
const DEFAULT_SOURCE_DIR = path.resolve(
    appRoot,
    '..',
    '..',
    'SoulbitsAI',
    'avatar-profile-client',
);

/** Package directory inside `node_modules` (and inside the vendor tree). */
const PACKAGE_PATH = ['@soulbitsai', 'avatar-profile-client'];

/** Files/directories copied from the source checkout, in copy order. */
const COPY_ENTRIES = ['package.json', 'dist', 'README.md', 'LICENSE'];

/**
 * Built files the host imports. The client publishes a single flat bundle (no
 * adapter sub-paths), so a missing `index.cjs` means the source was never built.
 */
const REQUIRED_DIST_FILES = ['index.js', 'index.cjs', 'index.d.ts', 'index.d.cts'];

const args = new Set(process.argv.slice(2));
const copyOnly = args.has('--copy') || args.has('--no-build');

const sourceDir = process.env.AVATAR_PROFILE_CLIENT_DIR
    ? path.resolve(process.env.AVATAR_PROFILE_CLIENT_DIR)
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
            `[avatar-profile-client] ${cwd} has no node_modules; copying the existing dist. ` +
                'Run `npm install` there to allow a fresh build.',
        );
        return false;
    }
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    console.log(`[avatar-profile-client] building in ${cwd}`);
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
            `avatar-profile-client source checkout not found at ${sourceDir}. ` +
                'Set AVATAR_PROFILE_CLIENT_DIR to its location.',
        );
    }

    const sourcePkg = await readJson(path.join(sourceDir, 'package.json'));
    if (sourcePkg.name !== '@soulbitsai/avatar-profile-client') {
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
            console.warn(`[avatar-profile-client] ${entry} is absent in the source; skipped.`);
            continue;
        }
        await cp(from, path.join(vendorDir, entry), { recursive: true });
    }

    // The vendored package is a BUILT artifact: strip the source-only fields so
    // `npm install` in this repo never resolves the package's dev toolchain
    // (tsup/typescript/vitest) into our tree.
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
        `[avatar-profile-client] vendored ${sourcePkg.name}@${manifest.version} ` +
            `(${manifest.gitSha ?? 'unknown sha'}) → ${path.relative(appRoot, vendorDir)}`,
    );
    console.log(`[avatar-profile-client] entries: ${entries.join(', ')}`);
}

main().catch((error) => {
    console.error(
        `[avatar-profile-client] sync failed: ${error instanceof Error ? error.message : error}`,
    );
    process.exitCode = 1;
});
