import { V as Viseme, f as ViewMetrics, A as AvatarStageState, n as StageEvent, B as BRIDGE_ENVELOPE_VERSION, g as ViewPreset, o as ViewSource, k as RenderStyle, p as StageWarning, q as AutoZoomOptions, r as AvatarStateSnapshot, c as ViewTarget, a as ViewPresets, l as SetGarmentsPayload, S as SetBlinkPayload, b as SetRenderPayload, i as SetPoseProbePayload } from './reducer-DVm1ttBg.cjs';
export { s as ActiveDyad, t as AiExpressionUpdateEvent, u as AppearancePreview, v as AppearanceUpdateEvent, w as AppearanceUpdatePayload, x as AutoZoomDecision, y as AutoZoomInput, z as AutoZoomReason, C as AvatarPresenceRejectedEvent, D as AvatarRegisterEvent, E as AvatarRequestCapabilitiesEvent, F as CANONICAL_VISEMES, G as CharacterAppearanceSync, H as CharacterExpressionPayload, I as DEFAULT_RENDER_SETTINGS, J as ENGINE_EVENT_TYPE, K as EffectiveSet, M as EffectiveSetEntry, N as EngineEventType, O as EntityUtteranceEditEvent, Q as EntityUtteranceEvent, T as EnvelopeOptions, U as ExpressionSetEvent, W as ExpressionSetPayload, X as ExpressionSetRef, Y as FRONT_RIGHT_LIGHT_POSITION, Z as GazeTargetKind, _ as HostPlaybackEvent, $ as HostVisemeEvent, a0 as InitialStateOptions, a1 as LIGHT_DIRECTION_ANGLES_DEG, a2 as LIGHT_ELEVATION_DEG, a3 as LIGHT_HEIGHT_MAX_DEG, a4 as LIGHT_HEIGHT_MIN_DEG, a5 as LIGHT_RADIUS, L as LifeIdleMode, a6 as MouthCompositeHooks, a7 as MouthFrame, a8 as MouthWriteGuard, a9 as NEUTRAL_EXPRESSION_KEY, aa as POSE_PROBE_LIMITS, P as PoseProbeAngles, ab as PoseProbeIssue, ac as PresenceRejectedPayload, ad as PresenceSummary, ae as RENDER_DEFAULTS, af as RENDER_LIGHT_DIRECTIONS, ag as RENDER_OUTLINE_COLOR_MODES, ah as RENDER_OUTLINE_WIDTH_DEFAULTS, ai as RENDER_SHADOW_MODES, aj as RENDER_SHADOW_RADIUS, ak as RENDER_SHADOW_STRENGTHS, al as RENDER_SHADOW_TYPES, am as RENDER_SHADOW_TYPE_RULES, an as RENDER_STYLES, ao as RENDER_STYLE_DEFAULTS, ap as RENDER_TONE_MODES, aq as RegisterEntryPayload, ar as RegisterPayload, as as RenderIssue, at as RenderLightDirection, au as RenderLightSettings, av as RenderOutlineColorMode, aw as RenderOutlineSettings, h as RenderSettings, ax as RenderSettingsValidation, ay as RenderShadingSettings, az as RenderShadowMode, aA as RenderShadowType, aB as RenderShadowTypeRule, aC as RenderToneMode, aD as RenderToneSettings, aE as RequestCapabilitiesPayload, aF as ResolvedRenderLightSettings, aG as ResolvedRenderOutlineSettings, R as ResolvedRenderSettings, aH as ResolvedRenderShadingSettings, aI as ResolvedRenderToneSettings, aJ as RmsOptions, aK as STAGE_EVENT_TYPES, aL as STAGE_LOCAL_EVENT_TYPE, aM as SetBlinkEvent, aN as SetGarmentsEvent, aO as SetPoseProbeEvent, aP as SetRenderEvent, aQ as SnapshotEvent, aR as StageAppearanceState, aS as StageEventBase, aT as StageEventType, aU as StageExpressionState, j as StageGazeState, m as StageLifeState, aV as StageLocalEventType, aW as StageSpeakingState, aX as StageState, aY as StageViewState, aZ as StageVocabulary, a_ as StageWarningCode, a$ as SttSpeechEvent, b0 as TopEmotionEntry, b1 as TypingIndicatorEvent, b2 as TypingIndicatorPayload, b3 as UtterancePayload, b4 as VIEW_BODY_NAME, b5 as VIEW_DEFAULTS, b6 as VIEW_FACE_NAME, b7 as VIEW_HOLD_MS, b8 as VIEW_SCALE_LIMITS, b9 as VIEW_TRANSITION_MS, ba as VISEME_ALIASES, bb as VRM1_FALLBACK_OF_VISEME, bc as VRM1_PRESET_OF_VISEME, bd as VRM1_VISEME_PRESETS, be as ViewApplyErrorCode, d as ViewApplyOptions, e as ViewApplyResult, bf as ViewBox, bg as ViewChangeEvent, bh as ViewChangePayload, bi as ViewFitKind, bj as ViewPresetIssue, bk as ViewPresetParseResult, bl as ViewTransition, bm as VisemeOrderError, bn as Vrm1VisemePreset, bo as applySnapshot, bp as authoredRender, bq as clampViewPreset, br as cloneViewPreset, bs as compositeVisemesLast, bt as createInitialState, bu as createMouthWriteGuard, bv as easeInOutCubic, bw as envelopeFromLevels, bx as envelopeStep, by as fitContentSize, bz as fromEngineEvent, bA as isStageEvent, bB as isStageEventType, bC as isViseme, bD as lerpViewPreset, bE as lightDirectionPosition, bF as mergeRender, bG as normalizeViseme, bH as oppositeLightDirection, bI as panViewBy, bJ as parseKeyList, bK as parseSetBlinkPayload, bL as parseSetGarmentsPayload, bM as parseSetPoseProbePayload, bN as parseSetRenderPayload, bO as parseViewPreset, bP as parseViewPresets, bQ as pinchView, bR as reduce, bS as reduceAll, bT as resolveRenderSettings, bU as resolveViewPresets, bV as resolveViewTarget, bW as rmsAmplitude, bX as sampleViewTransition, bY as screenToViewPoint, bZ as selectAutoView, b_ as setViewCurrent, b$ as startViewTransition, c0 as stepViewTransition, c1 as toVrm1Preset, c2 as validateRenderSettings, c3 as viewFitKind, c4 as viewFrameForAlign, c5 as viewPointToScreen, c6 as viewPresetsEqual, c7 as viewTransitionProgress, c8 as viewsEqual } from './reducer-DVm1ttBg.cjs';
import { A as AppearanceManifest, a as AppearanceDocument, c as StageMountTarget, f as StageHostEvent, S as StageAdapter } from './adapter-C5sYY2G1.cjs';
export { b as AdapterCreateOptions, i as AppearanceAsset, j as AppearanceDocumentForm, k as DEFAULT_TEXTURE_QUALITY, D as DuplicateAdapterError, K as KnownStageVariant, R as RegisterAdapterOptions, l as ResolvedLook, m as STAGE_HOST_EVENT_TYPE, n as STAGE_VARIANTS, o as StageAdapterFactory, p as StageHostEventHandler, q as TEXTURE_BUDGET_BYTES_PER_GIB, r as TEXTURE_BUDGET_DEFAULT_BYTES, s as TEXTURE_BUDGET_MAX_BYTES, t as TEXTURE_BUDGET_MIN_BYTES, u as TEXTURE_MIB, v as TEXTURE_QUALITY_CAPS, w as TEXTURE_QUALITY_CAP_STEPS, x as TEXTURE_QUALITY_FLOOR_CAP, y as TEXTURE_QUALITY_VALUES, z as TRANSITION_BUDGETS, B as TRANSITION_BUDGET_RANGE, e as TextureImageInfo, g as TextureQuality, C as TextureQualityEvent, E as TextureQualityNotice, F as TextureQualityParseResult, G as TextureQualityPlan, h as TextureQualityReason, H as TransitionBudgetName, T as TransitionOptions, d as TransitionReason, I as buildTextureQualityNotice, J as canRenderDocument, L as cappedTextureSize, M as countShrunkTextures, N as deviceTextureBudgetBytes, O as documentForm, P as documentLook, Q as documentLookId, U as documentRenderRefusal, V as estimateTextureBytes, W as getAdapterFactory, X as hasAdapter, Y as imageDimensions, Z as isAppearanceDocument, _ as isGraphicsMemoryError, $ as isResolvedLook, a0 as isTextureQuality, a1 as listAdapterVariants, a2 as nextTextureCap, a3 as parseAppearanceDocument, a4 as parseGlbTextureImages, a5 as parseTextureBudgetBytes, a6 as parseTextureQuality, a7 as planTextureQuality, a8 as pngDimensions, a9 as registerAdapter, aa as resetAdapterRegistry, ab as resolveTextureBudgetBytes, ac as resolveTransitionMs, ad as textureErrorText, ae as textureMemoryBytes, af as unregisterAdapter } from './adapter-C5sYY2G1.cjs';
export { A as AvatarUserPreferences, C as CAPABILITY_FLAGS, a as CAPABILITY_FLAG_IDS, b as CapabilityFlag, c as CapabilityFlagDefinition, d as CapabilityFlagPhase, D as DEFAULT_STAGE_MODE, M as MODE_SWITCHER_CONTEXTS, e as ModeSwitcherContext, f as ModeSwitcherInputs, g as ModeSwitcherState, S as STAGE_MODES, h as STAGE_MODE_ENTRIES, i as STAGE_TRANSITION_ACTIONS, j as StageHandle, k as StageHost, l as StageMode, m as StageModeEntry, n as StageModeInputs, o as StageModeResolution, p as StageModeResolutionReason, q as StageTransitionAction, r as StoredStageModePreference, s as capabilityFlagsForMode, t as getCapabilityFlag, u as isCapabilityFlag, v as isStageMode, w as requiresStageInstance, x as resolveModeSwitcher, y as resolveStageMode, z as resolveStageModeDetailed, B as stageTransitionAction } from './modes-D2tIfhNh.cjs';

/**
 * One blink scheduler for every avatar (0.6.0): the stage decides when an
 * avatar blinks, the same for Rive and VRM.
 *
 * Timing (ms):
 *
 *   - first blink: 1.5 to 4 s after the scheduler starts;
 *   - after a single blink: uniform 2.5 to 6 s;
 *   - double blink: probability 0.12, the second blink 280 to 420 ms after the
 *     first (after the second, the next regular interval starts);
 *   - the blink curve: close 80 ms, hold 70 ms, open 170 ms (320 ms total).
 *
 * Nothing fires while the scheduler is disabled, paused or hidden. The random
 * source is injectable (`options.random`, default `Math.random`). This module
 * is pure (no host APIs, no clock): time advances only through `update(dtMs)`.
 */
/** Blink curve: close duration in ms (weight 0 -> 1). */
declare const BLINK_CLOSE_MS = 80;
/** Blink curve: closed hold duration in ms (weight 1). */
declare const BLINK_HOLD_MS = 70;
/** Blink curve: open duration in ms (weight 1 -> 0). */
declare const BLINK_OPEN_MS = 170;
/** Whole blink curve in ms (`BLINK_CLOSE_MS + BLINK_HOLD_MS + BLINK_OPEN_MS`). */
declare const BLINK_DURATION_MS: number;
/** First blink delay bounds after start/mount, in ms. */
declare const BLINK_FIRST_MIN_MS = 1500;
declare const BLINK_FIRST_MAX_MS = 4000;
/** Regular interval bounds between blinks, in ms. */
declare const BLINK_INTERVAL_MIN_MS = 2500;
declare const BLINK_INTERVAL_MAX_MS = 6000;
/** Probability that a blink is followed by a second one. */
declare const BLINK_DOUBLE_PROBABILITY = 0.12;
/** Delay bounds of a double blink's second blink, in ms after the first. */
declare const BLINK_DOUBLE_GAP_MIN_MS = 280;
declare const BLINK_DOUBLE_GAP_MAX_MS = 420;
/** Options for `BlinkScheduler`. */
interface BlinkSchedulerOptions {
    /** Uniform random source in `[0, 1]` (default `Math.random`). */
    random?: () => number;
    /** Initial switch state (default `true`). */
    enabled?: boolean;
    /**
     * Optional regular blink interval bounds in ms (`[min, max]`, 0.11.0);
     * when set they also bound the first blink delay. Omitted: the shared
     * defaults (first 1.5-4 s, after a blink 2.5-6 s).
     */
    intervalMs?: readonly [number, number];
    /**
     * Optional whole blink curve duration in ms (0.11.0). The three phases keep
     * the shared 80:70:170 proportions. Omitted: `BLINK_DURATION_MS` (320 ms).
     */
    durationMs?: number;
    /**
     * Optional double-blink probability (0.15.0), in 0..1. Omitted: the shared
     * 0.12. The VRM rig sets it per state (0.2 while speaking).
     */
    doubleProbability?: number;
}
/** Per-step state facts for the stage/adapters. */
interface BlinkUpdateOptions {
    /** Paused stage: nothing advances and nothing fires. */
    paused?: boolean;
    /** Hidden stage/view: nothing advances and nothing fires. */
    hidden?: boolean;
}
/** What one `update()` step produced. */
interface BlinkUpdate {
    /** Blink weight at the end of the step: 0 open, 1 closed. */
    weight: number;
    /** True on the step a blink starts (fire the Rive trigger). */
    trigger: boolean;
    /** Scheduler time (ms) the started blink was scheduled for, else `null`. */
    triggerAt: number | null;
}
/** Options for `BlinkScheduler.setEnabled` (0.12.2). */
interface BlinkEnableOptions {
    /**
     * When re-enabling, schedule a fresh first delay (the 1.5 to 4 s first-delay
     * bounds, or the manifest interval bounds) as after a start, instead of a
     * regular interval.
     */
    freshFirstDelay?: boolean;
}
/** The blink scheduler: timing, double blinks, weight curve and the switch. */
declare class BlinkScheduler {
    private readonly random;
    private enabled;
    private readonly firstMinMs;
    private readonly firstMaxMs;
    private intervalMinMs;
    private intervalMaxMs;
    private doubleProbability;
    private readonly durationMs;
    private readonly closeMs;
    private readonly holdMs;
    private readonly openMs;
    /** Scheduler time in ms (advanced only by `update` while active). */
    private nowMs;
    /** Next scheduled blink start (ms), or null while disabled. */
    private nextBlinkAtMs;
    /** Start of the blink currently being rendered, or null. */
    private activeStartMs;
    /** The next scheduled blink is the second blink of a double blink. */
    private secondOfDouble;
    constructor(options?: BlinkSchedulerOptions);
    /**
     * Advance by `dtMs`. Returns the blink weight at the end of the step and
     * whether a blink starts in this step. While disabled, paused or hidden no
     * time advances and nothing fires.
     */
    update(dtMs: number, options?: BlinkUpdateOptions): BlinkUpdate;
    /** Turn the scheduler on or off. Disabling stops it at once (no blink). */
    setEnabled(enabled: boolean, options?: BlinkEnableOptions): void;
    /**
     * Change the regular interval bounds and double-blink probability (0.15.0).
     * A state change reschedules the next regular blink from now; a pending
     * second blink of a double blink keeps its short gap. Returns whether the
     * schedule changed.
     */
    setSchedule(minMs: number, maxMs: number, doubleProbability?: number): boolean;
    /** Current regular interval bounds in ms (for diagnostics/tests). */
    getIntervalMs(): [number, number];
    /** Is the scheduler enabled? */
    isEnabled(): boolean;
    /** Scheduler time in ms (for diagnostics/tests). */
    getTimeMs(): number;
    /** Weight at the current scheduler time (0 when no blink is running). */
    getWeight(): number;
    private weightAt;
    private random01;
    private sampleFirstDelay;
    private sampleInterval;
    private sampleDoubleGap;
}

/**
 * Shared RMS/band → canonical viseme classifier.
 *
 * TTS audio is whole-utterance with no phoneme or viseme timings, so the only
 * mouth-timing source is the waveform the host is already playing. This module
 * turns coarse analyzer features into one of the canonical visemes from
 * `src/viseme.ts` (`sil, aa, E, I, O, U, MB, FV, …`).
 *
 * It is deliberately PURE — no DOM, no clock, no state outside the returned
 * hysteresis helper — so the mapping is table-testable in Node. Both hosts feed
 * the SAME classifier (desktop `AnalyserNode`, app native RMS) instead of
 * forking it, which is what keeps their mouths in agreement.
 *
 * ## The heuristic
 *
 * 1. `rms <= silenceRms`, or no band energy at all ⇒ `sil`. This gate runs
 *    first so a silenced or suspended audio graph can never leave a mouth open.
 * 2. Quiet-but-not-silent frames with mid-band energy are consonant shapes:
 *    bilabials (`MB`) are a closed-lip burst, fricatives (`FV`) put their
 *    energy in the upper bands. This is *only* a shape guess — the canonical
 *    set is rich enough to carry it.
 * 3. Otherwise the dominant band picks the vowel: low → `aa`, low-mid → `O`,
 *    mid-high → `U` (little low energy, a rounded vowel) or `E`, high → `I`.
 *
 * ## Hysteresis
 *
 * A raw per-frame argmax flickers. The stateful classifier requires the same
 * candidate for `confirmFrames` consecutive frames (2 by default) before it
 * becomes the current viseme, so a one-frame blip never moves the mouth.
 *
 * ## Tunables
 *
 * Every threshold lives in `VISEME_CLASSIFIER_TUNING`; on-device calibration
 * only edits that object. The shipped values are deliberately conservative:
 * closing the mouth too eagerly reads better than a permanently open one.
 */

/** The closed mouth: the safety state and the starting state. */
declare const SILENCE_VISEME: Viseme;
/**
 * Coarse analyzer bands, each 0..1 (any scale works: shares are relative to
 * their sum). Missing or non-finite values read as 0.
 */
interface VisemeBands {
    readonly low?: number;
    readonly midMid?: number;
    readonly midHigh?: number;
    readonly high?: number;
}
/**
 * Every tunable constant, in one shape. Frozen at runtime so a caller must
 * spread it to override, and so no runtime path can quietly change a default.
 *
 * - `confirmFrames`: consecutive frames a candidate must win before it applies.
 * - `silenceRms`: at or below this RMS the mouth is closed, always.
 * - `quietRmsMax`: below this RMS a frame may be read as a consonant.
 * - `quietMidShare`: share of mid-band energy that makes a quiet frame
 *   consonant-like at all (otherwise it falls through to the vowel table).
 * - `fricativeShare`: share of mid-high + high energy that splits `FV` from
 *   `MB` (sibilance ⇒ `FV`, a closed-lip burst ⇒ `MB`).
 * - `uMaxLowShare`: `U` needs a rounded mouth: mid-high dominance with at most
 *   this much low-band energy. Above it the same shape reads as `E`.
 * - `minBandEnergy`: floor for "there is a spectrum at all".
 */
interface VisemeClassifierTuning {
    readonly confirmFrames: number;
    readonly silenceRms: number;
    readonly quietRmsMax: number;
    readonly quietMidShare: number;
    readonly fricativeShare: number;
    readonly uMaxLowShare: number;
    readonly minBandEnergy: number;
}
/** The shipped defaults. Spread to override; never mutate in place. */
declare const VISEME_CLASSIFIER_TUNING: VisemeClassifierTuning;
/** One frame's confirmed viseme plus whether this frame was a real transition. */
interface VisemeClassification {
    readonly viseme: Viseme;
    readonly changed: boolean;
}
/**
 * The stateful classifier. `classify()` returns the CONFIRMED viseme every
 * frame; the caller dispatches only `changed` frames, so the adapter never sees
 * a flag-day of duplicate events.
 */
interface VisemeClassifier {
    /** Feed one frame. */
    classify(rms: number, bands?: VisemeBands | null): VisemeClassification;
    /** The confirmed viseme (never a pending candidate). */
    current(): Viseme;
    /** The viseme waiting for confirmation, or `null`. */
    pending(): Viseme | null;
    /**
     * Forget all history and snap to `viseme` (`sil` by default). Used on
     * playback end/abort/error so a stale candidate cannot resurrect. A
     * non-canonical value falls back to `sil`.
     */
    reset(viseme?: string): void;
}
/**
 * Classify one frame, with no memory: the testable core table.
 *
 * @param rms 0..1 from the analyzer (non-finite ⇒ silence).
 * @param bands Coarse band magnitudes; shares are relative, so any scale works.
 * @param tuning Partial overrides merged over {@link VISEME_CLASSIFIER_TUNING}.
 */
declare function classifyViseme(rms: number, bands?: VisemeBands | null, tuning?: Partial<VisemeClassifierTuning> | null): Viseme;
/**
 * Create a stateful classifier with 2-frame hysteresis.
 *
 * `confirmFrames` is floored and clamped to at least 1 (1 restores instant
 * switching); see {@link VISEME_CLASSIFIER_TUNING}.
 */
declare function createVisemeClassifier(tuning?: Partial<VisemeClassifierTuning> | null): VisemeClassifier;

/**
 * WebView-stage view gestures (0.2.0): pinch-to-zoom + pan and double-tap
 * toggle between the `face` and `body` views.
 *
 * Framework-agnostic and host-owned: the WebView bootstrap (or desktop stage
 * host) calls `attachViewGestures(element, stage, options)` against any
 * element-like target and the `Stage` (only `getState()` + `dispatch()` +
 * `adapter.getViewMetrics()` are read). Gestures only ever emit the shared
 * stage-local `view_change` event — they never touch bridge decoding, envelope
 * ordering or the frame loop. `view_change` rides the STATE channel's ordered
 * FIFO queue (record 3-4), so gesture events cannot reorder or coalesce with
 * lifecycle events.
 *
 * Scrolling is never allowed: the target gets `touch-action: none` (restored
 * on destroy) and pointer/touch moves call `preventDefault()`.
 *
 * Gesture semantics:
 *   - one pointer drag: pan while zoomed (scale > 1); ignored at whole-body
 *     scale so a stray drag cannot shift the default view;
 *   - two pointers: pinch around the midpoint (also pans when the midpoint
 *     moves), scale clamped to `[1, maxScale]` (default 4), centre clamped
 *     inside the artboard;
 *   - double-tap: toggles to `body` when the target is `face`, otherwise to
 *     `face`; eased over `transitionMs` (default 500 ms);
 *   - every gesture sets `override: true`, so the user's view wins over
 *     auto-zoom until the next speaking or strong-expression event.
 */

/** The minimal stage surface gestures read (`Stage` satisfies it). */
interface ViewGestureStage {
    getState(): AvatarStageState;
    adapter?: {
        getViewMetrics?(): ViewMetrics | null;
    } | null;
    dispatch(event: StageEvent): void;
}
/** Structural pointer/touch event (only the fields gestures read). */
interface GesturePointerLike {
    pointerId?: number;
    pointerType?: string;
    clientX: number;
    clientY: number;
    preventDefault?: () => void;
    stopPropagation?: () => void;
}
/** Structural event target (`HTMLElement` / a canvas / a test fake). */
interface ViewGestureElement {
    addEventListener(type: string, listener: (event: GesturePointerLike) => void, options?: unknown): void;
    removeEventListener(type: string, listener: (event: GesturePointerLike) => void, options?: unknown): void;
    getBoundingClientRect?(): {
        left: number;
        top: number;
        width: number;
        height: number;
    };
    setPointerCapture?(pointerId: number): void;
    releasePointerCapture?(pointerId: number): void;
    style?: {
        touchAction?: string;
    } & Record<string, unknown>;
    width?: number;
    height?: number;
    clientWidth?: number;
    clientHeight?: number;
}
/** Options for `attachViewGestures`. */
interface ViewGestureOptions {
    /** Named view shown on double-tap when not already there. Default `"face"`. */
    faceView?: string;
    /** Named view double-tap returns to. Default `"body"`. */
    bodyView?: string;
    /** Pinch scale ceiling. Default 4. */
    maxScale?: number;
    /** Easing duration for double-tap transitions (ms). Default 500 (0 = snap). */
    transitionMs?: number;
    /** Clock in ms. Default `Date.now`. */
    now?: () => number;
    /** Max gap between taps (ms). Default 300. */
    doubleTapMs?: number;
    /** Max distance between the two taps (px). Default 32. */
    doubleTapDistancePx?: number;
    /** Pointer travel that turns a tap into a drag (px). Default 10. */
    tapSlopPx?: number;
    /**
     * Fitted content metrics override. Defaults to
     * `stage.adapter.getViewMetrics()`, then an element-box approximation.
     */
    getMetrics?: () => ViewMetrics | null;
    /**
     * Artboard width/height aspect ratio used only for the fallback metrics
     * (when the adapter exposes no `getViewMetrics`). Omitted = fill box.
     */
    artboardAspect?: number;
}
interface ViewGestureController {
    /** Detach listeners; restore `touch-action`. Idempotent. */
    destroy(): void;
    /** Is a pointer gesture (pan/pinch) currently active? */
    isActive(): boolean;
}
/**
 * Attach pinch/pan/double-tap view gestures to an element for a stage.
 * Returns a controller whose `destroy()` removes every listener.
 */
declare function attachViewGestures(element: ViewGestureElement, stage: ViewGestureStage, options?: ViewGestureOptions): ViewGestureController;

/**
 * Shared expression/stance key resolution (open question #13).
 *
 * The engine's capability registry merges a plugin's registered vocabulary into
 * a presence's effective set under **namespaced keys**:
 *
 * ```
 * plugin:<pluginID>:<key>      // avatar/capabilities.go PluginNamespacedKey
 * e.g. plugin:soulbits.desktop.ui:wink
 * ```
 *
 * An `AI_EXPRESSION_UPDATE` may therefore carry a key with that prefix, while an
 * appearance manifest (sheet entries, Rive input mappings) is authored against
 * the **bare** keys (`wink`). Matching exactly would degrade every
 * plugin-registered expression to `neutral`.
 *
 * `matchAvailableKey()` is the one shared answer both adapters use: exact match
 * first, then a namespace-aware match (strip the `plugin:<id>:` prefix from the
 * requested key, or find the namespaced spelling of a bare requested key), and
 * only then the adapter's own fallback chain (compound components, `neutral`,
 * first entry).
 *
 * The engine's exact-key overlap rule (a plugin entry that exactly matches a
 * profile key replaces it *inside that presence*, un-namespaced) keeps working:
 * that case is an ordinary exact match.
 */
/** Prefix the engine puts in front of plugin-only capability keys. */
declare const PLUGIN_KEY_PREFIX = "plugin:";
/** A key split into its plugin namespace and the authoring key. */
interface PluginKeyParts {
    /** Plugin ID the engine namespaced the key with (`soulbits.desktop.ui`). */
    pluginId: string;
    /** The key as the plugin authored it (`wink`). */
    key: string;
}
/**
 * Split `plugin:<pluginID>:<key>` into its parts. Returns `null` when the string
 * is not namespaced (or has an empty plugin ID / key). Only the first two colons
 * are structural: a key may itself contain colons.
 */
declare function parsePluginKey(key: string): PluginKeyParts | null;
/** Namespace a plugin key the way the engine does (`plugin:<id>:<key>`). */
declare function pluginNamespacedKey(pluginId: string, key: string): string;
/** The bare authoring key of a possibly namespaced key (`wink` for `plugin:x:wink`). */
declare function bareKeyOf(key: string): string | null;
/** Why a key matched the available set. */
type AvailableKeyMatchReason = "exact" | "namespace";
/** One successful match of a requested key against the available keys. */
interface AvailableKeyMatch {
    /** The key to use — always one of the available keys. */
    key: string;
    /** `exact` for a literal match, `namespace` when the plugin prefix was bridged. */
    reason: AvailableKeyMatchReason;
}
/**
 * Match a requested expression/stance key against the keys an appearance
 * actually implements.
 *
 *   1. exact match;
 *   2. the requested key is namespaced (`plugin:<id>:<key>`) and its bare key is
 *      available;
 *   3. the requested key is bare and an available key is its namespaced spelling
 *      (first in authored order — deterministic).
 *
 * Returns `null` when nothing matches; the caller then runs its fallback chain.
 */
declare function matchAvailableKey(requested: string, available: Iterable<string>): AvailableKeyMatch | null;
/**
 * Separator set the adapters treat as a compound key (`joy+trust`,
 * `joy & trust`, `joy / trust`). Shared so sheet and Rive step the same way.
 */
declare const COMPOUND_KEY_SPLIT: RegExp;
/** Split a compound expression key into its components (empty parts dropped). */
declare function splitCompoundKey(key: string): string[];

/**
 * RN <-> WebView bridge protocol.
 *
 * Both directions use `window.postMessage` JSON envelopes:
 *
 *   host  -> stage : `stage/event` (engine events, host viseme/playback), `host/clock`
 *   stage -> host  : `stage/ready`, `stage/state`, `host/clock` (clock request)
 *
 * Envelope invariants:
 *   - `v: 1` on every envelope (forward compatibility; unknown versions are
 *     rejected by the decoder, never crashed on).
 *   - Events keep the engine's snake_case payload tags verbatim; envelope-level
 *     fields are camelCase (`requestId`, `replyTo`) and `t` is host-clock ms.
 *   - Batching flushes at most 60 Hz. Pose channels keep one envelope per
 *     channel (latest-wins); the viseme channel coalesces into a single
 *     envelope whose amplitude is the window peak; the state channel preserves
 *     every lifecycle envelope in FIFO order because its events are not
 *     interchangeable (e.g. `host/playback {active:false}` immediately followed
 *     by `STT_SPEECH_STARTED` must both reach the reducer).
 */

/** Envelope discriminator values. */
declare const BRIDGE_MESSAGE_TYPE: {
    /** host -> stage: one stage/engine event. */
    readonly STAGE_EVENT: "stage/event";
    /** stage -> host: render telemetry projection. */
    readonly STAGE_STATE: "stage/state";
    /** stage -> host: handshake, adapter mounted and first frame rendered. */
    readonly STAGE_READY: "stage/ready";
    /** host -> stage (and stage -> host as a query) shared-clock message. */
    readonly HOST_CLOCK: "host/clock";
};
type BridgeMessageType = (typeof BRIDGE_MESSAGE_TYPE)[keyof typeof BRIDGE_MESSAGE_TYPE];
interface EnvelopeBase {
    v: typeof BRIDGE_ENVELOPE_VERSION;
    /** Monotonic sequence number, set by the batcher. */
    seq?: number;
    /** Host-clock ms attached by whoever sent the envelope. */
    t?: number;
}
/** `stage/event` — one event for the reducer. */
interface StageEventEnvelope extends EnvelopeBase {
    type: "stage/event";
    event: StageEvent;
}
/**
 * The wire projection of `AvatarStageState`. Stage -> host only (one-way
 * telemetry); the host rebuilds real state by replaying events/snapshots.
 */
interface WireStageState {
    entity_id: string | null;
    expression_key: string;
    expression_set: string | null;
    expression_source: string | null;
    stance_key: string | null;
    appearance_binding_id: string | null;
    speaking: {
        active: boolean;
        amplitude: number;
        viseme: Viseme | null;
    };
    listening: boolean;
    thinking: boolean;
    /**
     * Applied gaze (0.15.0, additive): the target kind, the applied yaw/pitch
     * relative to the user in degrees, and the share the head follows.
     */
    gaze: {
        kind: "user" | "glance" | "thinking" | "expression" | "none";
        yaw: number;
        pitch: number;
        headShare: number;
    };
    last_event_at: number | null;
    warnings: number;
    /** View projection (0.2.0, additive): eased current + target + override. */
    view: {
        current: ViewPreset;
        target: ViewPreset;
        name: string | null;
        source: ViewSource;
        override: boolean;
    };
    /**
     * Effective built-in render style (0.12.1, D309): `"anime"` for a model with
     * at least one toon material, else `"pbr"`, or `null` when the variant
     * reports none.
     */
    built_in_style: RenderStyle | null;
}
/** `stage/state` — render telemetry. */
interface StageStateEnvelope extends EnvelopeBase {
    type: "stage/state";
    state: WireStageState;
}
/** `stage/ready` — handshake after mount + first frame. */
interface StageReadyEnvelope extends EnvelopeBase {
    type: "stage/ready";
    variant: string;
    manifestId: string | null;
    transitionMs: number;
}
/**
 * `host/clock` — the shared clock.
 *
 * The host sends `{v, type: "host/clock", t: hostNow}` on init and on request.
 * The stage answers by computing `offset = hostNow - now()`, so stage events can
 * be timestamped in the host's clock domain. A stage->host query carries a
 * `requestId` and no `t`; the host should reply with `replyTo: requestId`.
 */
interface HostClockEnvelope extends EnvelopeBase {
    type: "host/clock";
    /** Host clock reading. Required on host -> stage messages. */
    t?: number;
    /** Stage -> host query id. */
    requestId?: string;
    /** Host -> stage: answers `requestId`. */
    replyTo?: string;
    /** Optional measured round trip; half of it compensates the offset. */
    roundTripMs?: number;
}
/** Every bridge envelope. */
type BridgeEnvelope = StageEventEnvelope | StageStateEnvelope | StageReadyEnvelope | HostClockEnvelope;
type BridgeEnvelopeType = BridgeEnvelope["type"];
/** Result of decoding an inbound frame. */
type DecodeResult = {
    ok: true;
    envelope: BridgeEnvelope;
} | {
    ok: false;
    error: string;
};
/** Serialize an envelope (`window.postMessage` takes a string in both hosts). */
declare function encodeEnvelope(envelope: BridgeEnvelope): string;
/**
 * Decode one inbound frame. Never throws: malformed JSON, an unknown version or
 * an unknown `type` returns `{ok: false, error}` so the host can log-and-drop.
 */
declare function decodeEnvelope(raw: string | unknown): DecodeResult;
/**
 * Project state for the wire. Warnings collapse to a count: the host already
 * received each one through `onWarning`.
 */
declare function toWireState(state: AvatarStageState): WireStageState;
/**
 * Batching channels. Pose channels are latest-wins; the viseme channel
 * coalesces (one envelope per flush window, carrying the window's peak
 * amplitude); the state channel is ordered FIFO (no envelope is dropped).
 */
declare const BRIDGE_CHANNEL: {
    readonly EXPRESSION: "expression";
    readonly APPEARANCE: "appearance";
    readonly VISEME: "viseme";
    readonly STATE: "state";
    readonly CONTROL: "control";
};
type BridgeChannel = (typeof BRIDGE_CHANNEL)[keyof typeof BRIDGE_CHANNEL];
/** Which channel an envelope belongs to. */
declare function channelOf(envelope: BridgeEnvelope): BridgeChannel;
/** Drop policy applied when a channel already holds an envelope. */
type DropPolicy = "latest-wins" | "coalesce-viseme" | "fifo-ordered";
/** Options for `createBridgeBatcher`. */
interface BridgeBatcherOptions {
    /** Minimum gap between flushes. Default `1000/60` (≤60 Hz). */
    minIntervalMs?: number;
    /** Clock. Defaults to `Date.now`. */
    now?: () => number;
    /** Max envelopes emitted per flush. Default 16 (state FIFO can hold several). */
    maxEnvelopesPerFlush?: number;
    /** Called for every envelope discarded by the flush budget. */
    onDrop?: (envelope: BridgeEnvelope) => void;
}
/** Batcher statistics (`dropped` = discarded by the flush budget). */
interface BridgeBatcherStats {
    enqueued: number;
    flushed: number;
    /** Envelopes replaced by the latest-wins/coalesce policy (state FIFO never coalesces). */
    coalesced: number;
    /** Envelopes discarded by `maxEnvelopesPerFlush`. */
    dropped: number;
}
/** The batching queue. */
interface BridgeBatcher {
    enqueue(envelope: BridgeEnvelope): void;
    /** Flush if the rate window elapsed (or `force`). Returns what was emitted. */
    flush(options?: {
        now?: number;
        force?: boolean;
    }): BridgeEnvelope[];
    /** Is a flush due at `now`? */
    due(now?: number): boolean;
    /** Pending envelopes by channel (in flush order). */
    pending(): BridgeEnvelope[];
    pendingCount(): number;
    stats(): BridgeBatcherStats;
    clear(): void;
}
/** Default flush interval: 60 Hz. */
declare const DEFAULT_BRIDGE_INTERVAL_MS: number;
/**
 * Create a batching queue.
 *
 * Backpressure model: a pose channel holds at most one envelope. A newer
 * envelope replaces the pending one (`coalesced++`), which is the designed drop
 * policy — a stage that cannot keep up renders the newest pose, never a
 * backlog. The viseme channel additionally merges amplitude as the window
 * peak, so a fast lip-sync source never loses a syllable's loudest frame.
 *
 * Exception: the state channel carries ordered lifecycle/activity events
 * (`host/playback`, `STT_*`, `TYPING_INDICATOR`, `ENTITY_UTTERANCE`, …) whose
 * effects are not interchangeable, so it keeps a FIFO queue instead of
 * coalescing; a later event can never erase an earlier stop.
 */
declare function createBridgeBatcher(options?: BridgeBatcherOptions): BridgeBatcher;
/** Stage-side clock handshake state. */
interface HostClock {
    /** `hostNow - stageNow` in ms; `null` before the handshake. */
    offsetMs: number | null;
    /** Has a handshake been applied? */
    synced: boolean;
    /**
     * Apply an inbound `host/clock`. Returns the resulting offset (or `null` when
     * the envelope carries no host reading, i.e. it is a query, not a handshake).
     */
    apply(envelope: HostClockEnvelope): number | null;
    /** Stage timestamp -> host clock domain (null before the handshake). */
    toHostClock(stageMs: number): number | null;
    /** Host timestamp -> stage clock domain (null before the handshake). */
    toStageClock(hostMs: number): number | null;
    /** Build the stage -> host query (`{v, type:"host/clock", requestId}`). */
    request(requestId?: string): HostClockEnvelope;
    /** Reset (stage teardown). */
    reset(): void;
}
/** Options for `createHostClock`. */
interface HostClockOptions {
    /** Stage clock (performance.now / Date.now). Defaults to `Date.now`. */
    now?: () => number;
}
/**
 * Create the stage side of the shared clock.
 *
 * `offset = hostNow - stageNow` at handshake (the plan's formula). When the host
 * reports a measured round trip, half of it is added to compensate one-way
 * latency: `offset = hostNow + rtt/2 - stageNow`.
 */
declare function createHostClock(options?: HostClockOptions): HostClock;
/** Build a `host/clock` handshake envelope (host side). */
declare function hostClockHandshake(hostNow: number, replyTo?: string): HostClockEnvelope;

/**
 * Stage orchestration: fetch the manifest, instantiate the registered adapter,
 * feed reducer output at rAF cadence, expose `dispatch()` / `snapshot()`.
 *
 * Everything is injected (clock, scheduler, fetch), so the core runs in a
 * WebView, in Node tests, and inside a timer-driven fallback with no host APIs.
 *
 * Frame order per tick (this is the viseme-compositing-last guarantee at the
 * orchestration level):
 *
 *   1. drain queued events through the pure reducer
 *   2. `adapter.transition(state, {crossfadeMs, reason})` when pose changed
 *   3. `adapter.update(state, dtMs)`            — pose/body only
 *   4. `adapter.setSpeaking(viseme, amplitude)` — mouth wins, last
 */

/** Error codes `createStage` / `Stage` raise. */
type StageErrorCode = "adapter_not_registered" | "manifest_fetch_failed" | "manifest_invalid" | "manifest_variant_mismatch" | "document_unsupported" | "mount_failed" | "adapter_failed" | "texture_memory_exhausted" | "destroyed";
/**
 * What the stage mounts: the legacy stage manifest (`AppearanceManifest`) or
 * the engine's appearance-level document (`AppearanceDocument`, §10).
 */
type StageAppearanceInput = AppearanceManifest | AppearanceDocument;
/** Typed stage error (no host APIs, works in every runtime). */
declare class StageError extends Error {
    readonly code: StageErrorCode;
    constructor(code: StageErrorCode, message: string, options?: {
        cause?: unknown;
    });
}
/** Minimal fetch shape, injected (RN bridge injects a shim; desktop uses window.fetch). */
interface StageFetchResponse {
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
}
/** Injected fetch. */
type StageFetchLike = (url: string) => Promise<StageFetchResponse>;
/**
 * Injected frame scheduler. Receives the frame callback and returns its cancel
 * function. `createStage` supplies a rAF scheduler when `requestAnimationFrame`
 * exists and a `setTimeout(16ms)` fallback otherwise.
 */
type FrameScheduler = (callback: () => void) => () => void;
/** Options for `createStage`. */
interface CreateStageOptions {
    /**
     * Registered variant id (`"sheet"`, `"rive"`, `"vrm"`, …). Required for a
     * legacy manifest; optional for an appearance document, whose variant is the
     * mounted look's (`look.variant`, or `body.variant` in form B).
     */
    variant?: string;
    /**
     * Manifest or appearance document inline (host already fetched it). Wins
     * over `manifestUrl`.
     */
    manifest?: StageAppearanceInput;
    /** Manifest or appearance document URL; fetched through `fetchImpl`. */
    manifestUrl?: string;
    /** Mount target; when omitted the host calls `stage.mount(target)` later. */
    canvas?: StageMountTarget;
    /** Injected fetch (defaults to `globalThis.fetch` when present). */
    fetchImpl?: StageFetchLike;
    /** Crossfade budget in ms (host class budgets: 300 desktop / 200 phone / 0 reduced-motion). */
    transitionMs?: number;
    /** Host class shorthand for `transitionMs`. */
    transitionBudget?: "desktop" | "phone" | "reducedMotion";
    /** `prefers-reduced-motion`: forces a 0 ms budget. */
    reducedMotion?: boolean;
    /** Host clock in ms. Defaults to `Date.now`. */
    now?: () => number;
    /** Frame scheduler. Defaults to rAF, then a 16 ms timer fallback. */
    scheduler?: FrameScheduler;
    /** Start the frame loop immediately (default `false`; hosts call `start()`). */
    autoStart?: boolean;
    /** Variant-owned adapter options, passed through verbatim. */
    adapterOptions?: Record<string, unknown>;
    /** Seed state (e.g. a snapshot already reduced by the host). */
    initialState?: AvatarStageState;
    /** Called after every tick whose state changed. */
    onState?: (state: AvatarStageState, previous: AvatarStageState) => void;
    /** Called once per new (deduplicated) warning. */
    onWarning?: (warning: StageWarning) => void;
    /**
     * Called for stage-directed host events (0.8.0), e.g.
     * `{ type: "texture_quality", payload: { quality, cap, shrunk,
     * estimated_bytes, reason } }` after a load that shrank textures.
     */
    onEvent?: (event: StageHostEvent) => void;
    /**
     * Called when the adapter throws during a tick (the loop then stops), or
     * reports an asynchronous adapter error such as `texture_memory_exhausted`
     * (0.8.0). The error carries a `code` where applicable.
     */
    onError?: (error: unknown) => void;
    /**
     * Auto-zoom selector (0.2.0). Omitted/`true` = enabled with defaults (face
     * while speaking or reacting strongly, body after the hold); `false`
     * disables automatic view changes; an object tunes the selector.
     */
    autoZoom?: boolean | AutoZoomOptions;
    /** Ease duration for view transitions (ms). Default 500; reduced motion → 0. */
    viewTransitionMs?: number;
}
/** Options for `Stage.setView`. */
interface StageViewOptions {
    /** Easing duration in ms (defaults to the stage's view transition duration). */
    durationMs?: number;
    /** Who asked (default `"host"`). */
    source?: ViewSource;
    /** Hold as a user override (defaults to `source === "gesture"`). */
    override?: boolean;
}
/** The stage handle returned by `createStage`. */
interface Stage {
    /** The current adapter's variant; follows a cross-variant `loadAppearance`. */
    readonly variant: string;
    /**
     * The current adapter, or `null` after a failed cross-variant swap (a later
     * `loadAppearance` creates an adapter again).
     */
    readonly adapter: StageAdapter | null;
    /** Crossfade budget resolved at creation. */
    readonly transitionMs: number;
    /** Current state (immutable; reducer returns new objects). */
    getState(): AvatarStageState;
    /** Current state — alias used by snapshot-replay callers. */
    snapshot(): AvatarStageState;
    /** Queue an engine/host event; applied on the next tick. */
    dispatch(event: StageEvent): void;
    /** Queue several events in order. */
    dispatchAll(events: readonly StageEvent[]): void;
    /** Replay seed from `GET /api/avatar/entities/:id/state`. */
    applySnapshot(snapshot: AvatarStateSnapshot): void;
    /**
     * Advance one frame: drain events, transition, update, then speak. Call from
     * the host loop when `start()` is not used (tests / manual cadence).
     */
    tick(nowMs?: number): void;
    /** Begin the injected frame loop. */
    start(): void;
    /** Stop the frame loop (state and adapter survive). */
    stop(): void;
    /** Is the frame loop running? */
    isRunning(): boolean;
    /** Mount (or re-mount) the adapter on a target. */
    mount(target: StageMountTarget): Promise<void>;
    /**
     * Convenience for the host lip-sync path: queue a `host/viseme` event.
     * `viseme` may be any known alias; unknown names collapse to `null`.
     */
    setSpeaking(viseme: string | null, amplitude?: number): void;
    /**
     * Swap appearance through the adapter (and remember the input). Accepts the
     * legacy stage manifest or an appearance-level document; a document whose
     * look id differs from the mounted one re-seeds the look. When the input's
     * variant differs from the current adapter's variant (a document's own
     * `look.variant`/`body.variant`, or a legacy manifest's `variant`), the
     * current adapter is destroyed and a new one is created through the registry,
     * loaded and mounted on the current mount target.
     */
    loadAppearance(manifest: StageAppearanceInput): Promise<void>;
    /** Fetch a manifest or appearance document, then `loadAppearance`. */
    loadAppearanceUrl(url: string): Promise<StageAppearanceInput>;
    /** The input currently loaded (null before the first load). */
    getManifest(): StageAppearanceInput | null;
    /**
     * The library item id of the mounted look: `documentLookId` for an
     * appearance document, `library_item_id` for a legacy manifest (null when
     * neither names one). The host compares it with `documentLookId(document)`
     * to decide whether a stance change re-seeds the stage.
     */
    getMountedLookId(): string | null;
    /**
     * Select the view (named manifest preset or explicit geometry); queues a
     * `view_change` event. `durationMs` defaults to the stage's view transition
     * duration; `source` defaults to `"host"`.
     */
    setView(view: ViewTarget, options?: StageViewOptions): void;
    /** Resolved view presets of the loaded manifest (defaults before any load). */
    getViews(): Readonly<ViewPresets>;
    /**
     * Switch garments of the mounted form B outfit without a remount (0.5.0):
     * queues a `setGarments` action for the mounted adapter. Unknown ids are
     * ignored with an adapter warning; forms R and S ignore the action.
     */
    setGarments(action: SetGarmentsPayload): void;
    /**
     * Turn the stage blink scheduler on or off (0.6.0): queues a `setBlink`
     * action (`{ enabled: boolean }`) for the mounted adapter without a remount.
     */
    setBlink(action: SetBlinkPayload): void;
    /**
     * Apply render settings to the mounted adapter without a remount (0.7.0):
     * queues a `setRender` action `{ render: RenderSettings | null }`; latest
     * wins, `null` returns to the built-in Soft look.
     */
    setRender(action: SetRenderPayload): void;
    /**
     * The pose probe (0.14.0, a test aid): set additive head/hips rotations in
     * degrees; `{}` clears to zero at once. Not persisted and not a manifest or
     * render setting; adapters without a 3D rig ignore it.
     */
    setPoseProbe(action: SetPoseProbePayload): void;
    /** Stop, release the adapter. Idempotent. */
    destroy(): void;
}
/** Default scheduler: rAF when it exists, otherwise a 16 ms timer. */
declare function defaultFrameScheduler(): FrameScheduler;
/**
 * Create a stage. Async because the manifest may need fetching and the adapter's
 * `mount`/`loadAppearance` may be async.
 *
 * Accepts the legacy stage manifest or an appearance-level document. For a
 * document the adapter variant is the mounted look's (`look.variant`, or
 * `body.variant` in form B) unless `options.variant` names one; the adapter
 * receives the document itself.
 */
declare function createStage(options: CreateStageOptions): Promise<Stage>;

export { AppearanceDocument, AppearanceManifest, AutoZoomOptions, type AvailableKeyMatch, type AvailableKeyMatchReason, AvatarStageState, AvatarStateSnapshot, BLINK_CLOSE_MS, BLINK_DOUBLE_GAP_MAX_MS, BLINK_DOUBLE_GAP_MIN_MS, BLINK_DOUBLE_PROBABILITY, BLINK_DURATION_MS, BLINK_FIRST_MAX_MS, BLINK_FIRST_MIN_MS, BLINK_HOLD_MS, BLINK_INTERVAL_MAX_MS, BLINK_INTERVAL_MIN_MS, BLINK_OPEN_MS, BRIDGE_CHANNEL, BRIDGE_ENVELOPE_VERSION, BRIDGE_MESSAGE_TYPE, type BlinkEnableOptions, BlinkScheduler, type BlinkSchedulerOptions, type BlinkUpdate, type BlinkUpdateOptions, type BridgeBatcher, type BridgeBatcherOptions, type BridgeBatcherStats, type BridgeChannel, type BridgeEnvelope, type BridgeEnvelopeType, type BridgeMessageType, COMPOUND_KEY_SPLIT, type CreateStageOptions, DEFAULT_BRIDGE_INTERVAL_MS, type DecodeResult, type DropPolicy, type FrameScheduler, type GesturePointerLike, type HostClock, type HostClockEnvelope, type HostClockOptions, PLUGIN_KEY_PREFIX, type PluginKeyParts, RenderStyle, SILENCE_VISEME, SetBlinkPayload, SetGarmentsPayload, SetPoseProbePayload, SetRenderPayload, type Stage, StageAdapter, StageError, type StageErrorCode, StageEvent, type StageEventEnvelope, type StageFetchLike, type StageFetchResponse, StageHostEvent, StageMountTarget, type StageReadyEnvelope, type StageStateEnvelope, type StageViewOptions, StageWarning, VISEME_CLASSIFIER_TUNING, type ViewGestureController, type ViewGestureElement, type ViewGestureOptions, type ViewGestureStage, ViewMetrics, ViewPreset, ViewPresets, ViewSource, ViewTarget, Viseme, type VisemeBands, type VisemeClassification, type VisemeClassifier, type VisemeClassifierTuning, type WireStageState, attachViewGestures, bareKeyOf, channelOf, classifyViseme, createBridgeBatcher, createHostClock, createStage, createVisemeClassifier, decodeEnvelope, defaultFrameScheduler, encodeEnvelope, hostClockHandshake, matchAvailableKey, parsePluginKey, pluginNamespacedKey, splitCompoundKey, toWireState };
