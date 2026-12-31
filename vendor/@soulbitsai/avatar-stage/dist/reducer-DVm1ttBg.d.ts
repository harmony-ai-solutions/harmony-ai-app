/**
 * Render settings (0.7.0): the style, outline, toon shading, light rig and
 * tone mapping a host sends to the VRM adapter.
 *
 * Every field is optional. No `render`, `{}` or `null` means the built-in
 * defaults, which equal the 0.6.0 look exactly (Soft style, two lights) unless
 * the VRM adapter's model-derived built-in style applies (0.12.1, D309):
 * `resolveRenderSettings(settings, builtInStyle)` uses `builtInStyle` when
 * `style` is absent, and an authored `style` always wins.
 *
 * Two ways in:
 *
 *   - `document.render` carries the effective settings at mount;
 *   - the host action `setRender` carries `{ render: RenderSettings | null }`
 *     later (latest wins, no remount).
 *
 * The host merges an avatar's authored settings (`authoredRender(document)`)
 * with the user's choices using `mergeRender(base, overrides)` and sends the
 * result. This module is renderer-free: no three, no host APIs.
 */
/** The three styles: Soft (`pbr`), Toon, and Anime (the file's own toon materials). */
type RenderStyle = "pbr" | "toon" | "anime";
/** The ten shadow types: the game's seven looks and the mod's three deep-smooth variants. */
type RenderShadowType = "perfectSmooth" | "deepSharp" | "deepSmooth" | "boundary" | "slightSmooth" | "slightSharp" | "none" | "deepSmooth1" | "deepSmooth2" | "deepSmooth3";
/** How an outline takes its colour: the model/part (default) or `outline.color`. */
type RenderOutlineColorMode = "model" | "fixed";
/** The key light's cast-shadow strength: off (no shadow map), soft, or strong. */
type RenderShadowMode = "off" | "soft" | "strong";
/** The five light directions, left to right in 30 degree steps. */
type RenderLightDirection = "left" | "frontLeft" | "front" | "frontRight" | "right";
/** The renderer tone-mapping modes. */
type RenderToneMode = "none" | "neutral" | "agx" | "aces";
declare const RENDER_STYLES: readonly RenderStyle[];
declare const RENDER_SHADOW_TYPES: readonly RenderShadowType[];
declare const RENDER_OUTLINE_COLOR_MODES: readonly RenderOutlineColorMode[];
declare const RENDER_SHADOW_MODES: readonly RenderShadowMode[];
declare const RENDER_LIGHT_DIRECTIONS: readonly RenderLightDirection[];
declare const RENDER_TONE_MODES: readonly RenderToneMode[];
/** Outline settings: width 0..1, colour, density 0..1 and colour mode. */
interface RenderOutlineSettings {
    width?: number;
    color?: string;
    /** 0..1 outline opacity; 1 is the full outline. */
    density?: number;
    /** `"model"` uses the file/part line colour; `"fixed"` uses `outline.color`. */
    colorMode?: RenderOutlineColorMode;
}
/** Shading settings: Toon uses softness/depth/tint/rim; Anime uses type/density/reach/rim. */
interface RenderShadingSettings {
    /** 0 is a crisp edge, 1 the softest gradient. */
    softness?: number;
    /** 0 is no shadow, 1 the full tinted shadow. */
    depth?: number;
    /** The `#rrggbb` colour the shadow leans to. */
    tint?: string;
    /** 0..1 rim light strength. */
    rim?: number;
    /** The game's shadow looks and the mod's three variants (Anime). */
    type?: RenderShadowType;
    /** 0..1 shadow density: 1 the shaded texture in full, 0 no shadow (Anime). */
    density?: number;
    /** 0..2 multiplier on the model's own shadow reach (Anime). */
    reach?: number;
    /** `#rrggbb` shadow colour override; absent keeps the model's own colour. */
    colorOverride?: string;
}
/** Light rig settings. */
interface RenderLightSettings {
    direction?: RenderLightDirection;
    /** Key light elevation above the horizon, in degrees, 5..85. */
    height?: number;
    color?: string;
    /** 1 is today's 1.4 key intensity. */
    strength?: number;
    /** 1 is today's 1.6 ambient intensity. */
    ambient?: number;
    /** Key-light cast shadows: `"off"` (default), `"soft"` or `"strong"`. */
    shadows?: RenderShadowMode;
}
/** Tone mapping settings. */
interface RenderToneSettings {
    /** Renderer exposure, 0.5..2. */
    exposure?: number;
    mode?: RenderToneMode;
}
/** The host-facing render settings: every field optional. */
interface RenderSettings {
    style?: RenderStyle;
    outline?: RenderOutlineSettings;
    shading?: RenderShadingSettings;
    light?: RenderLightSettings;
    tone?: RenderToneSettings;
}
/** Resolved outline settings. */
interface ResolvedRenderOutlineSettings {
    width: number;
    color: string;
    density: number;
    colorMode: RenderOutlineColorMode;
}
/** Resolved shading settings. */
interface ResolvedRenderShadingSettings {
    softness: number;
    depth: number;
    tint: string;
    rim: number;
    type: RenderShadowType;
    density: number;
    reach: number;
    colorOverride: string | null;
}
/** Resolved light rig settings. */
interface ResolvedRenderLightSettings {
    direction: RenderLightDirection;
    height: number;
    color: string;
    strength: number;
    ambient: number;
    shadows: RenderShadowMode;
}
/** Resolved tone mapping settings. */
interface ResolvedRenderToneSettings {
    exposure: number;
    mode: RenderToneMode;
}
/** Every field resolved to a concrete value. */
interface ResolvedRenderSettings {
    style: RenderStyle;
    outline: ResolvedRenderOutlineSettings;
    shading: ResolvedRenderShadingSettings;
    light: ResolvedRenderLightSettings;
    tone: ResolvedRenderToneSettings;
}
/** One validation warning: a field dropped because of type/range. */
interface RenderIssue {
    /** Path such as `outline.width`. */
    path: string;
    /** Human-readable explanation. */
    message: string;
}
/** Result of validating raw render settings. */
interface RenderSettingsValidation {
    /** The valid fields only; unknown keys are ignored. */
    settings: RenderSettings;
    /** One issue per dropped field. */
    issues: RenderIssue[];
}
/** The built-in values (non-style-dependent part of the table). */
declare const RENDER_DEFAULTS: {
    readonly style: "pbr";
    readonly outline: {
        readonly color: "#1f1a2e";
        readonly density: 1;
        readonly colorMode: "model";
    };
    readonly shading: {
        readonly softness: 0.3;
        readonly depth: 0.5;
        readonly tint: "#c08a9a";
        readonly rim: 0.3;
        readonly type: "perfectSmooth";
        readonly density: 1;
        readonly reach: 1;
        readonly colorOverride: null;
    };
    readonly light: {
        readonly direction: "frontRight";
        readonly height: 40;
        readonly color: "#ffffff";
        readonly strength: 1;
        readonly ambient: 1;
        readonly shadows: "off";
    };
    readonly tone: {
        readonly exposure: 1;
        readonly mode: "none";
    };
};
/**
 * Style-dependent built-in defaults (D294 for Toon, D300 for Anime).
 * Soft keeps the 0.8.0 look (`frontRight`, no shadows, no tone change); Toon's
 * picked defaults are the thin outline, crisp shadow edge and light from the
 * left; Anime's picked defaults (D300, proposal B) are `outline.width` 0.2,
 * `tone.mode` neutral, `light.shadows` strong and `shading.type` deepSmooth3,
 * with `light.height` left at the built-in 40 and everything else as before.
 */
declare const RENDER_STYLE_DEFAULTS: {
    readonly pbr: {
        readonly outline: {
            readonly width: 0;
        };
        readonly shading: {
            readonly softness: 0.3;
            readonly type: "perfectSmooth";
        };
        readonly light: {
            readonly direction: "frontRight";
            readonly height: 40;
            readonly shadows: "off";
        };
        readonly tone: {
            readonly mode: "none";
        };
    };
    readonly toon: {
        readonly outline: {
            readonly width: 0.25;
        };
        readonly shading: {
            readonly softness: 0;
            readonly type: "perfectSmooth";
        };
        readonly light: {
            readonly direction: "left";
            readonly height: 40;
            readonly shadows: "off";
        };
        readonly tone: {
            readonly mode: "none";
        };
    };
    readonly anime: {
        readonly outline: {
            readonly width: 0.2;
        };
        readonly shading: {
            readonly softness: 0.3;
            readonly type: "deepSmooth3";
        };
        readonly light: {
            readonly direction: "frontRight";
            readonly height: 40;
            readonly shadows: "strong";
        };
        readonly tone: {
            readonly mode: "neutral";
        };
    };
};
/** `outline.width` default depends on the style. */
declare const RENDER_OUTLINE_WIDTH_DEFAULTS: Readonly<Record<RenderStyle, number>>;
/** Built-in defaults for soft shading depth/tint/rim stay shared. */
/**
 * Shadow looks measured from the game's 256-pixel half-Lambert ramps
 * (`u = dot * 0.5 + 0.5`: 0 is the shade end, 1 the lit end). A ramp's shape
 * is a smoothstep edge over a span around its 50 % boundary:
 *
 * - `boundary` is the measured 50 % crossing in u;
 * - `width` is the measured 10-90 % crossing width in u;
 * - `span` is the shader span, `width / 0.61` (a smoothstep's 10-90 % width
 *   is 0.61 of its span), clamped to 0.01..1;
 * - `boundary` is the exception: the game's ramp has a black line and a mid
 *   plateau that one edge cannot draw, so it keeps the 15-2 approximation (a
 *   crisp thin band at 0.5 with the per-material reach halved);
 * - `none` stays lit only (density forced to zero).
 *
 * The type sets the boundary and softness for every material; each material's
 * authored shift and `shading.reach` still shift its boundary.
 */
interface RenderShadowTypeRule {
    /** 50 % crossing in half-Lambert u (0 shade, 1 lit). */
    boundary: number;
    /** Measured 10-90 % crossing width in u. */
    width: number;
    /** Smoothstep edge span in u: `width / 0.61`, clamped to 0.01..1. */
    span: number;
    /** No shadow at all (density forced to zero). */
    noShadow?: boolean;
    /** Multiplier on the per-material reach shift (the boundary approximation). */
    reachScale?: number;
}
declare const RENDER_SHADOW_TYPE_RULES: Readonly<Record<RenderShadowType, RenderShadowTypeRule>>;
/** Cast-shadow strength per mode: 0 off, about 0.6 soft, 1 strong. */
declare const RENDER_SHADOW_STRENGTHS: Readonly<Record<RenderShadowMode, number>>;
/** One fixed PCF filter softness for the cast shadow map (in shadow-map texels). */
declare const RENDER_SHADOW_RADIUS = 2;
/** Fully resolved defaults for Soft (today's look). */
declare const DEFAULT_RENDER_SETTINGS: ResolvedRenderSettings;
/**
 * Validate raw render settings. Unknown keys are ignored; a field of the wrong
 * type or outside its range is dropped with one issue; every other valid field
 * still applies. Top-level `null` / `undefined` is the empty settings.
 */
declare function validateRenderSettings(value: unknown): RenderSettingsValidation;
/**
 * Resolve validated/partial settings against the built-in defaults. Invalid
 * fields are dropped silently here (use `validateRenderSettings` for issues).
 *
 * 0.12.1 (D309): `builtInStyle` overrides the built-in style when the settings
 * do not author `style` (the VRM adapter passes the model-derived style:
 * `"anime"` when the loaded model has at least one toon material, else
 * `"pbr"`). An authored `style` always wins; the default stays Soft (`"pbr"`),
 * so direct callers keep the 0.10.0 behaviour.
 */
declare function resolveRenderSettings(settings?: RenderSettings | null | unknown, builtInStyle?: RenderStyle): ResolvedRenderSettings;
/**
 * Deep-merge two render settings: every defined field of `overrides` replaces
 * the same field of `base`; nested objects merge field by field. Neither input
 * is mutated; `null`/`undefined` is the empty settings. Unknown/invalid fields
 * are dropped (use `validateRenderSettings` for warning details).
 */
declare function mergeRender(base?: RenderSettings | null | unknown, overrides?: RenderSettings | null | unknown): RenderSettings;
/**
 * The authored render settings of an appearance document (or legacy resolved
 * look): `body.manifest.render` in form B, `look.manifest.render` in forms R/S.
 * A missing or invalid one yields `{}`; issues (if an array is passed) receive
 * the dropped-field warnings. `document.render` is the host's effective
 * settings, not authored, and is not read here.
 */
declare function authoredRender(document: unknown, issues?: RenderIssue[]): RenderSettings;
/** Built-in elevation of every style's key light above the horizon, in degrees. */
declare const LIGHT_ELEVATION_DEG = 40;
/** Valid `light.height` range in degrees above the horizon. */
declare const LIGHT_HEIGHT_MIN_DEG = 5;
declare const LIGHT_HEIGHT_MAX_DEG = 85;
/** Horizontal angle of each direction from front (+Z), positive to the right (+X). */
declare const LIGHT_DIRECTION_ANGLES_DEG: Readonly<Record<RenderLightDirection, number>>;
/** The key light radius: `|(1, 2, 2)|` = 3. */
declare const LIGHT_RADIUS = 3;
/** `frontRight` is exactly today's `(1, 2, 2)` position. */
declare const FRONT_RIGHT_LIGHT_POSITION: readonly [1, 2, 2];
/**
 * The key light position for a direction: radius 3 at the requested elevation
 * (default 40 degrees above the horizon) and the table's horizontal angle;
 * `frontRight` at the default elevation is exactly today's `(1, 2, 2)`.
 */
declare function lightDirectionPosition(direction: RenderLightDirection, heightDegrees?: number): readonly [number, number, number];
/** The mirrored direction on the other side of the front (used for the fill). */
declare function oppositeLightDirection(direction: RenderLightDirection): RenderLightDirection;

/**
 * The shared **view contract**: zoom/pan focus presets, the view transform
 * math every adapter implements, the pure auto-zoom selector and the
 * gesture helpers used by hosts (WebView stage).
 *
 * Framework-agnostic and side-effect-free: no DOM, no host APIs, no clock.
 * Every adapter (Rive today; sheet explicitly `unsupported`; a 3D/VRM adapter
 * later) implements `StageAdapter.setView(target, {durationMs})` against the
 * same types, and every host can compute the same view geometry from the same
 * helpers.
 *
 * ## Coordinates
 *
 * `center` is a point in **normalised artboard coordinates**: `[0, 0]` is the
 * artboard's top-left corner, `[1, 1]` its bottom-right corner, `[0.5, 0.5]`
 * its centre. `scale` is magnification relative to the whole-artboard fit
 * (`1` = the entire artboard visible, i.e. the pre-0.2.0 rendering; `2` =
 * 2x). The stage viewport is always what the view is centred in.
 *
 * ## Manifest grammar (`views`)
 *
 * ```json
 * {
 *   "views": {
 *     "body": { "center": [0.5, 0.5], "scale": 1.0 },
 *     "face": { "center": [0.5, 0.17], "scale": 2.4 }
 *   }
 * }
 * ```
 *
 * A manifest without `views` gets the defaults below (`body` = the identity
 * view, `face` = upper-centre at 2x) so a 0.1.3-era manifest renders exactly as
 * before at rest. When a manifest carries `anchors` with a face/head point and
 * no explicit `face` view, the face preset is derived from that anchor.
 */
/** A focus preset: artboard point to centre on + magnification. */
interface ViewPreset {
    /** Artboard point to centre, normalised 0..1 from the top-left. */
    center: [number, number];
    /** Magnification relative to the whole-artboard fit (1 = full artboard). */
    scale: number;
}
/** A named preset (`"face"`) or an explicit geometry. */
type ViewTarget = string | ViewPreset;
/** Who last selected the view. */
type ViewSource = "default" | "auto" | "gesture" | "host";
/** The view half of `AvatarStageState`. */
interface StageViewState {
    /** Eased view currently presented (equals `target` at rest). */
    current: ViewPreset;
    /** View the selector/host/gesture last asked for. */
    target: ViewPreset;
    /** Named preset the target came from (`null` for explicit geometry). */
    name: string | null;
    /** What selected the target. */
    source: ViewSource;
    /** True while a user gesture override holds (cleared by the next speaking or strong-expression event). */
    override: boolean;
}
/** Named view presets resolved from a manifest (always includes body + face). */
type ViewPresets = Record<string, ViewPreset>;
/** View transition result an adapter returns from `setView`. */
type ViewApplyResult = {
    ok: true;
    view: ViewPreset;
    applied: boolean;
} | {
    ok: false;
    code: ViewApplyErrorCode;
    reason: string;
};
type ViewApplyErrorCode = "unsupported" | "unknown_view" | "invalid_view" | "destroyed";
/** Options for `StageAdapter.setView`. `durationMs` 0 (or omitted) = snap. */
interface ViewApplyOptions {
    /** Easing duration in ms. `0` = snap (gestures, reduced motion). */
    durationMs?: number;
}
/** Fitted geometry for gesture math (CSS px in the gesture target's space). */
interface ViewMetrics {
    /** Stage viewport size. */
    viewport: {
        width: number;
        height: number;
    };
    /** Whole-artboard contain-fit box size inside the viewport (scale 1). */
    content: {
        width: number;
        height: number;
    };
}
/** Axis-aligned box (mirrors Rive's `AABB`). */
interface ViewBox {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}
type ViewFitKind = "contain" | "cover" | "fill";
/** Default presets when a rig declares none (owner decision 2026-12-15). */
declare const VIEW_DEFAULTS: Readonly<Record<"body" | "face", ViewPreset>>;
/** Interactive scale limits: never zoom out past the whole artboard, max 4x. */
declare const VIEW_SCALE_LIMITS: {
    readonly min: 1;
    readonly max: 4;
};
/** Default ease duration for automatic/host transitions (owner: ≈0.5 s). */
declare const VIEW_TRANSITION_MS = 500;
/** Default hold after activity before returning to the body view (owner: ≈1.2 s). */
declare const VIEW_HOLD_MS = 1200;
declare const VIEW_BODY_NAME = "body";
declare const VIEW_FACE_NAME = "face";
/** Copy a preset so callers can never mutate shared defaults. */
declare function cloneViewPreset(view: ViewPreset): ViewPreset;
/**
 * Clamp a preset: scale into `[1, maxScale]` (default 4), each centre
 * coordinate into `[0, 1]` (the centre stays inside the artboard).
 */
declare function clampViewPreset(view: ViewPreset, options?: {
    maxScale?: number;
}): ViewPreset;
/**
 * Tolerant parse of one authored preset. Returns `null` for junk; valid values
 * are normalised (centre clamped into the artboard, scale at least 1).
 */
declare function parseViewPreset(raw: unknown): ViewPreset | null;
/** One structured note from parsing the manifest `views` object. */
interface ViewPresetIssue {
    /** Offending view name (empty when the whole `views` value is malformed). */
    name: string;
    message: string;
}
/** Result of parsing an authored `views` object. */
interface ViewPresetParseResult {
    /** Declared presets that parsed cleanly (no defaults filled in). */
    declared: ViewPresets;
    issues: ViewPresetIssue[];
}
/** Parse the authored `views` object, tolerating junk (`views` not an object, bad entries). */
declare function parseViewPresets(raw: unknown): ViewPresetParseResult;
/**
 * Resolve the complete preset table for a manifest: the defaults (`body`,
 * `face`, the latter derived from `anchors` when available), overlaid with
 * every declared `views` entry. Never throws; malformed entries are skipped.
 *
 * Backwards compatibility: a manifest with no `views` returns exactly the
 * documented defaults (`body` = identity, `face` = `{[0.5,0.22], 2}` unless an
 * anchor derives it), so 0.1.3-era manifests parse and render unchanged.
 */
declare function resolveViewPresets(rawViews?: unknown, anchors?: unknown): ViewPresets;
/** Resolve a named or explicit target against a preset table (null when unknown/invalid). */
declare function resolveViewTarget(presets: Readonly<Record<string, ViewPreset>>, target: ViewTarget): ViewPreset | null;
/** Geometry equality (small epsilon for eased floats). */
declare function viewsEqual(a: ViewPreset, b: ViewPreset, epsilon?: number): boolean;
declare function viewPresetsEqual(a: ViewPreset, b: ViewPreset, epsilon?: number): boolean;
/** Cubic ease-in-out on `[0,1]` (smooth start/end, halfway at 0.5). */
declare function easeInOutCubic(t: number): number;
/** Linear interpolation of two presets at raw progress `t` (no easing applied). */
declare function lerpViewPreset(from: ViewPreset, to: ViewPreset, t: number): ViewPreset;
/** One in-flight view transition (pure data; advanced by dt, never by wall clock). */
interface ViewTransition {
    from: ViewPreset;
    to: ViewPreset;
    durationMs: number;
    elapsedMs: number;
}
/** Start a transition. `durationMs <= 0` still returns a done transition (sample snaps). */
declare function startViewTransition(from: ViewPreset, to: ViewPreset, durationMs: number): ViewTransition;
/** Raw progress `0..1`. */
declare function viewTransitionProgress(transition: ViewTransition): number;
/** Eased view at the transition's current elapsed time. */
declare function sampleViewTransition(transition: ViewTransition): ViewPreset;
/** Advance a transition by `dtMs`. `transition === null` means "at rest". */
declare function stepViewTransition(transition: ViewTransition | null, dtMs: number): {
    transition: ViewTransition | null;
    view: ViewPreset | null;
    done: boolean;
};
/** Tuning knobs for the auto-zoom selector. */
interface AutoZoomOptions {
    /** Hold the face view this long after the last activity (ms). Default 1200. */
    holdMs?: number;
    /** Transition duration hint (ms) for auto changes. Default 500. */
    transitionMs?: number;
    /** View shown while speaking/reacting. Default `"face"`. */
    faceView?: string;
    /** View shown when idle. Default `"body"`. */
    bodyView?: string;
    /** Expression key that is never a strong reaction. Default `"neutral"`. */
    neutralKey?: string;
}
/** Inputs to `selectAutoView` — all derived from stage state + host clock. */
interface AutoZoomInput {
    /** `state.speaking.active`. */
    speaking: boolean;
    /** `state.expression.key`. */
    expressionKey: string;
    /** True when the expression key changed since the previous evaluation. */
    expressionChanged: boolean;
    /**
     * Host-clock ms of the last activity: speaking start/stop or a strong
     * (non-neutral) expression change. `null` = nothing has happened yet.
     */
    lastActivityAt: number | null;
    /** Host-clock ms now. */
    now: number;
    /** True while a user gesture override is active (`state.view.override`). */
    override: boolean;
}
type AutoZoomReason = "override" | "speaking" | "reaction" | "hold" | "idle";
interface AutoZoomDecision {
    /** Target view name; `null` = keep the current (user) view — override holds. */
    view: string | null;
    reason: AutoZoomReason;
    /** True while the face view should be held (speaking, reaction or hold window). */
    active: boolean;
    /** Remaining hold ms (`0` when not holding or while speaking). */
    remainingHoldMs: number;
}
/**
 * Pure auto-zoom selector. Truth table (evaluated top to bottom):
 *
 *   | speaking | override | strong reaction | within hold | view   | reason    |
 *   |----------|----------|-----------------|-------------|--------|-----------|
 *   | any      | true     | any             | any         | null   | override  |
 *   | true     | false    | any             | any         | face   | speaking  |
 *   | false    | false    | yes             | any         | face   | reaction  |
 *   | false    | false    | no              | yes         | face   | hold      |
 *   | false    | false    | no              | no          | body   | idle      |
 *
 * A "strong reaction" is `expressionChanged && expressionKey !== neutralKey`
 * (a non-neutral key arriving). A user gesture override (`override: true`)
 * wins until the reducer clears it on the next speaking or strong-expression
 * event. The selector never triggers by itself: callers compare `view` with
 * the current target and only transition when it actually changes (so an
 * in-flight transition is never restarted by repeated evaluations).
 */
declare function selectAutoView(input: AutoZoomInput, options?: AutoZoomOptions): AutoZoomDecision;
/** Classify a fit enum/option name into the three cases the view math handles. */
declare function viewFitKind(fitName: string | null | undefined): ViewFitKind;
/**
 * Compute the **frame** to hand to Rive's `renderer.align(fit, alignment,
 * frame, content)` so the view is applied inside the existing alignment step
 * with the runtime's own fit math left intact.
 *
 * Derivation (alignment assumed centred — the adapter default):
 * `align` maps a normalised artboard point `p` to
 * `frame.min + fitOffset + s0 * p * contentSize`, and a renderer viewing the
 * whole transform wants `D(p) = viewportCenter + scale * fittedContent * (p - view.center)`.
 * Scaling the frame box by `scale` and shifting its centre so the focus point
 * lands on the frame centre produces exactly that mapping.
 *
 * At the identity view (`center [0.5, 0.5]`, `scale 1`) the returned frame is
 * the input frame exactly, so a pre-0.2.0 manifest renders unchanged.
 */
declare function viewFrameForAlign(frame: ViewBox, content: ViewBox, view: ViewPreset, fit?: ViewFitKind): ViewBox;
/**
 * The whole-artboard fit box size (px) inside a viewport: the aligned content
 * box at scale 1, used as the mapping base by gestures.
 */
declare function fitContentSize(viewport: {
    width: number;
    height: number;
}, artboard: {
    width: number;
    height: number;
}, fit?: ViewFitKind): {
    width: number;
    height: number;
};
/**
 * Where a normalised artboard point currently lands in viewport px.
 * `fitted` is the scale-1 whole-artboard box size (`fitContentSize`).
 */
declare function viewPointToScreen(point: [number, number], view: ViewPreset, fitted: {
    width: number;
    height: number;
}, viewport: {
    width: number;
    height: number;
}): [number, number];
/** Inverse of `viewPointToScreen`: which artboard point sits under a viewport px. */
declare function screenToViewPoint(point: [number, number], view: ViewPreset, fitted: {
    width: number;
    height: number;
}, viewport: {
    width: number;
    height: number;
}): [number, number];
/**
 * Pan: the finger dragged `(dxPx, dyPx)` viewport px; the image follows the
 * finger, so the centre moves opposite. Result clamped (centre in artboard,
 * scale in `[1, maxScale]`).
 */
declare function panViewBy(view: ViewPreset, dxPx: number, dyPx: number, fitted: {
    width: number;
    height: number;
}, options?: {
    maxScale?: number;
}): ViewPreset;
/**
 * Pinch: two pointers moved from `(startCentroid, startDistance)` to
 * `(currentCentroid, currentDistance)`. The artboard point under the start
 * centroid stays under the current centroid (so pinch also pans); scale is
 * clamped to `[1, maxScale]`, centre into the artboard.
 */
declare function pinchView(start: ViewPreset, startCentroid: [number, number], startDistance: number, currentCentroid: [number, number], currentDistance: number, fitted: {
    width: number;
    height: number;
}, viewport: {
    width: number;
    height: number;
}, options?: {
    maxScale?: number;
}): ViewPreset;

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
    /** Stage-local view selection: named preset / explicit geometry / gesture (0.2.0). */
    readonly VIEW_CHANGE: "view_change";
    /** Host garment switch on the mounted form B outfit, without a remount (0.5.0). */
    readonly SET_GARMENTS: "setGarments";
    /** Host blink switch: enables or disables the stage blink scheduler (0.6.0). */
    readonly SET_BLINK: "setBlink";
    /** Host render settings: style, outline, shading, light and tone (0.7.0). */
    readonly SET_RENDER: "setRender";
    /** Host pose probe for the emulator run (0.14.0; test aid, not persisted). */
    readonly SET_POSE_PROBE: "setPoseProbe";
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
    /** Dominant emotion name; the core keeps it as `expression.dominantEmotion`. */
    dominant_emotion?: string;
    /**
     * Dominant emotion intensity on the engine's 0..10 scale (D303); the core
     * keeps `dominant_intensity / 10` clamped to 0..1 as `expression.intensity`
     * (1 when absent).
     */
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
/**
 * `view_change` (stage-local) — select the stage view (0.2.0).
 *
 * Explicit-set / hold semantics, mirroring `stance_key` on
 * `AI_EXPRESSION_UPDATE`:
 *   - `view` omitted (`undefined`)  -> hold: nothing changes (override included);
 *   - `view: null` or `""`         -> clear to the default `body` view (override off);
 *   - `view: "<name>"` / geometry  -> explicitly set (resolved against the
 *     manifest `views`; the reducer falls back to the built-in defaults).
 *
 * `source` defaults to `"host"`; `override` defaults to true for explicit
 * selections (`gesture`/`host`) and false for `auto`/`default` — an explicit
 * view (a pinch, double-tap or host command) wins over auto-zoom until the
 * next speaking or strong-expression event clears the override in the
 * reducer. Pass `override: false` to hand the view back to auto-zoom.
 * `durationMs` is a hint for the stage's easing (0 = snap); the reducer itself
 * never times it.
 */
interface ViewChangePayload {
    view?: string | ViewPreset | null;
    /** Optional recorded name (set by the stage when resolving a named preset). */
    name?: string | null;
    source?: "default" | "auto" | "gesture" | "host";
    override?: boolean;
    durationMs?: number;
}
interface ViewChangeEvent extends StageEventBase {
    type: "view_change";
    payload?: ViewChangePayload;
}
/**
 * The host garment switch action (0.5.0): which garments of the mounted form B
 * outfit are on and which are off, by library item id, for one appearance.
 *
 * The stage validates it, warns on a malformed action, and hands it to the
 * mounted adapter without remounting anything. Forms R and S ignore it. An
 * `appearance_id` that is not the mounted appearance is ignored with a warning
 * (the host re-seeds in that case); ids that belong to no loaded garment are
 * ignored with a warning.
 */
interface SetGarmentsPayload {
    /** Appearance binding id the switch targets. */
    appearance_id: string;
    /** Library item ids of the garments that are on. */
    garments: string[];
    /** Library item ids of the garments that are off. */
    garments_off: string[];
}
/** `setGarments` (host, stage-local): switch garments without a remount. */
interface SetGarmentsEvent extends StageEventBase {
    type: "setGarments";
    payload: SetGarmentsPayload;
}
/**
 * The host blink switch (0.6.0): `{ enabled: boolean }`, default enabled.
 * Disabled stops the blink scheduler at once and leaves the face as it is;
 * expression, visemes, stance and idle are untouched; no remount.
 */
interface SetBlinkPayload {
    enabled: boolean;
}
/** `setBlink` (host, stage-local): turn the stage blink scheduler on or off. */
interface SetBlinkEvent extends StageEventBase {
    type: "setBlink";
    payload: SetBlinkPayload;
}
/**
 * The host render settings action (0.7.0): `{ render: RenderSettings | null }`.
 * Latest wins, no remount; `null` (like `{}` or absent) means the built-in
 * defaults (today's Soft look). The host merges authored settings with the
 * user's choices and sends the result; the stage only applies.
 */
interface SetRenderPayload {
    render: RenderSettings | null;
}
/** `setRender` (host, stage-local): apply render settings to the mounted adapter. */
interface SetRenderEvent extends StageEventBase {
    type: "setRender";
    payload: SetRenderPayload;
}
/** Pose-probe clamp limits in degrees (0.14.0). */
declare const POSE_PROBE_LIMITS: {
    readonly head: 60;
    readonly hips: 45;
};
/**
 * The host pose probe action (0.14.0, a test aid for the emulator run):
 * additive rotations in degrees on the humanoid `head` and `hips` bones.
 * Absent or `null` fields mean 0; head axes clamp to ±60°, `hipsYaw` to ±45°.
 */
interface SetPoseProbePayload {
    headYaw?: number | null;
    headPitch?: number | null;
    headRoll?: number | null;
    hipsYaw?: number | null;
}
/** The four probe angles in degrees (applied or target). */
interface PoseProbeAngles {
    headYaw: number;
    headPitch: number;
    headRoll: number;
    hipsYaw: number;
}
/** One dropped pose-probe field. */
interface PoseProbeIssue {
    path: string;
    message: string;
}
/** `setPoseProbe` (host, stage-local): set the additive head/hips probe. */
interface SetPoseProbeEvent extends StageEventBase {
    type: "setPoseProbe";
    payload: SetPoseProbePayload;
}
/** Every event the stage reducer consumes or the stage emits toward the engine. */
type StageEvent = AiExpressionUpdateEvent | AppearanceUpdateEvent | ExpressionSetEvent | EntityUtteranceEvent | EntityUtteranceEditEvent | SttSpeechEvent | TypingIndicatorEvent | AvatarRequestCapabilitiesEvent | AvatarRegisterEvent | AvatarPresenceRejectedEvent | SnapshotEvent | HostVisemeEvent | HostPlaybackEvent | ViewChangeEvent | SetGarmentsEvent | SetBlinkEvent | SetRenderEvent | SetPoseProbeEvent;
type StageEventType = StageEvent["type"];
/** All event type strings the stage understands (engine + stage-local). */
declare const STAGE_EVENT_TYPES: readonly StageEventType[];
/**
 * Validate a `setRender` action payload: an object carrying `render`, which is
 * `null` or a render-settings object. `null` means a malformed payload (the
 * reducer warns `unhandled_event`); fields of the wrong type or outside range
 * inside `render` are dropped and reported through `issues` (when given), and
 * the rest applies.
 */
declare function parseSetRenderPayload(value: unknown, issues?: RenderIssue[]): SetRenderPayload | null;
/**
 * Validate and normalize a `setPoseProbe` action payload (0.14.0). Returns
 * `null` when the value is not an object; otherwise the valid provided fields
 * only (absent fields mean 0 at the rig). `null` means 0; finite numbers are
 * clamped to the head ±60 / hips ±45 limits; a non-number field is dropped
 * and reported through `issues` (when given). An empty object stays empty:
 * the rig treats it as an immediate zero.
 */
declare function parseSetPoseProbePayload(value: unknown, issues?: PoseProbeIssue[]): SetPoseProbePayload | null;
/** Validate a `setBlink` action payload: `{ enabled: boolean }`, else `null`. */
declare function parseSetBlinkPayload(value: unknown): SetBlinkPayload | null;
/**
 * Validate and normalize a `setGarments` action payload. Returns `null` when
 * the value is not an object, `appearance_id` is not a non-empty string, or
 * `garments` / `garments_off` is not an array of strings; empty arrays are
 * allowed. Ids are trimmed, empty ids skipped and duplicates collapsed while
 * keeping order.
 */
declare function parseSetGarmentsPayload(value: unknown): SetGarmentsPayload | null;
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
type StageWarningCode = "unknown_expression_key" | "unknown_stance_key" | "malformed_expression_keys" | "malformed_stance_keys" | "foreign_entity" | "invalid_amplitude" | "unknown_viseme" | "unknown_view" | "invalid_view" | "invalid_render" | "invalid_pose_probe" | "unhandled_event";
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
    /**
     * Engine intensity on the stage's 0..1 scale (0.11.0, D303): the engine's
     * `dominant_intensity` (0..10) divided by 10 and clamped; `1` when absent.
     */
    intensity: number;
    /** Engine `dominant_emotion` telemetry, when present (0.11.0). */
    dominantEmotion: string | null;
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
/** The kind of gaze target the rig is following (0.15.0). */
type GazeTargetKind = "user" | "glance" | "thinking" | "expression" | "none";
/**
 * The applied gaze, reported by the adapter (0.15.0): the target kind, the
 * gaze angle relative to the user in degrees (yaw, pitch), and the share of it
 * the head follows.
 */
interface StageGazeState {
    kind: GazeTargetKind;
    /** Degrees relative to the user (positive yaw is her right, positive pitch up). */
    yaw: number;
    pitch: number;
    /** Share of the gaze pose the neck and head follow (0..1). */
    headShare: number;
}
/** The idle mode the adapter is running (0.15.0): the life layer, the 0.14.0 sines, or none. */
type LifeIdleMode = "life" | "sine" | "none";
/** The life-layer report the stage mirrors into the snapshot (0.15.0). */
interface StageLifeState {
    idle: LifeIdleMode;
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
    /** Zoom/view state (0.2.0): eased current view, target and gesture override. */
    view: StageViewState;
    /**
     * Effective built-in render style reported by the mounted adapter (0.12.1,
     * D309): `"anime"` when the loaded model has at least one toon material,
     * else `"pbr"`; `null` when the adapter reports none (Rive, sheet, before a
     * model load). The host reads it as the avatar's own default style.
     */
    builtInStyle: RenderStyle | null;
    /**
     * Applied pose probe (0.14.0): the smoothed additive head/hips rotations in
     * degrees reported by the adapter, all 0 when unset. A test aid for the
     * emulator run; not persisted and not part of any manifest.
     */
    poseProbe: PoseProbeAngles;
    /**
     * Applied gaze (0.15.0): the target kind, the applied yaw/pitch relative to
     * the user in degrees and the head share, mirrored from the adapter.
     */
    gaze: StageGazeState;
    /** Life layer report (0.15.0): the idle mode the adapter runs. */
    life: StageLifeState;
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
/**
 * Replace `state.view.current` with the eased value the stage tick computed
 * (pure; returns the same state when unchanged). `current` is the only field
 * that moves without an event — the reducer itself never reads a clock.
 */
declare function setViewCurrent(state: AvatarStageState, current: ViewPreset): AvatarStageState;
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

export { type HostVisemeEvent as $, type AvatarStageState as A, BRIDGE_ENVELOPE_VERSION as B, type AvatarPresenceRejectedEvent as C, type AvatarRegisterEvent as D, type AvatarRequestCapabilitiesEvent as E, CANONICAL_VISEMES as F, type CharacterAppearanceSync as G, type CharacterExpressionPayload as H, DEFAULT_RENDER_SETTINGS as I, ENGINE_EVENT_TYPE as J, type EffectiveSet as K, type LifeIdleMode as L, type EffectiveSetEntry as M, type EngineEventType as N, type EntityUtteranceEditEvent as O, type PoseProbeAngles as P, type EntityUtteranceEvent as Q, type ResolvedRenderSettings as R, type SetBlinkPayload as S, type EnvelopeOptions as T, type ExpressionSetEvent as U, type Viseme as V, type ExpressionSetPayload as W, type ExpressionSetRef as X, FRONT_RIGHT_LIGHT_POSITION as Y, type GazeTargetKind as Z, type HostPlaybackEvent as _, type ViewPresets as a, type SttSpeechEvent as a$, type InitialStateOptions as a0, LIGHT_DIRECTION_ANGLES_DEG as a1, LIGHT_ELEVATION_DEG as a2, LIGHT_HEIGHT_MAX_DEG as a3, LIGHT_HEIGHT_MIN_DEG as a4, LIGHT_RADIUS as a5, type MouthCompositeHooks as a6, type MouthFrame as a7, type MouthWriteGuard as a8, NEUTRAL_EXPRESSION_KEY as a9, type RenderShadowType as aA, type RenderShadowTypeRule as aB, type RenderToneMode as aC, type RenderToneSettings as aD, type RequestCapabilitiesPayload as aE, type ResolvedRenderLightSettings as aF, type ResolvedRenderOutlineSettings as aG, type ResolvedRenderShadingSettings as aH, type ResolvedRenderToneSettings as aI, type RmsOptions as aJ, STAGE_EVENT_TYPES as aK, STAGE_LOCAL_EVENT_TYPE as aL, type SetBlinkEvent as aM, type SetGarmentsEvent as aN, type SetPoseProbeEvent as aO, type SetRenderEvent as aP, type SnapshotEvent as aQ, type StageAppearanceState as aR, type StageEventBase as aS, type StageEventType as aT, type StageExpressionState as aU, type StageLocalEventType as aV, type StageSpeakingState as aW, type StageState as aX, type StageViewState as aY, type StageVocabulary as aZ, type StageWarningCode as a_, POSE_PROBE_LIMITS as aa, type PoseProbeIssue as ab, type PresenceRejectedPayload as ac, type PresenceSummary as ad, RENDER_DEFAULTS as ae, RENDER_LIGHT_DIRECTIONS as af, RENDER_OUTLINE_COLOR_MODES as ag, RENDER_OUTLINE_WIDTH_DEFAULTS as ah, RENDER_SHADOW_MODES as ai, RENDER_SHADOW_RADIUS as aj, RENDER_SHADOW_STRENGTHS as ak, RENDER_SHADOW_TYPES as al, RENDER_SHADOW_TYPE_RULES as am, RENDER_STYLES as an, RENDER_STYLE_DEFAULTS as ao, RENDER_TONE_MODES as ap, type RegisterEntryPayload as aq, type RegisterPayload as ar, type RenderIssue as as, type RenderLightDirection as at, type RenderLightSettings as au, type RenderOutlineColorMode as av, type RenderOutlineSettings as aw, type RenderSettingsValidation as ax, type RenderShadingSettings as ay, type RenderShadowMode as az, type SetRenderPayload as b, startViewTransition as b$, type TopEmotionEntry as b0, type TypingIndicatorEvent as b1, type TypingIndicatorPayload as b2, type UtterancePayload as b3, VIEW_BODY_NAME as b4, VIEW_DEFAULTS as b5, VIEW_FACE_NAME as b6, VIEW_HOLD_MS as b7, VIEW_SCALE_LIMITS as b8, VIEW_TRANSITION_MS as b9, isStageEvent as bA, isStageEventType as bB, isViseme as bC, lerpViewPreset as bD, lightDirectionPosition as bE, mergeRender as bF, normalizeViseme as bG, oppositeLightDirection as bH, panViewBy as bI, parseKeyList as bJ, parseSetBlinkPayload as bK, parseSetGarmentsPayload as bL, parseSetPoseProbePayload as bM, parseSetRenderPayload as bN, parseViewPreset as bO, parseViewPresets as bP, pinchView as bQ, reduce as bR, reduceAll as bS, resolveRenderSettings as bT, resolveViewPresets as bU, resolveViewTarget as bV, rmsAmplitude as bW, sampleViewTransition as bX, screenToViewPoint as bY, selectAutoView as bZ, setViewCurrent as b_, VISEME_ALIASES as ba, VRM1_FALLBACK_OF_VISEME as bb, VRM1_PRESET_OF_VISEME as bc, VRM1_VISEME_PRESETS as bd, type ViewApplyErrorCode as be, type ViewBox as bf, type ViewChangeEvent as bg, type ViewChangePayload as bh, type ViewFitKind as bi, type ViewPresetIssue as bj, type ViewPresetParseResult as bk, type ViewTransition as bl, VisemeOrderError as bm, type Vrm1VisemePreset as bn, applySnapshot as bo, authoredRender as bp, clampViewPreset as bq, cloneViewPreset as br, compositeVisemesLast as bs, createInitialState as bt, createMouthWriteGuard as bu, easeInOutCubic as bv, envelopeFromLevels as bw, envelopeStep as bx, fitContentSize as by, fromEngineEvent as bz, type ViewTarget as c, stepViewTransition as c0, toVrm1Preset as c1, validateRenderSettings as c2, viewFitKind as c3, viewFrameForAlign as c4, viewPointToScreen as c5, viewPresetsEqual as c6, viewTransitionProgress as c7, viewsEqual as c8, type ViewApplyOptions as d, type ViewApplyResult as e, type ViewMetrics as f, type ViewPreset as g, type RenderSettings as h, type SetPoseProbePayload as i, type StageGazeState as j, type RenderStyle as k, type SetGarmentsPayload as l, type StageLifeState as m, type StageEvent as n, type ViewSource as o, type StageWarning as p, type AutoZoomOptions as q, type AvatarStateSnapshot as r, type ActiveDyad as s, type AiExpressionUpdateEvent as t, type AppearancePreview as u, type AppearanceUpdateEvent as v, type AppearanceUpdatePayload as w, type AutoZoomDecision as x, type AutoZoomInput as y, type AutoZoomReason as z };
