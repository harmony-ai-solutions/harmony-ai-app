import { c as StageMountTarget, A as AppearanceManifest, S as StageAdapter, b as AdapterCreateOptions, a as AppearanceDocument, T as TransitionOptions, R as RegisterAdapterOptions } from '../../adapter-BkiWQFc-.cjs';
export { D as DuplicateAdapterError } from '../../adapter-BkiWQFc-.cjs';
import { A as AvatarStageState, V as Viseme, b as ViewTarget, c as ViewApplyOptions, d as ViewApplyResult } from '../../reducer-DmikwxcO.cjs';

/**
 * The VRM runtime seam: three.js + `@pixiv/three-vrm` loading and the minimal
 * renderer shell.
 *
 * `three` and `@pixiv/three-vrm` are **adapter-scoped optional peer
 * dependencies**: hosts install them; the core never imports them. This module
 * is the only place that names the packages, and it reaches them through
 * dynamic `import()` inside the default loader / viewport factory, so a host
 * that never renders a VRM appearance never downloads or evaluates them and
 * the `adapters/vrm` entry stays tree-shakeable.
 *
 * The adapter is written against the small **structural** interfaces below —
 * not against three's own types — so tests substitute plain recording fakes
 * with no GL context and no three.js in CI. The shapes mirror three's
 * `Object3D` / `SkinnedMesh` / `Skeleton` / `Bone` and three-vrm's `VRM`.
 *
 * The renderer shell here is deliberately minimal (a WebGL2 renderer, a scene
 * and a camera when the mount target exposes a WebGL2 context); the full
 * renderer, camera/lighting defaults, idle motion and the device-tier presets
 * are the VRM adapter's rendering work (phases 7-1 and 7-2).
 */

/** Minimal scene-node surface (three's `Object3D` / `Mesh` / `SkinnedMesh` / `Bone`). */
interface VrmNodeLike {
    name?: string;
    visible: boolean;
    children?: VrmNodeLike[];
    parent?: VrmNodeLike | null;
    isSkinnedMesh?: boolean;
    isMesh?: boolean;
    skeleton?: VrmSkeletonLike | null;
    bindMatrix?: unknown;
    bind?(skeleton: VrmSkeletonLike, bindMatrix?: unknown): void;
    add?(child: VrmNodeLike): void;
    remove?(child: VrmNodeLike): void;
    traverse?(callback: (node: VrmNodeLike) => void): void;
    updateMatrixWorld?(force?: boolean): void;
}
/** Minimal bone surface (three's `Bone`). */
interface VrmBoneLike {
    name?: string;
    visible?: boolean;
}
/** Minimal skeleton surface (three's `Skeleton`). */
interface VrmSkeletonLike {
    bones: VrmBoneLike[];
}
/** Minimal three-vrm `VRM` surface (the parts this phase touches). */
interface VrmLike {
    scene?: VrmNodeLike;
    update?(deltaSeconds: number): void;
    dispose?(): void;
}
/** Model formats the loader understands. */
type VrmModelFormat = "vrm" | "glb";
/** One loaded model (a VRM look/body or a garment `.glb`). */
interface LoadedVrmModel {
    /** Root node of the loaded model (the VRM scene, or the glTF scene). */
    root: VrmNodeLike;
    /** The three-vrm `VRM` instance when a `.vrm` was loaded (null for a `.glb`). */
    vrm?: VrmLike | null;
    /** Release GPU resources (geometries, materials, textures). */
    dispose?: () => void;
}
/** Loads one model URL. Injected in tests; defaults to three + three-vrm. */
type VrmModelLoader = (url: string, format: VrmModelFormat) => Promise<LoadedVrmModel>;
/**
 * An authenticated bytes fetch for model URLs (the shape the Rive adapter's
 * `fetchBytes` takes): returns the `fetch` `Response` for the URL. A host whose
 * asset route needs a token (e.g. the app's loopback token) passes this so the
 * default loader reads the bytes here and parses them with `parseAsync`
 * instead of letting `GLTFLoader` request the URL itself.
 */
type VrmBytesFetch = (url: string) => Promise<Response>;
/** The minimal renderer shell: draws the current root. */
interface VrmViewport {
    /** Draw one frame of `root` (a no-op when there is nothing to draw). */
    render(root: VrmNodeLike | null, dtSeconds: number): void;
    dispose(): void;
}
/** Creates the renderer shell for a mount target; `null` when the target has no GL. */
type VrmViewportFactory = (target: StageMountTarget) => VrmViewport | null;
/** Debug/warning sink. */
type VrmLog = (message: string, detail?: unknown) => void;
/** Thrown when the three/three-vrm modules cannot be loaded. */
declare class VrmRuntimeLoadError extends Error {
    constructor(message: string, options?: {
        cause?: unknown;
    });
}
/**
 * Load one `.vrm` or `.glb` model with three's GLTFLoader.
 *
 * A `.vrm` registers three-vrm's `VRMLoaderPlugin` on the loader and yields
 * the `VRM` instance (`gltf.userData.vrm`); its `scene` is the root. A garment
 * `.glb` is plain glTF (no VRM plugin) and its `gltf.scene` is the root.
 *
 * When `options.fetchBytes` is given, the model bytes are fetched through it
 * and parsed with `loader.parseAsync(buffer, "")` (asset routes that need an
 * authenticated fetch); a non-ok response throws `VrmRuntimeLoadError` naming
 * the URL and the status. Without it, `loader.loadAsync(url)` is used.
 */
declare function loadVrmModel(url: string, format: VrmModelFormat, options?: {
    fetchBytes?: VrmBytesFetch;
}): Promise<LoadedVrmModel>;
/** The default model loader (three + three-vrm, lazily imported). */
declare const defaultVrmModelLoader: VrmModelLoader;
/**
 * The default renderer shell: a three `WebGLRenderer` when a WebGL2 canvas is
 * available, `null` otherwise (no GL in CI, or a host that renders the scene
 * itself). The mount target may be a canvas (an `HTMLCanvasElement` /
 * `OffscreenCanvas`, used as-is) or a container element: a canvas is created
 * through `target.ownerDocument.createElement("canvas")`, appended to the
 * target and owned by the viewport (sized from the target's `clientWidth`/
 * `clientHeight` × `devicePixelRatio`, fallback 512 × 1), and removed from its
 * parent on `dispose()`. A passed-in canvas is left alone on `dispose()`.
 *
 * The renderer is created lazily on the first non-null root; once it exists,
 * `render(null)` detaches the previous root and draws the empty scene, so a
 * failed or cleared load never leaves a stale frame on the canvas. `render()`
 * follows the canvas's backing-store size: when the canvas's `width`/`height`
 * change, the renderer is re-sized (`setSize(width, height, false)`) and the
 * camera aspect updated, so a host that keeps the backing store in sync with
 * the layout gets a correctly sized picture without a remount.
 *
 * When a root is attached (or the attached root changes), the camera is framed
 * from the root's bounds (`Box3().setFromObject(root)`): the box's full height
 * with a 10 % margin above and below, camera at the box centre's x/y on the
 * +Z side (the models face +Z). An empty box (or one with no height) keeps the
 * current camera. The full camera/lighting/preset work is phase 7-1/7-2.
 */
declare function defaultVrmViewportFactory(target: StageMountTarget): VrmViewport | null;

/**
 * `vrm` variant manifest: the model asset, form S outfit states, and the
 * garment declaration (armature signature, attach mode, `hides`).
 *
 * The authored shapes (stored in the library item's `manifest_json`, §3.8):
 *
 * ```json
 * // a look or body (form R / S)
 * {
 *   "armature": { "bones": ["Hips", "Spine", "…"], "height_m": 1.595, "scale": 1.0 },
 *   "outfit_states": {
 *     "default": { "show": ["Body"], "hide": ["Body_alt"] },
 *     "alt":     { "show": ["Body_alt"], "hide": ["Body"] }
 *   }
 * }
 *
 * // a garment (form B)
 * {
 *   "armature": { "bones": ["Hips", "Spine", "…"], "height_m": 1.595, "scale": 1.0 },
 *   "attach": "skinned",
 *   "hides": ["body_cover_mune", "body_cover_top", "bra_cover_top"]
 * }
 * ```
 *
 * The parser is tolerant like the Rive and sheet parsers: it accepts the
 * engine-resolved look document (`{library_item_id, name, variant, manifest,
 * assets}`), an `AppearanceManifest` wrapper, or the authored object itself;
 * `manifest` may be an object or a JSON string; unknown fields are preserved
 * on `raw`; malformed entries become structured issues rather than failures.
 *
 * The model asset is resolved from the resolved `assets` array: an authored
 * `source`/`url`/`asset_id` reference is substituted with the asset's `url`,
 * else the `model`-kind asset (or a `.vrm`/`.glb` URL) is used.
 *
 * The default state for form S (when the document's `state` is null, and the
 * fallback for an unknown state) is the `"default"` key of `outfit_states`
 * when it exists; when it does not, no state is applied and every node keeps
 * its authored visibility. There is no `defaultState`/`default_state` lookup
 * and no "first declared state" fallback.
 */

/** Variant id this adapter renders. */
declare const VRM_VARIANT = "vrm";
/** One armature signature: the bones a model is skinned to, its height and scale. */
interface ArmatureSignature {
    /** Bone (node) names; a garment's bones must exist on the body. */
    bones: string[];
    /** Rest-pose height in metres, when declared. */
    height_m?: number;
    /** Armature scale, when declared. */
    scale?: number;
}
/** One form S outfit state: the node names to show and hide. */
interface OutfitState {
    /** Node names shown in this state. */
    show: string[];
    /** Node names hidden in this state. */
    hide: string[];
}
/** The resolved model asset of a look, body or garment. */
interface VrmModelSource {
    /** URL to load the model from (id-addressed asset route). */
    url: string;
    /** MIME when the resolved asset carried one. */
    mime: string | null;
    /** The authored reference (asset id / content sha / URL) before substitution. */
    reference: string | null;
    /** `.vrm` (VRM look/body) or `.glb` (garment). */
    format: VrmModelFormat;
}
/** Structured issue codes (never thrown). */
type VrmManifestIssueCode = "not_an_object" | "missing_source" | "malformed_outfit_state" | "malformed_armature" | "malformed_hides" | "malformed_attach";
/** One structured parse/validation note. */
interface VrmManifestIssue {
    code: VrmManifestIssueCode;
    severity: "error" | "warning";
    /** Manifest path, e.g. `outfit_states.plain.show` or `armature`. */
    path: string;
    /** Human-readable explanation. */
    message: string;
}
/** The parsed VRM manifest of one look, body or garment. */
interface VrmManifest {
    /** Appearance binding id, when the document carried one. */
    id: string | null;
    /** Library item id, when the document carried one. */
    libraryItemId: string | null;
    /** Variant discriminator, when the document carried one. */
    variant: string | null;
    /** Form S states, keyed by state; insertion order is the authored order. */
    outfitStates: Map<string, OutfitState>;
    /**
     * State applied when the document's `state` is null (and the unknown-state
     * fallback): the `"default"` key of `outfit_states` when it exists, else
     * `null` (no state applied — every node keeps its authored visibility).
     */
    defaultState: string | null;
    /** The model asset, when one resolved. */
    source: VrmModelSource | null;
    /** The armature signature the look/body declares, when present. */
    armature: ArmatureSignature | null;
    /** Garment attach mode (`"skinned"`), when declared. */
    attach: string | null;
    /** Garment node names hidden while this garment is worn. */
    hides: string[];
    /** Structured parse/validation notes (never thrown). */
    issues: VrmManifestIssue[];
    /** The untouched input document, for diagnostics/forward compatibility. */
    raw: unknown;
}
/** The parsed appearance for the VRM adapter: a document or a single look. */
interface ParsedVrmAppearance {
    form: "r" | "s" | "b";
    stance: string;
    state: string | null;
    /** The look (forms R/S); null in form B. */
    look: VrmManifest | null;
    /** The base body (form B); null in forms R/S. */
    body: VrmManifest | null;
    /** The garments (form B), in document order. */
    garments: VrmManifest[];
    issues: VrmManifestIssue[];
}
/** Options for `parseVrmManifest`. */
interface ParseVrmManifestOptions {
    /** Format used when neither the URL extension nor the asset flags say. */
    formatHint?: VrmModelFormat;
}
/** Parse an armature signature; `null` when absent or malformed. */
declare function parseArmatureSignature(value: unknown): ArmatureSignature | null;
/** Read `fits_body.armature` from a resolved look document, when a host carries it. */
declare function fitsBodyArmature(source: unknown): ArmatureSignature | null;
/**
 * Parse any accepted VRM manifest document (a resolved look, an
 * `AppearanceManifest` wrapper, or the authored object). Never throws;
 * malformed entries are skipped and reported through `issues`.
 */
declare function parseVrmManifest(source: unknown, options?: ParseVrmManifestOptions): VrmManifest;
/**
 * Why the VRM adapter refuses `source`, or `null` when it accepts it: a
 * document whose mounted look is not `vrm` (including a form B document on a
 * non-VRM variant — though only the VRM adapter renders form B), or a legacy
 * look whose `variant` is another adapter's.
 */
declare function vrmAppearanceRefusal(source: unknown): string | null;
/**
 * Parse an appearance-level document (or a legacy single look) for the VRM
 * adapter. Returns `null` when the input is refused (see
 * `vrmAppearanceRefusal`).
 */
declare function parseVrmAppearance(source: unknown): ParsedVrmAppearance | null;
/** Convenience: parse a host `AppearanceManifest` (variant-owned fields included). */
declare function parseVrmAppearanceManifest(manifest: AppearanceManifest): VrmManifest;

/**
 * `@soulbitsai/avatar-stage/adapters/vrm` — the VRM `StageAdapter`, bundle-facing
 * parts (AvatarBundleSpec.md §10, phase 4-1).
 *
 * This phase makes the two VRM forms load and show; expressions, visemes,
 * stances, idle motion and the device-tier performance presets are the VRM
 * adapter's rendering work (phases 7-1 and 7-2).
 *
 * ## What it accepts
 *
 * `loadAppearance` takes the appearance-level document (§10) — a form R/S
 * document (`look` set, `state` null or a form S state key) or a form B
 * document (`look` null, `body` set, `garments` in order) — or, for
 * compatibility, today's resolved look document / `AppearanceManifest` of
 * variant `vrm`. A document whose mounted look is not `vrm` is refused
 * (`VrmAdapterError("unsupported_document")`).
 *
 * ## Forms
 *
 *   - **R / S** — load the `model` asset of `look`. A form S document (or a
 *     look whose manifest declares `outfit_states`) applies
 *     `manifest.outfit_states[state]` — the `show` and `hide` node lists — or
 *     the default state when `state` is null: the `"default"` key when it
 *     exists, else no state is applied and every node keeps its authored
 *     visibility. An unknown state logs a warning and falls back to the
 *     default state. Loading the same look again with
 *     another state re-applies visibility on the loaded model without
 *     reloading it.
 *   - **B** — load the `model` asset of `body`; for each garment document load
 *     its `.glb`, compare the armature signature (the garment's bones must
 *     exist on the body; height and scale within tolerance), then attach the
 *     garment's skinned meshes to the body's skeleton. A mismatch logs a
 *     warning and the garment still attaches. With no garments it is the
 *     undressed outfit. Then every node named in a worn garment's
 *     `manifest.hides` is hidden wherever it sits in the scene (the body or
 *     another garment); a node no worn garment names is shown; a name that
 *     matches no node logs a warning (D272). Removing a garment re-evaluates
 *     the hides, so a node only that garment named is shown again.
 *   - **A clothed outfit is never shown without its garments**: in form B with
 *     garments, if a garment fails to load the body is dropped too and the
 *     load fails — the bare body is never left on screen.
 *
 * ## Dependencies
 *
 * `three` and `@pixiv/three-vrm` are optional peer dependencies, reached only
 * through the dynamic imports in `runtime.ts`; the core stays renderer-free.
 * Tests inject a fake model loader and a fake viewport, so no GL context and
 * no three.js are needed in CI.
 */

/** Error codes `VrmAdapter` raises. */
type VrmAdapterErrorCode = "unsupported_document" | "missing_source" | "model_load_failed" | "garment_load_failed" | "mount_failed" | "destroyed";
/** Typed adapter error (the stage surfaces `loadAppearance`/`mount` failures). */
declare class VrmAdapterError extends Error {
    readonly code: VrmAdapterErrorCode;
    constructor(code: VrmAdapterErrorCode, message: string, options?: {
        cause?: unknown;
    });
}
/** Variant-owned options hosts pass through `createStage({adapterOptions})`. */
interface VrmAdapterOptions {
    /** Override the lazy three/three-vrm model loader (tests, or a host that preloads). */
    loadModel?: VrmModelLoader;
    /**
     * Authenticated bytes fetch for model URLs (the same shape as the Rive
     * adapter's `fetchBytes`). When given and `loadModel` is not, the default
     * loader fetches each model's bytes through it and parses them with
     * `parseAsync` instead of letting `GLTFLoader` request the URL (for asset
     * routes that need a token).
     */
    fetchBytes?: VrmBytesFetch;
    /** Override the renderer shell (tests, or a host that renders the scene itself). */
    createViewport?: VrmViewportFactory;
    /** Debug/warning sink. Defaults to `console.warn` when available, else silence. */
    log?: VrmLog;
}
/** Adapter lifecycle status reported by `getDiagnostics()`. */
type VrmAdapterStatus = "idle" | "loading" | "ready" | "failed" | "destroyed";
/** Diagnostics for tests and host debug panels. */
interface VrmAdapterDiagnostics {
    status: VrmAdapterStatus;
    mounted: boolean;
    destroyed: boolean;
    /** The loaded form (`r`, `s`, `b`), or null before the first load. */
    form: "r" | "s" | "b" | null;
    /** Library item id of the mounted look (the look, or the body in form B). */
    libraryItemId: string | null;
    /** Form S state applied (null for form R/B or a null state). */
    state: string | null;
    /** Garment library item ids currently attached (form B), in order. */
    garmentIds: string[];
    /** Node names hidden by the current form S state or garment `hides`. */
    hiddenNodes: string[];
    /** Warnings logged since construction (armature mismatch, unknown state, missing node). */
    warnings: string[];
    /** Model loads performed since construction (a reused form S look does not reload). */
    modelLoads: number;
    /** Structured manifest issues of the last load. */
    issues: VrmManifestIssue[];
}
/** The `vrm` adapter. Exported so tests can construct it without the registry. */
declare class VrmAdapter implements StageAdapter {
    readonly variant = "vrm";
    private readonly log;
    private readonly loadModel;
    private readonly viewportFactory;
    private session;
    private viewport;
    private mounted;
    private destroyed;
    private status;
    private loadToken;
    private modelLoads;
    private issues;
    private readonly warnings;
    private readonly logged;
    constructor(createOptions: AdapterCreateOptions, options?: VrmAdapterOptions);
    mount(target: StageMountTarget, _state: AvatarStageState): Promise<void>;
    update(_state: AvatarStageState, dtMs: number): void;
    /** Expressions and visemes are phase 7-1: the mouth channel is a no-op here. */
    setSpeaking(_viseme: Viseme | null, _amplitude: number): void;
    loadAppearance(manifest: AppearanceManifest | AppearanceDocument): Promise<void>;
    /** Stances and expression poses are phase 7-1; the state is kept for `update`. */
    transition(_state: AvatarStageState, _options: TransitionOptions): void;
    /**
     * The view transform belongs to the VRM renderer work (phase 7-1): the
     * adapter reports `unsupported` instead of throwing, like the sheet adapter.
     */
    setView(_view: ViewTarget, _options?: ViewApplyOptions): ViewApplyResult;
    destroy(): void;
    /**
     * Remove one worn garment from the current form B scene: detach its root,
     * dispose its model and re-evaluate the `hides` across the remaining scene
     * (a node only the removed garment named is shown again). Returns whether a
     * garment was removed.
     */
    removeGarment(garmentId: string): boolean;
    /** The root node of the currently loaded model (null before the first load). */
    getSceneRoot(): VrmNodeLike | null;
    /** Diagnostics for tests and host debug panels. */
    getDiagnostics(): VrmAdapterDiagnostics;
    private resolveTarget;
    private loadLook;
    private loadFormB;
    private loadModelOrThrow;
    private applyLookVisibility;
    private applyGarmentHides;
    private replaceSession;
    private clearSession;
    private render;
    private recordIssues;
    private warn;
    private assertAlive;
}
/** Factory registered with the core (`StageAdapterFactory`). */
declare function createVrmAdapter(createOptions: AdapterCreateOptions): VrmAdapter;
/**
 * Register (or re-register) the `vrm` variant. The import side effect in
 * `index.ts` registers once; hosts/tests that reset the registry can call this
 * explicitly.
 */
declare function registerVrmAdapter(options?: RegisterAdapterOptions): void;

/**
 * Form B garment attach, armature comparison, node visibility and `hides`
 * (D272, AvatarBundleSpec.md §10).
 *
 * Everything here works on the structural `VrmNodeLike` scene graph, so it is
 * testable with plain recording fakes and no GL context.
 *
 *   - **Armature comparison** — the body's signature and the garment's
 *     signature (the garment manifest's `armature`, or `fits_body.armature`
 *     when the host carries it): the garment's bones must exist on the body
 *     (the body is the superset), and the declared height and scale must be
 *     within tolerance. A mismatch is a warning, not a failure (R29): the
 *     garment still attaches.
 *   - **Attach** — every skinned mesh of the garment is re-bound to the body's
 *     skeleton: its skeleton's bones are replaced, in the garment's own joint
 *     order, with the body's bones of the same name (so the skin indices keep
 *     their meaning and the garment follows the body's animation). The garment
 *     root is added under the body root.
 *   - **`hides`** — a node named in a worn garment's `manifest.hides` is hidden
 *     wherever it sits in the scene (the body or another garment); a node that
 *     no worn garment names is shown; a name that matches no node is reported
 *     as missing (the adapter logs a warning).
 *   - **Form S states** — `show` and `hide` node lists; `hide` wins when a
 *     node appears in both.
 */

/** Height tolerance for the armature signature, in metres (2 cm). */
declare const ARMATURE_HEIGHT_TOLERANCE_M = 0.02;
/** Scale tolerance for the armature signature (1%). */
declare const ARMATURE_SCALE_TOLERANCE = 0.01;
/** Result of comparing a garment's armature with the body's. */
interface ArmatureComparison {
    /** True when the garment fits the body's signature. */
    compatible: boolean;
    /** Human-readable mismatch reasons (empty when compatible). */
    reasons: string[];
}
/**
 * Compare a garment's armature signature with the body's.
 *
 *   - **bones** — every garment bone must exist on the body (the body's bones
 *     are the superset);
 *   - **height_m** — within `ARMATURE_HEIGHT_TOLERANCE_M` when both declare it;
 *   - **scale** — within `ARMATURE_SCALE_TOLERANCE` when both declare it.
 */
declare function compareArmatures(body: ArmatureSignature, garment: ArmatureSignature): ArmatureComparison;
/** Visit `root` and every descendant (three's `traverse` when present, else `children`). */
declare function walkNodes(root: VrmNodeLike, visit: (node: VrmNodeLike) => void): void;
/** The first skeleton found on `root` (a skinned mesh's skeleton), or null. */
declare function findSkeleton(root: VrmNodeLike): VrmSkeletonLike | null;
/** Result of applying a visibility list. */
interface VisibilityResult {
    /** Names that matched at least one node (deduplicated, in request order). */
    matched: string[];
    /** Names that matched no node (deduplicated, in request order). */
    missing: string[];
}
/**
 * Apply a form S outfit state to `root`: `show` names become visible, `hide`
 * names become hidden (`hide` wins when a node is in both lists). Nodes in
 * neither list keep their authored visibility. Names that match no node are
 * returned in `missing` (the adapter logs a warning).
 */
declare function applyOutfitState(root: VrmNodeLike, state: OutfitState): VisibilityResult;
/** Result of applying garment `hides`. */
interface HidesResult {
    /** Names that matched at least one node and are now hidden. */
    hidden: string[];
    /** Names that matched no node. */
    missing: string[];
}
/**
 * Hide every node named in `hides` across `roots`, wherever it sits in the
 * scene (the body or another garment), and show every node no worn garment
 * names. Names that match no node are returned in `missing`.
 */
declare function applyHides(roots: readonly VrmNodeLike[], hides: Iterable<string>): HidesResult;
/** Result of attaching one garment to the body. */
interface GarmentAttachResult {
    /** Skinned meshes found in the garment. */
    skinnedMeshes: number;
    /** Skinned meshes re-bound to the body's skeleton. */
    rebound: number;
    /** Garment bones with no same-named bone on the body (kept as-is). */
    missingBones: number;
    /** True when the garment root was added under the body root. */
    attached: boolean;
}
/**
 * Attach a garment to the body: re-bind every skinned mesh to the body's
 * skeleton and add the garment root under the body root.
 *
 * The garment skeleton's `bones` array is replaced, in the garment's own joint
 * order, with the body's bones of the same name — the skin indices keep their
 * meaning and the garment follows the body's animation. A garment bone with no
 * same-named body bone is kept as-is (the armature comparison already warned).
 */
declare function attachGarment(bodyRoot: VrmNodeLike, garmentRoot: VrmNodeLike, bodySkeleton: VrmSkeletonLike | null): GarmentAttachResult;
/** Detach a garment root from the body root (used when a garment is removed). */
declare function detachGarment(bodyRoot: VrmNodeLike, garmentRoot: VrmNodeLike): boolean;

export { ARMATURE_HEIGHT_TOLERANCE_M, ARMATURE_SCALE_TOLERANCE, type ArmatureComparison, type ArmatureSignature, type GarmentAttachResult, type HidesResult, type LoadedVrmModel, type OutfitState, type ParseVrmManifestOptions, type ParsedVrmAppearance, VRM_VARIANT, type VisibilityResult, VrmAdapter, type VrmAdapterDiagnostics, VrmAdapterError, type VrmAdapterErrorCode, type VrmAdapterOptions, type VrmAdapterStatus, type VrmBoneLike, type VrmBytesFetch, type VrmLike, type VrmLog, type VrmManifest, type VrmManifestIssue, type VrmManifestIssueCode, type VrmModelFormat, type VrmModelLoader, type VrmModelSource, type VrmNodeLike, VrmRuntimeLoadError, type VrmSkeletonLike, type VrmViewport, type VrmViewportFactory, applyHides, applyOutfitState, attachGarment, compareArmatures, createVrmAdapter, defaultVrmModelLoader, defaultVrmViewportFactory, detachGarment, findSkeleton, fitsBodyArmature, loadVrmModel, parseArmatureSignature, parseVrmAppearance, parseVrmAppearanceManifest, parseVrmManifest, registerVrmAdapter, vrmAppearanceRefusal, walkNodes };
