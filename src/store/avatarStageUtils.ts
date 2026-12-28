/**
 * Pure helpers + the persistence shape behind the avatar view-mode store
 * (avatar feature phases 3-3 / 5-1).
 *
 * Everything in this module is side-effect-free and host-free on purpose: the
 * store, the components and the jest suites all read the same decisions from
 * here, and the *contract* itself is never re-implemented — the resolution,
 * transition and dock rules are delegated to the shared
 * `@soulbitsai/avatar-stage` package (phase 3-1).
 *
 * Mirrors the desktop host's `frontend/src/store/avatarStageUtils.js` one-for-
 * one; the only platform differences are the storage backend (AsyncStorage)
 * and the manifest/asset URL base (the loopback management server).
 */

import {
  CAPABILITY_FLAGS,
  capabilityFlagsForMode,
  requiresStageInstance,
  resolveModeSwitcher,
  resolveStageMode,
  resolveStageModeDetailed,
  stageTransitionAction,
  STAGE_MODES,
  isStageMode,
  parseTextureQuality,
  type AppearanceManifest,
  type AvatarStageState,
  type AvatarStateSnapshot,
  type CapabilityFlagDefinition,
  type CharacterAppearanceSync,
  type ModeSwitcherContext,
  type ModeSwitcherState,
  type StageMode,
  type StageModeResolution,
  type StageTransitionAction,
  type TextureQuality,
} from '@soulbitsai/avatar-stage';
import {
  validateRiveManifest,
  type RiveManifestIssue,
  type RiveManifestValidation,
} from '@soulbitsai/avatar-stage/adapters/rive';
import {
  sanitizeRenderMap,
  type RenderByEntity,
} from '../utils/avatarRenderUtils';

/** AsyncStorage key holding `{ modeByEntity, avatarsOff, blinkEnabled, renderByEntity, textureQuality }` (desktop-shared name). */
export const AVATAR_STAGE_STORAGE_KEY = 'hl.avatar.stagePrefs';

/** Surfaces a stage may be hosted on, mirroring the dock contexts. */
export const AVATAR_SURFACES = ['chat', 'floating-chat', 'chat-only-locked'] as const;

/** A surface id — the app only ever hosts the stage on `chat`. */
export type AvatarSurface = (typeof AVATAR_SURFACES)[number];

/** Stage lifecycle statuses surfaced to the stage chrome. */
export const STAGE_STATUS = Object.freeze({
  IDLE: 'idle',
  HYDRATING: 'hydrating',
  READY: 'ready',
  ERROR: 'error',
});

/** One lifecycle status value. */
export type StageStatus = (typeof STAGE_STATUS)[keyof typeof STAGE_STATUS];

/** The persisted preference bag. */
export interface AvatarStagePreferences {
  modeByEntity: Record<string, StageMode>;
  avatarsOff: boolean;
  /** Global stage blink switch (phase 13-3); default on. */
  blinkEnabled: boolean;
  /** Per character entity, per avatar key partial RenderSettings (phase 14-3). */
  renderByEntity: RenderByEntity;
  /** Device-wide texture quality for 3D (VRM) avatars (stage 0.8.0); default auto. */
  textureQuality: TextureQuality;
}

/** The minimal storage surface the persistence helpers need (AsyncStorage-shaped). */
export interface AvatarPreferenceStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/** Keep only the entities whose stored value is a real mode (untrusted input). */
export function sanitizeModeMap(raw: unknown): Record<string, StageMode> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const map: Record<string, StageMode> = {};
  for (const [entityId, mode] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entityId === 'string' && entityId !== '' && isStageMode(mode)) {
      map[entityId] = mode;
    }
  }
  return map;
}

/**
 * Read the persisted avatar preferences. Never throws and never trusts the
 * stored shape. `storage` is injectable for tests.
 */
export async function loadAvatarPreferences(
  storage: AvatarPreferenceStorage,
): Promise<AvatarStagePreferences> {
  const empty: AvatarStagePreferences = {
    modeByEntity: {},
    avatarsOff: false,
    blinkEnabled: true,
    renderByEntity: {},
    textureQuality: parseTextureQuality(undefined).quality,
  };
  try {
    const raw = await storage.getItem(AVATAR_STAGE_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as {
      modeByEntity?: unknown;
      avatarsOff?: unknown;
      blinkEnabled?: unknown;
      renderByEntity?: unknown;
      textureQuality?: unknown;
    };
    return {
      modeByEntity: sanitizeModeMap(parsed?.modeByEntity),
      avatarsOff: parsed?.avatarsOff === true,
      blinkEnabled: parsed?.blinkEnabled !== false,
      renderByEntity: sanitizeRenderMap(parsed?.renderByEntity),
      textureQuality: parseTextureQuality(parsed?.textureQuality).quality,
    };
  } catch {
    return empty;
  }
}

/** Persist the avatar preferences (best effort — storage may be unavailable). */
export async function persistAvatarPreferences(
  preferences: AvatarStagePreferences,
  storage: AvatarPreferenceStorage,
): Promise<void> {
  try {
    await storage.setItem(
      AVATAR_STAGE_STORAGE_KEY,
      JSON.stringify({
        modeByEntity: sanitizeModeMap(preferences?.modeByEntity),
        avatarsOff: preferences?.avatarsOff === true,
        blinkEnabled: preferences?.blinkEnabled !== false,
        renderByEntity: sanitizeRenderMap(preferences?.renderByEntity),
        textureQuality: parseTextureQuality(preferences?.textureQuality).quality,
      }),
    );
  } catch {
    /* non-fatal: the in-memory state still drives this session */
  }
}

/** Normalise an appearance count the way the contract does. */
export function normalizeAppearanceCount(count: unknown): number {
  const numeric = Number(count);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.floor(numeric);
}

/** Resolve one entity's mode from the preference bag (delegates to the shared resolver). */
export function resolveEntityStageMode(
  preferences: Pick<AvatarStagePreferences, 'modeByEntity' | 'avatarsOff'>,
  entityId: string,
  appearanceCount: number,
): StageMode {
  return resolveStageMode({
    appearanceCount: normalizeAppearanceCount(appearanceCount),
    avatarsOff: preferences?.avatarsOff === true,
    storedPreference: preferences?.modeByEntity?.[entityId] ?? null,
  });
}

/** Resolution plus its reason (debugging / telemetry / test assertions). */
export function resolveEntityStageModeDetailed(
  preferences: Pick<AvatarStagePreferences, 'modeByEntity' | 'avatarsOff'>,
  entityId: string,
  appearanceCount: number,
): StageModeResolution {
  return resolveStageModeDetailed({
    appearanceCount: normalizeAppearanceCount(appearanceCount),
    avatarsOff: preferences?.avatarsOff === true,
    storedPreference: preferences?.modeByEntity?.[entityId] ?? null,
  });
}

/**
 * Does this surface/state combination require a live stage instance?
 *
 * The zero-rendering guarantee is enforced here, not in a `display:none`:
 * chat-only, `avatarsOff`, appearance-less entities and the floating-chat /
 * chat-only-locked surfaces never mount anything.
 */
export function shouldMountStage(inputs: {
  mode: StageMode;
  avatarsOff?: boolean;
  appearanceCount?: number;
  surface?: AvatarSurface;
}): boolean {
  const surface = inputs.surface ?? 'chat';
  if (surface === 'floating-chat' || surface === 'chat-only-locked') return false;
  if (inputs.avatarsOff === true) return false;
  if (normalizeAppearanceCount(inputs.appearanceCount) === 0) return false;
  return requiresStageInstance(inputs.mode);
}

/** What a mode change does to the stage instance — the shared transition table. */
export function modeTransitionAction(from: StageMode, to: StageMode): StageTransitionAction {
  return stageTransitionAction(from, to);
}

/** The mode pill state (visible/enabled) for one surface — shared `resolveModeSwitcher`. */
export function resolveDockState(inputs: {
  appearanceCount: number;
  avatarsOff: boolean;
  context?: ModeSwitcherContext;
}): ModeSwitcherState {
  return resolveModeSwitcher({
    appearanceCount: normalizeAppearanceCount(inputs.appearanceCount),
    avatarsOff: inputs.avatarsOff === true,
    context: inputs.context ?? 'chat',
  });
}

/** The reserved (⚑) controls a mode shows, straight from the shared registry. */
export function capabilityFlagsForStageMode(mode: StageMode): readonly CapabilityFlagDefinition[] {
  return capabilityFlagsForMode(mode);
}

/** Re-exported so callers do not need a second import for the guard/registry. */
export { CAPABILITY_FLAGS, STAGE_MODES, isStageMode, sanitizeRenderMap };
export type {
  ModeSwitcherState,
  RenderByEntity,
  StageMode,
  StageModeResolution,
  StageTransitionAction,
};

// ---------------------------------------------------------------------------
// Engine state → stage seed
// ---------------------------------------------------------------------------

/** An empty-but-valid snapshot (what the endpoint answers for a fresh entity). */
export function emptyAvatarStateSnapshot(entityId: string): AvatarStageSnapshot {
  return {
    entity_id: entityId,
    current_expression: null,
    active_appearance: null,
    available_appearances: [],
    expression_set_ref: { set: '', registry: false, presences: [] },
  };
}

/** One garment listed on a snapshot appearance (form B, outfit order). */
export interface AvatarStageGarment {
  library_item_id: string;
  name: string;
}

/**
 * A snapshot appearance: the stage binding wire twin plus the outfit-row
 * fields and the form B garment split the state endpoint adds (phase 8-1).
 */
export interface AvatarStageSnapshotAppearance extends CharacterAppearanceSync {
  set_id?: string | null;
  outfit_id?: string | null;
  outfit_row_id?: string | null;
  stance_looks?: Record<string, string>;
  nsfw?: boolean;
  disabled?: boolean;
  /** The outfit's garments in order (all of them, on and off). */
  garments?: AvatarStageGarment[];
  /** Library item ids of the garments currently switched off. */
  garments_off?: string[];
}

/** A snapshot whose appearances carry the app's outfit/garment fields. */
export interface AvatarStageSnapshot extends AvatarStateSnapshot {
  active_appearance: AvatarStageSnapshotAppearance | null;
  available_appearances: AvatarStageSnapshotAppearance[];
}

function normalizeSnapshotGarments(raw: unknown): AvatarStageGarment[] {
  if (!Array.isArray(raw)) return [];
  const out: AvatarStageGarment[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const id =
      typeof record.library_item_id === 'string'
        ? record.library_item_id.trim()
        : '';
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    out.push({
      library_item_id: id,
      name: typeof record.name === 'string' ? record.name : '',
    });
  }
  return out;
}

function normalizeSnapshotGarmentsOff(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const id = entry.trim();
    if (id !== '' && !out.includes(id)) out.push(id);
  }
  return out;
}

function normalizeSnapshotAppearance(
  raw: unknown,
): AvatarStageSnapshotAppearance {
  const record =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const garments = normalizeSnapshotGarments(record.garments);
  const garmentsOff = normalizeSnapshotGarmentsOff(record.garments_off);
  return {
    ...(record as unknown as CharacterAppearanceSync),
    garments,
    garments_off: garmentsOff,
  };
}

/**
 * Sanitise `GET /api/avatar/entities/:id/state` into the snapshot shape the
 * stage reducer accepts. The endpoint already answers `AvatarStateSnapshot`;
 * this only normalises the arrays (including the form B garment split) so a
 * partial/older answer cannot crash the host.
 */
export function normalizeAvatarStateSnapshot(
  raw: unknown,
  entityId: string,
): AvatarStageSnapshot {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Partial<AvatarStateSnapshot> & {
    available_appearances?: unknown;
    active_appearance?: unknown;
  };
  const available = Array.isArray(source.available_appearances)
    ? source.available_appearances
        .filter(item => item && typeof item === 'object')
        .map(normalizeSnapshotAppearance)
    : [];
  const active =
    source.active_appearance && typeof source.active_appearance === 'object'
      ? normalizeSnapshotAppearance(source.active_appearance)
      : null;
  return {
    entity_id:
      typeof source.entity_id === 'string' && source.entity_id !== ''
        ? source.entity_id
        : String(entityId ?? ''),
    current_expression: source.current_expression ?? null,
    active_appearance: active,
    available_appearances: available,
    expression_set_ref: source.expression_set_ref ?? {
      set: '',
      registry: false,
      presences: [],
    },
  };
}

/** Number of appearances an entity has, from a normalised snapshot. */
export function appearanceCountOf(snapshot: AvatarStateSnapshot | null | undefined): number {
  return normalizeAppearanceCount(
    Array.isArray(snapshot?.available_appearances) ? snapshot.available_appearances.length : 0,
  );
}

/**
 * The appearance the stage should render: the active binding when the engine
 * named one, else the first available binding (deterministic order).
 */
export function pickStageAppearance(
  snapshot: AvatarStateSnapshot | null | undefined,
): CharacterAppearanceSync | null {
  if (snapshot?.active_appearance && typeof snapshot.active_appearance === 'object') {
    return snapshot.active_appearance;
  }
  const available = Array.isArray(snapshot?.available_appearances)
    ? snapshot.available_appearances
    : [];
  return available.find(item => item && typeof item === 'object') ?? null;
}

/** `GET /api/avatar/library/:id/manifest` body (`management/routes_avatar.go`). */
export interface ResolvedAvatarManifest {
  library_item_id?: string;
  name?: string;
  variant?: string;
  manifest?: unknown;
  assets?: Array<Record<string, unknown>>;
  poster_asset_id?: string;
  thumb_asset_id?: string;
  [key: string]: unknown;
}

/**
 * Validate a resolved rive manifest through the shared `validateRiveManifest()`
 * (phase 6-2). `null` for every non-rive document, for a missing document, and
 * for any host-side surprise — the parser is documented as never throwing, but
 * a mount must still never fail because validation did.
 */
export function validateRiveStageManifest(
  resolved: ResolvedAvatarManifest | null | undefined,
): RiveManifestValidation | null {
  if (!resolved || typeof resolved !== 'object') return null;
  const variant =
    typeof resolved.variant === 'string' ? resolved.variant.trim() : '';
  if (variant !== 'rive') return null;
  try {
    return validateRiveManifest(resolved);
  } catch {
    return null;
  }
}

/** A stage warning derived from one structured rive manifest issue. */
export interface RiveStageManifestWarning {
  code: string;
  severity: 'error' | 'warning';
  message: string;
}

/**
 * Map rive manifest issues onto the stage's warning shape (the desktop
 * controller's `rive_manifest_<code>` naming).
 */
export function riveManifestWarnings(
  resolved: ResolvedAvatarManifest | null | undefined,
): RiveStageManifestWarning[] {
  const validation = validateRiveStageManifest(resolved);
  const issues: RiveManifestIssue[] = validation?.issues ?? [];
  return issues.map(issue => ({
    code: `rive_manifest_${issue.code}`,
    severity: issue.severity,
    message: `${issue.path === '' ? 'manifest' : issue.path}: ${issue.message}`,
  }));
}

/**
 * Build the stage manifest handed to `createStage({manifest})` from the
 * engine's resolved manifest document.
 *
 * The engine answers `{library_item_id, name, variant, manifest, assets}`; the
 * stage core requires `id` (the appearance binding) and a `variant` that
 * matches the registered adapter. The authored `manifest` and the resolved
 * `assets` ride along untouched — the sheet adapter reads both (and substitutes
 * asset ids with their id-addressed URLs).
 */
export function buildStageManifest(inputs: {
  resolved: ResolvedAvatarManifest;
  appearance: CharacterAppearanceSync | null;
}): AppearanceManifest {
  const { resolved, appearance } = inputs;
  if (!resolved || typeof resolved !== 'object') {
    throw new Error('avatar manifest is missing');
  }
  const variant = typeof resolved.variant === 'string' ? resolved.variant.trim() : '';
  if (variant === '') throw new Error('avatar manifest has no variant');
  const libraryItemId =
    typeof resolved.library_item_id === 'string' && resolved.library_item_id !== ''
      ? resolved.library_item_id
      : typeof appearance?.library_item_id === 'string'
        ? appearance.library_item_id
        : '';
  if (libraryItemId === '') throw new Error('avatar manifest has no library item id');

  const manifest = {
    // The binding id, not the library item: a profile can bind the same
    // library item twice and the stage keys appearance state by binding.
    id: typeof appearance?.id === 'string' && appearance.id !== '' ? appearance.id : libraryItemId,
    variant,
    library_item_id: libraryItemId,
    manifest: resolved.manifest ?? null,
    assets: Array.isArray(resolved.assets) ? resolved.assets : [],
  } as unknown as AppearanceManifest & { label?: string };
  if (typeof resolved.name === 'string' && resolved.name !== '') manifest.label = resolved.name;
  if (typeof appearance?.label === 'string' && appearance.label !== '') {
    manifest.label = appearance.label;
  }
  return manifest;
}

/**
 * Best-effort poster URL for the hydrating placeholder: the library item's
 * poster asset when it names one, else the first asset that exposes a poster.
 */
export function posterUrlFromManifest(
  resolved: ResolvedAvatarManifest | null | undefined,
): string | null {
  if (!resolved || typeof resolved !== 'object') return null;
  const assets = Array.isArray(resolved.assets) ? resolved.assets : [];
  const posterId = typeof resolved.poster_asset_id === 'string' ? resolved.poster_asset_id : '';
  if (posterId !== '') {
    const match = assets.find(asset => asset?.id === posterId);
    if (typeof match?.poster_url === 'string' && match.poster_url !== '') return match.poster_url;
    if (typeof match?.url === 'string' && match.url !== '') return match.url;
  }
  for (const asset of assets) {
    if (typeof asset?.poster_url === 'string' && asset.poster_url !== '') return asset.poster_url;
  }
  for (const asset of assets) {
    if (typeof asset?.url === 'string' && asset.url !== '') return asset.url;
  }
  return null;
}

/** Absolute URL for a management-API path (`/api/avatar/assets/...`). */
export function absoluteAvatarUrl(baseUrl: string, url: string | null | undefined): string | null {
  if (typeof url !== 'string' || url === '') return null;
  if (/^[a-z]+:\/\//i.test(url) || url.startsWith('data:')) return url;
  const base = typeof baseUrl === 'string' ? baseUrl.replace(/\/+$/, '') : '';
  if (base === '') return url;
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}

/**
 * Does a reduced stage state still carry a mouth that is visibly moving?
 * (`stage/state` telemetry → the store's `speakingByEntity` mirror; phase 5-3
 * owns the real audio-driven feed.)
 */
export function isStageStateTalking(state: AvatarStageState | null | undefined): boolean {
  const speaking = state?.speaking;
  return speaking?.active === true && (speaking.viseme ?? 'sil') !== 'sil';
}
