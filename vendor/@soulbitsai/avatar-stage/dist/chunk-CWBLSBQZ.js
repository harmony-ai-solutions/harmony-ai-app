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

export { BLINK_CLOSE_MS, BLINK_DOUBLE_GAP_MAX_MS, BLINK_DOUBLE_GAP_MIN_MS, BLINK_DOUBLE_PROBABILITY, BLINK_DURATION_MS, BLINK_FIRST_MAX_MS, BLINK_FIRST_MIN_MS, BLINK_HOLD_MS, BLINK_INTERVAL_MAX_MS, BLINK_INTERVAL_MIN_MS, BLINK_OPEN_MS, BRIDGE_ENVELOPE_VERSION, BlinkScheduler, CANONICAL_VISEMES, DEFAULT_RENDER_SETTINGS, ENGINE_EVENT_TYPE, FRONT_RIGHT_LIGHT_POSITION, LIGHT_DIRECTION_ANGLES_DEG, LIGHT_ELEVATION_DEG, LIGHT_HEIGHT_MAX_DEG, LIGHT_HEIGHT_MIN_DEG, LIGHT_RADIUS, POSE_PROBE_LIMITS, RENDER_DEFAULTS, RENDER_LIGHT_DIRECTIONS, RENDER_OUTLINE_COLOR_MODES, RENDER_OUTLINE_WIDTH_DEFAULTS, RENDER_SHADOW_MODES, RENDER_SHADOW_RADIUS, RENDER_SHADOW_STRENGTHS, RENDER_SHADOW_TYPES, RENDER_SHADOW_TYPE_RULES, RENDER_STYLES, RENDER_STYLE_DEFAULTS, RENDER_TONE_MODES, STAGE_EVENT_TYPES, STAGE_LOCAL_EVENT_TYPE, VISEME_ALIASES, VRM1_FALLBACK_OF_VISEME, VRM1_PRESET_OF_VISEME, VRM1_VISEME_PRESETS, VisemeOrderError, authoredRender, canRenderDocument, compositeVisemesLast, createMouthWriteGuard, documentForm, documentLook, documentLookId, documentRenderRefusal, envelopeFromLevels, envelopeStep, fromEngineEvent, isAppearanceDocument, isResolvedLook, isStageEvent, isStageEventType, isViseme, lightDirectionPosition, mergeRender, normalizeViseme, oppositeLightDirection, parseAppearanceDocument, parseSetBlinkPayload, parseSetGarmentsPayload, parseSetPoseProbePayload, parseSetRenderPayload, resolveRenderSettings, rmsAmplitude, toVrm1Preset, validateRenderSettings };
//# sourceMappingURL=chunk-CWBLSBQZ.js.map
//# sourceMappingURL=chunk-CWBLSBQZ.js.map