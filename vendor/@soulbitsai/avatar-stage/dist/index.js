export { COMPOUND_KEY_SPLIT, PLUGIN_KEY_PREFIX, bareKeyOf, matchAvailableKey, parsePluginKey, pluginNamespacedKey, splitCompoundKey } from './chunk-3JTCZWOB.js';
export { DEFAULT_TEXTURE_QUALITY, STAGE_HOST_EVENT_TYPE, TEXTURE_BUDGET_BYTES_PER_GIB, TEXTURE_BUDGET_DEFAULT_BYTES, TEXTURE_BUDGET_MAX_BYTES, TEXTURE_BUDGET_MIN_BYTES, TEXTURE_MIB, TEXTURE_QUALITY_CAPS, TEXTURE_QUALITY_CAP_STEPS, TEXTURE_QUALITY_FLOOR_CAP, TEXTURE_QUALITY_VALUES, buildTextureQualityNotice, cappedTextureSize, countShrunkTextures, deviceTextureBudgetBytes, estimateTextureBytes, imageDimensions, isGraphicsMemoryError, isTextureQuality, nextTextureCap, parseGlbTextureImages, parseTextureBudgetBytes, parseTextureQuality, planTextureQuality, pngDimensions, resolveTextureBudgetBytes, textureErrorText, textureMemoryBytes } from './chunk-P2LAYIJD.js';
import { STAGE_LOCAL_EVENT_TYPE, parseSetPoseProbePayload, parseSetRenderPayload, parseSetBlinkPayload, parseSetGarmentsPayload, normalizeViseme, parseAppearanceDocument, documentLookId, isViseme, BRIDGE_ENVELOPE_VERSION, STAGE_EVENT_TYPES, documentRenderRefusal, documentLook } from './chunk-CWBLSBQZ.js';
export { BLINK_CLOSE_MS, BLINK_DOUBLE_GAP_MAX_MS, BLINK_DOUBLE_GAP_MIN_MS, BLINK_DOUBLE_PROBABILITY, BLINK_DURATION_MS, BLINK_FIRST_MAX_MS, BLINK_FIRST_MIN_MS, BLINK_HOLD_MS, BLINK_INTERVAL_MAX_MS, BLINK_INTERVAL_MIN_MS, BLINK_OPEN_MS, BRIDGE_ENVELOPE_VERSION, BlinkScheduler, CANONICAL_VISEMES, DEFAULT_RENDER_SETTINGS, ENGINE_EVENT_TYPE, FRONT_RIGHT_LIGHT_POSITION, LIGHT_DIRECTION_ANGLES_DEG, LIGHT_ELEVATION_DEG, LIGHT_HEIGHT_MAX_DEG, LIGHT_HEIGHT_MIN_DEG, LIGHT_RADIUS, POSE_PROBE_LIMITS, RENDER_DEFAULTS, RENDER_LIGHT_DIRECTIONS, RENDER_OUTLINE_COLOR_MODES, RENDER_OUTLINE_WIDTH_DEFAULTS, RENDER_SHADOW_MODES, RENDER_SHADOW_RADIUS, RENDER_SHADOW_STRENGTHS, RENDER_SHADOW_TYPES, RENDER_SHADOW_TYPE_RULES, RENDER_STYLES, RENDER_STYLE_DEFAULTS, RENDER_TONE_MODES, STAGE_EVENT_TYPES, STAGE_LOCAL_EVENT_TYPE, VISEME_ALIASES, VRM1_FALLBACK_OF_VISEME, VRM1_PRESET_OF_VISEME, VRM1_VISEME_PRESETS, VisemeOrderError, authoredRender, canRenderDocument, compositeVisemesLast, createMouthWriteGuard, documentForm, documentLook, documentLookId, documentRenderRefusal, envelopeFromLevels, envelopeStep, fromEngineEvent, isAppearanceDocument, isResolvedLook, isStageEvent, isStageEventType, isViseme, lightDirectionPosition, mergeRender, normalizeViseme, oppositeLightDirection, parseAppearanceDocument, parseSetBlinkPayload, parseSetGarmentsPayload, parseSetPoseProbePayload, parseSetRenderPayload, resolveRenderSettings, rmsAmplitude, toVrm1Preset, validateRenderSettings } from './chunk-CWBLSBQZ.js';
import { VIEW_BODY_NAME, cloneViewPreset, VIEW_DEFAULTS, viewsEqual, VIEW_FACE_NAME, resolveViewTarget, VIEW_SCALE_LIMITS, VIEW_TRANSITION_MS, getAdapterFactory, resolveTransitionMs, resolveViewPresets, pinchView, panViewBy, selectAutoView, startViewTransition, stepViewTransition } from './chunk-GMTXCMQB.js';
export { DuplicateAdapterError, STAGE_VARIANTS, TRANSITION_BUDGETS, TRANSITION_BUDGET_RANGE, VIEW_BODY_NAME, VIEW_DEFAULTS, VIEW_FACE_NAME, VIEW_HOLD_MS, VIEW_SCALE_LIMITS, VIEW_TRANSITION_MS, clampViewPreset, cloneViewPreset, easeInOutCubic, fitContentSize, getAdapterFactory, hasAdapter, lerpViewPreset, listAdapterVariants, panViewBy, parseViewPreset, parseViewPresets, pinchView, registerAdapter, resetAdapterRegistry, resolveTransitionMs, resolveViewPresets, resolveViewTarget, sampleViewTransition, screenToViewPoint, selectAutoView, startViewTransition, stepViewTransition, unregisterAdapter, viewFitKind, viewFrameForAlign, viewPointToScreen, viewPresetsEqual, viewTransitionProgress, viewsEqual } from './chunk-GMTXCMQB.js';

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
function clamp01(value) {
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
  const low = clamp01(bands?.low);
  const midMid = clamp01(bands?.midMid);
  const midHigh = clamp01(bands?.midHigh);
  const high = clamp01(bands?.high);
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
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function maybeJsonObject(value) {
  if (typeof value === "string") {
    const text = value.trim();
    if (text === "" || text[0] !== "{") return null;
    try {
      const parsed = JSON.parse(text);
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return isRecord(value) ? value : null;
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
    input: isRecord(raw) ? raw : document,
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

export { BRIDGE_CHANNEL, BRIDGE_MESSAGE_TYPE, CAPABILITY_FLAGS, CAPABILITY_FLAG_IDS, DEFAULT_BRIDGE_INTERVAL_MS, DEFAULT_STAGE_MODE, MODE_SWITCHER_CONTEXTS, NEUTRAL_EXPRESSION_KEY, SILENCE_VISEME, STAGE_MODES, STAGE_MODE_ENTRIES, STAGE_TRANSITION_ACTIONS, StageError, VISEME_CLASSIFIER_TUNING, applySnapshot, attachViewGestures, capabilityFlagsForMode, channelOf, classifyViseme, createBridgeBatcher, createHostClock, createInitialState, createStage, createVisemeClassifier, decodeEnvelope, defaultFrameScheduler, encodeEnvelope, getCapabilityFlag, hostClockHandshake, isCapabilityFlag, isStageMode, parseKeyList, reduce, reduceAll, requiresStageInstance, resolveModeSwitcher, resolveStageMode, resolveStageModeDetailed, setViewCurrent, stageTransitionAction, toWireState };
//# sourceMappingURL=index.js.map
//# sourceMappingURL=index.js.map