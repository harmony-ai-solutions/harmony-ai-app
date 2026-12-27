import { A as AvatarStageState, V as Viseme, f as ViewPreset, g as SetGarmentsPayload, S as SetBlinkPayload, b as ViewTarget, c as ViewApplyOptions, d as ViewApplyResult, e as ViewMetrics } from './reducer-DHVT-vRF.cjs';

/**
 * The appearance-level document the stage receives (AvatarBundleSpec.md §10).
 *
 * No container key reaches the stage: the host fetches the resolved document
 * of the appearance route and mounts it. The document wraps the existing
 * resolved look document (`avatarManifestDTO` on the engine side) and adds the
 * outfit's form:
 *
 * ```json
 * {
 *   "appearance_id": "<id>", "set_id": "soulbits.draconia.default", "outfit_id": "default", "stance": "seated",
 *   "nsfw": false, "disabled": false,
 *   "look": { "library_item_id": "<id>", "name": "…", "variant": "rive", "manifest": { }, "provenance": { }, "assets": [ ] },
 *   "body": null, "garments": [ ], "garments_off": [ ], "state": null
 * }
 * ```
 *
 * The three forms (§3.7):
 *
 *   - **R** — `look` is one resolved look (a Rive rig, a whole VRM model or a
 *     sheet); `body` is null, `garments` empty, `state` null.
 *   - **S** — `look` is a `vrm` look holding several body meshes and `state`
 *     names the outfit's state inside `manifest.outfit_states`; `state` null
 *     means the adapter's default state.
 *   - **B** — `look` is null, `body` is the base body's resolved look,
 *     `garments` the resolved garment looks that are on and `garments_off` the
 *     resolved garment looks that are off, each in outfit order (both empty
 *     for the undressed outfit); `state` null.
 *
 * The Rive and sheet adapters ignore `body`, `garments`, `garments_off` and
 * `state`; a
 * document with `look` null and `body` set is refused by adapters that cannot
 * render it (`documentRenderRefusal`). This module is renderer-free: it only
 * imports types from `./adapter.js`.
 */

/**
 * One resolved look document — the engine's `avatarManifestDTO`
 * (`{library_item_id, name, variant, manifest, provenance, assets}`), reusing
 * the adapter-facing `AppearanceManifest` / `AppearanceAsset` shapes.
 *
 * `manifest` is the authored `manifest_json` (an object, or a JSON string as
 * `.sba` stores it); `assets` are the resolved assets with id-addressed URLs.
 */
interface ResolvedLook extends Partial<AppearanceManifest> {
    /** Library item id of the look (the engine's `library_item_id`). */
    library_item_id: string;
    /** Display name of the look. */
    name?: string;
    description?: string;
    /** Variant discriminator (`rive`, `vrm`, `sheet`). */
    variant: string;
    /** Authored variant manifest (object or JSON string). */
    manifest?: unknown;
    /** Authored provenance (object or JSON string). */
    provenance?: unknown;
    poster_asset_id?: string | null;
    thumb_asset_id?: string | null;
    /** Resolved assets of the look, exactly as the engine emits them. */
    assets?: AppearanceAsset[];
    [key: string]: unknown;
}
/** Which of the three outfit forms a document describes (§3.7). */
type AppearanceDocumentForm = "r" | "s" | "b";
/**
 * The appearance-level resolved document (§10).
 *
 * `set_id` and `outfit_id` are null only for an appearance row without an
 * outfit row (a development database that predates the format), which resolves
 * as form R from its `library_item_id`.
 */
interface AppearanceDocument {
    /** Appearance binding id (`character_appearances.id`). */
    appearance_id: string;
    /** Manifest set id (`avatar_sets.set_id`), or null for a pre-format row. */
    set_id: string | null;
    /** Manifest outfit id, or null for a pre-format row. */
    outfit_id: string | null;
    /** The stance the document was resolved for ("" for the default look). */
    stance: string;
    nsfw: boolean;
    disabled: boolean;
    /** The resolved look of forms R and S; null in form B. */
    look: ResolvedLook | null;
    /** The base body's resolved look in form B; null in forms R and S. */
    body: ResolvedLook | null;
    /** The resolved garment looks that are on in form B, in outfit order (empty for undressed). */
    garments: ResolvedLook[];
    /** The resolved garment looks that are off in form B, in outfit order (empty otherwise). */
    garments_off: ResolvedLook[];
    /** The outfit's state in form S; null means the adapter's default state. */
    state: string | null;
    /** Forward compatibility for fields a newer engine adds. */
    [key: string]: unknown;
}
/**
 * Is `value` a resolved look document? Requires a non-empty `library_item_id`
 * and `variant`; `assets`, when present, must be an array. Unknown fields are
 * tolerated (forward compatibility).
 */
declare function isResolvedLook(value: unknown): value is ResolvedLook;
/**
 * Parse an appearance-level document. Tolerant of a JSON-string input and of
 * absent optional fields (`set_id`, `outfit_id`, `stance`, `nsfw`, `disabled`,
 * `garments`, `garments_off`, `state`), strict about the shape that makes it
 * renderable:
 *
 *   - `appearance_id` is a non-empty string;
 *   - `look` is a resolved look or null, `body` is a resolved look or null, and
 *     at least one of them is set;
 *   - `garments` and `garments_off` (when present) are arrays of resolved looks;
 *   - `state` (when present) is a string or null.
 *
 * Returns `null` for anything else (including today's resolved look document,
 * which has no `appearance_id`).
 */
declare function parseAppearanceDocument(value: unknown): AppearanceDocument | null;
/** Type guard for `parseAppearanceDocument`. */
declare function isAppearanceDocument(value: unknown): value is AppearanceDocument;
/**
 * The document's form: `s` when a look carries a state, `r` when a look has no
 * state, `b` when `look` is null and `body` is set.
 */
declare function documentForm(doc: AppearanceDocument): AppearanceDocumentForm;
/** The resolved look the document mounts: `look` (forms R/S) or `body` (form B). */
declare function documentLook(doc: AppearanceDocument): ResolvedLook | null;
/**
 * The library item id of the mounted look (`look.library_item_id`, or
 * `body.library_item_id` in form B). This is what the host compares with the
 * mounted look to decide whether a stance change re-seeds the stage.
 */
declare function documentLookId(doc: AppearanceDocument): string | null;
/**
 * Why an adapter of `variant` cannot render `doc`, or `null` when it can.
 *
 *   - A form B document (`look` null, `body` set) is VRM-only: the Rive and
 *     sheet adapters cannot attach garments, so they refuse it.
 *   - Otherwise the mounted look's `variant` must match the adapter's variant
 *     (an empty variant is tolerated — the adapter's own parser reports it).
 */
declare function documentRenderRefusal(doc: AppearanceDocument, variant: string): string | null;
/** Convenience: `documentRenderRefusal(doc, variant) === null`. */
declare function canRenderDocument(doc: AppearanceDocument, variant: string): boolean;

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
    /**
     * Named focus presets for the shared view contract (0.2.0): artboard point
     * to centre on (normalised 0..1 from the top-left) + magnification relative
     * to the whole-artboard fit. Absent = the defaults `body` `{[0.5,0.5], 1}` /
     * `face` `{[0.5,0.22], 2}` (see `resolveViewPresets`).
     */
    views?: Record<string, ViewPreset>;
    /**
     * Optional face/head points a rig generator may emit; used to derive the
     * default `face` view when `views` does not declare one.
     */
    anchors?: Record<string, unknown>;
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
    /**
     * Swap the rendered appearance: the legacy stage manifest, or the engine's
     * appearance document itself (forms R/S/B, §10). Unknown fields must be
     * ignored.
     */
    loadAppearance(manifest: AppearanceManifest | AppearanceDocument): void | Promise<void>;
    /** Blend toward `state` over `options.crossfadeMs` (0 = snap). */
    transition(state: AvatarStageState, options: TransitionOptions): void;
    /**
     * Switch garments of the mounted form B outfit without a remount (0.5.0):
     * a loaded garment shows or hides at once, a garment not yet loaded is
     * loaded and attached, and hidden body nodes follow the garments that are on.
     * Adapters without garment switches (an outfit without garments, forms R/S)
     * ignore it.
     */
    setGarments?(action: SetGarmentsPayload): void;
    /**
     * Turn the adapter's blink scheduler on or off (0.6.0): `{ enabled: boolean }`,
     * default enabled. Disabled stops it at once and leaves the face as it is;
     * expression, visemes, stance and idle are untouched.
     */
    setBlink?(action: SetBlinkPayload): void;
    /**
     * Apply the view transform (0.2.0): a named manifest view (`"face"`,
     * `"body"`, any declared `views` key) or explicit geometry, eased over
     * `options.durationMs` (0/omitted = snap). Every adapter implements this so
     * hosts share one contract; an adapter that cannot transform reports
     * `{ok: false, code: "unsupported", reason}` instead of throwing.
     */
    setView(view: ViewTarget, options: ViewApplyOptions): ViewApplyResult;
    /**
     * Optional: fitted geometry for gesture math (`clip`-space viewport and
     * scale-1 whole-artboard box). Hosts use it to map touch deltas to artboard
     * coordinates; adapters that omit it get the stage-box approximation.
     */
    getViewMetrics?(): ViewMetrics | null;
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

export { type AppearanceManifest as A, unregisterAdapter as B, DuplicateAdapterError as D, type KnownStageVariant as K, type RegisterAdapterOptions as R, type StageAdapter as S, type TransitionOptions as T, type AppearanceDocument as a, type AdapterCreateOptions as b, type StageMountTarget as c, type TransitionReason as d, type AppearanceAsset as e, type AppearanceDocumentForm as f, type ResolvedLook as g, STAGE_VARIANTS as h, type StageAdapterFactory as i, TRANSITION_BUDGETS as j, TRANSITION_BUDGET_RANGE as k, type TransitionBudgetName as l, canRenderDocument as m, documentForm as n, documentLook as o, documentLookId as p, documentRenderRefusal as q, getAdapterFactory as r, hasAdapter as s, isAppearanceDocument as t, isResolvedLook as u, listAdapterVariants as v, parseAppearanceDocument as w, registerAdapter as x, resetAdapterRegistry as y, resolveTransitionMs as z };
