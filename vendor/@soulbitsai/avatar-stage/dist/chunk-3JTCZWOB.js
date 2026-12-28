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

export { COMPOUND_KEY_SPLIT, PLUGIN_KEY_PREFIX, bareKeyOf, matchAvailableKey, parsePluginKey, pluginNamespacedKey, splitCompoundKey };
//# sourceMappingURL=chunk-3JTCZWOB.js.map
//# sourceMappingURL=chunk-3JTCZWOB.js.map