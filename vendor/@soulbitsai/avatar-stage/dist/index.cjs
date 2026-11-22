'use strict';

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
  HOST_PLAYBACK: "host/playback"
};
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
  STAGE_LOCAL_EVENT_TYPE.HOST_PLAYBACK
];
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

// src/reducer.ts
var NEUTRAL_EXPRESSION_KEY = "neutral";
function createInitialState(options = {}) {
  return {
    entityId: options.entityId ?? null,
    expression: {
      key: NEUTRAL_EXPRESSION_KEY,
      set: null,
      source: null,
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
    vocabulary: options.vocabulary ?? null
  };
}
function clampAmplitude(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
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
        entityId: typeof payload.entity_id === "string" && payload.entity_id !== "" ? payload.entity_id : state.expression.entityId,
        messageId: typeof payload.message_id === "string" && payload.message_id !== "" ? payload.message_id : state.expression.messageId
      };
      const nextStance = typeof payload.stance_key === "string" ? stance.key : state.stance;
      return {
        ...state,
        expression,
        stance: nextStance,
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
      const next = {
        bindingId: payload.binding_id ?? appearanceId,
        libraryItemId: appearanceId,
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
      return {
        ...state,
        speaking: {
          active: true,
          amplitude: state.speaking.amplitude,
          viseme: state.speaking.viseme,
          startedAt: at,
          until
        },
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
        return {
          ...state,
          speaking: { ...state.speaking, active: true, startedAt: at, until },
          lastEventAt: at
        };
      }
      return {
        ...state,
        speaking: { active: false, amplitude: 0, viseme: null, startedAt: null, until: null },
        lastEventAt: at
      };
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
    last_event_at: state.lastEventAt,
    warnings: state.warnings.length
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
        return BRIDGE_CHANNEL.APPEARANCE;
      case "AI_EXPRESSION_UPDATE":
      case "EXPRESSION_SET":
        return BRIDGE_CHANNEL.EXPRESSION;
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
  return {
    enqueue(envelope) {
      const channel = channelOf(envelope);
      const existing = pending.get(channel);
      counters.enqueued += 1;
      if (!existing) {
        pending.set(channel, envelope);
        return;
      }
      counters.coalesced += 1;
      pending.set(channel, mergeEnvelopes(existing, envelope));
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
      const ordered = [];
      for (const channel of CHANNEL_ORDER) {
        const envelope = pending.get(channel);
        if (envelope) ordered.push(envelope);
      }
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
      const ordered = [];
      for (const channel of CHANNEL_ORDER) {
        const envelope = pending.get(channel);
        if (envelope) ordered.push(envelope);
      }
      return ordered;
    },
    pendingCount() {
      return pending.size;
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
function validateManifest(raw, variant) {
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
  if (manifestVariant.trim().toLowerCase() !== variant.trim().toLowerCase()) {
    throw new StageError(
      "manifest_variant_mismatch",
      `manifest variant "${manifestVariant}" does not match stage variant "${variant}"`
    );
  }
  return manifest;
}
async function fetchManifest(url, variant, fetchImpl) {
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
  let body;
  try {
    body = await response.json();
  } catch (cause) {
    throw new StageError("manifest_invalid", "manifest body is not valid JSON", { cause });
  }
  return validateManifest(body, variant);
}
async function createStage(options) {
  const variant = options.variant?.trim() ?? "";
  if (variant === "") {
    throw new StageError("adapter_not_registered", "stage variant is required");
  }
  const factory = getAdapterFactory(variant);
  if (!factory) {
    throw new StageError("adapter_not_registered", `no adapter registered for variant "${variant}"`);
  }
  const clock = options.now ?? (() => {
    const perf = globalThis.performance;
    if (perf && typeof perf.now === "function") return perf.now();
    return Date.now();
  });
  const transitionMs = options.transitionMs ?? resolveTransitionMs(options.transitionBudget ?? "desktop", {
    reducedMotion: options.reducedMotion
  });
  let state = options.initialState ?? createInitialState();
  let rendered = state;
  let queue = [];
  let warningCount = 0;
  let manifest = null;
  let destroyed = false;
  let running = false;
  let cancelFrame = null;
  let lastTickAt = null;
  const adapter = factory({
    target: options.canvas,
    transitionMs,
    now: clock,
    options: options.adapterOptions
  });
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
  const confirmManifest = (next) => validateManifest(next, variant);
  const loadAppearance = async (next) => {
    if (destroyed) throw new StageError("destroyed", "stage was destroyed");
    const validated = confirmManifest(next);
    await adapter.loadAppearance(validated);
    manifest = validated;
  };
  if (options.manifest) {
    await loadAppearance(options.manifest);
  } else if (options.manifestUrl) {
    const fetched = await fetchManifest(options.manifestUrl, variant, options.fetchImpl);
    await loadAppearance(fetched);
  }
  if (options.canvas) {
    try {
      await adapter.mount(options.canvas, state);
    } catch (cause) {
      throw new StageError("mount_failed", "adapter failed to mount", { cause });
    }
  }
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
    if (queue.length > 0) {
      const events = queue;
      queue = [];
      let next = state;
      for (const event of events) next = reduce(next, event);
      state = next;
      surfaceWarnings();
    }
    const previous = rendered;
    if (state !== previous) {
      const appearanceChanged = (state.appearance?.bindingId ?? null) !== (previous.appearance?.bindingId ?? null);
      const poseChanged = appearanceChanged || state.expression.key !== previous.expression.key || state.stance !== previous.stance;
      if (poseChanged) {
        const reason = appearanceChanged ? "appearance" : "expression";
        adapter.transition(state, { crossfadeMs: transitionMs, reason });
      }
      options.onState?.(state, previous);
      rendered = state;
    }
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
    variant,
    adapter,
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
      try {
        await adapter.mount(target, state);
      } catch (cause) {
        throw new StageError("mount_failed", "adapter failed to mount", { cause });
      }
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
      const fetched = await fetchManifest(url, variant, options.fetchImpl);
      await loadAppearance(fetched);
      return fetched;
    },
    getManifest: () => manifest,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      stop();
      adapter.destroy();
      queue = [];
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

exports.BRIDGE_CHANNEL = BRIDGE_CHANNEL;
exports.BRIDGE_ENVELOPE_VERSION = BRIDGE_ENVELOPE_VERSION;
exports.BRIDGE_MESSAGE_TYPE = BRIDGE_MESSAGE_TYPE;
exports.CANONICAL_VISEMES = CANONICAL_VISEMES;
exports.CAPABILITY_FLAGS = CAPABILITY_FLAGS;
exports.CAPABILITY_FLAG_IDS = CAPABILITY_FLAG_IDS;
exports.COMPOUND_KEY_SPLIT = COMPOUND_KEY_SPLIT;
exports.DEFAULT_BRIDGE_INTERVAL_MS = DEFAULT_BRIDGE_INTERVAL_MS;
exports.DEFAULT_STAGE_MODE = DEFAULT_STAGE_MODE;
exports.DuplicateAdapterError = DuplicateAdapterError;
exports.ENGINE_EVENT_TYPE = ENGINE_EVENT_TYPE;
exports.MODE_SWITCHER_CONTEXTS = MODE_SWITCHER_CONTEXTS;
exports.NEUTRAL_EXPRESSION_KEY = NEUTRAL_EXPRESSION_KEY;
exports.PLUGIN_KEY_PREFIX = PLUGIN_KEY_PREFIX;
exports.SILENCE_VISEME = SILENCE_VISEME;
exports.STAGE_EVENT_TYPES = STAGE_EVENT_TYPES;
exports.STAGE_LOCAL_EVENT_TYPE = STAGE_LOCAL_EVENT_TYPE;
exports.STAGE_MODES = STAGE_MODES;
exports.STAGE_MODE_ENTRIES = STAGE_MODE_ENTRIES;
exports.STAGE_TRANSITION_ACTIONS = STAGE_TRANSITION_ACTIONS;
exports.STAGE_VARIANTS = STAGE_VARIANTS;
exports.StageError = StageError;
exports.TRANSITION_BUDGETS = TRANSITION_BUDGETS;
exports.TRANSITION_BUDGET_RANGE = TRANSITION_BUDGET_RANGE;
exports.VISEME_ALIASES = VISEME_ALIASES;
exports.VISEME_CLASSIFIER_TUNING = VISEME_CLASSIFIER_TUNING;
exports.VRM1_FALLBACK_OF_VISEME = VRM1_FALLBACK_OF_VISEME;
exports.VRM1_PRESET_OF_VISEME = VRM1_PRESET_OF_VISEME;
exports.VRM1_VISEME_PRESETS = VRM1_VISEME_PRESETS;
exports.VisemeOrderError = VisemeOrderError;
exports.applySnapshot = applySnapshot;
exports.bareKeyOf = bareKeyOf;
exports.capabilityFlagsForMode = capabilityFlagsForMode;
exports.channelOf = channelOf;
exports.classifyViseme = classifyViseme;
exports.compositeVisemesLast = compositeVisemesLast;
exports.createBridgeBatcher = createBridgeBatcher;
exports.createHostClock = createHostClock;
exports.createInitialState = createInitialState;
exports.createMouthWriteGuard = createMouthWriteGuard;
exports.createStage = createStage;
exports.createVisemeClassifier = createVisemeClassifier;
exports.decodeEnvelope = decodeEnvelope;
exports.defaultFrameScheduler = defaultFrameScheduler;
exports.encodeEnvelope = encodeEnvelope;
exports.envelopeFromLevels = envelopeFromLevels;
exports.envelopeStep = envelopeStep;
exports.fromEngineEvent = fromEngineEvent;
exports.getAdapterFactory = getAdapterFactory;
exports.getCapabilityFlag = getCapabilityFlag;
exports.hasAdapter = hasAdapter;
exports.hostClockHandshake = hostClockHandshake;
exports.isCapabilityFlag = isCapabilityFlag;
exports.isStageEvent = isStageEvent;
exports.isStageEventType = isStageEventType;
exports.isStageMode = isStageMode;
exports.isViseme = isViseme;
exports.listAdapterVariants = listAdapterVariants;
exports.matchAvailableKey = matchAvailableKey;
exports.normalizeViseme = normalizeViseme;
exports.parseKeyList = parseKeyList;
exports.parsePluginKey = parsePluginKey;
exports.pluginNamespacedKey = pluginNamespacedKey;
exports.reduce = reduce;
exports.reduceAll = reduceAll;
exports.registerAdapter = registerAdapter;
exports.requiresStageInstance = requiresStageInstance;
exports.resetAdapterRegistry = resetAdapterRegistry;
exports.resolveModeSwitcher = resolveModeSwitcher;
exports.resolveStageMode = resolveStageMode;
exports.resolveStageModeDetailed = resolveStageModeDetailed;
exports.resolveTransitionMs = resolveTransitionMs;
exports.rmsAmplitude = rmsAmplitude;
exports.splitCompoundKey = splitCompoundKey;
exports.stageTransitionAction = stageTransitionAction;
exports.toVrm1Preset = toVrm1Preset;
exports.toWireState = toWireState;
exports.unregisterAdapter = unregisterAdapter;
//# sourceMappingURL=index.cjs.map
//# sourceMappingURL=index.cjs.map