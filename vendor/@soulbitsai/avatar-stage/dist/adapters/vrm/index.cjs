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

// src/render.ts
var RENDER_STYLES = ["pbr", "toon", "anime"];
var RENDER_SHADOW_TYPES = [
  "perfectSmooth",
  "deepSharp",
  "deepSmooth",
  "boundary",
  "slightSmooth",
  "slightSharp",
  "none",
  "deepSmooth1",
  "deepSmooth2",
  "deepSmooth3"
];
var RENDER_OUTLINE_COLOR_MODES = [
  "model",
  "fixed"
];
var RENDER_SHADOW_MODES = ["off", "soft", "strong"];
var RENDER_LIGHT_DIRECTIONS = [
  "left",
  "frontLeft",
  "front",
  "frontRight",
  "right"
];
var RENDER_TONE_MODES = ["none", "neutral", "agx", "aces"];
var RENDER_DEFAULTS = {
  style: "pbr",
  outline: { color: "#1f1a2e", density: 1, colorMode: "model" },
  shading: {
    depth: 0.5,
    tint: "#c08a9a",
    rim: 0.3,
    density: 1,
    reach: 1,
    colorOverride: null
  },
  light: {
    color: "#ffffff",
    strength: 1,
    ambient: 1},
  tone: { exposure: 1}
};
var RENDER_STYLE_DEFAULTS = {
  pbr: {
    outline: { width: 0 },
    shading: { softness: 0.3, type: "perfectSmooth" },
    light: { direction: "frontRight", height: 40, shadows: "off" },
    tone: { mode: "none" }
  },
  toon: {
    outline: { width: 0.25 },
    shading: { softness: 0, type: "perfectSmooth" },
    light: { direction: "left", height: 40, shadows: "off" },
    tone: { mode: "none" }
  },
  anime: {
    outline: { width: 0.2 },
    shading: { softness: 0.3, type: "deepSmooth3" },
    light: { direction: "frontRight", height: 40, shadows: "strong" },
    tone: { mode: "neutral" }
  }
};
var RENDER_OUTLINE_WIDTH_DEFAULTS = {
  pbr: RENDER_STYLE_DEFAULTS.pbr.outline.width,
  toon: RENDER_STYLE_DEFAULTS.toon.outline.width,
  anime: RENDER_STYLE_DEFAULTS.anime.outline.width
};
var SHADOW_WIDTH_PER_SPAN = 0.61;
function shadowSpan(width) {
  return Math.min(1, Math.max(0.01, width / SHADOW_WIDTH_PER_SPAN));
}
function shadowRule(boundary, width, extra = {}) {
  return { boundary, width, span: shadowSpan(width), ...extra };
}
var RENDER_SHADOW_TYPE_RULES = {
  perfectSmooth: shadowRule(0.505, 0.625),
  deepSharp: shadowRule(0.5, 4e-3),
  deepSmooth: shadowRule(0.38, 0.534),
  // Approximation (15-2): the game's boundary ramp has a mid plateau and a
  // black line inside it; one edge cannot draw both.
  boundary: shadowRule(0.5, 0.012, { reachScale: 0.5 }),
  slightSmooth: shadowRule(0.253, 0.264),
  slightSharp: shadowRule(0.21, 0.02),
  none: shadowRule(0.5, 0, { noShadow: true, reachScale: 0 }),
  // The three variants of one shadow ramp: same boundary in the middle,
  // a short, a medium and a long soft edge.
  deepSmooth1: shadowRule(0.5, 0.104),
  deepSmooth2: shadowRule(0.501, 0.17),
  deepSmooth3: shadowRule(0.502, 0.432)
};
var RENDER_SHADOW_STRENGTHS = {
  off: 0,
  soft: 0.6,
  strong: 1
};
var RENDER_SHADOW_RADIUS = 2;
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
var HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
function readColor(value, path, issues) {
  if (typeof value !== "string") {
    issues.push({ path, message: "expected a #rrggbb string; dropped" });
    return void 0;
  }
  const text = value.trim();
  if (!HEX_COLOR.test(text)) {
    issues.push({ path, message: "expected a #rrggbb colour; dropped" });
    return void 0;
  }
  return text.toLowerCase();
}
function readRange(value, min, max, path, issues) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    issues.push({ path, message: `expected a number between ${min} and ${max}; dropped` });
    return void 0;
  }
  if (value < min || value > max) {
    issues.push({ path, message: `expected a number between ${min} and ${max}; dropped` });
    return void 0;
  }
  return value;
}
function readEnum(value, allowed, path, issues) {
  if (typeof value !== "string" || !allowed.includes(value)) {
    issues.push({ path, message: `expected one of ${allowed.join(", ")}; dropped` });
    return void 0;
  }
  return value;
}
function validateRenderSettings(value) {
  const issues = [];
  const settings = {};
  if (value === void 0 || value === null) return { settings, issues };
  const raw = isRecord2(value) ? value : null;
  if (!raw) {
    issues.push({ path: "render", message: "expected an object; dropped" });
    return { settings, issues };
  }
  if (raw.style !== void 0) {
    const style = readEnum(raw.style, RENDER_STYLES, "style", issues);
    if (style !== void 0) settings.style = style;
  }
  if (raw.outline !== void 0) {
    if (!isRecord2(raw.outline)) {
      issues.push({ path: "outline", message: "expected an object; dropped" });
    } else {
      const outline = {};
      if (raw.outline.width !== void 0) {
        const width = readRange(raw.outline.width, 0, 1, "outline.width", issues);
        if (width !== void 0) outline.width = width;
      }
      if (raw.outline.color !== void 0) {
        const color = readColor(raw.outline.color, "outline.color", issues);
        if (color !== void 0) outline.color = color;
      }
      if (raw.outline.density !== void 0) {
        const density = readRange(raw.outline.density, 0, 1, "outline.density", issues);
        if (density !== void 0) outline.density = density;
      }
      if (raw.outline.colorMode !== void 0) {
        const colorMode = readEnum(
          raw.outline.colorMode,
          RENDER_OUTLINE_COLOR_MODES,
          "outline.colorMode",
          issues
        );
        if (colorMode !== void 0) outline.colorMode = colorMode;
      }
      if (Object.keys(outline).length > 0) settings.outline = outline;
    }
  }
  if (raw.shading !== void 0) {
    if (!isRecord2(raw.shading)) {
      issues.push({ path: "shading", message: "expected an object; dropped" });
    } else {
      const shading = {};
      if (raw.shading.softness !== void 0) {
        const softness = readRange(raw.shading.softness, 0, 1, "shading.softness", issues);
        if (softness !== void 0) shading.softness = softness;
      }
      if (raw.shading.depth !== void 0) {
        const depth = readRange(raw.shading.depth, 0, 1, "shading.depth", issues);
        if (depth !== void 0) shading.depth = depth;
      }
      if (raw.shading.tint !== void 0) {
        const tint = readColor(raw.shading.tint, "shading.tint", issues);
        if (tint !== void 0) shading.tint = tint;
      }
      if (raw.shading.rim !== void 0) {
        const rim = readRange(raw.shading.rim, 0, 1, "shading.rim", issues);
        if (rim !== void 0) shading.rim = rim;
      }
      if (raw.shading.type !== void 0) {
        const type = readEnum(raw.shading.type, RENDER_SHADOW_TYPES, "shading.type", issues);
        if (type !== void 0) shading.type = type;
      }
      if (raw.shading.density !== void 0) {
        const density = readRange(raw.shading.density, 0, 1, "shading.density", issues);
        if (density !== void 0) shading.density = density;
      }
      if (raw.shading.reach !== void 0) {
        const reach = readRange(raw.shading.reach, 0, 2, "shading.reach", issues);
        if (reach !== void 0) shading.reach = reach;
      }
      if (raw.shading.colorOverride !== void 0) {
        const colorOverride = readColor(
          raw.shading.colorOverride,
          "shading.colorOverride",
          issues
        );
        if (colorOverride !== void 0) shading.colorOverride = colorOverride;
      }
      if (Object.keys(shading).length > 0) settings.shading = shading;
    }
  }
  if (raw.light !== void 0) {
    if (!isRecord2(raw.light)) {
      issues.push({ path: "light", message: "expected an object; dropped" });
    } else {
      const light = {};
      if (raw.light.direction !== void 0) {
        const direction = readEnum(
          raw.light.direction,
          RENDER_LIGHT_DIRECTIONS,
          "light.direction",
          issues
        );
        if (direction !== void 0) light.direction = direction;
      }
      if (raw.light.height !== void 0) {
        const height = readRange(raw.light.height, 5, 85, "light.height", issues);
        if (height !== void 0) light.height = height;
      }
      if (raw.light.color !== void 0) {
        const color = readColor(raw.light.color, "light.color", issues);
        if (color !== void 0) light.color = color;
      }
      if (raw.light.strength !== void 0) {
        const strength = readRange(raw.light.strength, 0, 2, "light.strength", issues);
        if (strength !== void 0) light.strength = strength;
      }
      if (raw.light.ambient !== void 0) {
        const ambient = readRange(raw.light.ambient, 0, 2, "light.ambient", issues);
        if (ambient !== void 0) light.ambient = ambient;
      }
      if (raw.light.shadows !== void 0) {
        const shadows = readEnum(
          raw.light.shadows,
          RENDER_SHADOW_MODES,
          "light.shadows",
          issues
        );
        if (shadows !== void 0) light.shadows = shadows;
      }
      if (Object.keys(light).length > 0) settings.light = light;
    }
  }
  if (raw.tone !== void 0) {
    if (!isRecord2(raw.tone)) {
      issues.push({ path: "tone", message: "expected an object; dropped" });
    } else {
      const tone = {};
      if (raw.tone.exposure !== void 0) {
        const exposure = readRange(raw.tone.exposure, 0.5, 2, "tone.exposure", issues);
        if (exposure !== void 0) tone.exposure = exposure;
      }
      if (raw.tone.mode !== void 0) {
        const mode = readEnum(raw.tone.mode, RENDER_TONE_MODES, "tone.mode", issues);
        if (mode !== void 0) tone.mode = mode;
      }
      if (Object.keys(tone).length > 0) settings.tone = tone;
    }
  }
  return { settings, issues };
}
function resolveRenderSettings(settings, builtInStyle = RENDER_DEFAULTS.style) {
  const cleaned = validateRenderSettings(settings).settings;
  const fallbackStyle = RENDER_STYLES.includes(builtInStyle) ? builtInStyle : RENDER_DEFAULTS.style;
  const style = cleaned.style ?? fallbackStyle;
  const styleDefaults = RENDER_STYLE_DEFAULTS[style];
  return {
    style,
    outline: {
      width: cleaned.outline?.width ?? RENDER_OUTLINE_WIDTH_DEFAULTS[style],
      color: cleaned.outline?.color ?? RENDER_DEFAULTS.outline.color,
      density: cleaned.outline?.density ?? RENDER_DEFAULTS.outline.density,
      colorMode: cleaned.outline?.colorMode ?? RENDER_DEFAULTS.outline.colorMode
    },
    shading: {
      softness: cleaned.shading?.softness ?? styleDefaults.shading.softness,
      depth: cleaned.shading?.depth ?? RENDER_DEFAULTS.shading.depth,
      tint: cleaned.shading?.tint ?? RENDER_DEFAULTS.shading.tint,
      rim: cleaned.shading?.rim ?? RENDER_DEFAULTS.shading.rim,
      type: cleaned.shading?.type ?? styleDefaults.shading.type,
      density: cleaned.shading?.density ?? RENDER_DEFAULTS.shading.density,
      reach: cleaned.shading?.reach ?? RENDER_DEFAULTS.shading.reach,
      colorOverride: cleaned.shading?.colorOverride ?? RENDER_DEFAULTS.shading.colorOverride
    },
    light: {
      direction: cleaned.light?.direction ?? styleDefaults.light.direction,
      height: cleaned.light?.height ?? styleDefaults.light.height,
      color: cleaned.light?.color ?? RENDER_DEFAULTS.light.color,
      strength: cleaned.light?.strength ?? RENDER_DEFAULTS.light.strength,
      ambient: cleaned.light?.ambient ?? RENDER_DEFAULTS.light.ambient,
      shadows: cleaned.light?.shadows ?? styleDefaults.light.shadows
    },
    tone: {
      exposure: cleaned.tone?.exposure ?? RENDER_DEFAULTS.tone.exposure,
      mode: cleaned.tone?.mode ?? styleDefaults.tone.mode
    }
  };
}
var LIGHT_ELEVATION_DEG = 40;
var LIGHT_DIRECTION_ANGLES_DEG = {
  left: -60,
  frontLeft: -30,
  front: 0,
  frontRight: 30,
  right: 60
};
var LIGHT_RADIUS = 3;
var FRONT_RIGHT_LIGHT_POSITION = [1, 2, 2];
function lightDirectionPosition(direction, heightDegrees = LIGHT_ELEVATION_DEG) {
  const height = Number.isFinite(heightDegrees) ? heightDegrees : LIGHT_ELEVATION_DEG;
  if (direction === "frontRight" && height === LIGHT_ELEVATION_DEG) {
    return FRONT_RIGHT_LIGHT_POSITION;
  }
  const elevation = height * Math.PI / 180;
  const horizontal = LIGHT_DIRECTION_ANGLES_DEG[direction] * Math.PI / 180;
  const horizontalRadius = Math.cos(elevation) * LIGHT_RADIUS;
  return [
    horizontalRadius * Math.sin(horizontal),
    Math.sin(elevation) * LIGHT_RADIUS,
    horizontalRadius * Math.cos(horizontal)
  ];
}
function oppositeLightDirection(direction) {
  switch (direction) {
    case "left":
      return "right";
    case "frontLeft":
      return "frontRight";
    case "front":
      return "front";
    case "frontRight":
      return "frontLeft";
    case "right":
      return "left";
  }
}
var POSE_PROBE_LIMITS = { head: 60, hips: 45 };
function parseSetRenderPayload(value, issues) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value;
  if (!Object.prototype.hasOwnProperty.call(record, "render")) return null;
  if (record.render === null) return { render: null };
  if (typeof record.render !== "object" || Array.isArray(record.render)) return null;
  const result = validateRenderSettings(record.render);
  if (issues) issues.push(...result.issues);
  return { render: result.settings };
}
function parseSetPoseProbePayload(value, issues) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value;
  const result = {};
  const fields = [
    { key: "headYaw", limit: POSE_PROBE_LIMITS.head },
    { key: "headPitch", limit: POSE_PROBE_LIMITS.head },
    { key: "headRoll", limit: POSE_PROBE_LIMITS.head },
    { key: "hipsYaw", limit: POSE_PROBE_LIMITS.hips }
  ];
  for (const { key, limit } of fields) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const raw = record[key];
    if (raw === void 0) continue;
    if (raw === null) {
      result[key] = 0;
      continue;
    }
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      issues?.push({ path: key, message: "expected a number; dropped" });
      continue;
    }
    result[key] = Math.min(limit, Math.max(-limit, raw));
  }
  return result;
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

// src/texture.ts
var TEXTURE_QUALITY_VALUES = [
  "auto",
  "high",
  "medium",
  "low"
];
var DEFAULT_TEXTURE_QUALITY = "auto";
var TEXTURE_QUALITY_CAPS = {
  high: 2048,
  medium: 1024,
  low: 512
};
var TEXTURE_QUALITY_FLOOR_CAP = 256;
var TEXTURE_QUALITY_CAP_STEPS = [
  TEXTURE_QUALITY_CAPS.high,
  TEXTURE_QUALITY_CAPS.medium,
  TEXTURE_QUALITY_CAPS.low,
  TEXTURE_QUALITY_FLOOR_CAP
];
var TEXTURE_MIB = 1024 * 1024;
var TEXTURE_BUDGET_BYTES_PER_GIB = 128 * TEXTURE_MIB;
var TEXTURE_BUDGET_MIN_BYTES = 256 * TEXTURE_MIB;
var TEXTURE_BUDGET_MAX_BYTES = 768 * TEXTURE_MIB;
var TEXTURE_BUDGET_DEFAULT_BYTES = 384 * TEXTURE_MIB;
function isTextureQuality(value) {
  return typeof value === "string" && TEXTURE_QUALITY_VALUES.includes(value);
}
function parseTextureQuality(value) {
  if (value === void 0 || value === null) {
    return { quality: DEFAULT_TEXTURE_QUALITY, valid: true, warning: null };
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (isTextureQuality(normalized)) {
      return { quality: normalized, valid: true, warning: null };
    }
  }
  return {
    quality: DEFAULT_TEXTURE_QUALITY,
    valid: false,
    warning: `unknown textureQuality ${JSON.stringify(value)}; using "${DEFAULT_TEXTURE_QUALITY}"`
  };
}
function parseTextureBudgetBytes(value) {
  if (value === void 0 || value === null) {
    return { budgetBytes: null, valid: true, warning: null };
  }
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return { budgetBytes: Math.max(1, Math.floor(value)), valid: true, warning: null };
  }
  return {
    budgetBytes: null,
    valid: false,
    warning: `invalid textureBudgetBytes ${JSON.stringify(value)}; using the device budget`
  };
}
function deviceTextureBudgetBytes(navigatorLike) {
  const nav = globalThis.navigator ;
  const memory = nav?.deviceMemory;
  if (typeof memory === "number" && Number.isFinite(memory) && memory > 0) {
    const raw = Math.round(memory * TEXTURE_BUDGET_BYTES_PER_GIB);
    return Math.min(TEXTURE_BUDGET_MAX_BYTES, Math.max(TEXTURE_BUDGET_MIN_BYTES, raw));
  }
  return TEXTURE_BUDGET_DEFAULT_BYTES;
}
function resolveTextureBudgetBytes(documentBudget, navigatorLike) {
  const parsed = parseTextureBudgetBytes(documentBudget);
  if (parsed.budgetBytes !== null) {
    return { budgetBytes: parsed.budgetBytes, source: "document", warning: null };
  }
  const budget = deviceTextureBudgetBytes();
  const nav = globalThis.navigator ;
  const hasDevice = typeof nav?.deviceMemory === "number" && Number.isFinite(nav.deviceMemory) && nav.deviceMemory > 0;
  return {
    budgetBytes: budget,
    source: hasDevice ? "device" : "default",
    warning: parsed.warning
  };
}
function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return new Uint8Array(input);
}
function readU16BE(bytes, offset) {
  return (bytes[offset] ?? 0) << 8 | (bytes[offset + 1] ?? 0);
}
function readU32BE(bytes, offset) {
  return (bytes[offset] ?? 0) * 16777216 + ((bytes[offset + 1] ?? 0) << 16 | (bytes[offset + 2] ?? 0) << 8 | (bytes[offset + 3] ?? 0));
}
function readU32LE(bytes, offset) {
  return (bytes[offset] ?? 0) | (bytes[offset + 1] ?? 0) << 8 | (bytes[offset + 2] ?? 0) << 16 | (bytes[offset + 3] ?? 0) << 24;
}
function isPng(bytes) {
  return bytes.length >= 24 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10 && bytes[12] === 73 && bytes[13] === 72 && bytes[14] === 68 && bytes[15] === 82;
}
function pngDimensions(input) {
  const bytes = toBytes(input);
  if (!isPng(bytes)) return null;
  const width = readU32BE(bytes, 16);
  const height = readU32BE(bytes, 20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}
function jpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) return null;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 255) {
      offset += 1;
      continue;
    }
    let marker = bytes[offset + 1] ?? 0;
    offset += 2;
    while (marker === 255) {
      marker = bytes[offset] ?? 0;
      offset += 1;
    }
    if (marker === 216 || marker === 217 || marker >= 208 && marker <= 215) continue;
    if (offset + 2 > bytes.length) return null;
    const length = readU16BE(bytes, offset);
    if (length < 2 || offset + length > bytes.length) return null;
    const isSof = marker >= 192 && marker <= 195 || marker >= 197 && marker <= 199 || marker >= 201 && marker <= 203 || marker >= 205 && marker <= 207;
    if (isSof && offset + 7 <= bytes.length) {
      const height = readU16BE(bytes, offset + 3);
      const width = readU16BE(bytes, offset + 5);
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    offset += length;
  }
  return null;
}
function webpDimensions(bytes) {
  if (bytes.length < 30 || bytes[0] !== 82 || bytes[1] !== 73 || bytes[2] !== 70 || bytes[3] !== 70 || bytes[8] !== 87 || bytes[9] !== 69 || bytes[10] !== 66 || bytes[11] !== 80) {
    return null;
  }
  const chunk = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);
  if (chunk === "VP8X") {
    const width = 1 + ((bytes[24] ?? 0) | (bytes[25] ?? 0) << 8 | (bytes[26] ?? 0) << 16);
    const height = 1 + ((bytes[27] ?? 0) | (bytes[28] ?? 0) << 8 | (bytes[29] ?? 0) << 16);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8 " && bytes.length >= 30) {
    if (bytes[23] !== 157 || bytes[24] !== 1 || bytes[25] !== 42) return null;
    const width = (bytes[26] ?? 0) | (bytes[27] ?? 0) << 8;
    const height = (bytes[28] ?? 0) | (bytes[29] ?? 0) << 8;
    const w = width & 16383;
    const h = height & 16383;
    return w > 0 && h > 0 ? { width: w, height: h } : null;
  }
  if (chunk === "VP8L" && bytes.length >= 25) {
    if (bytes[20] !== 47) return null;
    const bits = readU32LE(bytes, 21);
    const width = (bits & 16383) + 1;
    const height = (bits >> 14 & 16383) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}
function gifDimensions(bytes) {
  if (bytes.length < 10 || bytes[0] !== 71 || bytes[1] !== 73 || bytes[2] !== 70 || bytes[3] !== 56) {
    return null;
  }
  const width = (bytes[6] ?? 0) | (bytes[7] ?? 0) << 8;
  const height = (bytes[8] ?? 0) | (bytes[9] ?? 0) << 8;
  return width > 0 && height > 0 ? { width, height } : null;
}
function imageDimensions(input) {
  const bytes = toBytes(input);
  return pngDimensions(bytes) ?? jpegDimensions(bytes) ?? webpDimensions(bytes) ?? gifDimensions(bytes);
}
function mimeFromBytes(bytes) {
  if (isPng(bytes)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    return "image/jpeg";
  }
  if (bytes.length >= 12 && bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70 && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80) {
    return "image/webp";
  }
  return "image/png";
}
function decodeBase64(text) {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}
function dataUriBytes(uri) {
  if (!uri.startsWith("data:")) return null;
  const comma = uri.indexOf(",");
  if (comma < 0) return null;
  const header = uri.slice(0, comma);
  const payload = uri.slice(comma + 1);
  const mime = header.slice(5).split(";")[0] || "image/png";
  if (header.toLowerCase().includes(";base64")) {
    const bytes = decodeBase64(payload);
    return bytes ? { bytes, mimeType: mime } : null;
  }
  try {
    return { bytes: new TextEncoder().encode(decodeURIComponent(payload)), mimeType: mime };
  } catch {
    return null;
  }
}
function asNonNegativeInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}
function parseGlbTextureImages(input) {
  const bytes = toBytes(input);
  if (bytes.length < 20 || bytes[0] !== 103 || bytes[1] !== 108 || bytes[2] !== 84 || bytes[3] !== 70) {
    return [];
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(4, true);
  if (version !== 2) return [];
  const totalLength = Math.min(bytes.length, view.getUint32(8, true));
  let offset = 12;
  let json = null;
  let bin = null;
  while (offset + 8 <= totalLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLength > bytes.length) return [];
    const chunk = bytes.subarray(offset, offset + chunkLength);
    offset += chunkLength;
    if (chunkType === 1313821514 && json === null) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(chunk));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          json = parsed;
        } else {
          return [];
        }
      } catch {
        return [];
      }
    } else if (chunkType === 5130562 && bin === null) {
      bin = chunk;
    }
  }
  if (!json) return [];
  const images = Array.isArray(json.images) ? json.images : [];
  if (images.length === 0) return [];
  const textures = Array.isArray(json.textures) ? json.textures : [];
  const bufferViews = Array.isArray(json.bufferViews) ? json.bufferViews : [];
  const imageBytes = (imageIndex) => {
    const image = images[imageIndex];
    if (!image) return null;
    const bvIndex = asNonNegativeInt(image.bufferView);
    if (bvIndex !== null) {
      const bv = bufferViews[bvIndex];
      if (!bv || !bin) return null;
      if (bv.buffer !== void 0 && bv.buffer !== 0) return null;
      const byteOffset = asNonNegativeInt(bv.byteOffset) ?? 0;
      const byteLength = asNonNegativeInt(bv.byteLength) ?? 0;
      if (byteLength <= 0 || byteOffset + byteLength > bin.length) return null;
      const data = bin.subarray(byteOffset, byteOffset + byteLength);
      return {
        bytes: data,
        mimeType: typeof image.mimeType === "string" && image.mimeType.trim() !== "" ? image.mimeType.trim() : mimeFromBytes(data)
      };
    }
    if (typeof image.uri === "string") {
      return dataUriBytes(image.uri);
    }
    return null;
  };
  const referenced = /* @__PURE__ */ new Map();
  if (textures.length > 0) {
    for (let textureIndex = 0; textureIndex < textures.length; textureIndex += 1) {
      const texture = textures[textureIndex];
      const sourceIndex = asNonNegativeInt(texture?.source);
      if (sourceIndex === null || !images[sourceIndex] || referenced.has(sourceIndex)) continue;
      const image = images[sourceIndex];
      const textureName = typeof texture?.name === "string" && texture.name.trim() !== "" ? texture.name : typeof image.name === "string" && image.name.trim() !== "" ? image.name : `texture_${sourceIndex}`;
      referenced.set(sourceIndex, { name: textureName, textureIndex });
    }
  }
  const info = [];
  for (let imageIndex = 0; imageIndex < images.length; imageIndex += 1) {
    const ref = referenced.get(imageIndex);
    if (textures.length > 0 && !ref) continue;
    const image = images[imageIndex];
    if (!image) continue;
    const raw = imageBytes(imageIndex);
    if (!raw) continue;
    const dims = imageDimensions(raw.bytes);
    if (!dims) continue;
    const name = ref?.name ?? (typeof image.name === "string" && image.name.trim() !== "" ? image.name : `texture_${imageIndex}`);
    const entry = {
      name,
      width: dims.width,
      height: dims.height,
      imageIndex,
      mimeType: typeof image.mimeType === "string" && image.mimeType.trim() !== "" ? image.mimeType.trim() : raw.mimeType
    };
    if (ref) entry.textureIndex = ref.textureIndex;
    info.push(entry);
  }
  return info;
}
function cappedTextureSize(width, height, cap) {
  if (typeof cap !== "number" || !Number.isFinite(cap) || cap <= 0 || width <= 0 || height <= 0) {
    return { width, height };
  }
  const capPixels = Math.max(1, Math.floor(cap));
  const longest = Math.max(width, height);
  if (longest <= capPixels) return { width, height };
  const scale = capPixels / longest;
  return {
    width: Math.max(1, Math.min(capPixels, Math.round(width * scale))),
    height: Math.max(1, Math.min(capPixels, Math.round(height * scale)))
  };
}
function textureMemoryBytes(width, height, cap) {
  const size = cappedTextureSize(width, height, cap);
  const base = size.width * size.height * 4;
  return Math.ceil(base * 4 / 3);
}
function estimateTextureBytes(textures, cap) {
  let total = 0;
  for (const texture of textures) {
    if (texture.width <= 0 || texture.height <= 0) continue;
    total += textureMemoryBytes(texture.width, texture.height, cap);
  }
  return total;
}
function countShrunkTextures(textures, cap) {
  let count = 0;
  for (const texture of textures) {
    if (Math.max(texture.width, texture.height) > cap) count += 1;
  }
  return count;
}
function planTextureQuality(textures, options = {}) {
  const quality = options.quality ?? DEFAULT_TEXTURE_QUALITY;
  const originalEstimatedBytes = estimateTextureBytes(textures);
  let cap;
  let reason;
  if (quality === "auto") {
    const budget = typeof options.budgetBytes === "number" && Number.isFinite(options.budgetBytes) && options.budgetBytes > 0 ? options.budgetBytes : TEXTURE_BUDGET_DEFAULT_BYTES;
    let chosen = null;
    for (const candidate of [
      TEXTURE_QUALITY_CAPS.high,
      TEXTURE_QUALITY_CAPS.medium,
      TEXTURE_QUALITY_CAPS.low
    ]) {
      if (estimateTextureBytes(textures, candidate) <= budget) {
        chosen = candidate;
        break;
      }
    }
    cap = chosen ?? TEXTURE_QUALITY_CAPS.low;
    reason = "auto";
  } else {
    cap = TEXTURE_QUALITY_CAPS[quality];
    reason = "level";
  }
  return {
    quality,
    cap,
    shrunk: countShrunkTextures(textures, cap),
    estimatedBytes: estimateTextureBytes(textures, cap),
    originalEstimatedBytes,
    reason
  };
}
function nextTextureCap(cap) {
  for (const candidate of TEXTURE_QUALITY_CAP_STEPS) {
    if (candidate < cap) return candidate;
  }
  return null;
}
function buildTextureQualityNotice(textures, quality, cap, reason) {
  return {
    quality,
    cap,
    shrunk: countShrunkTextures(textures, cap),
    estimated_bytes: estimateTextureBytes(textures, cap),
    reason
  };
}
var MEMORY_ERROR_PATTERNS = [
  /out[\s_-]*of[\s_-]*memory/i,
  /memory[\s_-]*exhaust/i,
  /\boom\b/i,
  /insufficient\s+(?:graphics|gpu|video|texture|device|system)\s+memory/i,
  /(?:graphics|gpu|video|texture|device)\s+memory\s+(?:is\s+)?(?:low|full|exhausted|insufficient)/i,
  /allocation\s+failed/i,
  /failed\s+to\s+allocate/i,
  /could\s+not\s+allocate/i,
  /context[\s_-]*lost/i,
  /webglcontextlost/i,
  /CONTEXT_LOST_WEBGL/i,
  /WEBGL_lose_context/i,
  /OutOfMemoryError/i,
  /tex(?:Image)?2D/i
];
function errorTexts(error, depth = 0) {
  if (depth > 6 || error === void 0 || error === null) return [];
  const texts = [];
  if (typeof error === "string") {
    texts.push(error);
    return texts;
  }
  if (typeof error === "object") {
    const record = error;
    if (typeof record.name === "string") texts.push(record.name);
    if (typeof record.message === "string") texts.push(record.message);
    if (typeof record.code === "string") texts.push(record.code);
    if (typeof record.code === "number") {
      if (record.code === 1285 || record.code === 37442) texts.push("OUT_OF_MEMORY");
    }
    if (record.cause !== void 0) texts.push(...errorTexts(record.cause, depth + 1));
    if (record.error !== void 0 && record.error !== error) {
      texts.push(...errorTexts(record.error, depth + 1));
    }
  }
  return texts;
}
function isGraphicsMemoryError(error) {
  const texts = errorTexts(error);
  if (texts.length === 0) return false;
  const name = typeof error === "object" && error !== null ? error.name : "";
  if (name === "OutOfMemoryError") return true;
  for (const text of texts) {
    for (const pattern of MEMORY_ERROR_PATTERNS) {
      if (pattern.test(text)) return true;
    }
  }
  return false;
}
function textureErrorText(error) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  const texts = errorTexts(error);
  return texts.length > 0 ? texts.join(": ") : String(error);
}

// src/view.ts
var VIEW_DEFAULTS = {
  body: { center: [0.5, 0.5], scale: 1 },
  face: { center: [0.5, 0.22], scale: 2 }
};
var VIEW_SCALE_LIMITS = { min: 1, max: 4 };
var VIEW_BODY_NAME = "body";
var VIEW_FACE_NAME = "face";
function isRecord3(value) {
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
  if (!isRecord3(raw)) return null;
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
  if (!isRecord3(raw)) {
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
  if (!isRecord3(anchors)) return null;
  for (const key of [VIEW_FACE_NAME, "head"]) {
    const raw = anchors[key];
    if (raw === void 0 || raw === null) continue;
    let preset = null;
    if (Array.isArray(raw) && raw.length >= 2) {
      preset = parseViewPreset({
        center: raw,
        scale: VIEW_DEFAULTS.face.scale
      });
    } else if (isRecord3(raw)) {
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

// src/adapters/vrm/framing.ts
var BODY_FRAME_MARGIN = 1.1;
var FACE_HEAD_HEIGHT_RATIO = 0.15;
var FACE_HEAD_FROM_BONE_SCALE = 1.15;
var FACE_HEAD_MIN_HEIGHT_RATIO = 0.12;
var FACE_HEAD_MAX_HEIGHT_RATIO = 0.22;
var FACE_HEAD_BONE_CENTER_OFFSET = 0.35;
var FACE_HEAD_VIEW_FRACTION = 0.6;
var FACE_HEAD_SCREEN_CENTER_Y = 0.4;
function isRecord4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
function resolveVrmViewInput(view, presets = {}) {
  if (view === null || view === void 0 || view === "") {
    return {
      ok: true,
      name: "body",
      request: { kind: "body" },
      view: clampViewPreset(presets.body ?? VIEW_DEFAULTS.body)
    };
  }
  if (typeof view === "string") {
    const name = view.trim();
    if (name === "" || name === "body") {
      return {
        ok: true,
        name: "body",
        request: { kind: "body" },
        view: clampViewPreset(presets.body ?? VIEW_DEFAULTS.body)
      };
    }
    if (name === "face") {
      return {
        ok: true,
        name: "face",
        request: { kind: "face" },
        view: clampViewPreset(presets.face ?? VIEW_DEFAULTS.face)
      };
    }
    const named = presets[name];
    if (named) {
      const preset2 = clampViewPreset(named);
      return {
        ok: true,
        name,
        request: { kind: "preset", preset: preset2 },
        view: preset2
      };
    }
    return {
      ok: false,
      code: "unknown_view",
      detail: name,
      reason: `unknown view "${name}"`,
      message: `vrm: unknown view "${name}"; keeping the current view`
    };
  }
  if (!isRecord4(view)) {
    return {
      ok: false,
      code: "invalid_view",
      detail: "",
      reason: "view needs center:[x,y] and scale > 0",
      message: "vrm: invalid view; keeping the current view"
    };
  }
  const parsed = resolveViewTarget({}, view);
  if (!parsed) {
    return {
      ok: false,
      code: "invalid_view",
      detail: "",
      reason: "view needs center:[x,y] and scale > 0",
      message: "vrm: invalid view; keeping the current view"
    };
  }
  const preset = clampViewPreset(parsed);
  const body = presets.body ?? VIEW_DEFAULTS.body;
  const face = presets.face ?? VIEW_DEFAULTS.face;
  if (viewsEqual(preset, body) || viewsEqual(preset, VIEW_DEFAULTS.body)) {
    return { ok: true, name: "body", request: { kind: "body" }, view: preset };
  }
  if (viewsEqual(preset, face) || viewsEqual(preset, VIEW_DEFAULTS.face)) {
    return { ok: true, name: "face", request: { kind: "face" }, view: preset };
  }
  return { ok: true, name: null, request: { kind: "preset", preset }, view: preset };
}
function normalizeVrmViewRequest(view) {
  if (view === null || view === void 0 || view === "") return { kind: "body" };
  if (isRecord4(view)) {
    const kind = view.kind;
    if (kind === "body") return { kind: "body" };
    if (kind === "face") return { kind: "face" };
    if (kind === "preset" && isRecord4(view.preset)) {
      const parsed = resolveViewTarget({}, view.preset);
      return parsed ? { kind: "preset", preset: clampViewPreset(parsed) } : null;
    }
    if (view.kind === void 0) {
      const parsed = resolveViewTarget({}, view);
      if (!parsed) return null;
      const preset = clampViewPreset(parsed);
      if (viewsEqual(preset, VIEW_DEFAULTS.body)) return { kind: "body" };
      if (viewsEqual(preset, VIEW_DEFAULTS.face)) return { kind: "face" };
      return { kind: "preset", preset };
    }
    return null;
  }
  if (typeof view === "string") {
    const name = view.trim();
    if (name === "" || name === "body") return { kind: "body" };
    if (name === "face") return { kind: "face" };
  }
  return null;
}
function validHeadPosition(head) {
  return Array.isArray(head) && head.length >= 3 && finiteNumber(head[0]) && finiteNumber(head[1]) && finiteNumber(head[2]);
}
function computeVrmViewFrame(bounds, head, request, fovDeg = 30) {
  const [minX, minY, minZ] = bounds.min;
  const [maxX, maxY, maxZ] = bounds.max;
  if (!finiteNumber(minX) || !finiteNumber(minY) || !finiteNumber(minZ) || !finiteNumber(maxX) || !finiteNumber(maxY) || !finiteNumber(maxZ)) {
    return null;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  const depth = maxZ - minZ;
  if (!(height > 0) || !Number.isFinite(width) || !Number.isFinite(depth)) return null;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const fov = finiteNumber(fovDeg) && fovDeg > 0 && fovDeg < 180 ? fovDeg : 30;
  const tan = Math.tan(fov * Math.PI / 360);
  if (!(tan > 0)) return null;
  if (request.kind === "body") {
    const distance2 = height / 2 * BODY_FRAME_MARGIN / tan;
    if (!Number.isFinite(distance2) || distance2 <= 0) return null;
    return {
      position: [cx, cy, cz + distance2],
      target: [cx, cy, cz]
    };
  }
  if (request.kind === "face") {
    const hasHead = validHeadPosition(head) && head[1] >= minY - height * 0.25 && head[1] <= maxY + height * 0.25;
    let headHeight;
    let headCenterY;
    let targetX2 = cx;
    let targetZ = cz;
    if (hasHead) {
      const span = maxY - head[1];
      const rawHeight = span > 0 ? span * FACE_HEAD_FROM_BONE_SCALE : FACE_HEAD_HEIGHT_RATIO * height;
      headHeight = Math.min(
        FACE_HEAD_MAX_HEIGHT_RATIO * height,
        Math.max(FACE_HEAD_MIN_HEIGHT_RATIO * height, rawHeight)
      );
      headCenterY = Math.min(
        maxY - headHeight / 2,
        head[1] + headHeight * FACE_HEAD_BONE_CENTER_OFFSET
      );
      targetX2 = head[0];
      targetZ = head[2];
    } else {
      headHeight = FACE_HEAD_HEIGHT_RATIO * height;
      headCenterY = maxY - headHeight / 2;
    }
    const visibleHeight = headHeight / FACE_HEAD_VIEW_FRACTION;
    const distance2 = visibleHeight / 2 / tan;
    if (!Number.isFinite(distance2) || distance2 <= 0) return null;
    const targetY2 = headCenterY - (0.5 - FACE_HEAD_SCREEN_CENTER_Y) * visibleHeight;
    return {
      position: [targetX2, targetY2, targetZ + distance2],
      target: [targetX2, targetY2, targetZ]
    };
  }
  const preset = clampViewPreset(request.preset);
  const bodyDistance = height / 2 * BODY_FRAME_MARGIN / tan;
  const distance = bodyDistance / Math.max(1, preset.scale);
  if (!Number.isFinite(distance) || distance <= 0) return null;
  const targetX = minX + Math.min(1, Math.max(0, preset.center[0])) * width;
  const targetY = maxY - Math.min(1, Math.max(0, preset.center[1])) * height;
  return {
    position: [targetX, targetY, cz + distance],
    target: [targetX, targetY, cz]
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
function findSkeletons(root) {
  const found = [];
  const seen = /* @__PURE__ */ new Set();
  walkNodes(root, (node) => {
    const skeleton = node.skeleton;
    if (!skeleton || !Array.isArray(skeleton.bones) || skeleton.bones.length === 0) return;
    if (seen.has(skeleton)) return;
    seen.add(skeleton);
    found.push(skeleton);
  });
  return found;
}
function findSkeleton(root, boneName) {
  const skeletons = findSkeletons(root);
  if (boneName === void 0) return skeletons[0] ?? null;
  for (const skeleton of skeletons) {
    if (skeleton.bones.some(
      (bone) => typeof bone.name === "string" && bone.name === boneName
    )) {
      return skeleton;
    }
  }
  return null;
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
  const bodySkeletons = bodySkeleton === null ? [] : Array.isArray(bodySkeleton) ? bodySkeleton : [bodySkeleton];
  const bodyBones = /* @__PURE__ */ new Map();
  for (const bodySkeletonEntry of bodySkeletons) {
    for (const bone of bodySkeletonEntry.bones) {
      const name = typeof bone.name === "string" ? bone.name : "";
      if (name !== "" && !bodyBones.has(name)) bodyBones.set(name, bone);
    }
  }
  walkNodes(garmentRoot, (node) => {
    const skeleton = node.skeleton;
    const isSkinned = node.isSkinnedMesh === true || skeleton !== void 0 && skeleton !== null;
    if (!isSkinned) return;
    skinnedMeshes += 1;
    if (!skeleton || !Array.isArray(skeleton.bones) || bodySkeletons.length === 0) return;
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

// src/adapters/vrm/manifest.ts
var VRM_VARIANT = "vrm";
function isRecord5(value) {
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
  if (!isRecord5(decoded)) return null;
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
  if (!isRecord5(decoded)) return null;
  const fits = maybeJson2(decoded.fits_body);
  if (!isRecord5(fits)) return null;
  return parseArmatureSignature(fits.armature);
}
function collectAssets(source) {
  const byKey = /* @__PURE__ */ new Map();
  const all = [];
  const list = isRecord5(source) && Array.isArray(source.assets) ? source.assets : [];
  for (const item of list) {
    if (!isRecord5(item)) continue;
    const url = asString(item.url);
    if (!url) continue;
    const flags = isRecord5(item.flags) ? item.flags : {};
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
  const reference = (typeof authored === "string" ? asString(authored) : null) ?? (isRecord5(authored) ? asString(authored.asset_id) ?? asString(authored.asset) ?? asString(authored.url) : null) ?? asString(doc.file) ?? asString(doc.url) ?? asString(doc.src) ?? asString(doc.asset) ?? asString(doc.asset_id) ?? null;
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
  "blink",
  "stances",
  "idleMotions",
  "render"
];
function findAuthoredDocument(source) {
  if (!isRecord5(source)) return { doc: {}, found: false };
  if (AUTHORED_KEYS.some((key) => source[key] !== void 0)) return { doc: source, found: true };
  const nested = maybeJson2(source.manifest);
  if (isRecord5(nested)) return { doc: nested, found: true };
  return { doc: {}, found: false };
}
function collectOutfitStates(raw, issues) {
  const states = /* @__PURE__ */ new Map();
  if (raw === void 0 || raw === null) return states;
  if (!isRecord5(raw)) {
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
    if (!isRecord5(value)) {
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
function noteIssue(issues, code, path, message, severity = "warning") {
  issues.push({ code, severity, path, message });
}
function noteUnknownFields(value, allowed, path, issues) {
  for (const key of Object.keys(value)) {
    if (allowed.includes(key)) continue;
    noteIssue(
      issues,
      "unknown_field",
      path === "" ? key : `${path}.${key}`,
      `unknown field "${key}" is ignored`
    );
  }
}
function parseMorphWeights(value, path, code, issues) {
  if (value === void 0 || value === null) return null;
  if (!isRecord5(value)) {
    noteIssue(issues, code, path, `${path} is not an object; ignored`);
    return null;
  }
  const weights = {};
  for (const [rawName, rawWeight] of Object.entries(value)) {
    const name = rawName.trim();
    if (name === "") continue;
    if (typeof rawWeight !== "number" || !Number.isFinite(rawWeight) || rawWeight < 0) {
      noteIssue(
        issues,
        code,
        `${path}.${name}`,
        `${path}.${name} must be a non-negative number; skipped`
      );
      continue;
    }
    weights[name] = rawWeight;
  }
  return weights;
}
function parseStringField(value, path, code, issues) {
  if (value === void 0 || value === null) return null;
  if (typeof value !== "string" || value.trim() === "") {
    noteIssue(issues, code, path, `${path} must be a non-empty string; ignored`);
    return null;
  }
  return value.trim();
}
var GRADE_FIELDS = [
  "at",
  "preset",
  "morphs",
  "mouth",
  "closesEyes",
  "eyesOpen",
  "closedEyesMaxSeconds",
  "closedEyesWhile"
];
function parseGrades(raw, path, issues) {
  if (!Array.isArray(raw)) {
    noteIssue(issues, "malformed_expressions", path, `${path} is not an array; ignored`);
    return [];
  }
  if (raw.length < 1 || raw.length > 4) {
    noteIssue(
      issues,
      "malformed_expressions",
      path,
      `${path} must have one to four entries; got ${raw.length}`
    );
  }
  const parsed = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index];
    const itemPath = `${path}[${index}]`;
    if (!isRecord5(item)) {
      noteIssue(issues, "malformed_expressions", itemPath, `${itemPath} is not an object; skipped`);
      continue;
    }
    noteUnknownFields(item, GRADE_FIELDS, itemPath, issues);
    const atRaw = item.at;
    if (typeof atRaw !== "number" || !Number.isFinite(atRaw) || atRaw < 0 || atRaw > 1) {
      noteIssue(
        issues,
        "malformed_expressions",
        `${itemPath}.at`,
        `${itemPath}.at must be a number from 0 to 1; grade skipped`
      );
      continue;
    }
    const preset = parseStringField(
      item.preset,
      `${itemPath}.preset`,
      "malformed_expressions",
      issues
    );
    const morphs = parseMorphWeights(item.morphs, `${itemPath}.morphs`, "malformed_expressions", issues) ?? {};
    const mouth = parseMorphWeights(item.mouth, `${itemPath}.mouth`, "malformed_expressions", issues) ?? {};
    let closesEyes = false;
    if (item.closesEyes !== void 0 && item.closesEyes !== null) {
      if (typeof item.closesEyes === "boolean") {
        closesEyes = item.closesEyes;
      } else {
        noteIssue(
          issues,
          "malformed_expressions",
          `${itemPath}.closesEyes`,
          `${itemPath}.closesEyes must be a boolean; using false`
        );
      }
    }
    let eyesOpen = null;
    if (item.eyesOpen !== void 0 && item.eyesOpen !== null) {
      eyesOpen = parseMorphWeights(
        item.eyesOpen,
        `${itemPath}.eyesOpen`,
        "malformed_expressions",
        issues
      );
    }
    let closedEyesMaxSeconds = 5;
    if (item.closedEyesMaxSeconds !== void 0 && item.closedEyesMaxSeconds !== null) {
      if (typeof item.closedEyesMaxSeconds === "number" && Number.isFinite(item.closedEyesMaxSeconds) && item.closedEyesMaxSeconds >= 0) {
        closedEyesMaxSeconds = item.closedEyesMaxSeconds;
      } else {
        noteIssue(
          issues,
          "malformed_expressions",
          `${itemPath}.closedEyesMaxSeconds`,
          `${itemPath}.closedEyesMaxSeconds must be a non-negative finite number; using 5`
        );
      }
    }
    let closedEyesWhile = "speaking";
    if (item.closedEyesWhile !== void 0 && item.closedEyesWhile !== null) {
      if (item.closedEyesWhile === "speaking" || item.closedEyesWhile === "always") {
        closedEyesWhile = item.closedEyesWhile;
      } else {
        noteIssue(
          issues,
          "malformed_expressions",
          `${itemPath}.closedEyesWhile`,
          `${itemPath}.closedEyesWhile must be "speaking" or "always"; using "speaking"`
        );
      }
    }
    parsed.push({
      at: atRaw,
      preset,
      morphs,
      mouth,
      closesEyes,
      eyesOpen,
      closedEyesMaxSeconds,
      closedEyesWhile
    });
  }
  for (let index = 1; index < parsed.length; index += 1) {
    if (parsed[index].at <= parsed[index - 1].at) {
      noteIssue(
        issues,
        "malformed_expressions",
        path,
        `${path} must be strictly ascending by at; sorted ascending`
      );
      break;
    }
  }
  parsed.sort((a, b) => a.at - b.at);
  if (parsed.length > 0 && parsed[0].at !== 0) {
    noteIssue(
      issues,
      "malformed_expressions",
      `${path}[0].at`,
      `${path} must start at at = 0; got ${parsed[0].at}`
    );
  }
  if (parsed.length > 0 && parsed[parsed.length - 1].at >= 1) {
    noteIssue(
      issues,
      "malformed_expressions",
      `${path}[${parsed.length - 1}].at`,
      `${path} must end below at = 1; got ${parsed[parsed.length - 1].at}`
    );
  }
  return parsed;
}
function parseExpressions(raw, issues) {
  const map = /* @__PURE__ */ new Map();
  if (raw === void 0 || raw === null) return map;
  if (!isRecord5(raw)) {
    noteIssue(issues, "malformed_expressions", "expressions", "expressions is not an object; ignored");
    return map;
  }
  const allowed = [
    "preset",
    "morphs",
    "mouth",
    "grades",
    "blink",
    "head",
    "gaze",
    "scaleWithIntensity"
  ];
  for (const [rawKey, rawSpec] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (key === "") continue;
    const path = `expressions.${key}`;
    if (!isRecord5(rawSpec)) {
      noteIssue(issues, "malformed_expressions", path, `${path} is not an object; skipped`);
      continue;
    }
    noteUnknownFields(rawSpec, allowed, path, issues);
    const hasOwn = (field) => Object.prototype.hasOwnProperty.call(rawSpec, field);
    const hasGrades = hasOwn("grades");
    const hasSingle = hasOwn("preset") || hasOwn("morphs") || hasOwn("mouth");
    if (hasGrades && hasSingle) {
      noteIssue(
        issues,
        "malformed_expressions",
        path,
        `${path} declares both the single form (preset/morphs/mouth) and grades; grades used`
      );
    }
    let preset = null;
    let morphs = {};
    let mouth = {};
    let grades;
    if (hasGrades) {
      grades = parseGrades(rawSpec.grades, `${path}.grades`, issues);
    } else {
      preset = parseStringField(
        rawSpec.preset,
        `${path}.preset`,
        "malformed_expressions",
        issues
      );
      morphs = parseMorphWeights(rawSpec.morphs, `${path}.morphs`, "malformed_expressions", issues) ?? {};
      mouth = parseMorphWeights(rawSpec.mouth, `${path}.mouth`, "malformed_expressions", issues) ?? {};
    }
    let blink = "additive";
    if (rawSpec.blink !== void 0 && rawSpec.blink !== null) {
      if (rawSpec.blink === "additive" || rawSpec.blink === "none") {
        blink = rawSpec.blink;
      } else {
        noteIssue(
          issues,
          "malformed_expressions",
          `${path}.blink`,
          `${path}.blink must be "additive" or "none"; using "additive"`
        );
      }
    }
    let head = null;
    if (rawSpec.head !== void 0 && rawSpec.head !== null) {
      if (!isRecord5(rawSpec.head)) {
        noteIssue(
          issues,
          "malformed_expressions",
          `${path}.head`,
          `${path}.head is not an object; ignored`
        );
      } else {
        noteUnknownFields(rawSpec.head, ["pitch", "yaw", "roll"], `${path}.head`, issues);
        const parsedHead = {};
        for (const axis of ["pitch", "yaw", "roll"]) {
          const value = rawSpec.head[axis];
          if (value === void 0 || value === null) continue;
          if (typeof value !== "number" || !Number.isFinite(value)) {
            noteIssue(
              issues,
              "malformed_expressions",
              `${path}.head.${axis}`,
              `${path}.head.${axis} must be a finite number; ignored`
            );
            continue;
          }
          parsedHead[axis] = value;
        }
        head = parsedHead;
      }
    }
    const gaze = parseStringField(rawSpec.gaze, `${path}.gaze`, "malformed_expressions", issues);
    let scaleWithIntensity = !hasGrades;
    if (rawSpec.scaleWithIntensity !== void 0 && rawSpec.scaleWithIntensity !== null) {
      if (typeof rawSpec.scaleWithIntensity === "boolean") {
        scaleWithIntensity = rawSpec.scaleWithIntensity;
      } else {
        noteIssue(
          issues,
          "malformed_expressions",
          `${path}.scaleWithIntensity`,
          `${path}.scaleWithIntensity must be a boolean; using ${scaleWithIntensity}`
        );
      }
    }
    const composed = hasGrades ? (grades?.length ?? 0) > 0 : Object.keys(morphs).length > 0 || Object.keys(mouth).length > 0;
    const base = {
      preset,
      morphs,
      mouth,
      blink,
      head,
      gaze,
      scaleWithIntensity,
      composed
    };
    if (hasGrades) {
      base.grades = grades ?? [];
    }
    map.set(key, base);
  }
  return map;
}
function parseVisemes(raw, issues) {
  const map = /* @__PURE__ */ new Map();
  if (raw === void 0 || raw === null) return map;
  if (!isRecord5(raw)) {
    noteIssue(issues, "malformed_visemes", "visemes", "visemes is not an object; ignored");
    return map;
  }
  const allowed = ["morphs", "preset"];
  for (const [rawKey, rawSpec] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (key === "") continue;
    const path = `visemes.${key}`;
    if (!isRecord5(rawSpec)) {
      noteIssue(issues, "malformed_visemes", path, `${path} is not an object; skipped`);
      continue;
    }
    noteUnknownFields(rawSpec, allowed, path, issues);
    const preset = parseStringField(rawSpec.preset, `${path}.preset`, "malformed_visemes", issues);
    const morphs = parseMorphWeights(rawSpec.morphs, `${path}.morphs`, "malformed_visemes", issues) ?? {};
    map.set(key, { preset, morphs });
  }
  return map;
}
function parseBlink(raw, issues) {
  if (raw === void 0 || raw === null) return null;
  if (!isRecord5(raw)) {
    noteIssue(issues, "malformed_blink", "blink", "blink is not an object; ignored");
    return null;
  }
  noteUnknownFields(raw, ["morphs", "interval", "duration"], "blink", issues);
  let morphs = null;
  if (raw.morphs !== void 0 && raw.morphs !== null) {
    morphs = parseMorphWeights(raw.morphs, "blink.morphs", "malformed_blink", issues);
  }
  let interval = null;
  if (raw.interval !== void 0 && raw.interval !== null) {
    if (Array.isArray(raw.interval) && raw.interval.length === 2 && typeof raw.interval[0] === "number" && typeof raw.interval[1] === "number" && Number.isFinite(raw.interval[0]) && Number.isFinite(raw.interval[1]) && raw.interval[0] >= 0 && raw.interval[1] >= 0 && raw.interval[0] <= raw.interval[1]) {
      interval = [raw.interval[0], raw.interval[1]];
    } else {
      noteIssue(
        issues,
        "malformed_blink",
        "blink.interval",
        "blink.interval must be [min, max] in non-negative seconds with min <= max; ignored"
      );
    }
  }
  let duration = null;
  if (raw.duration !== void 0 && raw.duration !== null) {
    if (typeof raw.duration === "number" && Number.isFinite(raw.duration) && raw.duration > 0) {
      duration = raw.duration;
    } else {
      noteIssue(
        issues,
        "malformed_blink",
        "blink.duration",
        "blink.duration must be a positive number of milliseconds; ignored"
      );
    }
  }
  return { morphs, interval, duration };
}
function collectRender(value, issues) {
  if (value === void 0 || value === null) return null;
  const decoded = maybeJson2(value);
  if (!isRecord5(decoded)) {
    issues.push({
      code: "malformed_render",
      severity: "warning",
      path: "render",
      message: "render is not an object; ignored"
    });
    return null;
  }
  const result = validateRenderSettings(decoded);
  for (const issue of result.issues) {
    issues.push({
      code: "malformed_render",
      severity: "warning",
      path: issue.path === "render" ? "render" : `render.${issue.path}`,
      message: issue.message
    });
  }
  return result.settings;
}
function resolveDefaultState(states) {
  return states.has("default") ? "default" : null;
}
function parseVrmManifest(source, options = {}) {
  const issues = [];
  const decoded = maybeJson2(source);
  const raw = isRecord5(decoded) ? decoded : {};
  const { doc } = findAuthoredDocument(decoded);
  if (!isRecord5(decoded)) {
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
  if (!resolvedSource && isRecord5(decoded)) {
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
  const render = collectRender(doc.render, issues);
  const expressions = parseExpressions(doc.expressions, issues);
  const visemes = parseVisemes(doc.visemes, issues);
  const blink = parseBlink(doc.blink, issues);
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
    render,
    expressions,
    visemes,
    blink,
    issues,
    raw: source
  };
}
function vrmAppearanceRefusal(source) {
  const document = parseAppearanceDocument(source);
  if (document) return documentRenderRefusal(document, VRM_VARIANT);
  const decoded = maybeJson2(source);
  const record = isRecord5(decoded) ? decoded : null;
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
  const record = isRecord5(decoded) ? decoded : null;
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
  firstMinMs;
  firstMaxMs;
  intervalMinMs;
  intervalMaxMs;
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

// src/adapters/vrm/face.ts
var GROUPS = ["eyes", "brows", "mouth"];
var EPSILON = 1e-4;
function clamp012(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
function walkNodes2(root, visit) {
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
function classifyFaceMorph(name, fallback = "eyes") {
  const lower2 = name.toLowerCase();
  if (lower2.includes("eyebrow") || lower2.startsWith("brow") || lower2.includes(" brow")) {
    return "brows";
  }
  if (lower2.includes("mouth")) return "mouth";
  return fallback;
}
function blendGradeWeights(grades, intensity) {
  const count = grades.length;
  const weights = new Array(count).fill(0);
  if (count === 0) return weights;
  const level = clamp012(
    typeof intensity === "number" && Number.isFinite(intensity) ? intensity : 0
  );
  if (count === 1 || level <= (grades[0]?.at ?? 0)) {
    weights[0] = 1;
    return weights;
  }
  const last = grades[count - 1].at;
  if (level >= last) {
    weights[count - 1] = 1;
    return weights;
  }
  for (let index = 0; index < count - 1; index += 1) {
    const lower2 = grades[index].at;
    const upper = grades[index + 1].at;
    if (level <= upper) {
      if (upper <= lower2) {
        weights[index + 1] = 1;
        return weights;
      }
      const t = clamp012((level - lower2) / (upper - lower2));
      weights[index] = 1 - t;
      weights[index + 1] = t;
      return weights;
    }
  }
  weights[count - 1] = 1;
  return weights;
}
function addWeight(target, name, weight) {
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight === 0) return;
  target[name] = (target[name] ?? 0) + weight;
}
function eyesOnlyMap(source) {
  const out = {};
  for (const [name, weight] of Object.entries(source)) addWeight(out, name, weight);
  return out;
}
var VrmFaceChannel = class {
  bindings = /* @__PURE__ */ new Map();
  tracks = {
    eyes: /* @__PURE__ */ new Map(),
    brows: /* @__PURE__ */ new Map(),
    mouth: /* @__PURE__ */ new Map()
  };
  touched = /* @__PURE__ */ new Set();
  lastApplied = /* @__PURE__ */ new Map();
  crossfadeMs = 0;
  mouthYield = 0;
  speakingActive = false;
  gradeState = null;
  visemeMorphs = null;
  visemeWeight = 0;
  blinkMorphs = null;
  blinkWeight = 0;
  constructor(root) {
    if (root) {
      walkNodes2(root, (node) => {
        const dictionary = node.morphTargetDictionary;
        const influences = node.morphTargetInfluences;
        if (!dictionary || typeof dictionary !== "object" || !Array.isArray(influences)) return;
        for (const [name, rawIndex] of Object.entries(dictionary)) {
          if (typeof rawIndex !== "number" || !Number.isInteger(rawIndex)) continue;
          if (rawIndex < 0 || rawIndex >= influences.length) continue;
          let refs = this.bindings.get(name);
          if (!refs) {
            refs = [];
            this.bindings.set(name, refs);
          }
          refs.push({ influences, index: rawIndex });
        }
      });
    }
  }
  /** Does the model carry this morph name on at least one mesh? */
  hasMorph(name) {
    return this.bindings.has(name);
  }
  /** Every morph name the model exposes through its meshes. */
  morphNames() {
    return [...this.bindings.keys()];
  }
  /**
   * Referenced morph names the model does not have, deduplicated in first
   * reference order. The adapter reports each as one load issue.
   */
  missingMorphs(required) {
    const missing = [];
    const seen = /* @__PURE__ */ new Set();
    for (const name of required) {
      if (seen.has(name)) continue;
      seen.add(name);
      if (!this.bindings.has(name)) missing.push(name);
    }
    return missing;
  }
  /**
   * Set the composed expression target groups. The given groups replace the
   * previous target; morphs that disappear fade to zero. Every target is
   * scaled by `intensity` unless `scaleWithIntensity === false`.
   */
  setExpression(weights, options = {}) {
    this.gradeState = null;
    const budget = typeof options.crossfadeMs === "number" && Number.isFinite(options.crossfadeMs) ? Math.max(0, options.crossfadeMs) : 0;
    this.crossfadeMs = budget;
    const intensity = clamp012(
      typeof options.intensity === "number" && Number.isFinite(options.intensity) ? options.intensity : 1
    );
    const factor = options.scaleWithIntensity === false ? 1 : intensity;
    this.setTargets(weights, factor);
  }
  /**
   * Set a graded expression (0.12.0): blends neighbouring grades by
   * `intensity` and applies the closing-eyes rule. `resetRule` resets the
   * per-expression closed-eyes budgets (expression key changed); an intensity
   * change for the same key passes `resetRule: false` to keep the budget.
   */
  setGradedExpression(grades, options = {}) {
    const budget = typeof options.crossfadeMs === "number" && Number.isFinite(options.crossfadeMs) ? Math.max(0, options.crossfadeMs) : 0;
    this.crossfadeMs = budget;
    if (typeof options.speaking === "boolean") this.speakingActive = options.speaking;
    const sorted = [...grades].sort((a, b) => a.at - b.at);
    if (sorted.length === 0) {
      this.gradeState = null;
      this.setTargets({ eyes: {}, brows: {}, mouth: {} }, 1);
      return;
    }
    const intensity = clamp012(
      typeof options.intensity === "number" && Number.isFinite(options.intensity) ? options.intensity : 1
    );
    const reset = options.resetRule === true || this.gradeState === null;
    const elapsedMs = reset ? sorted.map(() => 0) : sorted.map((_, index) => this.gradeState?.elapsedMs[index] ?? 0);
    const spent = reset ? sorted.map(() => false) : sorted.map((_, index) => this.gradeState?.spent[index] ?? false);
    this.gradeState = {
      grades: sorted,
      intensity,
      scaleWithIntensity: options.scaleWithIntensity === true,
      elapsedMs,
      spent
    };
    this.applyGradeTargets();
  }
  /** Alias for `setGradedExpression` (0.12.0). */
  setGrades(grades, options = {}) {
    this.setGradedExpression(grades, options);
  }
  /** Speaking-window state for `closedEyesWhile: "speaking"` (0.12.0). */
  setSpeakingActive(active) {
    const next = active === true;
    if (next === this.speakingActive) return;
    this.speakingActive = next;
    if (this.gradeState) this.applyGradeTargets();
  }
  /** Alias for `setSpeakingActive`. */
  setSpeakingWindow(active) {
    this.setSpeakingActive(active);
  }
  setTargets(weights, factor) {
    const budget = this.crossfadeMs;
    const nextTargets = {
      eyes: /* @__PURE__ */ new Map(),
      brows: /* @__PURE__ */ new Map(),
      mouth: /* @__PURE__ */ new Map()
    };
    for (const group of GROUPS) {
      const source = weights[group] ?? {};
      for (const [name, rawWeight] of Object.entries(source)) {
        if (!this.bindings.has(name)) continue;
        if (typeof rawWeight !== "number" || !Number.isFinite(rawWeight)) continue;
        const target = clamp012(rawWeight * factor);
        nextTargets[group].set(name, target);
        if (target > 0) this.touched.add(name);
      }
    }
    for (const group of GROUPS) {
      const tracks = this.tracks[group];
      const targets = nextTargets[group];
      for (const [name, target] of targets) {
        let track = tracks.get(name);
        if (!track) {
          track = { current: 0, target };
          tracks.set(name, track);
        }
        track.target = target;
        if (budget <= 0) track.current = target;
      }
      for (const [name, track] of tracks) {
        if (targets.has(name)) continue;
        track.target = 0;
        if (budget <= 0) track.current = 0;
      }
    }
  }
  baseGradeGroups(grade) {
    const groups = { eyes: {}, brows: {}, mouth: {} };
    for (const [name, weight] of Object.entries(grade.morphs)) {
      const group = classifyFaceMorph(name, "eyes");
      addWeight(groups[group], name, weight);
    }
    for (const [name, weight] of Object.entries(grade.mouth)) {
      addWeight(groups.mouth, name, weight);
    }
    return groups;
  }
  closedEyesAllowed(index) {
    const state = this.gradeState;
    if (!state) return false;
    const grade = state.grades[index];
    if (!grade || !grade.closesEyes) return true;
    const maxMs = Math.max(0, grade.closedEyesMaxSeconds * 1e3);
    const withinBudget = !state.spent[index] && (state.elapsedMs[index] ?? 0) < maxMs;
    const speakingOk = grade.closedEyesWhile === "always" || this.speakingActive;
    return withinBudget && speakingOk;
  }
  applyGradeTargets() {
    const state = this.gradeState;
    if (!state) return;
    const weights = blendGradeWeights(state.grades, state.intensity);
    const base = state.grades.map((grade) => this.baseGradeGroups(grade));
    const totals = { eyes: {}, brows: {}, mouth: {} };
    for (let index = 0; index < state.grades.length; index += 1) {
      const blend = weights[index] ?? 0;
      if (blend <= 0) continue;
      const grade = state.grades[index];
      const groups = base[index];
      let eyes = groups.eyes;
      if (grade.closesEyes && !this.closedEyesAllowed(index)) {
        if (grade.eyesOpen !== null) {
          eyes = eyesOnlyMap(grade.eyesOpen);
        } else {
          let fallback = null;
          for (let lower2 = index - 1; lower2 >= 0; lower2 -= 1) {
            if (!state.grades[lower2].closesEyes) {
              fallback = base[lower2].eyes;
              break;
            }
          }
          eyes = fallback !== null ? { ...fallback } : {};
        }
      }
      for (const [name, weight] of Object.entries(eyes)) {
        addWeight(totals.eyes, name, weight * blend);
      }
      for (const [name, weight] of Object.entries(groups.brows)) {
        addWeight(totals.brows, name, weight * blend);
      }
      for (const [name, weight] of Object.entries(groups.mouth)) {
        addWeight(totals.mouth, name, weight * blend);
      }
    }
    const factor = state.scaleWithIntensity ? state.intensity : 1;
    this.setTargets(totals, factor);
  }
  advanceGradeRule(dtMs) {
    const state = this.gradeState;
    if (!state) return;
    const weights = blendGradeWeights(state.grades, state.intensity);
    for (let index = 0; index < state.grades.length; index += 1) {
      const grade = state.grades[index];
      if (!grade.closesEyes) continue;
      if (state.spent[index]) continue;
      const maxMs = Math.max(0, grade.closedEyesMaxSeconds * 1e3);
      const speakingOk = grade.closedEyesWhile === "always" || this.speakingActive;
      const shown = speakingOk && (weights[index] ?? 0) > 0 && maxMs > 0 && (state.elapsedMs[index] ?? 0) < maxMs;
      if (!shown) continue;
      const next = (state.elapsedMs[index] ?? 0) + dtMs;
      if (next >= maxMs) {
        state.elapsedMs[index] = maxMs;
        state.spent[index] = true;
      } else {
        state.elapsedMs[index] = next;
      }
    }
  }
  /** Fade the whole expression out (toward zero) within `crossfadeMs`. */
  clearExpression(crossfadeMs = 0) {
    this.setExpression(
      { eyes: {}, brows: {}, mouth: {} },
      { crossfadeMs, scaleWithIntensity: false }
    );
  }
  /** The mouth group's yield factor from an active viseme (0..1). */
  setMouthYield(weight) {
    this.mouthYield = clamp012(weight);
  }
  /** Raw viseme morphs and their current smoothed weight (0..1). */
  setVisemeMorphs(morphs, weight) {
    this.visemeMorphs = morphs;
    this.visemeWeight = clamp012(weight);
    if (morphs && this.visemeWeight > 0) {
      for (const name of Object.keys(morphs)) {
        if (this.bindings.has(name)) this.touched.add(name);
      }
    }
  }
  /** Raw blink morphs (configured from `manifest.blink.morphs`) and weight. */
  setBlinkMorphs(morphs, weight) {
    this.blinkMorphs = morphs;
    this.blinkWeight = clamp012(weight);
    if (morphs && this.blinkWeight > 0) {
      for (const name of Object.keys(morphs)) {
        if (this.bindings.has(name)) this.touched.add(name);
      }
    }
  }
  /** Advance the per-target cross-fades and the graded closing-eyes rule. */
  update(dtMs, options = {}) {
    const dt = typeof dtMs === "number" && Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
    if (typeof options.speaking === "boolean") {
      this.speakingActive = options.speaking;
    }
    if (this.gradeState) {
      this.advanceGradeRule(dt);
      this.applyGradeTargets();
    }
    const budget = this.crossfadeMs;
    const envelope = { attackMs: budget, releaseMs: budget, floor: 0 };
    for (const group of GROUPS) {
      for (const track of this.tracks[group].values()) {
        if (budget <= 0) {
          track.current = track.target;
          continue;
        }
        let next = envelopeStep(track.current, track.target, dt, envelope);
        if (Math.abs(next - track.target) < EPSILON) next = track.target;
        track.current = next;
      }
    }
  }
  /**
   * Write the current applied weights to the model's morph-target influences.
   * `force` rewrites every touched target even when unchanged (needed after the
   * VRM expression manager clears its bound morphs during `vrm.update()`).
   */
  apply(force = false) {
    const contributions = /* @__PURE__ */ new Map();
    const add = (name, value) => {
      if (value === 0 || !this.bindings.has(name)) return;
      contributions.set(name, (contributions.get(name) ?? 0) + value);
    };
    for (const group of GROUPS) {
      for (const [name, track] of this.tracks[group]) {
        const value = group === "mouth" ? track.current * (1 - this.mouthYield) : track.current;
        add(name, value);
      }
    }
    if (this.visemeMorphs && this.visemeWeight > 0) {
      for (const [name, weight] of Object.entries(this.visemeMorphs)) {
        if (typeof weight !== "number" || !Number.isFinite(weight)) continue;
        add(name, weight * this.visemeWeight);
      }
    }
    if (this.blinkMorphs && this.blinkWeight > 0) {
      for (const [name, weight] of Object.entries(this.blinkMorphs)) {
        if (typeof weight !== "number" || !Number.isFinite(weight)) continue;
        add(name, weight * this.blinkWeight);
      }
    }
    for (const name of this.touched) {
      const value = clamp012(contributions.get(name) ?? 0);
      const previous = this.lastApplied.get(name) ?? 0;
      if (!force && Math.abs(value - previous) < 1e-9) continue;
      const refs = this.bindings.get(name);
      if (!refs) continue;
      for (const ref of refs) {
        ref.influences[ref.index] = value;
      }
      this.lastApplied.set(name, value);
    }
  }
  /** Last applied weight of a morph name (0 before any write). */
  getAppliedWeight(name) {
    return this.lastApplied.get(name) ?? 0;
  }
  /** Current cross-fade weight of a target in one group (for diagnostics/tests). */
  getCurrentWeight(group, name) {
    return this.tracks[group].get(name)?.current ?? 0;
  }
  /** Current target weight of a target in one group (for diagnostics/tests). */
  getTargetWeight(group, name) {
    return this.tracks[group].get(name)?.target ?? 0;
  }
  /** Grade blend weights at the current graded intensity (for diagnostics/tests). */
  getGradeBlendWeights() {
    const state = this.gradeState;
    if (!state) return [];
    return blendGradeWeights(state.grades, state.intensity);
  }
  /** True when one grade's closed-eyes budget has been spent this activation. */
  isGradeClosedEyesSpent(index) {
    return this.gradeState?.spent[index] === true;
  }
  /**
   * True while the expression has the eyes closed (0.12.2): a `closesEyes`
   * grade has positive blend weight at the current intensity (from the moment
   * its weight starts rising) and the closing-eyes rule allows its closed eyes
   * to show. False when no closing grade is showing its closed face.
   */
  hasClosedEyes() {
    const state = this.gradeState;
    if (!state) return false;
    const factor = state.scaleWithIntensity ? state.intensity : 1;
    if (factor <= 0) return false;
    const weights = blendGradeWeights(state.grades, state.intensity);
    for (let index = 0; index < state.grades.length; index += 1) {
      const grade = state.grades[index];
      if (!grade.closesEyes) continue;
      if ((weights[index] ?? 0) <= 0) continue;
      if (this.closedEyesAllowed(index)) return true;
    }
    return false;
  }
};

// src/adapters/vrm/motion.ts
function grammarMap(value) {
  if (!value) return /* @__PURE__ */ new Map();
  if (value instanceof Map) return value;
  if (typeof value === "object") {
    return new Map(Object.entries(value));
  }
  return /* @__PURE__ */ new Map();
}
var POSE_PROBE_TIME_CONSTANT_MS = 120;
function zeroPoseProbe() {
  return { headYaw: 0, headPitch: 0, headRoll: 0, hipsYaw: 0 };
}
function clampProbeAngle(value, limit) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(limit, Math.max(-limit, value));
}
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
function clamp013(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
function expressionIntensityOf(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  return clamp013(value);
}
var VrmMotionRig = class {
  expressionManager;
  expressionMap;
  visemeMap;
  expressions;
  visemes;
  blinkSpec;
  face;
  missingMorphs;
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
  usesBlinkMorphs;
  blinkMorphs;
  blinkScheduler;
  envelopeOptions = { attackMs: 0, releaseMs: 0 };
  elapsedSeconds = 0;
  lastDtMs = 0;
  mouthWeight = 0;
  rawVisemeMorphs = null;
  rawVisemeCurrent = 0;
  expressionKey = "neutral";
  activeExpressionPreset = null;
  activeComposed = false;
  expressionIntensity = 1;
  expressionCrossfadeMs = 0;
  lastRuleKey = null;
  speakingActive = false;
  blinkWeight = 0;
  blinkHostEnabled = true;
  expressionBlinkNone = false;
  expressionClosedEyes = false;
  /** Pose probe (0.14.0): target and smoothed applied angles in degrees. */
  poseProbeTarget = zeroPoseProbe();
  poseProbeApplied = zeroPoseProbe();
  constructor(vrm, options = {}) {
    const humanoid = vrm?.humanoid ?? null;
    this.expressionManager = vrm?.expressionManager ?? null;
    this.expressionMap = options.expressionMap ?? {};
    this.visemeMap = options.visemeMap ?? {};
    this.expressions = grammarMap(options.expressions);
    this.visemes = grammarMap(options.visemes);
    this.blinkSpec = options.blink ?? null;
    this.face = options.root ? new VrmFaceChannel(options.root) : null;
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
        idles: [],
        probeBone: bone === "head" || bone === "hips" ? bone : null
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
    trackFor("head");
    trackFor("hips");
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
    for (const spec of this.expressions.values()) {
      addUnique(emotionNames, spec.preset);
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
    for (const spec of this.visemes.values()) {
      addUnique(visemeNames, spec.preset);
    }
    this.visemeNames = visemeNames;
    this.visemeAvailable = visemeNames.map((name) => this.hasExpression(name));
    this.visemeCurrent = visemeNames.map(() => 0);
    visemeNames.forEach((name, index) => this.visemeIndex.set(name, index));
    const required = [];
    for (const spec of this.expressions.values()) {
      required.push(...Object.keys(spec.morphs), ...Object.keys(spec.mouth));
    }
    for (const spec of this.visemes.values()) {
      required.push(...Object.keys(spec.morphs));
    }
    this.blinkMorphs = this.blinkSpec?.morphs ?? null;
    this.usesBlinkMorphs = this.blinkSpec !== null && this.blinkSpec.morphs !== null;
    if (this.blinkMorphs) required.push(...Object.keys(this.blinkMorphs));
    if (this.face) {
      this.missingMorphs = this.face.missingMorphs(required);
    } else {
      this.missingMorphs = [...new Set(required)];
    }
    const hasBlinkMorphTarget = this.blinkMorphs !== null && this.face !== null && Object.keys(this.blinkMorphs).some((name) => this.face.hasMorph(name));
    this.hasBlink = this.usesBlinkMorphs ? hasBlinkMorphTarget : this.expressionManager !== null && typeof this.expressionManager.setValue === "function" && this.hasExpression("blink");
    if (this.hasBlink) {
      const schedulerOptions = { random: options.random };
      if (this.blinkSpec?.interval) {
        schedulerOptions.intervalMs = [
          this.blinkSpec.interval[0] * 1e3,
          this.blinkSpec.interval[1] * 1e3
        ];
      }
      if (typeof this.blinkSpec?.duration === "number") {
        schedulerOptions.durationMs = this.blinkSpec.duration;
      }
      this.blinkScheduler = new BlinkScheduler(schedulerOptions);
    } else {
      this.blinkScheduler = null;
    }
    if (this.expressions.has("neutral")) this.setExpression("neutral", 0, 1);
  }
  /**
   * Advance the rig by `dtMs`: write the rest + idle pose to the normalized
   * bones, smooth and apply the expression weights (scaled by mouth weight),
   * and advance/write the blink weight. Never writes a viseme preset.
   */
  update(dtMs, options = {}) {
    if (typeof options.speaking === "boolean") {
      this.speakingActive = options.speaking;
      this.face?.setSpeakingActive(this.speakingActive);
    }
    const dt = typeof dtMs === "number" && Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
    this.lastDtMs = dt;
    this.elapsedSeconds += dt / 1e3;
    const decay = Math.exp(-(dt / 1e3) / (POSE_PROBE_TIME_CONSTANT_MS / 1e3));
    for (const key of ["headYaw", "headPitch", "headRoll", "hipsYaw"]) {
      const target = this.poseProbeTarget[key];
      const next = target + (this.poseProbeApplied[key] - target) * decay;
      this.poseProbeApplied[key] = Math.abs(next - target) < 1e-4 ? target : next;
    }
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
      let pose = { x: qx, y: qy, z: qz, w: qw };
      if (track.probeBone === "head") {
        pose = multiplyQuaternion(
          pose,
          axisAngleQuaternion("y", this.poseProbeApplied.headYaw * DEG_TO_RAD)
        );
        pose = multiplyQuaternion(
          pose,
          axisAngleQuaternion("x", this.poseProbeApplied.headPitch * DEG_TO_RAD)
        );
        pose = multiplyQuaternion(
          pose,
          axisAngleQuaternion("z", this.poseProbeApplied.headRoll * DEG_TO_RAD)
        );
      } else if (track.probeBone === "hips") {
        pose = multiplyQuaternion(
          pose,
          axisAngleQuaternion("y", this.poseProbeApplied.hipsYaw * DEG_TO_RAD)
        );
      }
      track.node.quaternion?.set?.(pose.x, pose.y, pose.z, pose.w);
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
    this.syncBlinkEnabled();
    this.updateBlink(dt);
    if (this.face) {
      this.face.setMouthYield(this.mouthWeight);
      this.face.setVisemeMorphs(this.rawVisemeMorphs, this.rawVisemeCurrent);
      this.face.setBlinkMorphs(this.usesBlinkMorphs ? this.blinkMorphs : null, this.blinkWeight);
      this.face.update(dt, { speaking: this.speakingActive });
      this.face.apply();
    }
    this.syncBlinkEnabled();
    this.applyExpressionAndBlink();
  }
  /**
   * Re-apply the raw morph-target layer after the VRM's own update (the
   * expression manager clears and reapplies its bound presets there).
   */
  applyFace() {
    this.face?.apply(true);
  }
  /** Reference a raw morph missing from the model at load (deduplicated). */
  getMissingMorphNames() {
    return [...this.missingMorphs];
  }
  syncBlinkEnabled() {
    const closed = this.face !== null && this.face.hasClosedEyes();
    const freshFirstDelay = this.expressionClosedEyes && !closed;
    this.expressionClosedEyes = closed;
    const active = this.blinkHostEnabled && !this.expressionBlinkNone && !closed;
    this.blinkScheduler?.setEnabled(active, { freshFirstDelay });
    if (!active) this.blinkWeight = 0;
  }
  /**
   * Turn the shared blink scheduler on or off (0.6.0). Disabling stops the
   * schedule at once and leaves the face as it is (no blink weight).
   */
  setBlinkEnabled(enabled) {
    this.blinkHostEnabled = enabled === true;
    this.syncBlinkEnabled();
  }
  /** Speaking-window state for the closing-eyes rule (0.12.0). */
  setSpeakingActive(active) {
    this.speakingActive = active === true;
    this.face?.setSpeakingActive(this.speakingActive);
    this.syncBlinkEnabled();
  }
  /** Alias for `setSpeakingActive`. */
  setSpeakingWindow(active) {
    this.setSpeakingActive(active);
  }
  /**
   * Set the pose probe target (0.14.0): additive head and hips rotations in
   * degrees. Absent or `null` fields resolve to 0; values clamp to the head
   * ±60° / hips ±45° limits; an empty action clears to zero at once. The
   * applied angles approach the target in `update()` (120 ms time constant).
   */
  setPoseProbe(action) {
    const record = action && typeof action === "object" && !Array.isArray(action) ? action : null;
    const keys = ["headYaw", "headPitch", "headRoll", "hipsYaw"];
    const hasField = record !== null && keys.some(
      (key) => Object.prototype.hasOwnProperty.call(record, key) && record[key] !== void 0
    );
    if (!hasField) {
      this.poseProbeTarget = zeroPoseProbe();
      this.poseProbeApplied = zeroPoseProbe();
      return;
    }
    const read = (key, limit) => {
      const value = record?.[key];
      return typeof value === "number" ? clampProbeAngle(value, limit) : 0;
    };
    this.poseProbeTarget = {
      headYaw: read("headYaw", POSE_PROBE_LIMITS.head),
      headPitch: read("headPitch", POSE_PROBE_LIMITS.head),
      headRoll: read("headRoll", POSE_PROBE_LIMITS.head),
      hipsYaw: read("hipsYaw", POSE_PROBE_LIMITS.hips)
    };
  }
  /** The applied pose probe in degrees (0.14.0; all 0 when unset). */
  getPoseProbe() {
    return { ...this.poseProbeApplied };
  }
  /**
   * Expression (pose) channel: blend toward `key` within `crossfadeMs`
   * (`<= 0` snaps), at the engine `intensity` (0..1, default 1). A manifest
   * `expressions[key]` entry with raw morphs composes through the face
   * channel, and a `grades` entry blends its neighbouring grades through the
   * face channel; a preset-only entry, `expression_map`, an alias or a plain
   * preset name keeps the 0.4.0 preset path.
   */
  setExpression(key, crossfadeMs, intensity = 1) {
    const requested = typeof key === "string" && key.trim() !== "" ? key : "neutral";
    const level = expressionIntensityOf(intensity);
    const keyChanged = this.lastRuleKey !== requested;
    this.lastRuleKey = requested;
    this.expressionKey = requested;
    this.expressionIntensity = level;
    this.expressionCrossfadeMs = typeof crossfadeMs === "number" && Number.isFinite(crossfadeMs) ? Math.max(0, crossfadeMs) : 0;
    const spec = this.expressions.get(requested) ?? null;
    let targetIndex = -1;
    let targetWeight = 1;
    let presetTargets = null;
    if (spec && Array.isArray(spec.grades)) {
      const grades = spec.grades;
      this.activeComposed = true;
      const gradeWeights = blendGradeWeights(grades, level);
      const factor = spec.scaleWithIntensity ? level : 1;
      presetTargets = this.emotionNames.map(() => 0);
      let dominantPreset = null;
      let dominantWeight = 0;
      for (let index = 0; index < grades.length; index += 1) {
        const grade = grades[index];
        const blend = gradeWeights[index] ?? 0;
        if (grade.preset === null || blend <= 0) continue;
        const presetIndex = this.findEmotionIndex(grade.preset);
        if (presetIndex < 0) continue;
        const weight = Math.min(1, (presetTargets[presetIndex] ?? 0) + blend * factor);
        presetTargets[presetIndex] = weight;
        if (weight > dominantWeight) {
          dominantWeight = weight;
          dominantPreset = this.emotionNames[presetIndex] ?? null;
        }
      }
      this.activeExpressionPreset = dominantPreset;
      this.face?.setGradedExpression(grades, {
        intensity: level,
        scaleWithIntensity: spec.scaleWithIntensity,
        crossfadeMs: this.expressionCrossfadeMs,
        resetRule: keyChanged,
        speaking: this.speakingActive
      });
      this.expressionBlinkNone = spec.blink === "none";
    } else if (spec) {
      if (spec.composed) {
        this.activeComposed = true;
        const presetIndex = spec.preset !== null ? this.findEmotionIndex(spec.preset) : -1;
        targetIndex = presetIndex;
        targetWeight = spec.scaleWithIntensity ? level : 1;
        const weights = { eyes: {}, brows: {}, mouth: {} };
        for (const [name, weight] of Object.entries(spec.morphs)) {
          const group = classifyFaceMorph(name, "eyes");
          weights[group][name] = (weights[group][name] ?? 0) + weight;
        }
        for (const [name, weight] of Object.entries(spec.mouth)) {
          weights.mouth[name] = (weights.mouth[name] ?? 0) + weight;
        }
        this.face?.setExpression(weights, {
          intensity: level,
          scaleWithIntensity: spec.scaleWithIntensity,
          crossfadeMs: this.expressionCrossfadeMs
        });
      } else {
        this.activeComposed = false;
        targetIndex = spec.preset !== null ? this.findEmotionIndex(spec.preset) : -1;
        targetWeight = 1;
        this.face?.clearExpression(this.expressionCrossfadeMs);
      }
      this.expressionBlinkNone = spec.blink === "none";
    } else {
      this.activeComposed = false;
      targetIndex = this.resolveExpressionTarget(requested);
      targetWeight = 1;
      this.face?.clearExpression(this.expressionCrossfadeMs);
      this.expressionBlinkNone = false;
    }
    if (!presetTargets) {
      this.activeExpressionPreset = targetIndex >= 0 ? this.emotionNames[targetIndex] ?? null : null;
    }
    for (let i = 0; i < this.emotionNames.length; i += 1) {
      const target = presetTargets ? presetTargets[i] ?? 0 : i === targetIndex ? targetWeight : 0;
      this.emotionTarget[i] = target;
      if (this.expressionCrossfadeMs <= 0) this.emotionCurrent[i] = target;
    }
    this.syncBlinkEnabled();
  }
  /**
   * Mouth channel: drive `viseme` at `amplitude` (clamped 0..1) with ~40 ms
   * attack / ~120 ms release smoothing; `viseme === null` closes every viseme.
   * Resolution is `visemes[viseme]` (raw morphs and/or a preset), else a legacy
   * `viseme_map` target, else the core's `toVrm1Preset(viseme)`. `sil` with no
   * manifest mapping is silence regardless of amplitude. Never writes an
   * emotion preset.
   */
  setSpeaking(viseme, amplitude) {
    let targetIndex = -1;
    let rawTarget = 0;
    let resolution = {
      targetIndex: -1,
      rawMorphs: null
    };
    if (viseme !== null && viseme !== void 0) {
      resolution = this.resolveViseme(viseme);
      targetIndex = resolution.targetIndex;
    }
    const amplitudeValue = typeof amplitude === "number" && Number.isFinite(amplitude) ? Math.min(1, Math.max(0, amplitude)) : 0;
    const weight = targetIndex >= 0 || resolution.rawMorphs !== null ? amplitudeValue : 0;
    if (viseme !== null && viseme !== void 0 && amplitudeValue > 0) {
      this.speakingActive = true;
    }
    if (resolution.rawMorphs !== null) {
      this.rawVisemeMorphs = resolution.rawMorphs;
      rawTarget = weight;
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
    let nextRaw = envelopeStep(this.rawVisemeCurrent, rawTarget, dt, MOUTH_ENVELOPE);
    if (Math.abs(nextRaw - rawTarget) < 1e-4) nextRaw = rawTarget;
    else if (nextRaw < 1e-4 && rawTarget === 0) nextRaw = 0;
    this.rawVisemeCurrent = nextRaw;
    if (nextRaw === 0 && resolution.rawMorphs === null) this.rawVisemeMorphs = null;
    if (nextRaw > mouthWeight) mouthWeight = nextRaw;
    this.mouthWeight = mouthWeight;
    if (this.face) {
      this.face.setSpeakingActive(this.speakingActive);
      this.syncBlinkEnabled();
      this.face.setMouthYield(this.mouthWeight);
      this.face.setVisemeMorphs(this.rawVisemeMorphs, this.rawVisemeCurrent);
      this.face.setBlinkMorphs(this.usesBlinkMorphs ? this.blinkMorphs : null, this.blinkWeight);
      this.face.apply();
    }
    const manager = this.expressionManager;
    if (!manager || typeof manager.setValue !== "function") return;
    for (let i = 0; i < this.visemeNames.length; i += 1) {
      if (this.visemeAvailable[i] !== true) continue;
      const name = this.visemeNames[i];
      if (!name) continue;
      const applied = clamp013(this.visemeCurrent[i] ?? 0);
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
  /** The last intensity passed to `setExpression` (0..1). */
  getExpressionIntensity() {
    return this.expressionIntensity;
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
      blink: this.hasBlink,
      poseProbe: { ...this.poseProbeApplied }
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
  resolveViseme(viseme) {
    if (typeof viseme !== "string") return { targetIndex: -1, rawMorphs: null };
    const spec = this.visemes.get(viseme);
    if (spec) {
      const targetIndex = spec.preset !== null ? this.findVisemeIndex(spec.preset) : -1;
      const rawMorphs = Object.keys(spec.morphs).length > 0 ? spec.morphs : null;
      return { targetIndex, rawMorphs };
    }
    if (Object.prototype.hasOwnProperty.call(this.visemeMap, viseme)) {
      const mapped = this.visemeMap[viseme];
      if (typeof mapped === "string" && mapped.trim() !== "") {
        const mappedIndex = this.findVisemeIndex(mapped.trim());
        if (mappedIndex >= 0) return { targetIndex: mappedIndex, rawMorphs: null };
      }
    }
    if (viseme === "sil") return { targetIndex: -1, rawMorphs: null };
    return {
      targetIndex: this.findVisemeIndex(toVrm1Preset(viseme)),
      rawMorphs: null
    };
  }
  updateBlink(dtMs) {
    if (!this.hasBlink || !this.blinkScheduler) {
      this.blinkWeight = 0;
      return;
    }
    const documentLike = globalThis.document;
    const hidden = documentLike?.hidden === true || documentLike?.visibilityState === "hidden";
    try {
      this.blinkWeight = clamp013(this.blinkScheduler.update(dtMs, { hidden }).weight);
    } catch {
      this.blinkWeight = 0;
    }
  }
  applyExpressionAndBlink() {
    const manager = this.expressionManager;
    if (!manager || typeof manager.setValue !== "function") return;
    const scale = this.activeComposed ? 1 : 1 - 0.5 * this.mouthWeight;
    for (let i = 0; i < this.emotionNames.length; i += 1) {
      if (this.emotionAvailable[i] !== true) continue;
      const name = this.emotionNames[i];
      if (!name) continue;
      const applied = clamp013((this.emotionCurrent[i] ?? 0) * scale);
      try {
        manager.setValue(name, applied);
      } catch {
      }
    }
    if (this.hasBlink && !this.usesBlinkMorphs) {
      try {
        manager.setValue("blink", clamp013(this.blinkWeight));
      } catch {
      }
    }
  }
};

// src/adapters/vrm/outline.ts
var OUTLINE_PIXELS_PER_WIDTH = 5;
function outlinePixelWidth(width) {
  if (!Number.isFinite(width) || width <= 0) return 0;
  return Math.min(1, width) * OUTLINE_PIXELS_PER_WIDTH;
}
var VRM_OUTLINE_FLAG = "__vrmOutline";
var VrmOutlineManager = class {
  three;
  entries = [];
  materials = [];
  resolutionUniform = null;
  resolutionWidth = 1;
  resolutionHeight = 1;
  constructor(three) {
    this.three = three;
  }
  /** Number of outline meshes currently attached (for diagnostics/tests). */
  get count() {
    return this.entries.length;
  }
  setResolution(width, height) {
    const nextWidth = Number.isFinite(width) && width > 0 ? width : 1;
    const nextHeight = Number.isFinite(height) && height > 0 ? height : 1;
    this.resolutionWidth = nextWidth;
    this.resolutionHeight = nextHeight;
    const vector = this.resolutionUniform?.value;
    if (vector && typeof vector.set === "function") {
      vector.set(nextWidth, nextHeight);
    }
  }
  /**
   * Rebuild outlines under `root`: one child per eligible mesh. Clears any
   * previous outlines first; with `pixelWidth <= 0` or `density <= 0` only
   * clears. Meshes may resolve distinct model colours (0.9.0).
   */
  apply(root, options, eligible) {
    this.clear();
    if (!root || options.pixelWidth <= 0) return;
    const density = Number.isFinite(options.density) ? Math.min(1, Math.max(0, options.density)) : 1;
    if (density <= 0) return;
    const three = this.three;
    if (typeof three.Mesh !== "function" || typeof three.MeshBasicMaterial !== "function") {
      return;
    }
    const meshes = [];
    root.traverse?.((object) => {
      const candidate = object;
      if (candidate.userData?.[VRM_OUTLINE_FLAG] === true) return;
      if (candidate.isMesh === true && eligible(candidate)) meshes.push(candidate);
    });
    if (meshes.length === 0) return;
    const widthUniform = { value: options.pixelWidth };
    const resolutionUniform = {
      value: new three.Vector2(this.resolutionWidth, this.resolutionHeight)
    };
    this.resolutionUniform = resolutionUniform;
    const byKey = /* @__PURE__ */ new Map();
    const materialFor = (color) => {
      const key = `${color}|${density}`;
      const existing = byKey.get(key);
      if (existing) return existing;
      const material = new three.MeshBasicMaterial({
        color,
        side: three.BackSide,
        transparent: density < 1,
        opacity: density,
        depthWrite: density >= 1,
        fog: false,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1
      });
      material.name = "vrm-outline";
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uOutlineWidthPx = widthUniform;
        shader.uniforms.uOutlineResolution = resolutionUniform;
        shader.vertexShader = shader.vertexShader.replace(
          "#include <common>",
          "#include <common>\nuniform float uOutlineWidthPx;\nuniform vec2 uOutlineResolution;"
        ).replace(
          "#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )",
          "#if 1"
        ).replace(
          "#include <project_vertex>",
          `#include <project_vertex>
	vec2 vrmOutlineNormal = transformedNormal.xy;
	float vrmOutlineLen = length( vrmOutlineNormal );
	if ( vrmOutlineLen > 0.00001 ) {
		vrmOutlineNormal /= vrmOutlineLen;
		gl_Position.xy += vrmOutlineNormal * uOutlineWidthPx * 2.0 / uOutlineResolution * gl_Position.w;
	}
	gl_Position.z += 0.0005 * gl_Position.w;`
        );
      };
      material.customProgramCacheKey = () => "vrm-outline-px";
      byKey.set(key, material);
      this.materials.push(material);
      return material;
    };
    for (const mesh of meshes) {
      const resolved = options.colorFor?.(mesh);
      const color = typeof resolved === "string" && resolved !== "" ? resolved : options.color;
      const outlineMesh = this.createOutlineMesh(mesh, materialFor(color));
      if (!outlineMesh) continue;
      mesh.add(outlineMesh);
      this.entries.push({ mesh: outlineMesh });
    }
  }
  /** Remove every outline mesh and dispose its material (geometry is shared). */
  clear() {
    for (const entry of this.entries) {
      const parent = entry.mesh.parent;
      try {
        parent?.remove(entry.mesh);
      } catch {
      }
    }
    this.entries = [];
    for (const material of this.materials) {
      try {
        material.dispose();
      } catch {
      }
    }
    this.materials = [];
    this.resolutionUniform = null;
  }
  dispose() {
    this.clear();
  }
  createOutlineMesh(mesh, material) {
    return createHullMesh(this.three, mesh, material);
  }
};
function createHullMesh(three, mesh, material) {
  const geometry = mesh.geometry;
  if (!geometry) return null;
  let outline;
  const skinned = mesh;
  if (skinned.isSkinnedMesh === true && typeof three.SkinnedMesh === "function") {
    const created = new three.SkinnedMesh(geometry, material);
    created.skeleton = skinned.skeleton;
    if (created.bindMatrix && skinned.bindMatrix) created.bindMatrix.copy(skinned.bindMatrix);
    if (created.bindMatrixInverse && skinned.bindMatrixInverse) {
      created.bindMatrixInverse.copy(skinned.bindMatrixInverse);
    }
    if (skinned.bindMode !== void 0) created.bindMode = skinned.bindMode;
    if (skinned.morphTargetInfluences) {
      created.morphTargetInfluences = skinned.morphTargetInfluences;
    }
    if (skinned.morphTargetDictionary) {
      created.morphTargetDictionary = skinned.morphTargetDictionary;
    }
    outline = created;
  } else {
    outline = new three.Mesh(geometry, material);
  }
  outline.name = "";
  outline.userData[VRM_OUTLINE_FLAG] = true;
  if (typeof mesh.frustumCulled === "boolean") outline.frustumCulled = mesh.frustumCulled;
  outline.castShadow = false;
  outline.receiveShadow = false;
  return outline;
}

// src/adapters/vrm/render.ts
var VRM_MATERIAL_RULES = {
  skin: { kind: "skin", outline: true, shadeScale: 0.85, rimScale: 0.7 },
  face: { kind: "face", outline: false, shadeScale: 0.8, rimScale: 0.7 },
  hair: { kind: "hair", outline: true, shadeScale: 0.9, rimScale: 1 },
  eyes: { kind: "eyes", outline: false, shadeScale: 0.25, rimScale: 0 },
  cloth: { kind: "cloth", outline: true, shadeScale: 1, rimScale: 0.8 },
  other: { kind: "other", outline: false, shadeScale: 0.4, rimScale: 0.3 }
};
var TOON_OUTLINE_DERIVE_SCALE = 0.04;
function lower(value) {
  return typeof value === "string" ? value.toLowerCase() : "";
}
function includesAny(text, tokens) {
  if (text === "") return false;
  for (const token of tokens) {
    if (text.includes(token)) return true;
  }
  return false;
}
var EYE_TOKENS = ["eye", "brow", "lash", "nose"];
var CLOTH_TOKENS = [
  "cloth",
  "dress",
  "shirt",
  "jacket",
  "skirt",
  "bottom",
  "bra",
  "panties",
  "shorts",
  "socks",
  "shoes",
  "glove",
  "bag",
  "accessory",
  "garment",
  "outfit"
];
var OTHER_TOKENS = ["tooth", "teeth", "tongue", "mouth"];
function classifyVrmMaterial(materialName, nodeName) {
  const mat = lower(materialName);
  const node = lower(nodeName);
  if (mat.includes("face")) return "face";
  if (mat.includes("skin")) return "skin";
  if (mat.includes("hair")) return "hair";
  if (includesAny(mat, EYE_TOKENS)) return "eyes";
  if (includesAny(mat, CLOTH_TOKENS)) return "cloth";
  if (includesAny(mat, OTHER_TOKENS)) return "other";
  if (node.includes("hair")) return "hair";
  if (includesAny(node, EYE_TOKENS)) return "eyes";
  if (includesAny(node, CLOTH_TOKENS)) return "cloth";
  if (node.includes("face")) return "face";
  if (node.includes("skin") || node === "body" || node.startsWith("body_")) {
    return "skin";
  }
  if (includesAny(node, OTHER_TOKENS)) return "other";
  return "other";
}
function colorClone(value, THREE) {
  const source = value;
  if (source && typeof source.clone === "function") {
    try {
      return source.clone();
    } catch {
    }
  }
  return typeof THREE.Color === "function" ? new THREE.Color(16777215) : null;
}
function clamp014(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
function toonToonyFactor(softness) {
  const soft = Math.min(1, Math.max(0, Number.isFinite(softness) ? softness : 0));
  return (1 - Math.pow(soft, 3)) * 0.985;
}
var MTOON_AMBIENT_LIT = "reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );";
var MTOON_AMBIENT_SHADE = "reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.shadeColor );";
var MTOON_DIRECT_MIX = "mix( material.shadeColor, material.diffuseColor, shading )";
var MTOON_SHADE_UNIFORM_DECL = "uniform vec3 shadeColorFactor;";
var MTOON_DENSITY_UNIFORM_DECL = "uniform vec3 shadeColorFactor;\nuniform float uShadingDensity;\nuniform float uShadowBoundary;\nuniform float uShadowSpan;";
var MTOON_SHADING_LINEARSTEP = "shading = linearstep( -1.0 + shadingToonyFactor, 1.0 - shadingToonyFactor, shading );";
var MTOON_SHADING_SMOOTHSTEP = "float vrmShadowU = shading * 0.5 + 0.5;\n  shading = smoothstep( uShadowBoundary - 0.5 * uShadowSpan, uShadowBoundary + 0.5 * uShadowSpan, vrmShadowU );";
function patchMToonAmbient(material) {
  const shader = material;
  if (typeof shader.fragmentShader !== "string") return;
  if (!shader.fragmentShader.includes(MTOON_AMBIENT_LIT)) return;
  shader.fragmentShader = shader.fragmentShader.split(MTOON_AMBIENT_LIT).join(MTOON_AMBIENT_SHADE);
  material.needsUpdate = true;
}
function patchAnimeMToon(material, density, boundary, span) {
  if (typeof material.fragmentShader !== "string") return;
  let shader = material.fragmentShader;
  if (!shader.includes("uniform float uShadowSpan;")) {
    if (!shader.includes(MTOON_SHADE_UNIFORM_DECL)) return;
    shader = shader.replace(MTOON_SHADE_UNIFORM_DECL, MTOON_DENSITY_UNIFORM_DECL);
  }
  if (shader.includes(MTOON_AMBIENT_LIT)) {
    shader = shader.replace(
      MTOON_AMBIENT_LIT,
      "vec3 vrmAnimeAmbient = mix( material.diffuseColor, material.shadeColor, uShadingDensity );\n  reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( vrmAnimeAmbient );"
    );
  }
  if (shader.includes(MTOON_DIRECT_MIX)) {
    shader = shader.replace(
      MTOON_DIRECT_MIX,
      // Density 1 keeps the authored direct shading (and its cast-shadow
      // factor); density 0 is exactly lit. The inner endpoints were swapped
      // in 0.9.0, which cancelled the direct shade and hid cast shadows.
      "mix( mix( material.diffuseColor, material.shadeColor, uShadingDensity ), material.diffuseColor, shading )"
    );
  }
  if (shader.includes(MTOON_SHADING_LINEARSTEP)) {
    shader = shader.replace(MTOON_SHADING_LINEARSTEP, MTOON_SHADING_SMOOTHSTEP);
  }
  material.fragmentShader = shader;
  if (material.uniforms && typeof material.uniforms === "object") {
    material.uniforms.uShadingDensity = { value: density };
    material.uniforms.uShadowBoundary = { value: boundary };
    material.uniforms.uShadowSpan = { value: span };
  }
  material.needsUpdate = true;
}
function buildToonParameters(original, kind, settings, THREE) {
  const rule = VRM_MATERIAL_RULES[kind];
  const alwaysLit = kind === "eyes";
  const baseColor = original.color && typeof original.color.clone === "function" ? original.color.clone() : new THREE.Color(16777215);
  const tintColor = settings.shading.colorOverride ?? settings.shading.tint;
  const tint = typeof THREE.Color === "function" ? new THREE.Color(tintColor) : baseColor.clone();
  const depth = Math.min(1, Math.max(0, settings.shading.depth * rule.shadeScale));
  const shadeColor = alwaysLit ? baseColor.clone() : typeof THREE.Color === "function" ? new THREE.Color(16777215).lerp(tint, depth).multiplyScalar(1 - 0.55 * depth).multiply(baseColor) : baseColor.clone();
  const rimStrength = alwaysLit ? 0 : Math.min(1, Math.max(0, settings.shading.rim * rule.rimScale));
  const rimColor = typeof THREE.Color === "function" ? new THREE.Color(settings.light.color).multiplyScalar(rimStrength * 0.35) : void 0;
  const map = original.map ?? null;
  return {
    name: typeof original.name === "string" ? original.name : "",
    color: baseColor,
    map,
    normalMap: original.normalMap ?? null,
    normalScale: original.normalScale && typeof original.normalScale.clone === "function" ? original.normalScale.clone() : new THREE.Vector2(1, 1),
    emissive: original.emissive && typeof original.emissive.clone === "function" ? original.emissive.clone() : new THREE.Color(0),
    emissiveIntensity: typeof original.emissiveIntensity === "number" ? original.emissiveIntensity : 1,
    emissiveMap: original.emissiveMap ?? null,
    shadeColorFactor: shadeColor,
    shadeMultiplyTexture: map,
    shadingShiftFactor: -0.35,
    shadingToonyFactor: toonToonyFactor(settings.shading.softness),
    giEqualizationFactor: 0.9,
    parametricRimColorFactor: rimColor,
    rimLightingMixFactor: 0,
    parametricRimFresnelPowerFactor: 4,
    parametricRimLiftFactor: 0,
    outlineWidthMode: "none",
    transparent: original.transparent === true,
    opacity: typeof original.opacity === "number" ? original.opacity : 1,
    alphaTest: typeof original.alphaTest === "number" ? original.alphaTest : 0,
    depthWrite: original.depthWrite !== false,
    depthTest: original.depthTest !== false,
    side: original.side ?? THREE.FrontSide,
    blending: original.blending ?? THREE.NormalBlending,
    vertexColors: original.vertexColors === true,
    ignoreVertexColor: original.vertexColors !== true,
    fog: false
  };
}
function buildPbrParameters(original, THREE) {
  return {
    name: typeof original.name === "string" ? original.name : "",
    color: original.color && typeof original.color.clone === "function" ? original.color.clone() : new THREE.Color(16777215),
    map: original.map ?? null,
    normalMap: original.normalMap ?? null,
    normalScale: original.normalScale && typeof original.normalScale.clone === "function" ? original.normalScale.clone() : new THREE.Vector2(1, 1),
    emissive: original.emissive && typeof original.emissive.clone === "function" ? original.emissive.clone() : new THREE.Color(0),
    emissiveIntensity: typeof original.emissiveIntensity === "number" ? original.emissiveIntensity : 1,
    emissiveMap: original.emissiveMap ?? null,
    roughness: 1,
    metalness: 0,
    transparent: original.transparent === true,
    opacity: typeof original.opacity === "number" ? original.opacity : 1,
    alphaTest: typeof original.alphaTest === "number" ? original.alphaTest : 0,
    depthWrite: original.depthWrite !== false,
    depthTest: original.depthTest !== false,
    side: original.side ?? THREE.FrontSide,
    blending: original.blending ?? THREE.NormalBlending,
    vertexColors: original.vertexColors === true,
    fog: false
  };
}
function copyParamsOnto(target, original, kind, settings, THREE) {
  const params = buildToonParameters(original, kind, settings, THREE);
  const assign = (key, value) => {
    try {
      target[key] = value;
    } catch {
    }
  };
  assign("shadeColorFactor", params.shadeColorFactor);
  assign("shadeMultiplyTexture", params.shadeMultiplyTexture);
  assign("shadingShiftFactor", params.shadingShiftFactor);
  assign("shadingToonyFactor", params.shadingToonyFactor);
  assign("giEqualizationFactor", params.giEqualizationFactor);
  assign("parametricRimColorFactor", params.parametricRimColorFactor);
  assign("rimLightingMixFactor", params.rimLightingMixFactor);
  assign("parametricRimFresnelPowerFactor", params.parametricRimFresnelPowerFactor);
  assign("parametricRimLiftFactor", params.parametricRimLiftFactor);
  assign("outlineWidthMode", "none");
  target.needsUpdate = true;
}
function isMaterialArray(value) {
  return Array.isArray(value);
}
function isOutlineMaterial(material) {
  const source = material;
  if (!source) return false;
  if (source.isOutline === true) return true;
  return typeof source.name === "string" && source.name.endsWith(" (Outline)");
}
function splitMToonPair(original) {
  if (!isMaterialArray(original)) {
    return { surface: original, outline: null, array: false };
  }
  if (original.length === 0) return null;
  const outlineIndex = original.findIndex((material) => isOutlineMaterial(material));
  if (outlineIndex >= 0) {
    const surfaceIndex = original.findIndex((_, index) => index !== outlineIndex);
    if (surfaceIndex >= 0) {
      return {
        surface: original[surfaceIndex],
        outline: original[outlineIndex],
        array: true
      };
    }
  }
  return null;
}
function materialHasMToon(material) {
  const list = isMaterialArray(material) ? material : [material];
  return list.some((item) => item?.isMToonMaterial === true);
}
function derivedOutlineColorHex(material, THREE) {
  const partColor = material?.color;
  if (!partColor || typeof partColor.clone !== "function" || typeof THREE.Color !== "function") {
    return void 0;
  }
  try {
    const color = new THREE.Color(partColor).multiplyScalar(TOON_OUTLINE_DERIVE_SCALE);
    return `#${color.getHexString()}`;
  } catch {
    return void 0;
  }
}
var VrmRenderApplier = class {
  three;
  mtoonCtor;
  outline;
  warn;
  warnedRoots = /* @__PURE__ */ new WeakSet();
  entries = /* @__PURE__ */ new Map();
  root = null;
  constructor(three, mtoonCtor, options = {}) {
    this.three = three;
    this.mtoonCtor = mtoonCtor;
    this.outline = new VrmOutlineManager(three);
    const warn = options.warn;
    this.warn = typeof warn === "function" ? warn : (message) => {
      const consoleLike = globalThis.console;
      if (consoleLike && typeof consoleLike.warn === "function") {
        consoleLike.warn(message);
      }
    };
  }
  /** Current number of attached outline meshes (diagnostics/tests). */
  get outlineCount() {
    return this.outline.count;
  }
  setResolution(width, height) {
    this.outline.setResolution(width, height);
  }
  /**
   * Apply resolved settings to `root`. Soft restores originals (or builds PBR
   * from MToon core properties); Toon converts every mesh (garments included
   * when attached under the root) and adds stage outlines; Anime uses the
   * file's MToon materials as authored and falls back to Toon if none exist.
   */
  apply(root, settings, resolution) {
    this.outline.setResolution(resolution.width, resolution.height);
    if (this.root !== root) {
      this.restoreAll();
      this.root = root;
    }
    if (!root) {
      this.outline.clear();
      return;
    }
    const meshes = this.collectMeshes(root);
    const meshSet = new Set(meshes);
    for (const [mesh, entry] of [...this.entries]) {
      if (!meshSet.has(mesh)) {
        this.restoreEntry(mesh, entry);
        this.entries.delete(mesh);
      }
    }
    for (const mesh of meshes) {
      if (!this.entries.has(mesh)) {
        this.entries.set(mesh, {
          original: mesh.material,
          derived: null,
          originalCastShadow: mesh.castShadow === true,
          originalReceiveShadow: mesh.receiveShadow === true,
          outlineMesh: null,
          outlineMaterial: null
        });
      }
      const kind = this.meshKind(mesh);
      try {
        mesh.castShadow = kind !== "eyes";
        mesh.receiveShadow = true;
      } catch {
      }
    }
    if (settings.style === "pbr") {
      this.outline.clear();
      for (const mesh of meshes) {
        const entry = this.entries.get(mesh);
        this.clearEntryOutline(entry);
        const next = this.derivePbr(entry.original);
        this.assignDerived(mesh, entry, next);
      }
      return;
    }
    let effectiveStyle = settings.style;
    if (settings.style === "anime") {
      const hasMToon = meshes.some((mesh) => {
        const entry = this.entries.get(mesh);
        return entry ? materialHasMToon(entry.original) : false;
      });
      if (!hasMToon) {
        effectiveStyle = "toon";
        if (!this.warnedRoots.has(root)) {
          this.warnedRoots.add(root);
          this.warn(
            "vrm: Anime style needs toon materials in the model; falling back to Toon"
          );
        }
      }
    }
    for (const mesh of meshes) {
      const entry = this.entries.get(mesh);
      this.clearEntryOutline(entry);
      if (effectiveStyle === "anime") {
        const anime = this.deriveAnime(entry.original, mesh.name, settings);
        this.assignDerived(mesh, entry, anime.surface);
        if (anime.outline) this.attachEntryOutline(mesh, entry, anime.outline);
      } else {
        const next = this.deriveToon(entry.original, mesh.name, settings);
        this.assignDerived(mesh, entry, next);
      }
    }
    const pixelWidth = outlinePixelWidth(settings.outline.width);
    if (effectiveStyle === "toon" && pixelWidth > 0 && settings.outline.density > 0) {
      this.outline.apply(
        root,
        {
          color: settings.outline.color,
          pixelWidth,
          density: settings.outline.density,
          colorFor: settings.outline.colorMode === "model" ? (mesh) => {
            const material = mesh.material;
            if (isMaterialArray(material)) return void 0;
            return derivedOutlineColorHex(
              material,
              this.three
            );
          } : void 0
        },
        (mesh) => this.isOutlineEligible(mesh)
      );
    } else {
      this.outline.clear();
    }
  }
  /** Restore every mesh's original material and remove all outlines. */
  clear() {
    this.restoreAll();
    this.outline.clear();
    this.root = null;
  }
  dispose() {
    this.clear();
    this.outline.dispose();
  }
  collectMeshes(root) {
    const meshes = [];
    root.traverse?.((object) => {
      const candidate = object;
      if (candidate.userData?.[VRM_OUTLINE_FLAG] === true) return;
      if (candidate.isMesh === true) meshes.push(candidate);
    });
    return meshes;
  }
  isOutlineEligible(mesh) {
    const material = mesh.material;
    if (!material || isMaterialArray(material)) return false;
    const source = material;
    if (source.transparent === true) return false;
    if (typeof source.opacity === "number" && source.opacity < 1) return false;
    if (typeof source.alphaTest === "number" && source.alphaTest > 0) return false;
    const kind = classifyVrmMaterial(source.name, mesh.name);
    return VRM_MATERIAL_RULES[kind].outline;
  }
  meshKind(mesh) {
    const entry = this.entries.get(mesh);
    const material = entry ? entry.original : mesh.material;
    const list = isMaterialArray(material) ? material : [material];
    const surface = list.find((item) => !isOutlineMaterial(item)) ?? list[0];
    return classifyVrmMaterial(surface?.name, mesh.name);
  }
  clearEntryOutline(entry) {
    const outlineMesh = entry.outlineMesh;
    if (outlineMesh) {
      try {
        outlineMesh.parent?.remove(outlineMesh);
      } catch {
      }
    }
    if (entry.outlineMaterial && entry.outlineMaterial !== entry.original) {
      this.disposeMaterial(entry.outlineMaterial);
    }
    entry.outlineMesh = null;
    entry.outlineMaterial = null;
  }
  attachEntryOutline(mesh, entry, material) {
    const overlay = createHullMesh(this.three, mesh, material);
    if (!overlay) {
      this.disposeMaterial(material);
      return;
    }
    try {
      mesh.add(overlay);
    } catch {
      this.disposeMaterial(material);
      return;
    }
    entry.outlineMesh = overlay;
    entry.outlineMaterial = material;
  }
  assignDerived(mesh, entry, next) {
    const resolved = next ?? entry.original;
    if (entry.derived && entry.derived !== entry.original && entry.derived !== resolved) {
      this.disposeMaterial(entry.derived);
    }
    if (resolved === entry.original) {
      entry.derived = null;
    } else {
      entry.derived = resolved;
    }
    try {
      mesh.material = resolved;
    } catch {
    }
  }
  derivePbr(original) {
    const pair = splitMToonPair(original);
    if (pair) {
      const surface = pair.surface;
      if (surface.isMToonMaterial === true) {
        const material = this.makePbr(surface);
        return material ?? original;
      }
      if (pair.array) return original;
    }
    if (isMaterialArray(original)) {
      let changed = false;
      const mapped = original.map((material) => {
        const source2 = material;
        if (source2.isMToonMaterial === true) {
          const pbr = this.makePbr(source2);
          if (pbr) {
            changed = true;
            return pbr;
          }
        }
        return material;
      });
      return changed ? mapped : original;
    }
    const source = original;
    if (source.isMToonMaterial === true) {
      const material = this.makePbr(source);
      return material ?? original;
    }
    return original;
  }
  makePbr(source) {
    const Ctor = this.three.MeshStandardMaterial;
    if (typeof Ctor !== "function") return null;
    const params = buildPbrParameters(source, this.three);
    return new Ctor(params);
  }
  deriveToon(original, nodeName, settings) {
    const pair = splitMToonPair(original);
    if (pair && pair.array) {
      return this.convertOne(pair.surface, nodeName, settings);
    }
    if (isMaterialArray(original)) {
      return original.map((material) => this.convertOne(material, nodeName, settings));
    }
    return this.convertOne(original, nodeName, settings);
  }
  deriveAnime(original, nodeName, settings) {
    const list = isMaterialArray(original) ? original : [original];
    const hasMToonSurface = list.some(
      (item) => !isOutlineMaterial(item) && item.isMToonMaterial === true
    );
    if (!isMaterialArray(original) && !isOutlineMaterial(original)) {
      const source = original;
      return {
        surface: source.isMToonMaterial === true ? this.convertMToonAnime(source, nodeName, settings) : this.convertOne(original, nodeName, settings),
        outline: null
      };
    }
    const surfaces = [];
    let outlineSource = null;
    let surfaceName;
    for (const item of list) {
      const source = item;
      if (isOutlineMaterial(item)) {
        if (outlineSource === null) outlineSource = source;
        continue;
      }
      if (surfaceName === void 0 && typeof source.name === "string") {
        surfaceName = source.name;
      }
      surfaces.push(
        source.isMToonMaterial === true ? this.convertMToonAnime(source, nodeName, settings) : this.convertOne(item, nodeName, settings)
      );
    }
    if (surfaces.length === 0) {
      const first = list[0];
      return { surface: this.convertOne(first, nodeName, settings), outline: null };
    }
    let outline = null;
    if (hasMToonSurface && outlineSource && typeof outlineSource.clone === "function") {
      const outlineClone = outlineSource.clone();
      this.applyAnimeOutline(
        outlineClone,
        outlineSource,
        surfaceName,
        nodeName,
        settings
      );
      outline = outlineClone;
    }
    return {
      surface: surfaces.length === 1 ? surfaces[0] : surfaces,
      outline
    };
  }
  convertOne(original, nodeName, settings) {
    const source = original;
    const kind = classifyVrmMaterial(source.name, nodeName);
    if (source.isMToonMaterial === true && typeof source.clone === "function") {
      const cloned = source.clone();
      copyParamsOnto(cloned, source, kind, settings, this.three);
      const material2 = cloned;
      patchMToonAmbient(material2);
      return material2;
    }
    if (!this.mtoonCtor) return original;
    const params = buildToonParameters(source, kind, settings, this.three);
    const material = new this.mtoonCtor(params);
    patchMToonAmbient(material);
    return material;
  }
  convertMToonAnime(original, nodeName, settings) {
    if (typeof original.clone !== "function") return original;
    const cloned = original.clone();
    const kind = classifyVrmMaterial(original.name, nodeName);
    const rule = RENDER_SHADOW_TYPE_RULES[settings.shading.type];
    const authoredShift = typeof original.shadingShiftFactor === "number" && Number.isFinite(original.shadingShiftFactor) ? original.shadingShiftFactor : typeof cloned.shadingShiftFactor === "number" && Number.isFinite(cloned.shadingShiftFactor) ? cloned.shadingShiftFactor : 0;
    const reach = typeof settings.shading.reach === "number" && Number.isFinite(settings.shading.reach) ? settings.shading.reach : 1;
    cloned.shadingShiftFactor = authoredShift * reach * (rule.reachScale ?? 1);
    if (kind === "eyes") {
      const lit = colorClone(cloned.color ?? original.color, this.three);
      cloned.shadeColorFactor = lit ?? void 0;
      cloned.shadeMultiplyTexture = cloned.map ?? original.map ?? cloned.shadeMultiplyTexture ?? null;
      cloned.parametricRimColorFactor = typeof this.three.Color === "function" ? new this.three.Color(0, 0, 0) : void 0;
      cloned.needsUpdate = true;
      return cloned;
    }
    if (typeof settings.shading.colorOverride === "string") {
      if (typeof this.three.Color === "function") {
        cloned.shadeColorFactor = new this.three.Color(settings.shading.colorOverride);
      }
    }
    const rimScale = clamp014(settings.shading.rim);
    const baseRim = original.parametricRimColorFactor;
    if (baseRim && typeof baseRim.clone === "function") {
      cloned.parametricRimColorFactor = baseRim.clone().multiplyScalar(rimScale);
    } else if (typeof this.three.Color === "function") {
      cloned.parametricRimColorFactor = new this.three.Color(0, 0, 0);
    }
    const effectiveDensity = rule.noShadow ? 0 : clamp014(settings.shading.density);
    patchAnimeMToon(cloned, effectiveDensity, rule.boundary, rule.span);
    cloned.needsUpdate = true;
    return cloned;
  }
  applyAnimeOutline(outlineClone, outlineSource, surfaceName, nodeName, settings) {
    const kind = classifyVrmMaterial(surfaceName, nodeName);
    const allowOutline = VRM_MATERIAL_RULES[kind].outline;
    if (!allowOutline) {
      outlineClone.visible = false;
      outlineClone.opacity = 0;
      outlineClone.outlineWidthFactor = 0;
      outlineClone.needsUpdate = true;
      return;
    }
    const width = settings.outline.width;
    if (!Number.isFinite(width) || width <= 0) {
      outlineClone.visible = false;
      outlineClone.opacity = 0;
      outlineClone.outlineWidthFactor = 0;
      outlineClone.needsUpdate = true;
      return;
    }
    const neutral = 0.5;
    const authoredWidth = typeof outlineSource.outlineWidthFactor === "number" && Number.isFinite(outlineSource.outlineWidthFactor) ? outlineSource.outlineWidthFactor : typeof outlineClone.outlineWidthFactor === "number" ? outlineClone.outlineWidthFactor : 0;
    const widthFactor = authoredWidth * (width / neutral);
    outlineClone.outlineWidthFactor = widthFactor;
    if (authoredWidth <= 0 || !Number.isFinite(widthFactor) || widthFactor <= 0) {
      outlineClone.visible = false;
    }
    const density = clamp014(settings.outline.density);
    const baseOpacity = typeof outlineSource.opacity === "number" && Number.isFinite(outlineSource.opacity) ? outlineSource.opacity : 1;
    outlineClone.opacity = baseOpacity * density;
    if (density < 1) {
      outlineClone.transparent = true;
      outlineClone.depthWrite = false;
    }
    if (density <= 0) {
      outlineClone.visible = false;
    }
    if (settings.outline.colorMode === "fixed" && typeof this.three.Color === "function") {
      outlineClone.outlineColorFactor = new this.three.Color(settings.outline.color);
    }
    outlineClone.needsUpdate = true;
  }
  restoreAll() {
    for (const [mesh, entry] of this.entries) {
      this.restoreEntry(mesh, entry);
    }
    this.entries.clear();
  }
  restoreEntry(mesh, entry) {
    this.clearEntryOutline(entry);
    try {
      mesh.material = entry.original;
    } catch {
    }
    try {
      mesh.castShadow = entry.originalCastShadow;
      mesh.receiveShadow = entry.originalReceiveShadow;
    } catch {
    }
    if (entry.derived && entry.derived !== entry.original) {
      this.disposeMaterial(entry.derived);
    }
    entry.derived = null;
  }
  disposeMaterial(material) {
    const list = isMaterialArray(material) ? material : [material];
    for (const item of list) {
      try {
        item?.dispose?.();
      } catch {
      }
    }
  }
};

// src/adapters/vrm/texture.ts
var TEXTURE_CAP_PLUGIN_NAME = "AVATAR_STAGE_TEXTURE_CAP";
function toUint8Array(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return null;
}
function decodeDataUri(uri) {
  if (!uri.startsWith("data:")) return null;
  const comma = uri.indexOf(",");
  if (comma < 0) return null;
  const header = uri.slice(0, comma);
  const payload = uri.slice(comma + 1);
  const mime = header.slice(5).split(";")[0] || "image/png";
  if (header.toLowerCase().includes(";base64")) {
    try {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return { bytes, mimeType: mime };
    } catch {
      return null;
    }
  }
  try {
    return { bytes: new TextEncoder().encode(decodeURIComponent(payload)), mimeType: mime };
  } catch {
    return null;
  }
}
function mimeFromUri(uri) {
  if (!uri) return "image/png";
  if (uri.startsWith("data:")) {
    const mime = uri.slice(5).split(/[;,]/)[0];
    return mime && mime.startsWith("image/") ? mime : "image/png";
  }
  const path = uri.toLowerCase().split(/[?#]/)[0] ?? "";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  if (path.endsWith(".webp")) return "image/webp";
  if (path.endsWith(".gif")) return "image/gif";
  if (path.endsWith(".ktx2")) return "image/ktx2";
  return "image/png";
}
function numberOrUndefined(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function mapFilter(three, value, fallback) {
  const constants = three;
  const pick = (name, fallbackValue) => {
    const constant = constants[name];
    return typeof constant === "number" ? constant : fallbackValue;
  };
  switch (value) {
    case 9728:
      return pick("NearestFilter", fallback);
    case 9729:
      return pick("LinearFilter", fallback);
    case 9984:
      return pick("NearestMipmapNearestFilter", fallback);
    case 9985:
      return pick("LinearMipmapNearestFilter", fallback);
    case 9986:
      return pick("NearestMipmapLinearFilter", fallback);
    case 9987:
      return pick("LinearMipmapLinearFilter", fallback);
    default:
      return fallback;
  }
}
function mapWrap(three, value, fallback) {
  const constants = three;
  const pick = (name, fallbackValue) => {
    const constant = constants[name];
    return typeof constant === "number" ? constant : fallbackValue;
  };
  switch (value) {
    case 33071:
      return pick("ClampToEdgeWrapping", fallback);
    case 33648:
      return pick("MirroredRepeatWrapping", fallback);
    case 10497:
      return pick("RepeatWrapping", fallback);
    default:
      return fallback;
  }
}
function createTextureCapPlugin(three, parser, options) {
  const cap = typeof options.cap === "number" && Number.isFinite(options.cap) && options.cap > 0 ? Math.floor(options.cap) : 0;
  const bitmapCache = /* @__PURE__ */ new Map();
  const loadBytes = async (sourceDef) => {
    if (typeof sourceDef.bufferView === "number") {
      const bufferView = await parser.getDependency("bufferView", sourceDef.bufferView);
      const bytes = toUint8Array(bufferView);
      if (!bytes) return null;
      const mime = typeof sourceDef.mimeType === "string" && sourceDef.mimeType.trim() !== "" ? sourceDef.mimeType.trim() : mimeFromUri(typeof sourceDef.uri === "string" ? sourceDef.uri : void 0);
      return { bytes, mimeType: mime };
    }
    if (typeof sourceDef.uri === "string") {
      const data = decodeDataUri(sourceDef.uri);
      if (data) return data;
      if (/^data:/i.test(sourceDef.uri)) return null;
      if (typeof fetch !== "function") return null;
      let url = sourceDef.uri;
      const basePath = parser.options?.path;
      if (basePath && !/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith("/")) {
        url = basePath + url;
      }
      try {
        const response = await fetch(url);
        if (!response.ok) return null;
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { bytes, mimeType: mimeFromUri(sourceDef.uri) };
      } catch {
        return null;
      }
    }
    return null;
  };
  const resizedBitmapFor = (sourceIndex, targetWidth, targetHeight, bytes, mimeType) => {
    const cached = bitmapCache.get(sourceIndex);
    if (cached) return cached;
    const promise = (async () => {
      const blob = new Blob([new Uint8Array(bytes).buffer], { type: mimeType });
      const optionsForBitmap = {
        resizeWidth: targetWidth,
        resizeHeight: targetHeight,
        resizeQuality: "high",
        premultiplyAlpha: "none",
        colorSpaceConversion: "none"
      };
      return await createImageBitmap(blob, optionsForBitmap);
    })();
    bitmapCache.set(sourceIndex, promise);
    promise.catch(() => {
      if (bitmapCache.get(sourceIndex) === promise) bitmapCache.delete(sourceIndex);
    });
    return promise;
  };
  return {
    name: TEXTURE_CAP_PLUGIN_NAME,
    loadTexture(textureIndex) {
      const json = parser.json;
      const textures = Array.isArray(json.textures) ? json.textures : [];
      const images = Array.isArray(json.images) ? json.images : [];
      const textureDef = textures[textureIndex];
      if (!textureDef) return null;
      const sourceIndex = numberOrUndefined(textureDef.source);
      if (sourceIndex === void 0 || sourceIndex < 0) return null;
      const sourceDef = images[sourceIndex];
      if (!sourceDef) return null;
      const mimeType = typeof sourceDef.mimeType === "string" && sourceDef.mimeType.trim() !== "" ? sourceDef.mimeType.trim() : mimeFromUri(typeof sourceDef.uri === "string" ? sourceDef.uri : void 0);
      if (mimeType === "image/ktx2") return null;
      if (cap <= 0) return null;
      if (typeof createImageBitmap !== "function") return null;
      const delegate = () => {
        return Promise.resolve(parser.loadTexture(textureIndex));
      };
      return (async () => {
        const raw = await loadBytes(sourceDef);
        if (!raw) return delegate();
        const dims = imageDimensions(raw.bytes);
        if (!dims) return delegate();
        const target = cappedTextureSize(dims.width, dims.height, cap);
        if (target.width === dims.width && target.height === dims.height) {
          return delegate();
        }
        const bitmap = await resizedBitmapFor(
          sourceIndex,
          target.width,
          target.height,
          raw.bytes,
          raw.mimeType
        );
        const texture = new three.Texture(bitmap);
        texture.flipY = false;
        const textureName = typeof textureDef.name === "string" && textureDef.name.trim() !== "" ? textureDef.name : typeof sourceDef.name === "string" && sourceDef.name.trim() !== "" ? sourceDef.name : typeof sourceDef.uri === "string" && !sourceDef.uri.startsWith("data:image/") ? sourceDef.uri : "";
        texture.name = textureName;
        const sampler = numberOrUndefined(textureDef.sampler) !== void 0 ? json.samplers?.[numberOrUndefined(textureDef.sampler)] : void 0;
        const constants = three;
        const numberConst = (name, fallback) => {
          const constant = constants[name];
          return typeof constant === "number" ? constant : fallback;
        };
        const linearFilter = numberConst("LinearFilter", 1006);
        const linearMipmapLinearFilter = numberConst("LinearMipmapLinearFilter", 1008);
        const nearestFilter = numberConst("NearestFilter", 1003);
        const repeatWrapping = numberConst("RepeatWrapping", 1e3);
        texture.magFilter = mapFilter(three, sampler?.magFilter, linearFilter);
        texture.minFilter = mapFilter(three, sampler?.minFilter, linearMipmapLinearFilter);
        texture.wrapS = mapWrap(three, sampler?.wrapS, repeatWrapping);
        texture.wrapT = mapWrap(three, sampler?.wrapT, repeatWrapping);
        texture.generateMipmaps = texture.minFilter !== nearestFilter && texture.minFilter !== linearFilter;
        if (sourceDef.extras && typeof sourceDef.extras === "object") {
          try {
            Object.assign(texture.userData, sourceDef.extras);
          } catch {
          }
        }
        texture.userData.mimeType = mimeType;
        texture.needsUpdate = true;
        try {
          parser.associations?.set?.(texture, { textures: textureIndex });
        } catch {
        }
        return texture;
      })();
    }
  };
}
function collectVrmTextures(root) {
  if (!root) return [];
  const nodes = /* @__PURE__ */ new Set();
  const textures = /* @__PURE__ */ new Set();
  const result = [];
  const visitNode = (node) => {
    if (!node || typeof node !== "object" || nodes.has(node)) return;
    nodes.add(node);
    const record = node;
    if (Array.isArray(record.children)) {
      for (const child of record.children) visitNode(child);
    }
    if (record.material === void 0 || record.material === null) return;
    const materials = Array.isArray(record.material) ? record.material : [record.material];
    for (const material of materials) {
      if (!material || typeof material !== "object") continue;
      for (const value of Object.values(material)) {
        if (!value || typeof value !== "object") continue;
        const candidate = value;
        if (candidate.isTexture !== true) continue;
        if (textures.has(candidate)) continue;
        textures.add(candidate);
        const image = candidate.image ?? candidate.source?.data;
        if (!image) continue;
        const width = typeof image.width === "number" && image.width > 0 ? image.width : typeof image.naturalWidth === "number" && image.naturalWidth > 0 ? image.naturalWidth : 0;
        const height = typeof image.height === "number" && image.height > 0 ? image.height : typeof image.naturalHeight === "number" && image.naturalHeight > 0 ? image.naturalHeight : 0;
        if (width <= 0 || height <= 0) continue;
        const name = typeof candidate.name === "string" && candidate.name !== "" ? candidate.name : typeof image.name === "string" ? image.name : "";
        result.push({ name, width, height });
      }
    }
  };
  const traverse = (node) => {
    if (!node || typeof node !== "object") return;
    const record = node;
    if (typeof record.traverse === "function") {
      record.traverse((child) => visitNode(child));
      return;
    }
    visitNode(node);
  };
  traverse(root);
  return result;
}

// src/adapters/vrm/runtime.ts
var VRM_SHADOW_MAP_SIZE = 1024;
var VRM_SHADOW_BIAS = -5e-4;
var VRM_SHADOW_NORMAL_BIAS = 0.02;
function modelHasToonMaterials(root) {
  if (!root) return false;
  const seen = /* @__PURE__ */ new Set();
  let found = false;
  const hasToon = (node) => {
    const raw = node.material;
    if (!raw) return false;
    const materials = Array.isArray(raw) ? raw : [raw];
    return materials.some((material) => material?.isMToonMaterial === true);
  };
  const visit = (node) => {
    if (found || seen.has(node)) return;
    seen.add(node);
    if (hasToon(node)) {
      found = true;
      return;
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child) visit(child);
        if (found) return;
      }
      return;
    }
    if (typeof node.traverse === "function") {
      try {
        node.traverse((child) => {
          if (child && child !== node) visit(child);
        });
      } catch {
      }
    }
  };
  visit(root);
  return found;
}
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
  if (typeof options.textureCap === "number" && Number.isFinite(options.textureCap) && options.textureCap > 0) {
    const cap = Math.floor(options.textureCap);
    loader.register(
      ((parser) => createTextureCapPlugin(THREE, parser, {
        cap
      }))
    );
  }
  let gltf;
  const fetchBytes = options.fetchBytes;
  if (options.buffer !== void 0) {
    try {
      gltf = await loader.parseAsync(options.buffer, "");
    } catch (cause) {
      throw new VrmRuntimeLoadError(`failed to load the model: ${url}`, { cause });
    }
  } else if (typeof fetchBytes === "function") {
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
    textures: collectVrmTextures(root),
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
var defaultVrmModelLoader = (url, format, options) => loadVrmModel(url, format, options);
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
function threeNumericConstant(three, name) {
  if (!three || typeof three !== "object") return void 0;
  try {
    const value = three[name];
    return typeof value === "number" ? value : void 0;
  } catch {
    return void 0;
  }
}
function fitDirectionalShadowCamera(lightPosition, bounds) {
  const fallback = {
    left: -1.5,
    right: 1.5,
    top: 1.5,
    bottom: -1.5,
    near: 0.1,
    far: 10
  };
  if (!bounds) return fallback;
  const [lx, ly, lz] = lightPosition;
  const [minX, minY, minZ] = bounds.min;
  const [maxX, maxY, maxZ] = bounds.max;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  const half = 0.5 * Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  const lightLength = Math.hypot(lx, ly, lz);
  if (!(half > 0) || !(lightLength > 0) || ![cx, cy, cz, half, lightLength].every((value) => Number.isFinite(value))) {
    return fallback;
  }
  const axisX = -lx / lightLength;
  const axisY = -ly / lightLength;
  const axisZ = -lz / lightLength;
  const centerAlong = cx * axisX + cy * axisY + cz * axisZ;
  const perpX = cx - centerAlong * axisX;
  const perpY = cy - centerAlong * axisY;
  const perpZ = cz - centerAlong * axisZ;
  const offset = Math.hypot(perpX, perpY, perpZ);
  const radius = Math.max(0.25, (half + offset) * 1.05);
  const distance = (cx - lx) * axisX + (cy - ly) * axisY + (cz - lz) * axisZ;
  const near = Math.max(0.1, distance - half - 0.5);
  const far = Math.max(near + 0.5, distance + half + 0.5);
  return { left: -radius, right: radius, top: radius, bottom: -radius, near, far };
}
function threeFunction(three, name) {
  if (!three || typeof three !== "object") return false;
  try {
    return typeof three[name] === "function";
  } catch {
    return false;
  }
}
function toneMappingValue(three, mode) {
  switch (mode) {
    case "neutral":
      return threeNumericConstant(three, "NeutralToneMapping") ?? 7;
    case "agx":
      return threeNumericConstant(three, "AgXToneMapping") ?? 6;
    case "aces":
      return threeNumericConstant(three, "ACESFilmicToneMapping") ?? 4;
    case "none":
    default:
      return threeNumericConstant(three, "NoToneMapping") ?? 0;
  }
}
function setLightColor(light, hex) {
  if (!light) return;
  const raw = light.color;
  if (raw && typeof raw === "object") {
    const color = raw;
    try {
      if (typeof color.set === "function") color.set(hex);
      else if (typeof color.setHex === "function") color.setHex(parseInt(hex.slice(1), 16));
    } catch {
    }
    return;
  }
  light.color = parseInt(hex.slice(1), 16);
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
  let mtoonCtor = null;
  let renderer = null;
  let scene = null;
  let camera = null;
  let ambientLight = null;
  let keyLight = null;
  let fillLight = null;
  let renderApplier = null;
  let desiredRender = resolveRenderSettings(null);
  let renderDirty = true;
  let desiredView = { kind: "body" };
  let headBone = null;
  let attached = null;
  let lastWidth = 0;
  let lastHeight = 0;
  let graphicsErrorHandler = null;
  let warningHandler = null;
  let contextLostNotified = false;
  const notifyWarning = (message) => {
    if (disposed) return;
    const handler = warningHandler;
    if (!handler) return;
    try {
      handler(message);
    } catch {
    }
  };
  const notifyGraphicsError = (error) => {
    if (disposed) return;
    const handler = graphicsErrorHandler;
    if (!handler) return;
    try {
      handler(error);
    } catch {
    }
  };
  const onContextLost = (event) => {
    try {
      const prevent = event?.preventDefault;
      if (typeof prevent === "function") prevent.call(event);
    } catch {
    }
    if (contextLostNotified) return;
    contextLostNotified = true;
    notifyGraphicsError(new Error("WebGL context lost"));
  };
  const onContextRestored = () => {
    contextLostNotified = false;
  };
  try {
    canvas.addEventListener?.("webglcontextlost", onContextLost);
    canvas.addEventListener?.("webglcontextrestored", onContextRestored);
  } catch {
  }
  const checkGraphicsHealth = () => {
    const gl = context;
    if (!gl) return;
    try {
      if (typeof gl.isContextLost === "function" && gl.isContextLost()) {
        throw new Error("WebGL context lost");
      }
      if (typeof gl.getError === "function") {
        const error = gl.getError();
        if (error === 1285) throw new Error("WebGL OUT_OF_MEMORY");
        if (error === 37442) throw new Error("WebGL CONTEXT_LOST_WEBGL");
      }
    } catch (error) {
      if (isGraphicsMemoryError(error)) throw error;
    }
  };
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
        const createdAmbient = new THREE.AmbientLight(16777215, 1.6);
        nextScene.add(createdAmbient);
        const key = new THREE.DirectionalLight(16777215, 1.4);
        key.position?.set?.(1, 2, 2);
        nextScene.add(key);
        if (disposed) {
          created.dispose();
          return;
        }
        renderer = created;
        scene = nextScene;
        camera = nextCamera;
        ambientLight = createdAmbient;
        keyLight = key;
        renderApplier = new VrmRenderApplier(THREE, mtoonCtor, { warn: notifyWarning });
        renderDirty = true;
        if (threeFunction(THREE, "ShaderMaterial")) {
          void import('@pixiv/three-vrm').then((vrmRuntime) => {
            if (disposed) return;
            if (typeof vrmRuntime.MToonMaterial === "function") {
              mtoonCtor = vrmRuntime.MToonMaterial;
              renderApplier?.dispose();
              renderApplier = new VrmRenderApplier(THREE, mtoonCtor, { warn: notifyWarning });
              renderDirty = true;
            }
          }).catch(() => {
            mtoonCtor = null;
          });
        }
      })();
    }
    return pending;
  };
  const applyKeyShadow = (light, mode, enabled, lightPosition) => {
    try {
      light.castShadow = enabled;
    } catch {
    }
    const shadow = light.shadow;
    if (!shadow) return;
    const mapSize = shadow.mapSize;
    if (mapSize) {
      if (typeof mapSize.set === "function") {
        try {
          mapSize.set(VRM_SHADOW_MAP_SIZE, VRM_SHADOW_MAP_SIZE);
        } catch {
        }
      } else {
        try {
          mapSize.x = VRM_SHADOW_MAP_SIZE;
          mapSize.y = VRM_SHADOW_MAP_SIZE;
        } catch {
        }
      }
    }
    try {
      shadow.bias = VRM_SHADOW_BIAS;
      shadow.normalBias = VRM_SHADOW_NORMAL_BIAS;
      shadow.radius = RENDER_SHADOW_RADIUS;
      shadow.intensity = RENDER_SHADOW_STRENGTHS[mode];
    } catch {
    }
    const camera2 = shadow.camera;
    if (camera2) {
      const bounds = attached ? readBounds(attached) : null;
      const fit = fitDirectionalShadowCamera(lightPosition, bounds);
      try {
        camera2.left = fit.left;
        camera2.right = fit.right;
        camera2.top = fit.top;
        camera2.bottom = fit.bottom;
        camera2.near = fit.near;
        camera2.far = fit.far;
      } catch {
      }
      try {
        camera2.updateProjectionMatrix?.();
      } catch {
      }
    }
    if (enabled) {
      try {
        shadow.needsUpdate = true;
      } catch {
      }
    }
  };
  const applyRenderState = () => {
    if (!renderer || !scene) {
      renderDirty = true;
      return;
    }
    const settings = desiredRender;
    const shadowMode = settings.light.shadows;
    const shadowsOn = shadowMode !== "off";
    if (ambientLight) {
      ambientLight.intensity = settings.light.ambient * 1.6;
      setLightColor(ambientLight, settings.light.color);
    }
    if (keyLight) {
      keyLight.intensity = settings.light.strength * 1.4;
      setLightColor(keyLight, settings.light.color);
      const position = lightDirectionPosition(
        settings.light.direction,
        settings.light.height
      );
      keyLight.position?.set?.(position[0], position[1], position[2]);
      applyKeyShadow(keyLight, shadowMode, shadowsOn, position);
    }
    try {
      const shadowMap = renderer.shadowMap;
      if (shadowMap) {
        shadowMap.enabled = shadowsOn;
        if (shadowsOn) {
          const pcf = threeNumericConstant(threeModule, "PCFShadowMap");
          if (typeof pcf === "number") shadowMap.type = pcf;
        }
      }
    } catch {
    }
    if (settings.style === "toon") {
      if (!fillLight) {
        const THREE = threeModule;
        if (THREE) {
          const createdFill = new THREE.DirectionalLight(
            settings.light.color,
            0
          );
          scene.add(createdFill);
          fillLight = createdFill;
        }
      }
      if (fillLight) {
        fillLight.intensity = settings.light.strength * 1.4 * 0.2;
        setLightColor(fillLight, settings.light.color);
        const [fx, fy, fz] = lightDirectionPosition(
          oppositeLightDirection(settings.light.direction),
          settings.light.height
        );
        fillLight.position?.set?.(fx, fy, fz);
      }
    } else if (fillLight) {
      scene.remove(fillLight);
      fillLight = null;
    }
    try {
      renderer.toneMapping = toneMappingValue(threeModule, settings.tone.mode);
      renderer.toneMappingExposure = settings.tone.exposure;
    } catch {
    }
    if (attached && renderApplier) {
      const width = positiveNumber(canvas.width) ?? 1;
      const height = positiveNumber(canvas.height) ?? 1;
      try {
        renderApplier.apply(attached, settings, { width, height });
      } catch {
      }
    }
    renderDirty = false;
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
    renderApplier?.setResolution(width, height);
    if (camera) {
      try {
        camera.aspect = width / height;
        camera.updateProjectionMatrix?.();
      } catch {
      }
    }
  };
  const readBounds = (root) => {
    const three = threeModule;
    if (!three || typeof three.Box3 !== "function" || typeof three.Vector3 !== "function") {
      return null;
    }
    let box = null;
    try {
      root.updateMatrixWorld?.(true);
      box = new three.Box3().setFromObject(
        root
      );
    } catch {
      box = null;
    }
    if (!box || typeof box.isEmpty !== "function" || box.isEmpty()) return null;
    let minX = box.min?.x;
    let minY = box.min?.y;
    let minZ = box.min?.z;
    let maxX = box.max?.x;
    let maxY = box.max?.y;
    let maxZ = box.max?.z;
    if (typeof minX !== "number" || typeof minY !== "number" || typeof minZ !== "number" || typeof maxX !== "number" || typeof maxY !== "number" || typeof maxZ !== "number") {
      const size = box.getSize?.(new three.Vector3());
      const center = box.getCenter?.(new three.Vector3());
      const sx = size?.x;
      const sy = size?.y;
      const sz = size?.z;
      const cx = center?.x;
      const cy = center?.y;
      const cz = center?.z;
      if (typeof sx !== "number" || typeof sy !== "number" || typeof sz !== "number" || typeof cx !== "number" || typeof cy !== "number" || typeof cz !== "number") {
        return null;
      }
      minX = cx - sx / 2;
      maxX = cx + sx / 2;
      minY = cy - sy / 2;
      maxY = cy + sy / 2;
      minZ = cz - sz / 2;
      maxZ = cz + sz / 2;
    }
    if (![minX, minY, minZ, maxX, maxY, maxZ].every((value) => Number.isFinite(value))) {
      return null;
    }
    if (!(maxY > minY)) return null;
    return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  };
  const readHeadPosition = () => {
    const bone = headBone;
    if (!bone) return null;
    const three = threeModule;
    try {
      if (typeof bone.getWorldPosition === "function" && three && typeof three.Vector3 === "function") {
        const target2 = new three.Vector3();
        const result = bone.getWorldPosition(target2);
        const point = result ?? target2;
        if (typeof point.x === "number" && typeof point.y === "number" && typeof point.z === "number" && Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z)) {
          return [point.x, point.y, point.z];
        }
      }
      const elements = bone.matrixWorld?.elements;
      if (elements && elements.length >= 16) {
        const x = elements[12];
        const y = elements[13];
        const z = elements[14];
        if (x !== void 0 && y !== void 0 && z !== void 0 && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          return [x, y, z];
        }
      }
      const position = bone.position;
      if (position && typeof position.x === "number" && typeof position.y === "number" && typeof position.z === "number" && Number.isFinite(position.x) && Number.isFinite(position.y) && Number.isFinite(position.z)) {
        return [position.x, position.y, position.z];
      }
    } catch {
    }
    return null;
  };
  const frameRoot = (root) => {
    if (!camera) return;
    const bounds = readBounds(root);
    if (!bounds) return;
    const fovDeg = typeof camera.fov === "number" && camera.fov > 0 ? camera.fov : 30;
    const frame = computeVrmViewFrame(bounds, readHeadPosition(), desiredView, fovDeg);
    if (!frame) return;
    camera.position?.set?.(frame.position[0], frame.position[1], frame.position[2]);
    camera.lookAt?.(frame.target[0], frame.target[1], frame.target[2]);
  };
  return {
    render(root, _dtSeconds, headBoneArg) {
      if (disposed) return;
      const nextHead = headBoneArg ?? null;
      const headChanged = nextHead !== headBone;
      headBone = nextHead;
      if (!renderer) {
        if (root) {
          void ensure().catch((error) => {
            pending = null;
            if (isGraphicsMemoryError(error)) notifyGraphicsError(error);
          });
        }
        return;
      }
      syncCanvasSize();
      checkGraphicsHealth();
      if (!root) {
        if (attached) {
          renderApplier?.clear();
          scene?.remove(attached);
          attached = null;
        }
        renderer.render(scene, camera);
        checkGraphicsHealth();
        return;
      }
      if (attached !== root) {
        if (attached) {
          renderApplier?.clear();
          scene?.remove(attached);
        }
        scene?.add(root);
        attached = root;
        frameRoot(root);
        renderDirty = true;
      } else if (headChanged && desiredView.kind === "face") {
        frameRoot(root);
      }
      if (renderDirty) applyRenderState();
      renderer.render(scene, camera);
      checkGraphicsHealth();
    },
    setRender(settings) {
      if (disposed) return;
      desiredRender = resolveRenderSettings(settings);
      renderDirty = true;
      if (renderer && attached) applyRenderState();
    },
    setView(view, _options) {
      if (disposed) return;
      const request = normalizeVrmViewRequest(view);
      if (!request) return;
      desiredView = request;
      if (attached) frameRoot(attached);
    },
    onGraphicsMemoryError(handler) {
      graphicsErrorHandler = handler;
      if (contextLostNotified) {
        contextLostNotified = false;
        notifyGraphicsError(new Error("WebGL context lost"));
      }
    },
    onWarning(handler) {
      warningHandler = handler;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      graphicsErrorHandler = null;
      warningHandler = null;
      try {
        canvas.removeEventListener?.("webglcontextlost", onContextLost);
        canvas.removeEventListener?.("webglcontextrestored", onContextRestored);
      } catch {
      }
      renderApplier?.dispose();
      renderApplier = null;
      if (attached) scene?.remove(attached);
      attached = null;
      try {
        renderer?.dispose();
      } catch {
      }
      renderer = null;
      scene = null;
      camera = null;
      ambientLight = null;
      keyLight = null;
      fillLight = null;
      if (ownedCanvas) {
        removeOwnedCanvas(ownedCanvas);
        ownedCanvas = null;
      }
    }
  };
}

// src/adapters/vrm/adapter.ts
var VRM_MAX_SPRING_STEP_SECONDS = 0.05;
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
  const inspectModel = raw.inspectModel;
  if (typeof inspectModel === "function") {
    options.inspectModel = inspectModel;
  }
  const onEvent = raw.onEvent;
  if (typeof onEvent === "function") {
    options.onEvent = onEvent;
  }
  const onError = raw.onError;
  if (typeof onError === "function") options.onError = onError;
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
function parseRecord(value) {
  if (typeof value === "string") {
    try {
      return maybeRecord(JSON.parse(value));
    } catch {
      return null;
    }
  }
  return maybeRecord(value);
}
function viewFieldsFromRaw(raw, depth = 0) {
  if (depth > 4) return {};
  const record = parseRecord(raw);
  if (!record) return {};
  if (record.views !== void 0 || record.anchors !== void 0) {
    return { views: record.views, anchors: record.anchors };
  }
  for (const key of ["manifest", "look", "body"]) {
    if (record[key] !== void 0) {
      const found = viewFieldsFromRaw(record[key], depth + 1);
      if (found.views !== void 0 || found.anchors !== void 0) return found;
    }
  }
  return {};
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
  usingDefaultLoader;
  fetchBytes;
  inspectModel;
  emitHostEvent;
  reportAdapterError;
  viewportFactory;
  motion;
  /** The stage's transition budget (ms): the crossfade used when no transition was requested. */
  transitionMs;
  /** The last crossfade budget passed to `transition()` (initially the stage budget). */
  lastCrossfadeMs;
  /** Blink switch (0.6.0): default on; applied to every rig the adapter creates. */
  blinkEnabled = true;
  /** Current resolved render settings (0.7.0). */
  renderSettings = resolveRenderSettings(null);
  /** The last document/setRender input, kept so a model change can re-resolve. */
  renderInput = null;
  /** Model-derived built-in style (0.12.1, D309): anime with toon materials, else pbr. */
  builtInStyle = RENDER_DEFAULTS.style;
  /** Current camera view request (D295, 0.9.0); kept across garment/stance changes. */
  viewRequest = { kind: "body" };
  session = null;
  viewport = null;
  /** Last stance applied to the session (0.13.0): a change resets the springs. */
  lastStance = "";
  mounted = false;
  destroyed = false;
  status = "idle";
  loadToken = 0;
  modelLoads = 0;
  issues = [];
  warnings = [];
  logged = /* @__PURE__ */ new Set();
  /** Texture quality context of the mounted/last load (0.8.0). */
  textureContext = null;
  /** Actual cap of the currently ready model (longest edge, px). */
  textureCap = null;
  /** Why the current cap was chosen (level / auto / shortage). */
  textureReason = null;
  retryingTextureShortage = false;
  constructor(createOptions, options = {}) {
    this.log = options.log ?? defaultLog();
    const fetchBytes = options.fetchBytes;
    this.fetchBytes = fetchBytes;
    this.usingDefaultLoader = options.loadModel === void 0;
    this.loadModel = options.loadModel ?? (typeof fetchBytes === "function" ? (url, format, loadOptions) => loadVrmModel(url, format, { ...loadOptions, fetchBytes }) : defaultVrmModelLoader);
    this.inspectModel = options.inspectModel;
    this.emitHostEvent = options.onEvent ?? createOptions.emitEvent ?? (() => {
    });
    this.reportAdapterError = options.onError ?? createOptions.reportError ?? (() => {
    });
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
    this.bindViewport(viewport);
    this.pushRender();
    this.pushView(0);
    this.resetSpringBones();
    this.draw(0);
  }
  update(state, dtMs) {
    if (this.destroyed) return;
    const dtSeconds = Math.max(0, dtMs) / 1e3;
    if (this.syncStance(state.stance)) this.resetSpringManager();
    const session = this.session;
    const vrm = session?.primary.vrm ?? null;
    const rig = session?.rig ?? null;
    if (rig) {
      rig.setSpeakingActive(state.speaking.active === true);
      const key = state.expression.key;
      const intensity = state.expression.intensity;
      if (typeof key === "string" && key !== "" && (key !== rig.getExpressionKey() || typeof intensity === "number" && intensity !== rig.getExpressionIntensity())) {
        try {
          rig.setExpression(key, this.lastCrossfadeMs, intensity);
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
      const springDtSeconds = Number.isFinite(dtSeconds) ? Math.min(VRM_MAX_SPRING_STEP_SECONDS, dtSeconds) : 0;
      try {
        vrm.update(springDtSeconds);
      } catch (cause) {
        this.warn(`vrm: model update failed: ${errorMessage(cause)}`);
      }
    }
    if (rig) {
      try {
        rig.applyFace();
      } catch (cause) {
        this.warn(`vrm: face update failed: ${errorMessage(cause)}`);
      }
    }
    this.draw(dtSeconds);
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
    this.retryingTextureShortage = false;
    try {
      const target = this.resolveTarget(manifest);
      if (this.tryReuseLook(target)) return;
      const prepared = await this.prepareTextureLoad(target);
      if (this.destroyed || token !== this.loadToken) return;
      const context = {
        target,
        requestedQuality: prepared.quality,
        budgetBytes: prepared.budgetBytes,
        textures: prepared.textures
      };
      this.textureContext = context;
      const plan = planTextureQuality(context.textures, {
        quality: context.requestedQuality,
        budgetBytes: context.budgetBytes
      });
      await this.loadTargetWithRetries(
        target,
        token,
        context,
        plan.cap,
        plan.reason,
        prepared.buffers
      );
    } catch (error) {
      if (token === this.loadToken && !this.destroyed) {
        this.clearSession();
        this.status = "failed";
        this.draw(0);
      }
      if (error instanceof VrmAdapterError) throw error;
      throw new VrmAdapterError("model_load_failed", errorMessage(error), { cause: error });
    }
  }
  /** Pose channel: blend the rig toward the state's expression key and intensity. */
  transition(state, options) {
    if (this.destroyed) return;
    this.lastCrossfadeMs = options.crossfadeMs;
    if (this.syncStance(state.stance)) this.resetSpringManager();
    const rig = this.session?.rig ?? null;
    if (!rig) return;
    rig.setSpeakingActive(state.speaking.active === true);
    rig.setExpression(
      state.expression.key,
      options.crossfadeMs,
      state.expression.intensity
    );
  }
  /**
   * Return the model's spring bones to their rest state (0.13.0, 7-5). A
   * no-op when the model carries no spring bone manager or the seam has no
   * `reset`; the explicit hook a teleport will call later.
   */
  resetSpringBones() {
    if (this.destroyed) return;
    this.resetSpringManager();
  }
  /** Record the applied stance; true when it changed since the last frame. */
  syncStance(stance) {
    const next = typeof stance === "string" ? stance : "";
    if (next === this.lastStance) return false;
    this.lastStance = next;
    return true;
  }
  /** Call the spring manager's reset through the seam; no-op when absent. */
  resetSpringManager() {
    const manager = this.session?.primary.vrm?.springBoneManager;
    if (!manager || typeof manager.reset !== "function") return;
    try {
      manager.reset();
    } catch (cause) {
      this.warn(`vrm: spring reset failed: ${errorMessage(cause)}`);
    }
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
   * Apply render settings without a remount (0.7.0): `{ render }` latest wins,
   * `null` (like `{}`) returns to the built-in Soft look. Invalid fields are
   * dropped with a warning and the rest applies; garments and the live root
   * receive the style immediately.
   */
  setRender(action) {
    if (this.destroyed) return;
    const issues = [];
    const parsed = parseSetRenderPayload(action, issues);
    if (!parsed) return;
    for (const issue of issues) {
      this.warn(`vrm: render ${issue.path}: ${issue.message}`);
    }
    this.renderInput = parsed.render;
    this.recomputeRender();
    this.pushRender();
    this.draw(0);
  }
  /**
   * The pose probe (0.14.0, a test aid for the emulator run): additive head and
   * hips rotations in degrees, smoothed by the motion rig. A new look creates
   * a new session whose rig starts at zero. Invalid fields are dropped with a
   * warning; the rest applies.
   */
  setPoseProbe(action) {
    if (this.destroyed) return;
    const issues = [];
    const parsed = parseSetPoseProbePayload(action, issues);
    if (!parsed) return;
    for (const issue of issues) {
      this.warn(`vrm: pose probe ${issue.path}: ${issue.message}`);
    }
    this.session?.rig?.setPoseProbe(parsed);
  }
  /** The applied pose probe in degrees (0.14.0; all 0 before a model loads). */
  getPoseProbe() {
    return this.session?.rig?.getPoseProbe() ?? {
      headYaw: 0,
      headPitch: 0,
      headRoll: 0,
      hipsYaw: 0
    };
  }
  /**
   * The effective built-in style of the loaded model (0.12.1, D309): `"anime"`
   * when the appearance has at least one toon material, else `"pbr"`.
   */
  getBuiltInStyle() {
    return this.builtInStyle;
  }
  /**
   * Answer the core view selection (D295, 0.9.0): `face` frames the head and
   * shoulders (head ~60 % of the view height, upper part, centred); `body`,
   * `null` or an empty name restore today's full-model 10 %-margin framing;
   * other named manifest views use their geometry when it validates. An
   * unknown or malformed view changes nothing and warns once (the deduped log
   * keeps repeated identical unknowns to one warning).
   */
  setView(view, options = {}) {
    if (this.destroyed) {
      return { ok: false, code: "destroyed", reason: "vrm adapter was destroyed" };
    }
    const resolution = resolveVrmViewInput(view, this.sessionViewPresets());
    if (!resolution.ok) {
      this.warn(resolution.message);
      return { ok: false, code: resolution.code, reason: resolution.reason };
    }
    this.viewRequest = resolution.request;
    const durationMs = typeof options.durationMs === "number" && Number.isFinite(options.durationMs) ? Math.max(0, options.durationMs) : 0;
    this.pushView(durationMs);
    this.draw(0);
    return { ok: true, view: cloneViewPreset(resolution.view), applied: true };
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.status = "destroyed";
    this.retryingTextureShortage = false;
    this.textureContext = null;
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
    this.draw(0);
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
    this.draw(0);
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
        blink: false,
        poseProbe: { headYaw: 0, headPitch: 0, headRoll: 0, hipsYaw: 0 }
      },
      poseProbe: this.getPoseProbe(),
      render: {
        ...this.renderSettings,
        outline: { ...this.renderSettings.outline },
        shading: { ...this.renderSettings.shading },
        light: { ...this.renderSettings.light },
        tone: { ...this.renderSettings.tone }
      },
      builtInStyle: this.builtInStyle,
      textureQuality: this.textureDiagnostics()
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
    const raw = maybeRecord(input);
    return {
      form: parsed.form,
      appearanceId: parsed.appearanceId,
      stance: parsed.stance,
      state: parsed.state,
      look: parsed.look,
      body: parsed.body,
      garments: parsed.garments,
      garmentsOff: parsed.garmentsOff,
      issues: parsed.issues,
      renderRaw: raw?.render,
      textureQualityRaw: raw?.textureQuality,
      textureBudgetRaw: raw?.textureBudgetBytes
    };
  }
  /** Form S state switch on an already-loaded look: no model reload (6-2). */
  tryReuseLook(target) {
    if (target.form === "b") return false;
    const look = target.look;
    const source = look?.source;
    const existing = this.session;
    if (!look || !source || !existing || existing.form !== "r" && existing.form !== "s" || existing.sourceUrl !== source.url) {
      return false;
    }
    this.recordIssues(look.issues);
    restoreVisibility(existing.authoredVisibility);
    const hidden = this.applyLookVisibility(existing.root, look, target.state);
    existing.form = target.form;
    existing.appearanceId = target.appearanceId;
    existing.manifest = look;
    existing.state = target.state;
    existing.libraryItemId = look.libraryItemId;
    existing.hiddenNodes = hidden;
    if (existing.rig) this.appendMissingMorphIssues(existing.rig, look);
    this.evaluateBuiltInStyle([existing.primary, ...existing.garments.map((garment) => garment.model)]);
    this.setDocumentRender(target.renderRaw);
    this.status = "ready";
    this.pushRender();
    this.draw(0);
    return true;
  }
  /**
   * Read the model's texture sizes before any decode and resolve the quality
   * and budget. The default loader fetches each model file once here and
   * passes the bytes to parsing; an injected loader may supply `inspectModel`.
   */
  async prepareTextureLoad(target) {
    const parsedQuality = parseTextureQuality(target.textureQualityRaw);
    if (parsedQuality.warning) this.warn(`vrm: ${parsedQuality.warning}`);
    const budget = resolveTextureBudgetBytes(target.textureBudgetRaw);
    if (budget.warning) this.warn(`vrm: ${budget.warning}`);
    const sources = this.modelSourcesForTarget(target);
    const textures = [];
    let buffers = null;
    if (this.usingDefaultLoader) {
      buffers = await this.prefetchModelBuffers(sources);
      for (const entry of sources) {
        const buffer = buffers.get(entry.source.url);
        if (buffer) textures.push(...parseGlbTextureImages(buffer));
      }
    } else if (this.inspectModel) {
      for (const entry of sources) {
        try {
          const found = await this.inspectModel(entry.source.url, entry.source.format);
          if (!Array.isArray(found)) continue;
          for (const item of found) {
            if (!item || typeof item.width !== "number" || typeof item.height !== "number" || !Number.isFinite(item.width) || !Number.isFinite(item.height) || item.width <= 0 || item.height <= 0) {
              continue;
            }
            textures.push({
              ...item,
              name: typeof item.name === "string" ? item.name : ""
            });
          }
        } catch (cause) {
          this.warn(
            `vrm: texture inspection failed for ${entry.source.url}: ${errorMessage(cause)}`
          );
        }
      }
    }
    return {
      quality: parsedQuality.quality,
      budgetBytes: budget.budgetBytes,
      textures,
      buffers
    };
  }
  modelSourcesForTarget(target) {
    const entries = [];
    if (target.form === "b") {
      const bodySource = target.body?.source;
      if (bodySource) {
        entries.push({ source: bodySource, label: "body", errorCode: "model_load_failed" });
      }
      for (const garment of [...target.garments, ...target.garmentsOff]) {
        const source2 = garment.source;
        if (!source2) continue;
        entries.push({
          source: source2,
          label: `garment ${garment.libraryItemId ?? source2.url}`,
          errorCode: "garment_load_failed"
        });
      }
      return entries;
    }
    const source = target.look?.source;
    if (source) entries.push({ source, label: "look", errorCode: "model_load_failed" });
    return entries;
  }
  async prefetchModelBuffers(sources) {
    const buffers = /* @__PURE__ */ new Map();
    for (const entry of sources) {
      if (buffers.has(entry.source.url)) continue;
      try {
        buffers.set(entry.source.url, await this.fetchModelBuffer(entry.source.url));
      } catch (cause) {
        throw new VrmAdapterError(
          entry.errorCode,
          `failed to load the ${entry.label} model: ${entry.source.url}`,
          { cause }
        );
      }
    }
    return buffers;
  }
  async fetchModelBuffer(url) {
    const fetchBytes = this.fetchBytes;
    if (typeof fetchBytes === "function") {
      let response2;
      try {
        response2 = await fetchBytes(url);
      } catch (cause) {
        throw new VrmRuntimeLoadError(`failed to load the model: ${url}`, { cause });
      }
      if (!response2 || response2.ok !== true) {
        throw new VrmRuntimeLoadError(
          `failed to load the model: ${url} (status ${response2?.status ?? "unknown"})`
        );
      }
      try {
        return await response2.arrayBuffer();
      } catch (cause) {
        throw new VrmRuntimeLoadError(`failed to load the model: ${url}`, { cause });
      }
    }
    const fetchFn = globalThis.fetch;
    if (typeof fetchFn !== "function") {
      throw new VrmRuntimeLoadError(`failed to load the model: ${url}`);
    }
    let response;
    try {
      response = await fetchFn(url);
    } catch (cause) {
      throw new VrmRuntimeLoadError(`failed to load the model: ${url}`, { cause });
    }
    if (!response || response.ok !== true) {
      throw new VrmRuntimeLoadError(
        `failed to load the model: ${url} (status ${response?.status ?? "unknown"})`
      );
    }
    try {
      return await response.arrayBuffer();
    } catch (cause) {
      throw new VrmRuntimeLoadError(`failed to load the model: ${url}`, { cause });
    }
  }
  async loadTargetWithRetries(target, token, context, initialCap, initialReason, initialBuffers) {
    let cap = initialCap;
    let reason = initialReason;
    let buffers = initialBuffers;
    while (true) {
      try {
        if (this.usingDefaultLoader && !buffers) {
          buffers = await this.prefetchModelBuffers(this.modelSourcesForTarget(target));
        }
        const loaded = await this.loadTargetAtCap(target, token, cap, buffers);
        if (!loaded || this.destroyed || token !== this.loadToken) {
          buffers?.clear();
          return;
        }
        this.status = "ready";
        this.textureCap = cap;
        this.textureReason = reason;
        this.pushRender();
        this.draw(0, true);
        this.emitTextureNotice(context, cap, reason);
        buffers?.clear();
        return;
      } catch (error) {
        if (this.destroyed || token !== this.loadToken) throw error;
        if (isGraphicsMemoryError(error)) {
          const next = nextTextureCap(cap);
          if (next === null) {
            const memoryError = new VrmAdapterError(
              "texture_memory_exhausted",
              `texture memory exhausted at the ${cap}px floor: ${textureErrorText(error)}`,
              { cause: error }
            );
            this.warn(`vrm: texture memory exhausted at ${cap}px`);
            this.notifyAdapterError(memoryError);
            throw memoryError;
          }
          this.warn(`vrm: texture memory shortage at ${cap}px; stepping down to ${next}px`);
          reason = "shortage";
          cap = next;
          buffers?.clear();
          buffers = null;
          this.clearSession();
          try {
            this.viewport?.render(null, 0);
          } catch {
          }
          continue;
        }
        throw error;
      }
    }
  }
  async loadTargetAtCap(target, token, cap, buffers) {
    if (target.form === "b") return this.loadFormBAtCap(target, token, cap, buffers);
    return this.loadLookAtCap(target, token, cap, buffers);
  }
  async loadLookAtCap(target, token, cap, buffers) {
    const look = target.look;
    if (!look) {
      throw new VrmAdapterError("unsupported_document", "the document has no look");
    }
    this.recordIssues(look.issues);
    const source = look.source;
    if (!source) {
      throw new VrmAdapterError("missing_source", "the look has no model asset");
    }
    const model = await this.loadModelOrThrow(
      source,
      "model_load_failed",
      "look",
      cap,
      buffers?.get(source.url)
    );
    if (this.destroyed || token !== this.loadToken) {
      safeDispose(model);
      return false;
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
    this.lastStance = target.stance;
    this.evaluateBuiltInStyle([model]);
    this.setDocumentRender(target.renderRaw);
    return true;
  }
  async loadFormBAtCap(target, token, cap, buffers) {
    const body = target.body;
    if (!body) {
      throw new VrmAdapterError("unsupported_document", "the document has no body");
    }
    this.recordIssues(body.issues);
    const bodySource = body.source;
    if (!bodySource) {
      throw new VrmAdapterError("missing_source", "the body has no model asset");
    }
    const bodyModel = await this.loadModelOrThrow(
      bodySource,
      "model_load_failed",
      "body",
      cap,
      buffers?.get(bodySource.url)
    );
    if (this.destroyed || token !== this.loadToken) {
      safeDispose(bodyModel);
      return false;
    }
    const bodySkeletons = findSkeletons(bodyModel.root);
    const bodySkeleton = bodySkeletons.length > 0 ? bodySkeletons : null;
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
          `garment ${label}`,
          cap,
          buffers?.get(garmentSource.url)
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
    this.lastStance = target.stance;
    this.evaluateBuiltInStyle([
      bodyModel,
      ...loadedGarments.map((garment) => garment.model)
    ]);
    this.setDocumentRender(target.renderRaw);
    return true;
  }
  async loadModelOrThrow(source, code, what, textureCap, buffer) {
    this.modelLoads += 1;
    try {
      const model = await this.loadModel(source.url, source.format, {
        textureCap,
        ...buffer !== void 0 ? { buffer } : {}
      });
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
  emitTextureNotice(context, cap, reason) {
    const notice = buildTextureQualityNotice(
      context.textures,
      context.requestedQuality,
      cap,
      reason
    );
    if (notice.shrunk > 0 || reason === "shortage") {
      try {
        this.emitHostEvent({ type: "texture_quality", payload: notice });
      } catch {
      }
    }
  }
  notifyAdapterError(error) {
    try {
      this.reportAdapterError(error);
    } catch {
    }
  }
  textureDiagnostics() {
    const context = this.textureContext;
    const cap = this.textureCap;
    if (!context || cap === null) return null;
    return {
      quality: context.requestedQuality,
      cap,
      shrunk: countShrunkTextures(context.textures, cap),
      estimatedBytes: estimateTextureBytes(context.textures, cap),
      originalEstimatedBytes: estimateTextureBytes(context.textures),
      budgetBytes: context.budgetBytes,
      reason: this.textureReason ?? "auto"
    };
  }
  bindViewport(viewport) {
    try {
      viewport.onGraphicsMemoryError?.((error) => this.handleGraphicsMemoryShortage(error));
    } catch {
    }
    try {
      viewport.onWarning?.((message) => this.warn(message));
    } catch {
    }
  }
  /**
   * Step down one texture level and reload when drawing reports a lost context
   * or graphics out-of-memory. At the 256 px floor it stops and reports
   * `texture_memory_exhausted`.
   */
  handleGraphicsMemoryShortage(cause) {
    if (this.destroyed || this.retryingTextureShortage) return;
    if (this.status !== "ready" || !this.session) return;
    const context = this.textureContext;
    const currentCap = this.textureCap;
    if (!context || currentCap === null) return;
    const next = nextTextureCap(currentCap);
    if (next === null) {
      this.failTextureMemory(currentCap, cause);
      return;
    }
    this.retryingTextureShortage = true;
    void this.retryAtLowerCap(context, currentCap, next).finally(() => {
      this.retryingTextureShortage = false;
    });
  }
  async retryAtLowerCap(context, previousCap, startCap) {
    const target = context.target;
    const token = ++this.loadToken;
    this.status = "loading";
    this.clearSession();
    try {
      this.viewport?.render(null, 0);
    } catch {
    }
    this.warn(
      `vrm: graphics memory shortage at ${previousCap}px; stepping down to ${startCap}px`
    );
    let cap = startCap;
    let buffers = null;
    while (true) {
      if (this.destroyed || token !== this.loadToken) return;
      try {
        if (this.usingDefaultLoader && !buffers) {
          buffers = await this.prefetchModelBuffers(this.modelSourcesForTarget(target));
        }
        const loaded = await this.loadTargetAtCap(target, token, cap, buffers);
        if (!loaded || this.destroyed || token !== this.loadToken) {
          buffers?.clear();
          return;
        }
        this.status = "ready";
        this.textureCap = cap;
        this.textureReason = "shortage";
        this.pushRender();
        this.draw(0, true);
        this.emitTextureNotice(context, cap, "shortage");
        buffers?.clear();
        return;
      } catch (error) {
        if (this.destroyed || token !== this.loadToken) return;
        if (isGraphicsMemoryError(error)) {
          const next = nextTextureCap(cap);
          if (next === null) {
            this.failTextureMemory(cap, error);
            return;
          }
          this.warn(`vrm: texture memory shortage at ${cap}px; stepping down to ${next}px`);
          cap = next;
          buffers?.clear();
          buffers = null;
          this.clearSession();
          try {
            this.viewport?.render(null, 0);
          } catch {
          }
          continue;
        }
        const failure = error instanceof VrmAdapterError ? error : new VrmAdapterError("model_load_failed", errorMessage(error), { cause: error });
        this.clearSession();
        this.status = "failed";
        try {
          this.viewport?.render(null, 0);
        } catch {
        }
        this.warn(`vrm: texture reload failed: ${failure.message}`);
        this.notifyAdapterError(failure);
        return;
      }
    }
  }
  failTextureMemory(cap, cause) {
    const error = new VrmAdapterError(
      "texture_memory_exhausted",
      `texture memory exhausted at the ${cap}px floor: ${textureErrorText(cause)}`,
      { cause }
    );
    this.status = "failed";
    this.clearSession();
    this.textureCap = cap;
    try {
      this.viewport?.render(null, 0);
    } catch {
    }
    this.warn(`vrm: texture memory exhausted at ${cap}px`);
    this.notifyAdapterError(error);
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
    if (next.rig) this.appendMissingMorphIssues(next.rig, next.manifest);
  }
  clearSession() {
    const session = this.session;
    if (!session) return;
    this.session = null;
    session.rig = null;
    for (const garment of session.garments) safeDispose(garment.model);
    safeDispose(session.primary);
    this.builtInStyle = RENDER_DEFAULTS.style;
    this.recomputeRender();
  }
  /**
   * Decide the built-in style from the loaded models (0.12.1, D309): `"anime"`
   * when at least one carries a toon material (`VRMC_materials_mtoon`), else
   * `"pbr"`. The current render input is re-resolved so an absent `style`
   * follows the model while an authored one stays.
   */
  evaluateBuiltInStyle(models) {
    const next = models.some((model) => modelHasToonMaterials(model.root)) ? "anime" : "pbr";
    this.builtInStyle = next;
    this.recomputeRender();
  }
  /** Resolve the last render input against the current model-derived built-in style. */
  recomputeRender() {
    this.renderSettings = resolveRenderSettings(this.renderInput, this.builtInStyle);
  }
  /**
   * Create the motion rig when the primary model has a humanoid or an
   * expression manager; the loaded look's (or body's) channel maps feed it.
   * A plain glTF / garment has neither and gets no rig.
   */
  createRig(model, manifest) {
    const vrm = model.vrm ?? null;
    if (!vrm) return null;
    const hasFaceGrammar = (manifest?.expressions.size ?? 0) > 0 || (manifest?.visemes.size ?? 0) > 0 || manifest?.blink != null;
    if (vrm.humanoid == null && vrm.expressionManager == null && !hasFaceGrammar) return null;
    const maps = readChannelMaps(manifest?.raw);
    const rig = new VrmMotionRig(vrm, {
      idle: this.motion.idle,
      random: this.motion.random,
      expressionMap: maps.expressionMap,
      visemeMap: maps.visemeMap,
      expressions: manifest?.expressions,
      visemes: manifest?.visemes,
      blink: manifest?.blink ?? null,
      root: model.root
    });
    if (!this.blinkEnabled) rig.setBlinkEnabled(false);
    return rig;
  }
  /** The first manifest location referencing a morph name (for missing-morph issues). */
  morphReferencePath(manifest, morph) {
    if (!manifest) return "morphs";
    for (const [key, spec] of manifest.expressions) {
      if (Object.prototype.hasOwnProperty.call(spec.morphs, morph)) {
        return `expressions.${key}.morphs.${morph}`;
      }
      if (Object.prototype.hasOwnProperty.call(spec.mouth, morph)) {
        return `expressions.${key}.mouth.${morph}`;
      }
    }
    for (const [key, spec] of manifest.visemes) {
      if (Object.prototype.hasOwnProperty.call(spec.morphs, morph)) {
        return `visemes.${key}.morphs.${morph}`;
      }
    }
    if (manifest.blink?.morphs && Object.prototype.hasOwnProperty.call(manifest.blink.morphs, morph)) {
      return `blink.morphs.${morph}`;
    }
    return "morphs";
  }
  /** Append one structured issue per raw morph name the loaded model lacks. */
  appendMissingMorphIssues(rig, manifest) {
    const missing = rig.getMissingMorphNames();
    if (missing.length === 0) return;
    const issues = missing.map((morph) => ({
      code: "missing_morph",
      severity: "warning",
      path: this.morphReferencePath(manifest, morph),
      message: `morph "${morph}" is not on the model; skipped`
    }));
    this.issues = [...this.issues, ...issues];
    for (const issue of issues) {
      this.log(`vrm: ${issue.severity} (${issue.code}): ${issue.message}`);
    }
  }
  /**
   * Validate and remember `document.render` at mount (0.7.0). Absent/null is
   * the built-in default, which follows the model since 0.12.1 (Anime for a
   * toon model, else Soft); an authored `style` always wins. Invalid fields are
   * dropped with a warning and the rest applies.
   */
  setDocumentRender(raw) {
    if (raw === void 0 || raw === null) {
      this.renderInput = null;
      this.recomputeRender();
      return;
    }
    const result = validateRenderSettings(raw);
    for (const issue of result.issues) {
      this.warn(`vrm: render ${issue.path}: ${issue.message}`);
    }
    this.renderInput = result.settings;
    this.recomputeRender();
  }
  /** Hand the current resolved render settings to the viewport (if it takes them). */
  pushRender() {
    if (!this.viewport) return;
    try {
      this.viewport.setRender?.(this.renderSettings);
    } catch (cause) {
      this.warn(`vrm: render settings failed: ${errorMessage(cause)}`);
    }
  }
  /** Hand the current view request to the viewport (if it takes one). */
  pushView(durationMs) {
    if (!this.viewport) return;
    try {
      this.viewport.setView?.(this.viewRequest, { durationMs });
    } catch (cause) {
      this.warn(`vrm: view failed: ${errorMessage(cause)}`);
    }
  }
  /** The loaded VRM's head bone (normalized first, then raw, then a `head` node). */
  headBoneForSession() {
    const session = this.session;
    if (!session) return null;
    const humanoid = session.primary.vrm?.humanoid;
    if (humanoid) {
      try {
        const normalized = humanoid.getNormalizedBoneNode?.("head");
        if (normalized) return normalized;
        const raw = humanoid.getRawBoneNode?.("head");
        if (raw) return raw;
      } catch {
      }
    }
    let found = null;
    walkNodes(session.root, (node) => {
      if (found) return;
      if (typeof node.name === "string" && node.name.toLowerCase() === "head") {
        found = node;
      }
    });
    return found ?? null;
  }
  /** Resolve manifest-declared views for direct `setView` names (D295). */
  sessionViewPresets() {
    const raw = this.session?.manifest.raw;
    if (raw === void 0 || raw === null) return resolveViewPresets();
    const fields = viewFieldsFromRaw(raw);
    return resolveViewPresets(fields.views, fields.anchors);
  }
  draw(dtSeconds, throwOnMemory = false) {
    if (!this.viewport) return;
    try {
      this.viewport.render(
        this.session?.root ?? null,
        dtSeconds,
        this.headBoneForSession()
      );
    } catch (cause) {
      if (isGraphicsMemoryError(cause)) {
        if (throwOnMemory) throw cause;
        this.handleGraphicsMemoryShortage(cause);
        return;
      }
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
exports.OUTLINE_PIXELS_PER_WIDTH = OUTLINE_PIXELS_PER_WIDTH;
exports.POSE_PROBE_TIME_CONSTANT_MS = POSE_PROBE_TIME_CONSTANT_MS;
exports.TEXTURE_CAP_PLUGIN_NAME = TEXTURE_CAP_PLUGIN_NAME;
exports.TOON_OUTLINE_DERIVE_SCALE = TOON_OUTLINE_DERIVE_SCALE;
exports.VRM_EMOTION_ALIASES = VRM_EMOTION_ALIASES;
exports.VRM_EMOTION_PRESETS = VRM_EMOTION_PRESETS;
exports.VRM_IDLE_MOTION = VRM_IDLE_MOTION;
exports.VRM_MATERIAL_RULES = VRM_MATERIAL_RULES;
exports.VRM_MAX_SPRING_STEP_SECONDS = VRM_MAX_SPRING_STEP_SECONDS;
exports.VRM_REST_POSE = VRM_REST_POSE;
exports.VRM_SHADOW_BIAS = VRM_SHADOW_BIAS;
exports.VRM_SHADOW_MAP_SIZE = VRM_SHADOW_MAP_SIZE;
exports.VRM_SHADOW_NORMAL_BIAS = VRM_SHADOW_NORMAL_BIAS;
exports.VRM_VARIANT = VRM_VARIANT;
exports.VrmAdapter = VrmAdapter;
exports.VrmAdapterError = VrmAdapterError;
exports.VrmFaceChannel = VrmFaceChannel;
exports.VrmMotionRig = VrmMotionRig;
exports.VrmOutlineManager = VrmOutlineManager;
exports.VrmRenderApplier = VrmRenderApplier;
exports.VrmRuntimeLoadError = VrmRuntimeLoadError;
exports.applyHides = applyHides;
exports.applyOutfitState = applyOutfitState;
exports.attachGarment = attachGarment;
exports.blendGradeWeights = blendGradeWeights;
exports.buildPbrParameters = buildPbrParameters;
exports.buildToonParameters = buildToonParameters;
exports.classifyFaceMorph = classifyFaceMorph;
exports.classifyVrmMaterial = classifyVrmMaterial;
exports.collectVrmTextures = collectVrmTextures;
exports.compareArmatures = compareArmatures;
exports.createHullMesh = createHullMesh;
exports.createTextureCapPlugin = createTextureCapPlugin;
exports.createVrmAdapter = createVrmAdapter;
exports.defaultVrmModelLoader = defaultVrmModelLoader;
exports.defaultVrmViewportFactory = defaultVrmViewportFactory;
exports.detachGarment = detachGarment;
exports.findSkeleton = findSkeleton;
exports.findSkeletons = findSkeletons;
exports.fitDirectionalShadowCamera = fitDirectionalShadowCamera;
exports.fitsBodyArmature = fitsBodyArmature;
exports.loadVrmModel = loadVrmModel;
exports.modelHasToonMaterials = modelHasToonMaterials;
exports.outlinePixelWidth = outlinePixelWidth;
exports.parseArmatureSignature = parseArmatureSignature;
exports.parseVrmAppearance = parseVrmAppearance;
exports.parseVrmAppearanceManifest = parseVrmAppearanceManifest;
exports.parseVrmManifest = parseVrmManifest;
exports.registerVrmAdapter = registerVrmAdapter;
exports.setGarmentVisible = setGarmentVisible;
exports.toonToonyFactor = toonToonyFactor;
exports.vrmAppearanceRefusal = vrmAppearanceRefusal;
exports.walkNodes = walkNodes;
//# sourceMappingURL=index.cjs.map
//# sourceMappingURL=index.cjs.map