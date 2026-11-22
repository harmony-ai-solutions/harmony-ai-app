/**
 * Engine event model for the avatar stage.
 *
 * Every payload interface below mirrors the JSON tags of the Go engine struct
 * that produces the event. The tags are **snake_case** and are copied verbatim;
 * the checklist to diff against is
 *
 *   - `modules/cognition/base.go`  -> `CharacterExpression`
 *   - `events/events.go`          -> `EVENT_TYPE_*` constants, `Utterance`
 *   - `avatar/handlers.go`        -> `EXPRESSION_SET` preload, presence rejection
 *   - `avatar/handlers.go`        -> `AvatarState`, `ExpressionSetRef`
 *     (+ `management/routes_avatar_state.go` for the REST snapshot)
 *   - `database/models/avatar.go` -> `CharacterAppearanceSync`
 *   - `modules/cognition.go`      -> `TYPING_INDICATOR` payload
 *
 * Stance: additive `omitempty` fields are optional here; fields without
 * `omitempty` are required. Unknown extra fields on the wire are tolerated
 * (they are simply not read) so the engine can extend payloads without
 * breaking a shipped stage bundle.
 *
 * Direction is documented per event: `in` = engine -> stage, `out` = stage/host
 * -> engine (the register handshake). The stage never invents engine events.
 */
/** Bridge protocol version carried by every bridge envelope (`{v: 1}`). */
declare const BRIDGE_ENVELOPE_VERSION: 1;
/**
 * Engine event type strings, copied verbatim from `events/events.go`.
 *
 * | Go constant                                   | wire string                        |
 * | --------------------------------------------- | ---------------------------------- |
 * | `EVENT_TYPE_AI_EXPRESSION_UPDATE`             | `AI_EXPRESSION_UPDATE`             |
 * | `EVENT_TYPE_APPEARANCE_UPDATE`                | `APPEARANCE_UPDATE`                |
 * | `EVENT_TYPE_EXPRESSION_SET`                   | `EXPRESSION_SET`                   |
 * | `EVENT_TYPE_ENTITY_UTTERANCE`                 | `ENTITY_UTTERANCE`                 |
 * | `EVENT_TYPE_ENTITY_UTTERANCE_EDIT`            | `ENTITY_UTTERANCE_EDIT`            |
 * | `EVENT_TYPE_STT_SPEECH_STARTED`               | `STT_SPEECH_STARTED`               |
 * | `EVENT_TYPE_STT_SPEECH_STOPPED`               | `STT_SPEECH_STOPPED`               |
 * | `EVENT_TYPE_STT_START_LISTEN`                 | `STT_START_LISTEN`                 |
 * | `EVENT_TYPE_STT_STOP_LISTEN`                  | `STT_STOP_LISTEN`                  |
 * | `EVENT_TYPE_TYPING_INDICATOR`                 | `TYPING_INDICATOR`                 |
 * | `EVENT_TYPE_AVATAR_V1_REQUEST_CAPABILITIES`   | `AVATAR_V1_REQUEST_CAPABILITIES`   |
 * | `EVENT_TYPE_AVATAR_V1_REGISTER_EXPRESSIONS`   | `AVATAR_V1_REGISTER_EXPRESSIONS`   |
 * | `EVENT_TYPE_AVATAR_V1_REGISTER_STANCES`       | `AVATAR_V1_REGISTER_STANCES`       |
 * | `EVENT_TYPE_AVATAR_V1_PRESENCE_REJECTED`      | `AVATAR_V1_PRESENCE_REJECTED`      |
 */
declare const ENGINE_EVENT_TYPE: {
    readonly AI_EXPRESSION_UPDATE: "AI_EXPRESSION_UPDATE";
    readonly APPEARANCE_UPDATE: "APPEARANCE_UPDATE";
    readonly EXPRESSION_SET: "EXPRESSION_SET";
    readonly ENTITY_UTTERANCE: "ENTITY_UTTERANCE";
    readonly ENTITY_UTTERANCE_EDIT: "ENTITY_UTTERANCE_EDIT";
    readonly STT_SPEECH_STARTED: "STT_SPEECH_STARTED";
    readonly STT_SPEECH_STOPPED: "STT_SPEECH_STOPPED";
    readonly STT_START_LISTEN: "STT_START_LISTEN";
    readonly STT_STOP_LISTEN: "STT_STOP_LISTEN";
    readonly TYPING_INDICATOR: "TYPING_INDICATOR";
    readonly AVATAR_V1_REQUEST_CAPABILITIES: "AVATAR_V1_REQUEST_CAPABILITIES";
    readonly AVATAR_V1_REGISTER_EXPRESSIONS: "AVATAR_V1_REGISTER_EXPRESSIONS";
    readonly AVATAR_V1_REGISTER_STANCES: "AVATAR_V1_REGISTER_STANCES";
    readonly AVATAR_V1_PRESENCE_REJECTED: "AVATAR_V1_PRESENCE_REJECTED";
};
type EngineEventType = (typeof ENGINE_EVENT_TYPE)[keyof typeof ENGINE_EVENT_TYPE];
/**
 * Stage-local event types (host -> stage, and the snapshot replay seed).
 * These never travel to the engine; they only cross the RN <-> WebView bridge.
 */
declare const STAGE_LOCAL_EVENT_TYPE: {
    /** Replay seed: the `avatar/state` snapshot from the engine REST surface. */
    readonly SNAPSHOT: "stage/snapshot";
    /** Host lip-sync path: one canonical viseme + amplitude for this frame. */
    readonly HOST_VISEME: "host/viseme";
    /** Host audio playback lifecycle (playback start/end of the TTS utterance). */
    readonly HOST_PLAYBACK: "host/playback";
};
type StageLocalEventType = (typeof STAGE_LOCAL_EVENT_TYPE)[keyof typeof STAGE_LOCAL_EVENT_TYPE];
/** `cognition.ActiveDyad` (one active Plutchik dyad). */
interface ActiveDyad {
    keyword: string;
    /** `"primary"` or `"secondary"`. */
    type: string;
    source_emotions: string[];
    source_intensities: number[];
    combined_intensity: number;
    description: string;
}
/** `cognition.TopEmotionEntry` (one of the top-3 Ekman8 emotions). */
interface TopEmotionEntry {
    emotion: string;
    intensity: number;
    label: string;
}
/**
 * `cognition.CharacterExpression` — the `AI_EXPRESSION_UPDATE` payload
 * (`modules/cognition/base.go`). Attribution (`entity_id`, `message_id`) is
 * additive; `message_id` is empty for turns where the entity did not speak.
 */
interface CharacterExpressionPayload {
    emotional_state: string;
    facial_expression: string;
    /** Validated against the presence's EFFECTIVE set; unknown resolves to `neutral`. */
    expression_key?: string;
    /** `"character"` or `"plugin:{pluginID}"`. */
    expression_set?: string;
    /** Optional stance-registry key; empty = no stance. */
    stance_key?: string;
    /** `"turn"` for the per-turn classifier, `"idle"` for a registry when-rule. */
    source?: string;
    dominant_emotion?: string;
    dominant_intensity?: number;
    intensity_label?: string;
    emotion_intensities?: Record<string, number>;
    emotion_baselines?: Record<string, number>;
    active_dyads?: ActiveDyad[];
    top_emotions?: TopEmotionEntry[];
    entity_id?: string;
    message_id?: string;
}
/** Preview media a reveal may carry (`8-2` payload sketch). */
interface AppearancePreview {
    /** Dependency-free poster/thumbnail URL. */
    poster_url?: string;
    /** Imagination-module generated image reference. */
    generated_image_ref?: string;
}
/**
 * `APPEARANCE_UPDATE` payload — payload sibling of `AI_EXPRESSION_UPDATE`
 * (`avatar feature phase 1-4` defines the type, phase 8 emits it).
 */
interface AppearanceUpdatePayload {
    entity_id: string;
    appearance_id: string;
    binding_id?: string;
    preview?: AppearancePreview;
    /** `"reveal"` for the cognition-mediated reveal flow. */
    reason?: string;
}
/** `avatar.EffectiveSetEntry` — one entry of the effective vocabulary. */
interface EffectiveSetEntry {
    key: string;
    description?: string;
    /** `"core"`, `"custom"` or `"plugin"`. */
    source?: string;
    plugin_id?: string;
}
/** `avatar/handlers.go` `expressionSetPayload.effective_set`. */
interface EffectiveSet {
    expressions: EffectiveSetEntry[];
    stances: EffectiveSetEntry[];
}
/**
 * `EXPRESSION_SET` preload payload — the effective expression/stance set for
 * one presence (the engine's answer to a register event; REST fallback is
 * `GET /api/avatar/entities/:id/expression-set`).
 */
interface ExpressionSetPayload {
    plugin_id: string;
    effective_set: EffectiveSet;
    /** `merge_note` is a Go slice without `omitempty`, so `null` is possible. */
    merge_note: string[] | null;
}
/**
 * `events.Utterance` — the `ENTITY_UTTERANCE` / `ENTITY_UTTERANCE_EDIT`
 * payload. Only the fields the stage reads are typed strictly; the rest are
 * carried through so hosts can forward the raw payload without loss.
 *
 * `type`, `content`, `audio`, `audio_file` and `audio_type` have no
 * `omitempty` in Go and are therefore required.
 */
interface UtterancePayload {
    message_id?: string;
    entity_id?: string;
    type: string;
    content: string;
    audio: string;
    audio_file: string;
    audio_type: string;
    audio_duration?: number;
    image_data?: string;
    image_mime_type?: string;
    image_interpretation?: string;
    image_ingested?: boolean;
    message_type?: string;
    is_recon_followup?: boolean;
    is_edited?: boolean;
    edit_of_message_id?: string;
}
/** `TYPING_INDICATOR` payload (`modules/cognition.go` `sendIndicatorEvent`). */
interface TypingIndicatorPayload {
    entity_id: string;
    is_typing: boolean;
}
/** `AVATAR_V1_REQUEST_CAPABILITIES` payload (`avatar/handlers.go`). */
interface RequestCapabilitiesPayload {
    entity_id: string;
}
/** `AVATAR_V1_PRESENCE_REJECTED` payload (`avatar/handlers.go` `claimPresence`). */
interface PresenceRejectedPayload {
    entity_id: string;
    plugin_id: string;
    reason: string;
}
/** One entry of an outbound register payload (`avatar.RegisterEntry`). */
interface RegisterEntryPayload {
    key: string;
    description?: string;
}
/**
 * Outbound `AVATAR_V1_REGISTER_EXPRESSIONS` / `..._REGISTER_STANCES` payload
 * (`avatar/handlers.go` `registerPayload`). Plugins register on connect; the
 * engine answers with `EXPRESSION_SET`.
 */
interface RegisterPayload {
    plugin_id: string;
    entries: RegisterEntryPayload[];
}
/** `database/models.CharacterAppearanceSync` — the appearance binding wire twin. */
interface CharacterAppearanceSync {
    id: string;
    character_profile_id: string;
    library_item_id: string;
    label: string;
    gating_text: string;
    visibility: string;
    /** JSON-encoded string array (e.g. `'["neutral","joy"]'`). */
    expression_keys_json: string;
    /** JSON-encoded string array. */
    stance_keys_json: string;
    /** `0`/`1` — the wire pins the JSON-number convention. */
    is_active: number;
    sort_order: number;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
}
/** `avatar.PresenceSummary` — one registered presence inside `ExpressionSetRef`. */
interface PresenceSummary {
    plugin_id: string;
    expressions: number;
    stances: number;
}
/** `avatar.ExpressionSetRef` — the vocabulary the snapshot expression was validated against. */
interface ExpressionSetRef {
    set: string;
    plugin_id?: string;
    registry: boolean;
    presences: PresenceSummary[];
}
/**
 * `GET /api/avatar/entities/:id/state` — the stage snapshot / replay source
 * (`management/routes_avatar_state.go` `avatarStateResponse`).
 */
interface AvatarStateSnapshot {
    entity_id: string;
    /** `null` = no turn/idle selection yet; the stage defaults to `neutral`. */
    current_expression: CharacterExpressionPayload | null;
    active_appearance: CharacterAppearanceSync | null;
    available_appearances: CharacterAppearanceSync[];
    expression_set_ref: ExpressionSetRef;
}
/**
 * `t` is the optional host-clock timestamp (ms) the host attaches when it
 * forwards an event. It is the only time source the reducer uses, which keeps
 * the reducer pure and replay-deterministic.
 */
interface StageEventBase {
    t?: number;
}
/** `AI_EXPRESSION_UPDATE` (in). */
interface AiExpressionUpdateEvent extends StageEventBase {
    type: "AI_EXPRESSION_UPDATE";
    payload: CharacterExpressionPayload;
}
/** `APPEARANCE_UPDATE` (in) — an appearance hot-swap / reveal. */
interface AppearanceUpdateEvent extends StageEventBase {
    type: "APPEARANCE_UPDATE";
    payload: AppearanceUpdatePayload;
}
/** `EXPRESSION_SET` (in) — the effective vocabulary preload for this presence. */
interface ExpressionSetEvent extends StageEventBase {
    type: "EXPRESSION_SET";
    payload: ExpressionSetPayload;
}
/** `ENTITY_UTTERANCE` (in) — self utterances open the speaking window. */
interface EntityUtteranceEvent extends StageEventBase {
    type: "ENTITY_UTTERANCE";
    payload: UtterancePayload;
}
/** `ENTITY_UTTERANCE_EDIT` (in) — a recon edit; same payload shape. */
interface EntityUtteranceEditEvent extends StageEventBase {
    type: "ENTITY_UTTERANCE_EDIT";
    payload: UtterancePayload;
}
/**
 * `STT_SPEECH_STARTED` / `STT_SPEECH_STOPPED` (VAD, empty payload) and
 * `STT_START_LISTEN` / `STT_STOP_LISTEN` (mic recording lifecycle). Both pairs
 * drive `listening`.
 */
interface SttSpeechEvent extends StageEventBase {
    type: "STT_SPEECH_STARTED" | "STT_SPEECH_STOPPED" | "STT_START_LISTEN" | "STT_STOP_LISTEN";
    payload?: Record<string, never> | null;
}
/** `TYPING_INDICATOR` (in) — drives `thinking`. */
interface TypingIndicatorEvent extends StageEventBase {
    type: "TYPING_INDICATOR";
    payload: TypingIndicatorPayload;
}
/** `AVATAR_V1_REQUEST_CAPABILITIES` (in) — the stage should answer with a register event. */
interface AvatarRequestCapabilitiesEvent extends StageEventBase {
    type: "AVATAR_V1_REQUEST_CAPABILITIES";
    payload: RequestCapabilitiesPayload;
}
/** `AVATAR_V1_REGISTER_EXPRESSIONS` / `..._REGISTER_STANCES` (out). */
interface AvatarRegisterEvent extends StageEventBase {
    type: "AVATAR_V1_REGISTER_EXPRESSIONS" | "AVATAR_V1_REGISTER_STANCES";
    payload: RegisterPayload;
}
/** `AVATAR_V1_PRESENCE_REJECTED` (in) — a newer session claimed this plugin ID. */
interface AvatarPresenceRejectedEvent extends StageEventBase {
    type: "AVATAR_V1_PRESENCE_REJECTED";
    payload: PresenceRejectedPayload;
}
/** `stage/snapshot` (host) — replay seed for a re-created stage. */
interface SnapshotEvent extends StageEventBase {
    type: "stage/snapshot";
    payload: AvatarStateSnapshot;
}
/**
 * `host/viseme` (host) — one canonical viseme + amplitude from the host
 * lip-sync path (RMS analysis in 4-3/5-3). `viseme: null` means silence.
 */
interface HostVisemeEvent extends StageEventBase {
    type: "host/viseme";
    payload: {
        viseme: string | null;
        amplitude?: number;
    };
}
/** `host/playback` (host) — TTS audio playback started/ended. */
interface HostPlaybackEvent extends StageEventBase {
    type: "host/playback";
    payload: {
        active: boolean;
        /** Optional media duration (ms) to bound the speaking window. */
        duration_ms?: number;
    };
}
/** Every event the stage reducer consumes or the stage emits toward the engine. */
type StageEvent = AiExpressionUpdateEvent | AppearanceUpdateEvent | ExpressionSetEvent | EntityUtteranceEvent | EntityUtteranceEditEvent | SttSpeechEvent | TypingIndicatorEvent | AvatarRequestCapabilitiesEvent | AvatarRegisterEvent | AvatarPresenceRejectedEvent | SnapshotEvent | HostVisemeEvent | HostPlaybackEvent;
type StageEventType = StageEvent["type"];
/** All event type strings the stage understands (engine + stage-local). */
declare const STAGE_EVENT_TYPES: readonly StageEventType[];
/** Narrowing helper: is this string one of the stage's event types? */
declare function isStageEventType(value: unknown): value is StageEventType;
/**
 * Runtime guard for a raw engine event forwarded by a host. It only validates
 * the discriminator and the presence of a payload object; payload internals are
 * trusted (the engine owns them) and missing optional fields degrade.
 */
declare function isStageEvent(value: unknown): value is StageEvent;
/**
 * Wrap a raw engine payload + event type into a `StageEvent` without losing
 * fields. Returns `null` for event types the stage does not consume so hosts can
 * keep their default logging for everything else.
 */
declare function fromEngineEvent(type: string, payload: unknown, t?: number): StageEvent | null;

/**
 * Canonical viseme model.
 *
 * The set is the 15-entry, VRM-ecosystem naming a lip-sync provider emits
 * (`sil, aa, E, I, O, U, MB, FV, TH, DD, kk, CH, SS, nn, RR`). It is
 * deliberately *source-agnostic*: a host maps its analyzer output (Rhubarb,
 * Oculus/OVR, Azure visemes, a simple RMS gate) into this set once, and every
 * adapter maps this set onto its native morph/input names once.
 *
 * ## Viseme-compositing-last rule
 *
 * Expression/stance changes apply immediately in state, but an adapter
 * composites visemes **after** it applies the expression pose — the mouth shape
 * wins over pose morphs. Expression providers must leave the mouth neutral
 * where the two collide. Two exports enforce this:
 *
 *   - `compositeVisemesLast()` — the helper every adapter calls. It writes the
 *     pose channel first, then the viseme channel, in that order, by
 *     construction.
 *   - `createMouthWriteGuard()` — an optional runtime guard an adapter/tests can
 *     use to prove the order held (writing a viseme before the pose throws a
 *     `VisemeOrderError`).
 *
 * At the orchestration level `createStage()` calls `adapter.update()` (pose)
 * and then `adapter.setSpeaking()` (viseme) on every frame, so the order also
 * holds for adapters that do not use the helper.
 */
/**
 * The canonical viseme set. Naming matches the VRM/VTube lip-sync convention
 * (`E/I/O/U` uppercase vowels, lowercase consonants, `aa` wide-open vowel,
 * `sil` closed mouth) so manifests and rigs can use the names directly.
 */
declare const CANONICAL_VISEMES: readonly ["sil", "aa", "E", "I", "O", "U", "MB", "FV", "TH", "DD", "kk", "CH", "SS", "nn", "RR"];
type Viseme = (typeof CANONICAL_VISEMES)[number];
/** VRM 1.0 expression-preset vowel names (the only visemes VRM defines natively). */
declare const VRM1_VISEME_PRESETS: readonly ["aa", "ih", "ou", "ee", "oh"];
type Vrm1VisemePreset = (typeof VRM1_VISEME_PRESETS)[number];
/**
 * VRM 1.0 native preset per canonical viseme. Consonants and silence have no
 * VRM preset (`null`) — use `vrmVisemeFallback()` for a vowel approximation.
 */
declare const VRM1_PRESET_OF_VISEME: Readonly<Record<Viseme, Vrm1VisemePreset | null>>;
/**
 * Nearest VRM 1.0 vowel preset for every canonical viseme. This is a heuristic
 * (bilabials read closed→`aa`, sibilants read narrow→`ih`) and adapters with a
 * richer rig should map consonants themselves through the appearance manifest.
 */
declare const VRM1_FALLBACK_OF_VISEME: Readonly<Record<Viseme, Vrm1VisemePreset>>;
/**
 * Alias table for the naming variants seen in the wild: VRM 0.x presets
 * (`A/I/U/E/O`), VRM 1.0 presets (`aa/ih/ou/ee/oh`), Oculus visemes (`PP/FF`)
 * and single-letter phoneme keys. Keys are lowercase.
 */
declare const VISEME_ALIASES: Readonly<Record<string, Viseme>>;
/** Is this string exactly one canonical viseme name? */
declare function isViseme(value: unknown): value is Viseme;
/**
 * Normalize any known alias (case-insensitive) to a canonical viseme.
 * Unknown input returns `null` rather than inventing a mouth shape.
 */
declare function normalizeViseme(value: string | null | undefined): Viseme | null;
/** VRM 1.0 preset for a canonical viseme, with the vowel fallback applied. */
declare function toVrm1Preset(viseme: Viseme): Vrm1VisemePreset;
/** Attack/release smoothing options for `envelopeStep`. */
interface EnvelopeOptions {
    /** Time to reach ~95% of a rising target. Default 40 ms. */
    attackMs?: number;
    /** Time to fall to ~5% of a falling target. Default 120 ms. */
    releaseMs?: number;
    /** Amplitude never drops below this while speaking. Default 0. */
    floor?: number;
}
/**
 * Advance an amplitude envelope one frame toward `target`.
 *
 * Deterministic and pure: the caller owns time. Used by hosts to smooth raw
 * RMS into a jitter-free mouth opening before it becomes a `host/viseme` event.
 */
declare function envelopeStep(current: number, target: number, dtMs: number, options?: EnvelopeOptions): number;
/**
 * Build an amplitude envelope for a whole sample series at a fixed frame rate.
 * Convenience for hosts that analyze a whole audio buffer up front.
 */
declare function envelopeFromLevels(levels: readonly number[], frameMs: number, options?: EnvelopeOptions): number[];
/** Options for `rmsAmplitude`. */
interface RmsOptions {
    /** Linear gain applied before clamping. Default 1. */
    gain?: number;
    /** Values at or below this RMS read as silence. Default 0.01. */
    noiseFloor?: number;
}
/**
 * Root-mean-square level of a PCM window, mapped to 0..1 with an optional gain
 * and noise floor. This is the shared front end of the host lip-sync paths
 * (desktop `AnalyserNode` / app native RMS) so both hosts agree on "how open".
 */
declare function rmsAmplitude(samples: ArrayLike<number>, options?: RmsOptions): number;
/** Thrown when an adapter writes a viseme before the expression pose. */
declare class VisemeOrderError extends Error {
    constructor(message?: string);
}
/** Per-frame write-order guard. Optional; adapters may use it in tests/dev. */
interface MouthWriteGuard {
    /** Start a new frame; clears the recorded order. */
    beginFrame(): void;
    /** Record that the expression pose was written. */
    poseWritten(): void;
    /** Record that the viseme channel was written; throws if the pose is missing. */
    visemeWritten(): void;
    /** True when the last frame wrote the pose and then (only then) a viseme. */
    isOrdered(): boolean;
}
/** Create a write-order guard for the compositing-last rule. */
declare function createMouthWriteGuard(): MouthWriteGuard;
/** Adapter-side hooks for one composited frame. */
interface MouthCompositeHooks<TState> {
    /** Apply the expression/stance pose. MUST NOT leave a non-neutral mouth. */
    writeExpressionPose(state: TState): void;
    /** Apply the viseme morph/input. Runs after the pose, so it wins. */
    writeViseme(viseme: Viseme | null, amplitude: number): void;
}
/** One frame's mouth input. */
interface MouthFrame {
    viseme: Viseme | null;
    /** 0..1; clamped here so adapters never see a bad value. */
    amplitude?: number;
}
/**
 * Apply one frame in the only legal order: expression pose first, viseme last.
 * This is the shared helper adapters call instead of hand-ordering the two
 * writes.
 */
declare function compositeVisemesLast<TState>(hooks: MouthCompositeHooks<TState>, state: TState, frame: MouthFrame): void;

/**
 * Pure event reducer: `(state, event) => state`.
 *
 * Design rules (from the phase 2-1 spec):
 *   - No host APIs, no clock, no randomness. The only time source is the
 *     optional `t` on the event (host-clock ms), so replaying the same event
 *     stream always converges to the same state.
 *   - Unknown expression keys never crash: they degrade to `neutral` and push a
 *     warning. Warnings are deduplicated by (code, detail) so re-applying an
 *     event is idempotent.
 *   - Snapshot replay on stage re-creation converges: applying the snapshot
 *     twice, or the snapshot followed by the live stream twice, yields the same
 *     state (tested in `test/replay.test.ts`).
 *   - Foreign-entity events (the engine broadcasts expression updates to every
 *     session of an entity's owner) are ignored with a one-time warning.
 */

/** `neutral` is the only key every appearance must implement (decision #4). */
declare const NEUTRAL_EXPRESSION_KEY = "neutral";
/** Warning codes surfaced through `state.warnings` (the host may log them). */
type StageWarningCode = "unknown_expression_key" | "unknown_stance_key" | "malformed_expression_keys" | "malformed_stance_keys" | "foreign_entity" | "invalid_amplitude" | "unknown_viseme" | "unhandled_event";
/** One warning. `count` is intentionally absent: dedupe keeps replay idempotent. */
interface StageWarning {
    code: StageWarningCode;
    /** The offending value, or `null` when there is nothing useful to report. */
    detail: string | null;
    /** Host-clock ms of the event that raised it (null when the event had no `t`). */
    at: number | null;
}
/** The expression half of the state. */
interface StageExpressionState {
    /** Active expression key. Always a non-empty string; defaults to `neutral`. */
    key: string;
    /** The vocabulary the key was validated against (`"character"` / `"plugin:{id}"`). */
    set: string | null;
    /** `"turn"` | `"idle"` | null when the engine did not attribute the selection. */
    source: string | null;
    /** Attribution pass-through (empty when the engine omitted it). */
    entityId: string | null;
    messageId: string | null;
}
/** The speaking half of the state (visemes come from the host lip-sync path). */
interface StageSpeakingState {
    active: boolean;
    /** 0..1, clamped. */
    amplitude: number;
    viseme: Viseme | null;
    /** Host-clock ms when the current speaking window was opened. */
    startedAt: number | null;
    /**
     * Host-clock ms after which the window is stale (derived from the utterance's
     * `audio_duration`). The stage closes the window itself when the tick passes
     * it, so a lost playback-end message cannot leave the mouth open.
     */
    until: number | null;
}
/** The appearance half of the state, projected from an appearance binding. */
interface StageAppearanceState {
    /** Appearance binding id (`CharacterAppearanceSync.id`). */
    bindingId: string;
    libraryItemId: string;
    label: string;
    visibility: string;
    /** Parsed `expression_keys_json` (empty when absent/malformed). */
    expressionKeys: string[];
    /** Parsed `stance_keys_json` (empty when absent/malformed). */
    stanceKeys: string[];
    /** Last `APPEARANCE_UPDATE` preview, if the update carried one. */
    preview: {
        posterUrl: string | null;
        generatedImageRef: string | null;
    } | null;
    /** `"reveal"` when the last update came from the reveal flow. */
    reason: string | null;
}
/** Effective vocabulary learned from `EXPRESSION_SET` / the snapshot ref. */
interface StageVocabulary {
    set: string;
    pluginId: string | null;
    expressions: string[];
    stances: string[];
    /** Merge notes from the engine (informational). */
    mergeNote: string[];
}
/** The single state the stage renders. */
interface AvatarStageState {
    /** Entity this stage belongs to (set by the snapshot). */
    entityId: string | null;
    expression: StageExpressionState;
    stance: string | null;
    appearance: StageAppearanceState | null;
    speaking: StageSpeakingState;
    listening: boolean;
    thinking: boolean;
    /** Host-clock ms of the last applied event (null before the first one). */
    lastEventAt: number | null;
    /** Deduplicated warnings; the host may log or display them. */
    warnings: StageWarning[];
    /** Effective vocabulary, when known. Drives unknown-key degradation. */
    vocabulary: StageVocabulary | null;
}
/** State shape alias used by the spec (`{expression, stance, appearance, ...}`). */
type StageState = AvatarStageState;
/** Options for `createInitialState`. */
interface InitialStateOptions {
    entityId?: string | null;
    /** Seed the vocabulary without an `EXPRESSION_SET` event (e.g. REST fallback). */
    vocabulary?: StageVocabulary | null;
}
/** A fresh idle state: neutral face, no appearance, not speaking. */
declare function createInitialState(options?: InitialStateOptions): AvatarStageState;
/** Parse a JSON string array field (`expression_keys_json`), tolerating junk. */
declare function parseKeyList(raw: string | null | undefined): string[] | null;
/**
 * Apply one event. Pure: the input state is never mutated, the returned state
 * may share untouched sub-objects.
 */
declare function reduce(state: AvatarStageState, event: StageEvent): AvatarStageState;
/** Apply a batch in order. */
declare function reduceAll(state: AvatarStageState, events: readonly StageEvent[]): AvatarStageState;
/**
 * Apply the `avatar/state` snapshot. Idempotent by construction: it only reads
 * the snapshot (no accumulation), warnings dedupe, and a `null`
 * `current_expression` leaves the neutral default in place.
 */
declare function applySnapshot(state: AvatarStageState, snapshot: AvatarStateSnapshot | undefined | null, at: number | null): AvatarStageState;

export { type TopEmotionEntry as $, type AvatarStageState as A, BRIDGE_ENVELOPE_VERSION as B, CANONICAL_VISEMES as C, type RequestCapabilitiesPayload as D, ENGINE_EVENT_TYPE as E, type RmsOptions as F, STAGE_EVENT_TYPES as G, type HostPlaybackEvent as H, type InitialStateOptions as I, STAGE_LOCAL_EVENT_TYPE as J, type SnapshotEvent as K, type StageAppearanceState as L, type MouthCompositeHooks as M, NEUTRAL_EXPRESSION_KEY as N, type StageEventBase as O, type PresenceRejectedPayload as P, type StageEventType as Q, type RegisterEntryPayload as R, type StageEvent as S, type StageExpressionState as T, type StageLocalEventType as U, type Viseme as V, type StageSpeakingState as W, type StageState as X, type StageVocabulary as Y, type StageWarningCode as Z, type SttSpeechEvent as _, type StageWarning as a, type TypingIndicatorEvent as a0, type TypingIndicatorPayload as a1, type UtterancePayload as a2, VISEME_ALIASES as a3, VRM1_FALLBACK_OF_VISEME as a4, VRM1_PRESET_OF_VISEME as a5, VRM1_VISEME_PRESETS as a6, VisemeOrderError as a7, type Vrm1VisemePreset as a8, applySnapshot as a9, compositeVisemesLast as aa, createInitialState as ab, createMouthWriteGuard as ac, envelopeFromLevels as ad, envelopeStep as ae, fromEngineEvent as af, isStageEvent as ag, isStageEventType as ah, isViseme as ai, normalizeViseme as aj, parseKeyList as ak, reduce as al, reduceAll as am, rmsAmplitude as an, toVrm1Preset as ao, type AvatarStateSnapshot as b, type ActiveDyad as c, type AiExpressionUpdateEvent as d, type AppearancePreview as e, type AppearanceUpdateEvent as f, type AppearanceUpdatePayload as g, type AvatarPresenceRejectedEvent as h, type AvatarRegisterEvent as i, type AvatarRequestCapabilitiesEvent as j, type CharacterAppearanceSync as k, type CharacterExpressionPayload as l, type EffectiveSet as m, type EffectiveSetEntry as n, type EngineEventType as o, type EntityUtteranceEditEvent as p, type EntityUtteranceEvent as q, type EnvelopeOptions as r, type ExpressionSetEvent as s, type ExpressionSetPayload as t, type ExpressionSetRef as u, type HostVisemeEvent as v, type MouthFrame as w, type MouthWriteGuard as x, type PresenceSummary as y, type RegisterPayload as z };
