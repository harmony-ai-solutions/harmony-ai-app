/* eslint-env browser, es2020 */
/**
 * Lazy bridge to the Rive runtime bundle (avatar feature 6-2).
 *
 * `@soulbitsai/avatar-stage/adapters/rive` reaches its optional peer with a
 * dynamic `import("@rive-app/canvas-advanced")` inside `mount()`. In a
 * file://-loaded, IIFE stage bundle a bare dynamic import cannot resolve, and
 * inlining the runtime would ship ~190 KB of JS to every sheet-only session.
 *
 * `scripts/build-stage-assets.cjs` therefore:
 *   - aliases `@rive-app/canvas-advanced` to THIS shim (small, inlined);
 *   - emits the real runtime as a separate `rive-runtime.js` (IIFE, global
 *     `__avatarStageRiveModule`) next to `stage.js`.
 *
 * This shim injects that script on first use (only a rive appearance mounts),
 * then hands the module's default export back to the adapter's
 * `loadRiveRuntime()`. `rive.wasm` / `rive_fallback.wasm` are copied beside the
 * bundle; the bootstrap's `locateFile` answers the runtime's WASM request.
 */

/** @type {Promise<unknown>|null} */
let pending = null;

/** The runtime script URL, relative to the page (file:// safe). */
function runtimeScriptUrl() {
  try {
    return new URL('rive-runtime.js', document.baseURI).href;
  } catch {
    return 'rive-runtime.js';
  }
}

/** Inject the runtime script once and resolve with its global module object. */
function loadRuntimeModule() {
  if (window.__avatarStageRiveModule) {
    return Promise.resolve(window.__avatarStageRiveModule);
  }
  if (pending) return pending;
  pending = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = runtimeScriptUrl();
    script.async = true;
    script.onload = () => {
      const module = window.__avatarStageRiveModule;
      if (module) resolve(module);
      else reject(new Error('rive-runtime.js loaded without __avatarStageRiveModule'));
    };
    script.onerror = () => {
      pending = null;
      reject(new Error('rive-runtime.js failed to load'));
    };
    (document.head || document.documentElement).appendChild(script);
  });
  return pending;
}

/**
 * The factory shape `loadRiveRuntime()` expects. The adapter calls
 * `container.default ?? module` and then invokes it with the
 * `{locateFile, wasmBinary}` options, expecting a runtime object back.
 */
export default async function riveRuntimeFactory(options) {
  const container = await loadRuntimeModule();
  const factory =
    (container && container.default) || container || window.__avatarStageRiveModule;
  if (typeof factory !== 'function') {
    throw new Error('rive-runtime.js has no callable Rive factory');
  }
  return factory(options);
}
