// src/view.ts
var VIEW_DEFAULTS = {
  body: { center: [0.5, 0.5], scale: 1 },
  face: { center: [0.5, 0.22], scale: 2 }
};
var VIEW_SCALE_LIMITS = { min: 1, max: 4 };
var VIEW_TRANSITION_MS = 500;
var VIEW_HOLD_MS = 1200;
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
function viewPresetsEqual(a, b, epsilon = 1e-6) {
  return viewsEqual(a, b, epsilon);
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
function selectAutoView(input, options = {}) {
  const holdMs = options.holdMs ?? VIEW_HOLD_MS;
  const faceView = options.faceView ?? VIEW_FACE_NAME;
  const bodyView = options.bodyView ?? VIEW_BODY_NAME;
  const neutralKey = options.neutralKey ?? "neutral";
  if (input.override) {
    return { view: null, reason: "override", active: false, remainingHoldMs: 0 };
  }
  if (input.speaking) {
    return { view: faceView, reason: "speaking", active: true, remainingHoldMs: holdMs };
  }
  const key = input.expressionKey.trim();
  const strong = input.expressionChanged && key !== "" && key !== neutralKey;
  if (strong) {
    return { view: faceView, reason: "reaction", active: true, remainingHoldMs: holdMs };
  }
  if (input.lastActivityAt !== null && Number.isFinite(input.lastActivityAt)) {
    const elapsed = input.now - input.lastActivityAt;
    if (elapsed >= 0 && elapsed < holdMs) {
      return {
        view: faceView,
        reason: "hold",
        active: true,
        remainingHoldMs: holdMs - elapsed
      };
    }
  }
  return { view: bodyView, reason: "idle", active: false, remainingHoldMs: 0 };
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
function viewPointToScreen(point, view, fitted, viewport) {
  const scale = Math.max(view.scale, 1e-9);
  return [
    viewport.width / 2 + scale * fitted.width * (point[0] - view.center[0]),
    viewport.height / 2 + scale * fitted.height * (point[1] - view.center[1])
  ];
}
function screenToViewPoint(point, view, fitted, viewport) {
  const scale = Math.max(view.scale, 1e-9);
  const fw = Math.max(fitted.width, 1e-9);
  const fh = Math.max(fitted.height, 1e-9);
  return [
    view.center[0] + (point[0] - viewport.width / 2) / (scale * fw),
    view.center[1] + (point[1] - viewport.height / 2) / (scale * fh)
  ];
}
function panViewBy(view, dxPx, dyPx, fitted, options = {}) {
  const scale = Math.max(view.scale, 1e-9);
  const fw = Math.max(fitted.width, 1e-9);
  const fh = Math.max(fitted.height, 1e-9);
  return clampViewPreset(
    {
      center: [
        view.center[0] - (Number.isFinite(dxPx) ? dxPx : 0) / (scale * fw),
        view.center[1] - (Number.isFinite(dyPx) ? dyPx : 0) / (scale * fh)
      ],
      scale: view.scale
    },
    options
  );
}
function pinchView(start, startCentroid, startDistance, currentCentroid, currentDistance, fitted, viewport, options = {}) {
  const maxScale = typeof options.maxScale === "number" && Number.isFinite(options.maxScale) && options.maxScale >= 1 ? options.maxScale : VIEW_SCALE_LIMITS.max;
  const ratio = startDistance > 1e-6 && currentDistance > 1e-6 ? currentDistance / startDistance : 1;
  const scale = clamp(start.scale * ratio, VIEW_SCALE_LIMITS.min, maxScale);
  const anchor = screenToViewPoint(startCentroid, start, fitted, viewport);
  const fw = Math.max(fitted.width, 1e-9);
  const fh = Math.max(fitted.height, 1e-9);
  const cx = anchor[0] - (currentCentroid[0] - viewport.width / 2) / (scale * fw);
  const cy = anchor[1] - (currentCentroid[1] - viewport.height / 2) / (scale * fh);
  return clampViewPreset({ center: [cx, cy], scale }, { maxScale });
}

// src/adapter.ts
var STAGE_VARIANTS = ["sheet", "rive", "vrm", "stream"];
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
function unregisterAdapter(variant) {
  return registry.delete(normalizeVariant(variant));
}
function getAdapterFactory(variant) {
  return registry.get(normalizeVariant(variant));
}
function hasAdapter(variant) {
  return registry.has(normalizeVariant(variant));
}
function listAdapterVariants() {
  return [...registry.keys()];
}
function resetAdapterRegistry() {
  registry.clear();
}
function normalizeVariant(variant) {
  return variant.trim().toLowerCase();
}
var TRANSITION_BUDGETS = {
  /** Desktop (Wails webview). */
  desktop: 300,
  /** Phone (RN WebView). R4 allows 180-220 ms; 200 is the midpoint. */
  phone: 200,
  /** `prefers-reduced-motion` — snap. */
  reducedMotion: 0
};
var TRANSITION_BUDGET_RANGE = {
  desktop: { min: 300, max: 300 },
  phone: { min: 180, max: 220 },
  reducedMotion: { min: 0, max: 0 }
};
function resolveTransitionMs(budget, options = {}) {
  if (options.reducedMotion) return TRANSITION_BUDGETS.reducedMotion;
  if (typeof budget === "number") {
    if (!Number.isFinite(budget) || budget <= 0) return 0;
    return Math.round(budget);
  }
  return TRANSITION_BUDGETS[budget];
}

export { DuplicateAdapterError, STAGE_VARIANTS, TRANSITION_BUDGETS, TRANSITION_BUDGET_RANGE, VIEW_BODY_NAME, VIEW_DEFAULTS, VIEW_FACE_NAME, VIEW_HOLD_MS, VIEW_SCALE_LIMITS, VIEW_TRANSITION_MS, clampViewPreset, cloneViewPreset, easeInOutCubic, fitContentSize, getAdapterFactory, hasAdapter, lerpViewPreset, listAdapterVariants, panViewBy, parseViewPreset, parseViewPresets, pinchView, registerAdapter, resetAdapterRegistry, resolveTransitionMs, resolveViewPresets, resolveViewTarget, sampleViewTransition, screenToViewPoint, selectAutoView, startViewTransition, stepViewTransition, unregisterAdapter, viewFitKind, viewFrameForAlign, viewPointToScreen, viewPresetsEqual, viewTransitionProgress, viewsEqual };
//# sourceMappingURL=chunk-YQPIJCGB.js.map
//# sourceMappingURL=chunk-YQPIJCGB.js.map