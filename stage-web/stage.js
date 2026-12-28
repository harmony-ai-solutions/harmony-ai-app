/* eslint-env browser, es2020 */
/**
 * Avatar stage WebView bootstrap (app host, avatar feature 5-1).
 *
 * This is the ONLY app-authored piece of the stage bundle: everything else is
 * the shared `@soulbitsai/avatar-stage` ESM (bundled by
 * `scripts/build-stage-assets.cjs`), so the bridge codec, the reducer, the mode
 * contract and the sheet adapter are never re-implemented here.
 *
 * Boot sequence (matches the mode contract §5.2 snapshot-replay):
 *
 *   1. read `window.__AVATAR_STAGE_INIT__` — the host's init event, injected
 *      before content load: `{v, entityId, variant, manifest, snapshot,
 *      posterUrl, baseUrl, token, transitionMs}`. The RN host has ALREADY
 *      fetched `GET /api/avatar/entities/:id/state` and the resolved manifest,
 *      so the first paint is seeded, never warm state;
 *   2. create the stage against `#stage-root` (`transitionBudget: "phone"`);
 *   3. `stage.applySnapshot(snapshot)` → `stage.start()`;
 *   4. post `stage/ready` after the first frame (the host answers with the
 *      `host/clock` handshake);
 *   5. every later message arrives through `window.__avatarStageReceive(json)`
 *      (host `injectJavaScript`) or a `message` event, decoded with the shared
 *      `decodeEnvelope`.
 *
 * Wire envelopes only: `stage/event` (in), `stage/state` (out, batched ≤60 Hz),
 * `stage/ready` (out), `host/clock` (both directions).
 */

import {
  BRIDGE_ENVELOPE_VERSION,
  BRIDGE_MESSAGE_TYPE,
  STAGE_LOCAL_EVENT_TYPE,
  channelOf,
  createBridgeBatcher,
  createHostClock,
  createStage,
  decodeEnvelope,
  encodeEnvelope,
  toWireState,
} from '@soulbitsai/avatar-stage';
// Side-effect imports: register the `sheet` and `vrm` variants. Without them
// `createStage` throws `adapter_not_registered`. The VRM entry registers only;
// `three` and `@pixiv/three-vrm` stay behind the adapter's lazy imports.
import '@soulbitsai/avatar-stage/adapters/sheet';
import '@soulbitsai/avatar-stage/adapters/vrm';
import { loadRiveAdapterModule } from './rive-adapter-loader.js';

/** @typedef {import('@soulbitsai/avatar-stage').Stage} Stage */

const DEFAULT_TRANSITION_MS = 200;
const FLUSH_INTERVAL_MS = 1000 / 60;
const RIVE_VARIANT = 'rive';

/** One-shot SIMD probe (Chrome 91+ / iOS 15+; older WebViews get the fallback). */
const WASM_SIMD_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60,
  0x00, 0x01, 0x7b, 0x03, 0x02, 0x01, 0x00, 0x0a, 0x0a, 0x01, 0x08, 0x00,
  0x41, 0x00, 0xfd, 0x0f, 0xfd, 0x62, 0x0b,
]);

function supportsWasmSimd() {
  try {
    return (
      typeof WebAssembly === 'object' &&
      typeof WebAssembly.validate === 'function' &&
      WebAssembly.validate(WASM_SIMD_PROBE)
    );
  } catch {
    return false;
  }
}

/** The WASM file the runtime should compile (`locateFile` answer). */
function riveWasmFile() {
  return supportsWasmSimd() ? 'rive.wasm' : 'rive_fallback.wasm';
}

/** Resolve a file beside the stage bundle (works from file://). */
function stageAssetUrl(file) {
  try {
    return new URL(file, document.baseURI).href;
  } catch {
    return file;
  }
}


/** @type {Stage|null} */
let stage = null;
let readySent = false;
let bootFailed = false;
let bootStarted = false;
/** Serialized promise chain: a loadAppearance call settles before any dispatch. */
let appearanceChain = Promise.resolve();

const now = () => Date.now();
const hostClock = createHostClock({ now });

/** Deliver one envelope to the RN host (or the parent frame in a browser). */
function postRaw(encoded) {
  try {
    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
      window.ReactNativeWebView.postMessage(encoded);
      return;
    }
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(encoded, '*');
      return;
    }
    window.postMessage(encoded, '*');
  } catch (error) {
    // The bridge must never throw into a frame loop.
    console.warn('[avatar-stage] post failed', error);
  }
}

function postEnvelope(envelope) {
  postRaw(encodeEnvelope(envelope));
}

/** One coalesced flush per 60 Hz window; latest-wins per channel. */
const batcher = createBridgeBatcher({
  minIntervalMs: FLUSH_INTERVAL_MS,
  now,
});
let flushTimer = null;

function scheduleFlush() {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const emitted = batcher.flush({ now: now(), force: true });
    for (const envelope of emitted) postEnvelope(envelope);
  }, FLUSH_INTERVAL_MS);
}

/** @param {import('@soulbitsai/avatar-stage').BridgeEnvelope} envelope */
function queue(envelope) {
  batcher.enqueue(envelope);
  scheduleFlush();
}

/** Make the manifest's asset URLs absolute against the loopback base URL. */
function absolutizeManifest(manifest, baseUrl) {
  if (!manifest || typeof manifest !== 'object') return manifest;
  const base = typeof baseUrl === 'string' ? baseUrl.replace(/\/+$/, '') : '';
  if (base === '') return manifest;
  const absolute = value =>
    typeof value === 'string' && value !== '' && !/^[a-z]+:\/\//i.test(value) && !value.startsWith('data:')
      ? `${base}${value.startsWith('/') ? '' : '/'}${value}`
      : value;
  const assets = Array.isArray(manifest.assets)
    ? manifest.assets.map(asset => ({
        ...asset,
        url: absolute(asset && asset.url),
        poster_url: absolute(asset && asset.poster_url),
        thumb_url: absolute(asset && asset.thumb_url),
      }))
    : [];
  return { ...manifest, assets };
}

/** One resolved look inside an appearance document (assets absolutized). */
function absolutizeLook(look, baseUrl) {
  if (!look || typeof look !== 'object') return look;
  return absolutizeManifest(look, baseUrl);
}

/**
 * Absolutize every resolved look an appearance document carries (look, body,
 * garments) against the loopback base URL. The document itself is passed
 * through unchanged apart from the nested asset URLs.
 */
function absolutizeDocument(doc, baseUrl) {
  if (!doc || typeof doc !== 'object') return doc;
  const garments = Array.isArray(doc.garments)
    ? doc.garments.map(garment => absolutizeLook(garment, baseUrl))
    : [];
  return {
    ...doc,
    look: doc.look ? absolutizeLook(doc.look, baseUrl) : null,
    body: doc.body ? absolutizeLook(doc.body, baseUrl) : null,
    garments,
  };
}

/** The variant of the look an appearance document mounts. */
function documentVariant(doc) {
  const look = doc && (doc.look || doc.body || (Array.isArray(doc.garments) ? doc.garments[0] : null));
  return look && typeof look.variant === 'string' ? look.variant : '';
}

/**
 * Fetch shim for the stage core. The authored manifest is inline (the host
 * already fetched it), so this only serves a future `manifestUrl` path; asset
 * bytes are loaded by the adapter's own `<img>/<video>` elements, which use the
 * absolutized URLs above.
 */
function stageFetch(url) {
  const init = window.__AVATAR_STAGE_INIT__ || {};
  const base = typeof init.baseUrl === 'string' ? init.baseUrl.replace(/\/+$/, '') : '';
  const target = /^[a-z]+:\/\//i.test(url) || base === '' ? url : `${base}${url.startsWith('/') ? '' : '/'}${url}`;
  const headers = init.token ? { 'X-Loopback-Token': init.token } : {};
  return fetch(target, { headers }).then(response => ({
    ok: response.ok,
    status: response.status,
    json: () => response.json(),
  }));
}

/** The init payload is injected before content load by the RN host. */
function stageBytesFetch(url) {
  const init = window.__AVATAR_STAGE_INIT__ || {};
  const base =
    typeof init.baseUrl === 'string' ? init.baseUrl.replace(/\/+$/, '') : '';
  const target =
    /^[a-z]+:\/\//i.test(url) || base === ''
      ? url
      : `${base}${url.startsWith('/') ? '' : '/'}${url}`;
  const headers = init.token ? { 'X-Loopback-Token': init.token } : {};
  return fetch(target, { headers });
}

/**
 * Lazy Rive adapter import: evaluated once per page (importing it registers the
 * `rive` variant as a side effect). A rejected import is not cached so a later
 * mount can retry.
 */
let riveModulePromise = null;
function loadRiveModule() {
  if (!riveModulePromise) {
    riveModulePromise = loadRiveAdapterModule().catch(error => {
      riveModulePromise = null;
      throw error;
    });
  }
  return riveModulePromise;
}

/** Whether the Rive adapter has been imported (and therefore registered). */
let riveAdapterRegistered = false;

/**
 * Adapter options for mounts that may render Rive. The VRM adapter reads only
 * `fetchBytes`; the Rive adapter reads its own WASM location and device pixel
 * ratio. Every such mount receives the full set so a cross-variant re-seed
 * (VRM → Rive) still hands the Rive adapter what it needs.
 */
function buildAdapterOptions() {
  return {
    fetchBytes: stageBytesFetch,
    locateFile: () => stageAssetUrl(riveWasmFile()),
    devicePixelRatio:
      typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1,
  };
}

/**
 * Prepare the rive variant: register the adapter (lazy import — a sheet-only
 * session never evaluates it), surface the manifest's structured issues as
 * stage warnings, and hand the adapter its WASM location + authenticated
 * `.riv` bytes fetch. A failed import rejects: a Rive boot fails to mount and
 * a live re-seed rejects so the host shows the unavailable state.
 */
async function prepareRiveAdapter(manifest) {
  let riveModule = null;
  try {
    riveModule = await loadRiveModule();
  } catch (error) {
    console.warn('[avatar-stage] rive adapter unavailable', error);
    throw error;
  }
  riveAdapterRegistered = true;
  if (riveModule && typeof riveModule.validateRiveManifest === 'function') {
    try {
      const validation = riveModule.validateRiveManifest(manifest);
      for (const issue of validation.issues || []) {
        console.warn(
          `[avatar-stage] rive_manifest_${issue.code}`,
          issue.path ? `${issue.path}: ${issue.message}` : issue.message,
        );
      }
    } catch (error) {
      console.warn('[avatar-stage] rive manifest validation failed', error);
    }
  }
  return buildAdapterOptions();
}

/**
 * A live re-seed may target a variant whose adapter was never registered: a
 * stage booted with a VRM (or sheet) outfit never evaluated the lazy Rive
 * import. Register it before `loadAppearance`; a failed import rejects the
 * re-seed.
 */
async function ensureDocumentAdapter(appearanceDocument) {
  if (documentVariant(appearanceDocument) !== RIVE_VARIANT) return;
  if (riveAdapterRegistered) return;
  await prepareRiveAdapter(
    appearanceDocument.look || appearanceDocument.body || null,
  );
}

function hidePoster() {
  const poster = document.getElementById('stage-poster');
  if (poster) poster.style.display = 'none';
}

/**
 * Fullscreen paint (host side): the shared Rive adapter sizes its canvas
 * backing store only at mount and observes no resize, so a layout change
 * (side-by-side → fullscreen, rotation, window resize) leaves a stale bitmap
 * under the new box (letterboxed canvas / blank bars / stretched paint).
 * Mirror the desktop host's `syncCanvasBackingStore`: keep the direct-child
 * canvas backing store matched to `#stage-root` CSS size × devicePixelRatio.
 * The sheet adapter's canvases live inside its own layer and are untouched
 * (`#stage-root > canvas` only selects the Rive adapter's canvas).
 */
function syncStageCanvasBackingStore() {
  const root = document.getElementById('stage-root');
  if (!root) return false;
  const canvas = root.querySelector(':scope > canvas');
  if (!canvas) return false;
  const width = Math.max(1, Math.round(root.clientWidth || 0));
  const height = Math.max(1, Math.round(root.clientHeight || 0));
  const dpr =
    typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0
      ? window.devicePixelRatio
      : 1;
  const backingWidth = Math.max(1, Math.floor(width * dpr));
  const backingHeight = Math.max(1, Math.floor(height * dpr));
  let changed = false;
  if (canvas.width !== backingWidth) {
    canvas.width = backingWidth;
    changed = true;
  }
  if (canvas.height !== backingHeight) {
    canvas.height = backingHeight;
    changed = true;
  }
  return changed;
}

let canvasSyncObserver = null;
function observeStageCanvas() {
  syncStageCanvasBackingStore();
  const root = document.getElementById('stage-root');
  if (!root) return;
  if (typeof ResizeObserver === 'function' && !canvasSyncObserver) {
    canvasSyncObserver = new ResizeObserver(() => {
      syncStageCanvasBackingStore();
    });
    canvasSyncObserver.observe(root);
  }
  if (!window.__avatarStageCanvasResizeBound) {
    window.__avatarStageCanvasResizeBound = true;
    window.addEventListener('resize', () => syncStageCanvasBackingStore());
    window.addEventListener('orientationchange', () => syncStageCanvasBackingStore());
  }
}

function sendReady() {
  if (readySent || !stage) return;
  readySent = true;
  postEnvelope({
    v: BRIDGE_ENVELOPE_VERSION,
    type: BRIDGE_MESSAGE_TYPE.STAGE_READY,
    variant: stage.variant,
    manifestId:
      stage.getManifest() && typeof stage.getManifest().id === 'string'
        ? stage.getManifest().id
        : null,
    transitionMs: stage.transitionMs,
    t: now(),
  });
}

/**
 * Apply one event only after any queued appearance load has settled: the host
 * injects `__avatarStageLoadAppearance(document)` BEFORE the stance event, so
 * the re-seed is guaranteed to land before the event is dispatched (§11).
 */
function handleStageEvent(stageEvent) {
  if (!stage || !stageEvent || typeof stageEvent.type !== 'string') return;
  appearanceChain = appearanceChain
    .then(() => {
      if (!stage) return;
      if (stageEvent.type === STAGE_LOCAL_EVENT_TYPE.SNAPSHOT) {
        // Defensive: the init path already applied the snapshot.
        stage.applySnapshot(stageEvent.payload);
        return;
      }
      stage.dispatch(stageEvent);
    })
    .catch(error => {
      console.warn('[avatar-stage] dispatch failed', error);
    });
}

/**
 * Host → stage re-seed channel: the host fetched the appearance-level document
 * for a new stance and injects it BEFORE the stance event is sent. The load is
 * chained ahead of every subsequent dispatch.
 */
window.__avatarStageLoadAppearance = nextDocument => {
  if (!stage) throw new Error('avatar stage is not mounted');
  if (!nextDocument || typeof nextDocument !== 'object') return false;
  const init = window.__AVATAR_STAGE_INIT__ || {};
  const base =
    typeof init.baseUrl === 'string' ? init.baseUrl.replace(/\/+$/, '') : '';
  const appearanceDocument = absolutizeDocument(nextDocument, base);
  const load = appearanceChain.then(async () => {
    if (!stage) throw new Error('avatar stage is not mounted');
    try {
      await ensureDocumentAdapter(appearanceDocument);
      return await stage.loadAppearance(appearanceDocument);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[avatar-stage] re-seed failed ${message}`);
      if (typeof window.__avatarStageReseedFailed === 'function') {
        window.__avatarStageReseedFailed(String(message));
      }
      throw error;
    }
  });
  appearanceChain = load.catch(() => {});
  return load;
};

function receive(raw) {
  const decoded = decodeEnvelope(raw);
  if (!decoded.ok) {
    console.warn('[avatar-stage] rejected envelope', decoded.error);
    return;
  }
  const envelope = decoded.envelope;
  switch (envelope.type) {
    case BRIDGE_MESSAGE_TYPE.STAGE_EVENT:
      handleStageEvent(envelope.event);
      break;
    case BRIDGE_MESSAGE_TYPE.HOST_CLOCK:
      if (typeof envelope.t === 'number') hostClock.apply(envelope);
      break;
    default:
      break;
  }
}

/** The single bridge entry point the RN host calls from `injectJavaScript`. */
window.__avatarStageReceive = receive;

window.addEventListener('message', messageEvent => {
  const data = messageEvent && messageEvent.data;
  if (typeof data === 'string' && data.indexOf('"v"') !== -1) receive(data);
});

async function boot() {
  if (stage || bootStarted) return;
  const init = window.__AVATAR_STAGE_INIT__;
  if (!init || typeof init !== 'object') {
    // The RN host injects the init payload before content load, but a warm
    // WebView can execute this local page before that injection lands (the
    // pre-load script is evaluated asynchronously on Android). Do not fail:
    // the host also delivers the same payload after load through
    // `window.__avatarStageAcceptInit`, which starts the boot from here.
    return;
  }
  bootStarted = true;
  const root = document.getElementById('stage-root');
  if (!root) {
    bootFailed = true;
    return;
  }

  // Ask the host for the shared clock immediately; the reply arrives as a
  // `host/clock` handshake and can beat the `stage/ready` handshake.
  postEnvelope({
    v: BRIDGE_ENVELOPE_VERSION,
    type: BRIDGE_MESSAGE_TYPE.HOST_CLOCK,
    requestId: 'boot',
  });

  const useDocument = Boolean(init.document && typeof init.document === 'object');
  const appearanceDocument = useDocument
    ? absolutizeDocument(init.document, init.baseUrl)
    : null;
  const manifest = useDocument
    ? null
    : absolutizeManifest(init.manifest, init.baseUrl);
  const variant =
    init.variant ||
    documentVariant(appearanceDocument) ||
    (manifest && manifest.variant) ||
    'sheet';

  // Rive (6-2): the adapter is registered by a lazy import BEFORE createStage,
  // and the runtime's WASM location + `.riv` byte fetch ride along as
  // `adapterOptions`. Sheet sessions never resolve any of this. A VRM mount
  // receives the same options so a later cross-variant re-seed to Rive has
  // them (the Rive adapter itself is imported on that re-seed).
  let adapterOptions = null;
  if (variant === RIVE_VARIANT) {
    const riveManifest = appearanceDocument
      ? appearanceDocument.look || appearanceDocument.body || null
      : manifest;
    adapterOptions = await prepareRiveAdapter(riveManifest);
  } else if (variant === 'vrm') {
    adapterOptions = buildAdapterOptions();
  }

  const stageEntityId =
    typeof init.entityId === 'string' && init.entityId.trim() !== ''
      ? init.entityId.trim()
      : null;

  try {
    const created = await createStage({
      variant,
      manifest: useDocument ? appearanceDocument : manifest,
      canvas: root,
      transitionBudget: 'phone',
      transitionMs:
        typeof init.transitionMs === 'number' && init.transitionMs >= 0
          ? init.transitionMs
          : DEFAULT_TRANSITION_MS,
      fetchImpl: stageFetch,
      ...(adapterOptions ? { adapterOptions } : {}),
      onWarning: warning => {
        console.warn(
          '[avatar-stage] warning',
          warning && warning.code ? warning.code : warning,
        );
      },
      // Stage 0.8.0 host-directed callbacks: the shared bridge envelopes do
      // not carry them, so forward them as private marker frames for the RN
      // host's onMessage handler (same pattern as avatar-stage/reseed-*).
      onEvent: hostEvent => {
        postRaw(
          JSON.stringify({
            type: 'avatar-stage/host-event',
            entityId: stageEntityId,
            event: hostEvent,
          }),
        );
      },
      onError: error => {
        console.error('[avatar-stage] tick error', error);
        const code =
          error && typeof error === 'object' && typeof error.code === 'string'
            ? error.code
            : null;
        const message =
          error && typeof error === 'object' && typeof error.message === 'string'
            ? error.message
            : String(error);
        postRaw(
          JSON.stringify({
            type: 'avatar-stage/error',
            entityId: stageEntityId,
            code,
            message,
          }),
        );
      },
      onState: state => {
        queue({
          v: BRIDGE_ENVELOPE_VERSION,
          type: BRIDGE_MESSAGE_TYPE.STAGE_STATE,
          state: toWireState(state),
          t: now(),
        });
        hidePoster();
        sendReady();
      },
    });
    stage = created;
    // The adapter mounted its canvas (Rive) or layer (sheet): align the Rive
    // canvas backing store with the current container box and keep it aligned
    // across layout changes (fullscreen / rotation / resize).
    observeStageCanvas();
    if (init.snapshot && typeof init.snapshot === 'object') {
      stage.applySnapshot(init.snapshot);
    }
    stage.start();
    // A stage with no state change still counts as mounted: post ready on the
    // first tick so the host can drop the poster even for a neutral pose.
    setTimeout(() => {
      syncStageCanvasBackingStore();
      hidePoster();
      sendReady();
    }, 0);
  } catch (error) {
    bootFailed = true;
    console.error('[avatar-stage] mount failed', error);
  }
}

/**
 * Host → stage init delivery: the RN host injects the init payload before
 * content load AND after page load (race fallback). If the page booted before
 * the pre-load injection arrived, this starts the boot (idempotent); once a
 * stage exists it behaves as a re-seed.
 */
window.__avatarStageAcceptInit = nextInit => {
  if (!nextInit || typeof nextInit !== 'object') return;
  window.__AVATAR_STAGE_INIT__ = nextInit;
  if (stage) {
    if (nextInit.document && typeof nextInit.document === 'object') {
      // Same re-seed path as a live appearance swap: absolutizes the document,
      // registers a missing adapter, reports failure to the host and rejects.
      const load = window.__avatarStageLoadAppearance(nextInit.document);
      if (load && typeof load.catch === 'function') {
        load.catch(error =>
          console.error('[avatar-stage] init re-seed failed', error),
        );
      }
    }
    return;
  }
  if (bootStarted) return;
  boot().catch(error => {
    bootFailed = true;
    console.error('[avatar-stage] boot failed', error);
  });
};

/**
 * Host → stage control channel beyond envelopes: the RN host may inject an
 * updated init payload (a re-seed) through `__avatarStageReseed`.
 */
window.__avatarStageReseed = nextInit => {
  if (!nextInit || typeof nextInit !== 'object') return;
  window.__AVATAR_STAGE_INIT__ = nextInit;
  if (!stage) return;
  if (nextInit.snapshot && typeof nextInit.snapshot === 'object') {
    appearanceChain = appearanceChain
      .then(() => stage && stage.applySnapshot(nextInit.snapshot))
      .catch(error => console.warn('[avatar-stage] snapshot re-seed failed', error));
  }
  if (nextInit.document && typeof nextInit.document === 'object') {
    window.__avatarStageLoadAppearance(nextInit.document);
  }
};

/** Diagnostics for the host's mount timeout (never used for behaviour). */
window.__avatarStageStatus = () => ({
  booted: stage !== null,
  ready: readySent,
  failed: bootFailed,
  pending: batcher.pendingCount(),
  channels: typeof channelOf === 'function' ? 'ok' : 'missing',
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    boot().catch(error => {
      bootFailed = true;
      console.error('[avatar-stage] boot failed', error);
    });
  });
} else {
  boot().catch(error => {
    bootFailed = true;
    console.error('[avatar-stage] boot failed', error);
  });
}
