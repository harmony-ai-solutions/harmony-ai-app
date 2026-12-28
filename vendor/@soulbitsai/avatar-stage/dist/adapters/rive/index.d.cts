import { A as AppearanceManifest, a as AppearanceDocument, S as StageAdapter, b as AdapterCreateOptions, c as StageMountTarget, T as TransitionOptions, R as RegisterAdapterOptions } from '../../adapter-CnMn8SLe.cjs';
export { D as DuplicateAdapterError } from '../../adapter-CnMn8SLe.cjs';
import { V as Viseme, a as ViewPresets, A as AvatarStageState, S as SetBlinkPayload, b as SetRenderPayload, c as ViewTarget, d as ViewApplyOptions, e as ViewApplyResult, f as ViewMetrics, g as ViewPreset } from '../../reducer-DisYnm3T.cjs';

/**
 * `rive` variant manifest: artboard/state-machine names, state-machine input
 * mappings, viseme routing and trigger hooks.
 *
 * The authored shape (stored in the library item's `manifest_json`, authored in
 * the 1-3 import gate and the 4-2/5-2 editors) is:
 *
 * ```json
 * {
 *   "artboard": "Character",
 *   "stateMachine": "Main",
 *   "defaultState": "neutral",
 *   "mappings": {
 *     "neutral": { "input": "expr_neutral", "value": true },
 *     "joy":     { "input": "expr_joy",     "value": true },
 *     "anger":   { "input": "expression",   "value": 0.2 }
 *   },
 *   "visemes": { "aa": "mouth_aa", "MB": "mouth_MB" },
 *   "stances": { "bow": { "input": "is_bowing", "value": true } },
 *   "triggers": { "speaking": "on_speak", "listening": "on_listen" },
 *   "views": {
 *     "body": { "center": [0.5, 0.5], "scale": 1.0 },
 *     "face": { "center": [0.5, 0.17], "scale": 2.4 }
 *   }
 * }
 * ```
 *
 * `views` (0.2.0) is the shared view contract grammar (`docs/view-contract.md`):
 * normalised artboard focus point + magnification relative to the whole-artboard
 * fit. Missing declared presets fall back to the defaults `body`
 * `{[0.5,0.5], 1}` / `face` `{[0.5,0.22], 2}` (the latter derivable from
 * `anchors.face` / `anchors.head`); malformed entries become `malformed_view`
 * warnings. A manifest without `views` behaves exactly as in 0.1.3.
 *
 * ## Tolerance rules
 *
 * Like the sheet manifest, this parser accepts the engine-resolved document
 * (`{library_item_id, name, variant, manifest, assets}`) or the authored object,
 * looks for the variant document on the object itself, under `manifest` (object
 * *or* JSON string, as `.sba` stores it) and under `rive`, and never throws.
 * Unknown fields are preserved on `raw`; malformed entries are skipped with a
 * structured issue rather than failing the appearance.
 *
 * ## The `.riv` file
 *
 * The manifest never carries a URL the adapter can trust: an authored
 * `asset`/`asset_id`/`content_sha256` reference is substituted with the resolved
 * `assets` entry's `url` (an immutable `/api/avatar/assets/:id` route). Without
 * an authored reference, the first asset that looks like a Rive file (`.riv`
 * extension or `riv`/`model` kind) is used; an appearance with exactly one asset
 * uses that one.
 *
 * ## Defaults
 *
 * `defaultState` names the expression key the adapter holds when the stage has
 * no selection; it is `neutral` when omitted. Boolean mapping values default to
 * `true`, number values to `1`; trigger-typed inputs ignore the value and are
 * fired.
 */

/** Variant id this adapter renders. */
declare const RIVE_VARIANT = "rive";
/** Expression key held when the stage has no selection (decision #4). */
declare const RIVE_DEFAULT_STATE = "neutral";
/** One expression/stance/viseme input mapping. */
interface RiveInputMapping {
    /** State-machine input name. */
    input: string;
    /**
     * Value to write for boolean/number inputs. Booleans default to `true`,
     * numbers to `1`. Trigger-typed inputs ignore it (they are fired).
     */
    value?: boolean | number;
}
/** Optional state-machine triggers for the stage's activity flags. */
interface RiveTriggerMap {
    /** Fired when `state.speaking.active` rises (speech starts). */
    speaking: string | null;
    /** Fired when `state.listening` rises. */
    listening: string | null;
    /** Fired when `state.thinking` rises. */
    thinking: string | null;
}
/** The resolved `.riv` source. */
interface RiveSource {
    /** URL to fetch the file bytes from (id-addressed asset route). */
    url: string;
    /** MIME when the resolved asset carried one. */
    mime: string | null;
    /** The authored reference (asset id / content sha / URL) before substitution. */
    reference: string | null;
}
/** The parsed rive manifest. */
interface RiveManifest {
    /** Appearance binding id, when the document carried one. */
    id: string | null;
    /** Library item id, when the document carried one. */
    libraryItemId: string | null;
    /** Artboard name; `null` when the manifest did not name one. */
    artboard: string | null;
    /** State-machine name; `null` when the manifest did not name one. */
    stateMachine: string | null;
    /** Expression key -> input mapping, in authored order. */
    mappings: Map<string, RiveInputMapping>;
    /** Canonical viseme -> input mapping. */
    visemes: Map<Viseme, RiveInputMapping>;
    /** Stance key -> input mapping. */
    stances: Map<string, RiveInputMapping>;
    /** Activity triggers, each `null` when the manifest does not declare one. */
    triggers: RiveTriggerMap;
    /**
     * The blink trigger input declared under `triggers.blink` (0.6.0), or `null`.
     * When absent, the adapter still fires an input literally named `blink` on
     * the state machine when it is a trigger; a rig without it gets nothing.
     */
    blinkTrigger?: string | null;
    /**
     * Resolved view presets (`views` grammar, 0.2.0): always includes `body`
     * and `face` (defaults, or derived from `anchors`), overlaid with the
     * declared `views` entries.
     */
    views: ViewPresets;
    /** Expression key held when the stage has no selection (never empty). */
    defaultState: string;
    /** The `.riv` source, when one resolved. */
    source: RiveSource | null;
    /** Structured parse/validation notes (never thrown). */
    issues: RiveManifestIssue[];
    /** The untouched input document, for diagnostics/forward compatibility. */
    raw: unknown;
}
/** Structured issue codes the import gate and host editors can act on. */
type RiveManifestIssueCode = "not_an_object" | "missing_source" | "missing_artboard" | "missing_state_machine" | "no_mappings" | "malformed_mapping" | "duplicate_mapping" | "malformed_viseme" | "unknown_viseme" | "malformed_stance" | "malformed_trigger" | "malformed_view";
/** One structured issue. Missing artboard/SM names are warnings, not errors. */
interface RiveManifestIssue {
    code: RiveManifestIssueCode;
    severity: "error" | "warning";
    /** Manifest path, e.g. `mappings.joy` or `artboard`. */
    path: string;
    /** Human-readable explanation (host editors show it verbatim). */
    message: string;
}
/** Result of `validateRiveManifest` (the import-time hook). */
interface RiveManifestValidation {
    /** `false` only when an `error`-severity issue exists. */
    ok: boolean;
    issues: RiveManifestIssue[];
    /** The parsed manifest, even when invalid (tolerant parse). */
    manifest: RiveManifest;
}
/**
 * Parse any accepted rive manifest document. Never throws; malformed entries are
 * skipped and reported through `issues`.
 */
declare function parseRiveManifest(source: unknown): RiveManifest;
/**
 * Parse + validate for the import gate / host editors. Missing artboard and
 * state-machine names are **warnings** (the runtime degrades to the file's first
 * one), so an authored manifest can pass the gate before the `.riv` is attached;
 * a missing source is an **error**.
 */
declare function validateRiveManifest(source: unknown): RiveManifestValidation;
/**
 * Convenience: parse a host `AppearanceManifest` or the appearance-level
 * document (variant-owned fields included).
 */
declare function parseRiveAppearance(manifest: AppearanceManifest | AppearanceDocument): RiveManifest;
/** Why a mapping was chosen. */
type RiveMappingResolutionReason = "exact" | "namespace" | "compound" | "neutral" | "default" | "none";
/** Result of `resolveExpressionMapping` / `resolveStanceMapping`. */
interface RiveMappingResolution {
    /** Manifest key the mapping was found under (`null` when nothing matched). */
    key: string | null;
    /** The mapping to apply (`null` = no state-machine write). */
    mapping: RiveInputMapping | null;
    /** The key the stage asked for (trimmed; empty when it had no selection). */
    requested: string;
    /** True when `requested` matched a manifest key exactly. */
    exact: boolean;
    /** True when the adapter had to step toward the default state. */
    fallback: boolean;
    reason: RiveMappingResolutionReason;
}
/**
 * Resolve an emitted expression key against the manifest's expression mappings.
 *
 *   1. exact match;
 *   2. namespace-aware match (`plugin:<id>:<key>` ↔ bare key);
 *   3. first matching component of a compound key;
 *   4. the `neutral` mapping (decision #4's one-step rule);
 *   5. the manifest's `defaultState` mapping;
 *   6. no mapping — the adapter logs a debug no-op and leaves the state machine
 *      where it is.
 */
declare function resolveExpressionMapping(manifest: RiveManifest, requested: string): RiveMappingResolution;
/**
 * Resolve a stance key. Stances have no neutral fallback (a stance is optional
 * by definition): only an exact / namespace / compound match applies, anything
 * else clears the stance.
 */
declare function resolveStanceMapping(manifest: RiveManifest, stance: string | null | undefined): RiveMappingResolution;
/** All mapped expression keys in authored order (diagnostics/tests). */
declare function riveExpressionKeys(manifest: RiveManifest): string[];

/**
 * The Rive runtime seam.
 *
 * `@rive-app/canvas-advanced` is a **peer dependency**: hosts install it and
 * serve its WASM; the adapter never bundles it. `loadRiveRuntime()` is the only
 * module that names the package, and it reaches it through a dynamic `import()`
 * so a host that never renders a Rive appearance never downloads or evaluates
 * the runtime, and the `adapters/rive` entry stays tree-shakeable.
 *
 * The adapter is written against the small **structural** interfaces below —
 * not against the package's own types — for three reasons: the runtime is
 * optional at build time, tests can substitute a recording fake, and an older
 * runtime that lacks an optional method still type-checks. The shapes mirror
 * `@rive-app/canvas-advanced@2.54.0` (`rive_advanced.mjs.d.ts`), which is the
 * version this adapter was verified against:
 *
 *   - default export: `Rive({locateFile, wasmBinary}) => Promise<RiveCanvas>`
 *   - `runtime.load(Uint8Array) => Promise<File>`
 *   - `File.artboardByName(name)` / `artboardByIndex(i)` / `artboardCount()`
 *   - `Artboard.stateMachineByName(name)` / `stateMachineByIndex(i)` /
 *     `stateMachineCount()` / `advance(sec)` / `draw(renderer)` / `delete()`
 *   - `new runtime.StateMachineInstance(stateMachine, artboard)`
 *     with `inputCount()`, `input(i)`, `advance(sec)`, `delete()`
 *   - `SMIInput` with static `bool` / `number` / `trigger` type constants,
 *     `name`, `type`, `value` (get/set); a trigger fires through
 *     `asTrigger().fire()` (the `.d.ts`'s `SMIInput#fire()` is not implemented
 *     in 2.54.0 — see `RiveInputLike.fire`)
 *   - `runtime.makeRenderer(canvas) => renderer` with `beginFrame`/`clear`,
 *     `save`, `restore`, `align(fit, alignment, frame, content)`, `flush`,
 *     `delete`
 *   - `runtime.Fit` / `runtime.Alignment` enums
 */
/** Axis-aligned bounding box (the runtime's `AABB`). */
interface RiveAabb {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}
/** State-machine input type constants (`SMIInput.bool/number/trigger`). */
interface RiveInputTypes {
    bool: number;
    number: number;
    trigger: number;
}
/** One state-machine input. */
interface RiveInputLike {
    readonly name: string;
    readonly type: number;
    value: boolean | number | undefined;
    /**
     * Fires a trigger input; a no-op for boolean/number inputs.
     *
     * **Optional on purpose.** `@rive-app/canvas-advanced@2.54.0` declares
     * `fire()` on `SMIInput` in `rive_advanced.mjs.d.ts` but does not implement
     * it: the prototype has only `type`, `name`, `asBool`, `asNumber` and
     * `asTrigger`. The trigger pointer returned by `asTrigger()` is the object
     * that actually carries `fire()`, so callers must go through
     * `fireTriggerInput()` (adapter.ts) rather than calling this directly.
     */
    fire?(): void;
    asBool?(): RiveValueInputLike | null;
    asNumber?(): RiveValueInputLike | null;
    asTrigger?(): RiveInputLike | null;
}
/**
 * The value carrier returned by `SMIInput.asBool()` / `asNumber()` on the
 * runtime.
 *
 * **Why this exists:** `@rive-app/canvas-advanced@2.54.0` keeps an SMIInput's
 * value on these specialization pointers only — the base input has no `value`
 * property (`'value' in input === false`). Assigning `input.value = true`
 * creates a phantom JS property that never reaches the state machine; the
 * write must go through `asBool().value` / `asNumber().value` (see
 * `writeInputValue()` in adapter.ts).
 */
interface RiveValueInputLike {
    value: boolean | number;
}
/** A state-machine instance (the thing the adapter advances and drives). */
interface RiveStateMachineInstanceLike {
    /** State-machine name (the runtime exposes it; fakes may omit it). */
    readonly name?: string;
    inputCount(): number;
    input(index: number): RiveInputLike;
    advance(sec: number): boolean;
    /** Applies the advanced state to the artboard (newer runtimes). */
    advanceAndApply?(sec: number): boolean;
    delete(): void;
}
/** A renderer bound to a canvas. */
interface RiveRendererLike {
    /** Starts a frame and clears the canvas (preferred over `clear`). */
    beginFrame?(clear?: boolean): void;
    /** Deprecated in the runtime in favour of `beginFrame`. */
    clear?(): void;
    save(): void;
    restore(): void;
    align(fit: unknown, alignment: unknown, frame: RiveAabb, content: RiveAabb): void;
    flush?(): void;
    delete(): void;
}
/** An artboard instance. */
interface RiveArtboardLike {
    readonly name: string;
    readonly bounds: RiveAabb;
    readonly width?: number;
    readonly height?: number;
    stateMachineCount(): number;
    /** Returns a state-machine reference; `null`/`undefined` when the name is absent. */
    stateMachineByName(name: string): unknown;
    stateMachineByIndex(index: number): unknown;
    advance(sec: number): boolean;
    draw(renderer: unknown): void;
    delete(): void;
}
/** A loaded `.riv` file. */
interface RiveFileLike {
    artboardCount(): number;
    artboardByIndex(index: number): RiveArtboardLike;
    artboardByName(name: string): RiveArtboardLike | null;
    /** Releases the wasm-side file reference. */
    unref(): void;
}
/** The runtime object `@rive-app/canvas-advanced`'s default export resolves to. */
interface RiveRuntimeLike {
    load(buffer: Uint8Array): Promise<RiveFileLike>;
    makeRenderer(canvas: unknown, useOffscreenRenderer?: boolean): RiveRendererLike;
    StateMachineInstance: new (stateMachine: unknown, artboard: RiveArtboardLike) => RiveStateMachineInstanceLike;
    Fit: Record<string, number>;
    Alignment: Record<string, unknown>;
    SMIInput?: RiveInputTypes;
    /** Flushes the runtime's frame bookkeeping (call when driving frames yourself). */
    resolveAnimationFrame?(): void;
}
/** The runtime module's default export (`Rive(...)`). */
type RiveRuntimeFactory = (options?: {
    locateFile?: (file: string) => string;
    wasmBinary?: ArrayBuffer;
}) => Promise<RiveRuntimeLike>;
/** Loads the runtime lazily. Injected in tests; defaults to the peer import. */
type RiveRuntimeLoader = () => Promise<RiveRuntimeLike>;
/** Options for the default loader. */
interface LoadRiveRuntimeOptions {
    /**
     * Resolves the runtime's WASM file name to a URL. Defaults to the name as-is
     * (relative to the document), which means hosts serve `rive.wasm` beside the
     * stage bundle.
     */
    locateFile?: (file: string) => string;
    /** Hand the WASM bytes in directly instead of letting the runtime fetch them. */
    wasmBinary?: ArrayBuffer;
}
/**
 * Thrown when the peer runtime cannot be loaded. The adapter wraps it in
 * `RiveAdapterError` so the stage's mount error path shows the poster/fallback.
 */
declare class RiveRuntimeLoadError extends Error {
    constructor(message: string, options?: {
        cause?: unknown;
    });
}
/**
 * Load the Rive peer runtime.
 *
 * The bare `import()` is the only static-ish reference to the package; bundlers
 * keep it as a lazy chunk (the package is external in this repo's build) and a
 * host without the peer installed can still ship every other variant.
 */
declare function loadRiveRuntime(options?: LoadRiveRuntimeOptions): Promise<RiveRuntimeLike>;

/**
 * `@soulbitsai/avatar-stage/adapters/rive` — the Rive 2D-puppet `StageAdapter`.
 *
 * Importing the entry point registers the `rive` variant with the core
 * (`registerAdapter("rive", …)`); like the sheet entry it is a separate bundle
 * so hosts that never render Rive never download the runtime.
 *
 * ## Dependency shape
 *
 * `@rive-app/canvas-advanced` is a **peer dependency**, never bundled. The
 * adapter reaches it through `loadRiveRuntime()`'s dynamic `import()` inside
 * `mount()` — a host that only ships the sheet/VRM variants never evaluates the
 * runtime — and is written against the structural interfaces in `runtime.ts`
 * (`RiveRuntimeLike`), which tests substitute with a recording fake.
 *
 * ## Transition semantics (summary open question #2 — the Rive answer)
 *
 * **The state machine owns timing.** The adapter applies an expression/stance
 * change as a state-machine input immediately and lets Rive's own blend trees
 * and transitions decide how the pose gets there. There is no adapter-side
 * crossfade, so the stage's `crossfadeMs` is *reported* but not imposed:
 * `getDiagnostics().budget === "state-machine"` (and `RIVE_TRANSITION_BUDGET`).
 * `transition()` therefore reconciles inputs and returns; a manifest author
 * who wants a slow blend authors it in Rive, not in a host constant.
 *
 * ## Per-frame order (viseme-compositing-last)
 *
 *   `update(state, dt)`        expression + stance inputs, activity triggers,
 *                              advance + draw the artboard
 *   `setSpeaking(viseme, amp)` viseme input (or `sil`), written last — the mouth
 *                              wins over the expression pose
 *
 * The adapter never writes a mouth input from `update()`, and `setSpeaking()`
 * never touches the expression/stance inputs.
 *
 * ## Fallbacks (never fatal when the data is merely incomplete)
 *
 *   - unknown expression key  -> the `neutral` mapping, then `defaultState`
 *     (decision #4's one-step rule), then a debug-logged no-op;
 *   - unknown stance key      -> the stance is cleared (no neutral stance);
 *   - absent viseme mapping   -> debug-logged no-op;
 *   - absent activity trigger -> debug-logged no-op;
 *   - missing artboard/SM name at runtime -> the file's first artboard / first
 *     state machine + a debug log (the import gate records the same gap);
 *   - missing mapping input on the state machine -> debug-logged no-op.
 *
 * Hard failures (peer runtime missing, `.riv` fetch/decode failure, a file with
 * no artboard, a renderer error) throw `RiveAdapterError`; from `mount()` the
 * stage turns that into `StageError("mount_failed")` and the host shows its
 * poster/fallback. `destroy()` frees the renderer, state machine, artboard and
 * file reference; it never calls the runtime-wide `cleanup()` (the runtime is
 * shared with any other Rive stage in the same WebView).
 */

/** The adapter-specific transition budget (the state machine owns timing). */
declare const RIVE_TRANSITION_BUDGET: "state-machine";
type RiveTransitionBudget = typeof RIVE_TRANSITION_BUDGET;
/** Error codes `RiveAdapter` raises. */
type RiveAdapterErrorCode = "runtime_unavailable" | "bytes_unavailable" | "bytes_fetch_failed" | "file_load_failed" | "artboard_missing" | "mount_failed" | "render_failed" | "destroyed";
/** Typed adapter error (the stage surfaces `mount()` failures as `mount_failed`). */
declare class RiveAdapterError extends Error {
    readonly code: RiveAdapterErrorCode;
    constructor(code: RiveAdapterErrorCode, message: string, options?: {
        cause?: unknown;
    });
}
/** Minimal fetch shape for `.riv` bytes (injected; mirrors the stage's). */
interface RiveBytesResponse {
    ok: boolean;
    status: number;
    arrayBuffer(): Promise<ArrayBuffer>;
}
/** Injected bytes fetch. */
type RiveBytesFetch = (url: string) => Promise<RiveBytesResponse>;
/** Debug sink. */
type RiveLog = (message: string, detail?: unknown) => void;
/** Variant-owned options hosts pass through `createStage({adapterOptions})`. */
interface RiveAdapterOptions {
    /** Override the lazy peer-runtime loader (tests, or a host that preloads it). */
    runtimeLoader?: RiveRuntimeLoader;
    /** `locateFile` forwarded to the default loader (`rive.wasm` URL resolution). */
    locateFile?: (file: string) => string;
    /** Hand the WASM bytes to the default loader directly (RN WebView path). */
    wasmBinary?: ArrayBuffer;
    /** Fetch for the `.riv` bytes. Defaults to `globalThis.fetch`. */
    fetchBytes?: RiveBytesFetch;
    /** Document used to create a canvas when the target is a container element. */
    document?: Document | null;
    /** Device pixel ratio for a canvas created under a container (default 1). */
    devicePixelRatio?: number;
    /** `Fit` enum member name (default `contain`). */
    fit?: string;
    /** `Alignment` enum member name (default `center`). */
    alignment?: string;
    /** Debug sink. Defaults to `console.debug` when available, else silence. */
    log?: RiveLog;
    /** Uniform random source in `[0, 1]` for the blink scheduler (default `Math.random`). */
    blinkRandom?: () => number;
}
/** Adapter lifecycle status reported by `getDiagnostics()`. */
type RiveAdapterStatus = "idle" | "loading" | "ready" | "degraded" | "no-source" | "failed" | "destroyed";
/** Diagnostics for tests and host debug panels. */
interface RiveAdapterDiagnostics {
    status: RiveAdapterStatus;
    mounted: boolean;
    destroyed: boolean;
    /** Adapter-specific transition budget (`state-machine`). */
    budget: RiveTransitionBudget;
    /** The stage's crossfade budget, reported but not imposed. */
    transitionMs: number;
    manifestId: string | null;
    artboardName: string | null;
    stateMachineName: string | null;
    inputCount: number;
    /** Last resolved expression key (`null` when nothing matched). */
    expressionKey: string | null;
    stanceKey: string | null;
    /** Last viseme written (`sil` for silence). */
    viseme: Viseme | null;
    /** Expression mappings that stepped to neutral/default. */
    fallbacks: number;
    expressionWrites: number;
    stanceWrites: number;
    visemeWrites: number;
    triggerFires: number;
    renderFrames: number;
    /** Current eased view geometry, target and active preset name (0.2.0). */
    view: {
        current: ViewPreset;
        target: ViewPreset;
        name: string | null;
    };
    /** How many `setView` calls were accepted since construction. */
    viewSets: number;
    issues: RiveManifestIssue[];
}
/** The `rive` adapter. Exported so tests can construct it without the registry. */
declare class RiveAdapter implements StageAdapter {
    readonly variant = "rive";
    private readonly log;
    private readonly runtimeLoader;
    private readonly fetchBytes;
    private readonly documentRef;
    private readonly devicePixelRatio;
    private readonly fitName;
    private readonly alignmentName;
    private readonly transitionMs;
    private readonly blinkScheduler;
    private manifest;
    private runtime;
    private runtimePromise;
    private session;
    private canvas;
    /** The canvas this adapter created under a container (removed on destroy). */
    private ownedCanvas;
    private state;
    private bytes;
    private bytesPromise;
    private status;
    private mounted;
    private destroyed;
    private loadToken;
    private appliedExpression;
    private appliedStance;
    private appliedViseme;
    private expressionSignature;
    private stanceSignature;
    private visemeSignature;
    private expressionKey;
    private stanceKey;
    private lastViseme;
    private viewPresets;
    private viewCurrent;
    private viewTarget;
    private viewName;
    private viewTransition;
    private viewSets;
    private lastAmplitude;
    private lastSpeaking;
    private lastListening;
    private lastThinking;
    private readonly logged;
    private fallbacks;
    private expressionWrites;
    private stanceWrites;
    private visemeWrites;
    private triggerFires;
    private renderFrames;
    constructor(createOptions: AdapterCreateOptions, options?: RiveAdapterOptions);
    mount(target: StageMountTarget, state: AvatarStageState): Promise<void>;
    update(state: AvatarStageState, dtMs: number): void;
    /**
     * Blink switch (0.6.0): turns the shared blink scheduler on or off. Off stops
     * the scheduler at once and leaves the face as it is; expression, visemes,
     * stance and idle are untouched.
     */
    setBlink(action: SetBlinkPayload): void;
    /**
     * Render settings (0.7.0) belong to the VRM renderer; a Rive look ignores
     * `render` and answers `setRender` without an error.
     */
    setRender(_action: SetRenderPayload): void;
    /**
     * The mouth channel. Writes the mapped viseme input (or `sil`) — always after
     * `update()` in the stage's frame order, which is what makes the mouth win.
     * `null` viseme maps to the canonical `sil` entry when the manifest declares
     * one, else it releases the previous viseme input.
     */
    setSpeaking(viseme: Viseme | null, amplitude: number): void;
    loadAppearance(manifest: AppearanceManifest): Promise<void>;
    transition(state: AvatarStageState, _options: TransitionOptions): void;
    /**
     * The view transform (0.2.0). A named view resolves against the manifest
     * `views` (defaults `body`/`face` when undeclared); explicit geometry is
     * clamped to scale `[1, 4]` and centre `[0, 1]`. The transform is applied
     * inside the alignment step (`viewFrameForAlign` + the runtime's own
     * `renderer.align`), so the fit math stays the runtime's. Transitions ease
     * out over `durationMs`, advanced by `update()`'s `dtMs`. An identical
     * in-flight target is not restarted.
     */
    setView(view: ViewTarget, options?: ViewApplyOptions): ViewApplyResult;
    /** Fitted geometry for gesture math (CSS px; uses the configured DPR). */
    getViewMetrics(): ViewMetrics | null;
    destroy(): void;
    getDiagnostics(): RiveAdapterDiagnostics;
    private prepareSession;
    private ensureRuntime;
    private ensureBytes;
    private startBytesLoad;
    private readBytes;
    private rebuild;
    private freeSession;
    private applyStateInputs;
    private applyExpressionMapping;
    private applyStanceMapping;
    /**
     * Write one expression/stance mapping. Booleans are written on every applied
     * change (a *re-set*, so a state machine that keys on an input edge sees the
     * write even when the value repeats), numbers get their value, triggers fire.
     */
    private writeMapping;
    private writeVisemeMapping;
    /** Reset a mapping's inputs (boolean -> false, number -> 0, trigger untouched). */
    private releaseMapping;
    private inputKind;
    private fireActivityTriggers;
    private applyActivityTrigger;
    private trackActivity;
    /**
     * The rig's blink trigger input (0.6.0): `triggers.blink` when the manifest
     * declares one, else a trigger input literally named `blink` on the mounted
     * state machine. A rig without that trigger returns null and gets nothing
     * from the stage scheduler.
     */
    private blinkTriggerInput;
    /** Advance the shared blink scheduler and fire the rig trigger on each blink. */
    private advanceBlink;
    private advanceView;
    private renderFrame;
    private canvasFrame;
    private resolveCanvas;
    private resetApplied;
    private logOnce;
    private assertAlive;
}
/** Factory registered with the core (`StageAdapterFactory`). */
declare function createRiveAdapter(createOptions: AdapterCreateOptions): RiveAdapter;
/**
 * Register (or re-register) the `rive` variant. The import side effect below
 * registers once; hosts/tests that reset the registry can call this explicitly.
 */
declare function registerRiveAdapter(options?: RegisterAdapterOptions): void;

export { type LoadRiveRuntimeOptions, RIVE_DEFAULT_STATE, RIVE_TRANSITION_BUDGET, RIVE_VARIANT, type RiveAabb, RiveAdapter, type RiveAdapterDiagnostics, RiveAdapterError, type RiveAdapterErrorCode, type RiveAdapterOptions, type RiveAdapterStatus, type RiveArtboardLike, type RiveBytesFetch, type RiveBytesResponse, type RiveFileLike, type RiveInputLike, type RiveInputMapping, type RiveInputTypes, type RiveLog, type RiveManifest, type RiveManifestIssue, type RiveManifestIssueCode, type RiveManifestValidation, type RiveMappingResolution, type RiveMappingResolutionReason, type RiveRendererLike, type RiveRuntimeFactory, type RiveRuntimeLike, RiveRuntimeLoadError, type RiveRuntimeLoader, type RiveSource, type RiveStateMachineInstanceLike, type RiveTransitionBudget, type RiveTriggerMap, createRiveAdapter, loadRiveRuntime, parseRiveAppearance, parseRiveManifest, registerRiveAdapter, resolveExpressionMapping, resolveStanceMapping, riveExpressionKeys, validateRiveManifest };
