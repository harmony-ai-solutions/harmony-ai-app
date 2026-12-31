/**
 * Engine-event ↔ avatar stage wiring (avatar feature 5-1, desktop 4-1 parity).
 *
 * The chat session forwards the same fourteen engine event types the desktop
 * host forwards (avatar 4-1 + phase 3-3 activity channels); this module owns
 * the parsing rules so they are testable without a socket, a WebView or a
 * store:
 *
 *   in  `AI_EXPRESSION_UPDATE`            → `StageEvent` + the store's chip feed
 *   in  `APPEARANCE_UPDATE`               → `StageEvent` + a manifest hot-swap
 *   in  `EXPRESSION_SET`                  → `StageEvent` (vocabulary preload)
 *   in  `AVATAR_V1_REQUEST_CAPABILITIES`  → the register answer (outbound)
 *   in  `AVATAR_V1_PRESENCE_REJECTED`     → `StageEvent` (diagnostic)
 *   in  `ENTITY_UTTERANCE[_EDIT]`         → `StageEvent` (speaking window)
 *   in  `STT_SPEECH_*` / `STT_START/STOP_LISTEN` → `StageEvent` (listening)
 *   in  `TYPING_INDICATOR`                → `StageEvent` (thinking)
 *   in  `RECORDING_INDICATOR`             → `StageEvent` (thinking, audio mode)
 *   in  `host/viseme` / `host/playback`   → `StageEvent` (mouth + playback)
 *
 * Every payload tag below is copied verbatim from the Go source, snake_case:
 *
 *   - `modules/cognition/base.go` → `CharacterExpression` (`AI_EXPRESSION_UPDATE`)
 *   - `avatar/handlers.go`        → `AppearanceUpdatePayload` sketch (phase 8),
 *     `registerPayload` / `RegisterEntry`, `AvatarState` / `ExpressionSetRef`
 *   - `database/models/avatar.go` → `CharacterAppearanceSync`
 *
 * Nothing here dispatches or fetches: the caller owns side effects. Malformed
 * input always degrades to `null` (+ a caller-side warning), never a throw.
 *
 * Deliberate difference from the desktop copy: the plugin id is
 * **`soulbits.app.ui`** (the app host's presence), not `soulbits.desktop.ui`.
 */

import {
  ENGINE_EVENT_TYPE,
  STAGE_LOCAL_EVENT_TYPE,
  fromEngineEvent,
  parseKeyList,
  type AppearancePreview,
  type AppearanceUpdatePayload,
  type AvatarStateSnapshot,
  type CharacterAppearanceSync,
  type CharacterExpressionPayload,
  type RegisterPayload,
  type SetPoseProbePayload,
  type StageEvent,
} from '@soulbitsai/avatar-stage';
import { pickStageAppearance } from '../../store/avatarStageUtils';

/**
 * The app host's presence/plugin id (avatar feature 1-1, rev 9): the id the
 * engine stamps on the `ExpressionSet` of everything this client registered and
 * the key the at-most-one-active-session-per-(entity, pluginID) claim uses.
 */
export const APP_AVATAR_PLUGIN_ID = 'soulbits.app.ui';

/**
 * Engine event types the app wires into the stage (desktop parity: the 14
 * shared types, plus `RECORDING_INDICATOR` — audio mode's thinking indicator,
 * 7-4e C2).
 */
export const AVATAR_STAGE_ENGINE_EVENTS = Object.freeze({
  EXPRESSION: ENGINE_EVENT_TYPE.AI_EXPRESSION_UPDATE,
  APPEARANCE: ENGINE_EVENT_TYPE.APPEARANCE_UPDATE,
  EXPRESSION_SET: ENGINE_EVENT_TYPE.EXPRESSION_SET,
  REQUEST_CAPABILITIES: ENGINE_EVENT_TYPE.AVATAR_V1_REQUEST_CAPABILITIES,
  PRESENCE_REJECTED: ENGINE_EVENT_TYPE.AVATAR_V1_PRESENCE_REJECTED,
  UTTERANCE: ENGINE_EVENT_TYPE.ENTITY_UTTERANCE,
  UTTERANCE_EDIT: ENGINE_EVENT_TYPE.ENTITY_UTTERANCE_EDIT,
  STT_SPEECH_STARTED: ENGINE_EVENT_TYPE.STT_SPEECH_STARTED,
  STT_SPEECH_STOPPED: ENGINE_EVENT_TYPE.STT_SPEECH_STOPPED,
  STT_START_LISTEN: ENGINE_EVENT_TYPE.STT_START_LISTEN,
  STT_STOP_LISTEN: ENGINE_EVENT_TYPE.STT_STOP_LISTEN,
  TYPING: ENGINE_EVENT_TYPE.TYPING_INDICATOR,
  RECORDING: 'RECORDING_INDICATOR',
  HOST_VISEME: STAGE_LOCAL_EVENT_TYPE.HOST_VISEME,
  HOST_PLAYBACK: STAGE_LOCAL_EVENT_TYPE.HOST_PLAYBACK,
});

/** The wire event types the register handshake answers with (1-1 rev 9). */
export const AVATAR_REGISTER_EVENT_TYPES = Object.freeze({
  EXPRESSIONS: ENGINE_EVENT_TYPE.AVATAR_V1_REGISTER_EXPRESSIONS,
  STANCES: ENGINE_EVENT_TYPE.AVATAR_V1_REGISTER_STANCES,
});

/** One outbound register payload plus its wire event type. */
export interface AvatarRegisterMessage {
  eventType: string;
  payload: RegisterPayload;
}

/** The register handshake answer built from one snapshot. */
export interface AvatarRegisterPlan {
  /** The `plugin_id` used (`APP_AVATAR_PLUGIN_ID` unless overridden). */
  pluginId: string;
  /** Outbound messages (empty = the presence stays silent). */
  messages: AvatarRegisterMessage[];
  /** The vocabulary the engine validated the anchor against (diagnostics). */
  expressionSet: string;
  reason: 'declared' | 'no-appearance' | 'no-declared-expression-set';
}

/**
 * Wrap a raw engine payload into the shared `StageEvent` (the same shape the
 * reducer consumes), keeping every field. `null` for a type the stage does not
 * consume, so callers can fall through to their default logging.
 */
export function toStageEvent(type: string, payload: unknown, at: number = Date.now()): StageEvent | null {
  if (typeof type !== 'string' || type === '') return null;
  return fromEngineEvent(type, payload ?? {}, at);
}

/** The emulator motion probe's axes on the engine's dev route (snake_case, degrees). */
export interface AvatarExpressionPoseProbe {
  head_yaw?: number;
  head_pitch?: number;
  head_roll?: number;
  hips_yaw?: number;
}

/** `CharacterExpression` plus the optional dev-route motion probe (7-5, stage 0.14.0). */
export interface AvatarExpressionPayload extends CharacterExpressionPayload {
  pose_probe?: AvatarExpressionPoseProbe;
}

const POSE_PROBE_FIELDS: ReadonlyArray<keyof AvatarExpressionPoseProbe> = [
  'head_yaw',
  'head_pitch',
  'head_roll',
  'hips_yaw',
];

/**
 * Keep the probe only as a plain object whose present axes are finite numbers:
 * anything that is not an object is dropped, and a non-number axis is dropped
 * while its valid siblings stay (an empty `{}` stays `{}`, zeroing the probe).
 */
function normalizePoseProbe(raw: unknown): AvatarExpressionPoseProbe | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const probe: AvatarExpressionPoseProbe = {};
  for (const field of POSE_PROBE_FIELDS) {
    const value = record[field];
    if (typeof value === 'number' && Number.isFinite(value)) probe[field] = value;
  }
  return probe;
}

/**
 * The `setPoseProbe` action payload for a sanitised engine probe: the four
 * axes in the stage's camelCase names, an absent axis as 0.
 */
export function poseProbeStagePayload(
  probe: AvatarExpressionPoseProbe,
): SetPoseProbePayload {
  return {
    headYaw: probe.head_yaw ?? 0,
    headPitch: probe.head_pitch ?? 0,
    headRoll: probe.head_roll ?? 0,
    hipsYaw: probe.hips_yaw ?? 0,
  };
}

/**
 * Validate an `AI_EXPRESSION_UPDATE` payload (`cognition.CharacterExpression`).
 *
 * `emotional_state` and `facial_expression` have no `omitempty` in Go (so they
 * are always on the wire); a payload carrying none of them — nor
 * `expression_key` / `entity_id` — is not an expression update and is refused.
 *
 * The optional `pose_probe` (engine dev route, 7-5) is sanitised in place; a
 * malformed probe is dropped without disturbing the rest of the payload.
 */
export function normalizeExpressionPayload(raw: unknown): AvatarExpressionPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const identity = ['entity_id', 'emotional_state', 'facial_expression', 'expression_key'];
  const known = identity.some(
    key => typeof record[key] === 'string' && (record[key] as string) !== '',
  );
  if (!known) return null;
  const payload: AvatarExpressionPayload = {
    ...(record as unknown as AvatarExpressionPayload),
  };
  if ('pose_probe' in record) {
    const probe = normalizePoseProbe(record.pose_probe);
    if (probe) payload.pose_probe = probe;
    else delete payload.pose_probe;
  }
  return payload;
}

/**
 * The engine-composed reveal note (`avatar/reveal_note.go`
 * `AppearanceUpdateNote`): a localizable key, an English fallback text and the
 * interpolation params (`name`, `design`, `possessive`). Present only when the
 * character's reply did not mention the revealed outfit (phase 8-3 / 8-6).
 */
export interface AvatarRevealNote {
  key: string;
  text: string;
  params: Record<string, string>;
}

/** Preview media a reveal may carry; `kind` names which medium won (8-2/8-3). */
export interface AvatarAppearancePreview extends AppearancePreview {
  kind?: 'poster' | 'generated';
}

/**
 * `APPEARANCE_UPDATE` payload as the app and phase 8 engines emit it: the
 * shared stage payload plus the optional reveal note and preview kind.
 */
export interface AvatarAppearanceUpdatePayload
  extends Omit<AppearanceUpdatePayload, 'preview'> {
  preview?: AvatarAppearancePreview;
  note?: AvatarRevealNote;
}

function normalizeRevealNote(raw: unknown): AvatarRevealNote | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const key = typeof record.key === 'string' ? record.key.trim() : '';
  const text = typeof record.text === 'string' ? record.text.trim() : '';
  if (key === '' && text === '') return null;
  const params: Record<string, string> = {};
  if (record.params && typeof record.params === 'object' && !Array.isArray(record.params)) {
    for (const [name, value] of Object.entries(record.params as Record<string, unknown>)) {
      if (typeof value === 'string') params[name] = value;
    }
  }
  return { key, text, params };
}

/**
 * Validate an `APPEARANCE_UPDATE` payload. The type is defined by phase 1-4 and
 * emitted by phase 8; the two identity fields (`entity_id`, `appearance_id`)
 * are what make a hot-swap possible, so both are required.
 *
 * Phase 8 additive fields mirrored verbatim: `preview.kind`
 * (`"poster"`/`"generated"`) and the optional `note`
 * (`{key, text, params}`). A malformed note/preview is dropped rather than
 * refusing the whole update — the appearance flip must still reach the stage.
 */
export function normalizeAppearanceUpdatePayload(
  raw: unknown,
): AvatarAppearanceUpdatePayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const entityId = typeof record.entity_id === 'string' ? record.entity_id.trim() : '';
  const appearanceId =
    typeof record.appearance_id === 'string' ? record.appearance_id.trim() : '';
  if (entityId === '' || appearanceId === '') return null;

  const payload: AvatarAppearanceUpdatePayload = {
    entity_id: entityId,
    appearance_id: appearanceId,
  };
  if (typeof record.binding_id === 'string' && record.binding_id !== '') {
    payload.binding_id = record.binding_id;
  }
  if (typeof record.reason === 'string' && record.reason !== '') {
    payload.reason = record.reason;
  }
  const previewRaw = record.preview;
  if (previewRaw && typeof previewRaw === 'object' && !Array.isArray(previewRaw)) {
    const preview = previewRaw as Record<string, unknown>;
    const next: AvatarAppearancePreview = {};
    if (preview.kind === 'poster' || preview.kind === 'generated') {
      next.kind = preview.kind;
    }
    if (typeof preview.poster_url === 'string' && preview.poster_url !== '') {
      next.poster_url = preview.poster_url;
    }
    if (typeof preview.generated_image_ref === 'string' && preview.generated_image_ref !== '') {
      next.generated_image_ref = preview.generated_image_ref;
    }
    if (Object.keys(next).length > 0) payload.preview = next;
  }
  const note = normalizeRevealNote(record.note);
  if (note) payload.note = note;
  return payload;
}

/**
 * Parse one appearance key list. The wire field is a JSON-encoded string array;
 * the literal `"null"` means "every key the profile's vocabulary offers", and
 * anything unparseable reads as "nothing declared". A raw array is tolerated so
 * a future non-string encoding cannot break the client.
 */
export function keyListOf(raw: unknown): string[] {
  const parsed = Array.isArray(raw) ? raw : parseKeyList(raw as string);
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const item of parsed) {
    if (typeof item !== 'string') continue;
    const key = item.trim();
    if (key === '' || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

/**
 * Build the register handshake answer for one entity snapshot.
 *
 * Semantics (avatar 1-1/1-4, `avatar/handlers.go`):
 *
 *   - the payload is `{plugin_id, entries:[{key, description?}]}` and the wire
 *     event types are `AVATAR_V1_REGISTER_EXPRESSIONS` / `..._REGISTER_STANCES`
 *     (there is no bare `AVATAR_V1_REGISTER`);
 *   - the **bound appearance** is the declaration: its `expression_keys_json`
 *     lists the keys this client can render. The literal `"null"` means "every
 *     key the profile offers" — those keys are not on the wire, so there is
 *     nothing this presence can name and it stays **silent** (the engine
 *     already owns the profile set);
 *   - `snapshot.expression_set_ref` is carried through as diagnostics: `set`
 *     names the vocabulary the anchor was validated against and `registry` says
 *     whether a profile vocabulary exists at all. It never substitutes for the
 *     key list — a snapshot carries counts, not keys.
 */
export function buildRegisterPayloads(
  snapshot: AvatarStateSnapshot | null | undefined,
  pluginId: string = APP_AVATAR_PLUGIN_ID,
): AvatarRegisterPlan {
  const id =
    typeof pluginId === 'string' && pluginId.trim() !== ''
      ? pluginId.trim()
      : APP_AVATAR_PLUGIN_ID;
  const expressionSet =
    typeof snapshot?.expression_set_ref?.set === 'string' ? snapshot.expression_set_ref.set : '';
  const silent = (reason: AvatarRegisterPlan['reason']): AvatarRegisterPlan => ({
    pluginId: id,
    messages: [],
    expressionSet,
    reason,
  });

  const appearance: CharacterAppearanceSync | null = pickStageAppearance(snapshot);
  if (!appearance) return silent('no-appearance');

  const expressionKeys = keyListOf(appearance.expression_keys_json);
  if (expressionKeys.length === 0) return silent('no-declared-expression-set');

  const messages: AvatarRegisterMessage[] = [
    {
      eventType: AVATAR_REGISTER_EVENT_TYPES.EXPRESSIONS,
      payload: { plugin_id: id, entries: expressionKeys.map(key => ({ key })) },
    },
  ];
  const stanceKeys = keyListOf(appearance.stance_keys_json);
  if (stanceKeys.length > 0) {
    messages.push({
      eventType: AVATAR_REGISTER_EVENT_TYPES.STANCES,
      payload: { plugin_id: id, entries: stanceKeys.map(key => ({ key })) },
    });
  }

  return { pluginId: id, messages, expressionSet, reason: 'declared' };
}

/**
 * Project one `CharacterExpression` onto what a read-only chip shows.
 *
 * `expression_key` is the adapter-facing key (phase 1-4); the legacy
 * `facial_expression` pair is still populated by the engine, so it is the
 * fallback label. `null` when there is nothing honest to render.
 */
export function expressionChipView(expression: unknown): {
  key: string;
  set: string;
  source: string;
  emotionalState: string;
  dominantEmotion: string;
  intensity: number | null;
} | null {
  if (!expression || typeof expression !== 'object' || Array.isArray(expression)) return null;
  const record = expression as Record<string, unknown>;
  const key =
    typeof record.expression_key === 'string' && record.expression_key !== ''
      ? record.expression_key
      : typeof record.facial_expression === 'string'
        ? record.facial_expression
        : '';
  if (key === '') return null;
  const numeric = Number(record.dominant_intensity);
  return {
    key,
    set: typeof record.expression_set === 'string' ? record.expression_set : '',
    source: typeof record.source === 'string' ? record.source : '',
    emotionalState: typeof record.emotional_state === 'string' ? record.emotional_state : '',
    dominantEmotion: typeof record.dominant_emotion === 'string' ? record.dominant_emotion : '',
    intensity: Number.isFinite(numeric) ? numeric : null,
  };
}

/** What the session should do with one engine event (pure decision). */
export type AvatarEngineEventPlan =
  | { kind: 'expression'; payload: AvatarExpressionPayload; stageEvent: StageEvent }
  | { kind: 'appearance'; payload: AvatarAppearanceUpdatePayload; stageEvent: StageEvent }
  | { kind: 'expression-set'; stageEvent: StageEvent }
  | { kind: 'request-capabilities'; entityId: string }
  | { kind: 'presence-rejected'; entityId: string; pluginId: string; reason: string }
  | { kind: 'stage-event'; stageEvent: StageEvent };

/**
 * Event types forwarded straight through the shared `fromEngineEvent` helper
 * (activity / mouth channels). The payload keeps every snake_case field; the
 * reducer validates its own semantics (self-utterance, foreign entity, etc.).
 */
const DIRECT_STAGE_EVENT_TYPES: ReadonlySet<string> = new Set<string>([
  AVATAR_STAGE_ENGINE_EVENTS.UTTERANCE,
  AVATAR_STAGE_ENGINE_EVENTS.UTTERANCE_EDIT,
  AVATAR_STAGE_ENGINE_EVENTS.STT_SPEECH_STARTED,
  AVATAR_STAGE_ENGINE_EVENTS.STT_SPEECH_STOPPED,
  AVATAR_STAGE_ENGINE_EVENTS.STT_START_LISTEN,
  AVATAR_STAGE_ENGINE_EVENTS.STT_STOP_LISTEN,
  AVATAR_STAGE_ENGINE_EVENTS.TYPING,
  AVATAR_STAGE_ENGINE_EVENTS.HOST_VISEME,
  AVATAR_STAGE_ENGINE_EVENTS.HOST_PLAYBACK,
]);

/** STT speech/recording lifecycle events carry an optional, usually empty payload. */
const STT_EVENT_TYPES: ReadonlySet<string> = new Set<string>([
  AVATAR_STAGE_ENGINE_EVENTS.STT_SPEECH_STARTED,
  AVATAR_STAGE_ENGINE_EVENTS.STT_SPEECH_STOPPED,
  AVATAR_STAGE_ENGINE_EVENTS.STT_START_LISTEN,
  AVATAR_STAGE_ENGINE_EVENTS.STT_STOP_LISTEN,
]);

/**
 * Parse + validate one wire event into the action the session performs. `null`
 * means "not an avatar event — fall through to the default logging".
 *
 * The stage events keep the engine payload verbatim and carry the host clock
 * stamp the reducer uses (`t`).
 */
export function parseAvatarEngineEvent(
  type: string,
  payload: unknown,
  at: number = Date.now(),
): AvatarEngineEventPlan | null {
  switch (type) {
    case AVATAR_STAGE_ENGINE_EVENTS.EXPRESSION: {
      const expression = normalizeExpressionPayload(payload);
      if (!expression) return null;
      const stageEvent = toStageEvent(type, expression, at);
      return stageEvent ? { kind: 'expression', payload: expression, stageEvent } : null;
    }
    case AVATAR_STAGE_ENGINE_EVENTS.APPEARANCE: {
      const appearance = normalizeAppearanceUpdatePayload(payload);
      if (!appearance) return null;
      const stageEvent = toStageEvent(type, appearance, at);
      return stageEvent ? { kind: 'appearance', payload: appearance, stageEvent } : null;
    }
    case AVATAR_STAGE_ENGINE_EVENTS.EXPRESSION_SET: {
      // The preload is consumed by the reducer as-is; a payload without the
      // effective set is dropped (never dispatched half-shaped).
      const record = (payload && typeof payload === 'object' ? payload : {}) as Record<
        string,
        unknown
      >;
      if (!record.effective_set && !record.plugin_id) return null;
      const stageEvent = toStageEvent(type, record, at);
      return stageEvent ? { kind: 'expression-set', stageEvent } : null;
    }
    case AVATAR_STAGE_ENGINE_EVENTS.REQUEST_CAPABILITIES: {
      const record = (payload && typeof payload === 'object' ? payload : {}) as Record<
        string,
        unknown
      >;
      const entityId = typeof record.entity_id === 'string' ? record.entity_id : '';
      return { kind: 'request-capabilities', entityId };
    }
    case AVATAR_STAGE_ENGINE_EVENTS.PRESENCE_REJECTED: {
      const record = (payload && typeof payload === 'object' ? payload : {}) as Record<
        string,
        unknown
      >;
      return {
        kind: 'presence-rejected',
        entityId: typeof record.entity_id === 'string' ? record.entity_id : '',
        pluginId: typeof record.plugin_id === 'string' ? record.plugin_id : '',
        reason: typeof record.reason === 'string' ? record.reason : '',
      };
    }
    case AVATAR_STAGE_ENGINE_EVENTS.RECORDING: {
      // Audio mode: the engine sends `RECORDING_INDICATOR` (`{entity_id,
      // is_recording}`, modules/cognition.go `sendIndicatorEvent`) while it
      // generates her voice. The stage (0.14.0) has no recording event;
      // `TYPING_INDICATOR` is its thinking channel, so map `is_recording` onto
      // `is_typing` (7-4e C2). A payload without a boolean is not usable.
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
      const record = payload as Record<string, unknown>;
      if (typeof record.is_recording !== 'boolean') return null;
      const mapped: Record<string, unknown> = { is_typing: record.is_recording };
      if (typeof record.entity_id === 'string' && record.entity_id !== '') {
        mapped.entity_id = record.entity_id;
      }
      const stageEvent = toStageEvent(AVATAR_STAGE_ENGINE_EVENTS.TYPING, mapped, at);
      return stageEvent ? { kind: 'stage-event', stageEvent } : null;
    }
    default: {
      if (!DIRECT_STAGE_EVENT_TYPES.has(type)) return null;
      if (payload !== undefined && payload !== null && typeof payload !== 'object') return null;
      if (Array.isArray(payload)) return null;
      const record =
        payload && typeof payload === 'object'
          ? (payload as Record<string, unknown>)
          : {};
      // STT lifecycle events legitimately carry an empty payload; every other
      // direct channel needs at least one field to be meaningful (the stage
      // reducer tolerates missing optional fields, but an empty object is not
      // an event worth dispatching).
      if (!STT_EVENT_TYPES.has(type) && Object.keys(record).length === 0) return null;
      const stageEvent = toStageEvent(type, record, at);
      return stageEvent ? { kind: 'stage-event', stageEvent } : null;
    }
  }
}
