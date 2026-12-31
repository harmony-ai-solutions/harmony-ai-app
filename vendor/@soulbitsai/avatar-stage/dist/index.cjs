'use strict';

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
function isAppearanceDocument(value) {
  return parseAppearanceDocument(value) !== null;
}
function documentForm(doc) {
  if (doc.look !== null) return doc.state !== null ? "s" : "r";
  return "b";
}
function documentLook(doc) {
  return doc.look ?? doc.body ?? null;
}
function documentLookId(doc) {
  const look = documentLook(doc);
  return look ? look.library_item_id : null;
}
function normalizeVariant(variant) {
  return variant.trim().toLowerCase();
}
function documentRenderRefusal(doc, variant) {
  const wanted = normalizeVariant(variant);
  const form = documentForm(doc);
  if (form === "b") {
    if (wanted !== "vrm") {
      return `document is form B (a body with garments); variant "${variant}" cannot render it`;
    }
    const bodyVariant = normalizeVariant(doc.body?.variant ?? "");
    if (bodyVariant !== "" && bodyVariant !== wanted) {
      return `body variant "${doc.body?.variant}" does not match "${variant}"`;
    }
    return null;
  }
  const lookVariant = normalizeVariant(doc.look?.variant ?? "");
  if (lookVariant !== "" && lookVariant !== wanted) {
    return `look variant "${doc.look?.variant}" does not match "${variant}"`;
  }
  return null;
}
function canRenderDocument(doc, variant) {
  return documentRenderRefusal(doc, variant) === null;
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
    softness: 0.3,
    depth: 0.5,
    tint: "#c08a9a",
    rim: 0.3,
    type: "perfectSmooth",
    density: 1,
    reach: 1,
    colorOverride: null
  },
  light: {
    direction: "frontRight",
    height: 40,
    color: "#ffffff",
    strength: 1,
    ambient: 1,
    shadows: "off"
  },
  tone: { exposure: 1, mode: "none" }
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
var DEFAULT_RENDER_SETTINGS = {
  style: "pbr",
  outline: {
    width: RENDER_OUTLINE_WIDTH_DEFAULTS.pbr,
    color: RENDER_DEFAULTS.outline.color,
    density: RENDER_DEFAULTS.outline.density,
    colorMode: RENDER_DEFAULTS.outline.colorMode
  },
  shading: {
    softness: RENDER_DEFAULTS.shading.softness,
    depth: RENDER_DEFAULTS.shading.depth,
    tint: RENDER_DEFAULTS.shading.tint,
    rim: RENDER_DEFAULTS.shading.rim,
    type: RENDER_DEFAULTS.shading.type,
    density: RENDER_DEFAULTS.shading.density,
    reach: RENDER_DEFAULTS.shading.reach,
    colorOverride: RENDER_DEFAULTS.shading.colorOverride
  },
  light: { ...RENDER_DEFAULTS.light },
  tone: { ...RENDER_DEFAULTS.tone }
};
function isRecord2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function maybeJson2(value) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (text === "" || text[0] !== "{" && text[0] !== "[") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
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
function cloneSettings(settings) {
  const out = {};
  if (settings.style !== void 0) out.style = settings.style;
  if (settings.outline && Object.keys(settings.outline).length > 0) {
    out.outline = { ...settings.outline };
  }
  if (settings.shading && Object.keys(settings.shading).length > 0) {
    out.shading = { ...settings.shading };
  }
  if (settings.light && Object.keys(settings.light).length > 0) {
    out.light = { ...settings.light };
  }
  if (settings.tone && Object.keys(settings.tone).length > 0) {
    out.tone = { ...settings.tone };
  }
  return out;
}
function mergeRender(base, overrides) {
  const a = validateRenderSettings(base).settings;
  const b = validateRenderSettings(overrides).settings;
  const out = cloneSettings(a);
  if (b.style !== void 0) out.style = b.style;
  if (b.outline) out.outline = { ...out.outline ?? {}, ...b.outline };
  if (b.shading) out.shading = { ...out.shading ?? {}, ...b.shading };
  if (b.light) out.light = { ...out.light ?? {}, ...b.light };
  if (b.tone) out.tone = { ...out.tone ?? {}, ...b.tone };
  return out;
}
function readLookRender(look) {
  if (!isRecord2(look)) return void 0;
  const manifest = maybeJson2(look.manifest);
  if (isRecord2(manifest) && manifest.render !== void 0) {
    return maybeJson2(manifest.render);
  }
  return void 0;
}
function authoredRender(document, issues) {
  const decoded = maybeJson2(document);
  let raw;
  const doc = parseAppearanceDocument(decoded);
  if (doc) {
    raw = readLookRender(doc.look ?? doc.body);
  } else if (isRecord2(decoded)) {
    if (decoded.manifest !== void 0) {
      raw = readLookRender(decoded);
    } else if (decoded.render !== void 0) {
      raw = maybeJson2(decoded.render);
    }
  }
  if (raw === void 0 || raw === null) return {};
  const result = validateRenderSettings(raw);
  if (issues) issues.push(...result.issues);
  return result.settings;
}
var LIGHT_ELEVATION_DEG = 40;
var LIGHT_HEIGHT_MIN_DEG = 5;
var LIGHT_HEIGHT_MAX_DEG = 85;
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

// src/events.ts
var BRIDGE_ENVELOPE_VERSION = 1;
var ENGINE_EVENT_TYPE = {
  AI_EXPRESSION_UPDATE: "AI_EXPRESSION_UPDATE",
  APPEARANCE_UPDATE: "APPEARANCE_UPDATE",
  EXPRESSION_SET: "EXPRESSION_SET",
  ENTITY_UTTERANCE: "ENTITY_UTTERANCE",
  ENTITY_UTTERANCE_EDIT: "ENTITY_UTTERANCE_EDIT",
  STT_SPEECH_STARTED: "STT_SPEECH_STARTED",
  STT_SPEECH_STOPPED: "STT_SPEECH_STOPPED",
  STT_START_LISTEN: "STT_START_LISTEN",
  STT_STOP_LISTEN: "STT_STOP_LISTEN",
  TYPING_INDICATOR: "TYPING_INDICATOR",
  AVATAR_V1_REQUEST_CAPABILITIES: "AVATAR_V1_REQUEST_CAPABILITIES",
  AVATAR_V1_REGISTER_EXPRESSIONS: "AVATAR_V1_REGISTER_EXPRESSIONS",
  AVATAR_V1_REGISTER_STANCES: "AVATAR_V1_REGISTER_STANCES",
  AVATAR_V1_PRESENCE_REJECTED: "AVATAR_V1_PRESENCE_REJECTED"
};
var STAGE_LOCAL_EVENT_TYPE = {
  /** Replay seed: the `avatar/state` snapshot from the engine REST surface. */
  SNAPSHOT: "stage/snapshot",
  /** Host lip-sync path: one canonical viseme + amplitude for this frame. */
  HOST_VISEME: "host/viseme",
  /** Host audio playback lifecycle (playback start/end of the TTS utterance). */
  HOST_PLAYBACK: "host/playback",
  /** Stage-local view selection: named preset / explicit geometry / gesture (0.2.0). */
  VIEW_CHANGE: "view_change",
  /** Host garment switch on the mounted form B outfit, without a remount (0.5.0). */
  SET_GARMENTS: "setGarments",
  /** Host blink switch: enables or disables the stage blink scheduler (0.6.0). */
  SET_BLINK: "setBlink",
  /** Host render settings: style, outline, shading, light and tone (0.7.0). */
  SET_RENDER: "setRender",
  /** Host pose probe for the emulator run (0.14.0; test aid, not persisted). */
  SET_POSE_PROBE: "setPoseProbe"
};
var POSE_PROBE_LIMITS = { head: 60, hips: 45 };
var STAGE_EVENT_TYPES = [
  ENGINE_EVENT_TYPE.AI_EXPRESSION_UPDATE,
  ENGINE_EVENT_TYPE.APPEARANCE_UPDATE,
  ENGINE_EVENT_TYPE.EXPRESSION_SET,
  ENGINE_EVENT_TYPE.ENTITY_UTTERANCE,
  ENGINE_EVENT_TYPE.ENTITY_UTTERANCE_EDIT,
  ENGINE_EVENT_TYPE.STT_SPEECH_STARTED,
  ENGINE_EVENT_TYPE.STT_SPEECH_STOPPED,
  ENGINE_EVENT_TYPE.STT_START_LISTEN,
  ENGINE_EVENT_TYPE.STT_STOP_LISTEN,
  ENGINE_EVENT_TYPE.TYPING_INDICATOR,
  ENGINE_EVENT_TYPE.AVATAR_V1_REQUEST_CAPABILITIES,
  ENGINE_EVENT_TYPE.AVATAR_V1_REGISTER_EXPRESSIONS,
  ENGINE_EVENT_TYPE.AVATAR_V1_REGISTER_STANCES,
  ENGINE_EVENT_TYPE.AVATAR_V1_PRESENCE_REJECTED,
  STAGE_LOCAL_EVENT_TYPE.SNAPSHOT,
  STAGE_LOCAL_EVENT_TYPE.HOST_VISEME,
  STAGE_LOCAL_EVENT_TYPE.HOST_PLAYBACK,
  STAGE_LOCAL_EVENT_TYPE.VIEW_CHANGE,
  STAGE_LOCAL_EVENT_TYPE.SET_GARMENTS,
  STAGE_LOCAL_EVENT_TYPE.SET_BLINK,
  STAGE_LOCAL_EVENT_TYPE.SET_RENDER,
  STAGE_LOCAL_EVENT_TYPE.SET_POSE_PROBE
];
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
function isStageEventType(value) {
  return typeof value === "string" && STAGE_EVENT_TYPES.includes(value);
}
function isStageEvent(value) {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value;
  if (!isStageEventType(candidate.type)) return false;
  const payload = candidate.payload;
  if (candidate.type === STAGE_LOCAL_EVENT_TYPE.HOST_PLAYBACK) {
    return typeof payload === "object" && payload !== null;
  }
  return typeof payload === "object" && payload !== null;
}
function fromEngineEvent(type, payload, t) {
  if (!isStageEventType(type)) return null;
  const event = {
    type,
    payload: payload ?? {}
  };
  if (t !== void 0) {
    return { ...event, t };
  }
  return event;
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
var STAGE_HOST_EVENT_TYPE = {
  TEXTURE_QUALITY: "texture_quality"
};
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
  const nav = navigatorLike === void 0 ? globalThis.navigator : navigatorLike;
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
  const budget = deviceTextureBudgetBytes(navigatorLike);
  const nav = navigatorLike === void 0 ? globalThis.navigator : navigatorLike;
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
function envelopeFromLevels(levels, frameMs, options = {}) {
  const out = [];
  let current = 0;
  for (const level of levels) {
    current = envelopeStep(current, level, frameMs, options);
    out.push(current);
  }
  return out;
}
function rmsAmplitude(samples, options = {}) {
  const gain = options.gain ?? 1;
  const noiseFloor = options.noiseFloor ?? 0.01;
  const length = samples.length;
  if (length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < length; i += 1) {
    const sample = samples[i] ?? 0;
    sum += sample * sample;
  }
  const rms = Math.sqrt(sum / length);
  if (!Number.isFinite(rms) || rms <= noiseFloor) return 0;
  return clamp01((rms - noiseFloor) * gain);
}
var VisemeOrderError = class extends Error {
  constructor(message = "viseme written before the expression pose (compositing-last rule)") {
    super(message);
    this.name = "VisemeOrderError";
  }
};
function createMouthWriteGuard() {
  let pose = false;
  let viseme = false;
  return {
    beginFrame() {
      pose = false;
      viseme = false;
    },
    poseWritten() {
      pose = true;
    },
    visemeWritten() {
      if (!pose) throw new VisemeOrderError();
      viseme = true;
    },
    isOrdered() {
      return !viseme || pose;
    }
  };
}
function compositeVisemesLast(hooks, state, frame) {
  hooks.writeExpressionPose(state);
  hooks.writeViseme(frame.viseme, clamp01(frame.amplitude ?? 0));
}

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

// src/reducer.ts
var NEUTRAL_EXPRESSION_KEY = "neutral";
function createInitialState(options = {}) {
  return {
    entityId: options.entityId ?? null,
    expression: {
      key: NEUTRAL_EXPRESSION_KEY,
      set: null,
      source: null,
      intensity: 1,
      dominantEmotion: null,
      entityId: null,
      messageId: null
    },
    stance: null,
    appearance: null,
    speaking: { active: false, amplitude: 0, viseme: null, startedAt: null, until: null },
    listening: false,
    thinking: false,
    lastEventAt: null,
    warnings: [],
    vocabulary: options.vocabulary ?? null,
    view: initialViewState(),
    builtInStyle: null,
    poseProbe: { headYaw: 0, headPitch: 0, headRoll: 0, hipsYaw: 0 },
    gaze: { kind: "none", yaw: 0, pitch: 0, headShare: 0 },
    life: { idle: "none" }
  };
}
function initialViewState() {
  return {
    current: cloneViewPreset(VIEW_DEFAULTS.body),
    target: cloneViewPreset(VIEW_DEFAULTS.body),
    name: VIEW_BODY_NAME,
    source: "default",
    override: false
  };
}
function setViewCurrent(state, current) {
  if (viewsEqual(state.view.current, current)) return state;
  return {
    ...state,
    view: {
      ...state.view,
      current: { center: [current.center[0], current.center[1]], scale: current.scale }
    }
  };
}
function clampAmplitude(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}
function expressionIntensity(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  if (value <= 0) return 0;
  if (value >= 10) return 1;
  return value / 10;
}
function dominantEmotionOf(payload) {
  return typeof payload.dominant_emotion === "string" && payload.dominant_emotion.trim() !== "" ? payload.dominant_emotion.trim() : null;
}
function addWarning(list, code, detail, at) {
  if (list.some((warning) => warning.code === code && warning.detail === detail)) {
    return list;
  }
  return [...list, { code, detail, at }];
}
function keysOf(entries) {
  if (!Array.isArray(entries)) return [];
  const keys = [];
  for (const entry of entries) {
    if (entry && typeof entry.key === "string" && entry.key !== "") keys.push(entry.key);
  }
  return keys;
}
function parseKeyList(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null) return [];
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((item) => typeof item === "string");
  } catch {
    return null;
  }
}
function vocabularyFromExpressionSet(payload) {
  const expressions = keysOf(payload.effective_set?.expressions);
  const stances = keysOf(payload.effective_set?.stances);
  return {
    set: payload.plugin_id ? `plugin:${payload.plugin_id}` : "character",
    pluginId: payload.plugin_id ?? null,
    expressions,
    stances,
    mergeNote: Array.isArray(payload.merge_note) ? payload.merge_note : []
  };
}
function applyVocabularyStamp(vocabulary, ref) {
  if (!ref || typeof ref.set !== "string" || ref.set === "") return vocabulary;
  return { ...vocabulary, set: ref.set };
}
function resolveExpressionKey(key, vocabulary) {
  if (key === "") return { key: "", warning: null };
  if (!vocabulary || vocabulary.expressions.length === 0) return { key, warning: null };
  if (vocabulary.expressions.includes(key)) return { key, warning: null };
  return { key: NEUTRAL_EXPRESSION_KEY, warning: "unknown_expression_key" };
}
function resolveStanceKey(key, vocabulary) {
  if (key === "") return { key: null, warning: null };
  if (!vocabulary || vocabulary.stances.length === 0) return { key, warning: null };
  if (vocabulary.stances.includes(key)) return { key, warning: null };
  return { key: null, warning: "unknown_stance_key" };
}
function appearanceFromBinding(binding, warnings, at) {
  if (!binding || typeof binding.id !== "string") {
    return { appearance: null, warnings };
  }
  const expressionKeys = parseKeyList(binding.expression_keys_json);
  const stanceKeys = parseKeyList(binding.stance_keys_json);
  if (expressionKeys === null) {
    warnings = addWarning(warnings, "malformed_expression_keys", binding.id, at);
  }
  if (stanceKeys === null) {
    warnings = addWarning(warnings, "malformed_stance_keys", binding.id, at);
  }
  return {
    appearance: {
      bindingId: binding.id,
      libraryItemId: binding.library_item_id ?? "",
      label: binding.label ?? "",
      visibility: binding.visibility ?? "",
      expressionKeys: expressionKeys ?? [],
      stanceKeys: stanceKeys ?? [],
      preview: null,
      reason: null
    },
    warnings
  };
}
function isPerceptionUtterance(payload) {
  return payload?.type === "UTTERANCE_PERCEPTION";
}
function speakingDurationMs(payload) {
  const seconds = payload?.audio_duration;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds * 1e3);
}
function reduce(state, event) {
  const at = event.t ?? state.lastEventAt;
  switch (event.type) {
    case "AI_EXPRESSION_UPDATE": {
      const payload = event.payload ?? {};
      if (!acceptsEntity(state, payload.entity_id)) {
        return warn(state, "foreign_entity", payload.entity_id ?? null, at);
      }
      const requestedKey = typeof payload.expression_key === "string" ? payload.expression_key : "";
      const resolved = resolveExpressionKey(requestedKey, state.vocabulary);
      const stance = resolveStanceKey(
        typeof payload.stance_key === "string" ? payload.stance_key : "",
        state.vocabulary
      );
      let warnings = state.warnings;
      if (resolved.warning) {
        warnings = addWarning(warnings, resolved.warning, requestedKey, at);
      }
      if (stance.warning) {
        warnings = addWarning(warnings, stance.warning, payload.stance_key ?? null, at);
      }
      const expression = {
        key: resolved.key === "" ? state.expression.key : resolved.key,
        set: typeof payload.expression_set === "string" && payload.expression_set !== "" ? payload.expression_set : state.expression.set,
        source: typeof payload.source === "string" && payload.source !== "" ? payload.source : state.expression.source,
        intensity: expressionIntensity(payload.dominant_intensity),
        dominantEmotion: dominantEmotionOf(payload),
        entityId: typeof payload.entity_id === "string" && payload.entity_id !== "" ? payload.entity_id : state.expression.entityId,
        messageId: typeof payload.message_id === "string" && payload.message_id !== "" ? payload.message_id : state.expression.messageId
      };
      const nextStance = typeof payload.stance_key === "string" ? stance.key : state.stance;
      const nextKey = resolved.key === "" ? state.expression.key : resolved.key;
      const strongChange = nextKey !== state.expression.key && nextKey !== NEUTRAL_EXPRESSION_KEY;
      return {
        ...state,
        expression,
        stance: nextStance,
        view: strongChange && state.view.override ? { ...state.view, override: false } : state.view,
        lastEventAt: at,
        warnings
      };
    }
    case "APPEARANCE_UPDATE": {
      const payload = event.payload;
      if (!acceptsEntity(state, payload?.entity_id)) {
        return warn(state, "foreign_entity", payload?.entity_id ?? null, at);
      }
      const appearanceId = payload?.appearance_id;
      if (typeof appearanceId !== "string" || appearanceId === "") {
        return warn(state, "unhandled_event", "APPEARANCE_UPDATE without appearance_id", at);
      }
      const preview = payload.preview ? {
        posterUrl: payload.preview.poster_url ?? null,
        generatedImageRef: payload.preview.generated_image_ref ?? null
      } : null;
      const document = parseAppearanceDocument(payload);
      const documentLookIdValue = document ? documentLookId(document) : null;
      const next = {
        bindingId: payload.binding_id ?? appearanceId,
        libraryItemId: documentLookIdValue ?? appearanceId,
        label: state.appearance?.label ?? "",
        visibility: state.appearance?.visibility ?? "",
        expressionKeys: state.appearance?.expressionKeys ?? [],
        stanceKeys: state.appearance?.stanceKeys ?? [],
        preview,
        reason: payload.reason ?? null
      };
      return { ...state, appearance: next, lastEventAt: at };
    }
    case "EXPRESSION_SET": {
      const vocabulary = applyVocabularyStamp(
        vocabularyFromExpressionSet(event.payload),
        void 0
      );
      return { ...state, vocabulary, lastEventAt: at };
    }
    case "ENTITY_UTTERANCE":
    case "ENTITY_UTTERANCE_EDIT": {
      const payload = event.payload;
      if (!payload) return { ...state, lastEventAt: at };
      if (isPerceptionUtterance(payload)) return { ...state, lastEventAt: at };
      if (!isSelfUtterance(state, payload.entity_id)) return { ...state, lastEventAt: at };
      const durationMs = speakingDurationMs(payload);
      const until = durationMs > 0 && at !== null ? at + durationMs : state.speaking.until;
      const opensSpeaking = state.speaking.active !== true;
      return {
        ...state,
        speaking: {
          active: true,
          amplitude: state.speaking.amplitude,
          viseme: state.speaking.viseme,
          startedAt: at,
          until
        },
        // Speaking starting is an activity event: it ends a gesture override.
        view: opensSpeaking && state.view.override ? { ...state.view, override: false } : state.view,
        lastEventAt: at
      };
    }
    case "STT_SPEECH_STARTED":
    case "STT_START_LISTEN":
      return { ...state, listening: true, lastEventAt: at };
    case "STT_SPEECH_STOPPED":
    case "STT_STOP_LISTEN":
      return { ...state, listening: false, lastEventAt: at };
    case "TYPING_INDICATOR": {
      const payload = event.payload;
      if (!acceptsEntity(state, payload?.entity_id)) {
        return warn(state, "foreign_entity", payload?.entity_id ?? null, at);
      }
      return { ...state, thinking: payload?.is_typing === true, lastEventAt: at };
    }
    case "AVATAR_V1_REQUEST_CAPABILITIES": {
      if (!acceptsEntity(state, event.payload?.entity_id)) {
        return warn(state, "foreign_entity", event.payload?.entity_id ?? null, at);
      }
      return { ...state, lastEventAt: at };
    }
    case "AVATAR_V1_PRESENCE_REJECTED": {
      if (!acceptsEntity(state, event.payload?.entity_id)) {
        return warn(state, "foreign_entity", event.payload?.entity_id ?? null, at);
      }
      return { ...state, lastEventAt: at };
    }
    case "AVATAR_V1_REGISTER_EXPRESSIONS":
    case "AVATAR_V1_REGISTER_STANCES":
      return { ...state, lastEventAt: at };
    case STAGE_LOCAL_EVENT_TYPE.SNAPSHOT:
      return applySnapshot(state, event.payload, at);
    case STAGE_LOCAL_EVENT_TYPE.HOST_VISEME: {
      const payload = event.payload;
      const viseme = payload?.viseme == null ? null : normalizeViseme(payload.viseme);
      let warnings = state.warnings;
      if (payload?.viseme != null && viseme === null) {
        warnings = addWarning(warnings, "unknown_viseme", String(payload.viseme), at);
      }
      let amplitude = state.speaking.amplitude;
      if (payload?.amplitude !== void 0) {
        const clamped = clampAmplitude(payload.amplitude);
        if (clamped === null) {
          warnings = addWarning(warnings, "invalid_amplitude", String(payload.amplitude), at);
        } else {
          amplitude = clamped;
        }
      }
      return {
        ...state,
        speaking: { ...state.speaking, viseme, amplitude },
        lastEventAt: at,
        warnings
      };
    }
    case STAGE_LOCAL_EVENT_TYPE.HOST_PLAYBACK: {
      const active = event.payload?.active === true;
      if (active) {
        const durationMs = event.payload?.duration_ms;
        const until = typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0 && at !== null ? at + durationMs : state.speaking.until;
        const opensSpeaking = state.speaking.active !== true;
        return {
          ...state,
          speaking: { ...state.speaking, active: true, startedAt: at, until },
          view: opensSpeaking && state.view.override ? { ...state.view, override: false } : state.view,
          lastEventAt: at
        };
      }
      return {
        ...state,
        speaking: { active: false, amplitude: 0, viseme: null, startedAt: null, until: null },
        lastEventAt: at
      };
    }
    case STAGE_LOCAL_EVENT_TYPE.VIEW_CHANGE:
      return applyViewChange(state, event.payload, at);
    case STAGE_LOCAL_EVENT_TYPE.SET_GARMENTS: {
      const action = parseSetGarmentsPayload(event.payload);
      if (!action) {
        return warn(state, "unhandled_event", "setGarments without a valid payload", at);
      }
      return { ...state, lastEventAt: at };
    }
    case STAGE_LOCAL_EVENT_TYPE.SET_BLINK: {
      const action = parseSetBlinkPayload(event.payload);
      if (!action) {
        return warn(state, "unhandled_event", "setBlink without a valid payload", at);
      }
      return { ...state, lastEventAt: at };
    }
    case STAGE_LOCAL_EVENT_TYPE.SET_RENDER: {
      const issues = [];
      const action = parseSetRenderPayload(event.payload, issues);
      if (!action) {
        return warn(state, "unhandled_event", "setRender without a valid payload", at);
      }
      let warnings = state.warnings;
      for (const issue of issues) {
        warnings = addWarning(
          warnings,
          "invalid_render",
          `${issue.path}: ${issue.message}`,
          at
        );
      }
      return { ...state, warnings, lastEventAt: at };
    }
    case STAGE_LOCAL_EVENT_TYPE.SET_POSE_PROBE: {
      const issues = [];
      const action = parseSetPoseProbePayload(event.payload, issues);
      if (!action) {
        return warn(state, "unhandled_event", "setPoseProbe without a valid payload", at);
      }
      let warnings = state.warnings;
      for (const issue of issues) {
        warnings = addWarning(
          warnings,
          "invalid_pose_probe",
          `${issue.path}: ${issue.message}`,
          at
        );
      }
      return { ...state, warnings, lastEventAt: at };
    }
    default: {
      return state;
    }
  }
}
function reduceAll(state, events) {
  let next = state;
  for (const event of events) next = reduce(next, event);
  return next;
}
function applyViewChange(state, payload, at) {
  if (!payload || payload.view === void 0) {
    return { ...state, lastEventAt: at };
  }
  if (payload.view === null || payload.view === "") {
    return {
      ...state,
      view: {
        current: state.view.current,
        target: cloneViewPreset(VIEW_DEFAULTS.body),
        name: VIEW_BODY_NAME,
        source: "default",
        override: false
      },
      lastEventAt: at
    };
  }
  const source = payload.source === "default" || payload.source === "auto" || payload.source === "gesture" || payload.source === "host" ? payload.source : "host";
  const override = typeof payload.override === "boolean" ? payload.override : source !== "auto" && source !== "default";
  if (typeof payload.view === "string") {
    const name = payload.view.trim();
    const builtin = name === VIEW_BODY_NAME ? VIEW_DEFAULTS.body : name === VIEW_FACE_NAME ? VIEW_DEFAULTS.face : void 0;
    if (!builtin) {
      return warn(state, "unknown_view", name, at);
    }
    return {
      ...state,
      view: {
        current: state.view.current,
        target: cloneViewPreset(builtin),
        name,
        source,
        override
      },
      lastEventAt: at
    };
  }
  const resolved = resolveViewTarget({}, payload.view);
  if (!resolved) {
    return warn(state, "invalid_view", null, at);
  }
  const recordedName = typeof payload.name === "string" && payload.name.trim() !== "" ? payload.name.trim() : null;
  return {
    ...state,
    view: {
      current: state.view.current,
      target: resolved,
      name: recordedName,
      source,
      override
    },
    lastEventAt: at
  };
}
function warn(state, code, detail, at) {
  return {
    ...state,
    lastEventAt: at,
    warnings: addWarning(state.warnings, code, detail, at)
  };
}
function acceptsEntity(state, entityId) {
  if (typeof entityId !== "string" || entityId === "") return true;
  if (state.entityId === null || state.entityId === "") return true;
  return state.entityId === entityId;
}
function isSelfUtterance(state, entityId) {
  if (typeof entityId !== "string" || entityId === "") return true;
  if (state.entityId === null || state.entityId === "") return true;
  return state.entityId === entityId;
}
function applySnapshot(state, snapshot, at) {
  if (!snapshot || typeof snapshot !== "object") {
    return warn(state, "unhandled_event", "stage/snapshot without payload", at);
  }
  const entityId = typeof snapshot.entity_id === "string" && snapshot.entity_id !== "" ? snapshot.entity_id : state.entityId;
  let next = { ...state, entityId };
  if (next.vocabulary) {
    next = {
      ...next,
      vocabulary: applyVocabularyStamp(next.vocabulary, snapshot.expression_set_ref)
    };
  }
  const anchor = snapshot.current_expression;
  if (anchor && typeof anchor === "object") {
    const requestedKey = typeof anchor.expression_key === "string" ? anchor.expression_key : "";
    const resolved = resolveExpressionKey(requestedKey, next.vocabulary);
    const stance = resolveStanceKey(
      typeof anchor.stance_key === "string" ? anchor.stance_key : "",
      next.vocabulary
    );
    let warnings = next.warnings;
    if (resolved.warning) {
      warnings = addWarning(warnings, resolved.warning, requestedKey, at);
    }
    if (stance.warning) {
      warnings = addWarning(warnings, stance.warning, anchor.stance_key ?? null, at);
    }
    next = {
      ...next,
      warnings,
      expression: {
        key: resolved.key === "" ? next.expression.key : resolved.key,
        set: anchor.expression_set ?? next.expression.set,
        source: anchor.source ?? next.expression.source,
        intensity: expressionIntensity(anchor.dominant_intensity),
        dominantEmotion: dominantEmotionOf(anchor),
        entityId: anchor.entity_id ?? next.expression.entityId,
        messageId: anchor.message_id ?? next.expression.messageId
      },
      stance: typeof anchor.stance_key === "string" ? stance.key : next.stance
    };
  }
  if (snapshot.active_appearance === null) {
    next = { ...next, appearance: null };
  } else if (snapshot.active_appearance) {
    const projected = appearanceFromBinding(snapshot.active_appearance, next.warnings, at);
    next = { ...next, appearance: projected.appearance, warnings: projected.warnings };
  }
  return { ...next, lastEventAt: at };
}

// src/lipsync.ts
var SILENCE_VISEME = "sil";
var VISEME_CLASSIFIER_TUNING = Object.freeze({
  confirmFrames: 2,
  silenceRms: 0.02,
  quietRmsMax: 0.09,
  quietMidShare: 0.45,
  fricativeShare: 0.4,
  uMaxLowShare: 0.22,
  minBandEnergy: 1e-4
});
function clamp012(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}
function resolveTuning(overrides) {
  if (!overrides || typeof overrides !== "object") return VISEME_CLASSIFIER_TUNING;
  return Object.freeze({ ...VISEME_CLASSIFIER_TUNING, ...overrides });
}
function classifyWith(config, rms, bands) {
  if (!Number.isFinite(rms) || rms <= config.silenceRms) return SILENCE_VISEME;
  const low = clamp012(bands?.low);
  const midMid = clamp012(bands?.midMid);
  const midHigh = clamp012(bands?.midHigh);
  const high = clamp012(bands?.high);
  const total = low + midMid + midHigh + high;
  if (total <= config.minBandEnergy) return SILENCE_VISEME;
  const lowShare = low / total;
  const midMidShare = midMid / total;
  const midHighShare = midHigh / total;
  const highShare = high / total;
  const midShare = midMidShare + midHighShare + highShare;
  if (rms < config.quietRmsMax && midShare >= config.quietMidShare) {
    const fricativeShare = midHighShare + highShare;
    return fricativeShare >= config.fricativeShare ? "FV" : "MB";
  }
  if (lowShare >= midMidShare && lowShare >= midHighShare && lowShare >= highShare) {
    return "aa";
  }
  if (midMidShare >= midHighShare && midMidShare >= highShare) {
    return "O";
  }
  if (midHighShare >= highShare) {
    return lowShare <= config.uMaxLowShare ? "U" : "E";
  }
  return "I";
}
function classifyViseme(rms, bands, tuning) {
  return classifyWith(resolveTuning(tuning), rms, bands);
}
function createVisemeClassifier(tuning) {
  const config = resolveTuning(tuning);
  const confirmFrames = Math.max(1, Math.floor(config.confirmFrames));
  let current = SILENCE_VISEME;
  let candidate = null;
  let candidateFrames = 0;
  return {
    classify(rms, bands) {
      const instant = classifyWith(config, rms, bands);
      if (instant === current) {
        candidate = null;
        candidateFrames = 0;
        return { viseme: current, changed: false };
      }
      if (instant === candidate) {
        candidateFrames += 1;
      } else {
        candidate = instant;
        candidateFrames = 1;
      }
      if (candidateFrames >= confirmFrames) {
        current = instant;
        candidate = null;
        candidateFrames = 0;
        return { viseme: current, changed: true };
      }
      return { viseme: current, changed: false };
    },
    current: () => current,
    pending: () => candidate,
    reset(viseme = SILENCE_VISEME) {
      current = isViseme(viseme) ? viseme : SILENCE_VISEME;
      candidate = null;
      candidateFrames = 0;
    }
  };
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
  const key = normalizeVariant2(variant);
  if (registry.has(key) && options.override !== true) {
    throw new DuplicateAdapterError(key);
  }
  registry.set(key, factory);
}
function unregisterAdapter(variant) {
  return registry.delete(normalizeVariant2(variant));
}
function getAdapterFactory(variant) {
  return registry.get(normalizeVariant2(variant));
}
function hasAdapter(variant) {
  return registry.has(normalizeVariant2(variant));
}
function listAdapterVariants() {
  return [...registry.keys()];
}
function resetAdapterRegistry() {
  registry.clear();
}
function normalizeVariant2(variant) {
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

// src/gestures.ts
function attachViewGestures(element, stage, options = {}) {
  const faceView = options.faceView ?? VIEW_FACE_NAME;
  const bodyView = options.bodyView ?? VIEW_BODY_NAME;
  const maxScale = typeof options.maxScale === "number" && Number.isFinite(options.maxScale) && options.maxScale >= 1 ? options.maxScale : VIEW_SCALE_LIMITS.max;
  const transitionMs = typeof options.transitionMs === "number" && Number.isFinite(options.transitionMs) ? Math.max(0, options.transitionMs) : VIEW_TRANSITION_MS;
  const clock = options.now ?? (() => Date.now());
  const doubleTapMs = options.doubleTapMs ?? 300;
  const doubleTapDistancePx = options.doubleTapDistancePx ?? 32;
  const tapSlopPx = options.tapSlopPx ?? 10;
  const pointers = /* @__PURE__ */ new Map();
  let mode = "none";
  let activeView = null;
  let panStart = null;
  let pinchStart = null;
  let lastTap = null;
  let sequenceMultiTouch = false;
  let destroyed = false;
  const previousTouchAction = element.style?.touchAction;
  const currentView = () => {
    const state = stage.getState();
    return cloneViewPreset(state.view.current);
  };
  const rectOf = () => {
    const fromElement = element.getBoundingClientRect?.();
    if (fromElement && fromElement.width > 0 && fromElement.height > 0) {
      return {
        left: fromElement.left,
        top: fromElement.top,
        width: fromElement.width,
        height: fromElement.height
      };
    }
    const width = typeof element.clientWidth === "number" && element.clientWidth > 0 ? element.clientWidth : typeof element.width === "number" && element.width > 0 ? element.width : 0;
    const height = typeof element.clientHeight === "number" && element.clientHeight > 0 ? element.clientHeight : typeof element.height === "number" && element.height > 0 ? element.height : 0;
    return { left: 0, top: 0, width, height };
  };
  const metricsFor = (rect) => {
    const supplied = options.getMetrics?.() ?? stage.adapter?.getViewMetrics?.() ?? null;
    if (supplied && supplied.viewport.width > 0 && supplied.viewport.height > 0 && supplied.content.width > 0 && supplied.content.height > 0) {
      return supplied;
    }
    const width = rect.width > 0 ? rect.width : 1;
    const height = rect.height > 0 ? rect.height : 1;
    const aspect = options.artboardAspect;
    if (typeof aspect === "number" && Number.isFinite(aspect) && aspect > 0) {
      const fitsWidth = width / height <= aspect;
      const content = fitsWidth ? { width, height: width / aspect } : { width: height * aspect, height };
      return { viewport: { width, height }, content };
    }
    return { viewport: { width, height }, content: { width, height } };
  };
  const toMetricsPoint = (clientX, clientY, rect, metrics) => {
    const localX = clientX - rect.left;
    const localY = clientY - rect.top;
    const scaleX = rect.width > 0 ? metrics.viewport.width / rect.width : 1;
    const scaleY = rect.height > 0 ? metrics.viewport.height / rect.height : 1;
    return [localX * scaleX, localY * scaleY];
  };
  const dispatchView = (view, durationMs, name) => {
    if (destroyed) return;
    const payload = typeof view === "string" ? { view, name: name ?? null, source: "gesture", override: true, durationMs } : {
      view: cloneViewPreset(view),
      name: name ?? null,
      source: "gesture",
      override: true,
      durationMs
    };
    try {
      stage.dispatch({ type: "view_change", payload, t: clock() });
    } catch {
    }
  };
  const pointerId = (event) => typeof event.pointerId === "number" ? event.pointerId : 0;
  const beginGesture = () => {
    activeView = currentView();
  };
  const centroidAndDistance = (ids, rect, metrics) => {
    const a = pointers.get(ids[0]);
    const b = pointers.get(ids[1]);
    if (!a || !b) return { centroid: [0, 0], distance: 0 };
    const pa = toMetricsPoint(a.x, a.y, rect, metrics);
    const pb = toMetricsPoint(b.x, b.y, rect, metrics);
    return {
      centroid: [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2],
      distance: Math.hypot(pb[0] - pa[0], pb[1] - pa[1])
    };
  };
  const startPinch = () => {
    const entries = [...pointers.values()];
    const ids = [entries[0].id, entries[1].id];
    const rect = rectOf();
    const metrics = metricsFor(rect);
    const start = centroidAndDistance(ids, rect, metrics);
    if (!activeView) beginGesture();
    pinchStart = {
      ids,
      view: cloneViewPreset(activeView),
      centroid: start.centroid,
      distance: start.distance
    };
    mode = "pinch";
    sequenceMultiTouch = true;
  };
  const onPointerDown = (event) => {
    if (destroyed) return;
    event.preventDefault?.();
    const id = pointerId(event);
    if (!pointers.has(id)) {
      pointers.set(id, {
        id,
        x: event.clientX,
        y: event.clientY,
        startX: event.clientX,
        startY: event.clientY,
        moved: false
      });
      try {
        element.setPointerCapture?.(id);
      } catch {
      }
    }
    if (pointers.size === 1) {
      sequenceMultiTouch = false;
      beginGesture();
      panStart = { view: cloneViewPreset(activeView), x: event.clientX, y: event.clientY };
      mode = "pan";
      pinchStart = null;
    } else if (pointers.size === 2) {
      startPinch();
    }
  };
  const onPointerMove = (event) => {
    if (destroyed) return;
    event.preventDefault?.();
    const id = pointerId(event);
    const record = pointers.get(id);
    if (!record) return;
    record.x = event.clientX;
    record.y = event.clientY;
    if (Math.hypot(record.x - record.startX, record.y - record.startY) > tapSlopPx) {
      record.moved = true;
    }
    if (mode === "pinch" && pinchStart && pointers.size >= 2) {
      const rect = rectOf();
      const metrics = metricsFor(rect);
      if (!pointers.has(pinchStart.ids[0]) || !pointers.has(pinchStart.ids[1])) {
        startPinch();
        return;
      }
      const current = centroidAndDistance(pinchStart.ids, rect, metrics);
      const next = pinchView(
        pinchStart.view,
        pinchStart.centroid,
        pinchStart.distance,
        current.centroid,
        current.distance,
        metrics.content,
        metrics.viewport,
        { maxScale }
      );
      activeView = next;
      dispatchView(next, 0, null);
      return;
    }
    if (mode === "pan" && panStart && activeView) {
      if (panStart.view.scale <= 1 + 1e-3) return;
      const rect = rectOf();
      const metrics = metricsFor(rect);
      const dx = event.clientX - panStart.x;
      const dy = event.clientY - panStart.y;
      const scaleX = rect.width > 0 ? metrics.viewport.width / rect.width : 1;
      const scaleY = rect.height > 0 ? metrics.viewport.height / rect.height : 1;
      const next = panViewBy(panStart.view, dx * scaleX, dy * scaleY, metrics.content, {
        maxScale
      });
      activeView = next;
      dispatchView(next, 0, null);
    }
  };
  const toggleView = () => {
    const state = stage.getState();
    const next = state.view.name === faceView ? bodyView : faceView;
    activeView = null;
    dispatchView(next, transitionMs, next);
  };
  const onPointerEnd = (event, cancelled) => {
    if (destroyed) return;
    const id = pointerId(event);
    const record = pointers.get(id);
    if (!record) return;
    const isTap = !cancelled && !record.moved && !sequenceMultiTouch && pointers.size === 1;
    pointers.delete(id);
    try {
      element.releasePointerCapture?.(id);
    } catch {
    }
    if (isTap) {
      const at = clock();
      const x = typeof event.clientX === "number" ? event.clientX : record.x;
      const y = typeof event.clientY === "number" ? event.clientY : record.y;
      if (lastTap && at - lastTap.at >= 0 && at - lastTap.at <= doubleTapMs && Math.hypot(x - lastTap.x, y - lastTap.y) <= doubleTapDistancePx) {
        lastTap = null;
        toggleView();
        pointers.clear();
        mode = "none";
        panStart = null;
        pinchStart = null;
        return;
      }
      lastTap = { at, x, y };
    } else {
      lastTap = null;
    }
    if (pointers.size === 0) {
      mode = "none";
      panStart = null;
      pinchStart = null;
    } else if (pointers.size === 1) {
      const remaining = [...pointers.values()][0];
      pinchStart = null;
      beginGesture();
      panStart = { view: cloneViewPreset(activeView), x: remaining.x, y: remaining.y };
      mode = "pan";
    }
  };
  const onPointerUp = (event) => {
    onPointerEnd(event, false);
  };
  const onPointerCancel = (event) => {
    onPointerEnd(event, true);
  };
  const onTouchMove = (event) => {
    event.preventDefault?.();
  };
  if (element.style) {
    element.style.touchAction = "none";
  }
  const listenerOptions = { passive: false };
  element.addEventListener("pointerdown", onPointerDown, listenerOptions);
  element.addEventListener("pointermove", onPointerMove, listenerOptions);
  element.addEventListener("pointerup", onPointerUp, listenerOptions);
  element.addEventListener("pointercancel", onPointerCancel, listenerOptions);
  element.addEventListener("touchmove", onTouchMove, listenerOptions);
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      element.removeEventListener("pointerdown", onPointerDown, listenerOptions);
      element.removeEventListener("pointermove", onPointerMove, listenerOptions);
      element.removeEventListener("pointerup", onPointerUp, listenerOptions);
      element.removeEventListener("pointercancel", onPointerCancel, listenerOptions);
      element.removeEventListener("touchmove", onTouchMove, listenerOptions);
      if (element.style) {
        element.style.touchAction = previousTouchAction ?? "";
      }
      pointers.clear();
      mode = "none";
      panStart = null;
      pinchStart = null;
      activeView = null;
      lastTap = null;
    },
    isActive() {
      return mode !== "none";
    }
  };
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

// src/bridge.ts
var BRIDGE_MESSAGE_TYPE = {
  /** host -> stage: one stage/engine event. */
  STAGE_EVENT: "stage/event",
  /** stage -> host: render telemetry projection. */
  STAGE_STATE: "stage/state",
  /** stage -> host: handshake, adapter mounted and first frame rendered. */
  STAGE_READY: "stage/ready",
  /** host -> stage (and stage -> host as a query) shared-clock message. */
  HOST_CLOCK: "host/clock"
};
function encodeEnvelope(envelope) {
  return JSON.stringify(envelope);
}
var KNOWN_MESSAGE_TYPES = Object.values(BRIDGE_MESSAGE_TYPE);
function decodeEnvelope(raw) {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { ok: false, error: "malformed JSON" };
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "envelope must be an object" };
  }
  const candidate = value;
  if (candidate.v !== BRIDGE_ENVELOPE_VERSION) {
    return { ok: false, error: `unsupported envelope version: ${String(candidate.v)}` };
  }
  if (typeof candidate.type !== "string" || !KNOWN_MESSAGE_TYPES.includes(candidate.type)) {
    return { ok: false, error: `unknown envelope type: ${String(candidate.type)}` };
  }
  const envelope = value;
  if (envelope.type === BRIDGE_MESSAGE_TYPE.STAGE_EVENT) {
    const event = envelope.event;
    if (!event || typeof event.type !== "string" || !STAGE_EVENT_TYPES.includes(event.type)) {
      return { ok: false, error: "stage/event carries no known event type" };
    }
  }
  if (envelope.type === BRIDGE_MESSAGE_TYPE.STAGE_STATE && !envelope.state) {
    return { ok: false, error: "stage/state carries no state" };
  }
  return { ok: true, envelope };
}
function toWireState(state) {
  return {
    entity_id: state.entityId,
    expression_key: state.expression.key,
    expression_set: state.expression.set,
    expression_source: state.expression.source,
    stance_key: state.stance,
    appearance_binding_id: state.appearance?.bindingId ?? null,
    speaking: {
      active: state.speaking.active,
      amplitude: state.speaking.amplitude,
      viseme: state.speaking.viseme
    },
    listening: state.listening,
    thinking: state.thinking,
    gaze: {
      kind: state.gaze.kind,
      yaw: state.gaze.yaw,
      pitch: state.gaze.pitch,
      headShare: state.gaze.headShare
    },
    last_event_at: state.lastEventAt,
    warnings: state.warnings.length,
    view: {
      current: {
        center: [state.view.current.center[0], state.view.current.center[1]],
        scale: state.view.current.scale
      },
      target: {
        center: [state.view.target.center[0], state.view.target.center[1]],
        scale: state.view.target.scale
      },
      name: state.view.name,
      source: state.view.source,
      override: state.view.override
    },
    built_in_style: state.builtInStyle
  };
}
var BRIDGE_CHANNEL = {
  EXPRESSION: "expression",
  APPEARANCE: "appearance",
  VISEME: "viseme",
  STATE: "state",
  CONTROL: "control"
};
function channelOf(envelope) {
  if (envelope.type === BRIDGE_MESSAGE_TYPE.STAGE_EVENT) {
    switch (envelope.event.type) {
      case STAGE_LOCAL_EVENT_TYPE.HOST_VISEME:
        return BRIDGE_CHANNEL.VISEME;
      case "APPEARANCE_UPDATE":
      case STAGE_LOCAL_EVENT_TYPE.SET_GARMENTS:
      case STAGE_LOCAL_EVENT_TYPE.SET_BLINK:
      case STAGE_LOCAL_EVENT_TYPE.SET_RENDER:
        return BRIDGE_CHANNEL.APPEARANCE;
      case "AI_EXPRESSION_UPDATE":
      case "EXPRESSION_SET":
        return BRIDGE_CHANNEL.EXPRESSION;
      case STAGE_LOCAL_EVENT_TYPE.VIEW_CHANGE:
        return BRIDGE_CHANNEL.STATE;
      default:
        return BRIDGE_CHANNEL.STATE;
    }
  }
  if (envelope.type === BRIDGE_MESSAGE_TYPE.STAGE_STATE) return BRIDGE_CHANNEL.STATE;
  return BRIDGE_CHANNEL.CONTROL;
}
var DEFAULT_BRIDGE_INTERVAL_MS = 1e3 / 60;
var CHANNEL_ORDER = [
  BRIDGE_CHANNEL.CONTROL,
  BRIDGE_CHANNEL.EXPRESSION,
  BRIDGE_CHANNEL.APPEARANCE,
  BRIDGE_CHANNEL.STATE,
  BRIDGE_CHANNEL.VISEME
];
function createBridgeBatcher(options = {}) {
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_BRIDGE_INTERVAL_MS;
  const clock = options.now ?? (() => Date.now());
  const maxPerFlush = options.maxEnvelopesPerFlush ?? 16;
  const pending = /* @__PURE__ */ new Map();
  const counters = { enqueued: 0, flushed: 0, coalesced: 0, dropped: 0 };
  let lastFlushAt = null;
  const orderedPending = () => {
    const ordered = [];
    for (const channel of CHANNEL_ORDER) {
      const queued = pending.get(channel);
      if (queued) ordered.push(...queued);
    }
    return ordered;
  };
  return {
    enqueue(envelope) {
      const channel = channelOf(envelope);
      const existing = pending.get(channel);
      counters.enqueued += 1;
      if (!existing) {
        pending.set(channel, [envelope]);
        return;
      }
      if (channel === BRIDGE_CHANNEL.STATE) {
        existing.push(envelope);
        return;
      }
      counters.coalesced += 1;
      pending.set(channel, [mergeEnvelopes(existing[0], envelope)]);
    },
    flush(flushOptions = {}) {
      const now = flushOptions.now ?? clock();
      if (flushOptions.force !== true) {
        if (lastFlushAt !== null && now - lastFlushAt < minIntervalMs) return [];
      }
      if (pending.size === 0) {
        lastFlushAt = now;
        return [];
      }
      const ordered = orderedPending();
      pending.clear();
      lastFlushAt = now;
      const emitted = ordered.slice(0, Math.max(1, maxPerFlush));
      for (const dropped of ordered.slice(emitted.length)) {
        counters.dropped += 1;
        options.onDrop?.(dropped);
      }
      counters.flushed += emitted.length;
      return emitted;
    },
    due(now = clock()) {
      if (pending.size === 0) return false;
      return lastFlushAt === null || now - lastFlushAt >= minIntervalMs;
    },
    pending() {
      return orderedPending();
    },
    pendingCount() {
      let count = 0;
      for (const queued of pending.values()) count += queued.length;
      return count;
    },
    stats() {
      return { ...counters };
    },
    clear() {
      pending.clear();
    }
  };
}
function mergeEnvelopes(existing, next) {
  if (existing.type === BRIDGE_MESSAGE_TYPE.STAGE_EVENT && next.type === BRIDGE_MESSAGE_TYPE.STAGE_EVENT && existing.event.type === STAGE_LOCAL_EVENT_TYPE.HOST_VISEME && next.event.type === STAGE_LOCAL_EVENT_TYPE.HOST_VISEME) {
    const previousAmplitude = existing.event.payload.amplitude ?? 0;
    const nextAmplitude = next.event.payload.amplitude ?? 0;
    return {
      ...next,
      event: {
        ...next.event,
        payload: {
          viseme: next.event.payload.viseme,
          amplitude: Math.max(previousAmplitude, nextAmplitude)
        }
      }
    };
  }
  return next;
}
function createHostClock(options = {}) {
  const clock = options.now ?? (() => Date.now());
  let offsetMs = null;
  return {
    get offsetMs() {
      return offsetMs;
    },
    get synced() {
      return offsetMs !== null;
    },
    apply(envelope) {
      if (!envelope || typeof envelope.t !== "number" || !Number.isFinite(envelope.t)) {
        return null;
      }
      const rtt = typeof envelope.roundTripMs === "number" && Number.isFinite(envelope.roundTripMs) ? Math.max(0, envelope.roundTripMs) : 0;
      offsetMs = envelope.t + rtt / 2 - clock();
      return offsetMs;
    },
    toHostClock(stageMs) {
      return offsetMs === null ? null : stageMs + offsetMs;
    },
    toStageClock(hostMs) {
      return offsetMs === null ? null : hostMs - offsetMs;
    },
    request(requestId) {
      const envelope = {
        v: BRIDGE_ENVELOPE_VERSION,
        type: BRIDGE_MESSAGE_TYPE.HOST_CLOCK
      };
      if (requestId !== void 0) envelope.requestId = requestId;
      return envelope;
    },
    reset() {
      offsetMs = null;
    }
  };
}
function hostClockHandshake(hostNow, replyTo) {
  const envelope = {
    v: BRIDGE_ENVELOPE_VERSION,
    type: BRIDGE_MESSAGE_TYPE.HOST_CLOCK,
    t: hostNow
  };
  if (replyTo !== void 0) envelope.replyTo = replyTo;
  return envelope;
}

// src/stage.ts
var StageError = class extends Error {
  code;
  constructor(code, message, options) {
    super(message, options);
    this.name = "StageError";
    this.code = code;
  }
};
function defaultFrameScheduler() {
  const globalObject = globalThis;
  if (typeof globalObject.requestAnimationFrame === "function") {
    return (callback) => {
      const handle = globalObject.requestAnimationFrame(callback);
      return () => globalObject.cancelAnimationFrame?.(handle);
    };
  }
  return (callback) => {
    if (typeof globalObject.setTimeout !== "function") {
      return () => {
      };
    }
    const handle = globalObject.setTimeout(callback, 16);
    return () => globalObject.clearTimeout?.(handle);
  };
}
function isRecord4(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function maybeJsonObject(value) {
  if (typeof value === "string") {
    const text = value.trim();
    if (text === "" || text[0] !== "{") return null;
    try {
      const parsed = JSON.parse(text);
      return isRecord4(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return isRecord4(value) ? value : null;
}
function validateManifestShape(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new StageError("manifest_invalid", "manifest must be a JSON object");
  }
  const manifest = raw;
  if (typeof manifest.id !== "string" || manifest.id === "") {
    throw new StageError("manifest_invalid", "manifest.id is required");
  }
  const manifestVariant = typeof manifest.variant === "string" ? manifest.variant : "";
  if (manifestVariant === "") {
    throw new StageError("manifest_invalid", "manifest.variant is required");
  }
  return manifest;
}
function validateManifest(raw, variant) {
  const manifest = validateManifestShape(raw);
  const manifestVariant = manifest.variant;
  if (manifestVariant.trim().toLowerCase() !== variant.trim().toLowerCase()) {
    throw new StageError(
      "manifest_variant_mismatch",
      `manifest variant "${manifestVariant}" does not match stage variant "${variant}"`
    );
  }
  return manifest;
}
function sameVariant(a, b) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
function looksLikeDocument(raw) {
  const record = maybeJsonObject(raw);
  if (!record) return false;
  return "appearance_id" in record || "look" in record || "body" in record || "garments" in record || "outfit_id" in record;
}
function documentVariantOf(document) {
  const look = documentLook(document);
  return typeof look?.variant === "string" ? look.variant.trim() : "";
}
function legacyLookId(manifest) {
  const raw = manifest.library_item_id;
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;
}
function documentViewSource(document) {
  const look = documentLook(document);
  const authored = look ? maybeJsonObject(look.manifest) : null;
  return { views: authored?.views, anchors: authored?.anchors };
}
function validatedDocument(document, raw, variant) {
  const viewSource = documentViewSource(document);
  return {
    // "The adapter receives the document itself": an object input is passed
    // through untouched; a JSON-string document is decoded first.
    input: isRecord4(raw) ? raw : document,
    variant,
    lookId: documentLookId(document),
    views: viewSource.views,
    anchors: viewSource.anchors
  };
}
function validateAppearanceInput(raw, requestedVariant) {
  const document = parseAppearanceDocument(raw);
  if (document) {
    const documentVariant = documentVariantOf(document);
    const wanted = requestedVariant.trim();
    const chosen = wanted !== "" ? wanted : documentVariant;
    if (chosen === "") {
      throw new StageError("manifest_invalid", "appearance document look has no variant");
    }
    const refusal = documentRenderRefusal(document, chosen);
    if (refusal !== null) {
      throw new StageError("document_unsupported", refusal);
    }
    return validatedDocument(document, raw, chosen);
  }
  if (looksLikeDocument(raw)) {
    throw new StageError("manifest_invalid", "appearance document is invalid");
  }
  const manifest = validateManifest(raw, requestedVariant);
  return {
    input: manifest,
    variant: manifest.variant,
    lookId: legacyLookId(manifest),
    views: manifest.views,
    anchors: manifest.anchors
  };
}
function validateInputForStage(raw) {
  const document = parseAppearanceDocument(raw);
  if (document) {
    const variant = documentVariantOf(document);
    if (variant === "") {
      throw new StageError("manifest_invalid", "appearance document look has no variant");
    }
    const refusal = documentRenderRefusal(document, variant);
    if (refusal !== null) {
      throw new StageError("document_unsupported", refusal);
    }
    return validatedDocument(document, raw, variant);
  }
  if (looksLikeDocument(raw)) {
    throw new StageError("manifest_invalid", "appearance document is invalid");
  }
  const manifest = validateManifestShape(raw);
  return {
    input: manifest,
    variant: manifest.variant.trim(),
    lookId: legacyLookId(manifest),
    views: manifest.views,
    anchors: manifest.anchors
  };
}
async function fetchJson(url, fetchImpl) {
  const fetchFn = fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new StageError(
      "manifest_fetch_failed",
      "no fetch implementation available; inject `fetchImpl`"
    );
  }
  let response;
  try {
    response = await fetchFn(url);
  } catch (cause) {
    throw new StageError("manifest_fetch_failed", `failed to fetch manifest: ${url}`, { cause });
  }
  if (!response || response.ok !== true) {
    throw new StageError(
      "manifest_fetch_failed",
      `manifest request failed with status ${response?.status ?? "unknown"}`
    );
  }
  try {
    return await response.json();
  } catch (cause) {
    throw new StageError("manifest_invalid", "manifest body is not valid JSON", { cause });
  }
}
async function fetchManifest(url, variant, fetchImpl) {
  return validateAppearanceInput(await fetchJson(url, fetchImpl), variant);
}
async function fetchAppearance(url, fetchImpl) {
  return validateInputForStage(await fetchJson(url, fetchImpl));
}
async function createStage(options) {
  const requestedVariant = options.variant?.trim() ?? "";
  let initial = null;
  if (options.manifest !== void 0) {
    initial = validateAppearanceInput(options.manifest, requestedVariant);
  } else if (options.manifestUrl) {
    initial = await fetchManifest(options.manifestUrl, requestedVariant, options.fetchImpl);
  }
  const variant = initial ? initial.variant : requestedVariant;
  if (variant === "") {
    throw new StageError("adapter_not_registered", "stage variant is required");
  }
  const factory = getAdapterFactory(variant);
  if (!factory) {
    throw new StageError("adapter_not_registered", `no adapter registered for variant "${variant}"`);
  }
  const clock = options.now ?? (() => Date.now());
  const transitionMs = options.transitionMs ?? resolveTransitionMs(options.transitionBudget ?? "desktop", {
    reducedMotion: options.reducedMotion
  });
  const autoZoomEnabled = options.autoZoom !== false;
  const autoZoomOptions = typeof options.autoZoom === "object" && options.autoZoom !== null ? options.autoZoom : {};
  const viewTransitionMs = options.reducedMotion === true ? 0 : typeof options.viewTransitionMs === "number" && Number.isFinite(options.viewTransitionMs) ? Math.max(0, options.viewTransitionMs) : VIEW_TRANSITION_MS;
  const autoTransitionMs = typeof autoZoomOptions.transitionMs === "number" && Number.isFinite(autoZoomOptions.transitionMs) ? Math.max(0, autoZoomOptions.transitionMs) : viewTransitionMs;
  let state = options.initialState ?? createInitialState();
  let rendered = state;
  let queue = [];
  let warningCount = 0;
  let manifest = null;
  let mountedLookId = null;
  let destroyed = false;
  let running = false;
  let cancelFrame = null;
  let lastTickAt = null;
  let viewPresets = resolveViewPresets();
  let viewTransition = null;
  let adapterViewTarget = cloneViewPreset(state.view.target);
  let viewActivityAt = null;
  let trackedSpeaking = state.speaking.active;
  let trackedExpressionKey = state.expression.key;
  let currentVariant = variant;
  let blinkEnabled = true;
  const emitHostEvent = (event) => {
    if (destroyed) return;
    options.onEvent?.(event);
  };
  const reportAdapterError = (error) => {
    if (destroyed) return;
    options.onError?.(error);
  };
  let adapter = factory({
    target: options.canvas,
    transitionMs,
    now: clock,
    options: options.adapterOptions,
    emitEvent: emitHostEvent,
    reportError: reportAdapterError
  });
  let mountTarget = options.canvas;
  const createAdapter = (nextFactory) => {
    const created = nextFactory({
      target: mountTarget,
      transitionMs,
      now: clock,
      options: options.adapterOptions,
      emitEvent: emitHostEvent,
      reportError: reportAdapterError
    });
    if (!blinkEnabled) created.setBlink?.({ enabled: false });
    return created;
  };
  const scheduler = options.scheduler ?? defaultFrameScheduler();
  const emit = (event) => {
    if (destroyed) {
      throw new StageError("destroyed", "stage was destroyed");
    }
    queue.push(event);
  };
  const surfaceWarnings = () => {
    if (!options.onWarning) return;
    for (; warningCount < state.warnings.length; warningCount += 1) {
      const warning = state.warnings[warningCount];
      if (warning) options.onWarning(warning);
    }
  };
  const syncBuiltInStyle = () => {
    let reported = null;
    try {
      reported = adapter?.getBuiltInStyle?.() ?? null;
    } catch {
      reported = null;
    }
    if (reported === state.builtInStyle) return;
    state = { ...state, builtInStyle: reported };
  };
  const zeroPoseProbe = () => ({
    headYaw: 0,
    headPitch: 0,
    headRoll: 0,
    hipsYaw: 0
  });
  const poseProbeEqual = (a, b) => a.headYaw === b.headYaw && a.headPitch === b.headPitch && a.headRoll === b.headRoll && a.hipsYaw === b.hipsYaw;
  const syncPoseProbe = () => {
    let reported = null;
    try {
      reported = adapter?.getPoseProbe?.() ?? null;
    } catch {
      reported = null;
    }
    const next = reported ?? zeroPoseProbe();
    if (poseProbeEqual(state.poseProbe, next)) return;
    state = { ...state, poseProbe: next };
  };
  const syncGaze = () => {
    let reported = null;
    try {
      reported = adapter?.getGaze?.() ?? null;
    } catch {
      reported = null;
    }
    const next = reported ?? { kind: "none", yaw: 0, pitch: 0, headShare: 0 };
    const current = state.gaze;
    if (current.kind === next.kind && current.yaw === next.yaw && current.pitch === next.pitch && current.headShare === next.headShare) {
      return;
    }
    state = {
      ...state,
      gaze: {
        kind: next.kind,
        yaw: next.yaw,
        pitch: next.pitch,
        headShare: next.headShare
      }
    };
  };
  const syncLife = () => {
    let reported = null;
    try {
      reported = adapter?.getLife?.() ?? null;
    } catch {
      reported = null;
    }
    const next = reported ?? { idle: "none" };
    if (state.life.idle === next.idle) return;
    state = { ...state, life: { idle: next.idle } };
  };
  const applyLoaded = (validated) => {
    manifest = validated.input;
    mountedLookId = validated.lookId;
    viewPresets = resolveViewPresets(validated.views, validated.anchors);
    const resolvedName = state.view.name;
    const nextName = resolvedName ? viewPresets[resolvedName] ? resolvedName : "body" : null;
    const nextTarget = resolvedName ? cloneViewPreset(
      (nextName ? viewPresets[nextName] : void 0) ?? viewPresets.body
    ) : state.view.target;
    if (nextName !== state.view.name || !viewsEqual(nextTarget, state.view.target)) {
      state = reduce(state, {
        type: STAGE_LOCAL_EVENT_TYPE.VIEW_CHANGE,
        payload: {
          view: nextTarget,
          name: nextName,
          source: state.view.source,
          override: state.view.override,
          durationMs: 0
        },
        t: clock()
      });
      viewTransition = null;
      adapterViewTarget = cloneViewPreset(state.view.target);
      adapter?.setView(cloneViewPreset(state.view.target), { durationMs: 0 });
    }
    syncBuiltInStyle();
    syncPoseProbe();
    syncGaze();
    syncLife();
  };
  const swapAdapter = async (nextFactory, validated) => {
    const previous = adapter;
    adapter = null;
    if (previous) {
      try {
        previous.destroy();
      } catch {
      }
    }
    currentVariant = validated.variant;
    let nextAdapter = null;
    try {
      nextAdapter = createAdapter(nextFactory);
      await nextAdapter.loadAppearance(validated.input);
      if (mountTarget !== void 0) {
        try {
          await nextAdapter.mount(mountTarget, state);
        } catch (cause) {
          throw new StageError("mount_failed", "adapter failed to mount", { cause });
        }
      }
    } catch (error) {
      if (nextAdapter) {
        try {
          nextAdapter.destroy();
        } catch {
        }
      }
      adapter = null;
      manifest = null;
      mountedLookId = null;
      viewPresets = resolveViewPresets();
      throw error;
    }
    adapter = nextAdapter;
  };
  const loadAppearance = async (next) => {
    if (destroyed) throw new StageError("destroyed", "stage was destroyed");
    const validated = validateInputForStage(next);
    const nextVariant = validated.variant;
    if (adapter && sameVariant(nextVariant, currentVariant)) {
      await adapter.loadAppearance(validated.input);
      applyLoaded(validated);
      return;
    }
    const nextFactory = getAdapterFactory(nextVariant);
    if (!nextFactory) {
      throw new StageError(
        "adapter_not_registered",
        `no adapter registered for variant "${nextVariant}"`
      );
    }
    await swapAdapter(nextFactory, validated);
    applyLoaded(validated);
  };
  if (initial) {
    await loadAppearance(initial.input);
  }
  if (options.canvas && adapter) {
    try {
      await adapter.mount(options.canvas, state);
    } catch (cause) {
      throw new StageError("mount_failed", "adapter failed to mount", { cause });
    }
    syncBuiltInStyle();
    syncGaze();
    syncLife();
  }
  const resolveQueuedViewEvent = (event) => {
    if (event.type !== STAGE_LOCAL_EVENT_TYPE.VIEW_CHANGE) return event;
    const payload = event.payload;
    if (!payload || typeof payload.view !== "string") return event;
    const name = payload.view.trim();
    const preset = viewPresets[name];
    if (!preset) return event;
    return {
      ...event,
      payload: {
        ...payload,
        view: cloneViewPreset(preset),
        name: payload.name === void 0 ? name : payload.name
      }
    };
  };
  const tick = (nowMs) => {
    if (destroyed) throw new StageError("destroyed", "stage was destroyed");
    const now = nowMs ?? clock();
    const dt = lastTickAt === null ? 0 : Math.max(0, now - lastTickAt);
    lastTickAt = now;
    if (state.speaking.active && state.speaking.until !== null && now >= state.speaking.until) {
      queue.push({
        type: STAGE_LOCAL_EVENT_TYPE.HOST_PLAYBACK,
        payload: { active: false },
        t: now
      });
    }
    let lastViewDuration;
    if (queue.length > 0) {
      const events = queue;
      queue = [];
      let next = state;
      for (const event of events) {
        if (event.type === STAGE_LOCAL_EVENT_TYPE.VIEW_CHANGE) {
          const hint = event.payload?.durationMs;
          lastViewDuration = typeof hint === "number" && Number.isFinite(hint) ? Math.max(0, hint) : void 0;
          next = reduce(next, resolveQueuedViewEvent(event));
        } else if (event.type === STAGE_LOCAL_EVENT_TYPE.SET_GARMENTS) {
          const action = parseSetGarmentsPayload(event.payload);
          next = reduce(next, event);
          if (action) adapter?.setGarments?.(action);
        } else if (event.type === STAGE_LOCAL_EVENT_TYPE.SET_BLINK) {
          const action = parseSetBlinkPayload(event.payload);
          next = reduce(next, event);
          if (action) {
            blinkEnabled = action.enabled;
            adapter?.setBlink?.(action);
          }
        } else if (event.type === STAGE_LOCAL_EVENT_TYPE.SET_RENDER) {
          const action = parseSetRenderPayload(event.payload);
          next = reduce(next, event);
          if (action) adapter?.setRender?.(action);
        } else if (event.type === STAGE_LOCAL_EVENT_TYPE.SET_POSE_PROBE) {
          const action = parseSetPoseProbePayload(event.payload);
          next = reduce(next, event);
          if (action) adapter?.setPoseProbe?.(action);
        } else {
          next = reduce(next, event);
        }
      }
      state = next;
      surfaceWarnings();
    }
    let viewDuration = lastViewDuration ?? viewTransitionMs;
    if (autoZoomEnabled) {
      const speakingOpen = state.speaking.active && !trackedSpeaking;
      const speakingClosed = !state.speaking.active && trackedSpeaking;
      const keyChanged = state.expression.key !== trackedExpressionKey;
      const neutralKey = autoZoomOptions.neutralKey ?? NEUTRAL_EXPRESSION_KEY;
      const keyNow = state.expression.key.trim();
      const strongReaction = keyChanged && keyNow !== "" && keyNow !== neutralKey;
      if (speakingOpen || speakingClosed || strongReaction) {
        viewActivityAt = now;
      }
      const decision = selectAutoView(
        {
          speaking: state.speaking.active,
          expressionKey: state.expression.key,
          expressionChanged: keyChanged,
          lastActivityAt: viewActivityAt,
          now,
          override: state.view.override
        },
        autoZoomOptions
      );
      if (decision.view) {
        const preset = viewPresets[decision.view];
        if (preset && (state.view.name !== decision.view || !viewsEqual(state.view.target, preset))) {
          state = reduce(state, {
            type: STAGE_LOCAL_EVENT_TYPE.VIEW_CHANGE,
            payload: {
              view: cloneViewPreset(preset),
              name: decision.view,
              source: "auto",
              durationMs: autoTransitionMs
            },
            t: now
          });
          viewDuration = autoTransitionMs;
        }
      }
    }
    trackedSpeaking = state.speaking.active;
    trackedExpressionKey = state.expression.key;
    if (!viewsEqual(state.view.target, adapterViewTarget)) {
      const durationMs = Math.max(0, viewDuration);
      try {
        adapter?.setView(cloneViewPreset(state.view.target), { durationMs });
      } catch {
      }
      adapterViewTarget = cloneViewPreset(state.view.target);
      if (durationMs <= 0 || viewsEqual(state.view.current, state.view.target)) {
        viewTransition = null;
        state = setViewCurrent(state, state.view.target);
      } else {
        viewTransition = startViewTransition(state.view.current, state.view.target, durationMs);
        const stepped = stepViewTransition(viewTransition, dt);
        viewTransition = stepped.transition;
        if (stepped.view) state = setViewCurrent(state, stepped.view);
      }
    } else if (viewTransition) {
      const stepped = stepViewTransition(viewTransition, dt);
      viewTransition = stepped.transition;
      if (stepped.view) state = setViewCurrent(state, stepped.view);
    }
    const previous = rendered;
    if (state !== previous) {
      const appearanceChanged = (state.appearance?.bindingId ?? null) !== (previous.appearance?.bindingId ?? null);
      const poseChanged = appearanceChanged || state.expression.key !== previous.expression.key || state.expression.intensity !== previous.expression.intensity || state.stance !== previous.stance;
      if (poseChanged) {
        const reason = appearanceChanged ? "appearance" : "expression";
        adapter?.transition(state, { crossfadeMs: transitionMs, reason });
      }
      options.onState?.(state, previous);
      rendered = state;
    }
    if (adapter) {
      try {
        adapter.update(state, dt);
        const speaking = state.speaking;
        adapter.setSpeaking(
          speaking.active ? speaking.viseme : null,
          speaking.active ? speaking.amplitude : 0
        );
      } catch (cause) {
        if (options.onError) options.onError(cause);
        stop();
      }
    }
    syncPoseProbe();
    syncGaze();
    syncLife();
  };
  const scheduleNext = () => {
    if (!running) return;
    cancelFrame = scheduler(() => {
      if (!running) return;
      try {
        tick();
      } catch (cause) {
        if (options.onError) options.onError(cause);
        stop();
        return;
      }
      scheduleNext();
    });
  };
  const start = () => {
    if (destroyed) throw new StageError("destroyed", "stage was destroyed");
    if (running) return;
    running = true;
    lastTickAt = null;
    scheduleNext();
  };
  const stop = () => {
    running = false;
    if (cancelFrame) {
      cancelFrame();
      cancelFrame = null;
    }
  };
  const stage = {
    get variant() {
      return currentVariant;
    },
    get adapter() {
      return adapter;
    },
    transitionMs,
    getState: () => state,
    snapshot: () => state,
    dispatch: emit,
    dispatchAll: (events) => {
      for (const event of events) emit(event);
    },
    applySnapshot: (snapshot) => {
      emit({ type: STAGE_LOCAL_EVENT_TYPE.SNAPSHOT, payload: snapshot });
    },
    tick,
    start,
    stop,
    isRunning: () => running,
    mount: async (target) => {
      if (destroyed) throw new StageError("destroyed", "stage was destroyed");
      mountTarget = target;
      if (!adapter) {
        throw new StageError(
          "adapter_not_registered",
          "no adapter is loaded; load an appearance first"
        );
      }
      try {
        await adapter.mount(target, state);
      } catch (cause) {
        throw new StageError("mount_failed", "adapter failed to mount", { cause });
      }
      syncBuiltInStyle();
      syncPoseProbe();
      syncGaze();
      syncLife();
    },
    setSpeaking: (viseme, amplitude) => {
      emit({
        type: STAGE_LOCAL_EVENT_TYPE.HOST_VISEME,
        payload: {
          viseme: viseme === null ? null : normalizeViseme(viseme) ?? viseme,
          amplitude
        },
        t: clock()
      });
    },
    loadAppearance,
    loadAppearanceUrl: async (url) => {
      const fetched = await fetchAppearance(url, options.fetchImpl);
      await loadAppearance(fetched.input);
      return fetched.input;
    },
    getManifest: () => manifest,
    getMountedLookId: () => mountedLookId,
    setView: (view, viewOptions = {}) => {
      const payload = {
        view,
        source: viewOptions.source ?? "host"
      };
      if (viewOptions.durationMs !== void 0) payload.durationMs = viewOptions.durationMs;
      if (viewOptions.override !== void 0) payload.override = viewOptions.override;
      emit({
        type: STAGE_LOCAL_EVENT_TYPE.VIEW_CHANGE,
        payload,
        t: clock()
      });
    },
    getViews: () => {
      const copy = {};
      for (const [name, preset] of Object.entries(viewPresets)) {
        copy[name] = cloneViewPreset(preset);
      }
      return copy;
    },
    setGarments: (action) => {
      emit({
        type: STAGE_LOCAL_EVENT_TYPE.SET_GARMENTS,
        payload: action,
        t: clock()
      });
    },
    setBlink: (action) => {
      emit({
        type: STAGE_LOCAL_EVENT_TYPE.SET_BLINK,
        payload: action,
        t: clock()
      });
    },
    setRender: (action) => {
      emit({
        type: STAGE_LOCAL_EVENT_TYPE.SET_RENDER,
        payload: action,
        t: clock()
      });
    },
    setPoseProbe: (action) => {
      emit({
        type: STAGE_LOCAL_EVENT_TYPE.SET_POSE_PROBE,
        payload: action,
        t: clock()
      });
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      stop();
      const current = adapter;
      adapter = null;
      try {
        current?.destroy();
      } catch {
      }
      queue = [];
      viewTransition = null;
    }
  };
  if (options.autoStart === true) start();
  return stage;
}

// src/modes.ts
var STAGE_MODES = ["chat-only", "side-by-side", "fullscreen"];
var STAGE_MODE_ENTRIES = ["side-by-side", "fullscreen"];
var DEFAULT_STAGE_MODE = "chat-only";
function isStageMode(value) {
  return typeof value === "string" && STAGE_MODES.includes(value);
}
function requiresStageInstance(mode) {
  return mode !== "chat-only";
}
function normalizeAppearanceCount(count) {
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.floor(count);
}
function resolveStageMode(inputs) {
  return resolveStageModeDetailed(inputs).mode;
}
function resolveStageModeDetailed(inputs) {
  if (inputs.avatarsOff) return { mode: "chat-only", reason: "avatars-off" };
  if (normalizeAppearanceCount(inputs.appearanceCount) === 0) {
    return { mode: "chat-only", reason: "no-appearances" };
  }
  const stored = inputs.storedPreference;
  if (stored === void 0 || stored === null) {
    return { mode: "chat-only", reason: "never-auto-enter" };
  }
  if (!isStageMode(stored)) {
    return { mode: "chat-only", reason: "invalid-preference" };
  }
  return { mode: stored, reason: "stored-preference" };
}
var STAGE_TRANSITION_ACTIONS = ["create", "teardown", "none"];
function stageTransitionAction(from, to) {
  const leavesStage = requiresStageInstance(from) && !requiresStageInstance(to);
  if (leavesStage) return "teardown";
  const entersStage = !requiresStageInstance(from) && requiresStageInstance(to);
  if (entersStage) return "create";
  return "none";
}
var MODE_SWITCHER_CONTEXTS = ["chat", "floating-chat", "chat-only-locked"];
function resolveModeSwitcher(inputs) {
  const context = inputs.context ?? "chat";
  if (context === "floating-chat") {
    return { visible: false, enabled: false, reason: "floating-chat" };
  }
  if (context === "chat-only-locked") {
    return { visible: false, enabled: false, reason: "chat-only-locked" };
  }
  if (inputs.avatarsOff) {
    return { visible: false, enabled: false, reason: "avatars-off" };
  }
  if (normalizeAppearanceCount(inputs.appearanceCount) === 0) {
    return { visible: true, enabled: false, reason: "no-appearances" };
  }
  return { visible: true, enabled: true, reason: "available" };
}
var CAPABILITY_FLAG_IDS = ["camera", "realtime-chat-in-fullscreen"];
var CAPABILITY_FLAGS = [
  {
    id: "camera",
    label: "Camera",
    summary: "Camera streaming into entity perception is reserved for Phase 10.",
    phase: "10",
    modes: ["side-by-side", "fullscreen"],
    status: "reserved"
  },
  {
    id: "realtime-chat-in-fullscreen",
    label: "Realtime chat",
    summary: "Realtime (speech-to-speech) chat in fullscreen call mode is planned but unscheduled.",
    phase: "later",
    modes: ["fullscreen"],
    status: "reserved"
  }
];
function isCapabilityFlag(value) {
  return typeof value === "string" && CAPABILITY_FLAG_IDS.includes(value);
}
function getCapabilityFlag(id) {
  return CAPABILITY_FLAGS.find((flag) => flag.id === id);
}
function capabilityFlagsForMode(mode) {
  return CAPABILITY_FLAGS.filter((flag) => flag.modes.includes(mode));
}

exports.BLINK_CLOSE_MS = BLINK_CLOSE_MS;
exports.BLINK_DOUBLE_GAP_MAX_MS = BLINK_DOUBLE_GAP_MAX_MS;
exports.BLINK_DOUBLE_GAP_MIN_MS = BLINK_DOUBLE_GAP_MIN_MS;
exports.BLINK_DOUBLE_PROBABILITY = BLINK_DOUBLE_PROBABILITY;
exports.BLINK_DURATION_MS = BLINK_DURATION_MS;
exports.BLINK_FIRST_MAX_MS = BLINK_FIRST_MAX_MS;
exports.BLINK_FIRST_MIN_MS = BLINK_FIRST_MIN_MS;
exports.BLINK_HOLD_MS = BLINK_HOLD_MS;
exports.BLINK_INTERVAL_MAX_MS = BLINK_INTERVAL_MAX_MS;
exports.BLINK_INTERVAL_MIN_MS = BLINK_INTERVAL_MIN_MS;
exports.BLINK_OPEN_MS = BLINK_OPEN_MS;
exports.BRIDGE_CHANNEL = BRIDGE_CHANNEL;
exports.BRIDGE_ENVELOPE_VERSION = BRIDGE_ENVELOPE_VERSION;
exports.BRIDGE_MESSAGE_TYPE = BRIDGE_MESSAGE_TYPE;
exports.BlinkScheduler = BlinkScheduler;
exports.CANONICAL_VISEMES = CANONICAL_VISEMES;
exports.CAPABILITY_FLAGS = CAPABILITY_FLAGS;
exports.CAPABILITY_FLAG_IDS = CAPABILITY_FLAG_IDS;
exports.COMPOUND_KEY_SPLIT = COMPOUND_KEY_SPLIT;
exports.DEFAULT_BRIDGE_INTERVAL_MS = DEFAULT_BRIDGE_INTERVAL_MS;
exports.DEFAULT_RENDER_SETTINGS = DEFAULT_RENDER_SETTINGS;
exports.DEFAULT_STAGE_MODE = DEFAULT_STAGE_MODE;
exports.DEFAULT_TEXTURE_QUALITY = DEFAULT_TEXTURE_QUALITY;
exports.DuplicateAdapterError = DuplicateAdapterError;
exports.ENGINE_EVENT_TYPE = ENGINE_EVENT_TYPE;
exports.FRONT_RIGHT_LIGHT_POSITION = FRONT_RIGHT_LIGHT_POSITION;
exports.LIGHT_DIRECTION_ANGLES_DEG = LIGHT_DIRECTION_ANGLES_DEG;
exports.LIGHT_ELEVATION_DEG = LIGHT_ELEVATION_DEG;
exports.LIGHT_HEIGHT_MAX_DEG = LIGHT_HEIGHT_MAX_DEG;
exports.LIGHT_HEIGHT_MIN_DEG = LIGHT_HEIGHT_MIN_DEG;
exports.LIGHT_RADIUS = LIGHT_RADIUS;
exports.MODE_SWITCHER_CONTEXTS = MODE_SWITCHER_CONTEXTS;
exports.NEUTRAL_EXPRESSION_KEY = NEUTRAL_EXPRESSION_KEY;
exports.PLUGIN_KEY_PREFIX = PLUGIN_KEY_PREFIX;
exports.POSE_PROBE_LIMITS = POSE_PROBE_LIMITS;
exports.RENDER_DEFAULTS = RENDER_DEFAULTS;
exports.RENDER_LIGHT_DIRECTIONS = RENDER_LIGHT_DIRECTIONS;
exports.RENDER_OUTLINE_COLOR_MODES = RENDER_OUTLINE_COLOR_MODES;
exports.RENDER_OUTLINE_WIDTH_DEFAULTS = RENDER_OUTLINE_WIDTH_DEFAULTS;
exports.RENDER_SHADOW_MODES = RENDER_SHADOW_MODES;
exports.RENDER_SHADOW_RADIUS = RENDER_SHADOW_RADIUS;
exports.RENDER_SHADOW_STRENGTHS = RENDER_SHADOW_STRENGTHS;
exports.RENDER_SHADOW_TYPES = RENDER_SHADOW_TYPES;
exports.RENDER_SHADOW_TYPE_RULES = RENDER_SHADOW_TYPE_RULES;
exports.RENDER_STYLES = RENDER_STYLES;
exports.RENDER_STYLE_DEFAULTS = RENDER_STYLE_DEFAULTS;
exports.RENDER_TONE_MODES = RENDER_TONE_MODES;
exports.SILENCE_VISEME = SILENCE_VISEME;
exports.STAGE_EVENT_TYPES = STAGE_EVENT_TYPES;
exports.STAGE_HOST_EVENT_TYPE = STAGE_HOST_EVENT_TYPE;
exports.STAGE_LOCAL_EVENT_TYPE = STAGE_LOCAL_EVENT_TYPE;
exports.STAGE_MODES = STAGE_MODES;
exports.STAGE_MODE_ENTRIES = STAGE_MODE_ENTRIES;
exports.STAGE_TRANSITION_ACTIONS = STAGE_TRANSITION_ACTIONS;
exports.STAGE_VARIANTS = STAGE_VARIANTS;
exports.StageError = StageError;
exports.TEXTURE_BUDGET_BYTES_PER_GIB = TEXTURE_BUDGET_BYTES_PER_GIB;
exports.TEXTURE_BUDGET_DEFAULT_BYTES = TEXTURE_BUDGET_DEFAULT_BYTES;
exports.TEXTURE_BUDGET_MAX_BYTES = TEXTURE_BUDGET_MAX_BYTES;
exports.TEXTURE_BUDGET_MIN_BYTES = TEXTURE_BUDGET_MIN_BYTES;
exports.TEXTURE_MIB = TEXTURE_MIB;
exports.TEXTURE_QUALITY_CAPS = TEXTURE_QUALITY_CAPS;
exports.TEXTURE_QUALITY_CAP_STEPS = TEXTURE_QUALITY_CAP_STEPS;
exports.TEXTURE_QUALITY_FLOOR_CAP = TEXTURE_QUALITY_FLOOR_CAP;
exports.TEXTURE_QUALITY_VALUES = TEXTURE_QUALITY_VALUES;
exports.TRANSITION_BUDGETS = TRANSITION_BUDGETS;
exports.TRANSITION_BUDGET_RANGE = TRANSITION_BUDGET_RANGE;
exports.VIEW_BODY_NAME = VIEW_BODY_NAME;
exports.VIEW_DEFAULTS = VIEW_DEFAULTS;
exports.VIEW_FACE_NAME = VIEW_FACE_NAME;
exports.VIEW_HOLD_MS = VIEW_HOLD_MS;
exports.VIEW_SCALE_LIMITS = VIEW_SCALE_LIMITS;
exports.VIEW_TRANSITION_MS = VIEW_TRANSITION_MS;
exports.VISEME_ALIASES = VISEME_ALIASES;
exports.VISEME_CLASSIFIER_TUNING = VISEME_CLASSIFIER_TUNING;
exports.VRM1_FALLBACK_OF_VISEME = VRM1_FALLBACK_OF_VISEME;
exports.VRM1_PRESET_OF_VISEME = VRM1_PRESET_OF_VISEME;
exports.VRM1_VISEME_PRESETS = VRM1_VISEME_PRESETS;
exports.VisemeOrderError = VisemeOrderError;
exports.applySnapshot = applySnapshot;
exports.attachViewGestures = attachViewGestures;
exports.authoredRender = authoredRender;
exports.bareKeyOf = bareKeyOf;
exports.buildTextureQualityNotice = buildTextureQualityNotice;
exports.canRenderDocument = canRenderDocument;
exports.capabilityFlagsForMode = capabilityFlagsForMode;
exports.cappedTextureSize = cappedTextureSize;
exports.channelOf = channelOf;
exports.clampViewPreset = clampViewPreset;
exports.classifyViseme = classifyViseme;
exports.cloneViewPreset = cloneViewPreset;
exports.compositeVisemesLast = compositeVisemesLast;
exports.countShrunkTextures = countShrunkTextures;
exports.createBridgeBatcher = createBridgeBatcher;
exports.createHostClock = createHostClock;
exports.createInitialState = createInitialState;
exports.createMouthWriteGuard = createMouthWriteGuard;
exports.createStage = createStage;
exports.createVisemeClassifier = createVisemeClassifier;
exports.decodeEnvelope = decodeEnvelope;
exports.defaultFrameScheduler = defaultFrameScheduler;
exports.deviceTextureBudgetBytes = deviceTextureBudgetBytes;
exports.documentForm = documentForm;
exports.documentLook = documentLook;
exports.documentLookId = documentLookId;
exports.documentRenderRefusal = documentRenderRefusal;
exports.easeInOutCubic = easeInOutCubic;
exports.encodeEnvelope = encodeEnvelope;
exports.envelopeFromLevels = envelopeFromLevels;
exports.envelopeStep = envelopeStep;
exports.estimateTextureBytes = estimateTextureBytes;
exports.fitContentSize = fitContentSize;
exports.fromEngineEvent = fromEngineEvent;
exports.getAdapterFactory = getAdapterFactory;
exports.getCapabilityFlag = getCapabilityFlag;
exports.hasAdapter = hasAdapter;
exports.hostClockHandshake = hostClockHandshake;
exports.imageDimensions = imageDimensions;
exports.isAppearanceDocument = isAppearanceDocument;
exports.isCapabilityFlag = isCapabilityFlag;
exports.isGraphicsMemoryError = isGraphicsMemoryError;
exports.isResolvedLook = isResolvedLook;
exports.isStageEvent = isStageEvent;
exports.isStageEventType = isStageEventType;
exports.isStageMode = isStageMode;
exports.isTextureQuality = isTextureQuality;
exports.isViseme = isViseme;
exports.lerpViewPreset = lerpViewPreset;
exports.lightDirectionPosition = lightDirectionPosition;
exports.listAdapterVariants = listAdapterVariants;
exports.matchAvailableKey = matchAvailableKey;
exports.mergeRender = mergeRender;
exports.nextTextureCap = nextTextureCap;
exports.normalizeViseme = normalizeViseme;
exports.oppositeLightDirection = oppositeLightDirection;
exports.panViewBy = panViewBy;
exports.parseAppearanceDocument = parseAppearanceDocument;
exports.parseGlbTextureImages = parseGlbTextureImages;
exports.parseKeyList = parseKeyList;
exports.parsePluginKey = parsePluginKey;
exports.parseSetBlinkPayload = parseSetBlinkPayload;
exports.parseSetGarmentsPayload = parseSetGarmentsPayload;
exports.parseSetPoseProbePayload = parseSetPoseProbePayload;
exports.parseSetRenderPayload = parseSetRenderPayload;
exports.parseTextureBudgetBytes = parseTextureBudgetBytes;
exports.parseTextureQuality = parseTextureQuality;
exports.parseViewPreset = parseViewPreset;
exports.parseViewPresets = parseViewPresets;
exports.pinchView = pinchView;
exports.planTextureQuality = planTextureQuality;
exports.pluginNamespacedKey = pluginNamespacedKey;
exports.pngDimensions = pngDimensions;
exports.reduce = reduce;
exports.reduceAll = reduceAll;
exports.registerAdapter = registerAdapter;
exports.requiresStageInstance = requiresStageInstance;
exports.resetAdapterRegistry = resetAdapterRegistry;
exports.resolveModeSwitcher = resolveModeSwitcher;
exports.resolveRenderSettings = resolveRenderSettings;
exports.resolveStageMode = resolveStageMode;
exports.resolveStageModeDetailed = resolveStageModeDetailed;
exports.resolveTextureBudgetBytes = resolveTextureBudgetBytes;
exports.resolveTransitionMs = resolveTransitionMs;
exports.resolveViewPresets = resolveViewPresets;
exports.resolveViewTarget = resolveViewTarget;
exports.rmsAmplitude = rmsAmplitude;
exports.sampleViewTransition = sampleViewTransition;
exports.screenToViewPoint = screenToViewPoint;
exports.selectAutoView = selectAutoView;
exports.setViewCurrent = setViewCurrent;
exports.splitCompoundKey = splitCompoundKey;
exports.stageTransitionAction = stageTransitionAction;
exports.startViewTransition = startViewTransition;
exports.stepViewTransition = stepViewTransition;
exports.textureErrorText = textureErrorText;
exports.textureMemoryBytes = textureMemoryBytes;
exports.toVrm1Preset = toVrm1Preset;
exports.toWireState = toWireState;
exports.unregisterAdapter = unregisterAdapter;
exports.validateRenderSettings = validateRenderSettings;
exports.viewFitKind = viewFitKind;
exports.viewFrameForAlign = viewFrameForAlign;
exports.viewPointToScreen = viewPointToScreen;
exports.viewPresetsEqual = viewPresetsEqual;
exports.viewTransitionProgress = viewTransitionProgress;
exports.viewsEqual = viewsEqual;
//# sourceMappingURL=index.cjs.map
//# sourceMappingURL=index.cjs.map