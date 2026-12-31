'use strict';

// src/adapter.ts
var DuplicateAdapterError = class extends Error {
  constructor(variant) {
    super(`an adapter is already registered for variant "${variant}"`);
    this.name = "DuplicateAdapterError";
  }
};
var registry = /* @__PURE__ */ new Map();
function registerAdapter(variant, factory, options = {}) {
  const key = normalizeVariant(variant);
  if (registry.has(key) && options.override !== true) {
    throw new DuplicateAdapterError(key);
  }
  registry.set(key, factory);
}
function hasAdapter(variant) {
  return registry.has(normalizeVariant(variant));
}
function normalizeVariant(variant) {
  return variant.trim().toLowerCase();
}

// src/blink.ts
var BLINK_CLOSE_MS = 80;
var BLINK_HOLD_MS = 70;
var BLINK_OPEN_MS = 170;
var BLINK_DURATION_MS = BLINK_CLOSE_MS + BLINK_HOLD_MS + BLINK_OPEN_MS;
var BLINK_FIRST_MIN_MS = 1500;
var BLINK_FIRST_MAX_MS = 4e3;
var BLINK_INTERVAL_MIN_MS = 2500;
var BLINK_INTERVAL_MAX_MS = 6e3;
var BLINK_DOUBLE_PROBABILITY = 0.12;
var BLINK_DOUBLE_GAP_MIN_MS = 280;
var BLINK_DOUBLE_GAP_MAX_MS = 420;
var BlinkScheduler = class {
  random;
  enabled;
  firstMinMs;
  firstMaxMs;
  intervalMinMs;
  intervalMaxMs;
  doubleProbability;
  durationMs;
  closeMs;
  holdMs;
  openMs;
  /** Scheduler time in ms (advanced only by `update` while active). */
  nowMs = 0;
  /** Next scheduled blink start (ms), or null while disabled. */
  nextBlinkAtMs = null;
  /** Start of the blink currently being rendered, or null. */
  activeStartMs = null;
  /** The next scheduled blink is the second blink of a double blink. */
  secondOfDouble = false;
  constructor(options = {}) {
    this.random = typeof options.random === "function" ? options.random : () => Math.random();
    this.enabled = options.enabled !== false;
    const interval = options.intervalMs;
    const hasInterval = Array.isArray(interval) && interval.length >= 2 && typeof interval[0] === "number" && typeof interval[1] === "number" && Number.isFinite(interval[0]) && Number.isFinite(interval[1]) && interval[0] >= 0 && interval[1] >= interval[0];
    this.intervalMinMs = hasInterval ? interval[0] : BLINK_INTERVAL_MIN_MS;
    this.intervalMaxMs = hasInterval ? interval[1] : BLINK_INTERVAL_MAX_MS;
    this.firstMinMs = hasInterval ? interval[0] : BLINK_FIRST_MIN_MS;
    this.firstMaxMs = hasInterval ? interval[1] : BLINK_FIRST_MAX_MS;
    const doubleProbability = options.doubleProbability;
    this.doubleProbability = typeof doubleProbability === "number" && Number.isFinite(doubleProbability) ? Math.min(1, Math.max(0, doubleProbability)) : BLINK_DOUBLE_PROBABILITY;
    const duration = typeof options.durationMs === "number" && Number.isFinite(options.durationMs) && options.durationMs > 0 ? options.durationMs : BLINK_DURATION_MS;
    this.durationMs = duration;
    if (duration === BLINK_DURATION_MS) {
      this.closeMs = BLINK_CLOSE_MS;
      this.holdMs = BLINK_HOLD_MS;
      this.openMs = BLINK_OPEN_MS;
    } else {
      const scale = duration / BLINK_DURATION_MS;
      this.closeMs = BLINK_CLOSE_MS * scale;
      this.holdMs = BLINK_HOLD_MS * scale;
      this.openMs = Math.max(0, duration - this.closeMs - this.holdMs);
    }
    if (this.enabled) this.nextBlinkAtMs = this.sampleFirstDelay();
  }
  /**
   * Advance by `dtMs`. Returns the blink weight at the end of the step and
   * whether a blink starts in this step. While disabled, paused or hidden no
   * time advances and nothing fires.
   */
  update(dtMs, options = {}) {
    if (!this.enabled || options.paused === true || options.hidden === true) {
      return { weight: 0, trigger: false, triggerAt: null };
    }
    const dt = typeof dtMs === "number" && Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
    this.nowMs += dt;
    let trigger = false;
    let triggerAt = null;
    if (this.nextBlinkAtMs !== null && this.nowMs >= this.nextBlinkAtMs) {
      let startAt = this.nextBlinkAtMs;
      if (this.nowMs - startAt > this.intervalMaxMs) {
        startAt = this.nowMs;
      }
      this.activeStartMs = startAt;
      trigger = true;
      triggerAt = startAt;
      if (this.secondOfDouble) {
        this.secondOfDouble = false;
        this.nextBlinkAtMs = startAt + this.sampleInterval();
      } else if (this.random01() < this.doubleProbability) {
        this.secondOfDouble = true;
        this.nextBlinkAtMs = startAt + this.sampleDoubleGap();
      } else {
        this.nextBlinkAtMs = startAt + this.sampleInterval();
      }
    }
    return { weight: this.weightAt(this.nowMs), trigger, triggerAt };
  }
  /** Turn the scheduler on or off. Disabling stops it at once (no blink). */
  setEnabled(enabled, options = {}) {
    const next = enabled === true;
    if (next === this.enabled) return;
    this.enabled = next;
    this.activeStartMs = null;
    this.secondOfDouble = false;
    if (next) {
      this.nextBlinkAtMs = this.nowMs + (options.freshFirstDelay === true ? this.sampleFirstDelay() : this.sampleInterval());
    } else {
      this.nextBlinkAtMs = null;
    }
  }
  /**
   * Change the regular interval bounds and double-blink probability (0.15.0).
   * A state change reschedules the next regular blink from now; a pending
   * second blink of a double blink keeps its short gap. Returns whether the
   * schedule changed.
   */
  setSchedule(minMs, maxMs, doubleProbability) {
    const valid = typeof minMs === "number" && typeof maxMs === "number" && Number.isFinite(minMs) && Number.isFinite(maxMs) && minMs >= 0 && maxMs >= minMs;
    if (!valid) return false;
    const probability = typeof doubleProbability === "number" && Number.isFinite(doubleProbability) ? Math.min(1, Math.max(0, doubleProbability)) : this.doubleProbability;
    if (this.intervalMinMs === minMs && this.intervalMaxMs === maxMs && this.doubleProbability === probability) {
      return false;
    }
    this.intervalMinMs = minMs;
    this.intervalMaxMs = maxMs;
    this.doubleProbability = probability;
    if (this.enabled && !this.secondOfDouble) {
      this.nextBlinkAtMs = this.nowMs + this.sampleInterval();
    }
    return true;
  }
  /** Current regular interval bounds in ms (for diagnostics/tests). */
  getIntervalMs() {
    return [this.intervalMinMs, this.intervalMaxMs];
  }
  /** Is the scheduler enabled? */
  isEnabled() {
    return this.enabled;
  }
  /** Scheduler time in ms (for diagnostics/tests). */
  getTimeMs() {
    return this.nowMs;
  }
  /** Weight at the current scheduler time (0 when no blink is running). */
  getWeight() {
    return this.weightAt(this.nowMs);
  }
  weightAt(timeMs) {
    if (this.activeStartMs === null) return 0;
    const elapsed = timeMs - this.activeStartMs;
    if (elapsed >= this.durationMs) {
      this.activeStartMs = null;
      return 0;
    }
    if (elapsed < 0) return 0;
    if (this.closeMs > 0 && elapsed < this.closeMs) return elapsed / this.closeMs;
    if (elapsed < this.closeMs + this.holdMs) return 1;
    const open = elapsed - (this.closeMs + this.holdMs);
    return Math.max(0, 1 - open / this.openMs);
  }
  random01() {
    let sample = 0;
    try {
      sample = this.random();
    } catch {
      sample = 0;
    }
    if (typeof sample !== "number" || !Number.isFinite(sample)) sample = 0;
    if (sample < 0) return 0;
    if (sample > 1) return 1;
    return sample;
  }
  sampleFirstDelay() {
    return this.firstMinMs + this.random01() * (this.firstMaxMs - this.firstMinMs);
  }
  sampleInterval() {
    return this.intervalMinMs + this.random01() * (this.intervalMaxMs - this.intervalMinMs);
  }
  sampleDoubleGap() {
    return BLINK_DOUBLE_GAP_MIN_MS + this.random01() * (BLINK_DOUBLE_GAP_MAX_MS - BLINK_DOUBLE_GAP_MIN_MS);
  }
};
function parseSetBlinkPayload(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value;
  if (typeof record.enabled !== "boolean") return null;
  return { enabled: record.enabled };
}

// src/keys.ts
var PLUGIN_KEY_PREFIX = "plugin:";
function parsePluginKey(key) {
  if (typeof key !== "string") return null;
  const trimmed = key.trim();
  if (!trimmed.startsWith(PLUGIN_KEY_PREFIX)) return null;
  const rest = trimmed.slice(PLUGIN_KEY_PREFIX.length);
  const separator = rest.indexOf(":");
  if (separator <= 0) return null;
  const pluginId = rest.slice(0, separator).trim();
  const bare = rest.slice(separator + 1).trim();
  if (pluginId === "" || bare === "") return null;
  return { pluginId, key: bare };
}
function matchAvailableKey(requested, available) {
  const wanted = typeof requested === "string" ? requested.trim() : "";
  if (wanted === "") return null;
  const keys = Array.from(available, (key) => key);
  const set = new Set(keys);
  if (set.has(wanted)) return { key: wanted, reason: "exact" };
  const namespaced = parsePluginKey(wanted);
  if (namespaced && set.has(namespaced.key)) {
    return { key: namespaced.key, reason: "namespace" };
  }
  for (const candidate of keys) {
    const parts = parsePluginKey(candidate);
    if (parts && parts.key === wanted) return { key: candidate, reason: "namespace" };
  }
  return null;
}
var COMPOUND_KEY_SPLIT = /[\s+&,|/]+/;
function splitCompoundKey(key) {
  if (typeof key !== "string") return [];
  return key.split(COMPOUND_KEY_SPLIT).filter((part) => part !== "");
}

// src/viseme.ts
var CANONICAL_VISEMES = [
  "sil",
  "aa",
  "E",
  "I",
  "O",
  "U",
  "MB",
  "FV",
  "TH",
  "DD",
  "kk",
  "CH",
  "SS",
  "nn",
  "RR"
];
var VISEME_ALIASES = {
  sil: "sil",
  silence: "sil",
  rest: "sil",
  neutral: "sil",
  aa: "aa",
  a: "aa",
  ah: "aa",
  e: "E",
  ee: "E",
  eh: "E",
  i: "I",
  ih: "I",
  y: "I",
  o: "O",
  oh: "O",
  ou: "U",
  u: "U",
  w: "U",
  q: "U",
  mb: "MB",
  m: "MB",
  b: "MB",
  p: "MB",
  pp: "MB",
  fv: "FV",
  f: "FV",
  v: "FV",
  ff: "FV",
  th: "TH",
  dd: "DD",
  d: "DD",
  t: "DD",
  kk: "kk",
  k: "kk",
  g: "kk",
  ch: "CH",
  ss: "SS",
  s: "SS",
  z: "SS",
  nn: "nn",
  n: "nn",
  rr: "RR",
  r: "RR",
  l: "RR"
};
function isViseme(value) {
  return typeof value === "string" && CANONICAL_VISEMES.includes(value);
}
function normalizeViseme(value) {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (key === "") return null;
  if (key === "sil") return "sil";
  if (isViseme(value)) return value;
  return VISEME_ALIASES[key] ?? null;
}

// src/view.ts
var VIEW_DEFAULTS = {
  body: { center: [0.5, 0.5], scale: 1 },
  face: { center: [0.5, 0.22], scale: 2 }
};
var VIEW_SCALE_LIMITS = { min: 1, max: 4 };
var VIEW_BODY_NAME = "body";
var VIEW_FACE_NAME = "face";
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}
function cloneViewPreset(view) {
  return { center: [view.center[0], view.center[1]], scale: view.scale };
}
function clampViewPreset(view, options = {}) {
  const maxScale = typeof options.maxScale === "number" && Number.isFinite(options.maxScale) && options.maxScale >= 1 ? options.maxScale : VIEW_SCALE_LIMITS.max;
  return {
    center: [clamp(view.center[0], 0, 1), clamp(view.center[1], 0, 1)],
    scale: clamp(view.scale, VIEW_SCALE_LIMITS.min, maxScale)
  };
}
function parseViewPreset(raw) {
  if (!isRecord(raw)) return null;
  const center = raw.center;
  if (!Array.isArray(center) || center.length < 2) return null;
  const x = center[0];
  const y = center[1];
  const scale = raw.scale;
  if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y) || typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) {
    return null;
  }
  return {
    center: [clamp(x, 0, 1), clamp(y, 0, 1)],
    scale: Math.max(VIEW_SCALE_LIMITS.min, scale)
  };
}
function parseViewPresets(raw) {
  const declared = {};
  const issues = [];
  if (raw === void 0 || raw === null) return { declared, issues };
  if (!isRecord(raw)) {
    issues.push({ name: "", message: "views is not an object; ignored" });
    return { declared, issues };
  }
  for (const [key, value] of Object.entries(raw)) {
    const name = key.trim();
    if (name === "") continue;
    const preset = parseViewPreset(value);
    if (!preset) {
      issues.push({
        name,
        message: `views.${name} needs center:[x,y] and scale > 0; ignored`
      });
      continue;
    }
    declared[name] = preset;
  }
  return { declared, issues };
}
function facePresetFromAnchors(anchors) {
  if (!isRecord(anchors)) return null;
  for (const key of [VIEW_FACE_NAME, "head"]) {
    const raw = anchors[key];
    if (raw === void 0 || raw === null) continue;
    let preset = null;
    if (Array.isArray(raw) && raw.length >= 2) {
      preset = parseViewPreset({
        center: raw,
        scale: VIEW_DEFAULTS.face.scale
      });
    } else if (isRecord(raw)) {
      const center = Array.isArray(raw.center) ? raw.center : [raw.x, raw.y];
      preset = parseViewPreset({
        center,
        scale: raw.scale ?? VIEW_DEFAULTS.face.scale
      });
    }
    if (preset) return preset;
  }
  return null;
}
function resolveViewPresets(rawViews, anchors) {
  const { declared } = parseViewPresets(rawViews);
  const presets = {
    [VIEW_BODY_NAME]: cloneViewPreset(VIEW_DEFAULTS.body),
    [VIEW_FACE_NAME]: facePresetFromAnchors(anchors) ?? cloneViewPreset(VIEW_DEFAULTS.face)
  };
  for (const [name, preset] of Object.entries(declared)) {
    presets[name] = cloneViewPreset(preset);
  }
  return presets;
}
function resolveViewTarget(presets, target) {
  if (typeof target === "string") {
    const named = presets[target];
    return named ? cloneViewPreset(named) : null;
  }
  const parsed = parseViewPreset(target);
  return parsed ? clampViewPreset(parsed) : null;
}
function viewsEqual(a, b, epsilon = 1e-6) {
  return Math.abs(a.center[0] - b.center[0]) <= epsilon && Math.abs(a.center[1] - b.center[1]) <= epsilon && Math.abs(a.scale - b.scale) <= epsilon;
}
function easeInOutCubic(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}
function lerpViewPreset(from, to, t) {
  const k = clamp(t, 0, 1);
  return {
    center: [
      from.center[0] + (to.center[0] - from.center[0]) * k,
      from.center[1] + (to.center[1] - from.center[1]) * k
    ],
    scale: from.scale + (to.scale - from.scale) * k
  };
}
function startViewTransition(from, to, durationMs) {
  return {
    from: cloneViewPreset(from),
    to: cloneViewPreset(to),
    durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0,
    elapsedMs: 0
  };
}
function viewTransitionProgress(transition) {
  if (transition.durationMs <= 0) return 1;
  return clamp(transition.elapsedMs / transition.durationMs, 0, 1);
}
function sampleViewTransition(transition) {
  const progress = viewTransitionProgress(transition);
  if (progress >= 1) return cloneViewPreset(transition.to);
  return lerpViewPreset(transition.from, transition.to, easeInOutCubic(progress));
}
function stepViewTransition(transition, dtMs) {
  if (!transition) return { transition: null, view: null, done: true };
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  const elapsedMs = Math.min(transition.durationMs, transition.elapsedMs + dt);
  const next = { ...transition, elapsedMs };
  const done = transition.durationMs <= 0 || elapsedMs >= transition.durationMs;
  return {
    transition: done ? null : next,
    view: done ? cloneViewPreset(next.to) : sampleViewTransition(next),
    done
  };
}
function viewFitKind(fitName) {
  const name = (fitName ?? "").trim().toLowerCase();
  if (name === "cover") return "cover";
  if (name === "fill" || name === "layout") return "fill";
  return "contain";
}
function fitScales(frameWidth, frameHeight, contentWidth, contentHeight, fit) {
  const cw = Math.max(contentWidth, 1e-9);
  const ch = Math.max(contentHeight, 1e-9);
  const fw = Math.max(frameWidth, 1e-9);
  const fh = Math.max(frameHeight, 1e-9);
  if (fit === "fill") return { sx: fw / cw, sy: fh / ch };
  const s = fit === "cover" ? Math.max(fw / cw, fh / ch) : Math.min(fw / cw, fh / ch);
  return { sx: s, sy: s };
}
function viewFrameForAlign(frame, content, view, fit = "contain") {
  const frameWidth = frame.maxX - frame.minX;
  const frameHeight = frame.maxY - frame.minY;
  const contentWidth = content.maxX - content.minX;
  const contentHeight = content.maxY - content.minY;
  if (!(frameWidth > 0) || !(frameHeight > 0) || !(contentWidth > 0) || !(contentHeight > 0)) {
    return { minX: frame.minX, minY: frame.minY, maxX: frame.maxX, maxY: frame.maxY };
  }
  const scale = Number.isFinite(view.scale) && view.scale > 0 ? view.scale : 1;
  const cx = Number.isFinite(view.center[0]) ? clamp(view.center[0], 0, 1) : 0.5;
  const cy = Number.isFinite(view.center[1]) ? clamp(view.center[1], 0, 1) : 0.5;
  const { sx, sy } = fitScales(
    frameWidth,
    frameHeight,
    contentWidth,
    contentHeight,
    fit
  );
  const fittedWidth = sx * contentWidth;
  const fittedHeight = sy * contentHeight;
  const focusOffsetX = fittedWidth * (cx - 0.5);
  const focusOffsetY = fittedHeight * (cy - 0.5);
  const centerX = frame.minX + frameWidth / 2;
  const centerY = frame.minY + frameHeight / 2;
  const width = scale * frameWidth;
  const height = scale * frameHeight;
  const minX = centerX - width / 2 - scale * focusOffsetX;
  const minY = centerY - height / 2 - scale * focusOffsetY;
  return { minX, minY, maxX: minX + width, maxY: minY + height };
}
function fitContentSize(viewport, artboard, fit = "contain") {
  const { sx, sy } = fitScales(
    viewport.width,
    viewport.height,
    artboard.width,
    artboard.height,
    fit
  );
  return {
    width: sx * Math.max(artboard.width, 0),
    height: sy * Math.max(artboard.height, 0)
  };
}

// src/adapters/rive/manifest.ts
var RIVE_VARIANT = "rive";
var RIVE_DEFAULT_STATE = "neutral";
function isRecord2(value) {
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
  if (!isRecord2(raw)) return null;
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
  if (!isRecord2(raw)) {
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
  if (!isRecord2(raw)) {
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
  if (!isRecord2(raw)) {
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
  if (!isRecord2(raw)) return null;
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
  const record = isRecord2(source) ? source : null;
  const look = record ? maybeJson(record.look) : null;
  const list = record ? Array.isArray(record.assets) ? record.assets : isRecord2(look) && Array.isArray(look.assets) ? look.assets : [] : [];
  for (const item of list) {
    if (!isRecord2(item)) continue;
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
  const reference = (typeof authored === "string" ? asString(authored) : null) ?? (isRecord2(authored) ? asString(authored.asset_id) ?? asString(authored.asset) ?? asString(authored.url) : null) ?? asString(doc.file) ?? asString(doc.url) ?? asString(doc.src) ?? asString(doc.asset) ?? asString(doc.asset_id) ?? null;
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
  if (!isRecord2(source)) return { doc: {}, found: false };
  const looksAuthored = (value) => value.mappings !== void 0 || value.artboard !== void 0 || value.artboard_name !== void 0 || value.stateMachine !== void 0 || value.state_machine !== void 0 || value.visemes !== void 0 || value.stances !== void 0;
  if (looksAuthored(source)) return { doc: source, found: true };
  const nested = maybeJson(source.manifest);
  if (isRecord2(nested) && looksAuthored(nested)) return { doc: nested, found: true };
  const rive = maybeJson(source.rive);
  if (isRecord2(rive) && looksAuthored(rive)) return { doc: rive, found: true };
  const look = maybeJson(source.look);
  if (isRecord2(look)) {
    if (looksAuthored(look)) return { doc: look, found: true };
    const lookManifest = maybeJson(look.manifest);
    if (isRecord2(lookManifest) && looksAuthored(lookManifest)) {
      return { doc: lookManifest, found: true };
    }
    if (isRecord2(lookManifest)) return { doc: lookManifest, found: true };
  }
  if (isRecord2(nested)) return { doc: nested, found: true };
  if (isRecord2(rive)) return { doc: rive, found: true };
  return { doc: {}, found: false };
}
function parseRiveManifest(source) {
  const issues = [];
  const decoded = maybeJson(source);
  const raw = isRecord2(decoded) ? decoded : {};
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
  const defaultState = (typeof defaultStateRaw === "string" ? asString(defaultStateRaw) : null) ?? (isRecord2(defaultStateRaw) ? asString(defaultStateRaw.expression) : null) ?? RIVE_DEFAULT_STATE;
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
    libraryItemId: asString(raw.library_item_id) ?? (isRecord2(look) ? asString(look.library_item_id) : null) ?? null,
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

exports.DuplicateAdapterError = DuplicateAdapterError;
exports.RIVE_DEFAULT_STATE = RIVE_DEFAULT_STATE;
exports.RIVE_TRANSITION_BUDGET = RIVE_TRANSITION_BUDGET;
exports.RIVE_VARIANT = RIVE_VARIANT;
exports.RiveAdapter = RiveAdapter;
exports.RiveAdapterError = RiveAdapterError;
exports.RiveRuntimeLoadError = RiveRuntimeLoadError;
exports.createRiveAdapter = createRiveAdapter;
exports.loadRiveRuntime = loadRiveRuntime;
exports.parseRiveAppearance = parseRiveAppearance;
exports.parseRiveManifest = parseRiveManifest;
exports.registerRiveAdapter = registerRiveAdapter;
exports.resolveExpressionMapping = resolveExpressionMapping;
exports.resolveStanceMapping = resolveStanceMapping;
exports.riveExpressionKeys = riveExpressionKeys;
exports.validateRiveManifest = validateRiveManifest;
//# sourceMappingURL=index.cjs.map
//# sourceMappingURL=index.cjs.map