import { S as StageEvent, A as AvatarStageState } from './reducer-NZ80pHVJ.cjs';

/**
 * The shared **mode contract**: which of the three view modes an entity is in,
 * what that implies for the stage instance, and which capability controls are
 * reserved (⚑) rather than live.
 *
 * Both hosts (desktop Wails webview, RN app) consume THIS module — the
 * resolution rules are not re-implemented per host, so conformance is
 * structural instead of table-copied. The normative prose lives in
 * `docs/mode-contract.md`; the case tables both hosts assert against live in
 * `@soulbitsai/avatar-stage/testdata`.
 *
 * Nothing here touches host APIs or rendering: it is plain data + pure
 * functions, safe in a module, a WebView, and Node tests.
 *
 * ## The one-line rule
 *
 *   no appearances **or** user-level `avatarsOff` ⇒ `chat-only`, always.
 *   Otherwise the per-entity stored preference applies. Never auto-enter.
 */

/** The three view modes. `chat-only` is the zero-rendering baseline. */
declare const STAGE_MODES: readonly ["chat-only", "side-by-side", "fullscreen"];
/** One view mode. */
type StageMode = (typeof STAGE_MODES)[number];
/** The modes that require a live stage instance (a WebView / stage object). */
declare const STAGE_MODE_ENTRIES: readonly ["side-by-side", "fullscreen"];
/** A stage mode, i.e. everything except `chat-only`. */
type StageModeEntry = (typeof STAGE_MODE_ENTRIES)[number];
/**
 * The resolution default. `chat-only` even when appearances exist: the mode is
 * a user choice, never inferred from data (see `resolveStageMode`).
 */
declare const DEFAULT_STAGE_MODE: StageMode;
/** Narrowing guard for untrusted input (storage, bridge, settings JSON). */
declare function isStageMode(value: unknown): value is StageMode;
/** Did this mode switch the stage on (mount + decode) or off (teardown)? */
declare function requiresStageInstance(mode: StageMode): mode is StageModeEntry;
/**
 * The user-level preference bag. Only `avatarsOff` is global; every other mode
 * decision is per entity. Hosts persist it (desktop settings/local storage, app
 * AsyncStorage) — the engine never stores view-mode state.
 */
interface AvatarUserPreferences {
    /** Global "avatars off": forces `chat-only` for every entity, always. */
    readonly avatarsOff: boolean;
}
/**
 * A per-entity stored preference as read back from host storage.
 *
 * `null`/`undefined` = no preference stored yet (first visit). The value is
 * untrusted: an older/newer build or a hand-edited store may hold anything, so
 * `resolveStageMode` validates it instead of trusting its type.
 */
interface StoredStageModePreference {
    readonly mode?: StageMode | null;
}
/** Inputs to the reference resolver — the exact shape the shared tables use. */
interface StageModeInputs {
    /** Number of appearance bindings the entity has (`available_appearances.length`). */
    appearanceCount: number;
    /** The user-level "avatars off" flag. */
    avatarsOff: boolean;
    /** The per-entity stored preference; omit or `null` when nothing is stored. */
    storedPreference?: StageMode | null;
}
/** Why the resolver answered the way it did (telemetry + debugging). */
type StageModeResolutionReason = "avatars-off" | "no-appearances" | "stored-preference" | "never-auto-enter" | "invalid-preference";
/** A resolution with its justification. */
interface StageModeResolution {
    readonly mode: StageMode;
    readonly reason: StageModeResolutionReason;
}
/**
 * Resolve a mode from data + preferences. Precedence, highest first:
 *
 *   1. `avatarsOff`                      ⇒ chat-only (wins over everything)
 *   2. no appearances                    ⇒ chat-only
 *   3. stored preference (valid)         ⇒ that preference (including chat-only)
 *   4. nothing stored / unreadable value ⇒ chat-only ("never auto-enter")
 *
 * Pure and total: every input combination yields a mode; nothing throws.
 */
declare function resolveStageMode(inputs: StageModeInputs): StageMode;
/** `resolveStageMode` plus the reason, for hosts that surface/telemetry it. */
declare function resolveStageModeDetailed(inputs: StageModeInputs): StageModeResolution;
/** What a mode change does to the stage instance. */
declare const STAGE_TRANSITION_ACTIONS: readonly ["create", "teardown", "none"];
/** One stage action. `none` = the instance (and its decoders) survives. */
type StageTransitionAction = (typeof STAGE_TRANSITION_ACTIONS)[number];
/**
 * Map a mode change to a stage action:
 *
 *   chat-only → stage mode   ⇒ `create`   (create stage, seed from snapshot)
 *   stage mode → chat-only   ⇒ `teardown` (destroy; release decoders/GL)
 *   stage mode → stage mode  ⇒ `none`     (layout/chrome change only)
 *   same mode → same mode    ⇒ `none`
 */
declare function stageTransitionAction(from: StageMode, to: StageMode): StageTransitionAction;
/** Where the dock would render; host layouts decide the visuals. */
declare const MODE_SWITCHER_CONTEXTS: readonly ["chat", "floating-chat", "chat-only-locked"];
/** A dock context. `chat-only-locked` = the host has locked the surface (e.g. compact preview). */
type ModeSwitcherContext = (typeof MODE_SWITCHER_CONTEXTS)[number];
/** Inputs for the dock visibility/enabled rules. */
interface ModeSwitcherInputs {
    appearanceCount: number;
    avatarsOff: boolean;
    /** Omitted ⇒ `"chat"`. */
    context?: ModeSwitcherContext;
}
/** Dock state + reason. `visible: false` ⇒ render nothing, not a disabled pill. */
interface ModeSwitcherState {
    readonly visible: boolean;
    readonly enabled: boolean;
    readonly reason: "available" | "no-appearances" | "avatars-off" | "floating-chat" | "chat-only-locked";
}
/**
 * The dock is a three-state pill: visible in the main chat surface, enabled only
 * for entities with at least one appearance. It is hidden (not disabled) in
 * `FloatingChat` and in chat-only-locked contexts, and under `avatarsOff` —
 * in that last case the settings toggle is the only way back, so a pill that
 * cannot do anything must not be shown.
 */
declare function resolveModeSwitcher(inputs: ModeSwitcherInputs): ModeSwitcherState;
/**
 * Every reserved control. Control ids are declared here exactly once; hosts map
 * them onto their own UI kit (disabled control + tooltip), never invent
 * additional flags locally.
 */
declare const CAPABILITY_FLAG_IDS: readonly ["camera", "realtime-chat-in-fullscreen"];
/** A reserved (⚑) capability. */
type CapabilityFlag = (typeof CAPABILITY_FLAG_IDS)[number];
/** Which phase lights the flag up. `"later"` = not scheduled by this plan. */
type CapabilityFlagPhase = "10" | "later";
/** One registry entry: identity, human copy, origin phase, and where it shows. */
interface CapabilityFlagDefinition {
    readonly id: CapabilityFlag;
    /** Short control label (hosts may translate; the id stays the contract). */
    readonly label: string;
    /** One-line explanation of what the flag will do once lit. */
    readonly summary: string;
    /** Where the control comes from (`"10"` = Phase 10 perception, `"later"` = unscheduled). */
    readonly phase: CapabilityFlagPhase;
    /** Modes in which the control is present (always rendered disabled today). */
    readonly modes: readonly StageMode[];
    /** Every flag is reserved in v1: render disabled with a tooltip. */
    readonly status: "reserved";
}
/**
 * The single declared registry. Hosts render a flag from here and say why it is
 * unavailable (`phase`/`summary`), so "not built yet" is never a mystery button.
 *
 * Deliberately absent: the former `stream variant` flag — that delivery mode moved
 * to the soulbits-cloud plan and has no host-facing control here.
 */
declare const CAPABILITY_FLAGS: readonly CapabilityFlagDefinition[];
/** Narrowing guard for untrusted input (host settings, i18n keys, bridge). */
declare function isCapabilityFlag(value: unknown): value is CapabilityFlag;
/** Look one flag up by id. */
declare function getCapabilityFlag(id: CapabilityFlag): CapabilityFlagDefinition | undefined;
/** The flags a given mode shows (call mode lights the most controls). */
declare function capabilityFlagsForMode(mode: StageMode): readonly CapabilityFlagDefinition[];
/**
 * A live stage, as the mode layer sees it. Structurally satisfied by the
 * `Stage` returned from `createStage()` (see `stage.ts`) — the lifecycle type
 * only names the three calls the shell is allowed to make.
 */
interface StageHandle {
    /** Queue an engine/host event (applied on the next tick). */
    dispatch(event: StageEvent): void;
    /** Current reduced state (snapshot-replay readback). */
    snapshot(): AvatarStageState;
    /** Stop, release the adapter, release decoders/GL. Idempotent. */
    destroy(): void;
}
/**
 * The lazy host seam: nothing stage-related exists until `mount()` is called.
 *
 *   - RN: the component's mount effect awaits `mount()`; unmount destroys.
 *   - Desktop: mode entry awaits `mount()`; leaving the stage modes destroys.
 *   - Both seed `dispatch({type:"stage/snapshot", payload})` from
 *     `GET /api/avatar/entities/:id/state` and then live events, so a re-created
 *     stage converges without any warm state from its predecessor.
 */
interface StageHost {
    /** Create the stage instance, seed it from the state endpoint, start frames. */
    mount(): Promise<StageHandle>;
}

export { type AvatarUserPreferences as A, stageTransitionAction as B, CAPABILITY_FLAGS as C, DEFAULT_STAGE_MODE as D, MODE_SWITCHER_CONTEXTS as M, STAGE_MODES as S, CAPABILITY_FLAG_IDS as a, type CapabilityFlag as b, type CapabilityFlagDefinition as c, type CapabilityFlagPhase as d, type ModeSwitcherContext as e, type ModeSwitcherInputs as f, type ModeSwitcherState as g, STAGE_MODE_ENTRIES as h, STAGE_TRANSITION_ACTIONS as i, type StageHandle as j, type StageHost as k, type StageMode as l, type StageModeEntry as m, type StageModeInputs as n, type StageModeResolution as o, type StageModeResolutionReason as p, type StageTransitionAction as q, type StoredStageModePreference as r, capabilityFlagsForMode as s, getCapabilityFlag as t, isCapabilityFlag as u, isStageMode as v, requiresStageInstance as w, resolveModeSwitcher as x, resolveStageMode as y, resolveStageModeDetailed as z };
