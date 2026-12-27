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
function parseSetBlinkPayload(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value;
  if (typeof record.enabled !== "boolean") return null;
  return { enabled: record.enabled };
}
function parseSetGarmentsPayload(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value;
  if (typeof record.appearance_id !== "string" || record.appearance_id.trim() === "") return null;
  const readIds = (raw) => {
    if (raw === void 0) return [];
    if (!Array.isArray(raw)) return null;
    const ids = [];
    const seen = /* @__PURE__ */ new Set();
    for (const item of raw) {
      if (typeof item !== "string") return null;
      const id = item.trim();
      if (id === "" || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    return ids;
  };
  const garments = readIds(record.garments);
  if (garments === null) return null;
  const garmentsOff = readIds(record.garments_off);
  if (garmentsOff === null) return null;
  return {
    appearance_id: record.appearance_id.trim(),
    garments,
    garments_off: garmentsOff
  };
}

// src/adapters/vrm/garment.ts
var ARMATURE_HEIGHT_TOLERANCE_M = 0.02;
var ARMATURE_SCALE_TOLERANCE = 0.01;
function compareArmatures(body, garment) {
  const reasons = [];
  const bodyBones = new Set(body.bones);
  const missing = garment.bones.filter((bone) => !bodyBones.has(bone));
  if (missing.length > 0) {
    reasons.push(`bone(s) not on the body: ${missing.join(", ")}`);
  }
  if (typeof body.height_m === "number" && typeof garment.height_m === "number" && Math.abs(body.height_m - garment.height_m) > ARMATURE_HEIGHT_TOLERANCE_M + 1e-9) {
    reasons.push(
      `height ${garment.height_m}m differs from the body's ${body.height_m}m by more than ${ARMATURE_HEIGHT_TOLERANCE_M}m`
    );
  }
  if (typeof body.scale === "number" && typeof garment.scale === "number" && Math.abs(body.scale - garment.scale) > ARMATURE_SCALE_TOLERANCE + 1e-9) {
    reasons.push(
      `scale ${garment.scale} differs from the body's ${body.scale} by more than ${ARMATURE_SCALE_TOLERANCE}`
    );
  }
  return { compatible: reasons.length === 0, reasons };
}
function walkNodes(root, visit) {
  if (typeof root.traverse === "function") {
    root.traverse((node) => visit(node));
    return;
  }
  const seen = /* @__PURE__ */ new Set();
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (seen.has(node)) continue;
    seen.add(node);
    visit(node);
    const children = node.children;
    if (Array.isArray(children)) {
      for (let index = children.length - 1; index >= 0; index -= 1) {
        const child = children[index];
        if (child) stack.push(child);
      }
    }
  }
}
function indexByName(roots) {
  const byName = /* @__PURE__ */ new Map();
  const seen = /* @__PURE__ */ new Set();
  for (const root of roots) {
    walkNodes(root, (node) => {
      if (seen.has(node)) return;
      seen.add(node);
      const name = typeof node.name === "string" ? node.name : "";
      if (name === "") return;
      const list = byName.get(name);
      if (list) list.push(node);
      else byName.set(name, [node]);
    });
  }
  return byName;
}
function findSkeleton(root) {
  let found = null;
  walkNodes(root, (node) => {
    if (found) return;
    const skeleton = node.skeleton;
    if (skeleton && Array.isArray(skeleton.bones) && skeleton.bones.length > 0) {
      found = skeleton;
    }
  });
  return found;
}
function applyOutfitState(root, state) {
  const byName = indexByName([root]);
  const matched = [];
  const missing = [];
  const show = uniqueNames(state.show);
  const hide = uniqueNames(state.hide);
  for (const name of show) {
    const nodes = byName.get(name);
    if (!nodes) {
      missing.push(name);
      continue;
    }
    for (const node of nodes) node.visible = true;
    matched.push(name);
  }
  for (const name of hide) {
    const nodes = byName.get(name);
    if (!nodes) {
      missing.push(name);
      continue;
    }
    for (const node of nodes) node.visible = false;
    matched.push(name);
  }
  return { matched, missing };
}
function applyHides(roots, hides) {
  const names = uniqueNames(hides);
  const hiddenSet = new Set(names);
  const byName = indexByName(roots);
  const hidden = [];
  const missing = [];
  for (const name of names) {
    if (byName.has(name)) hidden.push(name);
    else missing.push(name);
  }
  const seen = /* @__PURE__ */ new Set();
  for (const root of roots) {
    walkNodes(root, (node) => {
      if (seen.has(node)) return;
      seen.add(node);
      const name = typeof node.name === "string" ? node.name : "";
      node.visible = !(name !== "" && hiddenSet.has(name));
    });
  }
  return { hidden, missing };
}
function setGarmentVisible(garmentRoot, visible) {
  walkNodes(garmentRoot, (node) => {
    node.visible = visible;
  });
}
function uniqueNames(names) {
  const seen = /* @__PURE__ */ new Set();
  const list = [];
  for (const raw of names) {
    const name = typeof raw === "string" ? raw.trim() : "";
    if (name === "" || seen.has(name)) continue;
    seen.add(name);
    list.push(name);
  }
  return list;
}
function attachGarment(bodyRoot, garmentRoot, bodySkeleton) {
  let skinnedMeshes = 0;
  let rebound = 0;
  let missingBones = 0;
  const bodyBones = /* @__PURE__ */ new Map();
  if (bodySkeleton) {
    for (const bone of bodySkeleton.bones) {
      const name = typeof bone.name === "string" ? bone.name : "";
      if (name !== "" && !bodyBones.has(name)) bodyBones.set(name, bone);
    }
  }
  walkNodes(garmentRoot, (node) => {
    const skeleton = node.skeleton;
    const isSkinned = node.isSkinnedMesh === true || skeleton !== void 0 && skeleton !== null;
    if (!isSkinned) return;
    skinnedMeshes += 1;
    if (!skeleton || !Array.isArray(skeleton.bones) || !bodySkeleton) return;
    const mapped = skeleton.bones.map((bone) => {
      const name = typeof bone.name === "string" ? bone.name : "";
      const match = name !== "" ? bodyBones.get(name) : void 0;
      if (match) return match;
      missingBones += 1;
      return bone;
    });
    try {
      skeleton.bones = mapped;
    } catch {
    }
    if (typeof node.bind === "function") {
      try {
        node.bind(skeleton, node.bindMatrix);
      } catch {
      }
    }
    rebound += 1;
  });
  let attached = false;
  if (typeof bodyRoot.add === "function") {
    try {
      bodyRoot.add(garmentRoot);
      attached = true;
    } catch {
      attached = false;
    }
  }
  if (!attached) {
    if (!Array.isArray(bodyRoot.children)) bodyRoot.children = [];
    if (!bodyRoot.children.includes(garmentRoot)) bodyRoot.children.push(garmentRoot);
    garmentRoot.parent = bodyRoot;
    attached = true;
  }
  return { skinnedMeshes, rebound, missingBones, attached };
}
function detachGarment(bodyRoot, garmentRoot) {
  const parent = garmentRoot.parent ?? null;
  if (parent && typeof parent.remove === "function") {
    try {
      parent.remove(garmentRoot);
      garmentRoot.parent = null;
      return true;
    } catch {
    }
  }
  if (parent && Array.isArray(parent.children)) {
    const index = parent.children.indexOf(garmentRoot);
    if (index >= 0) parent.children.splice(index, 1);
    garmentRoot.parent = null;
    return true;
  }
  if (typeof bodyRoot.remove === "function") {
    try {
      bodyRoot.remove(garmentRoot);
      garmentRoot.parent = null;
      return true;
    } catch {
    }
  }
  if (Array.isArray(bodyRoot.children)) {
    const index = bodyRoot.children.indexOf(garmentRoot);
    if (index >= 0) bodyRoot.children.splice(index, 1);
    garmentRoot.parent = null;
    return true;
  }
  return false;
}

// src/document.ts
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
function maybeJson(value) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (text === "" || text[0] !== "{") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function isResolvedLook(value) {
  if (!isRecord(value)) return false;
  if (asNonEmptyString(value.library_item_id) === null) return false;
  if (asNonEmptyString(value.variant) === null) return false;
  if (value.assets !== void 0 && value.assets !== null && !Array.isArray(value.assets)) {
    return false;
  }
  return true;
}
function parseAppearanceDocument(value) {
  const decoded = maybeJson(value);
  if (!isRecord(decoded)) return null;
  const appearanceId = asNonEmptyString(decoded.appearance_id);
  if (appearanceId === null) return null;
  let look = null;
  if (decoded.look !== void 0 && decoded.look !== null) {
    if (!isResolvedLook(decoded.look)) return null;
    look = decoded.look;
  }
  let body = null;
  if (decoded.body !== void 0 && decoded.body !== null) {
    if (!isResolvedLook(decoded.body)) return null;
    body = decoded.body;
  }
  if (look === null && body === null) return null;
  const garments = [];
  if (decoded.garments !== void 0 && decoded.garments !== null) {
    if (!Array.isArray(decoded.garments)) return null;
    for (const garment of decoded.garments) {
      if (!isResolvedLook(garment)) return null;
      garments.push(garment);
    }
  }
  const garmentsOff = [];
  if (decoded.garments_off !== void 0 && decoded.garments_off !== null) {
    if (!Array.isArray(decoded.garments_off)) return null;
    for (const garment of decoded.garments_off) {
      if (!isResolvedLook(garment)) return null;
      garmentsOff.push(garment);
    }
  }
  const stateRaw = decoded.state;
  if (stateRaw !== void 0 && stateRaw !== null && typeof stateRaw !== "string") return null;
  const state = typeof stateRaw === "string" && stateRaw.trim() !== "" ? stateRaw : null;
  return {
    ...decoded,
    appearance_id: appearanceId,
    set_id: typeof decoded.set_id === "string" ? decoded.set_id : null,
    outfit_id: typeof decoded.outfit_id === "string" ? decoded.outfit_id : null,
    stance: typeof decoded.stance === "string" ? decoded.stance : "",
    nsfw: decoded.nsfw === true,
    disabled: decoded.disabled === true,
    look,
    body,
    garments,
    garments_off: garmentsOff,
    state
  };
}
function documentForm(doc) {
  if (doc.look !== null) return doc.state !== null ? "s" : "r";
  return "b";
}
function normalizeVariant2(variant) {
  return variant.trim().toLowerCase();
}
function documentRenderRefusal(doc, variant) {
  const wanted = normalizeVariant2(variant);
  const form = documentForm(doc);
  if (form === "b") {
    if (wanted !== "vrm") {
      return `document is form B (a body with garments); variant "${variant}" cannot render it`;
    }
    const bodyVariant = normalizeVariant2(doc.body?.variant ?? "");
    if (bodyVariant !== "" && bodyVariant !== wanted) {
      return `body variant "${doc.body?.variant}" does not match "${variant}"`;
    }
    return null;
  }
  const lookVariant = normalizeVariant2(doc.look?.variant ?? "");
  if (lookVariant !== "" && lookVariant !== wanted) {
    return `look variant "${doc.look?.variant}" does not match "${variant}"`;
  }
  return null;
}

// src/adapters/vrm/manifest.ts
var VRM_VARIANT = "vrm";
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asString(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
function maybeJson2(value) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (text === "" || text[0] !== "{") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function asNonNegativeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : void 0;
}
function parseArmatureSignature(value) {
  const decoded = maybeJson2(value);
  if (!isRecord2(decoded)) return null;
  if (!Array.isArray(decoded.bones)) return null;
  const bones = [];
  for (const bone of decoded.bones) {
    const name = asString(bone);
    if (name === null) return null;
    bones.push(name);
  }
  if (bones.length === 0) return null;
  const signature = { bones };
  const height = asNonNegativeNumber(decoded.height_m);
  if (height !== void 0) signature.height_m = height;
  const scale = asNonNegativeNumber(decoded.scale);
  if (scale !== void 0) signature.scale = scale;
  return signature;
}
function fitsBodyArmature(source) {
  const decoded = maybeJson2(source);
  if (!isRecord2(decoded)) return null;
  const fits = maybeJson2(decoded.fits_body);
  if (!isRecord2(fits)) return null;
  return parseArmatureSignature(fits.armature);
}
function collectAssets(source) {
  const byKey = /* @__PURE__ */ new Map();
  const all = [];
  const list = isRecord2(source) && Array.isArray(source.assets) ? source.assets : [];
  for (const item of list) {
    if (!isRecord2(item)) continue;
    const url = asString(item.url);
    if (!url) continue;
    const flags = isRecord2(item.flags) ? item.flags : {};
    const record = {
      url,
      mime: asString(item.mime),
      kind: asString(item.kind),
      garment: flags.garment === true
    };
    all.push(record);
    for (const key of [asString(item.id), asString(item.content_sha256)]) {
      if (key) byKey.set(key, record);
    }
  }
  return { byKey, all };
}
function formatOfUrl(url) {
  const path = url.toLowerCase().split(/[?#]/)[0] ?? "";
  if (path.endsWith(".vrm")) return "vrm";
  if (path.endsWith(".glb")) return "glb";
  return null;
}
function looksLikeModel(asset) {
  if ((asset.kind ?? "").toLowerCase() === "model") return true;
  if (formatOfUrl(asset.url) !== null) return true;
  return asset.garment;
}
function resolveSource(doc, assets, formatHint) {
  const authored = doc.source;
  const reference = (typeof authored === "string" ? asString(authored) : null) ?? (isRecord2(authored) ? asString(authored.asset_id) ?? asString(authored.asset) ?? asString(authored.url) : null) ?? asString(doc.file) ?? asString(doc.url) ?? asString(doc.src) ?? asString(doc.asset) ?? asString(doc.asset_id) ?? null;
  const fromRecord = (record, ref) => ({
    url: record.url,
    mime: record.mime,
    reference: ref,
    format: formatOfUrl(record.url) ?? (record.garment ? "glb" : formatHint)
  });
  if (reference) {
    const asset = assets.byKey.get(reference);
    if (asset) return fromRecord(asset, reference);
    if (/^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith("/") || reference.includes("/")) {
      return {
        url: reference,
        mime: asString(doc.mime),
        reference,
        format: formatOfUrl(reference) ?? formatHint
      };
    }
  }
  const all = assets.all;
  const model = all.find(looksLikeModel);
  if (model) return fromRecord(model, reference);
  if (all.length === 1) {
    const only = all[0];
    const kind = (only?.kind ?? "").toLowerCase();
    if (only && !["poster", "thumb", "manifest", "still", "clip", "riv"].includes(kind)) {
      return fromRecord(only, reference);
    }
  }
  return null;
}
var AUTHORED_KEYS = [
  "outfit_states",
  "outfitStates",
  "armature",
  "hides",
  "attach",
  "source",
  "expressions",
  "visemes",
  "stances",
  "idleMotions"
];
function findAuthoredDocument(source) {
  if (!isRecord2(source)) return { doc: {}, found: false };
  if (AUTHORED_KEYS.some((key) => source[key] !== void 0)) return { doc: source, found: true };
  const nested = maybeJson2(source.manifest);
  if (isRecord2(nested)) return { doc: nested, found: true };
  return { doc: {}, found: false };
}
function collectOutfitStates(raw, issues) {
  const states = /* @__PURE__ */ new Map();
  if (raw === void 0 || raw === null) return states;
  if (!isRecord2(raw)) {
    issues.push({
      code: "malformed_outfit_state",
      severity: "warning",
      path: "outfit_states",
      message: "outfit_states is not an object; ignored"
    });
    return states;
  }
  for (const [key, value] of Object.entries(raw)) {
    const name = key.trim();
    if (name === "") continue;
    if (!isRecord2(value)) {
      issues.push({
        code: "malformed_outfit_state",
        severity: "warning",
        path: `outfit_states.${name}`,
        message: `outfit_states.${name} is not an object; skipped`
      });
      continue;
    }
    const readList = (field) => {
      const list = value[field];
      if (list === void 0 || list === null) return [];
      if (!Array.isArray(list)) {
        issues.push({
          code: "malformed_outfit_state",
          severity: "warning",
          path: `outfit_states.${name}.${field}`,
          message: `outfit_states.${name}.${field} is not an array; ignored`
        });
        return [];
      }
      const names = [];
      for (const item of list) {
        const node = asString(item);
        if (node === null) {
          issues.push({
            code: "malformed_outfit_state",
            severity: "warning",
            path: `outfit_states.${name}.${field}`,
            message: `outfit_states.${name}.${field} has a non-string node name; skipped`
          });
          continue;
        }
        names.push(node);
      }
      return names;
    };
    states.set(name, { show: readList("show"), hide: readList("hide") });
  }
  return states;
}
function collectHides(raw, issues) {
  if (raw === void 0 || raw === null) return [];
  if (!Array.isArray(raw)) {
    issues.push({
      code: "malformed_hides",
      severity: "warning",
      path: "hides",
      message: "hides is not an array; ignored"
    });
    return [];
  }
  const names = [];
  for (const item of raw) {
    const name = asString(item);
    if (name === null) {
      issues.push({
        code: "malformed_hides",
        severity: "warning",
        path: "hides",
        message: "hides has a non-string node name; skipped"
      });
      continue;
    }
    names.push(name);
  }
  return names;
}
function resolveDefaultState(states) {
  return states.has("default") ? "default" : null;
}
function parseVrmManifest(source, options = {}) {
  const issues = [];
  const decoded = maybeJson2(source);
  const raw = isRecord2(decoded) ? decoded : {};
  const { doc } = findAuthoredDocument(decoded);
  if (!isRecord2(decoded)) {
    issues.push({
      code: "not_an_object",
      severity: "error",
      path: "",
      message: "manifest is not an object; nothing to render"
    });
  }
  const assets = collectAssets(decoded);
  const formatHint = options.formatHint ?? "vrm";
  const resolvedSource = resolveSource(doc, assets, formatHint);
  if (!resolvedSource && isRecord2(decoded)) {
    issues.push({
      code: "missing_source",
      severity: "error",
      path: "assets",
      message: "no model asset resolved; the appearance cannot render"
    });
  }
  const outfitStates = collectOutfitStates(doc.outfit_states ?? doc.outfitStates, issues);
  const defaultState = resolveDefaultState(outfitStates);
  let armature = null;
  if (doc.armature !== void 0 && doc.armature !== null) {
    armature = parseArmatureSignature(doc.armature);
    if (armature === null) {
      issues.push({
        code: "malformed_armature",
        severity: "warning",
        path: "armature",
        message: "armature needs a non-empty bones array; ignored"
      });
    }
  }
  let attach = null;
  if (doc.attach !== void 0 && doc.attach !== null) {
    attach = asString(doc.attach);
    if (attach === null) {
      issues.push({
        code: "malformed_attach",
        severity: "warning",
        path: "attach",
        message: "attach is not a string; ignored"
      });
    }
  }
  const hides = collectHides(doc.hides, issues);
  return {
    id: asString(raw.id) ?? null,
    libraryItemId: asString(raw.library_item_id) ?? null,
    variant: asString(raw.variant) ?? null,
    outfitStates,
    defaultState,
    source: resolvedSource,
    armature,
    attach,
    hides,
    issues,
    raw: source
  };
}
function vrmAppearanceRefusal(source) {
  const document = parseAppearanceDocument(source);
  if (document) return documentRenderRefusal(document, VRM_VARIANT);
  const decoded = maybeJson2(source);
  const record = isRecord2(decoded) ? decoded : null;
  const variant = record && typeof record.variant === "string" ? record.variant.trim().toLowerCase() : "";
  if (variant !== "" && variant !== VRM_VARIANT) {
    return `variant "${variant}" is not "${VRM_VARIANT}"`;
  }
  return null;
}
function parseVrmAppearance(source) {
  if (vrmAppearanceRefusal(source) !== null) return null;
  const document = parseAppearanceDocument(source);
  if (document) {
    const form = documentForm(document);
    if (form === "b") {
      const body = parseVrmManifest(document.body, { formatHint: "vrm" });
      const garments = document.garments.map(
        (garment) => parseVrmManifest(garment, { formatHint: "glb" })
      );
      const garmentsOff = document.garments_off.map(
        (garment) => parseVrmManifest(garment, { formatHint: "glb" })
      );
      return {
        form,
        appearanceId: document.appearance_id,
        stance: document.stance,
        state: null,
        look: null,
        body,
        garments,
        garmentsOff,
        issues: [
          ...body.issues,
          ...garments.flatMap((garment) => garment.issues),
          ...garmentsOff.flatMap((garment) => garment.issues)
        ]
      };
    }
    const look2 = parseVrmManifest(document.look, { formatHint: "vrm" });
    return {
      form,
      appearanceId: document.appearance_id,
      stance: document.stance,
      state: document.state,
      look: look2,
      body: null,
      garments: [],
      garmentsOff: [],
      issues: [...look2.issues]
    };
  }
  const decoded = maybeJson2(source);
  const record = isRecord2(decoded) ? decoded : null;
  const stateRaw = record?.state;
  const state = typeof stateRaw === "string" && stateRaw.trim() !== "" ? stateRaw : null;
  const look = parseVrmManifest(source, { formatHint: "vrm" });
  return {
    form: state !== null ? "s" : "r",
    appearanceId: null,
    stance: "",
    state,
    look,
    body: null,
    garments: [],
    garmentsOff: [],
    issues: [...look.issues]
  };
}
function parseVrmAppearanceManifest(manifest) {
  return parseVrmManifest(manifest, { formatHint: "vrm" });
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
      if (this.nowMs - startAt > BLINK_INTERVAL_MAX_MS) {
        startAt = this.nowMs;
      }
      this.activeStartMs = startAt;
      trigger = true;
      triggerAt = startAt;
      if (this.secondOfDouble) {
        this.secondOfDouble = false;
        this.nextBlinkAtMs = startAt + this.sampleInterval();
      } else if (this.random01() < BLINK_DOUBLE_PROBABILITY) {
        this.secondOfDouble = true;
        this.nextBlinkAtMs = startAt + this.sampleDoubleGap();
      } else {
        this.nextBlinkAtMs = startAt + this.sampleInterval();
      }
    }
    return { weight: this.weightAt(this.nowMs), trigger, triggerAt };
  }
  /** Turn the scheduler on or off. Disabling stops it at once (no blink). */
  setEnabled(enabled) {
    const next = enabled === true;
    if (next === this.enabled) return;
    this.enabled = next;
    this.activeStartMs = null;
    this.secondOfDouble = false;
    if (next) {
      this.nextBlinkAtMs = this.nowMs + this.sampleInterval();
    } else {
      this.nextBlinkAtMs = null;
    }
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
    if (elapsed >= BLINK_DURATION_MS) {
      this.activeStartMs = null;
      return 0;
    }
    if (elapsed < 0) return 0;
    if (elapsed < BLINK_CLOSE_MS) return elapsed / BLINK_CLOSE_MS;
    if (elapsed < BLINK_CLOSE_MS + BLINK_HOLD_MS) return 1;
    const open = elapsed - (BLINK_CLOSE_MS + BLINK_HOLD_MS);
    return Math.max(0, 1 - open / BLINK_OPEN_MS);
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
    return BLINK_FIRST_MIN_MS + this.random01() * (BLINK_FIRST_MAX_MS - BLINK_FIRST_MIN_MS);
  }
  sampleInterval() {
    return BLINK_INTERVAL_MIN_MS + this.random01() * (BLINK_INTERVAL_MAX_MS - BLINK_INTERVAL_MIN_MS);
  }
  sampleDoubleGap() {
    return BLINK_DOUBLE_GAP_MIN_MS + this.random01() * (BLINK_DOUBLE_GAP_MAX_MS - BLINK_DOUBLE_GAP_MIN_MS);
  }
};

// src/viseme.ts
var VRM1_VISEME_PRESETS = ["aa", "ih", "ou", "ee", "oh"];
var VRM1_PRESET_OF_VISEME = {
  sil: null,
  aa: "aa",
  E: "ee",
  I: "ih",
  O: "oh",
  U: "ou",
  MB: null,
  FV: null,
  TH: null,
  DD: null,
  kk: null,
  CH: null,
  SS: null,
  nn: null,
  RR: null
};
var VRM1_FALLBACK_OF_VISEME = {
  sil: "aa",
  aa: "aa",
  E: "ee",
  I: "ih",
  O: "oh",
  U: "ou",
  MB: "aa",
  FV: "ih",
  TH: "aa",
  DD: "ih",
  kk: "aa",
  CH: "ih",
  SS: "ih",
  nn: "ih",
  RR: "ou"
};
function toVrm1Preset(viseme) {
  return VRM1_PRESET_OF_VISEME[viseme] ?? VRM1_FALLBACK_OF_VISEME[viseme];
}
var DEFAULT_ENVELOPE = {
  attackMs: 40,
  releaseMs: 120,
  floor: 0
};
function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
function coefficient(ms, dtMs) {
  if (ms <= 0) return 1;
  if (dtMs <= 0) return 0;
  const tau = ms / 3;
  return clamp01(1 - Math.exp(-dtMs / tau));
}
function envelopeStep(current, target, dtMs, options = {}) {
  const attackMs = options.attackMs ?? DEFAULT_ENVELOPE.attackMs;
  const releaseMs = options.releaseMs ?? DEFAULT_ENVELOPE.releaseMs;
  const floor = clamp01(options.floor ?? DEFAULT_ENVELOPE.floor);
  const from = clamp01(current);
  const to = clamp01(target);
  const coeff = coefficient(to > from ? attackMs : releaseMs, dtMs);
  const next = from + (to - from) * coeff;
  const floored = to > 0 ? Math.max(next, Math.min(floor, to)) : next;
  return clamp01(floored);
}

// src/adapters/vrm/motion.ts
var VRM_EMOTION_PRESETS = [
  "happy",
  "angry",
  "sad",
  "relaxed",
  "surprised"
];
var VRM_EMOTION_ALIASES = {
  joy: "happy",
  sadness: "sad",
  trust: "relaxed",
  disgust: "angry",
  fear: "surprised",
  anger: "angry",
  surprise: "surprised",
  anticipation: null,
  neutral: null
};
var VRM_REST_POSE = [
  { bone: "leftUpperArm", axis: "z", degrees: -66 },
  { bone: "rightUpperArm", axis: "z", degrees: 66 },
  { bone: "leftLowerArm", axis: "y", degrees: -14 },
  { bone: "rightLowerArm", axis: "y", degrees: 14 },
  { bone: "leftShoulder", axis: "z", degrees: -3 },
  { bone: "rightShoulder", axis: "z", degrees: 3 },
  { bone: "leftIndexProximal", axis: "z", degrees: -14 },
  { bone: "leftIndexIntermediate", axis: "z", degrees: -18 },
  { bone: "leftMiddleProximal", axis: "z", degrees: -14 },
  { bone: "leftMiddleIntermediate", axis: "z", degrees: -18 },
  { bone: "leftRingProximal", axis: "z", degrees: -14 },
  { bone: "leftRingIntermediate", axis: "z", degrees: -18 },
  { bone: "leftLittleProximal", axis: "z", degrees: -14 },
  { bone: "leftLittleIntermediate", axis: "z", degrees: -18 },
  { bone: "rightIndexProximal", axis: "z", degrees: 14 },
  { bone: "rightIndexIntermediate", axis: "z", degrees: 18 },
  { bone: "rightMiddleProximal", axis: "z", degrees: 14 },
  { bone: "rightMiddleIntermediate", axis: "z", degrees: 18 },
  { bone: "rightRingProximal", axis: "z", degrees: 14 },
  { bone: "rightRingIntermediate", axis: "z", degrees: 18 },
  { bone: "rightLittleProximal", axis: "z", degrees: 14 },
  { bone: "rightLittleIntermediate", axis: "z", degrees: 18 }
];
var VRM_IDLE_MOTION = [
  // Breathing: upperChest (fallback chest, fallback spine) about X, shoulders
  // about Z in the same phase.
  { bones: ["upperChest", "chest", "spine"], axis: "x", amplitudeDeg: 0.9, frequencyHz: 0.26 },
  { bones: ["leftShoulder"], axis: "z", amplitudeDeg: 0.6, frequencyHz: 0.26 },
  { bones: ["rightShoulder"], axis: "z", amplitudeDeg: 0.6, frequencyHz: 0.26 },
  // Sway.
  { bones: ["hips"], axis: "z", amplitudeDeg: 0.7, frequencyHz: 0.07 },
  { bones: ["hips"], axis: "y", amplitudeDeg: 1, frequencyHz: 0.11 },
  { bones: ["spine"], axis: "z", amplitudeDeg: 0.4, frequencyHz: 0.07, sign: -1 },
  { bones: ["head"], axis: "y", amplitudeDeg: 1.6, frequencyHz: 0.05 },
  { bones: ["head"], axis: "x", amplitudeDeg: 0.9, frequencyHz: 0.09 },
  // Arms.
  { bones: ["leftUpperArm"], axis: "z", amplitudeDeg: 0.9, frequencyHz: 0.09 },
  { bones: ["rightUpperArm"], axis: "z", amplitudeDeg: 0.9, frequencyHz: 0.09 },
  { bones: ["leftLowerArm"], axis: "y", amplitudeDeg: 1, frequencyHz: 0.13 },
  { bones: ["rightLowerArm"], axis: "y", amplitudeDeg: 1, frequencyHz: 0.13 }
];
var DEG_TO_RAD = Math.PI / 180;
var TWO_PI = Math.PI * 2;
var MOUTH_ENVELOPE = { attackMs: 40, releaseMs: 120 };
function multiplyQuaternion(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
  };
}
function axisAngleQuaternion(axis, radians) {
  const half = radians / 2;
  const s = Math.sin(half);
  return {
    x: axis === "x" ? s : 0,
    y: axis === "y" ? s : 0,
    z: axis === "z" ? s : 0,
    w: Math.cos(half)
  };
}
function clamp012(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
var VrmMotionRig = class {
  expressionManager;
  expressionMap;
  visemeMap;
  tracks;
  hasRestPose;
  emotionNames;
  emotionAvailable;
  emotionCurrent;
  emotionTarget;
  emotionIndex = /* @__PURE__ */ new Map();
  visemeNames;
  visemeAvailable;
  visemeCurrent;
  visemeIndex = /* @__PURE__ */ new Map();
  hasBlink;
  blinkScheduler;
  envelopeOptions = { attackMs: 0, releaseMs: 0 };
  elapsedSeconds = 0;
  lastDtMs = 0;
  mouthWeight = 0;
  expressionKey = "neutral";
  activeExpressionPreset = null;
  expressionCrossfadeMs = 0;
  blinkWeight = 0;
  constructor(vrm, options = {}) {
    const humanoid = vrm?.humanoid ?? null;
    this.expressionManager = vrm?.expressionManager ?? null;
    this.expressionMap = options.expressionMap ?? {};
    this.visemeMap = options.visemeMap ?? {};
    const nodeCache = /* @__PURE__ */ new Map();
    const getNode = (bone) => {
      if (!humanoid || typeof humanoid.getNormalizedBoneNode !== "function") return null;
      if (nodeCache.has(bone)) return nodeCache.get(bone) ?? null;
      let node = null;
      try {
        node = humanoid.getNormalizedBoneNode(bone);
      } catch {
        node = null;
      }
      const usable = node && node.quaternion && typeof node.quaternion.set === "function" ? node : null;
      nodeCache.set(bone, usable);
      return usable;
    };
    const tracks = /* @__PURE__ */ new Map();
    const trackFor = (bone) => {
      const existing = tracks.get(bone);
      if (existing) return existing;
      const node = getNode(bone);
      if (!node) return null;
      const created = {
        node,
        rest: { x: 0, y: 0, z: 0, w: 1 },
        idles: []
      };
      tracks.set(bone, created);
      return created;
    };
    let restBound = false;
    for (const entry of VRM_REST_POSE) {
      const track = trackFor(entry.bone);
      if (!track) continue;
      const q = axisAngleQuaternion(entry.axis, entry.degrees * DEG_TO_RAD);
      track.rest = multiplyQuaternion(track.rest, q);
      restBound = true;
    }
    if (options.idle !== false) {
      for (const entry of VRM_IDLE_MOTION) {
        let track = null;
        for (const bone of entry.bones) {
          track = trackFor(bone);
          if (track) break;
        }
        if (!track) continue;
        track.idles.push({
          axis: entry.axis,
          amplitudeRad: entry.amplitudeDeg * DEG_TO_RAD,
          frequencyHz: entry.frequencyHz,
          sign: entry.sign ?? 1
        });
      }
    }
    this.tracks = Array.from(tracks.values());
    this.hasRestPose = restBound;
    const emotionNames = [];
    const addUnique = (list, name) => {
      if (typeof name !== "string") return;
      const trimmed = name.trim();
      if (trimmed === "" || list.includes(trimmed)) return;
      list.push(trimmed);
    };
    for (const preset of VRM_EMOTION_PRESETS) addUnique(emotionNames, preset);
    for (const key of Object.keys(this.expressionMap)) {
      addUnique(emotionNames, this.expressionMap[key]);
    }
    this.emotionNames = emotionNames;
    this.emotionAvailable = emotionNames.map((name) => this.hasExpression(name));
    this.emotionCurrent = emotionNames.map(() => 0);
    this.emotionTarget = emotionNames.map(() => 0);
    emotionNames.forEach((name, index) => this.emotionIndex.set(name, index));
    const visemeNames = [];
    for (const preset of VRM1_VISEME_PRESETS) addUnique(visemeNames, preset);
    for (const key of Object.keys(this.visemeMap)) {
      addUnique(visemeNames, this.visemeMap[key]);
    }
    this.visemeNames = visemeNames;
    this.visemeAvailable = visemeNames.map((name) => this.hasExpression(name));
    this.visemeCurrent = visemeNames.map(() => 0);
    visemeNames.forEach((name, index) => this.visemeIndex.set(name, index));
    this.hasBlink = this.expressionManager !== null && typeof this.expressionManager.setValue === "function" && this.hasExpression("blink");
    this.blinkScheduler = this.hasBlink ? new BlinkScheduler({ random: options.random }) : null;
  }
  /**
   * Advance the rig by `dtMs`: write the rest + idle pose to the normalized
   * bones, smooth and apply the expression weights (scaled by mouth weight),
   * and advance/write the blink weight. Never writes a viseme preset.
   */
  update(dtMs) {
    const dt = typeof dtMs === "number" && Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
    this.lastDtMs = dt;
    this.elapsedSeconds += dt / 1e3;
    const t = this.elapsedSeconds;
    for (const track of this.tracks) {
      const rest = track.rest;
      let qx = rest.x;
      let qy = rest.y;
      let qz = rest.z;
      let qw = rest.w;
      for (const idle of track.idles) {
        const angle = idle.amplitudeRad * idle.sign * Math.sin(TWO_PI * idle.frequencyHz * t);
        const half = angle / 2;
        const s = Math.sin(half);
        const bx = idle.axis === "x" ? s : 0;
        const by = idle.axis === "y" ? s : 0;
        const bz = idle.axis === "z" ? s : 0;
        const bw = Math.cos(half);
        const nx = qw * bx + qx * bw + qy * bz - qz * by;
        const ny = qw * by - qx * bz + qy * bw + qz * bx;
        const nz = qw * bz + qx * by - qy * bx + qz * bw;
        const nw = qw * bw - qx * bx - qy * by - qz * bz;
        qx = nx;
        qy = ny;
        qz = nz;
        qw = nw;
      }
      track.node.quaternion?.set?.(qx, qy, qz, qw);
    }
    const budget = this.expressionCrossfadeMs;
    this.envelopeOptions.attackMs = budget;
    this.envelopeOptions.releaseMs = budget;
    for (let i = 0; i < this.emotionNames.length; i += 1) {
      const current = this.emotionCurrent[i] ?? 0;
      const target = this.emotionTarget[i] ?? 0;
      let next = envelopeStep(current, target, dt, this.envelopeOptions);
      if (Math.abs(next - target) < 1e-4) next = target;
      this.emotionCurrent[i] = next;
    }
    this.updateBlink(dt);
    this.applyExpressionAndBlink();
  }
  /**
   * Turn the shared blink scheduler on or off (0.6.0). Disabling stops the
   * schedule at once and leaves the face as it is (no blink weight).
   */
  setBlinkEnabled(enabled) {
    this.blinkScheduler?.setEnabled(enabled);
    if (!enabled) this.blinkWeight = 0;
  }
  /**
   * Pose channel: blend toward the preset for `key` within `crossfadeMs`
   * (`<= 0` snaps). The preset is `expression_map[key]` when it names an
   * existing expression, else the alias in `VRM_EMOTION_ALIASES[key]` when it
   * exists on the model, else `key` itself when it is one of the five emotion
   * presets; `neutral` and every other key mean no preset (all weights → 0).
   */
  setExpression(key, crossfadeMs) {
    const requested = typeof key === "string" && key.trim() !== "" ? key : "neutral";
    this.expressionKey = requested;
    const targetIndex = this.resolveExpressionTarget(requested);
    this.activeExpressionPreset = targetIndex >= 0 ? this.emotionNames[targetIndex] ?? null : null;
    this.expressionCrossfadeMs = typeof crossfadeMs === "number" && Number.isFinite(crossfadeMs) ? Math.max(0, crossfadeMs) : 0;
    for (let i = 0; i < this.emotionNames.length; i += 1) {
      const target = i === targetIndex ? 1 : 0;
      this.emotionTarget[i] = target;
      if (this.expressionCrossfadeMs <= 0) this.emotionCurrent[i] = target;
    }
  }
  /**
   * Mouth channel: drive `viseme` at `amplitude` (clamped 0..1) with ~40 ms
   * attack / ~120 ms release smoothing; `viseme === null` closes every viseme.
   * The preset is `viseme_map[viseme]` when it names an existing expression,
   * else the core's `toVrm1Preset(viseme)`. `sil` with no manifest mapping is
   * silence (every viseme weight → 0) regardless of amplitude. Never writes an
   * emotion preset.
   */
  setSpeaking(viseme, amplitude) {
    let targetIndex = -1;
    let weight = 0;
    if (viseme !== null && viseme !== void 0) {
      targetIndex = this.resolveVisemeTarget(viseme);
      if (targetIndex >= 0) {
        weight = typeof amplitude === "number" && Number.isFinite(amplitude) ? Math.min(1, Math.max(0, amplitude)) : 0;
      }
    }
    const dt = this.lastDtMs;
    let mouthWeight = 0;
    for (let i = 0; i < this.visemeNames.length; i += 1) {
      const target = i === targetIndex ? weight : 0;
      const current = this.visemeCurrent[i] ?? 0;
      let next = envelopeStep(current, target, dt, MOUTH_ENVELOPE);
      if (Math.abs(next - target) < 1e-4) next = target;
      else if (next < 1e-4 && target === 0) next = 0;
      this.visemeCurrent[i] = next;
      if (next > mouthWeight) mouthWeight = next;
    }
    this.mouthWeight = mouthWeight;
    const manager = this.expressionManager;
    if (!manager || typeof manager.setValue !== "function") return;
    for (let i = 0; i < this.visemeNames.length; i += 1) {
      if (this.visemeAvailable[i] !== true) continue;
      const name = this.visemeNames[i];
      if (!name) continue;
      const applied = clamp012(this.visemeCurrent[i] ?? 0);
      try {
        manager.setValue(name, applied);
      } catch {
      }
    }
  }
  /** Elapsed rig time in seconds (accumulated from `update()`'s `dtMs`). */
  getElapsedSeconds() {
    return this.elapsedSeconds;
  }
  /** The last requested expression key (`"neutral"` initially). */
  getExpressionKey() {
    return this.expressionKey;
  }
  /** The active expression preset, or `null` when no emotion preset applies. */
  getExpressionPreset() {
    return this.activeExpressionPreset;
  }
  /** The largest viseme weight currently applied (0..1). */
  getMouthWeight() {
    return this.mouthWeight;
  }
  /** The current blink weight (0..1). */
  getBlinkWeight() {
    return this.blinkWeight;
  }
  /** Motion diagnostics for the adapter's `getDiagnostics().motion`. */
  getDiagnostics() {
    return {
      restPose: this.hasRestPose,
      expression: this.activeExpressionPreset ?? "neutral",
      blink: this.hasBlink
    };
  }
  hasExpression(name) {
    const manager = this.expressionManager;
    if (!manager || typeof manager.setValue !== "function") return false;
    if (typeof manager.getExpression === "function") {
      try {
        const expression = manager.getExpression(name);
        return expression !== null && expression !== void 0 && expression !== false;
      } catch {
        return false;
      }
    }
    return true;
  }
  findEmotionIndex(name) {
    const index = this.emotionIndex.get(name);
    if (index === void 0) return -1;
    return this.emotionAvailable[index] === true ? index : -1;
  }
  findVisemeIndex(name) {
    const index = this.visemeIndex.get(name);
    if (index === void 0) return -1;
    return this.visemeAvailable[index] === true ? index : -1;
  }
  resolveExpressionTarget(key) {
    const mapped = this.expressionMap[key];
    if (typeof mapped === "string" && mapped.trim() !== "") {
      const mappedIndex = this.findEmotionIndex(mapped.trim());
      if (mappedIndex >= 0) return mappedIndex;
    }
    if (Object.prototype.hasOwnProperty.call(VRM_EMOTION_ALIASES, key)) {
      const alias = VRM_EMOTION_ALIASES[key];
      if (alias === null || alias === void 0) return -1;
      return this.findEmotionIndex(alias);
    }
    if (VRM_EMOTION_PRESETS.includes(key)) {
      return this.findEmotionIndex(key);
    }
    return -1;
  }
  resolveVisemeTarget(viseme) {
    if (typeof viseme !== "string") return -1;
    if (Object.prototype.hasOwnProperty.call(this.visemeMap, viseme)) {
      const mapped = this.visemeMap[viseme];
      if (typeof mapped === "string" && mapped.trim() !== "") {
        const mappedIndex = this.findVisemeIndex(mapped.trim());
        if (mappedIndex >= 0) return mappedIndex;
      }
    }
    if (viseme === "sil") return -1;
    return this.findVisemeIndex(toVrm1Preset(viseme));
  }
  updateBlink(dtMs) {
    if (!this.hasBlink || !this.blinkScheduler) {
      this.blinkWeight = 0;
      return;
    }
    const documentLike = globalThis.document;
    const hidden = documentLike?.hidden === true || documentLike?.visibilityState === "hidden";
    try {
      this.blinkWeight = clamp012(this.blinkScheduler.update(dtMs, { hidden }).weight);
    } catch {
      this.blinkWeight = 0;
    }
  }
  applyExpressionAndBlink() {
    const manager = this.expressionManager;
    if (!manager || typeof manager.setValue !== "function") return;
    const scale = 1 - 0.5 * this.mouthWeight;
    for (let i = 0; i < this.emotionNames.length; i += 1) {
      if (this.emotionAvailable[i] !== true) continue;
      const name = this.emotionNames[i];
      if (!name) continue;
      const applied = clamp012((this.emotionCurrent[i] ?? 0) * scale);
      try {
        manager.setValue(name, applied);
      } catch {
      }
    }
    if (this.hasBlink) {
      try {
        manager.setValue("blink", clamp012(this.blinkWeight));
      } catch {
      }
    }
  }
};

// src/adapters/vrm/runtime.ts
var VrmRuntimeLoadError = class extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "VrmRuntimeLoadError";
  }
};
async function loadVrmModel(url, format, options = {}) {
  let THREE;
  let GLTFLoader;
  try {
    THREE = await import('three');
    ({ GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js'));
  } catch (cause) {
    throw new VrmRuntimeLoadError(
      "three is not installed; add three and @pixiv/three-vrm to the host",
      { cause }
    );
  }
  const loader = new GLTFLoader();
  if (format === "vrm") {
    let VRMLoaderPlugin;
    try {
      ({ VRMLoaderPlugin } = await import('@pixiv/three-vrm'));
    } catch (cause) {
      throw new VrmRuntimeLoadError(
        "the VRM runtime is not installed; add @pixiv/three-vrm to the host",
        { cause }
      );
    }
    loader.register((parser) => new VRMLoaderPlugin(parser));
  }
  let gltf;
  const fetchBytes = options.fetchBytes;
  if (typeof fetchBytes === "function") {
    let response;
    try {
      response = await fetchBytes(url);
    } catch (cause) {
      throw new VrmRuntimeLoadError(`failed to load the model: ${url}`, { cause });
    }
    if (!response || response.ok !== true) {
      throw new VrmRuntimeLoadError(
        `failed to load the model: ${url} (status ${response?.status ?? "unknown"})`
      );
    }
    let buffer;
    try {
      buffer = await response.arrayBuffer();
    } catch (cause) {
      throw new VrmRuntimeLoadError(`failed to load the model: ${url}`, { cause });
    }
    try {
      gltf = await loader.parseAsync(buffer, "");
    } catch (cause) {
      throw new VrmRuntimeLoadError(`failed to load the model: ${url}`, { cause });
    }
  } else {
    try {
      gltf = await loader.loadAsync(url);
    } catch (cause) {
      throw new VrmRuntimeLoadError(`failed to load the model: ${url}`, { cause });
    }
  }
  const vrm = gltf.userData?.vrm ?? null;
  const root = vrm?.scene ?? gltf.scene;
  return {
    root,
    vrm,
    dispose: () => {
      const scene = vrm?.scene ?? gltf.scene;
      scene.traverse?.((object) => {
        const mesh = object;
        mesh.geometry?.dispose?.();
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of materials) material?.dispose?.();
      });
      vrm?.dispose?.();
    }
  };
}
var defaultVrmModelLoader = (url, format) => loadVrmModel(url, format);
function positiveNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}
function removeOwnedCanvas(canvas) {
  const parent = canvas.parentNode;
  if (parent && typeof parent.removeChild === "function") {
    try {
      parent.removeChild(canvas);
    } catch {
    }
  }
}
function defaultVrmViewportFactory(target) {
  if (!target) return null;
  const candidate = target;
  let canvas;
  let ownedCanvas = null;
  if (typeof candidate.getContext === "function") {
    canvas = candidate;
  } else {
    const doc = candidate.ownerDocument;
    if (typeof candidate.appendChild !== "function" || !doc || typeof doc.createElement !== "function") {
      return null;
    }
    let created = null;
    try {
      created = doc.createElement("canvas");
    } catch {
      created = null;
    }
    const createdCanvas = created;
    if (!createdCanvas || typeof createdCanvas.getContext !== "function") return null;
    try {
      candidate.appendChild(created);
    } catch {
      return null;
    }
    canvas = createdCanvas;
    ownedCanvas = createdCanvas;
    const dpr = positiveNumber(doc.defaultView?.devicePixelRatio) ?? 1;
    const width = Math.max(1, Math.round((positiveNumber(candidate.clientWidth) ?? 512) * dpr));
    const height = Math.max(1, Math.round((positiveNumber(candidate.clientHeight) ?? 512) * dpr));
    canvas.width = width;
    canvas.height = height;
  }
  let context = null;
  try {
    context = canvas.getContext("webgl2");
  } catch {
    context = null;
  }
  if (!context) {
    if (ownedCanvas) removeOwnedCanvas(ownedCanvas);
    return null;
  }
  let disposed = false;
  let pending = null;
  let threeModule = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let attached = null;
  let lastWidth = 0;
  let lastHeight = 0;
  const ensure = () => {
    if (!pending) {
      pending = (async () => {
        const THREE = await import('three');
        threeModule = THREE;
        const created = new THREE.WebGLRenderer({
          canvas,
          context
        });
        const width = positiveNumber(canvas.width) ?? 512;
        const height = positiveNumber(canvas.height) ?? 512;
        created.setSize(width, height, false);
        lastWidth = width;
        lastHeight = height;
        const nextScene = new THREE.Scene();
        const nextCamera = new THREE.PerspectiveCamera(30, width / height, 0.1, 100);
        nextCamera.position.set(0, 1, 3.2);
        nextCamera.lookAt(0, 0.9, 0);
        nextScene.add(new THREE.AmbientLight(16777215, 1.6));
        const key = new THREE.DirectionalLight(16777215, 1.4);
        key.position.set(1, 2, 2);
        nextScene.add(key);
        if (disposed) {
          created.dispose();
          return;
        }
        renderer = created;
        scene = nextScene;
        camera = nextCamera;
      })();
    }
    return pending;
  };
  const syncCanvasSize = () => {
    const width = positiveNumber(canvas.width);
    const height = positiveNumber(canvas.height);
    if (width === null || height === null) return;
    if (width === lastWidth && height === lastHeight) return;
    lastWidth = width;
    lastHeight = height;
    try {
      renderer?.setSize(width, height, false);
    } catch {
    }
    if (camera) {
      try {
        camera.aspect = width / height;
        camera.updateProjectionMatrix?.();
      } catch {
      }
    }
  };
  const frameRoot = (root) => {
    const three = threeModule;
    if (!three || !camera) return;
    if (typeof three.Box3 !== "function" || typeof three.Vector3 !== "function") return;
    let box = null;
    try {
      box = new three.Box3().setFromObject(root);
    } catch {
      box = null;
    }
    if (!box || typeof box.isEmpty !== "function" || box.isEmpty()) return;
    const size = box.getSize?.(new three.Vector3());
    const height = size?.y;
    if (typeof height !== "number" || !Number.isFinite(height) || height <= 0) return;
    const center = box.getCenter?.(new three.Vector3());
    const cx = center?.x;
    const cy = center?.y;
    const cz = center?.z;
    if (typeof cx !== "number" || typeof cy !== "number" || typeof cz !== "number" || !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) {
      return;
    }
    const fovDeg = typeof camera.fov === "number" && camera.fov > 0 ? camera.fov : 30;
    const halfFovRad = fovDeg * Math.PI / 360;
    const distance = height / 2 * 1.1 / Math.tan(halfFovRad);
    if (!Number.isFinite(distance) || distance <= 0) return;
    camera.position?.set?.(cx, cy, cz + distance);
    camera.lookAt?.(cx, cy, cz);
  };
  return {
    render(root) {
      if (disposed) return;
      if (!renderer) {
        if (root) void ensure().catch(() => {
        });
        return;
      }
      syncCanvasSize();
      if (!root) {
        if (attached) {
          scene?.remove(attached);
          attached = null;
        }
        renderer.render(scene, camera);
        return;
      }
      if (attached !== root) {
        if (attached) scene?.remove(attached);
        scene?.add(root);
        attached = root;
        frameRoot(root);
      }
      renderer.render(scene, camera);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (attached) scene?.remove(attached);
      attached = null;
      try {
        renderer?.dispose();
      } catch {
      }
      renderer = null;
      scene = null;
      camera = null;
      if (ownedCanvas) {
        removeOwnedCanvas(ownedCanvas);
        ownedCanvas = null;
      }
    }
  };
}

// src/adapters/vrm/adapter.ts
var VrmAdapterError = class extends Error {
  code;
  constructor(code, message, options) {
    super(message, options);
    this.name = "VrmAdapterError";
    this.code = code;
  }
};
function defaultLog() {
  const consoleLike = globalThis.console;
  if (consoleLike && typeof consoleLike.warn === "function") {
    return (message, detail) => consoleLike.warn(message, detail);
  }
  return () => {
  };
}
function readVrmOptions(raw) {
  if (!raw) return {};
  const options = {};
  const loadModel = raw.loadModel;
  if (typeof loadModel === "function") options.loadModel = loadModel;
  const fetchBytes = raw.fetchBytes;
  if (typeof fetchBytes === "function") options.fetchBytes = fetchBytes;
  const createViewport = raw.createViewport;
  if (typeof createViewport === "function") {
    options.createViewport = createViewport;
  }
  const log = raw.log;
  if (typeof log === "function") options.log = log;
  const motionRaw = raw.motion;
  if (motionRaw && typeof motionRaw === "object" && !Array.isArray(motionRaw)) {
    const source = motionRaw;
    const motion = {};
    if (typeof source.idle === "boolean") motion.idle = source.idle;
    if (typeof source.random === "function") motion.random = source.random;
    if (motion.idle !== void 0 || motion.random !== void 0) options.motion = motion;
  }
  return options;
}
function maybeRecord(value) {
  if (typeof value === "string") {
    const text = value.trim();
    if (text === "" || text[0] !== "{") return null;
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value;
}
function asStringMap(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [rawKey, rawValue] of Object.entries(value)) {
    const key = rawKey.trim();
    if (key === "" || typeof rawValue !== "string") continue;
    const mapped = rawValue.trim();
    if (mapped === "") continue;
    out[key] = mapped;
  }
  return out;
}
function readChannelMaps(source) {
  const expressionMap = {};
  const visemeMap = {};
  const root = maybeRecord(source);
  if (!root) return { expressionMap, visemeMap };
  const authored = maybeRecord(root.manifest);
  for (const layer of [authored, root]) {
    if (!layer) continue;
    Object.assign(expressionMap, asStringMap(layer.expression_map ?? layer.expressionMap));
    Object.assign(visemeMap, asStringMap(layer.viseme_map ?? layer.visemeMap));
  }
  return { expressionMap, visemeMap };
}
function snapshotVisibility(root) {
  const map = /* @__PURE__ */ new Map();
  walkNodes(root, (node) => {
    map.set(node, node.visible !== false);
  });
  return map;
}
function restoreVisibility(map) {
  for (const [node, visible] of map) node.visible = visible;
}
function safeDispose(model) {
  if (!model) return;
  try {
    model.dispose?.();
  } catch {
  }
}
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
var VrmAdapter = class {
  variant = VRM_VARIANT;
  log;
  loadModel;
  viewportFactory;
  motion;
  /** The stage's transition budget (ms): the crossfade used when no transition was requested. */
  transitionMs;
  /** The last crossfade budget passed to `transition()` (initially the stage budget). */
  lastCrossfadeMs;
  /** Blink switch (0.6.0): default on; applied to every rig the adapter creates. */
  blinkEnabled = true;
  session = null;
  viewport = null;
  mounted = false;
  destroyed = false;
  status = "idle";
  loadToken = 0;
  modelLoads = 0;
  issues = [];
  warnings = [];
  logged = /* @__PURE__ */ new Set();
  constructor(createOptions, options = {}) {
    this.log = options.log ?? defaultLog();
    const fetchBytes = options.fetchBytes;
    this.loadModel = options.loadModel ?? (typeof fetchBytes === "function" ? (url, format) => loadVrmModel(url, format, { fetchBytes }) : defaultVrmModelLoader);
    this.viewportFactory = options.createViewport ?? defaultVrmViewportFactory;
    this.motion = options.motion ?? {};
    const budget = createOptions.transitionMs;
    this.transitionMs = typeof budget === "number" && Number.isFinite(budget) && budget >= 0 ? budget : 0;
    this.lastCrossfadeMs = this.transitionMs;
  }
  // -------------------------------------------------------------------------
  // StageAdapter
  // -------------------------------------------------------------------------
  async mount(target, _state) {
    this.assertAlive();
    let viewport;
    try {
      viewport = this.viewportFactory(target);
    } catch (cause) {
      this.viewport = null;
      this.mounted = false;
      throw new VrmAdapterError("mount_failed", "the VRM renderer failed to initialize", {
        cause
      });
    }
    if (!viewport) {
      this.viewport = null;
      this.mounted = false;
      throw new VrmAdapterError(
        "mount_failed",
        "no WebGL2 canvas: the VRM renderer needs a WebGL2 canvas on the mount target, or a container element it can append a canvas to"
      );
    }
    this.viewport = viewport;
    this.mounted = true;
    this.render(0);
  }
  update(state, dtMs) {
    if (this.destroyed) return;
    const dtSeconds = Math.max(0, dtMs) / 1e3;
    const session = this.session;
    const vrm = session?.primary.vrm ?? null;
    const rig = session?.rig ?? null;
    if (rig) {
      const key = state.expression.key;
      if (typeof key === "string" && key !== "" && key !== rig.getExpressionKey()) {
        try {
          rig.setExpression(key, this.lastCrossfadeMs);
        } catch (cause) {
          this.warn(`vrm: expression update failed: ${errorMessage(cause)}`);
        }
      }
      try {
        rig.update(dtMs);
      } catch (cause) {
        this.warn(`vrm: motion update failed: ${errorMessage(cause)}`);
      }
    }
    if (vrm && typeof vrm.update === "function") {
      try {
        vrm.update(dtSeconds);
      } catch (cause) {
        this.warn(`vrm: model update failed: ${errorMessage(cause)}`);
      }
    }
    this.render(dtSeconds);
  }
  /** Mouth (viseme) channel: applied by the rig; never writes an emotion preset. */
  setSpeaking(viseme, amplitude) {
    if (this.destroyed) return;
    const rig = this.session?.rig ?? null;
    if (!rig) return;
    rig.setSpeaking(viseme, amplitude);
  }
  async loadAppearance(manifest) {
    if (this.destroyed) return;
    const token = ++this.loadToken;
    this.status = "loading";
    try {
      const target = this.resolveTarget(manifest);
      if (target.form === "b") {
        await this.loadFormB(target, token);
      } else {
        await this.loadLook(target, token);
      }
    } catch (error) {
      if (token === this.loadToken && !this.destroyed) {
        this.clearSession();
        this.status = "failed";
        this.render(0);
      }
      if (error instanceof VrmAdapterError) throw error;
      throw new VrmAdapterError("model_load_failed", errorMessage(error), { cause: error });
    }
  }
  /** Pose channel: blend the rig toward the state's expression key. */
  transition(state, options) {
    if (this.destroyed) return;
    this.lastCrossfadeMs = options.crossfadeMs;
    const rig = this.session?.rig ?? null;
    if (!rig) return;
    rig.setExpression(state.expression.key, options.crossfadeMs);
  }
  /**
   * Blink switch (0.6.0): turns the shared blink scheduler on or off. Off stops
   * the scheduler at once and leaves the face as it is (no blink weight).
   * Expression, visemes, stance and idle are untouched.
   */
  setBlink(action) {
    if (this.destroyed) return;
    const parsed = parseSetBlinkPayload(action);
    if (!parsed) return;
    this.blinkEnabled = parsed.enabled;
    this.session?.rig?.setBlinkEnabled(parsed.enabled);
  }
  /**
   * The view transform belongs to the VRM renderer work (phase 7-1): the
   * adapter reports `unsupported` instead of throwing, like the sheet adapter.
   */
  setView(_view, _options = {}) {
    if (this.destroyed) {
      return { ok: false, code: "destroyed", reason: "vrm adapter was destroyed" };
    }
    return {
      ok: false,
      code: "unsupported",
      reason: "the VRM view transform is part of the VRM renderer work (phase 7-1)"
    };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.status = "destroyed";
    this.clearSession();
    try {
      this.viewport?.dispose();
    } catch {
    }
    this.viewport = null;
    this.mounted = false;
  }
  // -------------------------------------------------------------------------
  // bundle-facing API
  // -------------------------------------------------------------------------
  /**
   * Remove one worn garment from the current form B scene: detach its root,
   * dispose its model and re-evaluate the `hides` across the remaining scene
   * (a node only the removed garment named is shown again). Returns whether a
   * garment was removed.
   */
  removeGarment(garmentId) {
    const session = this.session;
    if (!session || session.form !== "b") return false;
    const index = session.garments.findIndex(
      (garment) => garment.id === garmentId || garment.libraryItemId === garmentId
    );
    if (index < 0) return false;
    const [removed] = session.garments.splice(index, 1);
    if (removed) {
      detachGarment(session.root, removed.model.root);
      safeDispose(removed.model);
    }
    this.applyGarmentHides(session);
    this.render(0);
    return true;
  }
  /**
   * Switch garments of the mounted form B outfit without a remount (0.5.0):
   * a loaded garment becomes visible when its id is in `garments` and hidden
   * otherwise, the hidden nodes are recomputed from the on garments' `hides`
   * alone, and the off garments' own meshes are hidden (the off garments stay
   * attached to the body skeleton). Unknown ids and an action for a different
   * appearance are ignored with a warning; forms R and S are a no-op.
   * Expression, visemes, blink and idle motion are never touched.
   */
  setGarments(action) {
    if (this.destroyed) return;
    const session = this.session;
    if (!session || session.form !== "b") return;
    const parsed = parseSetGarmentsPayload(action);
    if (!parsed) return;
    if (session.appearanceId !== null && parsed.appearance_id !== session.appearanceId) {
      this.warn(
        `vrm: setGarments for appearance "${parsed.appearance_id}" ignored; the mounted appearance is "${session.appearanceId}"`
      );
      return;
    }
    const onIds = new Set(parsed.garments);
    const unknown = [];
    for (const id of [...parsed.garments, ...parsed.garments_off]) {
      const known = session.garments.some(
        (garment) => garment.libraryItemId === id || garment.id === id
      );
      if (!known && !unknown.includes(id)) unknown.push(id);
    }
    for (const id of unknown) {
      this.warn(`vrm: setGarments ignores unknown garment "${id}"`);
    }
    for (const garment of session.garments) {
      garment.on = garment.libraryItemId !== null && onIds.has(garment.libraryItemId) || onIds.has(garment.id);
    }
    this.applyGarmentHides(session);
    this.render(0);
  }
  /** The root node of the currently loaded model (null before the first load). */
  getSceneRoot() {
    return this.session?.root ?? null;
  }
  /** Diagnostics for tests and host debug panels. */
  getDiagnostics() {
    return {
      status: this.status,
      mounted: this.mounted,
      destroyed: this.destroyed,
      form: this.session?.form ?? null,
      libraryItemId: this.session?.libraryItemId ?? null,
      state: this.session?.state ?? null,
      garmentIds: this.session ? this.session.garments.map((garment) => garment.id) : [],
      garmentsOn: this.session ? this.session.garments.filter((garment) => garment.on).map((garment) => garment.id) : [],
      garmentsOff: this.session ? this.session.garments.filter((garment) => !garment.on).map((garment) => garment.id) : [],
      hiddenNodes: this.session ? [...this.session.hiddenNodes] : [],
      warnings: [...this.warnings],
      modelLoads: this.modelLoads,
      issues: [...this.issues],
      motion: this.session?.rig?.getDiagnostics() ?? {
        restPose: false,
        expression: "neutral",
        blink: false
      }
    };
  }
  // -------------------------------------------------------------------------
  // loading
  // -------------------------------------------------------------------------
  resolveTarget(input) {
    const refusal = vrmAppearanceRefusal(input);
    if (refusal !== null) {
      throw new VrmAdapterError("unsupported_document", refusal);
    }
    const parsed = parseVrmAppearance(input);
    if (!parsed) {
      throw new VrmAdapterError("unsupported_document", "the document is not a VRM appearance");
    }
    return {
      form: parsed.form,
      appearanceId: parsed.appearanceId,
      stance: parsed.stance,
      state: parsed.state,
      look: parsed.look,
      body: parsed.body,
      garments: parsed.garments,
      garmentsOff: parsed.garmentsOff,
      issues: parsed.issues
    };
  }
  async loadLook(target, token) {
    const look = target.look;
    if (!look) {
      throw new VrmAdapterError("unsupported_document", "the document has no look");
    }
    this.recordIssues(look.issues);
    const source = look.source;
    if (!source) {
      throw new VrmAdapterError("missing_source", "the look has no model asset");
    }
    const existing = this.session;
    if (existing && (existing.form === "r" || existing.form === "s") && existing.sourceUrl === source.url) {
      restoreVisibility(existing.authoredVisibility);
      const hidden2 = this.applyLookVisibility(existing.root, look, target.state);
      existing.form = target.form;
      existing.appearanceId = target.appearanceId;
      existing.manifest = look;
      existing.state = target.state;
      existing.libraryItemId = look.libraryItemId;
      existing.hiddenNodes = hidden2;
      this.status = "ready";
      this.render(0);
      return;
    }
    const model = await this.loadModelOrThrow(source, "model_load_failed", "look");
    if (this.destroyed || token !== this.loadToken) {
      safeDispose(model);
      return;
    }
    const authoredVisibility = snapshotVisibility(model.root);
    const hidden = this.applyLookVisibility(model.root, look, target.state);
    this.replaceSession({
      form: target.form,
      appearanceId: target.appearanceId,
      root: model.root,
      primary: model,
      garments: [],
      manifest: look,
      sourceUrl: source.url,
      libraryItemId: look.libraryItemId,
      state: target.state,
      hiddenNodes: hidden,
      authoredVisibility,
      rig: null
    });
    this.status = "ready";
    this.render(0);
  }
  async loadFormB(target, token) {
    const body = target.body;
    if (!body) {
      throw new VrmAdapterError("unsupported_document", "the document has no body");
    }
    this.recordIssues(body.issues);
    const bodySource = body.source;
    if (!bodySource) {
      throw new VrmAdapterError("missing_source", "the body has no model asset");
    }
    const bodyModel = await this.loadModelOrThrow(bodySource, "model_load_failed", "body");
    if (this.destroyed || token !== this.loadToken) {
      safeDispose(bodyModel);
      return;
    }
    const bodySkeleton = findSkeleton(bodyModel.root);
    const bodyArmature = body.armature ?? fitsBodyArmature(body.raw);
    const loadedGarments = [];
    const plannedGarments = [
      ...target.garments.map((manifest) => ({ manifest, on: true })),
      ...target.garmentsOff.map((manifest) => ({ manifest, on: false }))
    ];
    try {
      for (const planned of plannedGarments) {
        const garment = planned.manifest;
        this.recordIssues(garment.issues);
        const garmentSource = garment.source;
        const label = garment.libraryItemId ?? garmentSource?.url ?? "garment";
        if (!garmentSource) {
          throw new VrmAdapterError("missing_source", `garment ${label} has no model asset`);
        }
        const garmentModel = await this.loadModelOrThrow(
          garmentSource,
          "garment_load_failed",
          `garment ${label}`
        );
        if (this.destroyed || token !== this.loadToken) {
          safeDispose(garmentModel);
          throw new VrmAdapterError("destroyed", "vrm adapter was destroyed");
        }
        const garmentArmature = garment.armature ?? fitsBodyArmature(garment.raw);
        if (bodyArmature && garmentArmature) {
          const comparison = compareArmatures(bodyArmature, garmentArmature);
          if (!comparison.compatible) {
            this.warn(
              `vrm: garment ${label} armature mismatch (${comparison.reasons.join("; ")}); attaching anyway`
            );
          }
        } else {
          this.warn(
            `vrm: garment ${label} armature signature missing; attaching without comparison`
          );
        }
        const attach = attachGarment(bodyModel.root, garmentModel.root, bodySkeleton);
        if (!bodySkeleton) {
          this.warn(`vrm: the body has no skeleton; garment ${label} attached without skinning`);
        } else if (attach.missingBones > 0) {
          this.warn(
            `vrm: garment ${label} has ${attach.missingBones} bone(s) not on the body; kept as-is`
          );
        }
        loadedGarments.push({
          id: garment.libraryItemId ?? garmentSource.url,
          libraryItemId: garment.libraryItemId,
          model: garmentModel,
          manifest: garment,
          on: planned.on
        });
      }
    } catch (error) {
      for (const garment of loadedGarments) safeDispose(garment.model);
      safeDispose(bodyModel);
      throw error;
    }
    const session = {
      form: "b",
      appearanceId: target.appearanceId,
      root: bodyModel.root,
      primary: bodyModel,
      garments: loadedGarments,
      manifest: body,
      sourceUrl: bodySource.url,
      libraryItemId: body.libraryItemId,
      state: null,
      hiddenNodes: [],
      authoredVisibility: snapshotVisibility(bodyModel.root),
      rig: null
    };
    this.applyGarmentHides(session);
    this.replaceSession(session);
    this.status = "ready";
    this.render(0);
  }
  async loadModelOrThrow(source, code, what) {
    this.modelLoads += 1;
    try {
      const model = await this.loadModel(source.url, source.format);
      if (!model || !model.root) {
        throw new Error("the loader returned no model root");
      }
      return model;
    } catch (cause) {
      throw new VrmAdapterError(code, `failed to load the ${what} model: ${source.url}`, {
        cause
      });
    }
  }
  // -------------------------------------------------------------------------
  // visibility
  // -------------------------------------------------------------------------
  applyLookVisibility(root, manifest, state) {
    if (manifest.outfitStates.size === 0) {
      if (state !== null) {
        this.warn(`vrm: state "${state}" requested but the look declares no outfit_states`);
      }
      return [];
    }
    let key = state;
    if (key === null) {
      key = manifest.defaultState;
    } else if (!manifest.outfitStates.has(key)) {
      key = manifest.defaultState;
      this.warn(
        key !== null ? `vrm: unknown outfit state "${state}"; using the default state "${key}"` : `vrm: unknown outfit state "${state}"; no default state declared, leaving authored visibility`
      );
    }
    if (key === null) return [];
    const entry = manifest.outfitStates.get(key);
    if (!entry) return [];
    const result = applyOutfitState(root, entry);
    for (const name of result.missing) {
      this.warn(`vrm: outfit state "${key}" names node "${name}" which is not in the model`);
    }
    return entry.hide.filter((name) => result.matched.includes(name));
  }
  applyGarmentHides(session) {
    const hides = /* @__PURE__ */ new Set();
    for (const garment of session.garments) {
      if (!garment.on) continue;
      for (const name of garment.manifest.hides) hides.add(name);
    }
    const roots = [session.root];
    for (const garment of session.garments) roots.push(garment.model.root);
    const result = applyHides(roots, hides);
    for (const name of result.missing) {
      this.warn(`vrm: garment hides names node "${name}" which is not in the scene`);
    }
    for (const garment of session.garments) {
      if (!garment.on) setGarmentVisible(garment.model.root, false);
    }
    session.hiddenNodes = result.hidden;
  }
  // -------------------------------------------------------------------------
  // session lifecycle
  // -------------------------------------------------------------------------
  replaceSession(next) {
    this.clearSession();
    next.rig = this.createRig(next.primary, next.manifest);
    this.session = next;
  }
  clearSession() {
    const session = this.session;
    if (!session) return;
    this.session = null;
    session.rig = null;
    for (const garment of session.garments) safeDispose(garment.model);
    safeDispose(session.primary);
  }
  /**
   * Create the motion rig when the primary model has a humanoid or an
   * expression manager; the loaded look's (or body's) channel maps feed it.
   * A plain glTF / garment has neither and gets no rig.
   */
  createRig(model, manifest) {
    const vrm = model.vrm ?? null;
    if (!vrm) return null;
    if (vrm.humanoid == null && vrm.expressionManager == null) return null;
    const maps = readChannelMaps(manifest?.raw);
    const rig = new VrmMotionRig(vrm, {
      idle: this.motion.idle,
      random: this.motion.random,
      expressionMap: maps.expressionMap,
      visemeMap: maps.visemeMap
    });
    if (!this.blinkEnabled) rig.setBlinkEnabled(false);
    return rig;
  }
  render(dtSeconds) {
    if (!this.viewport) return;
    try {
      this.viewport.render(this.session?.root ?? null, dtSeconds);
    } catch (cause) {
      this.warn(`vrm: render failed: ${errorMessage(cause)}`);
    }
  }
  recordIssues(issues) {
    this.issues = [...issues];
    for (const issue of issues) {
      this.log(`vrm: ${issue.severity} (${issue.code}): ${issue.message}`);
    }
  }
  warn(message) {
    if (this.logged.has(message)) return;
    this.logged.add(message);
    this.warnings.push(message);
    this.log(message);
  }
  assertAlive() {
    if (this.destroyed) throw new VrmAdapterError("destroyed", "vrm adapter was destroyed");
  }
};
function createVrmAdapter(createOptions) {
  return new VrmAdapter(createOptions, readVrmOptions(createOptions.options));
}
function registerVrmAdapter(options = {}) {
  try {
    registerAdapter(VRM_VARIANT, createVrmAdapter, options);
  } catch (error) {
    if (error instanceof DuplicateAdapterError && options.override !== true) {
      return;
    }
    throw error;
  }
}

// src/adapters/vrm/index.ts
if (!hasAdapter(VRM_VARIANT)) {
  registerAdapter(VRM_VARIANT, createVrmAdapter);
}

exports.ARMATURE_HEIGHT_TOLERANCE_M = ARMATURE_HEIGHT_TOLERANCE_M;
exports.ARMATURE_SCALE_TOLERANCE = ARMATURE_SCALE_TOLERANCE;
exports.DuplicateAdapterError = DuplicateAdapterError;
exports.VRM_EMOTION_ALIASES = VRM_EMOTION_ALIASES;
exports.VRM_EMOTION_PRESETS = VRM_EMOTION_PRESETS;
exports.VRM_IDLE_MOTION = VRM_IDLE_MOTION;
exports.VRM_REST_POSE = VRM_REST_POSE;
exports.VRM_VARIANT = VRM_VARIANT;
exports.VrmAdapter = VrmAdapter;
exports.VrmAdapterError = VrmAdapterError;
exports.VrmMotionRig = VrmMotionRig;
exports.VrmRuntimeLoadError = VrmRuntimeLoadError;
exports.applyHides = applyHides;
exports.applyOutfitState = applyOutfitState;
exports.attachGarment = attachGarment;
exports.compareArmatures = compareArmatures;
exports.createVrmAdapter = createVrmAdapter;
exports.defaultVrmModelLoader = defaultVrmModelLoader;
exports.defaultVrmViewportFactory = defaultVrmViewportFactory;
exports.detachGarment = detachGarment;
exports.findSkeleton = findSkeleton;
exports.fitsBodyArmature = fitsBodyArmature;
exports.loadVrmModel = loadVrmModel;
exports.parseArmatureSignature = parseArmatureSignature;
exports.parseVrmAppearance = parseVrmAppearance;
exports.parseVrmAppearanceManifest = parseVrmAppearanceManifest;
exports.parseVrmManifest = parseVrmManifest;
exports.registerVrmAdapter = registerVrmAdapter;
exports.setGarmentVisible = setGarmentVisible;
exports.vrmAppearanceRefusal = vrmAppearanceRefusal;
exports.walkNodes = walkNodes;
//# sourceMappingURL=index.cjs.map
//# sourceMappingURL=index.cjs.map