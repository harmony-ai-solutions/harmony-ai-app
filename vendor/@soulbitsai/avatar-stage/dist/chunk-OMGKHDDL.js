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
function pluginNamespacedKey(pluginId, key) {
  return `${PLUGIN_KEY_PREFIX}${pluginId.trim()}:${key.trim()}`;
}
function bareKeyOf(key) {
  if (typeof key !== "string") return null;
  const parts = parsePluginKey(key);
  if (parts) return parts.key;
  const trimmed = key.trim();
  return trimmed === "" ? null : trimmed;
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

export { COMPOUND_KEY_SPLIT, DuplicateAdapterError, PLUGIN_KEY_PREFIX, STAGE_VARIANTS, TRANSITION_BUDGETS, TRANSITION_BUDGET_RANGE, bareKeyOf, getAdapterFactory, hasAdapter, listAdapterVariants, matchAvailableKey, parsePluginKey, pluginNamespacedKey, registerAdapter, resetAdapterRegistry, resolveTransitionMs, splitCompoundKey, unregisterAdapter };
//# sourceMappingURL=chunk-OMGKHDDL.js.map
//# sourceMappingURL=chunk-OMGKHDDL.js.map