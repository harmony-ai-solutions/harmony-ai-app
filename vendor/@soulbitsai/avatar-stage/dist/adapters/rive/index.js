import { matchAvailableKey, splitCompoundKey } from '../../chunk-3JTCZWOB.js';
import { BlinkScheduler, parseSetBlinkPayload, normalizeViseme } from '../../chunk-B7EZJCSY.js';
import { hasAdapter, registerAdapter, resolveViewPresets, cloneViewPreset, VIEW_DEFAULTS, VIEW_BODY_NAME, resolveViewTarget, clampViewPreset, VIEW_SCALE_LIMITS, viewsEqual, startViewTransition, viewFitKind, fitContentSize, stepViewTransition, viewFrameForAlign, parseViewPresets, DuplicateAdapterError } from '../../chunk-YQPIJCGB.js';
export { DuplicateAdapterError } from '../../chunk-YQPIJCGB.js';

// src/adapters/rive/manifest.ts
var RIVE_VARIANT = "rive";
var RIVE_DEFAULT_STATE = "neutral";
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asString(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
function maybeJson(value) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (text === "" || text[0] !== "{" && text[0] !== "[") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function asMappingValue(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return void 0;
}
function normalizeMapping(raw) {
  if (typeof raw === "string") {
    const input2 = asString(raw);
    return input2 ? { input: input2 } : null;
  }
  if (!isRecord(raw)) return null;
  const input = asString(raw.input) ?? asString(raw.name) ?? asString(raw.key);
  if (!input) return null;
  const mapping = { input };
  const value = asMappingValue(raw.value);
  if (value !== void 0) mapping.value = value;
  return mapping;
}
function collectMappings(raw, path, issues) {
  const map = /* @__PURE__ */ new Map();
  if (raw === void 0 || raw === null) return map;
  if (!isRecord(raw)) {
    issues.push({
      code: "malformed_mapping",
      severity: "warning",
      path,
      message: `${path} is not an object; ignored`
    });
    return map;
  }
  for (const [key, value] of Object.entries(raw)) {
    const name = key.trim();
    if (name === "") continue;
    const mapping = normalizeMapping(value);
    if (!mapping) {
      issues.push({
        code: "malformed_mapping",
        severity: "warning",
        path: `${path}.${name}`,
        message: `${path}.${name} has no usable \`input\`; skipped`
      });
      continue;
    }
    if (map.has(name)) {
      issues.push({
        code: "duplicate_mapping",
        severity: "warning",
        path: `${path}.${name}`,
        message: `${path}.${name} is declared twice; the last one wins`
      });
    }
    map.set(name, mapping);
  }
  return map;
}
function collectVisemes(raw, issues) {
  const map = /* @__PURE__ */ new Map();
  if (raw === void 0 || raw === null) return map;
  if (!isRecord(raw)) {
    issues.push({
      code: "malformed_viseme",
      severity: "warning",
      path: "visemes",
      message: "visemes is not an object; ignored"
    });
    return map;
  }
  for (const [key, value] of Object.entries(raw)) {
    const viseme = normalizeViseme(key);
    if (!viseme) {
      issues.push({
        code: "unknown_viseme",
        severity: "warning",
        path: `visemes.${key}`,
        message: `visemes.${key} is not a canonical viseme; skipped`
      });
      continue;
    }
    const mapping = normalizeMapping(value);
    if (!mapping) {
      issues.push({
        code: "malformed_viseme",
        severity: "warning",
        path: `visemes.${key}`,
        message: `visemes.${key} has no usable \`input\`; skipped`
      });
      continue;
    }
    map.set(viseme, mapping);
  }
  return map;
}
function collectTriggers(raw, issues) {
  const triggers = { speaking: null, listening: null, thinking: null };
  if (raw === void 0 || raw === null) return triggers;
  if (!isRecord(raw)) {
    issues.push({
      code: "malformed_trigger",
      severity: "warning",
      path: "triggers",
      message: "triggers is not an object; ignored"
    });
    return triggers;
  }
  const read = (names) => {
    for (const name of names) {
      const value = raw[name];
      if (value === void 0 || value === null) continue;
      const mapping = normalizeMapping(value);
      if (!mapping) {
        issues.push({
          code: "malformed_trigger",
          severity: "warning",
          path: `triggers.${name}`,
          message: `triggers.${name} has no usable \`input\`; ignored`
        });
        continue;
      }
      return mapping.input;
    }
    return null;
  };
  triggers.speaking = read(["speaking", "speakingStart", "speaking_start"]);
  triggers.listening = read(["listening", "listeningStart", "listening_start"]);
  triggers.thinking = read(["thinking", "thinkingStart", "thinking_start"]);
  return triggers;
}
function collectBlinkTrigger(raw, issues) {
  if (!isRecord(raw)) return null;
  const value = raw.blink;
  if (value === void 0 || value === null) return null;
  const mapping = normalizeMapping(value);
  if (!mapping) {
    issues.push({
      code: "malformed_trigger",
      severity: "warning",
      path: "triggers.blink",
      message: "triggers.blink has no usable `input`; ignored"
    });
    return null;
  }
  return mapping.input;
}
function collectAssets(source) {
  const byKey = /* @__PURE__ */ new Map();
  const all = [];
  const record = isRecord(source) ? source : null;
  const look = record ? maybeJson(record.look) : null;
  const list = record ? Array.isArray(record.assets) ? record.assets : isRecord(look) && Array.isArray(look.assets) ? look.assets : [] : [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const url = asString(item.url);
    if (!url) continue;
    const record2 = {
      url,
      mime: asString(item.mime),
      kind: asString(item.kind)
    };
    all.push(record2);
    for (const key of [asString(item.id), asString(item.content_sha256)]) {
      if (key) byKey.set(key, record2);
    }
  }
  return { byKey, all };
}
function looksLikeRive(asset) {
  const path = asset.url.toLowerCase().split(/[?#]/)[0] ?? "";
  if (path.endsWith(".riv")) return true;
  const kind = (asset.kind ?? "").toLowerCase();
  return kind === "riv" || kind === "rive" || kind === "model";
}
function resolveSource(doc, assets) {
  const authored = doc.source;
  const reference = (typeof authored === "string" ? asString(authored) : null) ?? (isRecord(authored) ? asString(authored.asset_id) ?? asString(authored.asset) ?? asString(authored.url) : null) ?? asString(doc.file) ?? asString(doc.url) ?? asString(doc.src) ?? asString(doc.asset) ?? asString(doc.asset_id) ?? null;
  if (reference) {
    const asset = assets.byKey.get(reference);
    if (asset) return { url: asset.url, mime: asset.mime, reference };
    if (/^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith("/")) {
      return { url: reference, mime: asString(doc.mime), reference };
    }
  }
  const all = assets.all;
  const rive = all.find(looksLikeRive);
  if (rive) return { url: rive.url, mime: rive.mime, reference };
  if (all.length === 1) {
    const only = all[0];
    const kind = (only?.kind ?? "").toLowerCase();
    if (only && !["poster", "thumb", "manifest", "still", "clip"].includes(kind)) {
      return { url: only.url, mime: only.mime, reference };
    }
  }
  return null;
}
function findRiveDocument(source) {
  if (!isRecord(source)) return { doc: {}, found: false };
  const looksAuthored = (value) => value.mappings !== void 0 || value.artboard !== void 0 || value.artboard_name !== void 0 || value.stateMachine !== void 0 || value.state_machine !== void 0 || value.visemes !== void 0 || value.stances !== void 0;
  if (looksAuthored(source)) return { doc: source, found: true };
  const nested = maybeJson(source.manifest);
  if (isRecord(nested) && looksAuthored(nested)) return { doc: nested, found: true };
  const rive = maybeJson(source.rive);
  if (isRecord(rive) && looksAuthored(rive)) return { doc: rive, found: true };
  const look = maybeJson(source.look);
  if (isRecord(look)) {
    if (looksAuthored(look)) return { doc: look, found: true };
    const lookManifest = maybeJson(look.manifest);
    if (isRecord(lookManifest) && looksAuthored(lookManifest)) {
      return { doc: lookManifest, found: true };
    }
    if (isRecord(lookManifest)) return { doc: lookManifest, found: true };
  }
  if (isRecord(nested)) return { doc: nested, found: true };
  if (isRecord(rive)) return { doc: rive, found: true };
  return { doc: {}, found: false };
}
function parseRiveManifest(source) {
  const issues = [];
  const decoded = maybeJson(source);
  const raw = isRecord(decoded) ? decoded : {};
  const { doc, found } = findRiveDocument(decoded);
  if (!found) {
    issues.push({
      code: "not_an_object",
      severity: "error",
      path: "",
      message: "manifest is not an object; nothing to render"
    });
  }
  const assets = collectAssets(decoded);
  const mappings = collectMappings(doc.mappings ?? doc.inputs, "mappings", issues);
  const visemes = collectVisemes(doc.visemes ?? doc.viseme_map, issues);
  const stances = collectMappings(doc.stances ?? doc.stance_mappings, "stances", issues);
  const triggers = collectTriggers(doc.triggers, issues);
  const blinkTrigger = collectBlinkTrigger(doc.triggers, issues);
  const viewParse = parseViewPresets(doc.views);
  for (const viewIssue of viewParse.issues) {
    issues.push({
      code: "malformed_view",
      severity: "warning",
      path: viewIssue.name === "" ? "views" : `views.${viewIssue.name}`,
      message: viewIssue.message
    });
  }
  const views = resolveViewPresets(doc.views, doc.anchors);
  const artboard = asString(doc.artboard) ?? asString(doc.artboard_name) ?? asString(doc.artboardName);
  const stateMachine = asString(doc.stateMachine) ?? asString(doc.state_machine) ?? asString(doc.stateMachineName) ?? asString(doc.state_machine_name);
  const defaultStateRaw = doc.defaultState ?? doc.default_state;
  const defaultState = (typeof defaultStateRaw === "string" ? asString(defaultStateRaw) : null) ?? (isRecord(defaultStateRaw) ? asString(defaultStateRaw.expression) : null) ?? RIVE_DEFAULT_STATE;
  const resolvedSource = resolveSource(doc, assets);
  if (found) {
    if (!artboard) {
      issues.push({
        code: "missing_artboard",
        severity: "warning",
        path: "artboard",
        message: "no artboard named; the runtime uses the file's first artboard"
      });
    }
    if (!stateMachine) {
      issues.push({
        code: "missing_state_machine",
        severity: "warning",
        path: "stateMachine",
        message: "no state machine named; the runtime uses the artboard's first state machine"
      });
    }
    if (!resolvedSource) {
      issues.push({
        code: "missing_source",
        severity: "error",
        path: "assets",
        message: "no `.riv` source resolved; the appearance cannot render"
      });
    }
    if (mappings.size === 0) {
      issues.push({
        code: "no_mappings",
        severity: "warning",
        path: "mappings",
        message: "no expression mappings; every expression resolves to the default state"
      });
    }
  }
  const look = maybeJson(raw.look);
  return {
    id: asString(raw.id) ?? asString(raw.appearance_id) ?? null,
    libraryItemId: asString(raw.library_item_id) ?? (isRecord(look) ? asString(look.library_item_id) : null) ?? null,
    artboard,
    stateMachine,
    mappings,
    visemes,
    stances,
    triggers,
    blinkTrigger,
    views,
    defaultState,
    source: resolvedSource,
    issues,
    raw: source
  };
}
function validateRiveManifest(source) {
  const manifest = parseRiveManifest(source);
  return {
    ok: manifest.issues.every((issue) => issue.severity !== "error"),
    issues: manifest.issues,
    manifest
  };
}
function parseRiveAppearance(manifest) {
  return parseRiveManifest(manifest);
}
function resolveFromMap(map, wanted) {
  const match = matchAvailableKey(wanted, map.keys());
  if (!match) return null;
  const mapping = map.get(match.key);
  if (!mapping) return null;
  return {
    key: match.key,
    mapping,
    exact: match.reason === "exact",
    reason: match.reason
  };
}
function resolveCompound(map, wanted) {
  const components = splitCompoundKey(wanted);
  if (components.length < 2) return null;
  for (const part of components) {
    const hit = resolveFromMap(map, part);
    if (hit) {
      return {
        key: hit.key,
        mapping: hit.mapping,
        reason: hit.reason === "namespace" ? "namespace" : "compound"
      };
    }
  }
  return null;
}
function resolveExpressionMapping(manifest, requested) {
  const wanted = typeof requested === "string" ? requested.trim() : "";
  if (wanted === "") {
    return resolveDefaultMapping(manifest, "");
  }
  const direct = resolveFromMap(manifest.mappings, wanted);
  if (direct) {
    return {
      key: direct.key,
      mapping: direct.mapping,
      requested: wanted,
      exact: direct.exact,
      fallback: false,
      reason: direct.reason
    };
  }
  const compound = resolveCompound(manifest.mappings, wanted);
  if (compound) {
    return {
      key: compound.key,
      mapping: compound.mapping,
      requested: wanted,
      exact: false,
      fallback: true,
      reason: compound.reason
    };
  }
  return resolveDefaultMapping(manifest, wanted);
}
function resolveDefaultMapping(manifest, requested) {
  const neutral = manifest.mappings.get(RIVE_DEFAULT_STATE);
  if (neutral) {
    return {
      key: RIVE_DEFAULT_STATE,
      mapping: neutral,
      requested,
      exact: false,
      fallback: requested !== "",
      reason: "neutral"
    };
  }
  if (manifest.defaultState !== RIVE_DEFAULT_STATE) {
    const fallback = resolveFromMap(manifest.mappings, manifest.defaultState);
    if (fallback) {
      return {
        key: fallback.key,
        mapping: fallback.mapping,
        requested,
        exact: false,
        fallback: requested !== "",
        reason: "default"
      };
    }
  }
  return {
    key: null,
    mapping: null,
    requested,
    exact: false,
    fallback: requested !== "",
    reason: "none"
  };
}
function resolveStanceMapping(manifest, stance) {
  const wanted = typeof stance === "string" ? stance.trim() : "";
  if (wanted === "") {
    return {
      key: null,
      mapping: null,
      requested: "",
      exact: false,
      fallback: false,
      reason: "none"
    };
  }
  const direct = resolveFromMap(manifest.stances, wanted);
  if (direct) {
    return {
      key: direct.key,
      mapping: direct.mapping,
      requested: wanted,
      exact: direct.exact,
      fallback: false,
      reason: direct.reason
    };
  }
  const compound = resolveCompound(manifest.stances, wanted);
  if (compound) {
    return {
      key: compound.key,
      mapping: compound.mapping,
      requested: wanted,
      exact: false,
      fallback: true,
      reason: compound.reason
    };
  }
  return {
    key: null,
    mapping: null,
    requested: wanted,
    exact: false,
    fallback: true,
    reason: "none"
  };
}
function riveExpressionKeys(manifest) {
  return [...manifest.mappings.keys()];
}

// src/adapters/rive/runtime.ts
var RiveRuntimeLoadError = class extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "RiveRuntimeLoadError";
  }
};
async function loadRiveRuntime(options = {}) {
  let module;
  try {
    module = await import('@rive-app/canvas-advanced');
  } catch (cause) {
    throw new RiveRuntimeLoadError(
      "the Rive runtime is not installed; add @rive-app/canvas-advanced to the host",
      { cause }
    );
  }
  const container = module;
  const factory = container.default ?? module;
  if (typeof factory !== "function") {
    throw new RiveRuntimeLoadError("the Rive runtime module has no callable export");
  }
  const runtimeOptions = {};
  if (options.locateFile) runtimeOptions.locateFile = options.locateFile;
  if (options.wasmBinary) runtimeOptions.wasmBinary = options.wasmBinary;
  let runtime;
  try {
    runtime = await factory(
      runtimeOptions.locateFile || runtimeOptions.wasmBinary ? runtimeOptions : void 0
    );
  } catch (cause) {
    throw new RiveRuntimeLoadError("the Rive runtime failed to initialize", { cause });
  }
  if (!runtime || typeof runtime.load !== "function" || typeof runtime.makeRenderer !== "function" || typeof runtime.StateMachineInstance !== "function") {
    throw new RiveRuntimeLoadError("the Rive runtime object is missing required methods");
  }
  return runtime;
}

// src/adapters/rive/adapter.ts
var RIVE_TRANSITION_BUDGET = "state-machine";
var RiveAdapterError = class extends Error {
  code;
  constructor(code, message, options) {
    super(message, options);
    this.name = "RiveAdapterError";
    this.code = code;
  }
};
function defaultLog() {
  const consoleLike = globalThis.console;
  if (consoleLike && typeof consoleLike.debug === "function") {
    return (message, detail) => consoleLike.debug(message, detail);
  }
  return () => {
  };
}
function clamp01(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
function isCanvasLike(target) {
  return typeof target === "object" && target !== null && typeof target.getContext === "function";
}
function asRiveAdapterError(error, fallback) {
  if (error instanceof RiveAdapterError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new RiveAdapterError(fallback, message, { cause: error });
}
function readRiveOptions(raw) {
  if (!raw) return {};
  const options = {};
  const runtimeLoader = raw.runtimeLoader;
  if (typeof runtimeLoader === "function") {
    options.runtimeLoader = runtimeLoader;
  }
  const locateFile = raw.locateFile;
  if (typeof locateFile === "function") {
    options.locateFile = locateFile;
  }
  if (raw.wasmBinary instanceof ArrayBuffer) options.wasmBinary = raw.wasmBinary;
  const fetchBytes = raw.fetchBytes;
  if (typeof fetchBytes === "function") options.fetchBytes = fetchBytes;
  const doc = raw.document;
  if (doc === null || doc && typeof doc === "object") options.document = doc;
  const dpr = raw.devicePixelRatio;
  if (typeof dpr === "number" && Number.isFinite(dpr) && dpr > 0) options.devicePixelRatio = dpr;
  if (typeof raw.fit === "string" && raw.fit.trim() !== "") options.fit = raw.fit.trim();
  if (typeof raw.alignment === "string" && raw.alignment.trim() !== "") {
    options.alignment = raw.alignment.trim();
  }
  const log = raw.log;
  if (typeof log === "function") options.log = log;
  const blinkRandom = raw.blinkRandom;
  if (typeof blinkRandom === "function") options.blinkRandom = blinkRandom;
  return options;
}
var RiveAdapter = class {
  variant = RIVE_VARIANT;
  log;
  runtimeLoader;
  fetchBytes;
  documentRef;
  devicePixelRatio;
  fitName;
  alignmentName;
  transitionMs;
  blinkScheduler;
  manifest = null;
  runtime = null;
  runtimePromise = null;
  session = null;
  canvas = null;
  /** The canvas this adapter created under a container (removed on destroy). */
  ownedCanvas = null;
  state = null;
  bytes = null;
  bytesPromise = null;
  status = "idle";
  mounted = false;
  destroyed = false;
  loadToken = 0;
  appliedExpression = null;
  appliedStance = null;
  appliedViseme = null;
  expressionSignature = null;
  stanceSignature = null;
  visemeSignature = null;
  expressionKey = null;
  stanceKey = null;
  lastViseme = null;
  viewPresets = resolveViewPresets();
  viewCurrent = cloneViewPreset(VIEW_DEFAULTS.body);
  viewTarget = cloneViewPreset(VIEW_DEFAULTS.body);
  viewName = VIEW_BODY_NAME;
  viewTransition = null;
  viewSets = 0;
  lastAmplitude = 0;
  lastSpeaking = false;
  lastListening = false;
  lastThinking = false;
  logged = /* @__PURE__ */ new Set();
  fallbacks = 0;
  expressionWrites = 0;
  stanceWrites = 0;
  visemeWrites = 0;
  triggerFires = 0;
  renderFrames = 0;
  constructor(createOptions, options = {}) {
    this.log = options.log ?? defaultLog();
    this.transitionMs = createOptions.transitionMs;
    this.runtimeLoader = options.runtimeLoader ?? (() => loadRiveRuntime({
      ...options.locateFile ? { locateFile: options.locateFile } : {},
      ...options.wasmBinary ? { wasmBinary: options.wasmBinary } : {}
    }));
    this.fetchBytes = options.fetchBytes ?? defaultBytesFetch();
    this.documentRef = options.document ?? (typeof document === "undefined" ? null : document);
    this.devicePixelRatio = options.devicePixelRatio ?? 1;
    this.fitName = options.fit ?? "contain";
    this.alignmentName = options.alignment ?? "center";
    this.blinkScheduler = new BlinkScheduler({ random: options.blinkRandom });
  }
  // -------------------------------------------------------------------------
  // StageAdapter
  // -------------------------------------------------------------------------
  async mount(target, state) {
    this.assertAlive();
    this.state = state;
    try {
      this.canvas = this.resolveCanvas(target);
      this.mounted = true;
      await this.prepareSession();
    } catch (error) {
      throw asRiveAdapterError(error, "mount_failed");
    }
    this.trackActivity(state);
  }
  update(state, dtMs) {
    if (this.destroyed) return;
    this.state = state;
    this.applyStateInputs(state);
    this.fireActivityTriggers(state);
    this.advanceBlink(dtMs);
    this.advanceView(dtMs);
    if (!this.session) return;
    this.renderFrame(Math.max(0, dtMs) / 1e3);
  }
  /**
   * Blink switch (0.6.0): turns the shared blink scheduler on or off. Off stops
   * the scheduler at once and leaves the face as it is; expression, visemes,
   * stance and idle are untouched.
   */
  setBlink(action) {
    if (this.destroyed) return;
    const parsed = parseSetBlinkPayload(action);
    if (!parsed) return;
    this.blinkScheduler.setEnabled(parsed.enabled);
  }
  /**
   * Render settings (0.7.0) belong to the VRM renderer; a Rive look ignores
   * `render` and answers `setRender` without an error.
   */
  setRender(_action) {
  }
  /**
   * The mouth channel. Writes the mapped viseme input (or `sil`) — always after
   * `update()` in the stage's frame order, which is what makes the mouth win.
   * `null` viseme maps to the canonical `sil` entry when the manifest declares
   * one, else it releases the previous viseme input.
   */
  setSpeaking(viseme, amplitude) {
    if (this.destroyed) return;
    const next = viseme;
    const level = clamp01(amplitude);
    const silence = "sil";
    const key = next ?? silence;
    const changedViseme = key !== this.lastViseme;
    const changedLevel = Math.abs(level - this.lastAmplitude) >= 1e-3;
    if (!changedViseme && !changedLevel) return;
    const manifest = this.manifest;
    const mapping = manifest?.visemes.get(key) ?? null;
    if (!this.session) {
      this.lastViseme = key;
      this.lastAmplitude = level;
      return;
    }
    if (!mapping) {
      if (changedViseme && next !== null) {
        this.logOnce(`rive: viseme "${key}" has no mapping; no-op`);
      }
      if (changedViseme && this.appliedViseme) {
        this.releaseMapping(this.appliedViseme, null);
        this.appliedViseme = null;
      }
    } else {
      const signature = `${mapping.input}\0${String(mapping.value)}\0${level.toFixed(3)}`;
      if (signature !== this.visemeSignature) {
        if (this.appliedViseme && this.appliedViseme.input !== mapping.input) {
          this.releaseMapping(this.appliedViseme, mapping);
        }
        this.writeVisemeMapping(mapping, level, changedViseme);
        this.appliedViseme = mapping;
        this.visemeSignature = signature;
      }
    }
    this.lastViseme = key;
    this.lastAmplitude = level;
  }
  async loadAppearance(manifest) {
    if (this.destroyed) return;
    const parsed = parseRiveManifest(manifest);
    this.manifest = parsed;
    this.viewPresets = parsed.views;
    for (const issue of parsed.issues) {
      this.log(`rive: ${issue.severity} (${issue.code}): ${issue.message}`);
    }
    this.resetApplied();
    this.bytes = null;
    this.bytesPromise = null;
    this.expressionKey = null;
    this.stanceKey = null;
    if (this.viewName) {
      const resolved = resolveViewTarget(this.viewPresets, this.viewName);
      if (resolved) {
        this.viewTarget = resolved;
        this.viewCurrent = cloneViewPreset(resolved);
        this.viewTransition = null;
      }
    }
    const source = parsed.source;
    if (!source) {
      this.status = "no-source";
      this.freeSession();
      return;
    }
    const token = ++this.loadToken;
    this.bytesPromise = this.startBytesLoad(source.url);
    if (!this.mounted || !this.runtime) return;
    await this.rebuild(token);
  }
  transition(state, _options) {
    if (this.destroyed) return;
    this.state = state;
    this.applyStateInputs(state);
    this.fireActivityTriggers(state);
  }
  /**
   * The view transform (0.2.0). A named view resolves against the manifest
   * `views` (defaults `body`/`face` when undeclared); explicit geometry is
   * clamped to scale `[1, 4]` and centre `[0, 1]`. The transform is applied
   * inside the alignment step (`viewFrameForAlign` + the runtime's own
   * `renderer.align`), so the fit math stays the runtime's. Transitions ease
   * out over `durationMs`, advanced by `update()`'s `dtMs`. An identical
   * in-flight target is not restarted.
   */
  setView(view, options = {}) {
    if (this.destroyed) {
      return { ok: false, code: "destroyed", reason: "rive adapter was destroyed" };
    }
    let target;
    let name;
    if (typeof view === "string") {
      const trimmed = view.trim();
      target = resolveViewTarget(this.viewPresets, trimmed);
      if (!target) {
        return { ok: false, code: "unknown_view", reason: `unknown view "${trimmed}"` };
      }
      name = trimmed;
    } else {
      const parsed = resolveViewTarget({}, view);
      if (!parsed) {
        return {
          ok: false,
          code: "invalid_view",
          reason: "view needs center:[x,y] and scale > 0"
        };
      }
      target = clampViewPreset(parsed, { maxScale: VIEW_SCALE_LIMITS.max });
      name = null;
    }
    const durationMs = typeof options.durationMs === "number" && Number.isFinite(options.durationMs) ? Math.max(0, options.durationMs) : 0;
    const sameTarget = this.viewTransition !== null && viewsEqual(this.viewTarget, target);
    this.viewName = name;
    this.viewTarget = cloneViewPreset(target);
    this.viewSets += 1;
    if (sameTarget) {
      return { ok: true, view: cloneViewPreset(target), applied: true };
    }
    if (durationMs <= 0 || viewsEqual(this.viewCurrent, target)) {
      this.viewCurrent = cloneViewPreset(target);
      this.viewTransition = null;
    } else {
      this.viewTransition = startViewTransition(this.viewCurrent, target, durationMs);
    }
    return { ok: true, view: cloneViewPreset(target), applied: true };
  }
  /** Fitted geometry for gesture math (CSS px; uses the configured DPR). */
  getViewMetrics() {
    if (this.destroyed || !this.session) return null;
    const artboard = this.session.artboard;
    const bounds = artboard.bounds ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    const frame = this.canvasFrame(artboard);
    const dpr = this.devicePixelRatio > 0 ? this.devicePixelRatio : 1;
    const viewportWidth = (frame.maxX - frame.minX) / dpr;
    const viewportHeight = (frame.maxY - frame.minY) / dpr;
    const contentWidth = Math.max(0, bounds.maxX - bounds.minX);
    const contentHeight = Math.max(0, bounds.maxY - bounds.minY);
    if (!(viewportWidth > 0) || !(viewportHeight > 0) || !(contentWidth > 0) || !(contentHeight > 0)) {
      return null;
    }
    const fit = viewFitKind(this.fitName);
    const content = fitContentSize(
      { width: viewportWidth, height: viewportHeight },
      { width: contentWidth, height: contentHeight },
      fit
    );
    return {
      viewport: { width: viewportWidth, height: viewportHeight },
      content
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.status = "destroyed";
    this.freeSession();
    if (this.ownedCanvas) {
      safe(() => this.ownedCanvas?.remove?.());
      this.ownedCanvas = null;
    }
    this.runtime = null;
    this.runtimePromise = null;
    this.canvas = null;
    this.bytes = null;
    this.bytesPromise = null;
    this.manifest = null;
    this.state = null;
    this.mounted = false;
    this.resetApplied();
  }
  // -------------------------------------------------------------------------
  // diagnostics
  // -------------------------------------------------------------------------
  getDiagnostics() {
    return {
      status: this.status,
      mounted: this.mounted,
      destroyed: this.destroyed,
      budget: RIVE_TRANSITION_BUDGET,
      transitionMs: this.transitionMs,
      manifestId: this.manifest?.id ?? null,
      artboardName: this.session?.artboardName ?? null,
      stateMachineName: this.session?.stateMachineName ?? null,
      inputCount: this.session?.inputs.size ?? 0,
      expressionKey: this.expressionKey,
      stanceKey: this.stanceKey,
      viseme: this.lastViseme,
      fallbacks: this.fallbacks,
      expressionWrites: this.expressionWrites,
      stanceWrites: this.stanceWrites,
      visemeWrites: this.visemeWrites,
      triggerFires: this.triggerFires,
      renderFrames: this.renderFrames,
      view: {
        current: cloneViewPreset(this.viewCurrent),
        target: cloneViewPreset(this.viewTarget),
        name: this.viewName
      },
      viewSets: this.viewSets,
      issues: this.manifest ? [...this.manifest.issues] : []
    };
  }
  // -------------------------------------------------------------------------
  // session lifecycle
  // -------------------------------------------------------------------------
  async prepareSession() {
    if (!this.manifest) return;
    if (!this.manifest.source) {
      this.status = "no-source";
      return;
    }
    await this.rebuild(this.loadToken);
  }
  async ensureRuntime() {
    if (this.runtime) return this.runtime;
    if (!this.runtimePromise) {
      this.runtimePromise = this.runtimeLoader().then((runtime) => {
        this.runtime = runtime;
        return runtime;
      });
    }
    try {
      return await this.runtimePromise;
    } catch (error) {
      this.status = "failed";
      if (error instanceof RiveRuntimeLoadError) {
        throw new RiveAdapterError("runtime_unavailable", error.message, { cause: error });
      }
      throw asRiveAdapterError(error, "runtime_unavailable");
    }
  }
  async ensureBytes() {
    if (this.bytes) return this.bytes;
    if (this.bytesPromise) {
      const bytes2 = await this.bytesPromise;
      this.bytes = bytes2;
      return bytes2;
    }
    const source = this.manifest?.source;
    if (!source) return null;
    const bytes = await this.readBytes(source.url);
    this.bytes = bytes;
    return bytes;
  }
  startBytesLoad(url) {
    const promise = this.readBytes(url);
    promise.catch(() => {
    });
    return promise;
  }
  async readBytes(url) {
    const fetchFn = this.fetchBytes;
    if (!fetchFn) {
      throw new RiveAdapterError(
        "bytes_unavailable",
        "no fetch implementation for the .riv bytes; inject `fetchBytes`"
      );
    }
    let response;
    try {
      response = await fetchFn(url);
    } catch (cause) {
      throw new RiveAdapterError("bytes_fetch_failed", `failed to fetch the .riv: ${url}`, {
        cause
      });
    }
    if (!response || response.ok !== true) {
      throw new RiveAdapterError(
        "bytes_fetch_failed",
        `the .riv request failed with status ${response?.status ?? "unknown"}`
      );
    }
    try {
      const buffer = await response.arrayBuffer();
      return new Uint8Array(buffer);
    } catch (cause) {
      throw new RiveAdapterError("bytes_fetch_failed", "the .riv body is not readable", { cause });
    }
  }
  async rebuild(token) {
    const runtime = await this.ensureRuntime();
    if (this.destroyed || token !== this.loadToken) return;
    const bytes = await this.ensureBytes();
    if (this.destroyed || token !== this.loadToken) return;
    if (!bytes) {
      this.status = "no-source";
      this.freeSession();
      return;
    }
    if (!this.canvas) {
      throw new RiveAdapterError("mount_failed", "the adapter has no canvas to render on");
    }
    this.status = "loading";
    let file;
    try {
      file = await runtime.load(bytes);
    } catch (cause) {
      this.status = this.session ? "degraded" : "failed";
      throw new RiveAdapterError("file_load_failed", "the .riv file failed to load", { cause });
    }
    if (this.destroyed || token !== this.loadToken) {
      safe(() => file.unref());
      return;
    }
    const manifest = this.manifest;
    let degraded = false;
    let artboard = null;
    if (manifest?.artboard) {
      const expected = manifest.artboard;
      const candidate = safeCall(
        () => file.artboardByName(expected),
        null
      );
      if (candidate && safeCall(() => candidate.name, "") === expected) artboard = candidate;
      if (!artboard) {
        degraded = true;
        this.log(`rive: artboard "${expected}" not found; using the first artboard`);
      }
    }
    if (!artboard && safeCall(() => file.artboardCount(), 0) > 0) {
      artboard = safeCall(() => file.artboardByIndex(0), null);
      if (manifest?.artboard) degraded = true;
    }
    if (!artboard) {
      safe(() => file.unref());
      this.status = "failed";
      throw new RiveAdapterError("artboard_missing", "the .riv file has no artboard");
    }
    let stateMachineRef = null;
    if (manifest?.stateMachine) {
      const expected = manifest.stateMachine;
      const candidate = safeCall(() => artboard.stateMachineByName(expected), null);
      if (candidate && safeCall(() => candidate.name ?? "", "") === expected) {
        stateMachineRef = candidate;
      }
      if (!stateMachineRef) {
        degraded = true;
        this.log(`rive: state machine "${expected}" not found; using the first state machine`);
      }
    }
    if (!stateMachineRef && safeCall(() => artboard.stateMachineCount(), 0) > 0) {
      stateMachineRef = safeCall(() => artboard.stateMachineByIndex(0), null);
    }
    let stateMachine = null;
    if (stateMachineRef) {
      stateMachine = safeCall(
        () => new runtime.StateMachineInstance(stateMachineRef, artboard),
        null
      );
    }
    if (!stateMachine) {
      degraded = true;
      this.log("rive: no state machine to drive; expression/viseme inputs are no-ops");
    }
    const inputs = /* @__PURE__ */ new Map();
    if (stateMachine) {
      const count = safeCall(() => stateMachine.inputCount(), 0);
      for (let index = 0; index < count; index += 1) {
        const input = safeCall(() => stateMachine.input(index), null);
        if (input && typeof input.name === "string" && input.name !== "") {
          inputs.set(input.name, input);
        }
      }
    }
    let renderer;
    try {
      renderer = runtime.makeRenderer(this.canvas);
    } catch (cause) {
      safe(() => stateMachine?.delete());
      safe(() => artboard?.delete());
      safe(() => file.unref());
      this.status = this.session ? "degraded" : "failed";
      throw new RiveAdapterError("render_failed", "the Rive renderer failed to initialize", {
        cause
      });
    }
    this.freeSession();
    this.session = {
      file,
      artboard,
      stateMachine,
      renderer,
      inputs,
      artboardName: safeCall(() => artboard.name, manifest?.artboard ?? ""),
      stateMachineName: stateMachine ? stateMachine.name ?? null : null,
      degraded
    };
    this.status = degraded ? "degraded" : "ready";
    this.resetApplied();
    if (this.state) {
      this.applyStateInputs(this.state);
      this.trackActivity(this.state);
    }
    this.renderFrame(0);
  }
  freeSession() {
    const session = this.session;
    if (!session) return;
    this.session = null;
    safe(() => session.renderer.delete());
    safe(() => session.stateMachine?.delete());
    safe(() => session.artboard.delete());
    safe(() => session.file.unref());
  }
  // -------------------------------------------------------------------------
  // inputs
  // -------------------------------------------------------------------------
  applyStateInputs(state) {
    const manifest = this.manifest;
    if (!manifest) return;
    const requested = state.expression.key.trim() === "" ? manifest.defaultState : state.expression.key.trim();
    const resolved = resolveExpressionMapping(manifest, requested);
    const signature = signatureOf(resolved, requested);
    if (signature !== this.expressionSignature) {
      this.applyExpressionMapping(resolved);
      this.expressionSignature = signature;
      this.expressionKey = resolved.key;
    }
    const stance = resolveStanceMapping(manifest, state.stance);
    const stanceSignature = signatureOf(stance, stance.requested);
    if (stanceSignature !== this.stanceSignature) {
      this.applyStanceMapping(stance);
      this.stanceSignature = stanceSignature;
      this.stanceKey = stance.key;
    }
  }
  applyExpressionMapping(resolved) {
    if (!resolved.mapping) {
      if (this.appliedExpression) {
        this.releaseMapping(this.appliedExpression, null);
        this.appliedExpression = null;
      }
      this.fallbacks += 1;
      this.logOnce(
        `rive: expression key "${resolved.requested}" has no mapping; no-op (no neutral/default)`
      );
      return;
    }
    if (resolved.fallback) {
      this.fallbacks += 1;
      this.logOnce(
        `rive: expression key "${resolved.requested}" -> "${resolved.key}" (${resolved.reason})`
      );
    } else if (resolved.reason === "namespace") {
      this.logOnce(`rive: resolved plugin-namespaced key "${resolved.requested}" -> "${resolved.key}"`);
    }
    if (this.appliedExpression) this.releaseMapping(this.appliedExpression, resolved.mapping);
    this.writeMapping(resolved.mapping);
    this.appliedExpression = resolved.mapping;
  }
  applyStanceMapping(resolved) {
    if (!resolved.mapping) {
      if (this.appliedStance) {
        this.releaseMapping(this.appliedStance, null);
        this.appliedStance = null;
      }
      if (resolved.requested !== "") {
        this.logOnce(`rive: stance key "${resolved.requested}" has no mapping; cleared`);
      }
      return;
    }
    if (this.appliedStance) this.releaseMapping(this.appliedStance, resolved.mapping);
    this.writeMapping(resolved.mapping, "stance");
    this.appliedStance = resolved.mapping;
  }
  /**
   * Write one expression/stance mapping. Booleans are written on every applied
   * change (a *re-set*, so a state machine that keys on an input edge sees the
   * write even when the value repeats), numbers get their value, triggers fire.
   */
  writeMapping(mapping, channel = "expression") {
    const input = this.session?.inputs.get(mapping.input);
    if (!input) {
      this.logOnce(`rive: input "${mapping.input}" is not on the state machine; no-op`);
      return;
    }
    const kind = this.inputKind(input);
    if (kind === "trigger") {
      if (fireTriggerInput(input)) this.triggerFires += 1;
      return;
    }
    if (kind === "bool") {
      const value = typeof mapping.value === "boolean" ? mapping.value : mapping.value !== 0;
      writeInputValue(input, "bool", value);
    } else {
      writeInputValue(input, "number", typeof mapping.value === "number" ? mapping.value : 1);
    }
    if (channel === "expression") this.expressionWrites += 1;
    else this.stanceWrites += 1;
  }
  writeVisemeMapping(mapping, amplitude, changedViseme) {
    const input = this.session?.inputs.get(mapping.input);
    if (!input) {
      this.logOnce(`rive: input "${mapping.input}" is not on the state machine; no-op`);
      return;
    }
    const kind = this.inputKind(input);
    if (kind === "trigger") {
      if (changedViseme && fireTriggerInput(input)) {
        this.triggerFires += 1;
      }
      return;
    }
    if (kind === "bool") {
      const declared = typeof mapping.value === "boolean" ? mapping.value : true;
      writeInputValue(input, "bool", declared && amplitude > 0);
    } else {
      const scale = typeof mapping.value === "number" ? mapping.value : 1;
      writeInputValue(input, "number", clamp01(amplitude * scale));
    }
    this.visemeWrites += 1;
  }
  /** Reset a mapping's inputs (boolean -> false, number -> 0, trigger untouched). */
  releaseMapping(mapping, next) {
    if (next && next.input === mapping.input) return;
    const input = this.session?.inputs.get(mapping.input);
    if (!input) return;
    const kind = this.inputKind(input);
    if (kind === "bool") writeInputValue(input, "bool", false);
    else if (kind === "number") writeInputValue(input, "number", 0);
  }
  inputKind(input) {
    const types = this.runtime?.SMIInput;
    if (types && typeof types.bool === "number" && typeof types.number === "number" && typeof types.trigger === "number") {
      if (input.type === types.trigger) return "trigger";
      if (input.type === types.number) return "number";
      if (input.type === types.bool) return "bool";
    }
    const boolPointer = typeof input.asBool === "function" ? safeCall(() => input.asBool(), null) : null;
    if (boolPointer) return "bool";
    const numberPointer = typeof input.asNumber === "function" ? safeCall(() => input.asNumber(), null) : null;
    if (numberPointer) return "number";
    if (typeof input.value === "boolean") return "bool";
    if (typeof input.value === "number") return "number";
    return "trigger";
  }
  fireActivityTriggers(state) {
    const triggers = this.manifest?.triggers;
    if (!triggers || !this.session) {
      this.trackActivity(state);
      return;
    }
    const edges = [
      { name: triggers.speaking, label: "speaking", now: state.speaking.active, before: this.lastSpeaking },
      { name: triggers.listening, label: "listening", now: state.listening, before: this.lastListening },
      { name: triggers.thinking, label: "thinking", now: state.thinking, before: this.lastThinking }
    ];
    for (const edge of edges) {
      if (edge.now !== edge.before) this.applyActivityTrigger(edge.name, edge.label, edge.now);
    }
    this.trackActivity(state);
  }
  applyActivityTrigger(name, label, active) {
    if (!name) {
      this.logOnce(`rive: no \`${label}\` trigger declared; no-op`);
      return;
    }
    const input = this.session?.inputs.get(name);
    if (!input) {
      this.logOnce(`rive: trigger input "${name}" is not on the state machine; no-op`);
      return;
    }
    const kind = this.inputKind(input);
    if (kind === "trigger") {
      if (active && fireTriggerInput(input)) {
        this.triggerFires += 1;
      }
      return;
    }
    if (kind === "bool") input.value = active;
    else input.value = active ? 1 : 0;
  }
  trackActivity(state) {
    this.lastSpeaking = state.speaking.active;
    this.lastListening = state.listening;
    this.lastThinking = state.thinking;
  }
  /**
   * The rig's blink trigger input (0.6.0): `triggers.blink` when the manifest
   * declares one, else a trigger input literally named `blink` on the mounted
   * state machine. A rig without that trigger returns null and gets nothing
   * from the stage scheduler.
   */
  blinkTriggerInput() {
    const session = this.session;
    if (!session) return null;
    const declared = this.manifest?.blinkTrigger ?? null;
    const name = declared !== null && declared.trim() !== "" ? declared : "blink";
    const input = session.inputs.get(name);
    if (!input) return null;
    return this.inputKind(input) === "trigger" ? input : null;
  }
  /** Advance the shared blink scheduler and fire the rig trigger on each blink. */
  advanceBlink(dtMs) {
    if (this.destroyed) return;
    const input = this.blinkTriggerInput();
    if (!input) return;
    const doc = this.documentRef;
    const hidden = doc?.hidden === true || doc?.visibilityState === "hidden";
    const tick = this.blinkScheduler.update(dtMs, { hidden });
    if (tick.trigger && fireTriggerInput(input)) this.triggerFires += 1;
  }
  // -------------------------------------------------------------------------
  // rendering
  // -------------------------------------------------------------------------
  advanceView(dtMs) {
    if (!this.viewTransition) return;
    const stepped = stepViewTransition(this.viewTransition, dtMs);
    this.viewTransition = stepped.transition;
    if (stepped.view) {
      this.viewCurrent = stepped.view;
    }
  }
  renderFrame(dtSeconds) {
    const session = this.session;
    if (!session) return;
    const runtime = this.runtime;
    const { renderer, artboard, stateMachine } = session;
    const fit = runtime?.Fit?.[this.fitName] ?? runtime?.Fit?.contain ?? 0;
    const alignment = runtime?.Alignment?.[this.alignmentName] ?? runtime?.Alignment?.center ?? {};
    const frame = this.canvasFrame(artboard);
    const bounds = artboard.bounds ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    const viewFrame = viewFrameForAlign(
      frame,
      bounds,
      this.viewCurrent,
      viewFitKind(this.fitName)
    );
    try {
      if (typeof renderer.beginFrame === "function") renderer.beginFrame(true);
      else renderer.clear?.();
      renderer.save();
      renderer.align(fit, alignment, viewFrame, artboard.bounds);
      stateMachine?.advance(dtSeconds);
      artboard.advance(dtSeconds);
      artboard.draw(renderer);
      renderer.restore();
      renderer.flush?.();
      runtime?.resolveAnimationFrame?.();
      this.renderFrames += 1;
    } catch (cause) {
      this.status = "failed";
      throw new RiveAdapterError("render_failed", "a Rive frame failed to render", { cause });
    }
  }
  canvasFrame(artboard) {
    const canvas = this.canvas;
    const bounds = artboard.bounds ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    const fallbackWidth = Math.max(1, bounds.maxX - bounds.minX);
    const fallbackHeight = Math.max(1, bounds.maxY - bounds.minY);
    const width = typeof canvas?.width === "number" && canvas.width > 0 ? canvas.width : fallbackWidth;
    const height = typeof canvas?.height === "number" && canvas.height > 0 ? canvas.height : fallbackHeight;
    return { minX: 0, minY: 0, maxX: width, maxY: height };
  }
  // -------------------------------------------------------------------------
  // mount helpers
  // -------------------------------------------------------------------------
  resolveCanvas(target) {
    if (isCanvasLike(target)) return target;
    const doc = this.documentRef;
    if (!doc || typeof doc.createElement !== "function") {
      throw new RiveAdapterError(
        "mount_failed",
        "Rive needs a canvas; pass an HTMLCanvasElement or mount into an element"
      );
    }
    const canvas = doc.createElement("canvas");
    const element = target;
    const width = typeof element.clientWidth === "number" ? element.clientWidth : 0;
    const height = typeof element.clientHeight === "number" ? element.clientHeight : 0;
    if (width > 0) canvas.width = Math.max(1, Math.floor(width * this.devicePixelRatio));
    if (height > 0) canvas.height = Math.max(1, Math.floor(height * this.devicePixelRatio));
    if (typeof element.appendChild === "function") element.appendChild(canvas);
    this.ownedCanvas = canvas;
    return canvas;
  }
  resetApplied() {
    this.appliedExpression = null;
    this.appliedStance = null;
    this.appliedViseme = null;
    this.expressionSignature = null;
    this.stanceSignature = null;
    this.visemeSignature = null;
    this.lastViseme = null;
    this.lastAmplitude = 0;
  }
  logOnce(message) {
    if (this.logged.has(message)) return;
    this.logged.add(message);
    this.log(message);
  }
  assertAlive() {
    if (this.destroyed) throw new RiveAdapterError("destroyed", "rive adapter was destroyed");
  }
};
function signatureOf(resolved, requested) {
  const mapping = resolved.mapping ? `${resolved.key}\0${resolved.mapping.input}\0${String(resolved.mapping.value)}` : "<none>";
  return `${requested}\0${mapping}`;
}
function safe(action) {
  try {
    action();
  } catch {
  }
}
function safeCall(action, fallback) {
  try {
    return action();
  } catch {
    return fallback;
  }
}
function fireTriggerInput(input) {
  const pointer = typeof input.asTrigger === "function" ? safeCall(() => input.asTrigger(), null) : null;
  const target = pointer && typeof pointer.fire === "function" ? pointer : input;
  if (typeof target.fire !== "function") return false;
  return safeCall(() => {
    target.fire();
    return true;
  }, false);
}
function writeInputValue(input, kind, value) {
  const toPointer = kind === "bool" ? input.asBool : input.asNumber;
  const pointer = typeof toPointer === "function" ? safeCall(() => toPointer.call(input), null) : null;
  if (pointer) {
    return safeCall(() => {
      pointer.value = value;
      return true;
    }, false);
  }
  if (typeof toPointer === "function" && pointer === null) return false;
  return safeCall(() => {
    input.value = value;
    return true;
  }, false);
}
function defaultBytesFetch() {
  const fetchFn = globalThis.fetch;
  if (typeof fetchFn !== "function") return null;
  return (url) => fetchFn(url);
}
function createRiveAdapter(createOptions) {
  return new RiveAdapter(createOptions, readRiveOptions(createOptions.options));
}
function registerRiveAdapter(options = {}) {
  try {
    registerAdapter(RIVE_VARIANT, createRiveAdapter, options);
  } catch (error) {
    if (error instanceof DuplicateAdapterError && options.override !== true) {
      return;
    }
    throw error;
  }
}

// src/adapters/rive/index.ts
if (!hasAdapter(RIVE_VARIANT)) {
  registerAdapter(RIVE_VARIANT, createRiveAdapter);
}

export { RIVE_DEFAULT_STATE, RIVE_TRANSITION_BUDGET, RIVE_VARIANT, RiveAdapter, RiveAdapterError, RiveRuntimeLoadError, createRiveAdapter, loadRiveRuntime, parseRiveAppearance, parseRiveManifest, registerRiveAdapter, resolveExpressionMapping, resolveStanceMapping, riveExpressionKeys, validateRiveManifest };
//# sourceMappingURL=index.js.map
//# sourceMappingURL=index.js.map