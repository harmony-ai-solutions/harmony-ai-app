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
  SET_BLINK: "setBlink"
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
  STAGE_LOCAL_EVENT_TYPE.HOST_PLAYBACK,
  STAGE_LOCAL_EVENT_TYPE.VIEW_CHANGE,
  STAGE_LOCAL_EVENT_TYPE.SET_GARMENTS,
  STAGE_LOCAL_EVENT_TYPE.SET_BLINK
];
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

export { BLINK_CLOSE_MS, BLINK_DOUBLE_GAP_MAX_MS, BLINK_DOUBLE_GAP_MIN_MS, BLINK_DOUBLE_PROBABILITY, BLINK_DURATION_MS, BLINK_FIRST_MAX_MS, BLINK_FIRST_MIN_MS, BLINK_HOLD_MS, BLINK_INTERVAL_MAX_MS, BLINK_INTERVAL_MIN_MS, BLINK_OPEN_MS, BRIDGE_ENVELOPE_VERSION, BlinkScheduler, CANONICAL_VISEMES, ENGINE_EVENT_TYPE, STAGE_EVENT_TYPES, STAGE_LOCAL_EVENT_TYPE, VISEME_ALIASES, VRM1_FALLBACK_OF_VISEME, VRM1_PRESET_OF_VISEME, VRM1_VISEME_PRESETS, VisemeOrderError, compositeVisemesLast, createMouthWriteGuard, envelopeFromLevels, envelopeStep, fromEngineEvent, isStageEvent, isStageEventType, isViseme, normalizeViseme, parseSetBlinkPayload, parseSetGarmentsPayload, rmsAmplitude, toVrm1Preset };
//# sourceMappingURL=chunk-OMMEBL3R.js.map
//# sourceMappingURL=chunk-OMMEBL3R.js.map