import { A as AppearanceManifest, a as AppearanceDocument, c as StageMountTarget, d as TransitionReason, S as StageAdapter, b as AdapterCreateOptions, T as TransitionOptions, R as RegisterAdapterOptions } from '../../adapter-CnMn8SLe.cjs';
import { a as ViewPresets, A as AvatarStageState, V as Viseme, b as SetRenderPayload, c as ViewTarget, d as ViewApplyOptions, e as ViewApplyResult } from '../../reducer-DisYnm3T.cjs';

/**
 * `sheet` variant manifest: expression key -> poster + media sources.
 *
 * The R4-adopted shape is:
 *
 * ```json
 * {
 *   "background_token": "studio",
 *   "entries": {
 *     "neutral": {
 *       "poster": "/api/avatar/assets/<id>/poster",
 *       "sources": [
 *         { "url": "/api/avatar/assets/<id>", "mime": "video/mp4", "kind": "clip" },
 *         { "url": "/api/avatar/assets/<id2>", "mime": "video/webm", "kind": "clip" }
 *       ]
 *     }
 *   }
 * }
 * ```
 *
 * ## Tolerance rules
 *
 * The engine's resolved manifest (`GET /api/avatar/library/:id/manifest`) wraps
 * the authored document: `{library_item_id, name, variant, manifest, assets}`.
 * The host may hand either the resolved document or the authored object to the
 * adapter, so this parser looks for `entries` on the object itself, under
 * `manifest` (object *or* JSON string, as `.sba` stores it), and under `sheet`.
 *
 * Asset URLs are opaque (`/api/avatar/assets/:id`, an id-addressed route — not a
 * content hash). Authored manifests may still refer to an asset by its engine id
 * or `content_sha256`; when the resolved `assets` array is present, such
 * references are substituted with the resolved `url` / `poster_url`. Nothing
 * else about a URL is interpreted.
 *
 * Unknown fields are preserved on `raw` and never rejected. A malformed entry is
 * skipped with a warning rather than failing the whole appearance.
 *
 * ## Source ordering
 *
 * Clip sources are ordered MP4 first and WebM second (WebM is a Chromium
 * enhancement, never the sole source), because `<video>` source selection is
 * first-supported-wins. Stills keep their authored order. This is exported so
 * the player can rely on a stable, documented order.
 */

/** Variant id this adapter renders. */
declare const SHEET_VARIANT = "sheet";
/** The two R4 entry kinds. */
declare const SHEET_SOURCE_KINDS: readonly ["still", "clip"];
type SheetSourceKind = (typeof SHEET_SOURCE_KINDS)[number];
/** One playable source of an entry. */
interface SheetSource {
    /** Opaque engine URL (id-addressed asset route) or an author-supplied URL. */
    url: string;
    /** MIME type; `""` when the manifest did not carry one (inferred kind only). */
    mime: string;
    kind: SheetSourceKind;
    /** Stacked-alpha H.264 (colour top half, luma-as-alpha bottom half). */
    stacked: boolean;
}
/** One expression-keyed entry. */
interface SheetEntry {
    /** Expression key this entry answers (`neutral`, `joy`, …). */
    key: string;
    /** Poster URL; `null` when the manifest omitted it (the still itself is used). */
    poster: string | null;
    /** Sources in playback preference order (stills authored order, clips MP4-first). */
    sources: SheetSource[];
    /** Derived: `clip` when any source is a clip, otherwise `still`. */
    kind: SheetSourceKind;
}
/** The parsed sheet manifest. */
interface SheetManifest {
    /** Appearance binding id, when the document carried one. */
    id: string | null;
    /** Library item id, when the document carried one. */
    libraryItemId: string | null;
    /** Stage background token (`background: baked`). Opaque to the adapter. */
    backgroundToken: string | null;
    /** Entry lookup. Insertion order is the authored order. */
    entries: Map<string, SheetEntry>;
    /**
     * Resolved view presets (`views` grammar, 0.2.0): always includes `body`
     * and `face` defaults. Parsed for grammar consistency; the sheet adapter
     * itself reports `setView` as unsupported (no artboard space to anchor on).
     */
    views: ViewPresets;
    /** Human-readable parse notes (never thrown). */
    warnings: string[];
    /** The untouched input document for forward compatibility / diagnostics. */
    raw: unknown;
}
/**
 * Parse any accepted manifest document. Never throws; malformed entries are
 * skipped and reported through `warnings`.
 */
declare function parseSheetManifest(source: unknown): SheetManifest;
/**
 * Convenience: parse a host `AppearanceManifest` or the appearance-level
 * document (variant-owned fields included).
 */
declare function parseSheetAppearance(manifest: AppearanceManifest | AppearanceDocument): SheetManifest;
/**
 * Stable-order sources for playback: stills keep authored order; clips are
 * MP4-first, everything else in the middle, WebM last. Never drops a source.
 */
declare function orderSheetSources(sources: readonly SheetSource[]): SheetSource[];
/** Sources of one kind, in playback preference order. */
declare function sourcesOfKind(entry: SheetEntry, kind: SheetSourceKind): SheetSource[];
/** The source the player should prefer (first clip, else first still). */
declare function preferredSource(entry: SheetEntry): SheetSource | null;
/** Effective entry kind (`clip` when any clip source exists). */
declare function sheetEntryKind(entry: SheetEntry): SheetSourceKind;
/** Why an entry key was chosen. */
type SheetKeyResolutionReason = "exact" | "namespace" | "compound" | "neutral" | "first" | "empty";
/** Result of `resolveEntryKey`. */
interface SheetKeyResolution {
    /** Entry key to render (`null` only when the manifest has no entries at all). */
    key: string | null;
    /** True when `requested` matched an entry exactly. */
    exact: boolean;
    /** True when the adapter had to step toward `neutral` (subset fallback). */
    fallback: boolean;
    reason: SheetKeyResolutionReason;
}
/**
 * Resolve an emitted expression key against the appearance's entry subset.
 *
 * Decision #4: a `neutral` entry is mandatory; if the emitted key is absent the
 * adapter resolves **one step toward neutral**:
 *
 *   1. exact key match;
 *   2. namespace-aware match (open question #13): `plugin:<id>:<key>` finds the
 *      authored bare `key`, and a bare key finds its namespaced spelling;
 *   3. for a compound key (`joy+trust`, `joy & trust`), the first component that
 *      matches (each component namespace-aware);
 *   4. `neutral`;
 *   5. the first entry in authored order (deterministic last resort).
 *
 * Returns `null` when the manifest is empty.
 */
declare function resolveEntryKey(manifest: SheetManifest, requested: string): SheetKeyResolution | null;
/** The key every sheet appearance must carry (decision #4). */
declare const NEUTRAL_KEY = "neutral";
/** All entry keys in authored order (diagnostics/tests). */
declare function sheetEntryKeys(manifest: SheetManifest): string[];

/**
 * `sheet` media player: one DOM media surface per entry plus the R4
 * poster-fade crossfade state machine.
 *
 * ## Why the crossfade looks the way it does
 *
 * R4 §5: a two-`<video>` CSS fade needs **two live decoders** and fails on
 * Android devices that expose exactly one (`MediaCodecInfo` max instances = 1).
 * The adopted technique is a *poster/frozen-frame* fade — the fade fades an
 * image, and playback starts **behind** it:
 *
 *   freeze A (pause, capture its last frame)
 *     -> release A's decoder
 *     -> show B's poster at opacity 0
 *     -> fade B's poster in over the frozen A frame (300/200/0 ms)
 *     -> create B's `<video>` and `play()`
 *     -> on B's first `requestVideoFrameCallback`, drop B's poster
 *
 * The decoder is created *after* the fade, so the budget never needs two
 * decoders — not even mid-transition. "Never start a decode at fade start" is
 * therefore structural, not a timing promise.
 *
 * A paused/frozen frame is only reliable in some engines, so `captureFrozen`
 * copies it to a 2D canvas once (`video.pause()` keeps the last frame, but the
 * element is destroyed immediately after the copy to free its decoder).
 *
 * ## Other pinned behaviours
 *
 *   - Every clip: `muted`, `playsInline`, `disableRemotePlayback`, `loop`.
 *   - Loop seams are tolerated, never hidden: the adapter never assigns
 *     `currentTime` (no seeks near the loop end).
 *   - `prefers-reduced-motion` resolves to a 0 ms budget (snap).
 *   - A missing key is resolved one step toward `neutral` by `manifest.ts`
 *     before the player is asked to show anything.
 *
 * Everything DOM-shaped goes through `SheetSurfaceFactory`, which is injectable:
 * CI runs with fakes and never touches a real decoder.
 */

/** Public log sink (debug events such as the stance no-op). */
type SheetLog = (message: string, detail?: unknown) => void;
/** Inputs that shorten or cancel the crossfade at the adapter boundary. */
interface SheetCrossfadeContext {
    /** `prefers-reduced-motion: reduce` — snap (0 ms). */
    reducedMotion?: boolean;
    /** Phone/low-power heuristic — never exceed the R4 phone ceiling. */
    lowPower?: boolean;
}
/**
 * Resolve the crossfade budget handed to the player. An explicit 0 stays 0
 * (reduced motion); a low-power device is clamped into the R4 phone band,
 * never below the requested value's floor of 0.
 */
declare function resolveSheetCrossfadeMs(requested: number, context?: SheetCrossfadeContext): number;
/**
 * Detect `prefers-reduced-motion: reduce` without assuming a DOM (`globalThis`
 * is the default scope; tests pass a fake).
 */
declare function detectReducedMotion(scope?: {
    matchMedia?: (query: string) => {
        matches?: boolean;
    };
} | null): boolean;
/** Detect a phone / low-memory device from `navigator` (never throws). */
declare function detectLowPowerDevice(navigatorLike?: (Navigator & {
    deviceMemory?: number;
}) | null | undefined): boolean;
/**
 * The `<video>` members the player touches. Deliberately narrow so a fake needs
 * no media stack: CI stubs `requestVideoFrameCallback` and never decodes.
 */
interface SheetVideoElement {
    src: string;
    muted: boolean;
    playsInline: boolean;
    disableRemotePlayback: boolean;
    loop: boolean;
    preload: string;
    poster: string;
    currentTime: number;
    /** Present on real elements; fakes may stub it. */
    videoWidth?: number;
    videoHeight?: number;
    readyState?: number;
    play(): Promise<void> | void;
    pause(): void;
    load?: () => void;
    requestVideoFrameCallback?: (callback: (now: number, metadata: unknown) => void) => number;
    cancelVideoFrameCallback?: (handle: number) => void;
    addEventListener?: (type: string, listener: () => void, options?: unknown) => void;
    removeEventListener?: (type: string, listener: () => void, options?: unknown) => void;
}
/** One rendered surface (poster, still, frozen frame or video). */
interface SheetSurface {
    readonly element: unknown;
    setOpacity(value: number): void;
    remove(): void;
}
/** A playing video surface with the rVFC handoff hook. */
interface SheetVideoSurface extends SheetSurface {
    readonly video: SheetVideoElement;
    readonly playing: boolean;
    play(): Promise<void>;
    pause(): void;
    /** Call `callback` once the first real frame reached the compositor. */
    onFirstFrame(callback: () => void): () => void;
}
/** Options for `createVideo`. */
interface SheetCreateVideoOptions {
    /** Stacked-alpha H.264: colour top half, luma-as-alpha bottom half. */
    stacked: boolean;
    /** Poster attribute (a hint; the player also keeps a poster layer). */
    poster: string | null;
}
/** Everything the player needs from the DOM. Injected so CI uses fakes. */
interface SheetSurfaceFactory {
    /** Create the layer container under the stage target (or `null` headless). */
    createContainer(target: StageMountTarget | null): unknown;
    createImage(url: string, role: "poster" | "still" | "frozen"): SheetSurface;
    /** `sources` are already MP4-first; create one element with `<source>` children. */
    createVideo(sources: readonly SheetSource[], options: SheetCreateVideoOptions): SheetVideoSurface;
    /** Copy the current video frame to a still surface (frozen A). `null` if impossible. */
    captureFrozen(source: SheetVideoSurface): SheetSurface | null;
    destroyContainer?(): void;
}
/** The resident-manager view of one live entry player. */
interface SheetEntryPlayerLike {
    readonly key: string;
    readonly kind: SheetSourceKind;
    play(): Promise<void>;
    pause(): void;
    onFirstFrame(callback: () => void): () => void;
    setOpacity(value: number): void;
    /** Detach/freeze the current picture; the caller owns the returned surface. */
    freezeSurface(): SheetSurface | null;
    destroy(): void;
}
/**
 * One entry's live surface: an `<img>` for a still, a `<video>` (possibly a
 * stacked-alpha canvas) for a clip. Owned by the resident manager, which
 * guarantees at most one instance.
 */
declare class SheetEntryPlayer implements SheetEntryPlayerLike {
    readonly entry: SheetEntry;
    private readonly surfaces;
    readonly key: string;
    readonly kind: SheetSourceKind;
    private surface;
    private transferred;
    constructor(entry: SheetEntry, surfaces: SheetSurfaceFactory, surface: SheetSurface | SheetVideoSurface, kind: SheetSourceKind);
    play(): Promise<void>;
    pause(): void;
    onFirstFrame(callback: () => void): () => void;
    setOpacity(value: number): void;
    /**
     * Freeze the picture before the decoder is released: a still is handed over
     * as-is, a clip is paused and captured to a canvas/still surface.
     */
    freezeSurface(): SheetSurface | null;
    destroy(): void;
    private videoSurface;
}
/**
 * Build the entry player: a clip when the entry has one, otherwise a still
 * (falling back to the poster for poster-only entries).
 */
declare function createSheetEntryPlayer(entry: SheetEntry, surfaces: SheetSurfaceFactory): SheetEntryPlayer | null;
/** What the player needs from the resident manager. */
interface SheetResidentLike {
    preload(key: string): Promise<unknown>;
    acquireLive(key: string, entry: SheetEntry): SheetEntryPlayerLike | null;
    releaseLive(): void;
}
/** The R4 poster-fade sequence. */
type SheetTransitionPhase = "idle" | "freeze" | "poster" | "fade" | "play" | "settled";
/** Observable state, for tests and the adapter's diagnostics. */
interface SheetPlayerSnapshot {
    phase: SheetTransitionPhase;
    targetKey: string | null;
    previousKey: string | null;
    crossfadeMs: number;
    fadeElapsedMs: number;
    fadeProgress: number;
    /** True when the emitted key was not in the appearance subset. */
    fallback: boolean;
    posterVisible: boolean;
    /** Autoplay was refused; the poster stays as the visible frame. */
    playbackBlocked: boolean;
    liveKey: string | null;
    liveKind: SheetSourceKind | null;
    firstFrameCount: number;
    posterHandoffs: number;
    /** Set when the entry could not be created at all. */
    error: string | null;
}
/** Options the adapter passes per show. */
interface SheetShowOptions {
    crossfadeMs: number;
    reason: TransitionReason;
    /** The emitted key was absent and `manifest.ts` stepped toward neutral. */
    fallback?: boolean;
}
/** Constructor options. */
interface SheetPlayerOptions {
    surfaces: SheetSurfaceFactory;
    resident: SheetResidentLike;
    log?: SheetLog;
    onSnapshot?: (snapshot: SheetPlayerSnapshot) => void;
}
/**
 * The crossfade machine. One live entry at a time; the decoder is acquired only
 * after the fade finishes (see the module comment).
 */
declare class SheetPlayer {
    private readonly surfaces;
    private readonly resident;
    private readonly log;
    private readonly onSnapshot;
    private manifest;
    private entryPlayer;
    private poster;
    private outgoing;
    private cancelFirstFrame;
    private targetKey;
    private previousKey;
    private phase;
    private fadeElapsed;
    private fadeBudget;
    private fallback;
    private playbackBlocked;
    private firstFrameCount;
    private posterHandoffs;
    private error;
    private mounted;
    constructor(options: SheetPlayerOptions);
    /** Attach the DOM container under the stage target (idempotent). */
    mount(target: StageMountTarget | null): void;
    /** Swap the appearance: releases the live entry and every pending surface. */
    setManifest(manifest: SheetManifest): void;
    /**
     * Show `key`. Returns `false` for a same-key no-op or an empty manifest.
     * The R4 order is enforced inside: freeze, poster, fade, play, rVFC handoff.
     */
    show(key: string, options: SheetShowOptions): boolean;
    /** Advance the fade by one host frame. Called from `StageAdapter.update`. */
    advance(dtMs: number): void;
    /** The player has no mouth channel: sheet clips carry their own animation. */
    setSpeaking(): void;
    /** Release every surface and the live decoder. Idempotent. */
    destroy(): void;
    snapshot(): SheetPlayerSnapshot;
    /** Current target key (`null` before the first show). */
    get key(): string | null;
    private detachCurrent;
    private createPoster;
    private startTarget;
    private handoffPoster;
    private removeOutgoing;
    /** Read-through helper: keeps TS control-flow from freezing `this.poster` at `null`. */
    private setPosterOpacity;
    private reset;
    private emit;
}
/** Options for the DOM factory. */
interface DomSheetSurfaceFactoryOptions {
    /** Document to create elements in; omitted -> `globalThis.document`. */
    document?: Document | null;
    /** Override `<video>` creation (tests inject a fake with stubbed rVFC). */
    createVideoElement?: (() => SheetVideoElement) | undefined;
    log?: SheetLog | undefined;
}
/**
 * The production factory: layers absolutely-positioned `<img>`/`<video>` (and a
 * stacked-alpha canvas) inside a container inserted **under** the stage canvas.
 */
declare function createDomSheetSurfaceFactory(options?: DomSheetSurfaceFactoryOptions): SheetSurfaceFactory;

/**
 * Resident manager: the R4 budget in code.
 *
 * R4 §6 established that "≤2 entries preloaded" cannot mean "two live
 * decoders": Android devices exist where `MediaCodecInfo` reports a maximum of
 * one concurrent decoder, and iOS pauses a non-visible `<video>` anyway. The
 * adopted budget is:
 *
 *   - **≤1 live decoder** — exactly one `SheetEntryPlayer` may be live.
 *   - **≤1 byte-preloaded entry** — fetched bytes plus a decoded poster, never a
 *     warm decoder.
 *   - **≤2 decoded stills** — cached poster images plus a live still.
 *
 * Eviction order is fixed: **posters → preload → never the live entry**. A
 * transition releases the live entry before asking for the next one, so the
 * decoder count is 0 at the hand-off and never exceeds 1 — including mid-fade.
 *
 * Every mutation funnels through `enforceBudget()`, and `stats()` /
 * `assertBudget()` expose the invariant so CI can assert it directly instead of
 * trusting a comment.
 */

/** The R4 resident limits. */
declare const SHEET_RESIDENT_LIMITS: {
    /** Live clip decoders. Never more than one. */
    readonly liveDecoders: 1;
    /** Byte-preloaded entries (bytes + decoded poster). */
    readonly preloadedEntries: 1;
    /** Decoded still images: poster cache + live still + preloaded poster. */
    readonly decodedStills: 2;
};
/** Limits shape (test overrides may lower them). */
interface SheetResidentLimits {
    liveDecoders: number;
    preloadedEntries: number;
    decodedStills: number;
}
/** Thrown by `assertBudget()` when an invariant is broken (a bug, not a runtime state). */
declare class ResidentBudgetError extends Error {
    readonly stats: ResidentStats;
    readonly limits: SheetResidentLimits;
    constructor(message: string, stats: ResidentStats, limits: SheetResidentLimits);
}
/** A decoded poster image. */
interface DecodedPoster {
    key: string;
    url: string;
    /** `HTMLImageElement`, `ImageBitmap` or a test double. */
    image: unknown;
    width: number | null;
    height: number | null;
}
/** The single byte-preloaded entry. */
interface PreloadedEntry {
    key: string;
    entry: SheetEntry;
    /** Preferred source (MP4-first), or `null` for a poster-only entry. */
    source: SheetSource | null;
    /** Fetched bytes, when the fetch succeeded. */
    bytes: ArrayBuffer | null;
    byteSize: number;
    poster: DecodedPoster | null;
    fetchedAt: number;
    complete: boolean;
}
/** Snapshot of the budget counters. */
interface ResidentStats {
    liveKey: string | null;
    liveKind: SheetSourceKind | null;
    /** 1 for a live clip, 0 for a still / nothing. */
    liveDecoders: number;
    /** Highest `liveDecoders` observed since the last reset (must stay ≤1). */
    liveDecoderHighWater: number;
    preloadKey: string | null;
    preloadedEntries: number;
    preloadByteSize: number;
    posterKeys: string[];
    /** Poster cache + live still + preloaded poster. */
    decodedStills: number;
}
/** Constructor options. */
interface SheetResidentOptions {
    /** Build the entry player; the adapter supplies the real surface factory. */
    createPlayer: (entry: SheetEntry) => SheetEntryPlayerLike | null;
    fetchBytes?: ((url: string) => Promise<ArrayBuffer | null>) | undefined;
    decodePoster?: ((url: string, key: string) => Promise<DecodedPoster | null>) | undefined;
    now?: (() => number) | undefined;
    limits?: Partial<SheetResidentLimits> | undefined;
    log?: SheetLog | undefined;
}
/**
 * Owns the live entry, the byte-preload and the poster cache. All mutations
 * call `enforceBudget()`, so the invariants hold at every observable point.
 */
declare class SheetResidentManager {
    private readonly createPlayer;
    private readonly fetchBytes;
    private readonly decodeImage;
    private readonly now;
    private readonly log;
    private readonly limits;
    private entries;
    private live;
    private preloadEntry;
    private preloadToken;
    /** Insertion order is the LRU order (oldest first). */
    private posters;
    private decoderHighWater;
    constructor(options: SheetResidentOptions);
    /** Point the manager at a parsed manifest's entries. Does not release the live entry. */
    setManifest(entries: ReadonlyMap<string, SheetEntry>): void;
    /** The entry currently known for `key`. */
    entry(key: string): SheetEntry | undefined;
    /**
     * Preload one entry: fetch its preferred source bytes and decode its poster.
     * At most one preload exists; starting another evicts the previous one.
     * Never touches the live entry.
     */
    preload(key: string): Promise<PreloadedEntry | null>;
    /** Consume the preload for `key` (bytes are dropped; the poster may stay cached). */
    takePreload(key: string): PreloadedEntry | null;
    /** The current preload, if any (diagnostics/tests). */
    getPreload(): PreloadedEntry | null;
    /**
     * Make `key` the one live entry. Releases the previous entry's decoder first
     * (so two decoders never coexist), then creates the new media.
     */
    acquireLive(key: string, entry: SheetEntry): SheetEntryPlayerLike | null;
    /** Release the live entry (if any) and its decoder. Idempotent. */
    releaseLive(): void;
    /** Decode/cache a poster. The cache is LRU-ish (oldest insertion evicted first). */
    poster(key: string): Promise<DecodedPoster | null>;
    /** Budget counters; safe to call at any time. */
    stats(): ResidentStats;
    /** Throw `ResidentBudgetError` if any R4 invariant is broken. */
    assertBudget(): void;
    /** Release everything (appearance swap / adapter destroy). */
    reset(): void;
    /** Alias for `reset()`, matching `StageAdapter.destroy` semantics. */
    destroy(): void;
    private liveDecoderCount;
    private decodedStillCount;
    private rememberPoster;
    private dropPreload;
    /**
     * Eviction order (R4): posters first, then the preload, never the live entry.
     * Called after every mutation, so `stats()` is always within budget.
     */
    private enforceBudget;
    private preloadedEntriesCount;
}

/**
 * Stacked-alpha H.264 compositing (R4 D1 option B).
 *
 * One universal file instead of a per-platform alpha pair: the top half of the
 * frame is ordinary colour, the bottom half carries alpha as luminance. A tiny
 * WebGL shader samples the colour half and the luma half and emits
 * `(rgb, luma)`, so the clip composites over the stage background on every host
 * (WebView2, Android WebView, WKWebView) — the only single-file alpha route
 * that works on all three at our declared floor.
 *
 * Frame geometry: a stacked clip is encoded at `height = 2 x content`, so the
 * visible content height is `frameHeight / 2`. `StackedAlphaRenderer.contentHeight`
 * reports it after every `draw()`.
 *
 * Alpha convention: the bottom-half luma is the alpha channel directly (white =
 * opaque, black = transparent). This is the convention the authoring tooling
 * writes; if a future author uses the inverted (premultiplied-style) variant,
 * flip it at import, not here.
 *
 * ## Graceful bail
 *
 * No WebGL context, a shader compile/link failure, or a `texImage2D` refusal
 * returns `null`. The caller then renders the plain `<video>`: an opaque crop
 * (the top half is still the intended picture, just without the cut-out). This
 * is the documented R4 fallback, never a hard failure.
 */
/** Minimal video fields the renderer reads (a fake satisfies this in tests). */
interface StackedAlphaVideoLike {
    videoWidth?: number;
    videoHeight?: number;
    readyState?: number;
}
/** The canvas the renderer draws into. */
interface StackedAlphaCanvasLike {
    width: number;
    height: number;
    getContext?: (id: string, options?: unknown) => WebGLRenderingContext | null;
}
/** Renderer handle. */
interface StackedAlphaRenderer {
    /** Visible content height in pixels (`frameHeight / 2`), 0 before first draw. */
    readonly contentHeight: number;
    /** Upload the current video frame and composite it. Cheap when nothing changed. */
    draw(): void;
    /** Re-read the video dimensions (called by `draw`). */
    resize(): void;
    destroy(): void;
}
/** Options for `createStackedAlphaRenderer`. */
interface StackedAlphaRendererOptions {
    canvas: StackedAlphaCanvasLike;
    video: StackedAlphaVideoLike;
    /** Test seam: `null` forces the bail path; omitted -> ask the canvas. */
    gl?: WebGLRenderingContext | null;
    log?: (message: string, detail?: unknown) => void;
}
/** Vertex shader: a full-screen triangle strip in clip space. */
declare const STACKED_ALPHA_VERTEX_SHADER: string;
/**
 * Fragment shader: colour from the top half, alpha from the bottom-half luma
 * (`uContentRatio` is 0.5 for the standard stacked layout).
 */
declare const STACKED_ALPHA_FRAGMENT_SHADER: string;
/** Content height for a stacked frame (half the encoded height, rounded down). */
declare function stackedContentHeight(frameHeight: number): number;
/**
 * Build the shader renderer, or return `null` when GL is unavailable/broken.
 * Never throws: a half-initialized context is torn down before bailing.
 */
declare function createStackedAlphaRenderer(options: StackedAlphaRendererOptions): StackedAlphaRenderer | null;

/**
 * `@soulbitsai/avatar-stage/adapters/sheet` — the first `StageAdapter`.
 *
 * Importing this entry point registers the `sheet` variant with the core
 * (`registerAdapter('sheet', …)`). It is a separate entry point on purpose:
 * hosts that only ship the Rive/VRM adapters never bundle this media code.
 *
 * ## Lifecycle
 *
 *   `loadAppearance(manifest)`  parse -> resident.setManifest -> player.setManifest
 *   `mount(target, state)`      container under the canvas -> show initial key (0 ms)
 *   `transition(state, opts)`   expression/stance change -> poster-fade
 *   `update(state, dt)`         advance the fade; defensive drift check
 *   `setSpeaking(...)`          no-op (sheet clips carry baked mouth animation)
 *
 * Stance keys are a documented no-op with a debug log (plan step 5): a sheet
 * appearance has no posture layer, so a stance change must not force a
 * transition.
 */

/** Variant-owned options hosts may pass through `createStage({adapterOptions})`. */
interface SheetAdapterOptions {
    /** Document used to create media elements (defaults to `globalThis.document`). */
    document?: Document | null;
    /** Injected media surfaces (tests / non-DOM hosts). */
    surfaces?: SheetSurfaceFactory;
    /** Injected preload fetch (bytes only; never a decoder). */
    fetchBytes?: (url: string) => Promise<ArrayBuffer | null>;
    /** Injected poster decode. */
    decodePoster?: (url: string, key: string) => Promise<DecodedPosterLike | null>;
    /** Override `prefers-reduced-motion` detection. */
    reducedMotion?: boolean;
    /** Override the phone/low-power heuristic. */
    lowPower?: boolean;
    /** Debug sink. Defaults to `console.debug` when available, else silence. */
    log?: SheetLog;
}
/** Structural poster shape accepted by the adapter options. */
interface DecodedPosterLike {
    key: string;
    url: string;
    image: unknown;
    width: number | null;
    height: number | null;
}
/** Diagnostics returned by `SheetAdapter.getDiagnostics()`. */
interface SheetAdapterDiagnostics extends SheetPlayerSnapshot {
    resident: ResidentStats;
    manifestId: string | null;
    backgroundToken: string | null;
    reducedMotion: boolean;
    lowPower: boolean;
    stanceNoOps: number;
    parseWarnings: string[];
    defaultCrossfadeMs: number;
}
/** The `sheet` adapter. Exported so tests can construct it without the registry. */
declare class SheetAdapter implements StageAdapter {
    readonly variant = "sheet";
    private readonly surfaces;
    private readonly resident;
    private readonly player;
    private readonly log;
    private readonly reducedMotion;
    private readonly lowPower;
    private readonly defaultCrossfadeMs;
    private manifest;
    private lastState;
    private lastRequestedKey;
    private lastStance;
    private stanceNoOps;
    private readonly loggedFallbacks;
    private destroyed;
    constructor(createOptions: AdapterCreateOptions, options?: SheetAdapterOptions);
    mount(target: StageMountTarget, state: AvatarStageState): void;
    update(state: AvatarStageState, dtMs: number): void;
    /** The sheet has no mouth channel: clips carry their own baked animation. */
    setSpeaking(_viseme: Viseme | null, _amplitude: number): void;
    /**
     * Render settings (0.7.0) belong to the VRM renderer; a sheet look ignores
     * `render` and answers `setRender` without an error.
     */
    setRender(_action: SetRenderPayload): void;
    /**
     * Views are **explicitly unsupported** on the sheet adapter: its media are
     * HTML `<img>`/`<video>` layers positioned with `object-fit: cover` inside a
     * DOM container, so there is no artboard coordinate space to anchor a
     * normalised `center` on (the surface factory contracts carry no intrinsic
     * media size or crop rect), and CSS-upscaling raster clips would only
     * soften them. The stage still tracks/announces the view (state + telemetry)
     * for every adapter alike; the sheet just cannot render it.
     */
    setView(_view: ViewTarget, _options?: ViewApplyOptions): ViewApplyResult;
    loadAppearance(manifest: AppearanceManifest): void;
    transition(state: AvatarStageState, options: TransitionOptions): void;
    destroy(): void;
    /** Warm one entry's bytes + poster ahead of time (host call). */
    preload(key: string): Promise<PreloadedEntry | null>;
    /** Budget + transition state, for tests and host diagnostics. */
    getDiagnostics(): SheetAdapterDiagnostics;
    private showFor;
    /** Stance keys ride as posture-agnostic: log once per change, never transition. */
    private noteStance;
    private assertAlive;
}
/** Factory registered with the core (`StageAdapterFactory`). */
declare function createSheetAdapter(createOptions: AdapterCreateOptions): SheetAdapter;
/**
 * Register (or re-register) the `sheet` variant. The import side effect below
 * registers once; hosts/tests that reset the registry can call this explicitly.
 */
declare function registerSheetAdapter(options?: RegisterAdapterOptions): void;

export { type DecodedPoster, type DecodedPosterLike, type DomSheetSurfaceFactoryOptions, NEUTRAL_KEY, type PreloadedEntry, ResidentBudgetError, type ResidentStats, SHEET_RESIDENT_LIMITS, SHEET_VARIANT, STACKED_ALPHA_FRAGMENT_SHADER, STACKED_ALPHA_VERTEX_SHADER, SheetAdapter, type SheetAdapterDiagnostics, type SheetAdapterOptions, type SheetCreateVideoOptions, type SheetCrossfadeContext, type SheetEntry, SheetEntryPlayer, type SheetEntryPlayerLike, type SheetKeyResolution, type SheetKeyResolutionReason, type SheetLog, type SheetManifest, SheetPlayer, type SheetPlayerSnapshot, type SheetResidentLike, type SheetResidentLimits, SheetResidentManager, type SheetShowOptions, type SheetSource, type SheetSourceKind, type SheetSurface, type SheetSurfaceFactory, type SheetTransitionPhase, type SheetVideoElement, type SheetVideoSurface, type StackedAlphaCanvasLike, type StackedAlphaRenderer, type StackedAlphaRendererOptions, type StackedAlphaVideoLike, createDomSheetSurfaceFactory, createSheetAdapter, createSheetEntryPlayer, createStackedAlphaRenderer, detectLowPowerDevice, detectReducedMotion, orderSheetSources, parseSheetAppearance, parseSheetManifest, preferredSource, registerSheetAdapter, resolveEntryKey, resolveSheetCrossfadeMs, sheetEntryKeys, sheetEntryKind, sourcesOfKind, stackedContentHeight };
