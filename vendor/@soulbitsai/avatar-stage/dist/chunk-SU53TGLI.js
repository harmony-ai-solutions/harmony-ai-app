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

export { DuplicateAdapterError, STAGE_VARIANTS, TRANSITION_BUDGETS, TRANSITION_BUDGET_RANGE, getAdapterFactory, hasAdapter, listAdapterVariants, registerAdapter, resetAdapterRegistry, resolveTransitionMs, unregisterAdapter };
//# sourceMappingURL=chunk-SU53TGLI.js.map
//# sourceMappingURL=chunk-SU53TGLI.js.map