import { A as AvatarStageState, V as Viseme, g as ViewPreset, l as SetGarmentsPayload, S as SetBlinkPayload, b as SetRenderPayload, i as SetPoseProbePayload, P as PoseProbeAngles, k as RenderStyle, j as StageGazeState, m as StageLifeState, c as ViewTarget, d as ViewApplyOptions, e as ViewApplyResult, f as ViewMetrics } from './reducer-DVm1ttBg.cjs';

/**
 * Texture quality, the memory budget and the notice (0.8.0), renderer-free.
 *
 * A VRM's textures are shrunk before they reach the graphics memory: by a
 * level the host chooses (`document.textureQuality`), or automatically from
 * the device budget (`navigator.deviceMemory`, or `textureBudgetBytes` for
 * checks). This module owns the pure parts:
 *
 *   - reading texture sizes from a `.vrm` / `.glb` file (PNG/JPEG/WebP
 *     headers, before anything decodes);
 *   - the estimate (width × height × 4 bytes, plus a third for mips);
 *   - the device budget formula and level choice;
 *   - the `texture_quality` notice shape and the shortage classification.
 *
 * No three.js import here: the core bundle stays renderer-free.
 */
/** The host-selected texture quality, or `auto` for the device budget. */
type TextureQuality = "auto" | "high" | "medium" | "low";
/** All texture quality values, in preference order. */
declare const TEXTURE_QUALITY_VALUES: readonly TextureQuality[];
/** Default when `document.textureQuality` is absent (or invalid). */
declare const DEFAULT_TEXTURE_QUALITY: TextureQuality;
/** Longest-edge caps in pixels for the three named levels. */
declare const TEXTURE_QUALITY_CAPS: {
    readonly high: 2048;
    readonly medium: 1024;
    readonly low: 512;
};
/** The lowest cap the shortage step-down may reach. */
declare const TEXTURE_QUALITY_FLOOR_CAP = 256;
/** Step-down caps, largest to smallest; the last is the floor. */
declare const TEXTURE_QUALITY_CAP_STEPS: readonly number[];
/** Bytes per MiB used by the budget formula (binary megabytes). */
declare const TEXTURE_MIB: number;
/** 128 MiB per GiB of reported device memory. */
declare const TEXTURE_BUDGET_BYTES_PER_GIB: number;
/** Budget floor: 256 MiB. */
declare const TEXTURE_BUDGET_MIN_BYTES: number;
/** Budget ceiling: 768 MiB. */
declare const TEXTURE_BUDGET_MAX_BYTES: number;
/** Budget when the device does not report memory: 384 MiB. */
declare const TEXTURE_BUDGET_DEFAULT_BYTES: number;
/** Why a `texture_quality` notice was emitted. */
type TextureQualityReason = "level" | "auto" | "shortage";
/** The payload of the host-directed `texture_quality` event. */
interface TextureQualityNotice {
    /** The requested/document quality (`auto` stays `auto`). */
    quality: TextureQuality;
    /** The actual longest-edge cap used, in pixels (2048/1024/512/256). */
    cap: number;
    /** How many model textures were shrunk by the cap. */
    shrunk: number;
    /** Estimated texture bytes at `cap` (width × height × 4 plus a third). */
    estimated_bytes: number;
    /** Why the cap was chosen: host level, auto budget, or shortage step-down. */
    reason: TextureQualityReason;
}
/** Stage -> host event emitted after a load when textures were shrunk. */
interface TextureQualityEvent {
    type: "texture_quality";
    payload: TextureQualityNotice;
}
/** Host-directed events the stage may emit (0.8.0: texture_quality). */
type StageHostEvent = TextureQualityEvent;
/** Sink for host-directed stage events. */
type StageHostEventHandler = (event: StageHostEvent) => void;
/** Host event type names (exact wire/API names). */
declare const STAGE_HOST_EVENT_TYPE: {
    readonly TEXTURE_QUALITY: "texture_quality";
};
/** One texture source and its decoded dimensions, read from a model file. */
interface TextureImageInfo {
    /** Texture name (the glTF texture name, else its source name, as three names the Texture). */
    name: string;
    /** Original width in pixels. */
    width: number;
    /** Original height in pixels. */
    height: number;
    /** glTF source index when parsed from a file. */
    imageIndex?: number;
    /** glTF texture index when parsed from a file. */
    textureIndex?: number;
    /** MIME type when known (from the glTF texture source or the header). */
    mimeType?: string;
}
/** A parsed texture-quality setting. */
interface TextureQualityParseResult {
    /** Always a valid quality; `auto` on fallback. */
    quality: TextureQuality;
    /** False when the input was present but not one of the four values. */
    valid: boolean;
    /** Warning text when invalid, for the adapter/user. */
    warning: string | null;
}
/** The result of planning one model's texture decoding. */
interface TextureQualityPlan {
    /** The requested quality (`auto` included). */
    quality: TextureQuality;
    /** Concrete cap in pixels for the chosen level. */
    cap: number;
    /** Number of textures whose longest edge exceeds `cap`. */
    shrunk: number;
    /** Estimated bytes at `cap`. */
    estimatedBytes: number;
    /** Estimated bytes at the original sizes. */
    originalEstimatedBytes: number;
    /** Why the cap was chosen initially (`level` or `auto`). */
    reason: "level" | "auto";
}
/** Is `value` one of the four texture quality values? */
declare function isTextureQuality(value: unknown): value is TextureQuality;
/**
 * Parse `document.textureQuality`. Absent / null is the default `auto` with no
 * warning; an unknown value falls back to `auto` with a warning.
 */
declare function parseTextureQuality(value: unknown): TextureQualityParseResult;
/**
 * Parse an explicit `document.textureBudgetBytes` override. Absent/null means
 * "use the device budget"; an invalid value yields a warning and `null`.
 */
declare function parseTextureBudgetBytes(value: unknown): {
    budgetBytes: number | null;
    valid: boolean;
    warning: string | null;
};
/**
 * The device budget in bytes: 128 MiB per GiB of `navigator.deviceMemory`,
 * clamped to 256..768 MiB, or 384 MiB when the device does not say.
 */
declare function deviceTextureBudgetBytes(navigatorLike?: {
    deviceMemory?: unknown;
} | null): number;
/** Resolve the budget for one load: document override, else the device formula. */
declare function resolveTextureBudgetBytes(documentBudget?: unknown, navigatorLike?: {
    deviceMemory?: unknown;
} | null): {
    budgetBytes: number;
    source: "document" | "device" | "default";
    warning: string | null;
};
/** PNG dimensions from the IHDR header (bytes 16..23). */
declare function pngDimensions(input: ArrayBuffer | ArrayBufferView): {
    width: number;
    height: number;
} | null;
/** Read dimensions from PNG, JPEG, WebP or GIF bytes (no decode). */
declare function imageDimensions(input: ArrayBuffer | ArrayBufferView): {
    width: number;
    height: number;
} | null;
/**
 * Read the texture names and original dimensions from a `.vrm` / `.glb`
 * ArrayBuffer using the glTF JSON chunk and the texture headers (PNG IHDR,
 * JPEG SOF, WebP/GIF), without decoding any texture.
 *
 * Returns one entry per referenced texture source, named as three's
 * `GLTFLoader` names its `Texture`: texture name, else source name, else
 * `texture_<index>`. Unparseable files and unreferenced sources yield `[]`.
 */
declare function parseGlbTextureImages(input: ArrayBuffer | ArrayBufferView): TextureImageInfo[];
/** Dimensions after capping the longest edge; under the cap stays unchanged. */
declare function cappedTextureSize(width: number, height: number, cap: number | null | undefined): {
    width: number;
    height: number;
};
/**
 * Estimated decoded bytes of one texture at `cap`: width × height × 4 bytes
 * (RGBA8), plus a third for mipmaps, rounded up. A texture already under the
 * cap is measured at its own size.
 */
declare function textureMemoryBytes(width: number, height: number, cap?: number | null): number;
/** Estimated total bytes over every texture, optionally at a cap. */
declare function estimateTextureBytes(textures: readonly TextureImageInfo[], cap?: number | null): number;
/** How many textures have a longest edge above `cap`. */
declare function countShrunkTextures(textures: readonly TextureImageInfo[], cap: number): number;
/**
 * Plan the decode for one model: pick a level (`auto`: the highest named level
 * whose capped estimate fits the budget; if none fits, `low`), and report the
 * cap, shrunk count and estimate.
 */
declare function planTextureQuality(textures: readonly TextureImageInfo[], options?: {
    quality?: TextureQuality;
    budgetBytes?: number;
}): TextureQualityPlan;
/** The next lower cap in the step-down chain, or null at the 256 px floor. */
declare function nextTextureCap(cap: number): number | null;
/** Build the `texture_quality` notice payload for a successful load at `cap`. */
declare function buildTextureQualityNotice(textures: readonly TextureImageInfo[], quality: TextureQuality, cap: number, reason: TextureQualityReason): TextureQualityNotice;
/**
 * Whether an error means the graphics memory ran out or the WebGL context was
 * lost (including a wrapped cause, e.g. a decode/model-load failure). Used to
 * decide whether to step down a texture level and reload.
 */
declare function isGraphicsMemoryError(error: unknown): boolean;
/** A text form of an error for logs/messages. */
declare function textureErrorText(error: unknown): string;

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
    /**
     * Texture quality for 3D (VRM) models (0.8.0): `"auto"` (default when
     * omitted), `"high"`, `"medium"` or `"low"`. Read at mount before textures
     * decode; changing it is a re-seed by the host. An unknown value falls back
     * to `"auto"` with a warning.
     */
    textureQuality?: TextureQuality;
    /**
     * Optional texture memory budget in bytes (0.8.0), replacing the device
     * budget. Meant for tests and the emulator (README); ignored when invalid.
     */
    textureBudgetBytes?: number;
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
    /**
     * Host-directed stage event sink (0.8.0): adapters may report notices such
     * as `texture_quality` here; the stage forwards them to `onEvent`.
     */
    emitEvent?: (event: StageHostEvent) => void;
    /**
     * Adapter error sink (0.8.0): asynchronous adapter failures (for example
     * `texture_memory_exhausted`) are reported here; the stage forwards them to
     * `onError`.
     */
    reportError?: (error: unknown) => void;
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
     * Apply render settings to the mounted appearance without a remount (0.7.0):
     * `{ render: RenderSettings | null }`, latest wins. `null` (like `{}` or
     * absent) means the built-in look, which since 0.12.1 follows the model:
     * Anime for a model with toon materials, else Soft. Adapters without
     * rendering settings (Rive, sheet) ignore it and never throw.
     */
    setRender?(action: SetRenderPayload): void;
    /**
     * The pose probe (0.14.0, a test aid for the emulator run): additive
     * rotations in degrees on the humanoid head and hips, smoothed by the rig.
     * Adapters without a 3D rig (Rive, sheet) ignore it and never throw.
     */
    setPoseProbe?(action: SetPoseProbePayload): void;
    /**
     * The applied pose probe in degrees, for the stage's `snapshot().poseProbe`
     * (0.14.0). Adapters that ignore the probe omit it or report zeros.
     */
    getPoseProbe?(): PoseProbeAngles | null;
    /**
     * Effective built-in render style when render settings do not author
     * `style` (0.12.1, D309): `"anime"` when the loaded model has at least one
     * toon material, else `"pbr"`. Adapters that render no styles omit it. The
     * stage mirrors the reported value into `snapshot().builtInStyle`.
     */
    getBuiltInStyle?(): RenderStyle | null;
    /**
     * The applied gaze (0.15.0), for the stage's `snapshot().gaze`: the target
     * kind, the applied yaw/pitch relative to the user in degrees and the head
     * share. Adapters without gaze omit it.
     */
    getGaze?(): StageGazeState | null;
    /**
     * The life-layer report (0.15.0), for the stage's `snapshot().life`: the
     * idle mode. Adapters without a life layer omit it or report `"none"`.
     */
    getLife?(): StageLifeState | null;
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

export { isResolvedLook as $, type AppearanceManifest as A, TRANSITION_BUDGET_RANGE as B, type TextureQualityEvent as C, DuplicateAdapterError as D, type TextureQualityNotice as E, type TextureQualityParseResult as F, type TextureQualityPlan as G, type TransitionBudgetName as H, buildTextureQualityNotice as I, canRenderDocument as J, type KnownStageVariant as K, cappedTextureSize as L, countShrunkTextures as M, deviceTextureBudgetBytes as N, documentForm as O, documentLook as P, documentLookId as Q, type RegisterAdapterOptions as R, type StageAdapter as S, type TransitionOptions as T, documentRenderRefusal as U, estimateTextureBytes as V, getAdapterFactory as W, hasAdapter as X, imageDimensions as Y, isAppearanceDocument as Z, isGraphicsMemoryError as _, type AppearanceDocument as a, isTextureQuality as a0, listAdapterVariants as a1, nextTextureCap as a2, parseAppearanceDocument as a3, parseGlbTextureImages as a4, parseTextureBudgetBytes as a5, parseTextureQuality as a6, planTextureQuality as a7, pngDimensions as a8, registerAdapter as a9, resetAdapterRegistry as aa, resolveTextureBudgetBytes as ab, resolveTransitionMs as ac, textureErrorText as ad, textureMemoryBytes as ae, unregisterAdapter as af, type AdapterCreateOptions as b, type StageMountTarget as c, type TransitionReason as d, type TextureImageInfo as e, type StageHostEvent as f, type TextureQuality as g, type TextureQualityReason as h, type AppearanceAsset as i, type AppearanceDocumentForm as j, DEFAULT_TEXTURE_QUALITY as k, type ResolvedLook as l, STAGE_HOST_EVENT_TYPE as m, STAGE_VARIANTS as n, type StageAdapterFactory as o, type StageHostEventHandler as p, TEXTURE_BUDGET_BYTES_PER_GIB as q, TEXTURE_BUDGET_DEFAULT_BYTES as r, TEXTURE_BUDGET_MAX_BYTES as s, TEXTURE_BUDGET_MIN_BYTES as t, TEXTURE_MIB as u, TEXTURE_QUALITY_CAPS as v, TEXTURE_QUALITY_CAP_STEPS as w, TEXTURE_QUALITY_FLOOR_CAP as x, TEXTURE_QUALITY_VALUES as y, TRANSITION_BUDGETS as z };
