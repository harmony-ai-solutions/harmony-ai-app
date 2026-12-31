import { c as StageMountTarget, A as AppearanceManifest, S as StageAdapter, b as AdapterCreateOptions, e as TextureImageInfo, f as StageHostEvent, a as AppearanceDocument, T as TransitionOptions, g as TextureQuality, h as TextureQualityReason, R as RegisterAdapterOptions } from '../../adapter-C5sYY2G1.cjs';
export { D as DuplicateAdapterError } from '../../adapter-C5sYY2G1.cjs';
import { g as ViewPreset, R as ResolvedRenderSettings, h as RenderSettings, P as PoseProbeAngles, i as SetPoseProbePayload, V as Viseme, A as AvatarStageState, S as SetBlinkPayload, b as SetRenderPayload, j as StageGazeState, k as RenderStyle, c as ViewTarget, d as ViewApplyOptions, e as ViewApplyResult, l as SetGarmentsPayload } from '../../reducer-DVm1ttBg.cjs';
export { L as LifeIdleMode, m as StageLifeState } from '../../reducer-DVm1ttBg.cjs';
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
 * Classify one material by its material name and node name (plain English
 * words; a model's exporter names its materials and nodes in this vocabulary).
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
    /**
     * Raw morph-target surface of a mesh (0.11.0, 7-4a): the model's shape
     * names and their influence array. The face channel writes these directly
     * after the VRM's expression manager has updated a frame.
     */
    morphTargetDictionary?: Record<string, number>;
    morphTargetInfluences?: number[];
    /**
     * Material or materials of a mesh (0.12.1, D309): the VRM adapter reads
     * `isMToonMaterial` (set by three-vrm for `VRMC_materials_mtoon`) to decide
     * the model's built-in style.
     */
    material?: VrmMaterialLike | VrmMaterialLike[] | null;
    skeleton?: VrmSkeletonLike | null;
    bindMatrix?: unknown;
    bind?(skeleton: VrmSkeletonLike, bindMatrix?: unknown): void;
    add?(child: VrmNodeLike): void;
    remove?(child: VrmNodeLike): void;
    traverse?(callback: (node: VrmNodeLike) => void): void;
    updateMatrixWorld?(force?: boolean): void;
}
/** Minimal material surface: three-vrm's MToonMaterial carries `isMToonMaterial`. */
interface VrmMaterialLike {
    isMToonMaterial?: boolean;
    [key: string]: unknown;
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
    /** World quaternion (0.15.0): used for the head-frame gaze direction. */
    getWorldQuaternion?(target: unknown): unknown;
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
/**
 * Minimal three-vrm spring bone manager surface (0.13.0, 7-5). The adapter
 * drives the springs through `vrm.update` and calls `reset()` on a pose jump
 * (a stance change, a mount, the explicit reset call). `update` and
 * `setInitState` are named so test fakes match the real manager; the adapter
 * never calls them directly.
 */
interface VrmSpringBoneManagerLike {
    update?(deltaSeconds: number): void;
    reset?(): void;
    setInitState?(): void;
}
/**
 * Minimal three-vrm look-at surface (0.15.0): `yaw` and `pitch` in degrees,
 * `autoUpdate` and `target` (both switched off so the rig owns the angles and
 * the model's range maps still apply), plus the runtime's `update()`.
 */
interface VrmLookAtLike {
    yaw?: number;
    pitch?: number;
    autoUpdate?: boolean;
    target?: unknown;
    update?(deltaSeconds: number): void;
}
/** Minimal three-vrm `VRM` surface (the parts this adapter touches). */
interface VrmLike {
    scene?: VrmNodeLike;
    humanoid?: VrmHumanoidLike | null;
    expressionManager?: VrmExpressionManagerLike | null;
    /** Present when the file declares a look-at (`bone` or `expression`). */
    lookAt?: VrmLookAtLike | null;
    /** Present when the file carries `VRMC_springBone`; absent otherwise. */
    springBoneManager?: VrmSpringBoneManagerLike | null;
    update?(deltaSeconds: number): void;
    dispose?(): void;
}
/**
 * Does this loaded model carry at least one toon material (`VRMC_materials_mtoon`,
 * loaded by three-vrm as `MToonMaterial` with `isMToonMaterial === true`)?
 * Walks every node's material(s); the rule is at least one (0.12.1, D309).
 */
declare function modelHasToonMaterials(root: VrmNodeLike | null | undefined): boolean;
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
    /**
     * The camera's world position (0.15.0), so the VRM rig can turn the eyes to
     * the viewer in every view. Optional: host-provided viewports may omit it.
     */
    getCameraWorldPosition?(): readonly [number, number, number] | null;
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
/** Head pose requested by one expression (parsed now, applied in a later slice). */
interface VrmHeadSpec {
    pitch?: number;
    yaw?: number;
    roll?: number;
}
/**
 * One grade of a graded expression (0.12.0, D305): a face shown in full at
 * intensity `at`. Graded expressions blend neighbouring grades linearly.
 */
interface VrmGradeSpec {
    /** Intensity from 0 to 1 at which this face is shown in full. */
    at: number;
    /** Optional VRM preset used as a base for this grade. */
    preset: string | null;
    /** Eye and brow morph weights (by the model's morph names). */
    morphs: Record<string, number>;
    /** Mouth morph weights (by the model's morph names). */
    mouth: Record<string, number>;
    /** This grade's face closes the eyes and obeys the closing-eyes rule. */
    closesEyes: boolean;
    /** Replacement eyes when the closed eyes are not allowed; null = fallback. */
    eyesOpen: Record<string, number> | null;
    /** Maximum seconds the eyes may stay closed per expression activation (default 5). */
    closedEyesMaxSeconds: number;
    /** When the closed eyes are allowed: while speaking (default) or always. */
    closedEyesWhile: "speaking" | "always";
}
/**
 * One manifest-composed expression (0.11.0, 7-4a; grades 0.12.0): the model's
 * own morphs in three groups (eyes, brows, mouth). `morphs` carries the eyes
 * and brows; the face channel classifies a morph name as eyes or brows.
 * `mouth` is the mouth group, which yields to an active viseme. An expression
 * uses either the single form (the fields below, no `grades`) or the graded
 * form (`grades` present, single-form fields absent/ignored).
 */
interface VrmExpressionSpec {
    /** Optional VRM preset used as a base. */
    preset: string | null;
    /** Eye and brow morph weights (by the model's morph names). */
    morphs: Record<string, number>;
    /** Mouth morph weights (by the model's morph names). */
    mouth: Record<string, number>;
    /** `"additive"` (default) or `"none"`: suspends blinking while active. */
    blink: "additive" | "none";
    /** Parsed now; applied in the gaze/head slice. */
    head: VrmHeadSpec | null;
    /** Parsed now; applied in the gaze slice. */
    gaze: string | null;
    /** Scale all morph weights by the engine's intensity (default true single, false graded). */
    scaleWithIntensity: boolean;
    /** True when the expression carries raw eye/brow or mouth morph weights or grades. */
    composed: boolean;
    /** Grades when this is a graded expression; undefined for the single form. */
    grades?: VrmGradeSpec[];
}
/** One manifest viseme mapping (0.11.0): raw morphs, a preset, or both. */
interface VrmVisemeSpec {
    preset: string | null;
    morphs: Record<string, number>;
}
/** Manifest blink block (0.11.0): raw morphs, interval (seconds) and duration (ms). */
interface VrmBlinkSpec {
    /** Raw blink morph weights when `blink.morphs` was declared; null when absent. */
    morphs: Record<string, number> | null;
    /** Regular blink interval bounds in seconds, when declared. */
    interval: [number, number] | null;
    /** Whole blink curve duration in ms, when declared. */
    duration: number | null;
}
/**
 * The optional behaviour block of a look's `manifest_json` (0.15.0):
 * `behaviour` with `gaze`, `life` and `states`. Every field is nullable; the
 * rig applies its built-in defaults where a field is absent.
 */
type VrmGazeMode = "life" | "user" | "none";
interface VrmBehaviourGazeSpec {
    mode: VrmGazeMode | null;
    headShare: number | null;
    glanceEvery: [number, number] | null;
    glanceHold: [number, number] | null;
    saccadeEvery: [number, number] | null;
    saccadeDegrees: {
        yaw: number;
        pitch: number;
    } | null;
}
interface VrmBehaviourBreathSpec {
    enabled: boolean | null;
    rate: [number, number] | null;
    depth: number | null;
}
interface VrmBehaviourListeningNodSpec {
    enabled: boolean | null;
    chance: number | null;
    minGap: number | null;
    double: number | null;
}
interface VrmBehaviourBreathBeforeSpeakingSpec {
    enabled: boolean | null;
    chance: number | null;
    minGap: number | null;
}
interface VrmBehaviourBlinkSpec {
    speakingEvery: [number, number] | null;
    double: number | null;
}
interface VrmBehaviourLifeSpec {
    idle: "life" | "sine" | null;
    breath: VrmBehaviourBreathSpec | null;
    micro: number | null;
    listeningNod: VrmBehaviourListeningNodSpec | null;
    breathBeforeSpeaking: VrmBehaviourBreathBeforeSpeakingSpec | null;
    blink: VrmBehaviourBlinkSpec | null;
}
interface VrmStateBehaviourSpec {
    /** Gaze word: user, down, away, none (thinking also accepts its own pose). */
    gaze: string | null;
    /** Factor multiplying the state's glance interval bounds. */
    glance: number | null;
    /** Factor multiplying the state's blink interval bounds. */
    blink: number | null;
}
interface VrmBehaviourSpec {
    gaze: VrmBehaviourGazeSpec;
    life: VrmBehaviourLifeSpec;
    states: {
        thinking: VrmStateBehaviourSpec;
        listening: VrmStateBehaviourSpec;
        speaking: VrmStateBehaviourSpec;
    };
}
/** Structured issue codes (never thrown). */
type VrmManifestIssueCode = "not_an_object" | "missing_source" | "malformed_outfit_state" | "malformed_armature" | "malformed_hides" | "malformed_attach" | "malformed_render" | "malformed_expressions" | "malformed_visemes" | "malformed_blink" | "malformed_behaviour" | "unknown_field" | "missing_morph";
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
    /** Authored expression grammar (`manifest.expressions`, 0.11.0). */
    expressions: Map<string, VrmExpressionSpec>;
    /** Authored viseme grammar (`manifest.visemes`, 0.11.0). */
    visemes: Map<string, VrmVisemeSpec>;
    /** Authored blink block (`manifest.blink`, 0.11.0), or null when absent. */
    blink: VrmBlinkSpec | null;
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
 * Parse the optional `behaviour` block of a look's `manifest_json` leniently:
 * wrong types become `malformed_behaviour` issues and are ignored; unknown
 * fields are warned once; valid parts are kept. The adapter also accepts the
 * US spelling `behavior` at the manifest root. Never throws.
 */
declare function parseVrmBehaviour(raw: unknown, issues?: VrmManifestIssue[]): VrmBehaviourSpec;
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
 * The VRM gaze layer (0.15.0, phase 7-4e): the eyes' target at the user with
 * glances away, two classes of saccades (microsaccades and saccades), the
 * thinking gaze, the expression's gaze word and the state patterns.
 *
 * Pure: no host APIs, no clock, no `three` import. Time is the rig's elapsed
 * clock passed to `update()`; the random source is a seeded PRNG. The returned
 * yaw and pitch are in degrees **relative to the user** (0, 0 is looking at the
 * user; positive yaw is her right, positive pitch is up). The rig adds the
 * direction from the head to the camera (in the head's frame) and applies the
 * result to the model's look-at.
 */

/** The kind of target the gaze is following. */
type GazeTargetKind = "user" | "glance" | "thinking" | "expression" | "none";
/** One frame's gaze pose, relative to the user, in degrees. */
interface GazePose {
    yaw: number;
    pitch: number;
    /**
     * The target part of the pose (the user, a glance, thinking or the
     * expression's word) without saccades, microsaccades or fixation jitter;
     * the head follows its share of this, not the eyes' twitches (0.15.0 fix).
     */
    targetYaw: number;
    targetPitch: number;
    /** 0..1: 0 for `none`, else 1. */
    weight: number;
    kind: GazeTargetKind;
}
/** Per-state gaze settings from the behaviour block's `states` section. */
interface GazeStateSettings {
    /** Gaze word for the state: user, down, away, none (thinking also accepts `thinking`). */
    gaze?: string | null;
    /** Factor multiplying the state's glance interval. */
    glance?: number | null;
}
/** Options for `VrmGaze`. */
interface VrmGazeOptions {
    random?: () => number;
    mode?: VrmGazeMode;
    headShare?: number;
    glanceEvery?: readonly [number, number] | null;
    glanceHold?: readonly [number, number] | null;
    saccadeEvery?: readonly [number, number] | null;
    saccadeDegrees?: {
        yaw?: number;
        pitch?: number;
    } | null;
    states?: {
        thinking?: GazeStateSettings | null;
        listening?: GazeStateSettings | null;
        speaking?: GazeStateSettings | null;
    };
}
/** One frame's gaze state input. */
interface GazeInput {
    /** Rig clock in seconds (monotonic). */
    now: number;
    dtMs: number;
    expressionKey: string;
    intensity: number;
    speaking: boolean;
    /** Absolute time (same clock as `now`) the speaking window ends, when known. */
    speakingUntil?: number | null;
    listening: boolean;
    thinking: boolean;
    /** True while the face channel reports the eyes closed: saccades pause. */
    eyesClosed?: boolean;
    /** The expression's gaze word (descriptor or built-in), when resolved by the rig. */
    expressionGaze?: string | null;
}
/** Defaults and constants of the gaze layer (numbers from the 7-4e document). */
declare const GAZE_DEFAULTS: {
    readonly mode: VrmGazeMode;
    readonly headShare: 0.3;
    readonly glanceEvery: [number, number];
    readonly glanceHold: [number, number];
    readonly listeningGlanceEvery: [number, number];
    readonly speakingGlanceEvery: [number, number];
    readonly speakingGlanceHold: [number, number];
    readonly glanceYawMin: 15;
    readonly glanceYawMax: 35;
    readonly glancePitchMin: 2;
    readonly glancePitchMax: 6;
    readonly saccadeEvery: [number, number];
    readonly saccadeYawDegrees: 4.6;
    readonly saccadePitchDegrees: 2.9;
    readonly saccadeCentreChance: 0.4;
    readonly saccadeSpeechScale: 0.35;
    readonly saccadeJumpBaseMs: 25;
    readonly saccadeJumpMsPerDegree: 2.4;
    readonly microEvery: [number, number];
    readonly microAmplitudeMin: 0.1;
    readonly microAmplitudeMax: 0.6;
    readonly fixationJitterDegrees: 0.25;
    readonly thinkingYaw: -18;
    readonly thinkingPitch: 14;
    readonly thinkingReturnSeconds: 0.3;
    readonly speakingAvertChance: 0.7;
    readonly speakingReturnHoldSeconds: 1.5;
};
/** Built-in gaze words for the emotion vocabulary (point 2 of the document). */
declare const VRM_EXPRESSION_GAZE_WORDS: Readonly<Record<string, string>>;
/** The built-in gaze word of an expression key, or null. */
declare function builtinGazeWord(expressionKey: string): string | null;
/** Resolve an expression's gaze word: its descriptor's word, else the built-in table. */
declare function resolveExpressionGaze(expressionKey: string, descriptorGaze: string | null | undefined): string | null;
/** The VRM gaze simulation for one rig. */
declare class VrmGaze {
    private readonly random;
    private readonly mode;
    private readonly headShareValue;
    private readonly glanceEveryOverride;
    private readonly glanceHoldOverride;
    private readonly saccadeEvery;
    private readonly saccadeYawDeg;
    private readonly saccadePitchDeg;
    private readonly stateSettings;
    private initialized;
    private previousSpeaking;
    private previousThinking;
    private previousModeName;
    private nextGlanceAt;
    private glanceActive;
    private glanceHoldEnd;
    private glanceAnim;
    private speakingTurn;
    private turnAvert;
    private turnEnded;
    private turnEndAt;
    private nextSaccadeAt;
    private saccadeJump;
    private nextMicroAt;
    private microYaw;
    private microPitch;
    private eyesClosed;
    private closedAt;
    private thinkingExitAt;
    private thinkingExitYaw;
    private thinkingExitPitch;
    private thinkingTilt;
    private readonly jitterYawSeed;
    private readonly jitterPitchSeed;
    private readonly thinkYawSeed;
    private readonly thinkPitchSeed;
    constructor(options?: VrmGazeOptions);
    getHeadShare(): number;
    getMode(): VrmGazeMode;
    /** 0..1: how much the head tilts for the thinking pose. */
    getThinkingTilt(): number;
    private randomIn;
    private stateName;
    private glanceEveryFor;
    private glanceHoldFor;
    private glanceFactorFor;
    /** Current animated glance offset at `now`. */
    private glanceOffset;
    private animateGlanceTo;
    private saccadeOffset;
    private triggerSaccade;
    private startGlance;
    private cancelGlance;
    private resolveBaseWord;
    private thinkingPose;
    private basePose;
    /** Advance the gaze by one frame and return the pose relative to the user. */
    update(input: GazeInput): GazePose;
}

/**
 * The VRM motion rig (phase 7-1, first slice; face channel 0.11.0, 7-4a):
 * relaxed standing rest pose, additive idle motion, blinking, expression
 * presets and composed raw morph expressions, and lip-sync visemes.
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
 *   - **Expression (pose channel)** — a manifest `expressions[key]` entry with
 *     raw morphs is composed through `VrmFaceChannel` (`face.ts`), scaled by
 *     the engine intensity unless `scaleWithIntensity: false`; its mouth group
 *     yields to an active viseme while eyes and brows stay. Resolution order
 *     is `expressions[key]`, legacy `expression_map`, `VRM_EMOTION_ALIASES`,
 *     then a VRM preset name. An expression resolved to a file preset (a
 *     preset-only entry, `expression_map`, alias or preset name) keeps the
 *     0.4.0 manager path and its `1 - 0.5 × mouthWeight` halving.
 *   - **Blink** — the shared `BlinkScheduler` (`src/blink.ts`, 0.6.0), with
 *     optional manifest `interval`/`duration`; `blink.morphs` writes raw morphs
 *     through the face channel instead of the `blink` preset, and an active
 *     expression with `blink: "none"` suspends the scheduler. While the face
 *     channel reports the eyes closed (0.12.2) a running blink is released at
 *     once and no blink starts; when the eyes open the scheduler resumes with
 *     a fresh first delay. Open eyes keep the blink additive.
 *   - **Mouth (viseme channel)** — `visemes[viseme]` (raw morphs and/or a
 *     preset), else a legacy `viseme_map` target, else the five VRM 1.0 vowel
 *     presets / vowel fallback. `sil` is closed unless mapped. `setSpeaking()`
 *     never writes an emotion or blink preset; `update()` never writes a
 *     viseme preset.
 *
 * ## Mouth wins
 *
 * For a file-preset expression the manager weight is scaled by
 * `1 - 0.5 × mouthWeight` (0.4.0 path). A composed expression instead scales
 * only its mouth group's raw weights by `1 - mouthWeight`; eyes and brows stay.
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
    /**
     * Idle layer (0.15.0): `"life"` (default, the life layer), `"sine"` (the
     * exact 0.14.0 sines), `false`/`"none"` (rest pose only) or `true` (life).
     */
    idle?: boolean | "life" | "sine" | "none";
    /** Random source for blink scheduling and the life/gaze seed (default `Math.random`). */
    random?: () => number;
    /** Explicit seed for the life and gaze layers (0.15.0); wins over `random`. */
    seed?: number;
    /** Expression key -> variant-native expression name from the loaded manifest. */
    expressionMap?: Record<string, string>;
    /** Canonical viseme -> variant-native expression name from the loaded manifest. */
    visemeMap?: Record<string, string>;
    /** Parsed manifest expression grammar (0.11.0); a Map or a plain record. */
    expressions?: ReadonlyMap<string, VrmExpressionSpec> | Record<string, VrmExpressionSpec>;
    /** Parsed manifest viseme grammar (0.11.0); a Map or a plain record. */
    visemes?: ReadonlyMap<string, VrmVisemeSpec> | Record<string, VrmVisemeSpec>;
    /** Parsed manifest blink block (0.11.0). */
    blink?: VrmBlinkSpec | null;
    /** Parsed `behaviour` block of the look's `manifest_json` (0.15.0). */
    behaviour?: VrmBehaviourSpec | null;
    /** Model root whose meshes carry the raw morph targets (`morphTargetDictionary`). */
    root?: VrmNodeLike | null;
}
/** Status of the head→camera direction read for the look-at (0.15.0 fix). */
type VrmGazeCameraState = "applied" | "unavailable" | "error";
/** Applied gaze report (0.15.0): kind, applied eye yaw/pitch and head share. */
interface VrmGazeDiagnostics {
    kind: GazeTargetKind;
    /** Applied eye gaze relative to the head in degrees (yaw positive her right, pitch positive up). */
    yaw: number;
    pitch: number;
    headShare: number;
    /**
     * Camera-direction read status (0.15.0 fix): `applied` when the camera
     * direction was computed, `unavailable` when there is no camera/viewer or
     * no transform data, `error` when the viewport accessor or a world transform
     * read threw (the failure detail is in `cameraError`).
     */
    camera: VrmGazeCameraState;
    /** What failed when `camera === "error"`, else `null`. */
    cameraError: string | null;
}
/** Life-layer report (0.15.0): the idle mode. */
interface VrmLifeDiagnostics {
    idle: "life" | "sine" | "none";
}
/** The rig's view of the conversation states (0.15.0). */
interface VrmStateDiagnostics {
    listening: boolean;
    thinking: boolean;
    speaking: boolean;
}
/** Motion diagnostics reported by `VrmAdapter.getDiagnostics().motion`. */
interface VrmMotionDiagnostics {
    /** At least one rest-pose bone was bound and is being posed. */
    restPose: boolean;
    /** Active expression preset, or `"neutral"` when none is active. */
    expression: string;
    /** The model has a `blink` expression and is being blinked. */
    blink: boolean;
    /** Applied pose probe in degrees (0.14.0; all 0 when unset). */
    poseProbe: PoseProbeAngles;
    /** Applied gaze (0.15.0). */
    gaze: VrmGazeDiagnostics;
    /** Life layer idle mode (0.15.0). */
    life: VrmLifeDiagnostics;
    /** Listening / thinking / speaking as the rig sees them (0.15.0). */
    state: VrmStateDiagnostics;
}
/** Pose-probe smoothing time constant in ms (0.14.0). */
declare const POSE_PROBE_TIME_CONSTANT_MS = 120;
/** Head-pose easing time constant on a key/intensity change, in ms (0.15.0). */
declare const HEAD_POSE_EASE_MS = 250;
/** Emotion buffer: a new key must hold this long before the head takes it between turns. */
declare const HEAD_EMOTION_BUFFER_MS = 500;
/** Emotion buffer: the head's pose eases over this time constant between turns. */
declare const HEAD_EMOTION_EASE_MS = 600;
/** Share split of the head pose and gaze share: two fifths neck, three fifths head. */
declare const HEAD_SHARE_NECK_PART = 0.4;
declare const HEAD_SHARE_HEAD_PART = 0.6;
/** The head share of the gaze (0.3 by default; the block may change it). */
declare const GAZE_HEAD_SHARE_DEFAULT = 0.3;
/** Thinking head tilt in degrees (gaze layer's sharing across the head). */
declare const THINKING_HEAD_TILT_DEGREES = 2.5;
/** Fixed fallback eye limits for a model without look-at, in degrees. */
declare const EYE_FALLBACK_LIMITS: {
    readonly yaw: 30;
    readonly pitch: 15;
};
/** Speech blink defaults (0.15.0): 1.4 to 3.2 s, double in a fifth, thinking ×1.5. */
declare const BLINK_SPEAKING_INTERVAL_MS: readonly [number, number];
declare const BLINK_SPEAKING_DOUBLE_PROBABILITY = 0.2;
declare const BLINK_THINKING_SLOW_FACTOR = 1.5;
/** One head pose entry in degrees: pitch positive up, yaw positive her right, roll positive right. */
interface VrmExpressionHeadPose {
    pitch: number;
    yaw: number;
    roll: number;
}
/**
 * The built-in head pose per expression, scaled by the engine intensity
 * (point 2 of the 7-4e document): the descriptor's `expressions[key].head`
 * wins when set.
 */
declare const VRM_EXPRESSION_HEAD_POSE: Readonly<Record<string, VrmExpressionHeadPose>>;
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
    private readonly expressions;
    private readonly visemes;
    private readonly blinkSpec;
    private readonly face;
    private readonly missingMorphs;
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
    private readonly usesBlinkMorphs;
    private readonly blinkMorphs;
    private readonly blinkScheduler;
    private readonly envelopeOptions;
    private elapsedSeconds;
    private lastDtMs;
    private mouthWeight;
    private rawVisemeMorphs;
    private rawVisemeCurrent;
    private expressionKey;
    private activeExpressionPreset;
    private activeComposed;
    private expressionIntensity;
    private expressionCrossfadeMs;
    private lastRuleKey;
    private speakingActive;
    private blinkWeight;
    private blinkHostEnabled;
    private expressionBlinkNone;
    private expressionClosedEyes;
    /** Pose probe (0.14.0): target and smoothed applied angles in degrees. */
    private poseProbeTarget;
    private poseProbeApplied;
    private readonly idleMode;
    private readonly behaviour;
    private readonly gaze;
    private readonly life;
    private readonly lookAt;
    private readonly leftEyeNode;
    private readonly rightEyeNode;
    private readonly tracksByName;
    private readonly blinkBaseIntervalMs;
    private readonly blinkBaseDouble;
    private viewerPosition;
    private viewerError;
    private listeningActive;
    private thinkingActive;
    private speakingUntilSeconds;
    private pendingTurnStart;
    private headKey;
    private headPendingKey;
    private headPendingSince;
    private headPoseCurrent;
    private gazeShareYaw;
    private gazeSharePitch;
    private appliedGaze;
    constructor(vrm: VrmLike | null | undefined, options?: VrmMotionOptions);
    /**
     * Advance the rig by `dtMs` (0.15.0 composition order): rest pose, idle
     * (sine or life), the expression's head pose, the gaze's share, the nod and
     * the breath, the probe; then the eyes through the look-at; then the face,
     * blink and expression weights. Never writes a viseme preset and never
     * resets the springs.
     */
    update(dtMs: number, options?: {
        speaking?: boolean;
        listening?: boolean;
        thinking?: boolean;
        /** Absolute rig-clock seconds the speaking window ends, when known. */
        speakingUntil?: number | null;
    }): void;
    /**
     * Set the viewer (camera) world position for the gaze's look-at (0.15.0).
     * Pass `error` when the host's camera accessor threw, so the failure is
     * reported in `diagnostics.motion.gaze.camera` instead of silently ignored.
     */
    setViewerPosition(position: readonly [number, number, number] | null, error?: string | null): void;
    /** The life layer's idle mode (0.15.0). */
    getLifeReport(): VrmLifeDiagnostics;
    /** The applied gaze report (0.15.0). */
    getGazeReport(): VrmGazeDiagnostics;
    /** The rig's view of the conversation states (0.15.0). */
    getStateReport(): VrmStateDiagnostics;
    private resolveHeadPose;
    private updateBlinkModulation;
    private applyEyes;
    private applySpeakingState;
    /**
     * Re-apply the raw morph-target layer after the VRM's own update (the
     * expression manager clears and reapplies its bound presets there).
     */
    applyFace(): void;
    /** Reference a raw morph missing from the model at load (deduplicated). */
    getMissingMorphNames(): string[];
    private syncBlinkEnabled;
    /**
     * Turn the shared blink scheduler on or off (0.6.0). Disabling stops the
     * schedule at once and leaves the face as it is (no blink weight).
     */
    setBlinkEnabled(enabled: boolean): void;
    /** Speaking-window state for the closing-eyes rule (0.12.0) and the turn's head/gaze start (0.15.0). */
    setSpeakingActive(active: boolean): void;
    /** Alias for `setSpeakingActive`. */
    setSpeakingWindow(active: boolean): void;
    /**
     * Set the pose probe target (0.14.0): additive head and hips rotations in
     * degrees. Absent or `null` fields resolve to 0; values clamp to the head
     * ±60° / hips ±45° limits; an empty action clears to zero at once. The
     * applied angles approach the target in `update()` (120 ms time constant).
     */
    setPoseProbe(action: SetPoseProbePayload | null | undefined): void;
    /** The applied pose probe in degrees (0.14.0; all 0 when unset). */
    getPoseProbe(): PoseProbeAngles;
    /**
     * Expression (pose) channel: blend toward `key` within `crossfadeMs`
     * (`<= 0` snaps), at the engine `intensity` (0..1, default 1). A manifest
     * `expressions[key]` entry with raw morphs composes through the face
     * channel, and a `grades` entry blends its neighbouring grades through the
     * face channel; a preset-only entry, `expression_map`, an alias or a plain
     * preset name keeps the 0.4.0 preset path.
     */
    setExpression(key: string, crossfadeMs: number, intensity?: number): void;
    /**
     * Mouth channel: drive `viseme` at `amplitude` (clamped 0..1) with ~40 ms
     * attack / ~120 ms release smoothing; `viseme === null` closes every viseme.
     * Resolution is `visemes[viseme]` (raw morphs and/or a preset), else a legacy
     * `viseme_map` target, else the core's `toVrm1Preset(viseme)`. `sil` with no
     * manifest mapping is silence regardless of amplitude. Never writes an
     * emotion preset.
     */
    setSpeaking(viseme: Viseme | null, amplitude: number): void;
    /** Elapsed rig time in seconds (accumulated from `update()`'s `dtMs`). */
    getElapsedSeconds(): number;
    /** The last requested expression key (`"neutral"` initially). */
    getExpressionKey(): string;
    /** The last intensity passed to `setExpression` (0..1). */
    getExpressionIntensity(): number;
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
    private resolveViseme;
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

/**
 * Longest delta (seconds) handed to `vrm.update` in one frame (0.13.0, 7-5).
 * A stall, a hidden tab or a slow frame advances the spring bones by at most
 * 50 ms; the motion rig still receives the frame's real delta.
 */
declare const VRM_MAX_SPRING_STEP_SECONDS = 0.05;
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
    /** Motion rig diagnostics (rest pose, active expression, blink, pose probe). */
    motion: VrmMotionDiagnostics;
    /** Applied pose probe in degrees (0.14.0; all 0 when unset). */
    poseProbe: PoseProbeAngles;
    /** Current resolved render settings (0.7.0; built-in style follows the model since 0.12.1). */
    render: ResolvedRenderSettings;
    /**
     * Effective built-in style (0.12.1, D309): `"anime"` when the loaded model
     * has at least one toon material (`VRMC_materials_mtoon`), else `"pbr"`.
     * It applies whenever render settings do not author `style`; an authored
     * style from either tier still wins. `"pbr"` before a model is loaded.
     */
    builtInStyle: RenderStyle;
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
    private readonly now;
    /** The stage's transition budget (ms): the crossfade used when no transition was requested. */
    private readonly transitionMs;
    /** The last crossfade budget passed to `transition()` (initially the stage budget). */
    private lastCrossfadeMs;
    /** Blink switch (0.6.0): default on; applied to every rig the adapter creates. */
    private blinkEnabled;
    /** Current resolved render settings (0.7.0). */
    private renderSettings;
    /** The last document/setRender input, kept so a model change can re-resolve. */
    private renderInput;
    /** Model-derived built-in style (0.12.1, D309): anime with toon materials, else pbr. */
    private builtInStyle;
    /** Current camera view request (D295, 0.9.0); kept across garment/stance changes. */
    private viewRequest;
    private session;
    private viewport;
    /** Last stance applied to the session (0.13.0): a change resets the springs. */
    private lastStance;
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
    /** Pose channel: blend the rig toward the state's expression key and intensity. */
    transition(state: AvatarStageState, options: TransitionOptions): void;
    /**
     * Return the model's spring bones to their rest state (0.13.0, 7-5). A
     * no-op when the model carries no spring bone manager or the seam has no
     * `reset`; the explicit hook a teleport will call later.
     */
    resetSpringBones(): void;
    /** Record the applied stance; true when it changed since the last frame. */
    private syncStance;
    /** Call the spring manager's reset through the seam; no-op when absent. */
    private resetSpringManager;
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
     * The pose probe (0.14.0, a test aid for the emulator run): additive head and
     * hips rotations in degrees, smoothed by the motion rig. A new look creates
     * a new session whose rig starts at zero. Invalid fields are dropped with a
     * warning; the rest applies.
     */
    setPoseProbe(action: SetPoseProbePayload): void;
    /** The applied pose probe in degrees (0.14.0; all 0 before a model loads). */
    getPoseProbe(): PoseProbeAngles;
    /** The applied gaze (0.15.0), for the stage's snapshot. */
    getGaze(): StageGazeState;
    /** The life layer's idle mode (0.15.0), for the stage's snapshot. */
    getLife(): VrmLifeDiagnostics;
    /**
     * The effective built-in style of the loaded model (0.12.1, D309): `"anime"`
     * when the appearance has at least one toon material, else `"pbr"`.
     */
    getBuiltInStyle(): RenderStyle;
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
     * Decide the built-in style from the loaded models (0.12.1, D309): `"anime"`
     * when at least one carries a toon material (`VRMC_materials_mtoon`), else
     * `"pbr"`. The current render input is re-resolved so an absent `style`
     * follows the model while an authored one stays.
     */
    private evaluateBuiltInStyle;
    /** Resolve the last render input against the current model-derived built-in style. */
    private recomputeRender;
    /**
     * Create the motion rig when the primary model has a humanoid or an
     * expression manager; the loaded look's (or body's) channel maps feed it.
     * A plain glTF / garment has neither and gets no rig.
     */
    private createRig;
    /** The first manifest location referencing a morph name (for missing-morph issues). */
    private morphReferencePath;
    /** Append one structured issue per raw morph name the loaded model lacks. */
    private appendMissingMorphIssues;
    /**
     * Validate and remember `document.render` at mount (0.7.0). Absent/null is
     * the built-in default, which follows the model since 0.12.1 (Anime for a
     * toon model, else Soft); an authored `style` always wins. Invalid fields are
     * dropped with a warning and the rest applies.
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
/** Every distinct non-empty skeleton found on `root`, in walk order (0.13.0). */
declare function findSkeletons(root: VrmNodeLike): VrmSkeletonLike[];
/**
 * The first skeleton found on `root` (a skinned mesh's skeleton), or null.
 * Given a bone name (0.13.0), the first skeleton under `root` that owns a
 * bone of that name — whichever of the body's skeletons it is — or null when
 * none owns it.
 */
declare function findSkeleton(root: VrmNodeLike, boneName?: string): VrmSkeletonLike | null;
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
 * skeleton(s) and add the garment root under the body root.
 *
 * The garment skeleton's `bones` array is replaced, in the garment's own joint
 * order, with the body's bones of the same name — the skin indices keep their
 * meaning and the garment follows the body's animation. `bodySkeleton` is one
 * skeleton or every skeleton of the body (0.13.0): bones are looked up by name
 * across all of them, so a bone owned by a second body skeleton is still the
 * body's own bone. A garment bone with no same-named body bone is kept as-is
 * (the armature comparison already warned).
 */
declare function attachGarment(bodyRoot: VrmNodeLike, garmentRoot: VrmNodeLike, bodySkeleton: VrmSkeletonLike | readonly VrmSkeletonLike[] | null): GarmentAttachResult;
/** Detach a garment root from the body root (used when a garment is removed). */
declare function detachGarment(bodyRoot: VrmNodeLike, garmentRoot: VrmNodeLike): boolean;

/**
 * The VRM life layer (0.15.0, phase 7-4e): breathing, seeded noise
 * micro-movements, idle head drift, speech accents, the listening lean and
 * tilt, occasional listening nods and the occasional breath before speaking.
 *
 * Pure: no host APIs, no clock, no `three` import. Time advances only through
 * `update(dtMs, state)`. The random source is a seeded PRNG so the same seed
 * gives the same motion; the rig derives the seed from `motion.random` at
 * creation. All angles are in degrees, with internal axes: yaw positive is her
 * right (rotation about -Y), pitch positive is up (rotation about -X), roll
 * positive is a tilt to her right (rotation about +Z).
 */

/** A small seeded PRNG (mulberry32). Same seed -> same sequence. */
declare function createSeededRandom(seed: number): () => number;
/** Default seed when the host supplies no `motion.random`: reproducible runs. */
declare const VRM_DEFAULT_MOTION_SEED = 1592595879;
declare function clampNumber(value: number, min: number, max: number): number;
declare function lerpNumber(a: number, b: number, t: number): number;
/** Smooth one-dimensional value noise in [-1, 1] at time `t` (seconds) / `scale`. */
declare function valueNoise1D(seed: number, t: number, scaleSeconds: number): number;
/**
 * Exact critically damped spring step (`dampingRatio = 1`, `ω = sqrt(stiffness)`)
 * over `dtSeconds` toward a constant target.
 */
declare function criticallyDampedStep(x: number, v: number, target: number, dtSeconds: number, stiffness: number): {
    x: number;
    v: number;
};
/** Plain three-axis rotation in degrees, internal convention (yaw right, pitch up, roll right). */
interface LifeAxisAngles {
    yaw: number;
    pitch: number;
    roll: number;
}
/** The blended life pose returned by `VrmLife.update()`. */
interface LifePose {
    /**
     * Continuous contributions by bone channel, degrees. Channels: head, neck,
     * upperChest, spine, hips, leftShoulder, rightShoulder, leftUpperArm,
     * rightUpperArm, leftLowerArm, rightLowerArm.
     */
    continuous: Record<string, LifeAxisAngles>;
    /** Event contributions applied after the gaze share: head (nod), upperChest (breath). */
    events: Record<string, LifeAxisAngles>;
    /** The blended state profile scale (idle 1, listening 0.5, thinking 0.6, speaking 1.3). */
    profile: number;
    /** The state the profiles are following. */
    state: LifeStateName;
}
type LifeStateName = "idle" | "listening" | "thinking" | "speaking";
/** Per-state profile factors (the amplitudes are scaled by these). */
declare const LIFE_PROFILES: Readonly<Record<LifeStateName, number>>;
/** Blend durations for the state profile, in seconds (AIRI's measured note). */
declare const LIFE_PROFILE_IN_SECONDS = 1.6;
declare const LIFE_PROFILE_OUT_SECONDS = 3;
/** Breathing defaults. */
declare const LIFE_BREATH_MIN_RATE = 12;
declare const LIFE_BREATH_MAX_RATE = 20;
declare const LIFE_BREATH_BASE_DEPTH_DEG = 0.9;
declare const LIFE_BREATH_SHOULDER_RATIO: number;
declare const LIFE_BREATH_INHALE_FRACTION = 0.4;
declare const LIFE_BREATH_EXHALE_FRACTION = 0.6;
declare const LIFE_BREATH_DEPTH_WANDER: number;
declare const LIFE_DEEP_BREATH_EVERY_MIN = 20;
declare const LIFE_DEEP_BREATH_EVERY_MAX = 60;
declare const LIFE_DEEP_BREATH_SECONDS = 2;
declare const LIFE_DEEP_BREATH_FACTOR = 1.5;
/** Micro-movement amplitudes in degrees and the noise scale ranges in seconds. */
declare const LIFE_MICRO: {
    readonly headSlow: {
        readonly yaw: 1.5;
        readonly pitch: 1;
        readonly roll: 0.8;
        readonly scale: readonly [4, 9];
    };
    readonly headFast: {
        readonly amplitude: 0.6;
        readonly scale: readonly [1, 2];
    };
    readonly neck: {
        readonly amplitude: 0.6;
        readonly scale: readonly [4, 9];
    };
    readonly upperChest: {
        readonly amplitude: 0.5;
        readonly scale: readonly [4, 9];
    };
    readonly hips: {
        readonly roll: 0.8;
        readonly yaw: 1.2;
        readonly scale: readonly [6, 12];
    };
    readonly arms: {
        readonly upper: 0.9;
        readonly lower: 1;
        readonly scale: readonly [5, 10];
    };
};
/** Idle head drift (Uvi): retarget ±1..2.6° every 6..15 s, stiffness 6. */
declare const LIFE_DRIFT: {
    readonly minDegrees: 1;
    readonly maxDegrees: 2.6;
    readonly everyMinSeconds: 6;
    readonly everyMaxSeconds: 15;
    readonly stiffness: 6;
};
/** Speech accents (Uvi): ±0.5..1.5° every 0.9..2.5 s, stiffness 15. */
declare const LIFE_ACCENT: {
    readonly minDegrees: 0.5;
    readonly maxDegrees: 1.5;
    readonly everyMinSeconds: 0.9;
    readonly everyMaxSeconds: 2.5;
    readonly stiffness: 15;
};
/** Listening lean and tilt (Uvi): spine 2°, head tilt 3°. */
declare const LIFE_LISTENING: {
    readonly spineLeanDegrees: 2;
    readonly headTiltDegrees: 3;
};
/** Hold the listening profile this long after the flag falls (short VAD pauses). */
declare const LIFE_LISTENING_HOLD_SECONDS = 2;
/** A nod while listening: 4° down and back over 0.6 s. */
declare const LIFE_NOD: {
    readonly chance: number;
    readonly minGapSeconds: 8;
    readonly doubleChance: 0.2;
    readonly degrees: 4;
    readonly durationSeconds: 0.6;
    readonly doubleGapSeconds: 0.15;
    readonly minListenSeconds: 1.5;
    readonly longEveryMinSeconds: 45;
    readonly longEveryMaxSeconds: 75;
};
/** A quick inhale before speaking: 1.5° over 0.35 s attack and 1.2 s release. */
declare const LIFE_BREATH_BEFORE_SPEAKING: {
    readonly chance: number;
    readonly minGapSeconds: 20;
    readonly degrees: 1.5;
    readonly attackSeconds: 0.35;
    readonly releaseSeconds: 1.2;
};
/** Options for `VrmLife` (from the behaviour block's `life` section). */
interface VrmLifeOptions {
    /** Injected random source (default: seeded with a fixed seed). */
    random?: () => number;
    /** Parsed `behaviour.life` block, when present. */
    spec?: VrmBehaviourLifeSpec | null;
}
interface LifeStateInput {
    speaking: boolean;
    listening: boolean;
    thinking: boolean;
}
/**
 * The life simulation for one rig. Deterministic given its seed and the same
 * input sequence.
 */
declare class VrmLife {
    private readonly random;
    private readonly spec;
    private readonly breathEnabled;
    private readonly microScale;
    private readonly nodEnabled;
    private readonly nodChance;
    private readonly nodGap;
    private readonly nodDoubleChance;
    private readonly inhaleEnabled;
    private readonly inhaleChance;
    private readonly inhaleGap;
    private time;
    private previousSpeaking;
    private previousListening;
    private listeningSince;
    private longListenStartedAt;
    private nextLongNodAt;
    private readonly breathNominalPerMin;
    private readonly breathRateWanderPerMin;
    private readonly breathWanderPeriod;
    private readonly breathDepthScale;
    private readonly breathDepthNoise;
    private nextDeepBreathAt;
    private deepBreathStartedAt;
    private readonly headSlowYaw;
    private readonly headSlowPitch;
    private readonly headSlowRoll;
    private readonly headFastYaw;
    private readonly headFastPitch;
    private readonly headFastRoll;
    private readonly neckYaw;
    private readonly neckPitch;
    private readonly neckRoll;
    private readonly chestYaw;
    private readonly chestPitch;
    private readonly chestRoll;
    private readonly hipsRoll;
    private readonly hipsYaw;
    private readonly leftUpperArmRoll;
    private readonly rightUpperArmRoll;
    private readonly leftLowerArmYaw;
    private readonly rightLowerArmYaw;
    private readonly drift;
    private nextDriftAt;
    private readonly accent;
    private nextAccentAt;
    private state;
    private profile;
    private profileTransition;
    private listeningWeight;
    private listeningTransition;
    /** Absolute time until which the listening profile is held after a pause. */
    private listeningHoldUntil;
    private lastNodAt;
    private nodStart;
    private nodDouble;
    private lastInhaleAt;
    private inhaleStart;
    constructor(options?: VrmLifeOptions);
    /** Current internal time in seconds (advanced only by `update`). */
    getTime(): number;
    /** The current blended profile scale. */
    getProfile(): number;
    update(dtMs: number, input: LifeStateInput): LifePose;
    private evaluateTransition;
    private randomPoseDegrees;
    private advanceDrift;
    private advanceAccent;
    private nodEnvelope;
    private maybePauseNod;
    private triggerNod;
}

/**
 * Raw morph-target face channel (0.11.0, 7-4a; graded faces 0.12.0, D305).
 *
 * The channel writes a VRM model's own morph-target influences directly in
 * three groups — eyes, brows and mouth:
 *
 *   - `setExpression` takes the composed groups with their target weights;
 *     every target is cross-faded from its current weight to the new target
 *     within the stage's transition budget (`crossfadeMs`), and intensity
 *     scaling is applied here (`scaleWithIntensity: false` leaves the weights
 *     unscaled);
 *   - `setGradedExpression` blends the two neighbouring grades by intensity
 *     (below the first and above the last the nearest grade holds) and applies
 *     the closing-eyes rule: a `closesEyes` grade shows its closed eyes only
 *     while allowed (`closedEyesWhile`) and for at most
 *     `closedEyesMaxSeconds` of shown time per expression activation, then
 *     uses `eyesOpen`, the nearest lower non-closing grade's eyes, or no eyes;
 *   - the mouth group's applied weight is multiplied by `1 − mouthYield` so an
 *     active viseme only takes over the expression's mouth (eyes and brows
 *     stay);
 *   - other raw layers (a manifest viseme's morphs, blink morphs) add on top of
 *     the expression weights.
 *
 * Only morphs present in the model's `morphTargetDictionary` (on all meshes
 * that carry the dictionary) are ever written; a name the model lacks is never
 * written and is reported through `missingMorphs()`.
 *
 * The channel is written against the structural `VrmNodeLike` surface and is
 * renderer-free: tests use plain fake nodes and influence arrays.
 */

/** The three expression morph groups. */
type VrmFaceGroup = "eyes" | "brows" | "mouth";
/** Target weights for the three groups, keyed by the model's morph names. */
type VrmFaceGroupWeights = Record<VrmFaceGroup, Record<string, number>>;
/** Options for `VrmFaceChannel.setExpression`. */
interface VrmFaceExpressionOptions {
    /** Engine intensity on the 0..1 scale (default 1). */
    intensity?: number;
    /** Scale all target weights by intensity (default true). */
    scaleWithIntensity?: boolean;
    /** Cross-fade budget in ms (`<= 0` snaps). */
    crossfadeMs?: number;
}
/** Options for `VrmFaceChannel.setGradedExpression` (0.12.0). */
interface VrmFaceGradeOptions {
    /** Engine intensity on the 0..1 scale (default 1). */
    intensity?: number;
    /** Scale the blended result by intensity (graded default: false). */
    scaleWithIntensity?: boolean;
    /** Cross-fade budget in ms (`<= 0` snaps). */
    crossfadeMs?: number;
    /** Reset the closing-eyes budget (expression key changed). */
    resetRule?: boolean;
    /** Speaking-window state at the moment of the call. */
    speaking?: boolean;
}
/**
 * Classify a morph name into the eyes or brows group. A shape used by a face
 * block is named `eyes_…`, `brows_…` or `mouth_…`: the name gives the group,
 * and the manifest's explicit `mouth` and `brows` keys are the first word on a
 * group. Other names fall back to the caller's group.
 */
declare function classifyFaceMorph(name: string, fallback?: Exclude<VrmFaceGroup, "mouth">): VrmFaceGroup;
/**
 * Linear blend weights for the grades at `intensity` (0.12.0). Below the
 * first grade and above the last the nearest grade holds; between two they
 * split linearly and sum to 1.
 */
declare function blendGradeWeights(grades: readonly {
    at: number;
}[], intensity: number): number[];
/** The raw morph-target face channel for one loaded model. */
declare class VrmFaceChannel {
    private readonly bindings;
    private readonly tracks;
    private readonly touched;
    private readonly lastApplied;
    private crossfadeMs;
    private mouthYield;
    private speakingActive;
    private gradeState;
    private visemeMorphs;
    private visemeWeight;
    private blinkMorphs;
    private blinkWeight;
    constructor(root: VrmNodeLike | null | undefined);
    /** Does the model carry this morph name on at least one mesh? */
    hasMorph(name: string): boolean;
    /** Every morph name the model exposes through its meshes. */
    morphNames(): string[];
    /**
     * Referenced morph names the model does not have, deduplicated in first
     * reference order. The adapter reports each as one load issue.
     */
    missingMorphs(required: Iterable<string>): string[];
    /**
     * Set the composed expression target groups. The given groups replace the
     * previous target; morphs that disappear fade to zero. Every target is
     * scaled by `intensity` unless `scaleWithIntensity === false`.
     */
    setExpression(weights: VrmFaceGroupWeights, options?: VrmFaceExpressionOptions): void;
    /**
     * Set a graded expression (0.12.0): blends neighbouring grades by
     * `intensity` and applies the closing-eyes rule. `resetRule` resets the
     * per-expression closed-eyes budgets (expression key changed); an intensity
     * change for the same key passes `resetRule: false` to keep the budget.
     */
    setGradedExpression(grades: readonly VrmGradeSpec[], options?: VrmFaceGradeOptions): void;
    /** Alias for `setGradedExpression` (0.12.0). */
    setGrades(grades: readonly VrmGradeSpec[], options?: VrmFaceGradeOptions): void;
    /** Speaking-window state for `closedEyesWhile: "speaking"` (0.12.0). */
    setSpeakingActive(active: boolean): void;
    /** Alias for `setSpeakingActive`. */
    setSpeakingWindow(active: boolean): void;
    private setTargets;
    private baseGradeGroups;
    private closedEyesAllowed;
    private applyGradeTargets;
    private advanceGradeRule;
    /** Fade the whole expression out (toward zero) within `crossfadeMs`. */
    clearExpression(crossfadeMs?: number): void;
    /** The mouth group's yield factor from an active viseme (0..1). */
    setMouthYield(weight: number): void;
    /** Raw viseme morphs and their current smoothed weight (0..1). */
    setVisemeMorphs(morphs: Record<string, number> | null, weight: number): void;
    /** Raw blink morphs (configured from `manifest.blink.morphs`) and weight. */
    setBlinkMorphs(morphs: Record<string, number> | null, weight: number): void;
    /** Advance the per-target cross-fades and the graded closing-eyes rule. */
    update(dtMs: number, options?: {
        speaking?: boolean;
    }): void;
    /**
     * Write the current applied weights to the model's morph-target influences.
     * `force` rewrites every touched target even when unchanged (needed after the
     * VRM expression manager clears its bound morphs during `vrm.update()`).
     */
    apply(force?: boolean): void;
    /** Last applied weight of a morph name (0 before any write). */
    getAppliedWeight(name: string): number;
    /** Current cross-fade weight of a target in one group (for diagnostics/tests). */
    getCurrentWeight(group: VrmFaceGroup, name: string): number;
    /** Current target weight of a target in one group (for diagnostics/tests). */
    getTargetWeight(group: VrmFaceGroup, name: string): number;
    /** Grade blend weights at the current graded intensity (for diagnostics/tests). */
    getGradeBlendWeights(): number[];
    /** True when one grade's closed-eyes budget has been spent this activation. */
    isGradeClosedEyesSpent(index: number): boolean;
    /**
     * True while the expression has the eyes closed (0.12.2): a `closesEyes`
     * grade has positive blend weight at the current intensity (from the moment
     * its weight starts rising) and the closing-eyes rule allows its closed eyes
     * to show. False when no closing grade is showing its closed face.
     */
    hasClosedEyes(): boolean;
}

export { ARMATURE_HEIGHT_TOLERANCE_M, ARMATURE_SCALE_TOLERANCE, type ArmatureComparison, type ArmatureSignature, BLINK_SPEAKING_DOUBLE_PROBABILITY, BLINK_SPEAKING_INTERVAL_MS, BLINK_THINKING_SLOW_FACTOR, type DirectionalShadowCameraFit, EYE_FALLBACK_LIMITS, GAZE_DEFAULTS, GAZE_HEAD_SHARE_DEFAULT, type GarmentAttachResult, type GazeInput, type GazePose, type GazeStateSettings, type GazeTargetKind, type GltfTextureParserLike, HEAD_EMOTION_BUFFER_MS, HEAD_EMOTION_EASE_MS, HEAD_POSE_EASE_MS, HEAD_SHARE_HEAD_PART, HEAD_SHARE_NECK_PART, type HidesResult, LIFE_ACCENT, LIFE_BREATH_BASE_DEPTH_DEG, LIFE_BREATH_BEFORE_SPEAKING, LIFE_BREATH_DEPTH_WANDER, LIFE_BREATH_EXHALE_FRACTION, LIFE_BREATH_INHALE_FRACTION, LIFE_BREATH_MAX_RATE, LIFE_BREATH_MIN_RATE, LIFE_BREATH_SHOULDER_RATIO, LIFE_DEEP_BREATH_EVERY_MAX, LIFE_DEEP_BREATH_EVERY_MIN, LIFE_DEEP_BREATH_FACTOR, LIFE_DEEP_BREATH_SECONDS, LIFE_DRIFT, LIFE_LISTENING, LIFE_LISTENING_HOLD_SECONDS, LIFE_MICRO, LIFE_NOD, LIFE_PROFILES, LIFE_PROFILE_IN_SECONDS, LIFE_PROFILE_OUT_SECONDS, type LifeAxisAngles, type LifePose, type LifeStateInput, type LifeStateName, type LoadedVrmModel, type MToonMaterialConstructor, OUTLINE_PIXELS_PER_WIDTH, type OutfitState, POSE_PROBE_TIME_CONSTANT_MS, type ParseVrmManifestOptions, type ParsedVrmAppearance, StageGazeState, TEXTURE_CAP_PLUGIN_NAME, THINKING_HEAD_TILT_DEGREES, TOON_OUTLINE_DERIVE_SCALE, type TextureCapPluginOptions, VRM_DEFAULT_MOTION_SEED, VRM_EMOTION_ALIASES, VRM_EMOTION_PRESETS, VRM_EXPRESSION_GAZE_WORDS, VRM_EXPRESSION_HEAD_POSE, VRM_IDLE_MOTION, VRM_MATERIAL_RULES, VRM_MAX_SPRING_STEP_SECONDS, VRM_REST_POSE, VRM_SHADOW_BIAS, VRM_SHADOW_MAP_SIZE, VRM_SHADOW_NORMAL_BIAS, VRM_VARIANT, type VisibilityResult, VrmAdapter, type VrmAdapterDiagnostics, VrmAdapterError, type VrmAdapterErrorCode, type VrmAdapterOptions, type VrmAdapterStatus, type VrmBehaviourBlinkSpec, type VrmBehaviourBreathBeforeSpeakingSpec, type VrmBehaviourBreathSpec, type VrmBehaviourGazeSpec, type VrmBehaviourLifeSpec, type VrmBehaviourListeningNodSpec, type VrmBehaviourSpec, type VrmBlinkSpec, type VrmBoneLike, type VrmBoneNodeLike, type VrmBytesFetch, type VrmExpressionHeadPose, type VrmExpressionManagerLike, type VrmExpressionSpec, VrmFaceChannel, type VrmFaceExpressionOptions, type VrmFaceGradeOptions, type VrmFaceGroup, type VrmFaceGroupWeights, VrmGaze, type VrmGazeCameraState, type VrmGazeDiagnostics, type VrmGazeMode, type VrmGazeOptions, type VrmGradeSpec, type VrmHeadSpec, type VrmHumanoidLike, type VrmIdleMotionEntry, VrmLife, type VrmLifeDiagnostics, type VrmLifeOptions, type VrmLike, type VrmLog, type VrmLookAtLike, type VrmManifest, type VrmManifestIssue, type VrmManifestIssueCode, type VrmMaterialKind, type VrmMaterialKindRule, type VrmMaterialLike, type VrmModelFormat, type VrmModelInspector, type VrmModelLoadOptions, type VrmModelLoader, type VrmModelSource, type VrmMotionDiagnostics, type VrmMotionOptions, VrmMotionRig, type VrmNodeLike, VrmOutlineManager, VrmRenderApplier, type VrmRenderApplierOptions, type VrmRestPoseEntry, type VrmRotationAxis, VrmRuntimeLoadError, type VrmSkeletonLike, type VrmSpringBoneManagerLike, type VrmStateBehaviourSpec, type VrmStateDiagnostics, type VrmTextureQualityDiagnostics, type VrmTextureSize, type VrmViewport, type VrmViewportFactory, type VrmVisemeSpec, applyHides, applyOutfitState, attachGarment, blendGradeWeights, buildPbrParameters, buildToonParameters, builtinGazeWord, clampNumber, classifyFaceMorph, classifyVrmMaterial, collectVrmTextures, compareArmatures, createHullMesh, createSeededRandom, createTextureCapPlugin, createVrmAdapter, criticallyDampedStep, defaultVrmModelLoader, defaultVrmViewportFactory, detachGarment, findSkeleton, findSkeletons, fitDirectionalShadowCamera, fitsBodyArmature, lerpNumber, loadVrmModel, modelHasToonMaterials, outlinePixelWidth, parseArmatureSignature, parseVrmAppearance, parseVrmAppearanceManifest, parseVrmBehaviour, parseVrmManifest, registerVrmAdapter, resolveExpressionGaze, setGarmentVisible, toonToonyFactor, valueNoise1D, vrmAppearanceRefusal, walkNodes };
