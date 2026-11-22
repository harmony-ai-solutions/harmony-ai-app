/**
 * Phase 6-2 — stage asset build script.
 *
 * Pins that a Rive-capable stage build actually EMITS the optional runtime next
 * to the stage bundle (never inside it), copies both WASM builds, and records
 * the file list + sizes in `stage-version.json`. The build is driven into a
 * temporary directory through the script's output overrides, so the repo's
 * gitignored asset folders are untouched.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/* The build script is Node-only CJS tooling (eslintignored); its exports are
 * still unit-tested here. */
const { resolveRivePackage, stageAssetFileNames } = require('../../../scripts/build-stage-assets.cjs');

const APP_ROOT = path.resolve(__dirname, '..', '..', '..');
const SCRIPT = path.join(APP_ROOT, 'scripts', 'build-stage-assets.cjs');

describe('stage asset planning', () => {
  it('lists only the base files without Rive', () => {
    expect(stageAssetFileNames()).toEqual(['index.html', 'stage.js']);
  });

  it('appends the rive runtime + both wasm builds when the peer is present', () => {
    expect(stageAssetFileNames({ rive: true })).toEqual([
      'index.html',
      'stage.js',
      'rive-runtime.js',
      'rive.wasm',
      'rive_fallback.wasm',
    ]);
  });

  it('resolves the installed @rive-app/canvas-advanced package', () => {
    const rive = resolveRivePackage(APP_ROOT);
    expect(rive).not.toBeNull();
    expect(path.basename(rive.wasm)).toBe('rive.wasm');
    expect(path.basename(rive.fallbackWasm)).toBe('rive_fallback.wasm');
    expect(fs.statSync(rive.wasm).size).toBeGreaterThan(1_000_000);
    expect(fs.statSync(rive.fallbackWasm).size).toBeGreaterThan(1_000_000);
  });
});

describe('stage asset build (temp output)', () => {
  let dir: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stage-assets-'));
    execFileSync(process.execPath, [SCRIPT], {
      cwd: APP_ROOT,
      env: {
        ...process.env,
        STAGE_ASSETS_ANDROID_OUT: path.join(dir, 'android'),
        STAGE_ASSETS_IOS_OUT: path.join(dir, 'ios'),
      },
      stdio: 'ignore',
      timeout: 120_000,
    });
  }, 140_000);

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('emits the rive files into both platform asset folders', () => {
    for (const platform of ['android', 'ios']) {
      for (const name of stageAssetFileNames({ rive: true })) {
        expect(fs.existsSync(path.join(dir, platform, name))).toBe(true);
      }
    }
  });

  it('records the emitted files and their sizes in the version stamp', () => {
    const version = JSON.parse(
      fs.readFileSync(path.join(dir, 'android', 'stage-version.json'), 'utf8'),
    );
    expect(version.files).toEqual(stageAssetFileNames({ rive: true }));
    expect(version.sizes['rive-runtime.js']).toBeGreaterThan(100_000);
    expect(version.sizes['rive.wasm']).toBeGreaterThan(1_000_000);
    expect(version.sizes['stage.js']).toBeGreaterThan(0);
  });

  it('keeps the runtime lazy: stage.js is much smaller than rive-runtime.js', () => {
    const stage = fs.statSync(path.join(dir, 'android', 'stage.js')).size;
    const runtime = fs.statSync(
      path.join(dir, 'android', 'rive-runtime.js'),
    ).size;
    expect(stage).toBeLessThan(runtime);
    // The peer runtime must not be inlined into the stage bundle.
    const stageSource = fs.readFileSync(
      path.join(dir, 'android', 'stage.js'),
      'utf8',
    );
    expect(stageSource).not.toContain('canvas_advanced');
    // The shim injects the separate script only when a rive mount asks.
    expect(stageSource).toContain('rive-runtime.js');
  });
});
