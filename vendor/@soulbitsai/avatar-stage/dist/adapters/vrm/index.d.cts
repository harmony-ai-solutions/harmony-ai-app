import { c as StageMountTarget, A as AppearanceManifest, S as StageAdapter, b as AdapterCreateOptions, e as TextureImageInfo, f as StageHostEvent, a as AppearanceDocument, T as TransitionOptions, g as TextureQuality, h as TextureQualityReason, R as RegisterAdapterOptions } from '../../adapter-CnMn8SLe.cjs';
export { D as DuplicateAdapterError } from '../../adapter-CnMn8SLe.cjs';
import { g as ViewPreset, R as ResolvedRenderSettings, h as RenderSettings, V as Viseme, A as AvatarStageState, S as SetBlinkPayload, b as SetRenderPayload, c as ViewTarget, d as ViewApplyOptions, e as ViewApplyResult, i as SetGarmentsPayload } from '../../reducer-DisYnm3T.cjs';
import * as THREE from 'three';

/**
 * Pure VRM camera framing for the Face / Body view (D295, 0.9.0 follow-up).
 *
 * The runtime owns `Box3`/`Vector3` and the camera; this module only turns a
 * model box (and an optional head-bone world position) plus a view request into
 * the camera position and target. Keeping the math pure makes the Face view
 * deterministic and testable without a GL context.
 */

/** Canonical request passed from the VRM adapter to its viewport. */
type VrmViewRequest = {
    kind: "body";
} | {
    kind: "face";
} | {
    kind: "preset";
    preset: ViewPreset;
};

/** Name of the GLTFLoader plugin that caps texture decoding. */
declare const TEXTURE_CAP_PLUGIN_NAME = "AVATAR_STAGE_TEXTURE_CAP";
/** Minimal glTF parser surface used by the plugin. */
interface GltfTextureParserLike {
    json: {
        images?: Array<{
            name?: unknown;
            mimeType?: unknown;
            uri?: unknown;
            bufferView?: unknown;
            extras?: unknown;
        }>;
        textures?: Array<{
            name?: unknown;
            source?: unknown;
            sampler?: unknown;
        }>;
        samplers?: Array<{
            magFilter?: unknown;
            minFilter?: unknown;
            wrapS?: unknown;
            wrapT?: unknown;
        }>;
    };
    options?: {
        path?: string;
    };
    loadTexture(textureIndex: number): unknown;
    getDependency(type: string, index: number): unknown;
    associations?: {
        set?: (object: unknown, association: unknown) => void;
    };
}
interface TextureCapPluginOptions {
    /** Longest-edge cap in pixels (positive finite number). */
    cap: number;
}
/**
 * Build the GLTFLoader plugin that decodes textures above `cap` straight to
 * the capped dimensions. `THREE` is the live module imported by `runtime.ts`.
 */
declare function createTextureCapPlugin(three: typeof THREE, parser: GltfTextureParserLike, options: TextureCapPluginOptions): {
    name: string;
    loadTexture(textureIndex: number): Promise<THREE.Texture> | null;
};
/** One actual texture size after a model loaded (from the scene's materials). */
interface VrmTextureSize {
    name: string;
    width: number;
    height: number;
}
/**
 * Collect the unique textures on a loaded scene root and their actual decoded
 * dimensions (for diagnostics and the scratch-page proof). Works on the
 * structural node graph and tolerates partial fakes.
 */
declare function collectVrmTextures(root: VrmNodeLike | null | undefined): VrmTextureSize[];

/** Material kinds of VRM meshes. */
type VrmMaterialKind = "skin" | "face" | "hair" | "eyes" | "cloth" | "other";
/** Per-kind outline/shading rules. */
interface VrmMaterialKindRule {
    kind: VrmMaterialKind;
    /** Draw the inverted-hull outline for this kind (opaque meshes only). */
    outline: boolean;
    /** Multiplier on `shading.depth` (thin alpha-cut parts get a lighter shadow). */
    shadeScale: number;
    /** Multiplier on `shading.rim`. */
    rimScale: number;
}
declare const VRM_MATERIAL_RULES: Readonly<Record<VrmMaterialKind, VrmMaterialKindRule>>;
/** Scale used to derive a Toon outline colour from a part's colour. */
declare const TOON_OUTLINE_DERIVE_SCALE = 0.04;
/**
 * Classify one material by its material name and node name (the Anime card
 * naming rules observed in the Draconia VRMs and garment GLBs).
 */
declare function classifyVrmMaterial(materialName?: string | null, nodeName?: string | null): VrmMaterialKind;
type MToonMaterialConstructor = new (parameters?: Record<string, unknown>) => THREE.Material & Record<string, unknown>;
interface SourceMaterial {
    name?: string;
    visible?: boolean;
    color?: THREE.Color;
    map?: THREE.Texture | null;
    normalMap?: THREE.Texture | null;
    normalScale?: THREE.Vector2;
    emissive?: THREE.Color;
    emissiveIntensity?: number;
    emissiveMap?: THREE.Texture | null;
    transparent?: boolean;
    opacity?: number;
    alphaTest?: number;
    depthWrite?: boolean;
    depthTest?: boolean;
    side?: THREE.Side;
    blending?: THREE.Blending;
    vertexColors?: boolean;
    isMToonMaterial?: boolean;
    isOutline?: boolean;
    clone?: () => THREE.Material;
    shadeMultiplyTexture?: THREE.Texture | null;
    shadeColorFactor?: THREE.Color;
    shadingToonyFactor?: number;
    shadingShiftFactor?: number;
    parametricRimColorFactor?: THREE.Color;
    rimLightingMixFactor?: number;
    parametricRimFresnelPowerFactor?: number;
    parametricRimLiftFactor?: number;
    outlineWidthMode?: string;
    outlineWidthFactor?: number;
    outlineColorFactor?: THREE.Color;
    outlineLightingMixFactor?: number;
    uniforms?: Record<string, {
        value: unknown;
    }>;
    fragmentShader?: string;
    needsUpdate?: boolean;
}
/**
 * `shading.softness` 0 (crisp) .. 1 (smooth) mapped to MToon's toony factor.
 * The exponent keeps the default 0.3 edge distinct while 1 stays fully smooth
 * and 0 approaches MToon's crispest legal factor (0.985, not 1.0: MToon's
 * linearstep divides by `1 - factor`).
 */
declare function toonToonyFactor(softness: number): number;
/**
 * The MToon parameters for one original material (Toon style). Pure (no GL, no
 * mutation of `original`): the returned object can be passed to
 * `new MToonMaterial(...)`.
 */
declare function buildToonParameters(original: SourceMaterial, kind: VrmMaterialKind, settings: ResolvedRenderSettings, THREE: typeof THREE): Record<string, unknown>;
/**
 * The glTF-core PBR parameters for an MToon material (Soft style on a file
 * that carries `VRMC_materials_mtoon`, 0.9.0). Pure: no mutation of original.
 */
declare function buildPbrParameters(original: SourceMaterial, THREE: typeof THREE): Record<string, unknown>;
interface VrmRenderResolution {
    width: number;
    height: number;
}
interface VrmRenderApplierOptions {
    /** Warning sink (Anime fallback). Defaults to console.warn. */
    warn?: (message: string) => void;
}
/** Apply Soft/Toon/Anime materials and the outline to a live VRM root. */
declare class VrmRenderApplier {
    private readonly three;
    private readonly mtoonCtor;
    private readonly outline;
    private readonly warn;
    private readonly warnedRoots;
    private readonly entries;
    private root;
    constructor(three: typeof THREE, mtoonCtor: MToonMaterialConstructor | null, options?: VrmRenderApplierOptions);
    /** Current number of attached outline meshes (diagnostics/tests). */
    get outlineCount(): number;
    setResolution(width: number, height: number): void;
    /**
     * Apply resolved settings to `root`. Soft restores originals (or builds PBR
     * from MToon core properties); Toon converts every mesh (garments included
     * when attached under the root) and adds stage outlines; Anime uses the
     * file's MToon materials as authored and falls back to Toon if none exist.
     */
    apply(root: THREE.Object3D | null, settings: ResolvedRenderSettings, resolution: VrmRenderResolution): void;
    /** Restore every mesh's original material and remove all outlines. */
    clear(): void;
    dispose(): void;
    private collectMeshes;
    private isOutlineEligible;
    private meshKind;
    private clearEntryOutline;
    private attachEntryOutline;
    private assignDerived;
    private derivePbr;
    private makePbr;
    private deriveToon;
    private deriveAnime;
    private convertOne;
    private convertMToonAnime;
    private applyAnimeOutline;
    private restoreAll;
    private restoreEntry;
    private disposeMaterial;
}

/** Canvas pixels of outline at `outline.width = 1`. */
declare const OUTLINE_PIXELS_PER_WIDTH = 5;
/** Outline width in pixels for the table's 0..1 width. */
declare function outlinePixelWidth(width: number): number;
interface VrmOutlineOptions {
    /** Outline colour, `#rrggbb`. */
    color: string;
    /** Canvas pixels (from `outlinePixelWidth`). */
    pixelWidth: number;
    /** 0..1 outline opacity; omitted is 1. */
    density?: number;
    /** Optional per-mesh colour resolver (0.9.0: model/part outline colour). */
    colorFor?: (mesh: THREE.Mesh) => string | undefined;
}
/** The manager of outline meshes for one attached root. */
declare class VrmOutlineManager {
    private readonly three;
    private entries;
    private materials;
    private resolutionUniform;
    private resolutionWidth;
    private resolutionHeight;
    constructor(three: typeof THREE);
    /** Number of outline meshes currently attached (for diagnostics/tests). */
    get count(): number;
    setResolution(width: number, height: number): void;
    /**
     * Rebuild outlines under `root`: one child per eligible mesh. Clears any
     * previous outlines first; with `pixelWidth <= 0` or `density <= 0` only
     * clears. Meshes may resolve distinct model colours (0.9.0).
     */
    apply(root: THREE.Object3D | null, options: VrmOutlineOptions, eligible: (mesh: THREE.Mesh) => boolean): void;
    /** Remove every outline mesh and dispose its material (geometry is shared). */
    clear(): void;
    dispose(): void;
    private createOutlineMesh;
}
/**
 * Create an overlay mesh that shares `mesh`'s geometry, skeleton, bind matrix
 * and morph targets, marked as an outline so material/outline traversals skip
 * it. Outlines never cast or receive shadows.
 */
declare function createHullMesh(three: typeof THREE, mesh: THREE.Mesh, material: THREE.Material): THREE.Mesh | null;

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

/** Cast-shadow map edge in pixels (1024 × 1024). */
declare const VRM_SHADOW_MAP_SIZE = 1024;
/** Depth bias in the shadow pass (tuned against face acne). */
declare const VRM_SHADOW_BIAS = -0.0005;
/** Normal bias in world units in the shadow pass (tuned against face acne). */
declare const VRM_SHADOW_NORMAL_BIAS = 0.02;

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
/** Minimal bone node surface (three-vrm's normalized humanoid bone node). */
interface VrmBoneNodeLike {
    name?: string;
    quaternion?: {
        set?(x: number, y: number, z: number, w: number): void;
    };
    position?: {
        x?: number;
        y?: number;
        z?: number;
    };
    matrixWorld?: {
        elements?: ArrayLike<number>;
    };
    getWorldPosition?(target: unknown): unknown;
    updateWorldMatrix?(updateParents?: boolean, updateChildren?: boolean): void;
}
/** Minimal three-vrm humanoid surface (normalized and raw bones). */
interface VrmHumanoidLike {
    getNormalizedBoneNode?(name: string): VrmBoneNodeLike | null | undefined;
    getRawBoneNode?(name: string): VrmBoneNodeLike | null | undefined;
}
/** Minimal three-vrm expression manager surface. */
interface VrmExpressionManagerLike {
    getExpression?(name: string): unknown;
    setValue?(name: string, weight: number): void;
}
/** Minimal three-vrm `VRM` surface (the parts this adapter touches). */
interface VrmLike {
    scene?: VrmNodeLike;
    humanoid?: VrmHumanoidLike | null;
    expressionManager?: VrmExpressionManagerLike | null;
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
    /** Actual decoded texture sizes after loading (0.8.0), when collected. */
    textures?: VrmTextureSize[];
    /** Release GPU resources (geometries, materials, textures). */
    dispose?: () => void;
}
/** Per-load options passed to a model loader (0.8.0: texture cap + bytes). */
interface VrmModelLoadOptions {
    /** Longest-edge texture cap in pixels; omitted = no cap. */
    textureCap?: number;
    /** Model bytes already fetched by the adapter's texture pre-scan. */
    buffer?: ArrayBuffer;
    /** Authenticated bytes fetch, when the default loader should fetch itself. */
    fetchBytes?: VrmBytesFetch;
}
/** Loads one model URL. Injected in tests; defaults to three + three-vrm. */
type VrmModelLoader = (url: string, format: VrmModelFormat, options?: VrmModelLoadOptions) => Promise<LoadedVrmModel>;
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
    /**
     * Draw one frame of `root` (a no-op when there is nothing to draw). The
     * optional `headBone` is the loaded VRM's humanoid head bone (D295, 0.9.0):
     * used by the Face view when present; models without one keep the box-based
     * fallback framing.
     */
    render(root: VrmNodeLike | null, dtSeconds: number, headBone?: VrmBoneNodeLike | null): void;
    /**
     * Apply resolved render settings without a remount (0.7.0). Optional: a
     * host-provided viewport that draws the scene itself may ignore it.
     */
    setRender?(settings: ResolvedRenderSettings): void;
    /**
     * Frame a view (D295, 0.9.0): `body`, `face`, or explicit geometry. Optional:
     * a host-provided viewport that draws the scene itself may ignore it.
     */
    setView?(view: VrmViewRequest | string | {
        center: [number, number];
        scale: number;
    } | null, options?: {
        durationMs?: number;
    }): void;
    /**
     * Register the graphics-memory shortage handler (0.8.0): called on a lost
     * WebGL context or an out-of-memory error from the graphics interface. The
     * adapter steps down a texture level and reloads. Optional on host-provided
     * viewports.
     */
    onGraphicsMemoryError?(handler: (error: unknown) => void): void;
    /**
     * Register the adapter's warning sink (0.9.0): render-style warnings such as
     * the Anime fallback are forwarded to it. Optional on host viewports.
     */
    onWarning?(handler: (message: string) => void): void;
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
 * Every model registers three-vrm's `VRMLoaderPlugin` on the loader: a `.vrm`
 * yields the `VRM` instance (`gltf.userData.vrm`) and its `scene` is the root;
 * a garment `.glb` stays plain glTF (no `gltf.userData.vrm`) and its
 * `gltf.scene` is the root, but its `VRMC_materials_mtoon` materials are
 * applied by three-vrm's MToon material loader (0.9.0). A garment GLB
 * therefore needs no `extras` conversion in the stage.
 *
 * When `options.fetchBytes` is given, the model bytes are fetched through it
 * and parsed with `loader.parseAsync(buffer, "")` (asset routes that need an
 * authenticated fetch); a non-ok response throws `VrmRuntimeLoadError` naming
 * the URL and the status. Without it, `loader.loadAsync(url)` is used.
 */
declare function loadVrmModel(url: string, format: VrmModelFormat, options?: {
    fetchBytes?: VrmBytesFetch;
    buffer?: ArrayBuffer;
    textureCap?: number;
}): Promise<LoadedVrmModel>;
/** The default model loader (three + three-vrm, lazily imported). */
declare const defaultVrmModelLoader: VrmModelLoader;
/** A fitted orthographic directional shadow camera. */
interface DirectionalShadowCameraFit {
    left: number;
    right: number;
    top: number;
    bottom: number;
    near: number;
    far: number;
}
/**
 * Fit the directional shadow's orthographic frustum to the avatar bounds
 * while the shadow camera looks from `lightPosition` toward the origin (three
 * positions the shadow camera at the light and aims it at the light target).
 * The frustum is widened by the box centre's offset from that axis so the
 * whole avatar lies inside it at any light direction or height.
 */
declare function fitDirectionalShadowCamera(lightPosition: readonly [number, number, number], bounds: {
    min: [number, number, number];
    max: [number, number, number];
} | null): DirectionalShadowCameraFit;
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
type VrmManifestIssueCode = "not_an_object" | "missing_source" | "malformed_outfit_state" | "malformed_armature" | "malformed_hides" | "malformed_attach" | "malformed_render";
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
    /**
     * Authored render settings (`manifest.render`, 0.7.0): the body's in form B,
     * the look's own in forms R/S. `null` when absent (or null); invalid fields
     * are dropped with `malformed_render` issues.
     */
    render: RenderSettings | null;
    /** Structured parse/validation notes (never thrown). */
    issues: VrmManifestIssue[];
    /** The untouched input document, for diagnostics/forward compatibility. */
    raw: unknown;
}
/** The parsed appearance for the VRM adapter: a document or a single look. */
interface ParsedVrmAppearance {
    form: "r" | "s" | "b";
    /** The appearance binding id, when the document carried one. */
    appearanceId: string | null;
    stance: string;
    state: string | null;
    /** The look (forms R/S); null in form B. */
    look: VrmManifest | null;
    /** The base body (form B); null in forms R/S. */
    body: VrmManifest | null;
    /** The garments that are on (form B), in document order. */
    garments: VrmManifest[];
    /** The garments that are off (form B), in document order. */
    garmentsOff: VrmManifest[];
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
 * The VRM motion rig (phase 7-1, first slice): relaxed standing rest pose,
 * additive idle motion, blinking, expression presets and lip-sync visemes.
 *
 * The rig is written against the small structural surfaces in `runtime.ts`
 * (`VrmHumanoidLike`, `VrmExpressionManagerLike`, `VrmBoneNodeLike`) and never
 * imports `three` or `@pixiv/three-vrm`: the adapter passes the loaded VRM's
 * `humanoid` / `expressionManager` and tests pass recording fakes.
 *
 * ## Channels
 *
 *   - **Rest pose + idle** — written to the normalized bones every `update()`.
 *     Rotations are relative to the normalized bind pose (identity); the model
 *     faces +Z and its left is +X. Per bone the final rotation is
 *     `rest × idle1 × idle2 × …` (idle applied after rest). `idle: false`
 *     disables the idle layer (rest pose only).
 *   - **Expression (pose channel)** — only the five emotion presets
 *     (`happy`, `angry`, `sad`, `relaxed`, `surprised`) and a manifest
 *     `expression_map` target are ever written. The engine's core names
 *     (`joy`, `sadness`, …) resolve through `VRM_EMOTION_ALIASES` after
 *     `expression_map` and before the plain preset name. Written in `update()`,
 *     scaled by the mouth-wins factor.
 *   - **Blink** — `setValue('blink', w)`, written in `update()`; the timing
 *     comes from the shared `BlinkScheduler` (`src/blink.ts`, 0.6.0): close
 *     80 ms, hold 70 ms, open 170 ms, varied intervals and occasional double
 *     blinks; skipped when the model has no `blink` expression.
 *   - **Mouth (viseme channel)** — only the five VRM 1.0 viseme presets
 *     (`aa`, `ih`, `ou`, `ee`, `oh`) and a manifest `viseme_map` target are
 *     ever written. `sil` with no manifest mapping is silence (all viseme
 *     weights → 0), whatever the amplitude. Written in `setSpeaking()`, which
 *     never writes an emotion or blink preset; `update()` never writes a
 *     viseme preset.
 *
 * ## Mouth wins
 *
 * Where the rig sums morph weights, an open mouth would add to the emotion
 * weight. The emotion weight actually applied is therefore scaled by
 * `1 - 0.5 × mouthWeight`, where `mouthWeight` is the largest viseme weight
 * currently applied (from the previous `setSpeaking()`).
 */

/** Rotation axes used by the pose tables. */
type VrmRotationAxis = "x" | "y" | "z";
/** One rest-pose rotation: a bone, an axis and degrees relative to the bind pose. */
interface VrmRestPoseEntry {
    /** Normalized humanoid bone name (camelCase, e.g. `leftUpperArm`). */
    bone: string;
    axis: VrmRotationAxis;
    degrees: number;
}
/** One idle-motion oscillation: peak amplitude in degrees around an axis. */
interface VrmIdleMotionEntry {
    /**
     * Candidate bone names; the first one the model has is used. Lets breathing
     * target `upperChest` with `chest` / `spine` fallbacks.
     */
    bones: readonly string[];
    axis: VrmRotationAxis;
    /** Peak amplitude in degrees. */
    amplitudeDeg: number;
    frequencyHz: number;
    /** `-1` puts the oscillation in opposite phase (default `+1`). */
    sign?: 1 | -1;
}
/** Options for `VrmMotionRig` (the adapter forwards `VrmAdapterOptions.motion`). */
interface VrmMotionOptions {
    /** Idle layer enabled (default `true`); `false` writes the rest pose only. */
    idle?: boolean;
    /** Random source for blink scheduling (default `Math.random`). */
    random?: () => number;
    /** Expression key -> variant-native expression name from the loaded manifest. */
    expressionMap?: Record<string, string>;
    /** Canonical viseme -> variant-native expression name from the loaded manifest. */
    visemeMap?: Record<string, string>;
}
/** Motion diagnostics reported by `VrmAdapter.getDiagnostics().motion`. */
interface VrmMotionDiagnostics {
    /** At least one rest-pose bone was bound and is being posed. */
    restPose: boolean;
    /** Active expression preset, or `"neutral"` when none is active. */
    expression: string;
    /** The model has a `blink` expression and is being blinked. */
    blink: boolean;
}
/** The five VRM 1.0 emotion presets this channel may write. */
declare const VRM_EMOTION_PRESETS: readonly ["happy", "angry", "sad", "relaxed", "surprised"];
/**
 * Default aliases from the engine's core expression vocabulary (Ekman8 plus
 * neutral) to the VRM 1.0 emotion presets. `disgust` -> `angry` and
 * `fear` -> `surprised` are approximations; `anticipation` and `neutral` have
 * no preset (`null`). A manifest `expression_map` entry always wins, and an
 * alias resolves only when its target expression exists on the model.
 */
declare const VRM_EMOTION_ALIASES: Readonly<Record<string, (typeof VRM_EMOTION_PRESETS)[number] | null>>;
/**
 * The relaxed standing rest pose (degrees around the given axis, relative to
 * the normalized bind pose). The model faces +Z and its left is +X:
 *   - upper arms about Z by -66 (left) / +66 (right) bring them down beside
 *     the hips;
 *   - lower arms about Y by -14 (left) / +14 (right) bend the elbows forward;
 *   - shoulders about Z by -3 / +3;
 *   - finger proximal bones about Z by -14 / +14 and intermediate bones by
 *     -18 / +18; thumbs are left untouched.
 * A bone the model does not have is skipped silently.
 */
declare const VRM_REST_POSE: readonly VrmRestPoseEntry[];
/**
 * Additive idle motion (degrees / Hz). Applied after the rest pose; the same
 * elapsed time always gives the same quaternions.
 */
declare const VRM_IDLE_MOTION: readonly VrmIdleMotionEntry[];
/**
 * A model's motion rig: owns the rest pose, idle layer, blink timer, emotion
 * channel and viseme channel for one loaded VRM.
 */
declare class VrmMotionRig {
    private readonly expressionManager;
    private readonly expressionMap;
    private readonly visemeMap;
    private readonly tracks;
    private readonly hasRestPose;
    private readonly emotionNames;
    private readonly emotionAvailable;
    private readonly emotionCurrent;
    private readonly emotionTarget;
    private readonly emotionIndex;
    private readonly visemeNames;
    private readonly visemeAvailable;
    private readonly visemeCurrent;
    private readonly visemeIndex;
    private readonly hasBlink;
    private readonly blinkScheduler;
    private readonly envelopeOptions;
    private elapsedSeconds;
    private lastDtMs;
    private mouthWeight;
    private expressionKey;
    private activeExpressionPreset;
    private expressionCrossfadeMs;
    private blinkWeight;
    constructor(vrm: VrmLike | null | undefined, options?: VrmMotionOptions);
    /**
     * Advance the rig by `dtMs`: write the rest + idle pose to the normalized
     * bones, smooth and apply the expression weights (scaled by mouth weight),
     * and advance/write the blink weight. Never writes a viseme preset.
     */
    update(dtMs: number): void;
    /**
     * Turn the shared blink scheduler on or off (0.6.0). Disabling stops the
     * schedule at once and leaves the face as it is (no blink weight).
     */
    setBlinkEnabled(enabled: boolean): void;
    /**
     * Pose channel: blend toward the preset for `key` within `crossfadeMs`
     * (`<= 0` snaps). The preset is `expression_map[key]` when it names an
     * existing expression, else the alias in `VRM_EMOTION_ALIASES[key]` when it
     * exists on the model, else `key` itself when it is one of the five emotion
     * presets; `neutral` and every other key mean no preset (all weights → 0).
     */
    setExpression(key: string, crossfadeMs: number): void;
    /**
     * Mouth channel: drive `viseme` at `amplitude` (clamped 0..1) with ~40 ms
     * attack / ~120 ms release smoothing; `viseme === null` closes every viseme.
     * The preset is `viseme_map[viseme]` when it names an existing expression,
     * else the core's `toVrm1Preset(viseme)`. `sil` with no manifest mapping is
     * silence (every viseme weight → 0) regardless of amplitude. Never writes an
     * emotion preset.
     */
    setSpeaking(viseme: Viseme | null, amplitude: number): void;
    /** Elapsed rig time in seconds (accumulated from `update()`'s `dtMs`). */
    getElapsedSeconds(): number;
    /** The last requested expression key (`"neutral"` initially). */
    getExpressionKey(): string;
    /** The active expression preset, or `null` when no emotion preset applies. */
    getExpressionPreset(): string | null;
    /** The largest viseme weight currently applied (0..1). */
    getMouthWeight(): number;
    /** The current blink weight (0..1). */
    getBlinkWeight(): number;
    /** Motion diagnostics for the adapter's `getDiagnostics().motion`. */
    getDiagnostics(): VrmMotionDiagnostics;
    private hasExpression;
    private findEmotionIndex;
    private findVisemeIndex;
    private resolveExpressionTarget;
    private resolveVisemeTarget;
    private updateBlink;
    private applyExpressionAndBlink;
}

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
type VrmAdapterErrorCode = "unsupported_document" | "missing_source" | "model_load_failed" | "garment_load_failed" | "mount_failed" | "texture_memory_exhausted" | "destroyed";
/** Typed adapter error (the stage surfaces `loadAppearance`/`mount` failures). */
declare class VrmAdapterError extends Error {
    readonly code: VrmAdapterErrorCode;
    constructor(code: VrmAdapterErrorCode, message: string, options?: {
        cause?: unknown;
    });
}
/** Pre-scan of one model file's texture dimensions (tests / custom loaders). */
type VrmModelInspector = (url: string, format: VrmModelFormat) => Promise<readonly TextureImageInfo[]>;
/** Texture-quality diagnostics reported by `getDiagnostics().textureQuality`. */
interface VrmTextureQualityDiagnostics {
    /** The requested/document quality (`auto` stays `auto`). */
    quality: TextureQuality;
    /** The actual longest-edge cap used. */
    cap: number;
    /** Number of textures whose longest edge exceeds `cap`. */
    shrunk: number;
    /** Estimated bytes at `cap`. */
    estimatedBytes: number;
    /** Estimated bytes at the original dimensions. */
    originalEstimatedBytes: number;
    /** The resolved budget in bytes (document override or device formula). */
    budgetBytes: number;
    /** Why the cap was chosen (`level`, `auto`, or `shortage`). */
    reason: TextureQualityReason;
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
    /**
     * Optional texture-size pre-scan for custom/injected model loaders (0.8.0).
     * The default loader pre-scans the `.vrm`/`.glb` bytes itself.
     */
    inspectModel?: VrmModelInspector;
    /** Host-directed stage events (0.8.0): `texture_quality` notices. */
    onEvent?: (event: StageHostEvent) => void;
    /** Async adapter error sink (0.8.0): `texture_memory_exhausted`. */
    onError?: (error: unknown) => void;
    /** Override the renderer shell (tests, or a host that renders the scene itself). */
    createViewport?: VrmViewportFactory;
    /** Debug/warning sink. Defaults to `console.warn` when available, else silence. */
    log?: VrmLog;
    /**
     * Motion rig options: idle layer on/off (default on) and the random source
     * used for blink scheduling (default `Math.random`).
     */
    motion?: VrmMotionOptions;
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
    /** Garment library item ids attached (form B), on and off, in order. */
    garmentIds: string[];
    /** Garment library item ids currently on (visible) in form B, in order. */
    garmentsOn: string[];
    /** Garment library item ids currently off (attached but hidden) in form B, in order. */
    garmentsOff: string[];
    /** Node names hidden by the current form S state or garment `hides`. */
    hiddenNodes: string[];
    /** Warnings logged since construction (armature mismatch, unknown state, missing node). */
    warnings: string[];
    /** Model loads performed since construction (a reused form S look does not reload). */
    modelLoads: number;
    /** Structured manifest issues of the last load. */
    issues: VrmManifestIssue[];
    /** Motion rig diagnostics (rest pose, active expression, blink). */
    motion: VrmMotionDiagnostics;
    /** Current resolved render settings (0.7.0; defaults are Soft / today's look). */
    render: ResolvedRenderSettings;
    /** Texture quality plan of the loaded model (0.8.0), or null before a load. */
    textureQuality: VrmTextureQualityDiagnostics | null;
}
/** The `vrm` adapter. Exported so tests can construct it without the registry. */
declare class VrmAdapter implements StageAdapter {
    readonly variant = "vrm";
    private readonly log;
    private readonly loadModel;
    private readonly usingDefaultLoader;
    private readonly fetchBytes;
    private readonly inspectModel;
    private readonly emitHostEvent;
    private readonly reportAdapterError;
    private readonly viewportFactory;
    private readonly motion;
    /** The stage's transition budget (ms): the crossfade used when no transition was requested. */
    private readonly transitionMs;
    /** The last crossfade budget passed to `transition()` (initially the stage budget). */
    private lastCrossfadeMs;
    /** Blink switch (0.6.0): default on; applied to every rig the adapter creates. */
    private blinkEnabled;
    /** Current resolved render settings (0.7.0); defaults are Soft / today's look. */
    private renderSettings;
    /** Current camera view request (D295, 0.9.0); kept across garment/stance changes. */
    private viewRequest;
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
    /** Texture quality context of the mounted/last load (0.8.0). */
    private textureContext;
    /** Actual cap of the currently ready model (longest edge, px). */
    private textureCap;
    /** Why the current cap was chosen (level / auto / shortage). */
    private textureReason;
    private retryingTextureShortage;
    constructor(createOptions: AdapterCreateOptions, options?: VrmAdapterOptions);
    mount(target: StageMountTarget, _state: AvatarStageState): Promise<void>;
    update(state: AvatarStageState, dtMs: number): void;
    /** Mouth (viseme) channel: applied by the rig; never writes an emotion preset. */
    setSpeaking(viseme: Viseme | null, amplitude: number): void;
    loadAppearance(manifest: AppearanceManifest | AppearanceDocument): Promise<void>;
    /** Pose channel: blend the rig toward the state's expression key. */
    transition(state: AvatarStageState, options: TransitionOptions): void;
    /**
     * Blink switch (0.6.0): turns the shared blink scheduler on or off. Off stops
     * the scheduler at once and leaves the face as it is (no blink weight).
     * Expression, visemes, stance and idle are untouched.
     */
    setBlink(action: SetBlinkPayload): void;
    /**
     * Apply render settings without a remount (0.7.0): `{ render }` latest wins,
     * `null` (like `{}`) returns to the built-in Soft look. Invalid fields are
     * dropped with a warning and the rest applies; garments and the live root
     * receive the style immediately.
     */
    setRender(action: SetRenderPayload): void;
    /**
     * Answer the core view selection (D295, 0.9.0): `face` frames the head and
     * shoulders (head ~60 % of the view height, upper part, centred); `body`,
     * `null` or an empty name restore today's full-model 10 %-margin framing;
     * other named manifest views use their geometry when it validates. An
     * unknown or malformed view changes nothing and warns once (the deduped log
     * keeps repeated identical unknowns to one warning).
     */
    setView(view: ViewTarget | null, options?: ViewApplyOptions): ViewApplyResult;
    destroy(): void;
    /**
     * Remove one worn garment from the current form B scene: detach its root,
     * dispose its model and re-evaluate the `hides` across the remaining scene
     * (a node only the removed garment named is shown again). Returns whether a
     * garment was removed.
     */
    removeGarment(garmentId: string): boolean;
    /**
     * Switch garments of the mounted form B outfit without a remount (0.5.0):
     * a loaded garment becomes visible when its id is in `garments` and hidden
     * otherwise, the hidden nodes are recomputed from the on garments' `hides`
     * alone, and the off garments' own meshes are hidden (the off garments stay
     * attached to the body skeleton). Unknown ids and an action for a different
     * appearance are ignored with a warning; forms R and S are a no-op.
     * Expression, visemes, blink and idle motion are never touched.
     */
    setGarments(action: SetGarmentsPayload): void;
    /** The root node of the currently loaded model (null before the first load). */
    getSceneRoot(): VrmNodeLike | null;
    /** Diagnostics for tests and host debug panels. */
    getDiagnostics(): VrmAdapterDiagnostics;
    private resolveTarget;
    /** Form S state switch on an already-loaded look: no model reload (6-2). */
    private tryReuseLook;
    /**
     * Read the model's texture sizes before any decode and resolve the quality
     * and budget. The default loader fetches each model file once here and
     * passes the bytes to parsing; an injected loader may supply `inspectModel`.
     */
    private prepareTextureLoad;
    private modelSourcesForTarget;
    private prefetchModelBuffers;
    private fetchModelBuffer;
    private loadTargetWithRetries;
    private loadTargetAtCap;
    private loadLookAtCap;
    private loadFormBAtCap;
    private loadModelOrThrow;
    private emitTextureNotice;
    private notifyAdapterError;
    private textureDiagnostics;
    private bindViewport;
    /**
     * Step down one texture level and reload when drawing reports a lost context
     * or graphics out-of-memory. At the 256 px floor it stops and reports
     * `texture_memory_exhausted`.
     */
    private handleGraphicsMemoryShortage;
    private retryAtLowerCap;
    private failTextureMemory;
    private applyLookVisibility;
    private applyGarmentHides;
    private replaceSession;
    private clearSession;
    /**
     * Create the motion rig when the primary model has a humanoid or an
     * expression manager; the loaded look's (or body's) channel maps feed it.
     * A plain glTF / garment has neither and gets no rig.
     */
    private createRig;
    /**
     * Validate and remember `document.render` at mount (0.7.0). Absent/null is
     * the built-in default (Soft, today's look); invalid fields are dropped with
     * a warning and the rest applies.
     */
    private setDocumentRender;
    /** Hand the current resolved render settings to the viewport (if it takes them). */
    private pushRender;
    /** Hand the current view request to the viewport (if it takes one). */
    private pushView;
    /** The loaded VRM's head bone (normalized first, then raw, then a `head` node). */
    private headBoneForSession;
    /** Resolve manifest-declared views for direct `setView` names (D295). */
    private sessionViewPresets;
    private draw;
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
/**
 * Show or hide a whole garment subtree. Off garments stay attached to the body
 * skeleton but every node in their subtree is hidden; turning a garment back on
 * re-evaluates visibility through `applyHides`.
 */
declare function setGarmentVisible(garmentRoot: VrmNodeLike, visible: boolean): void;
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

export { ARMATURE_HEIGHT_TOLERANCE_M, ARMATURE_SCALE_TOLERANCE, type ArmatureComparison, type ArmatureSignature, type DirectionalShadowCameraFit, type GarmentAttachResult, type GltfTextureParserLike, type HidesResult, type LoadedVrmModel, type MToonMaterialConstructor, OUTLINE_PIXELS_PER_WIDTH, type OutfitState, type ParseVrmManifestOptions, type ParsedVrmAppearance, TEXTURE_CAP_PLUGIN_NAME, TOON_OUTLINE_DERIVE_SCALE, type TextureCapPluginOptions, VRM_EMOTION_ALIASES, VRM_EMOTION_PRESETS, VRM_IDLE_MOTION, VRM_MATERIAL_RULES, VRM_REST_POSE, VRM_SHADOW_BIAS, VRM_SHADOW_MAP_SIZE, VRM_SHADOW_NORMAL_BIAS, VRM_VARIANT, type VisibilityResult, VrmAdapter, type VrmAdapterDiagnostics, VrmAdapterError, type VrmAdapterErrorCode, type VrmAdapterOptions, type VrmAdapterStatus, type VrmBoneLike, type VrmBoneNodeLike, type VrmBytesFetch, type VrmExpressionManagerLike, type VrmHumanoidLike, type VrmIdleMotionEntry, type VrmLike, type VrmLog, type VrmManifest, type VrmManifestIssue, type VrmManifestIssueCode, type VrmMaterialKind, type VrmMaterialKindRule, type VrmModelFormat, type VrmModelInspector, type VrmModelLoadOptions, type VrmModelLoader, type VrmModelSource, type VrmMotionDiagnostics, type VrmMotionOptions, VrmMotionRig, type VrmNodeLike, VrmOutlineManager, VrmRenderApplier, type VrmRenderApplierOptions, type VrmRestPoseEntry, type VrmRotationAxis, VrmRuntimeLoadError, type VrmSkeletonLike, type VrmTextureQualityDiagnostics, type VrmTextureSize, type VrmViewport, type VrmViewportFactory, applyHides, applyOutfitState, attachGarment, buildPbrParameters, buildToonParameters, classifyVrmMaterial, collectVrmTextures, compareArmatures, createHullMesh, createTextureCapPlugin, createVrmAdapter, defaultVrmModelLoader, defaultVrmViewportFactory, detachGarment, findSkeleton, fitDirectionalShadowCamera, fitsBodyArmature, loadVrmModel, outlinePixelWidth, parseArmatureSignature, parseVrmAppearance, parseVrmAppearanceManifest, parseVrmManifest, registerVrmAdapter, setGarmentVisible, toonToonyFactor, vrmAppearanceRefusal, walkNodes };
