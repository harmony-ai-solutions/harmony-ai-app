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
var TRANSITION_BUDGET_RANGE = {
  phone: { max: 220 }};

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

// src/view.ts
var VIEW_DEFAULTS = {
  body: { center: [0.5, 0.5], scale: 1 },
  face: { center: [0.5, 0.22], scale: 2 }
};
var VIEW_SCALE_LIMITS = { min: 1};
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

// src/adapters/sheet/manifest.ts
var SHEET_VARIANT = "sheet";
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
function collectAssets(source) {
  const index = /* @__PURE__ */ new Map();
  const decoded = maybeJson(source);
  const record = isRecord2(decoded) ? decoded : null;
  const look = record ? maybeJson(record.look) : null;
  const list = record ? Array.isArray(record.assets) ? record.assets : isRecord2(look) && Array.isArray(look.assets) ? look.assets : [] : [];
  for (const item of list) {
    if (!isRecord2(item)) continue;
    const url = asString(item.url);
    if (!url) continue;
    const flags = isRecord2(item.flags) ? item.flags : {};
    const record2 = {
      url,
      poster: asString(item.poster_url),
      mime: asString(item.mime),
      kind: asString(item.kind),
      stacked: flags.stacked === true ? true : flags.stacked === false ? false : null
    };
    for (const key of [asString(item.id), asString(item.content_sha256)]) {
      if (key) index.set(key, record2);
    }
  }
  return index;
}
function normalizeKind(kind, mime, url) {
  const label = asString(kind)?.toLowerCase();
  if (label === "still" || label === "image" || label === "photo") return "still";
  if (label === "clip" || label === "video" || label === "animation") return "clip";
  if (mime) {
    const lower = mime.toLowerCase();
    if (lower.startsWith("image/")) return "still";
    if (lower.startsWith("video/")) return "clip";
  }
  const path = (url ?? "").toLowerCase().split(/[?#]/)[0] ?? "";
  if (/\.(png|webp|jpe?g|avif|gif)$/.test(path)) return "still";
  if (/\.(mp4|m4v|webm|mov)$/.test(path)) return "clip";
  return "still";
}
function normalizeSource(raw, assets) {
  if (typeof raw === "string") return normalizeSource({ url: raw }, assets);
  if (!isRecord2(raw)) return null;
  const reference = asString(raw.asset_id) ?? asString(raw.asset) ?? asString(raw.url) ?? asString(raw.src) ?? null;
  if (!reference) return null;
  const asset = assets.get(reference);
  const url = asset?.url ?? asString(raw.url) ?? asString(raw.src) ?? reference;
  const mime = asString(raw.mime) ?? asString(raw.content_type) ?? asString(raw.type) ?? asset?.mime ?? null;
  const nestedFlags = isRecord2(raw.flags) ? raw.flags : {};
  const stacked = raw.stacked === true || nestedFlags.stacked === true || asset?.stacked === true;
  const kind = normalizeKind(raw.kind ?? asset?.kind, mime, url);
  return { url, mime: mime ?? "", kind, stacked };
}
function sourceReference(raw) {
  if (typeof raw === "string") return asString(raw);
  if (!isRecord2(raw)) return null;
  return asString(raw.asset_id) ?? asString(raw.asset) ?? asString(raw.url) ?? asString(raw.src) ?? null;
}
function resolvePoster(doc, sources, rawSources, assets) {
  const reference = asString(doc.poster) ?? asString(doc.poster_url) ?? asString(doc.preview) ?? null;
  if (reference) {
    const asset = assets.get(reference);
    return asset?.poster ?? asset?.url ?? reference;
  }
  for (const raw of rawSources) {
    const asset = assets.get(sourceReference(raw) ?? "");
    if (asset?.poster) return asset.poster;
  }
  for (const source of sources) {
    const asset = assets.get(source.url);
    if (asset?.poster) return asset.poster;
  }
  const still = sources.find((source) => source.kind === "still");
  if (still) return still.url;
  return null;
}
function normalizeEntry(key, raw, assets, warnings) {
  const doc = typeof raw === "string" ? maybeJson(raw) ?? { url: raw } : raw;
  if (!isRecord2(doc)) {
    warnings.push(`entry "${key}" is not an object; skipped`);
    return null;
  }
  const rawSources = Array.isArray(doc.sources) ? doc.sources : Array.isArray(doc.media) ? doc.media : doc.url !== void 0 || doc.src !== void 0 || doc.asset !== void 0 ? [doc] : [];
  const sources = [];
  for (const rawSource of rawSources) {
    const source = normalizeSource(rawSource, assets);
    if (source) sources.push(source);
    else warnings.push(`entry "${key}" has a malformed source; skipped`);
  }
  const ordered = orderSheetSources(sources);
  const poster = resolvePoster(doc, ordered, rawSources, assets);
  if (ordered.length === 0 && !poster) {
    warnings.push(`entry "${key}" has neither sources nor a poster; skipped`);
    return null;
  }
  return {
    key,
    poster,
    sources: ordered,
    kind: ordered.some((source) => source.kind === "clip") ? "clip" : "still"
  };
}
function collectEntries(entriesDoc, assets, warnings) {
  const entries = [];
  if (Array.isArray(entriesDoc)) {
    for (const raw of entriesDoc) {
      if (!isRecord2(raw)) {
        warnings.push("array entry is not an object; skipped");
        continue;
      }
      const key = asString(raw.key) ?? asString(raw.name);
      if (!key) {
        warnings.push("array entry has no key; skipped");
        continue;
      }
      const entry = normalizeEntry(key, raw, assets, warnings);
      if (entry) entries.push(entry);
    }
    return entries;
  }
  if (!isRecord2(entriesDoc)) return entries;
  for (const [key, raw] of Object.entries(entriesDoc)) {
    if (key.trim() === "") continue;
    const entry = normalizeEntry(key.trim(), raw, assets, warnings);
    if (entry) entries.push(entry);
  }
  return entries;
}
function findEntriesDocument(source) {
  if (!isRecord2(source)) return null;
  const backgroundToken = asString(source.background_token) ?? asString(source.backgroundToken) ?? null;
  if (source.entries !== void 0) return { doc: source.entries, backgroundToken };
  const nested = maybeJson(source.manifest);
  if (isRecord2(nested)) {
    const nestedToken = asString(nested.background_token) ?? backgroundToken;
    if (nested.entries !== void 0) return { doc: nested.entries, backgroundToken: nestedToken };
  }
  const sheet = maybeJson(source.sheet);
  if (isRecord2(sheet)) {
    const sheetToken = asString(sheet.background_token) ?? backgroundToken;
    if (sheet.entries !== void 0) return { doc: sheet.entries, backgroundToken: sheetToken };
  }
  const look = maybeJson(source.look);
  if (isRecord2(look)) {
    if (look.entries !== void 0) return { doc: look.entries, backgroundToken };
    const lookManifest = maybeJson(look.manifest);
    if (isRecord2(lookManifest)) {
      const lookToken = asString(lookManifest.background_token) ?? backgroundToken;
      if (lookManifest.entries !== void 0) {
        return { doc: lookManifest.entries, backgroundToken: lookToken };
      }
    }
  }
  return null;
}
function findViewsDocument(source) {
  const doc = maybeJson(source);
  if (!isRecord2(doc)) return {};
  if (doc.views !== void 0 || doc.anchors !== void 0) return doc;
  const nested = maybeJson(doc.manifest);
  if (isRecord2(nested) && (nested.views !== void 0 || nested.anchors !== void 0)) {
    return nested;
  }
  const sheet = maybeJson(doc.sheet);
  if (isRecord2(sheet) && (sheet.views !== void 0 || sheet.anchors !== void 0)) {
    return sheet;
  }
  const look = maybeJson(doc.look);
  if (isRecord2(look)) {
    if (look.views !== void 0 || look.anchors !== void 0) return look;
    const lookManifest = maybeJson(look.manifest);
    if (isRecord2(lookManifest) && (lookManifest.views !== void 0 || lookManifest.anchors !== void 0)) {
      return lookManifest;
    }
  }
  return doc;
}
function parseSheetManifest(source) {
  const warnings = [];
  const assets = collectAssets(source);
  const doc = maybeJson(source);
  const found = findEntriesDocument(doc);
  const entries = found ? collectEntries(found.doc, assets, warnings) : [];
  if (!found) warnings.push("manifest has no `entries`; the stage will render nothing");
  const seen = /* @__PURE__ */ new Set();
  const map = /* @__PURE__ */ new Map();
  for (const entry of entries) {
    if (seen.has(entry.key)) {
      warnings.push(`duplicate entry "${entry.key}"; the last one wins`);
    }
    seen.add(entry.key);
    map.set(entry.key, entry);
  }
  const object = isRecord2(doc) ? doc : {};
  const look = maybeJson(object.look);
  const viewsDoc = findViewsDocument(doc);
  return {
    id: asString(object.id) ?? asString(object.appearance_id) ?? null,
    libraryItemId: asString(object.library_item_id) ?? (isRecord2(look) ? asString(look.library_item_id) : null) ?? null,
    backgroundToken: found?.backgroundToken ?? null,
    entries: map,
    views: resolveViewPresets(viewsDoc.views, viewsDoc.anchors),
    warnings,
    raw: source
  };
}
function parseSheetAppearance(manifest) {
  return parseSheetManifest(manifest);
}
function sourceRank(source) {
  const mime = source.mime.toLowerCase();
  if (mime.includes("mp4") || mime.includes("avc1")) return 0;
  if (mime.includes("webm") || mime.includes("vp9")) return 2;
  return 1;
}
function orderSheetSources(sources) {
  const stills = sources.filter((source) => source.kind === "still");
  const clips = sources.filter((source) => source.kind === "clip").map((source, index) => ({ source, index, rank: sourceRank(source) })).sort((a, b) => a.rank === b.rank ? a.index - b.index : a.rank - b.rank).map((item) => item.source);
  return [...stills, ...clips];
}
function sourcesOfKind(entry, kind) {
  return entry.sources.filter((source) => source.kind === kind);
}
function preferredSource(entry) {
  return sourcesOfKind(entry, "clip")[0] ?? sourcesOfKind(entry, "still")[0] ?? null;
}
function sheetEntryKind(entry) {
  return sourcesOfKind(entry, "clip").length > 0 ? "clip" : "still";
}
function resolveEntryKey(manifest, requested) {
  if (manifest.entries.size === 0) return null;
  const wanted = requested.trim();
  const match = matchAvailableKey(wanted, manifest.entries.keys());
  if (match) {
    return {
      key: match.key,
      exact: match.reason === "exact",
      fallback: false,
      reason: match.reason
    };
  }
  const components = splitCompoundKey(wanted);
  if (components.length > 1) {
    for (const part of components) {
      const componentMatch = matchAvailableKey(part, manifest.entries.keys());
      if (componentMatch) {
        return {
          key: componentMatch.key,
          exact: false,
          fallback: true,
          reason: componentMatch.reason === "namespace" ? "namespace" : "compound"
        };
      }
    }
  }
  if (manifest.entries.has(NEUTRAL_KEY)) {
    return { key: NEUTRAL_KEY, exact: false, fallback: true, reason: "neutral" };
  }
  const first = manifest.entries.keys().next();
  return {
    key: first.done ? null : first.value,
    exact: false,
    fallback: true,
    reason: "first"
  };
}
var NEUTRAL_KEY = "neutral";
function sheetEntryKeys(manifest) {
  return [...manifest.entries.keys()];
}

// src/adapters/sheet/resident.ts
var SHEET_RESIDENT_LIMITS = {
  /** Live clip decoders. Never more than one. */
  liveDecoders: 1,
  /** Byte-preloaded entries (bytes + decoded poster). */
  preloadedEntries: 1,
  /** Decoded still images: poster cache + live still + preloaded poster. */
  decodedStills: 2
};
var ResidentBudgetError = class extends Error {
  constructor(message, stats, limits) {
    super(message);
    this.stats = stats;
    this.limits = limits;
    this.name = "ResidentBudgetError";
  }
  stats;
  limits;
};
async function defaultFetchBytes(url) {
  const fetchFn = globalThis.fetch;
  if (typeof fetchFn !== "function") return null;
  const response = await fetchFn(url);
  if (!response.ok) throw new Error(`preload ${url} -> HTTP ${response.status}`);
  return await response.arrayBuffer();
}
async function defaultDecodePoster(url, key) {
  const ImageCtor = globalThis.Image;
  if (typeof ImageCtor !== "function") return null;
  const image = new ImageCtor();
  image.src = url;
  if (typeof image.decode === "function") {
    await image.decode();
  } else {
    await new Promise((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(`poster failed to load: ${url}`));
    });
  }
  return {
    key,
    url,
    image,
    width: image.naturalWidth > 0 ? image.naturalWidth : null,
    height: image.naturalHeight > 0 ? image.naturalHeight : null
  };
}
var SheetResidentManager = class {
  createPlayer;
  fetchBytes;
  decodeImage;
  now;
  log;
  limits;
  entries = /* @__PURE__ */ new Map();
  live = null;
  preloadEntry = null;
  preloadToken = 0;
  /** Insertion order is the LRU order (oldest first). */
  posters = /* @__PURE__ */ new Map();
  decoderHighWater = 0;
  constructor(options) {
    this.createPlayer = options.createPlayer;
    this.fetchBytes = options.fetchBytes ?? defaultFetchBytes;
    this.decodeImage = options.decodePoster ?? defaultDecodePoster;
    this.now = options.now ?? (() => Date.now());
    this.log = options.log ?? (() => {
    });
    this.limits = {
      liveDecoders: options.limits?.liveDecoders ?? SHEET_RESIDENT_LIMITS.liveDecoders,
      preloadedEntries: options.limits?.preloadedEntries ?? SHEET_RESIDENT_LIMITS.preloadedEntries,
      decodedStills: options.limits?.decodedStills ?? SHEET_RESIDENT_LIMITS.decodedStills
    };
  }
  /** Point the manager at a parsed manifest's entries. Does not release the live entry. */
  setManifest(entries) {
    this.entries = new Map(entries);
  }
  /** The entry currently known for `key`. */
  entry(key) {
    return this.entries.get(key);
  }
  /**
   * Preload one entry: fetch its preferred source bytes and decode its poster.
   * At most one preload exists; starting another evicts the previous one.
   * Never touches the live entry.
   */
  async preload(key) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.preloadEntry?.key === key && this.preloadEntry.complete) {
      return this.preloadEntry;
    }
    this.dropPreload();
    const token = ++this.preloadToken;
    const target = {
      key,
      entry,
      source: preferredSource(entry),
      bytes: null,
      byteSize: 0,
      poster: null,
      fetchedAt: this.now(),
      complete: false
    };
    this.preloadEntry = target;
    this.enforceBudget();
    if (this.preloadEntry !== target) return null;
    if (target.source) {
      try {
        const bytes = await this.fetchBytes(target.source.url);
        if (token !== this.preloadToken || this.preloadEntry !== target) {
          return this.preloadEntry;
        }
        target.bytes = bytes;
        target.byteSize = bytes?.byteLength ?? 0;
      } catch (cause) {
        if (token !== this.preloadToken || this.preloadEntry !== target) {
          return this.preloadEntry;
        }
        this.log(`sheet: preload fetch failed for "${key}"`, cause);
      }
    }
    if (entry.poster) {
      try {
        const poster = await this.decodeImage(entry.poster, key);
        if (token !== this.preloadToken || this.preloadEntry !== target) {
          return this.preloadEntry;
        }
        target.poster = poster;
        this.enforceBudget();
      } catch (cause) {
        this.log(`sheet: poster decode failed for "${key}"`, cause);
      }
    }
    target.complete = true;
    this.enforceBudget();
    return this.preloadEntry === target ? target : this.preloadEntry;
  }
  /** Consume the preload for `key` (bytes are dropped; the poster may stay cached). */
  takePreload(key) {
    const current = this.preloadEntry;
    if (!current || current.key !== key) return null;
    this.preloadEntry = null;
    this.preloadToken += 1;
    if (current.poster) this.rememberPoster(current.poster);
    this.enforceBudget();
    return current;
  }
  /** The current preload, if any (diagnostics/tests). */
  getPreload() {
    return this.preloadEntry;
  }
  /**
   * Make `key` the one live entry. Releases the previous entry's decoder first
   * (so two decoders never coexist), then creates the new media.
   */
  acquireLive(key, entry) {
    if (this.live?.key === key) {
      this.takePreload(key);
      return this.live;
    }
    this.releaseLive();
    const player = this.createPlayer(entry);
    if (!player) {
      this.enforceBudget();
      return null;
    }
    this.live = player;
    if (player.kind === "clip") {
      this.decoderHighWater = Math.max(this.decoderHighWater, this.liveDecoderCount());
    }
    this.takePreload(key);
    this.enforceBudget();
    return player;
  }
  /** Release the live entry (if any) and its decoder. Idempotent. */
  releaseLive() {
    const current = this.live;
    this.live = null;
    current?.destroy();
  }
  /** Decode/cache a poster. The cache is LRU-ish (oldest insertion evicted first). */
  async poster(key) {
    const cached = this.posters.get(key);
    if (cached) {
      this.posters.delete(key);
      this.posters.set(key, cached);
      return cached;
    }
    const entry = this.entries.get(key);
    if (!entry?.poster) return null;
    try {
      const decoded = await this.decodeImage(entry.poster, key);
      if (!decoded) return null;
      this.rememberPoster(decoded);
      this.enforceBudget();
      return decoded;
    } catch (cause) {
      this.log(`sheet: poster decode failed for "${key}"`, cause);
      return null;
    }
  }
  /** Budget counters; safe to call at any time. */
  stats() {
    return {
      liveKey: this.live?.key ?? null,
      liveKind: this.live?.kind ?? null,
      liveDecoders: this.liveDecoderCount(),
      liveDecoderHighWater: this.decoderHighWater,
      preloadKey: this.preloadEntry?.key ?? null,
      preloadedEntries: this.preloadEntry ? 1 : 0,
      preloadByteSize: this.preloadEntry?.byteSize ?? 0,
      posterKeys: [...this.posters.keys()],
      decodedStills: this.decodedStillCount()
    };
  }
  /** Throw `ResidentBudgetError` if any R4 invariant is broken. */
  assertBudget() {
    const stats = this.stats();
    if (stats.liveDecoderHighWater > this.limits.liveDecoders) {
      throw new ResidentBudgetError(
        `sheet resident budget: decoder high-water mark was ${stats.liveDecoderHighWater} (max ${this.limits.liveDecoders})`,
        stats,
        this.limits
      );
    }
    if (stats.liveDecoders > this.limits.liveDecoders) {
      throw new ResidentBudgetError(
        `sheet resident budget: ${stats.liveDecoders} live decoders (max ${this.limits.liveDecoders})`,
        stats,
        this.limits
      );
    }
    if (stats.preloadedEntries > this.limits.preloadedEntries) {
      throw new ResidentBudgetError(
        `sheet resident budget: ${stats.preloadedEntries} preloaded entries (max ${this.limits.preloadedEntries})`,
        stats,
        this.limits
      );
    }
    if (stats.decodedStills > this.limits.decodedStills) {
      throw new ResidentBudgetError(
        `sheet resident budget: ${stats.decodedStills} decoded stills (max ${this.limits.decodedStills})`,
        stats,
        this.limits
      );
    }
  }
  /** Release everything (appearance swap / adapter destroy). */
  reset() {
    this.releaseLive();
    this.dropPreload();
    this.posters.clear();
    this.decoderHighWater = 0;
    this.entries.clear();
  }
  /** Alias for `reset()`, matching `StageAdapter.destroy` semantics. */
  destroy() {
    this.reset();
  }
  // -------------------------------------------------------------------------
  // internals
  // -------------------------------------------------------------------------
  liveDecoderCount() {
    return this.live?.kind === "clip" ? 1 : 0;
  }
  decodedStillCount() {
    const liveStill = this.live?.kind === "still" ? 1 : 0;
    const preloadPoster = this.preloadEntry?.poster ? 1 : 0;
    return this.posters.size + liveStill + preloadPoster;
  }
  rememberPoster(poster) {
    this.posters.delete(poster.key);
    this.posters.set(poster.key, poster);
    this.enforceBudget();
  }
  dropPreload() {
    this.preloadEntry = null;
    this.preloadToken += 1;
  }
  /**
   * Eviction order (R4): posters first, then the preload, never the live entry.
   * Called after every mutation, so `stats()` is always within budget.
   */
  enforceBudget() {
    while (this.decodedStillCount() > this.limits.decodedStills && this.posters.size > 0) {
      const oldest = this.posters.keys().next();
      if (oldest.done) break;
      this.posters.delete(oldest.value);
    }
    if (this.preloadedEntriesCount() > this.limits.preloadedEntries) {
      const key = this.preloadEntry?.key ?? null;
      this.dropPreload();
      if (key) this.log(`sheet: evicted preload "${key}" to respect the resident budget`);
    }
    if (this.decodedStillCount() > this.limits.decodedStills && this.preloadEntry) {
      const key = this.preloadEntry.key;
      this.dropPreload();
      this.log(`sheet: evicted preload "${key}" (still budget)`);
    }
  }
  preloadedEntriesCount() {
    return this.preloadEntry ? 1 : 0;
  }
};

// src/adapters/sheet/stackedAlpha.ts
var STACKED_ALPHA_VERTEX_SHADER = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = vec2((aPosition.x + 1.0) * 0.5, (1.0 - aPosition.y) * 0.5);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`.trim();
var STACKED_ALPHA_FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D uVideo;
uniform float uContentRatio;
varying vec2 vUv;
void main() {
  vec3 color = texture2D(uVideo, vec2(vUv.x, vUv.y * uContentRatio)).rgb;
  float alpha = texture2D(uVideo, vec2(vUv.x, uContentRatio + vUv.y * uContentRatio)).r;
  gl_FragColor = vec4(color, alpha);
}
`.trim();
function stackedContentHeight(frameHeight) {
  if (!Number.isFinite(frameHeight) || frameHeight < 2) return 0;
  return Math.floor(frameHeight / 2);
}
function obtainContext(canvas) {
  if (typeof canvas.getContext !== "function") return null;
  try {
    const attributes = {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false
    };
    return canvas.getContext("webgl", attributes) ?? canvas.getContext("experimental-webgl", attributes);
  } catch {
    return null;
  }
}
function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}
function linkProgram(gl, vertexSource, fragmentSource) {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  if (!vertex || !fragment) {
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}
function createStackedAlphaRenderer(options) {
  const log = options.log ?? (() => {
  });
  const gl = options.gl === void 0 ? obtainContext(options.canvas) : options.gl;
  if (!gl) {
    log("sheet: no WebGL context for stacked-alpha clip");
    return null;
  }
  let program = null;
  let buffer = null;
  let texture = null;
  let contentHeight = 0;
  let destroyed = false;
  const teardown = () => {
    if (!gl.isContextLost?.()) {
      if (texture) gl.deleteTexture(texture);
      if (buffer) gl.deleteBuffer(buffer);
      if (program) gl.deleteProgram(program);
    }
    texture = null;
    buffer = null;
    program = null;
  };
  try {
    program = linkProgram(gl, STACKED_ALPHA_VERTEX_SHADER, STACKED_ALPHA_FRAGMENT_SHADER);
    if (!program) {
      log("sheet: stacked-alpha shader did not link");
      return null;
    }
    const vertexBuffer = gl.createBuffer();
    if (!vertexBuffer) {
      gl.deleteProgram(program);
      program = null;
      return null;
    }
    buffer = vertexBuffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const position = gl.getAttribLocation(program, "aPosition");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const videoTexture = gl.createTexture();
    if (!videoTexture) {
      teardown();
      return null;
    }
    texture = videoTexture;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const videoUniform = gl.getUniformLocation(program, "uVideo");
    const ratioUniform = gl.getUniformLocation(program, "uContentRatio");
    const contentRatio = 0.5;
    const resize = () => {
      const width = Math.floor(Number(options.video.videoWidth ?? 0));
      const frameHeight = Math.floor(Number(options.video.videoHeight ?? 0));
      if (!(width > 0) || !(frameHeight >= 2)) return false;
      contentHeight = stackedContentHeight(frameHeight);
      if (options.canvas.width !== width) options.canvas.width = width;
      if (options.canvas.height !== contentHeight) options.canvas.height = contentHeight;
      return contentHeight > 0;
    };
    const draw = () => {
      if (destroyed || !program || !texture) return;
      if (!resize()) return;
      const width = options.canvas.width;
      const height = options.canvas.height;
      gl.viewport(0, 0, width, height);
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const position2 = gl.getAttribLocation(program, "aPosition");
      gl.enableVertexAttribArray(position2);
      gl.vertexAttribPointer(position2, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        options.video
      );
      if (videoUniform) gl.uniform1i(videoUniform, 0);
      if (ratioUniform) gl.uniform1f(ratioUniform, contentRatio);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    return {
      get contentHeight() {
        return contentHeight;
      },
      draw,
      resize() {
        resize();
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        teardown();
      }
    };
  } catch (cause) {
    log("sheet: stacked-alpha init failed", cause);
    teardown();
    return null;
  }
}

// src/adapters/sheet/player.ts
function resolveSheetCrossfadeMs(requested, context = {}) {
  if (context.reducedMotion === true) return 0;
  const finite = Number.isFinite(requested) ? Math.round(requested) : 0;
  const ms = finite > 0 ? finite : 0;
  if (context.lowPower === true) {
    return Math.min(ms, TRANSITION_BUDGET_RANGE.phone.max);
  }
  return ms;
}
function detectReducedMotion(scope) {
  const target = scope ?? globalThis;
  if (typeof target.matchMedia !== "function") return false;
  try {
    return target.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
  } catch {
    return false;
  }
}
function detectLowPowerDevice(navigatorLike = typeof navigator === "undefined" ? null : navigator) {
  if (!navigatorLike) return false;
  const memory = navigatorLike.deviceMemory;
  if (typeof memory === "number" && Number.isFinite(memory) && memory > 0 && memory <= 4) {
    return true;
  }
  const userAgent = navigatorLike.userAgent ?? "";
  return /android|iphone|ipad|ipod|mobile/i.test(userAgent);
}
function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
function nullSurface() {
  return { element: null, setOpacity() {
  }, remove() {
  } };
}
var SheetEntryPlayer = class {
  constructor(entry, surfaces, surface, kind) {
    this.entry = entry;
    this.surfaces = surfaces;
    this.key = entry.key;
    this.kind = kind;
    this.surface = surface;
  }
  entry;
  surfaces;
  key;
  kind;
  surface;
  transferred = false;
  play() {
    const surface = this.videoSurface();
    if (!surface) return Promise.resolve();
    return surface.play();
  }
  pause() {
    const surface = this.videoSurface();
    if (surface) surface.pause();
  }
  onFirstFrame(callback) {
    const surface = this.videoSurface();
    if (!surface) {
      callback();
      return () => {
      };
    }
    return surface.onFirstFrame(callback);
  }
  setOpacity(value) {
    this.surface?.setOpacity(clamp01(value));
  }
  /**
   * Freeze the picture before the decoder is released: a still is handed over
   * as-is, a clip is paused and captured to a canvas/still surface.
   */
  freezeSurface() {
    const surface = this.surface;
    if (!surface) return null;
    if (this.kind === "still") {
      this.surface = null;
      this.transferred = true;
      return surface;
    }
    const video = this.videoSurface();
    if (!video) return null;
    video.pause();
    return this.surfaces.captureFrozen(video);
  }
  destroy() {
    if (!this.transferred) this.surface?.remove();
    this.surface = null;
  }
  videoSurface() {
    const surface = this.surface;
    if (!surface) return null;
    if (typeof surface.onFirstFrame === "function") {
      return surface;
    }
    return null;
  }
};
function createSheetEntryPlayer(entry, surfaces) {
  const kind = sheetEntryKind(entry);
  if (kind === "clip") {
    const clips = entry.sources.filter((source) => source.kind === "clip");
    if (clips.length === 0) return null;
    const surface2 = surfaces.createVideo(clips, {
      stacked: clips.some((source) => source.stacked),
      poster: entry.poster
    });
    surface2.setOpacity(1);
    return new SheetEntryPlayer(entry, surfaces, surface2, "clip");
  }
  const still = entry.sources.find((source) => source.kind === "still")?.url ?? entry.poster;
  if (!still) return null;
  const surface = surfaces.createImage(still, "still");
  surface.setOpacity(1);
  return new SheetEntryPlayer(entry, surfaces, surface, "still");
}
var SheetPlayer = class {
  surfaces;
  resident;
  log;
  onSnapshot;
  manifest = null;
  entryPlayer = null;
  poster = null;
  outgoing = null;
  cancelFirstFrame = null;
  targetKey = null;
  previousKey = null;
  phase = "idle";
  fadeElapsed = 0;
  fadeBudget = 0;
  fallback = false;
  playbackBlocked = false;
  firstFrameCount = 0;
  posterHandoffs = 0;
  error = null;
  mounted = false;
  constructor(options) {
    this.surfaces = options.surfaces;
    this.resident = options.resident;
    this.log = options.log ?? (() => {
    });
    this.onSnapshot = options.onSnapshot;
  }
  /** Attach the DOM container under the stage target (idempotent). */
  mount(target) {
    if (this.mounted) return;
    this.mounted = true;
    this.surfaces.createContainer(target);
    this.emit();
  }
  /** Swap the appearance: releases the live entry and every pending surface. */
  setManifest(manifest) {
    this.reset();
    this.manifest = manifest;
    for (const warning of manifest.warnings) this.log(warning);
    this.emit();
  }
  /**
   * Show `key`. Returns `false` for a same-key no-op or an empty manifest.
   * The R4 order is enforced inside: freeze, poster, fade, play, rVFC handoff.
   */
  show(key, options) {
    const entry = this.manifest?.entries.get(key);
    if (!entry) {
      this.error = `no entry for expression key "${key}"`;
      this.log(`sheet: ${this.error}`);
      this.emit();
      return false;
    }
    if (this.phase !== "idle" && key === this.targetKey) {
      return false;
    }
    this.previousKey = this.targetKey;
    this.targetKey = key;
    this.fallback = options.fallback === true;
    this.playbackBlocked = false;
    this.error = null;
    this.fadeElapsed = 0;
    this.fadeBudget = Math.max(0, Math.round(options.crossfadeMs));
    this.phase = "freeze";
    const oldPoster = this.poster;
    this.poster = null;
    if (!this.entryPlayer && oldPoster) {
      oldPoster.setOpacity(1);
      this.removeOutgoing();
      this.outgoing = oldPoster;
    } else {
      oldPoster?.remove();
    }
    this.detachCurrent();
    this.emit();
    this.phase = "poster";
    this.createPoster(entry);
    this.emit();
    void this.resident.preload(key).catch((cause) => {
      this.log("sheet: preload failed", cause);
    });
    if (this.fadeBudget <= 0) {
      this.setPosterOpacity(1);
      this.phase = "play";
      this.startTarget();
    } else {
      this.phase = "fade";
    }
    this.emit();
    return true;
  }
  /** Advance the fade by one host frame. Called from `StageAdapter.update`. */
  advance(dtMs) {
    if (this.phase !== "fade") return;
    const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
    this.fadeElapsed += dt;
    const progress = this.fadeBudget <= 0 ? 1 : clamp01(this.fadeElapsed / this.fadeBudget);
    this.setPosterOpacity(progress);
    if (progress >= 1) {
      this.phase = "play";
      this.startTarget();
    }
    this.emit();
  }
  /** The player has no mouth channel: sheet clips carry their own animation. */
  setSpeaking() {
  }
  /** Release every surface and the live decoder. Idempotent. */
  destroy() {
    this.reset();
    if (this.mounted) {
      this.surfaces.destroyContainer?.();
      this.mounted = false;
    }
    this.manifest = null;
    this.emit();
  }
  snapshot() {
    return {
      phase: this.phase,
      targetKey: this.targetKey,
      previousKey: this.previousKey,
      crossfadeMs: this.fadeBudget,
      fadeElapsedMs: this.fadeElapsed,
      fadeProgress: this.fadeBudget <= 0 ? this.phase === "fade" ? 0 : 1 : clamp01(this.fadeElapsed / this.fadeBudget),
      fallback: this.fallback,
      posterVisible: this.poster !== null,
      playbackBlocked: this.playbackBlocked,
      liveKey: this.entryPlayer?.key ?? null,
      liveKind: this.entryPlayer?.kind ?? null,
      firstFrameCount: this.firstFrameCount,
      posterHandoffs: this.posterHandoffs,
      error: this.error
    };
  }
  /** Current target key (`null` before the first show). */
  get key() {
    return this.targetKey;
  }
  // -------------------------------------------------------------------------
  // internals
  // -------------------------------------------------------------------------
  detachCurrent() {
    this.cancelFirstFrame?.();
    this.cancelFirstFrame = null;
    const current = this.entryPlayer;
    if (!current) return;
    const frozen = current.freezeSurface();
    current.destroy();
    this.entryPlayer = null;
    this.resident.releaseLive();
    if (frozen) {
      frozen.setOpacity(1);
      this.removeOutgoing();
      this.outgoing = frozen;
    }
  }
  createPoster(entry) {
    const url = entry.poster;
    if (!url) {
      this.log(`sheet: entry "${entry.key}" has no poster; fading from the frozen frame`);
      return;
    }
    const poster = this.surfaces.createImage(url, "poster");
    poster.setOpacity(0);
    this.poster = poster;
  }
  startTarget() {
    const key = this.targetKey;
    const entry = key ? this.manifest?.entries.get(key) : void 0;
    if (!key || !entry) return;
    this.removeOutgoing();
    const player = this.resident.acquireLive(key, entry);
    if (!player) {
      this.error = `could not create media for entry "${key}"`;
      this.playbackBlocked = true;
      this.phase = "settled";
      this.log(`sheet: ${this.error}`);
      return;
    }
    this.entryPlayer = player;
    if (player.kind === "still") {
      this.handoffPoster();
      return;
    }
    const cancel = player.onFirstFrame(() => {
      this.firstFrameCount += 1;
      this.handoffPoster();
    });
    this.cancelFirstFrame = cancel;
    try {
      const result = player.play();
      void result.catch((cause) => {
        this.playbackBlocked = true;
        this.phase = "settled";
        this.log("sheet: playback blocked; retaining poster", cause);
        this.emit();
      });
    } catch (cause) {
      this.playbackBlocked = true;
      this.phase = "settled";
      this.log("sheet: playback threw; retaining poster", cause);
    }
  }
  handoffPoster() {
    this.cancelFirstFrame?.();
    this.cancelFirstFrame = null;
    if (this.poster) {
      this.poster.setOpacity(0);
      this.poster.remove();
      this.poster = null;
    }
    this.removeOutgoing();
    this.posterHandoffs += 1;
    this.phase = "settled";
    this.emit();
  }
  removeOutgoing() {
    if (!this.outgoing) return;
    this.outgoing.remove();
    this.outgoing = null;
  }
  /** Read-through helper: keeps TS control-flow from freezing `this.poster` at `null`. */
  setPosterOpacity(value) {
    const poster = this.poster;
    poster?.setOpacity(value);
  }
  reset() {
    this.cancelFirstFrame?.();
    this.cancelFirstFrame = null;
    if (this.entryPlayer) {
      this.entryPlayer.destroy();
      this.entryPlayer = null;
    }
    this.resident.releaseLive();
    this.poster?.remove();
    this.poster = null;
    this.removeOutgoing();
    this.targetKey = null;
    this.previousKey = null;
    this.phase = "idle";
    this.fadeElapsed = 0;
    this.fadeBudget = 0;
    this.fallback = false;
    this.playbackBlocked = false;
    this.error = null;
  }
  emit() {
    this.onSnapshot?.(this.snapshot());
  }
};
var Z_MEDIA = 1;
var Z_FROZEN = 2;
var Z_POSTER = 3;
function fillStyle(element, zIndex) {
  element.style.position = "absolute";
  element.style.inset = "0";
  element.style.width = "100%";
  element.style.height = "100%";
  element.style.objectFit = "cover";
  element.style.opacity = "0";
  element.style.zIndex = String(zIndex);
  element.style.pointerEvents = "none";
  element.style.transition = "none";
}
function domImageSurface(doc, container, url, role) {
  const image = doc.createElement("img");
  image.src = url;
  image.alt = "";
  image.decoding = "async";
  image.setAttribute("data-avatar-sheet-role", role);
  fillStyle(image, role === "poster" ? Z_POSTER : role === "frozen" ? Z_FROZEN : Z_MEDIA);
  image.style.opacity = role === "poster" ? "0" : "1";
  container?.appendChild(image);
  return {
    element: image,
    setOpacity(value) {
      image.style.opacity = String(clamp01(value));
    },
    remove() {
      image.remove();
    }
  };
}
function headlessVideo() {
  return {
    src: "",
    muted: true,
    playsInline: true,
    disableRemotePlayback: true,
    loop: true,
    preload: "auto",
    poster: "",
    currentTime: 0,
    play: () => Promise.resolve(),
    pause: () => {
    }
  };
}
function headlessVideoSurface() {
  let playing = false;
  return {
    element: null,
    video: headlessVideo(),
    get playing() {
      return playing;
    },
    setOpacity: () => {
    },
    remove: () => {
    },
    play: () => {
      playing = true;
      return Promise.resolve();
    },
    pause: () => {
      playing = false;
    },
    onFirstFrame: (callback) => {
      callback();
      return () => {
      };
    }
  };
}
var DomVideoSurface = class {
  constructor(element, video, renderer, log, extraElements = []) {
    this.log = log;
    this.extraElements = extraElements;
    this.element = element;
    this.video = video;
    this.renderer = renderer;
  }
  log;
  extraElements;
  element;
  video;
  playingFlag = false;
  delivered = false;
  frameCallbacks = [];
  frameHandle = null;
  drawHandle = null;
  detachPlaying = null;
  renderer;
  get playing() {
    return this.playingFlag;
  }
  play() {
    this.playingFlag = true;
    if (this.renderer) this.armDraw();
    else this.armFirstFrame();
    let result;
    try {
      result = this.video.play();
    } catch (cause) {
      this.playingFlag = false;
      this.log("sheet: video.play() threw", cause);
      throw cause;
    }
    if (result && typeof result.then === "function") {
      return result.then(
        () => void 0,
        (cause) => {
          this.playingFlag = false;
          throw cause;
        }
      );
    }
    return Promise.resolve();
  }
  pause() {
    this.playingFlag = false;
    try {
      this.video.pause();
    } catch {
    }
    this.cancelFrame();
    this.cancelDraw();
    this.detachPlaying?.();
    this.detachPlaying = null;
  }
  onFirstFrame(callback) {
    if (this.delivered) {
      callback();
      return () => {
      };
    }
    this.frameCallbacks.push(callback);
    return () => {
      this.frameCallbacks = this.frameCallbacks.filter((item) => item !== callback);
    };
  }
  setOpacity(value) {
    this.element.style.opacity = String(clamp01(value));
  }
  remove() {
    this.pause();
    this.renderer?.destroy();
    this.element.remove();
    for (const extra of this.extraElements) extra.remove();
  }
  armFirstFrame() {
    if (this.delivered || this.frameHandle !== null) return;
    const rvfc = this.video.requestVideoFrameCallback;
    if (typeof rvfc === "function") {
      this.frameHandle = rvfc.call(this.video, () => {
        this.frameHandle = null;
        this.deliverFirstFrame();
      });
      return;
    }
    const target = this.video;
    const onPlaying = () => {
      this.detachPlaying = null;
      this.deliverFirstFrame();
    };
    if (typeof target.addEventListener === "function") {
      target.addEventListener("playing", onPlaying, { once: true });
      this.detachPlaying = () => target.removeEventListener?.("playing", onPlaying);
    } else {
      this.deliverFirstFrame();
    }
  }
  armDraw() {
    if (!this.renderer || !this.playingFlag) return;
    const rvfc = this.video.requestVideoFrameCallback;
    if (typeof rvfc !== "function") {
      this.renderer.draw();
      this.deliverFirstFrame();
      return;
    }
    this.drawHandle = rvfc.call(this.video, () => {
      this.drawHandle = null;
      try {
        this.renderer?.draw();
      } catch (cause) {
        this.log("sheet: stacked-alpha draw failed", cause);
      }
      this.deliverFirstFrame();
      if (this.playingFlag) this.armDraw();
    });
  }
  deliverFirstFrame() {
    if (this.delivered) return;
    this.delivered = true;
    this.cancelFrame();
    const callbacks = this.frameCallbacks;
    this.frameCallbacks = [];
    for (const callback of callbacks) callback();
  }
  cancelFrame() {
    if (this.frameHandle === null) return;
    this.video.cancelVideoFrameCallback?.(this.frameHandle);
    this.frameHandle = null;
  }
  cancelDraw() {
    if (this.drawHandle === null) return;
    this.video.cancelVideoFrameCallback?.(this.drawHandle);
    this.drawHandle = null;
  }
};
function createDomSheetSurfaceFactory(options = {}) {
  const doc = options.document ?? (typeof document === "undefined" ? null : document);
  const log = options.log ?? (() => {
  });
  let container = null;
  const createVideoElement = () => options.createVideoElement ? options.createVideoElement() : doc ? doc.createElement("video") : headlessVideo();
  const attach = (target) => {
    if (!doc) return null;
    const layer = doc.createElement("div");
    layer.setAttribute("data-avatar-sheet-layer", "");
    layer.style.position = "absolute";
    layer.style.inset = "0";
    layer.style.overflow = "hidden";
    layer.style.pointerEvents = "none";
    layer.style.zIndex = "0";
    const element = target && typeof target.appendChild === "function" ? target : null;
    if (element) {
      const tag = element.tagName?.toLowerCase();
      if (tag === "canvas" && element.parentElement) {
        element.parentElement.insertBefore(layer, element);
      } else {
        element.appendChild(layer);
      }
    }
    container = layer;
    return layer;
  };
  const createVideo = (sources, createOptions) => {
    if (!doc) return headlessVideoSurface();
    const video = createVideoElement();
    video.muted = true;
    video.playsInline = true;
    video.disableRemotePlayback = true;
    video.loop = true;
    video.preload = "auto";
    if (createOptions.poster) video.poster = createOptions.poster;
    const element = video;
    if (typeof element.setAttribute === "function") {
      element.setAttribute("playsinline", "");
      element.setAttribute("webkit-playsinline", "");
      element.setAttribute("muted", "");
      element.setAttribute("loop", "");
      element.setAttribute("preload", "auto");
    }
    if (sources.length > 1) {
      for (const source of sourcesOfPlayback(sources)) {
        const sourceElement = doc.createElement("source");
        sourceElement.src = source.url;
        if (source.mime) sourceElement.type = source.mime;
        element.appendChild(sourceElement);
      }
      video.load?.();
    } else {
      const only = sources[0];
      if (only) video.src = only.url;
    }
    fillStyle(element, Z_MEDIA);
    element.style.opacity = "1";
    container?.appendChild(element);
    if (createOptions.stacked) {
      const canvas = doc.createElement("canvas");
      const renderer = createStackedAlphaRenderer({
        canvas,
        video,
        log
      });
      if (renderer) {
        element.style.opacity = "0";
        fillStyle(canvas, Z_MEDIA);
        canvas.style.opacity = "1";
        container?.appendChild(canvas);
        return new DomVideoSurface(canvas, video, renderer, log, [element]);
      }
      log("sheet: stacked-alpha unavailable; falling back to opaque video");
    }
    return new DomVideoSurface(element, video, null, log);
  };
  return {
    createContainer: (target) => attach(target),
    createImage(url, role) {
      if (!doc) return nullSurface();
      return domImageSurface(doc, container, url, role);
    },
    createVideo,
    captureFrozen(source) {
      if (!doc) return null;
      const video = source.video;
      const width = Number(video.videoWidth ?? 0);
      const height = Number(video.videoHeight ?? 0);
      if (!(width > 0) || !(height > 0)) return null;
      const canvas = doc.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) return null;
      try {
        context.drawImage(video, 0, 0, width, height);
      } catch (cause) {
        log("sheet: frozen-frame capture failed", cause);
        return null;
      }
      fillStyle(canvas, Z_FROZEN);
      canvas.style.opacity = "1";
      container?.appendChild(canvas);
      return {
        element: canvas,
        setOpacity(value) {
          canvas.style.opacity = String(clamp01(value));
        },
        remove() {
          canvas.remove();
        }
      };
    },
    destroyContainer() {
      container?.remove();
      container = null;
    }
  };
}
function sourcesOfPlayback(sources) {
  return [...sources].sort((a, b) => rankSource(a) - rankSource(b));
}
function rankSource(source) {
  const mime = source.mime.toLowerCase();
  if (mime.includes("mp4")) return 0;
  if (mime.includes("webm")) return 2;
  return 1;
}

// src/adapters/sheet/index.ts
function defaultLog() {
  const consoleLike = globalThis.console;
  if (consoleLike && typeof consoleLike.debug === "function") {
    return (message, detail) => consoleLike.debug(message, detail);
  }
  return () => {
  };
}
function readBoolean(source, key) {
  const value = source[key];
  return typeof value === "boolean" ? value : void 0;
}
function readSheetOptions(raw) {
  if (!raw) return {};
  const options = {};
  const surfaces = raw.surfaces;
  if (surfaces && typeof surfaces === "object") {
    options.surfaces = surfaces;
  }
  const doc = raw.document;
  if (doc === null || doc && typeof doc === "object") {
    options.document = doc;
  }
  const fetchBytes = raw.fetchBytes;
  if (typeof fetchBytes === "function") {
    options.fetchBytes = fetchBytes;
  }
  const decodePoster = raw.decodePoster;
  if (typeof decodePoster === "function") {
    options.decodePoster = decodePoster;
  }
  const reducedMotion = readBoolean(raw, "reducedMotion");
  if (reducedMotion !== void 0) options.reducedMotion = reducedMotion;
  const lowPower = readBoolean(raw, "lowPower");
  if (lowPower !== void 0) options.lowPower = lowPower;
  const log = raw.log;
  if (typeof log === "function") options.log = log;
  return options;
}
var SheetAdapter = class {
  variant = SHEET_VARIANT;
  surfaces;
  resident;
  player;
  log;
  reducedMotion;
  lowPower;
  defaultCrossfadeMs;
  manifest = null;
  lastState = null;
  lastRequestedKey = null;
  lastStance = void 0;
  stanceNoOps = 0;
  loggedFallbacks = /* @__PURE__ */ new Set();
  destroyed = false;
  constructor(createOptions, options = {}) {
    this.log = options.log ?? defaultLog();
    this.reducedMotion = options.reducedMotion ?? detectReducedMotion();
    this.lowPower = options.lowPower ?? detectLowPowerDevice();
    this.defaultCrossfadeMs = createOptions.transitionMs;
    this.surfaces = options.surfaces ?? createDomSheetSurfaceFactory({
      document: options.document ?? (typeof document === "undefined" ? null : document),
      log: this.log
    });
    this.resident = new SheetResidentManager({
      createPlayer: (entry) => createSheetEntryPlayer(entry, this.surfaces),
      fetchBytes: options.fetchBytes,
      decodePoster: options.decodePoster,
      now: createOptions.now,
      log: this.log
    });
    this.player = new SheetPlayer({
      surfaces: this.surfaces,
      resident: this.resident,
      log: this.log
    });
  }
  mount(target, state) {
    this.assertAlive();
    this.lastState = state;
    this.player.mount(target);
    this.showFor(state, 0, "initial");
  }
  update(state, dtMs) {
    if (this.destroyed) return;
    this.noteStance(state);
    if (this.lastRequestedKey !== null && state.expression.key !== this.lastRequestedKey) {
      this.showFor(state, this.defaultCrossfadeMs, "expression");
    }
    this.player.advance(dtMs);
    this.lastState = state;
  }
  /** The sheet has no mouth channel: clips carry their own baked animation. */
  setSpeaking(_viseme, _amplitude) {
    this.player.setSpeaking();
  }
  /**
   * Render settings (0.7.0) belong to the VRM renderer; a sheet look ignores
   * `render` and answers `setRender` without an error.
   */
  setRender(_action) {
  }
  /**
   * Views are **explicitly unsupported** on the sheet adapter: its media are
   * HTML `<img>`/`<video>` layers positioned with `object-fit: cover` inside a
   * DOM container, so there is no artboard coordinate space to anchor a
   * normalised `center` on (the surface factory contracts carry no intrinsic
   * media size or crop rect), and CSS-upscaling raster clips would only
   * soften them. The stage still tracks/announces the view (state + telemetry)
   * for every adapter alike; the sheet just cannot render it.
   */
  setView(_view, _options = {}) {
    return {
      ok: false,
      code: "unsupported",
      reason: "sheet surfaces are DOM <img>/<video> layers with object-fit: cover; no artboard coordinate space or intrinsic media geometry to anchor a view transform"
    };
  }
  loadAppearance(manifest) {
    if (this.destroyed) return;
    const parsed = parseSheetManifest(manifest);
    this.manifest = parsed;
    this.player.setManifest(parsed);
    this.resident.setManifest(parsed.entries);
    for (const warning of parsed.warnings) this.log(`sheet: ${warning}`);
    if (this.lastState) this.showFor(this.lastState, 0, "appearance");
    void this.resident.preload(NEUTRAL_KEY).catch((cause) => {
      this.log("sheet: neutral preload failed", cause);
    });
  }
  transition(state, options) {
    if (this.destroyed) return;
    this.noteStance(state);
    const crossfadeMs = resolveSheetCrossfadeMs(options.crossfadeMs, {
      reducedMotion: this.reducedMotion,
      lowPower: this.lowPower
    });
    this.showFor(state, crossfadeMs, options.reason);
    this.lastState = state;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.player.destroy();
    this.resident.destroy();
    this.lastState = null;
    this.lastRequestedKey = null;
  }
  /** Warm one entry's bytes + poster ahead of time (host call). */
  preload(key) {
    return this.resident.preload(key);
  }
  /** Budget + transition state, for tests and host diagnostics. */
  getDiagnostics() {
    return {
      ...this.player.snapshot(),
      resident: this.resident.stats(),
      manifestId: this.manifest?.id ?? null,
      backgroundToken: this.manifest?.backgroundToken ?? null,
      reducedMotion: this.reducedMotion,
      lowPower: this.lowPower,
      stanceNoOps: this.stanceNoOps,
      parseWarnings: [...this.manifest?.warnings ?? []],
      defaultCrossfadeMs: this.defaultCrossfadeMs
    };
  }
  // -------------------------------------------------------------------------
  // internals
  // -------------------------------------------------------------------------
  showFor(state, crossfadeMs, reason) {
    if (!this.manifest) return;
    const requested = state.expression.key.trim() === "" ? NEUTRAL_KEY : state.expression.key;
    const resolved = resolveEntryKey(this.manifest, requested);
    if (!resolved || !resolved.key) {
      this.log("sheet: appearance has no usable entries");
      return;
    }
    this.lastRequestedKey = requested;
    if (resolved.fallback) {
      const detail = `${requested} -> ${resolved.key} (${resolved.reason})`;
      if (!this.loggedFallbacks.has(detail)) {
        this.loggedFallbacks.add(detail);
        this.log(`sheet: expression key not in appearance subset; ${detail}`);
      }
    } else if (resolved.reason === "namespace") {
      const detail = `${requested} -> ${resolved.key}`;
      if (!this.loggedFallbacks.has(detail)) {
        this.loggedFallbacks.add(detail);
        this.log(`sheet: resolved plugin-namespaced key; ${detail}`);
      }
    }
    this.player.show(resolved.key, {
      crossfadeMs,
      reason,
      fallback: resolved.fallback
    });
  }
  /** Stance keys ride as posture-agnostic: log once per change, never transition. */
  noteStance(state) {
    if (state.stance === this.lastStance) return;
    this.lastStance = state.stance;
    if (state.stance !== null) {
      this.stanceNoOps += 1;
      this.log("sheet: stance keys are a no-op for this adapter", state.stance);
    }
  }
  assertAlive() {
    if (this.destroyed) throw new Error("sheet adapter was destroyed");
  }
};
function createSheetAdapter(createOptions) {
  return new SheetAdapter(createOptions, readSheetOptions(createOptions.options));
}
function registerSheetAdapter(options = {}) {
  try {
    registerAdapter(SHEET_VARIANT, createSheetAdapter, options);
  } catch (error) {
    if (error instanceof DuplicateAdapterError && options.override !== true) {
      return;
    }
    throw error;
  }
}
if (!hasAdapter(SHEET_VARIANT)) {
  registerAdapter(SHEET_VARIANT, createSheetAdapter);
}

exports.NEUTRAL_KEY = NEUTRAL_KEY;
exports.ResidentBudgetError = ResidentBudgetError;
exports.SHEET_RESIDENT_LIMITS = SHEET_RESIDENT_LIMITS;
exports.SHEET_VARIANT = SHEET_VARIANT;
exports.STACKED_ALPHA_FRAGMENT_SHADER = STACKED_ALPHA_FRAGMENT_SHADER;
exports.STACKED_ALPHA_VERTEX_SHADER = STACKED_ALPHA_VERTEX_SHADER;
exports.SheetAdapter = SheetAdapter;
exports.SheetEntryPlayer = SheetEntryPlayer;
exports.SheetPlayer = SheetPlayer;
exports.SheetResidentManager = SheetResidentManager;
exports.createDomSheetSurfaceFactory = createDomSheetSurfaceFactory;
exports.createSheetAdapter = createSheetAdapter;
exports.createSheetEntryPlayer = createSheetEntryPlayer;
exports.createStackedAlphaRenderer = createStackedAlphaRenderer;
exports.detectLowPowerDevice = detectLowPowerDevice;
exports.detectReducedMotion = detectReducedMotion;
exports.orderSheetSources = orderSheetSources;
exports.parseSheetAppearance = parseSheetAppearance;
exports.parseSheetManifest = parseSheetManifest;
exports.preferredSource = preferredSource;
exports.registerSheetAdapter = registerSheetAdapter;
exports.resolveEntryKey = resolveEntryKey;
exports.resolveSheetCrossfadeMs = resolveSheetCrossfadeMs;
exports.sheetEntryKeys = sheetEntryKeys;
exports.sheetEntryKind = sheetEntryKind;
exports.sourcesOfKind = sourcesOfKind;
exports.stackedContentHeight = stackedContentHeight;
//# sourceMappingURL=index.cjs.map
//# sourceMappingURL=index.cjs.map