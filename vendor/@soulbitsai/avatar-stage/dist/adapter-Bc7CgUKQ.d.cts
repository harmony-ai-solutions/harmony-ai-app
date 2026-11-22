import { A as AvatarStageState, V as Viseme } from './reducer-NZ80pHVJ.cjs';

/**
 * Adapter registry + the adapter lifecycle contract.
 *
 * One bundle, two hosts: the core never touches host APIs. A variant
 * (`sheet`, `rive`, `vrm`, …) registers a factory here; `createStage()`
 * (see `stage.ts`) instantiates it and feeds it reducer output.
 *
 * ## Composition rules an adapter MUST follow
 *
 *   - `update(state, dtMs)` applies body/stance/expression pose. It MUST NOT
 *     write a mouth/viseme channel.
 *   - `setSpeaking(viseme, amplitude)` writes the mouth. It is always invoked
 *     *after* `update()` for the same frame (viseme-compositing-last).
 *   - `transition(state, {crossfadeMs})` blends pose. `crossfadeMs === 0` means
 *     snap (reduced motion).
 *   - `loadAppearance(manifest)` swaps assets. Unknown manifest fields are
 *     preserved by the core so adapters can own their own schema version.
 */

/** Where an adapter mounts. Desktop passes the stage element, app passes the WebView body. */
type StageMountTarget = HTMLElement | OffscreenCanvas | HTMLCanvasElement;
/** Variant ids the plan reserves. Adapters may register further ids. */
declare const STAGE_VARIANTS: readonly ["sheet", "rive", "vrm", "stream"];
type KnownStageVariant = (typeof STAGE_VARIANTS)[number];
/**
 * One resolved asset of the engine's variant manifest.
 *
 * Mirrors `avatarManifestAssetDTO` (`management/routes_avatar.go`) — the `assets`
 * field the engine's resolved manifest (`GET /api/avatar/library/:id/manifest`)
 * actually emits. `url` is the immutable, id-addressed asset route
 * (`/api/avatar/assets/:id`); `content_sha256` is for dedupe/integrity and never
 * appears in a URL.
 */
interface AppearanceAsset {
    /** Asset id — also the capability token inside `url`. */
    id?: string;
    /** Variant asset kind (`clip`, `still`, `poster`, `riv`, `vrm`, …). */
    kind?: string;
    /** MIME type when the engine probed one. */
    mime?: string;
    width?: number | null;
    height?: number | null;
    /** Duration in ms for timed media (`null`/absent otherwise). */
    duration_ms?: number | null;
    byte_size?: number;
    /** Content hash (dedupe/ETag/integrity), never a URL. */
    content_sha256?: string;
    /** Id-addressed asset URL. */
    url: string;
    poster_url?: string;
    thumb_url?: string;
    /** Meaning is variant-owned (`stacked: true` for the sheet stacked-alpha pass). */
    flags?: Record<string, unknown>;
    usable?: boolean;
    reject_reasons?: string[];
    warnings?: string[];
    /** Forward compatibility for fields a newer engine adds. */
    [key: string]: unknown;
}
/**
 * The appearance manifest handed to an adapter.
 *
 * The core only needs `id` (the appearance binding) and `variant`; everything
 * else is variant-owned. Unknown fields are preserved (`Record<string,
 * unknown>`), so a newer engine can ship fields an older bundle ignores.
 */
interface AppearanceManifest {
    /** Appearance binding id (`CharacterAppearanceSync.id`). */
    id: string;
    /** Variant discriminator, e.g. `"sheet"`. */
    variant: string;
    /** Library item backing the binding. */
    library_item_id?: string;
    label?: string;
    /**
     * Expression key -> variant-native target (Rive input, VRM preset, sheet entry
     * name). Missing keys fall back to the adapter's own defaults.
     */
    expression_map?: Record<string, string>;
    /**
     * Canonical viseme -> variant-native morph/input name. Adapters with no entry
     * use their fallback (e.g. VRM's vowel approximation).
     */
    viseme_map?: Record<string, string>;
    /**
     * Resolved assets of the library item, exactly as the engine emits them (an
     * **array** — `avatarManifestDTO.assets`). Adapters index it by `id` /
     * `content_sha256` to substitute authored asset references with URLs.
     */
    assets?: AppearanceAsset[];
    /** Forward compatibility for variant-specific fields. */
    [key: string]: unknown;
}
/** Why a transition was requested. Adapters may pick different curves per reason. */
type TransitionReason = "expression" | "appearance" | "speaking" | "initial";
/** Transition budget handed to the adapter for one change. */
interface TransitionOptions {
    /**
     * Crossfade budget in ms. `0` = snap to the new pose (reduced motion).
     * Defaults per host: 300 desktop, 180-220 phone, 0 reduced-motion.
     */
    crossfadeMs: number;
    reason: TransitionReason;
}
/** Options the registry passes to a factory. */
interface AdapterCreateOptions {
    /** Mount target, when the host already has one (the stage mounts explicitly otherwise). */
    target?: StageMountTarget | undefined;
    /** Transition budget chosen at stage creation. */
    transitionMs: number;
    /** Host-clock now (ms), injected so adapters stay testable. */
    now: () => number;
    /** Variant-owned options passed through verbatim from `createStage`. */
    options?: Record<string, unknown>;
}
/**
 * The lifecycle contract every variant implements.
 *
 * All members may be synchronous or async; `createStage` awaits the async ones.
 */
interface StageAdapter {
    /** Variant id this adapter renders (must match the registered id). */
    readonly variant: string;
    /** Attach to a host element and render the first frame. */
    mount(target: StageMountTarget, state: AvatarStageState): void | Promise<void>;
    /**
     * Advance the pose/body by `dtMs` and apply `state`. MUST NOT write the mouth
     * channel: `setSpeaking` is called immediately after (compositing-last).
     */
    update(state: AvatarStageState, dtMs: number): void;
    /**
     * Write the mouth for this frame. Called after `update()` on every frame.
     * `viseme === null` means silence (mouth closed / neutral).
     */
    setSpeaking(viseme: Viseme | null, amplitude: number): void;
    /** Swap the rendered appearance. Unknown manifest fields must be ignored. */
    loadAppearance(manifest: AppearanceManifest): void | Promise<void>;
    /** Blend toward `state` over `options.crossfadeMs` (0 = snap). */
    transition(state: AvatarStageState, options: TransitionOptions): void;
    /** Release GPU/media/decoder resources. Must be safe to call twice. */
    destroy(): void;
}
/** Factory signature registered per variant. */
type StageAdapterFactory = (options: AdapterCreateOptions) => StageAdapter;
/** Thrown when a variant is registered twice without `override`. */
declare class DuplicateAdapterError extends Error {
    constructor(variant: string);
}
/** Options for `registerAdapter`. */
interface RegisterAdapterOptions {
    /** Replace an existing registration (hot reload / test isolation). */
    override?: boolean;
}
/**
 * Register a variant factory. Throws `DuplicateAdapterError` unless `override`
 * is set, so a typo cannot silently replace the shipped adapter.
 */
declare function registerAdapter(variant: string, factory: StageAdapterFactory, options?: RegisterAdapterOptions): void;
/** Remove a registration (returns whether one existed). */
declare function unregisterAdapter(variant: string): boolean;
/** Look up a factory. */
declare function getAdapterFactory(variant: string): StageAdapterFactory | undefined;
/** Is a variant registered? */
declare function hasAdapter(variant: string): boolean;
/** All registered variant ids (insertion order). */
declare function listAdapterVariants(): string[];
/** Test-only: drop every registration. */
declare function resetAdapterRegistry(): void;
/**
 * The R4-adopted crossfade budgets. The host picks one at stage creation and
 * passes it as `transitionMs`; the core never guesses the device class.
 */
declare const TRANSITION_BUDGETS: {
    /** Desktop (Wails webview). */
    readonly desktop: 300;
    /** Phone (RN WebView). R4 allows 180-220 ms; 200 is the midpoint. */
    readonly phone: 200;
    /** `prefers-reduced-motion` — snap. */
    readonly reducedMotion: 0;
};
/** The ranges the plan pins, for hosts that tune inside them. */
declare const TRANSITION_BUDGET_RANGE: {
    readonly desktop: {
        readonly min: 300;
        readonly max: 300;
    };
    readonly phone: {
        readonly min: 180;
        readonly max: 220;
    };
    readonly reducedMotion: {
        readonly min: 0;
        readonly max: 0;
    };
};
/** Host class shorthand accepted by `resolveTransitionMs`. */
type TransitionBudgetName = keyof typeof TRANSITION_BUDGETS;
/**
 * Resolve a host class (or an explicit number) to a crossfade budget.
 * An explicit number wins; it is clamped to >= 0 and rounded.
 */
declare function resolveTransitionMs(budget: TransitionBudgetName | number, options?: {
    reducedMotion?: boolean;
}): number;

export { type AppearanceManifest as A, DuplicateAdapterError as D, type KnownStageVariant as K, type RegisterAdapterOptions as R, type StageAdapter as S, type TransitionOptions as T, type AdapterCreateOptions as a, type StageMountTarget as b, type TransitionReason as c, type AppearanceAsset as d, STAGE_VARIANTS as e, type StageAdapterFactory as f, TRANSITION_BUDGETS as g, TRANSITION_BUDGET_RANGE as h, type TransitionBudgetName as i, getAdapterFactory as j, hasAdapter as k, listAdapterVariants as l, resetAdapterRegistry as m, resolveTransitionMs as n, registerAdapter as r, unregisterAdapter as u };
