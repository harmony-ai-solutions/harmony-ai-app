/**
 * Avatar view-mode store (avatar feature phases 3-3 + 5-1; contract phase 3-1).
 *
 * Responsibilities, all host-owned (the engine never stores view-mode state):
 *
 *   - the per-entity stored `StageMode` preference, the user-level
 *     `avatarsOff` flag and the global `blinkEnabled` switch, persisted to
 *     **AsyncStorage**;
 *   - the resolved mode, DELEGATED to the shared `resolveStageMode` from
 *     `@soulbitsai/avatar-stage` (no second implementation to drift);
 *   - the normalised `GET /api/avatar/entities/:id/state` snapshot per entity
 *     (`snapshotCache`) plus its active-binding projection
 *     (`activeAppearanceByEntity`), so the pill / affordance / stage can react
 *     without re-fetching;
 *   - the live expression feed (last `AI_EXPRESSION_UPDATE` per entity);
 *   - the host lip-sync mirror (`speakingByEntity`; phase 5-3 writes the real
 *     audio envelope — `stage/state` telemetry mirrors it here meanwhile);
 *   - the live `StageHandle` registry and the dispatch-queue seam
 *     `EntitySessionService` feeds on every avatar event.
 *
 * Why not Zustand: the app centralises cross-cutting state in contexts +
 * singleton services and ships no global store library (see
 * `.planning/codebase/ARCHITECTURE.md`), so this module is a tiny observable
 * store (`getState` / `subscribe`) consumed through `useAvatarStageStore` — the
 * same selector shape a Zustand hook would give, with zero new dependency. The
 * surface mirrors the desktop host's `avatarStageStore.js` deliberately so both
 * hosts answer the same questions the same way.
 *
 * Mode is presentation, not data: it is never sent to the engine, never part of
 * `avatar/state`, never synced.
 */

import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DEFAULT_STAGE_MODE,
  type AvatarStateSnapshot,
  type CharacterAppearanceSync,
  type CharacterExpressionPayload,
  type ExpressionSetPayload,
  type SetGarmentsPayload,
  type StageEvent,
  type StageHandle,
  type StageMode,
} from '@soulbitsai/avatar-stage';
import {
  AVATAR_SURFACES,
  STAGE_STATUS,
  appearanceCountOf,
  emptyAvatarStateSnapshot,
  isStageMode,
  loadAvatarPreferences,
  normalizeAvatarStateSnapshot,
  persistAvatarPreferences,
  resolveDockState,
  resolveEntityStageMode,
  resolveEntityStageModeDetailed,
  shouldMountStage,
  type AvatarPreferenceStorage,
  type AvatarSurface,
  type StageStatus,
} from './avatarStageUtils';
import { createLogger } from '../utils/logger';

const log = createLogger('[avatarStageStore]');

/**
 * Queue cap for events dispatched before the stage handle exists. A mount is
 * asynchronous (state + manifest fetch), so a few early events can arrive
 * during hydration; the contract still forbids buffering in chat-only, which is
 * why nothing is queued outside a hydrating stage.
 */
const PENDING_EVENT_LIMIT = 32;

/** One lip-sync frame (the expanding contract for phase 5-3). */
export interface AvatarSpeakingFrame {
  active: boolean;
  viseme: string | null;
  amplitude: number;
  t: number;
}

/** The engine-composed reveal note carried on `APPEARANCE_UPDATE.note`. */
export interface AvatarRevealNote {
  key: string;
  text: string;
  params: Record<string, string>;
}

/**
 * The chat's inline reveal note (phase 8-3/8-6). Emitted only when the
 * character's reply did not mention the outfit; an `APPEARANCE_UPDATE` without
 * a note clears it (no second line).
 */
export interface AvatarRevealNoteEntry {
  id: string;
  entityId: string;
  appearanceId: string;
  note: AvatarRevealNote;
  at: number;
}

/** The whole store state (read-only for consumers). */
export interface AvatarStageState {
  /** Per-entity stored preference (untrusted input, validated by the resolver). */
  modeByEntity: Record<string, StageMode>;
  /** User-level "avatars off". Never rewrites the per-entity preferences. */
  avatarsOff: boolean;
  /** Global blink switch applied to every mounted stage (default on). */
  blinkEnabled: boolean;
  /** Mode the entity was in before the current one (ESC / "back to previous"). */
  previousModeByEntity: Record<string, StageMode>;
  /** Normalised `GET /api/avatar/entities/:id/state` snapshots. */
  snapshotCache: Record<string, AvatarStateSnapshot>;
  /** Projection of `snapshotCache[…].active_appearance` (null = none bound). */
  activeAppearanceByEntity: Record<string, CharacterAppearanceSync | null>;
  /** Last `AI_EXPRESSION_UPDATE` payload per entity (read-only chip feed). */
  currentExpressionByEntity: Record<string, CharacterExpressionPayload>;
  /**
   * Last `EXPRESSION_SET` preload per entity (phase 5-1 step 5: "receive and
   * cache"). Diagnostics + the register handshake's vocabulary name; the stage
   * keeps its own copy in the WebView reducer.
   */
  expressionSetByEntity: Record<string, ExpressionSetPayload>;
  /** Last reveal note from `APPEARANCE_UPDATE.note` per entity (transient). */
  revealNoteByEntity: Record<string, AvatarRevealNoteEntry>;
  /** Host lip-sync mirror per entity (runtime only, never persisted). */
  speakingByEntity: Record<string, AvatarSpeakingFrame>;
  /** Lifecycle of the currently hosted stage. */
  stageStatus: StageStatus;
  /** Last stage failure, for the placeholder copy. */
  stageError: string | null;
  /** Have the persisted preferences been read back yet? */
  hydrated: boolean;
}

const INITIAL_STATE: AvatarStageState = {
  modeByEntity: {},
  avatarsOff: false,
  blinkEnabled: true,
  previousModeByEntity: {},
  snapshotCache: {},
  activeAppearanceByEntity: {},
  currentExpressionByEntity: {},
  expressionSetByEntity: {},
  revealNoteByEntity: {},
  speakingByEntity: {},
  stageStatus: STAGE_STATUS.IDLE,
  stageError: null,
  hydrated: false,
};

let state: AvatarStageState = INITIAL_STATE;
const listeners = new Set<() => void>();

/** Live stage handles, per entity. Module-level so a dispatch never re-renders. */
const handlesByEntity = new Map<string, StageHandle>();
/** Events dispatched while a stage is hydrating, per entity (bounded). */
const pendingEventsByEntity = new Map<string, StageEvent[]>();
/** In-flight `GET …/state` requests, per entity (coalescing, not state). */
const inFlightAvatarState = new Map<string, Promise<AvatarStateSnapshot>>();

/** Preference storage — AsyncStorage in the app, injectable in tests. */
let preferenceStorage: AvatarPreferenceStorage = AsyncStorage;

function emitChange(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      log.warn('store listener threw', error);
    }
  }
}

function setState(patch: Partial<AvatarStageState>): void {
  state = { ...state, ...patch };
  emitChange();
}

// ---------------------------------------------------------------------------
// Hydration (AsyncStorage)
// ---------------------------------------------------------------------------

let hydrationPromise: Promise<void> | null = null;

/**
 * Load the persisted preferences once. Safe to call repeatedly; the first call
 * owns the read and later calls join it. Never throws (storage failures leave
 * the defaults in place).
 */
export function hydrateAvatarStageStore(): Promise<void> {
  if (hydrationPromise) return hydrationPromise;
  hydrationPromise = (async () => {
    const prefs = await loadAvatarPreferences(preferenceStorage);
    setState({
      modeByEntity: prefs.modeByEntity,
      avatarsOff: prefs.avatarsOff,
      blinkEnabled: prefs.blinkEnabled,
      hydrated: true,
    });
  })();
  return hydrationPromise;
}

/**
 * Reset the store to its initial state (tests, sign-out). Clears the handle
 * registry and every queue — nothing stage-owned survives a reset.
 */
export function resetAvatarStageStore(options: {
  storage?: AvatarPreferenceStorage;
  hydrate?: boolean;
} = {}): Promise<void> | void {
  for (const handle of handlesByEntity.values()) {
    try {
      handle.destroy();
    } catch {
      /* teardown is best-effort by contract */
    }
  }
  handlesByEntity.clear();
  pendingEventsByEntity.clear();
  inFlightAvatarState.clear();
  state = INITIAL_STATE;
  hydrationPromise = null;
  preferenceStorage = options.storage ?? AsyncStorage;
  emitChange();
  return options.hydrate === true ? hydrateAvatarStageStore() : undefined;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export const avatarStageActions = {
  /** Current state (never mutate the returned object). */
  getState(): AvatarStageState {
    return state;
  },

  /** Subscribe to any state change. Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /**
   * Store one entity's mode preference. Unknown values are ignored (stored data
   * is untrusted) and the persisted state is written in the same call so a
   * restart restores the choice.
   *
   * @returns true when the preference was accepted.
   */
  setMode(entityId: string, mode: StageMode): boolean {
    if (typeof entityId !== 'string' || entityId === '' || !isStageMode(mode)) return false;
    const previous =
      state.modeByEntity[entityId] ??
      state.previousModeByEntity[entityId] ??
      DEFAULT_STAGE_MODE;
    const modeByEntity = { ...state.modeByEntity, [entityId]: mode };
    setState({
      modeByEntity,
      previousModeByEntity: { ...state.previousModeByEntity, [entityId]: previous },
    });
    void persistAvatarPreferences(
      {
        modeByEntity,
        avatarsOff: state.avatarsOff,
        blinkEnabled: state.blinkEnabled,
      },
      preferenceStorage,
    );
    return true;
  },

  /**
   * Set the user-level "avatars off" flag. It does NOT rewrite the stored
   * per-entity preferences (contract §4: turning avatars back on restores the
   * user's previous mode).
   */
  setAvatarsOff(value: boolean): void {
    const avatarsOff = value === true;
    setState({ avatarsOff });
    void persistAvatarPreferences(
      {
        modeByEntity: state.modeByEntity,
        avatarsOff,
        blinkEnabled: state.blinkEnabled,
      },
      preferenceStorage,
    );
  },

  /**
   * Set the global blink switch (phase 13-3). Persists with the other avatar
   * preferences and sends a host-local `setBlink` action to every live stage
   * handle; a stage mounting later reads the current value at ready. No stage
   * is re-seeded.
   */
  setBlinkEnabled(value: boolean): void {
    const blinkEnabled = value !== false;
    const changed = state.blinkEnabled !== blinkEnabled;
    setState({ blinkEnabled });
    void persistAvatarPreferences(
      {
        modeByEntity: state.modeByEntity,
        avatarsOff: state.avatarsOff,
        blinkEnabled,
      },
      preferenceStorage,
    );
    if (!changed) return;
    const event: StageEvent = {
      type: 'setBlink',
      payload: { enabled: blinkEnabled },
    };
    for (const entityId of Array.from(handlesByEntity.keys())) {
      avatarStageActions.dispatchStageEvent(entityId, event);
    }
  },

  /**
   * Leave fullscreen for the mode the entity was in before it. Session-only;
   * a cold fullscreen start falls back to `chat-only` (the safe baseline).
   */
  exitFullscreen(entityId: string): StageMode {
    const previous = isStageMode(state.previousModeByEntity[entityId])
      ? state.previousModeByEntity[entityId]
      : DEFAULT_STAGE_MODE;
    const target: StageMode = previous === 'fullscreen' ? DEFAULT_STAGE_MODE : previous;
    avatarStageActions.setMode(entityId, target);
    return target;
  },

  // ── resolution (delegated to the shared package) ─────────────────────
  resolveStageMode(entityId: string, appearanceCount: number): StageMode {
    return resolveEntityStageMode(state, entityId, appearanceCount);
  },

  resolveStageModeDetailed(entityId: string, appearanceCount: number) {
    return resolveEntityStageModeDetailed(state, entityId, appearanceCount);
  },

  /** Appearance count for an entity from the cached snapshot (0 when unknown). */
  appearanceCountFor(entityId: string): number {
    return appearanceCountOf(state.snapshotCache[entityId]);
  },

  /** Mode pill state for a surface (shared `resolveModeSwitcher`). */
  resolveDock(entityId: string, surface: AvatarSurface = 'chat') {
    return resolveDockState({
      appearanceCount: appearanceCountOf(state.snapshotCache[entityId]),
      avatarsOff: state.avatarsOff,
      context: surface,
    });
  },

  /**
   * Should a stage instance exist for this entity on this surface? The single
   * guard every usage site uses (chat-only / avatars off / no appearance /
   * non-chat surface ⇒ false).
   */
  shouldMountStage(entityId: string, surface: AvatarSurface = 'chat'): boolean {
    const appearanceCount = appearanceCountOf(state.snapshotCache[entityId]);
    return shouldMountStage({
      mode: resolveEntityStageMode(state, entityId, appearanceCount),
      avatarsOff: state.avatarsOff,
      appearanceCount,
      surface,
    });
  },

  /** The resolved mode for an entity from its cached snapshot. */
  resolvedModeFor(entityId: string): StageMode {
    return resolveEntityStageMode(state, entityId, appearanceCountOf(state.snapshotCache[entityId]));
  },

  // ── engine state cache ───────────────────────────────────────────────
  /** Cache an (already fetched) appearance snapshot for an entity. */
  setEntityAvatarState(entityId: string, snapshot: unknown): void {
    if (typeof entityId !== 'string' || entityId === '') return;
    const normalized = normalizeAvatarStateSnapshot(snapshot, entityId);
    setState({
      snapshotCache: { ...state.snapshotCache, [entityId]: normalized },
      activeAppearanceByEntity: {
        ...state.activeAppearanceByEntity,
        [entityId]: normalized.active_appearance ?? null,
      },
    });
  },

  /** Drop a cached snapshot (an unbind/delete re-resolves to chat-only). */
  clearEntityAvatarState(entityId: string): void {
    if (!(entityId in state.snapshotCache)) return;
    const snapshotCache = { ...state.snapshotCache };
    const activeAppearanceByEntity = { ...state.activeAppearanceByEntity };
    delete snapshotCache[entityId];
    delete activeAppearanceByEntity[entityId];
    setState({ snapshotCache, activeAppearanceByEntity });
  },

  /**
   * Fetch and cache one entity's snapshot, reusing the cache and coalescing
   * concurrent callers (chat-open seed + register handshake).
   *
   * A warm cache answers without a request; `force` refetches (the
   * `APPEARANCE_UPDATE` path, where the engine just changed what the snapshot
   * says). An in-flight request is joined rather than duplicated. Failures
   * propagate: the caller logs them and keeps the previous cache.
   */
  ensureAvatarState(
    entityId: string,
    fetcher: (entityId: string) => Promise<unknown>,
    options: { force?: boolean } = {},
  ): Promise<AvatarStateSnapshot | null> {
    if (typeof entityId !== 'string' || entityId === '') return Promise.resolve(null);
    const cached = state.snapshotCache[entityId];
    if (options.force !== true && cached) return Promise.resolve(cached);
    if (typeof fetcher !== 'function') return Promise.resolve(cached ?? null);

    const inFlight = inFlightAvatarState.get(entityId);
    if (inFlight) return inFlight;

    const request = (async () => {
      try {
        const raw = await fetcher(entityId);
        const snapshot = normalizeAvatarStateSnapshot(raw, entityId);
        avatarStageActions.setEntityAvatarState(entityId, snapshot);
        return snapshot;
      } finally {
        inFlightAvatarState.delete(entityId);
      }
    })();
    inFlightAvatarState.set(entityId, request);
    return request;
  },

  // ── live feeds ───────────────────────────────────────────────────────
  /** Record the entity's current expression (`null` clears it). Never throws. */
  setEntityExpression(entityId: string, expression: unknown): void {
    if (typeof entityId !== 'string' || entityId === '') return;
    const next = { ...state.currentExpressionByEntity };
    if (expression && typeof expression === 'object' && !Array.isArray(expression)) {
      next[entityId] = { ...(expression as CharacterExpressionPayload) };
    } else {
      delete next[entityId];
    }
    setState({ currentExpressionByEntity: next });
  },

  /** The stored expression payload for an entity, or `null`. */
  currentExpressionFor(entityId: string): CharacterExpressionPayload | null {
    return state.currentExpressionByEntity[entityId] ?? null;
  },

  /** Cache the last `EXPRESSION_SET` preload for an entity. Tolerant. */
  setEntityExpressionSet(entityId: string, payload: unknown): void {
    if (typeof entityId !== 'string' || entityId === '') return;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      const next = { ...state.expressionSetByEntity };
      delete next[entityId];
      setState({ expressionSetByEntity: next });
      return;
    }
    setState({
      expressionSetByEntity: {
        ...state.expressionSetByEntity,
        [entityId]: { ...(payload as ExpressionSetPayload) },
      },
    });
  },

  /** The cached `EXPRESSION_SET` preload for an entity, or `null`. */
  expressionSetFor(entityId: string): ExpressionSetPayload | null {
    return state.expressionSetByEntity[entityId] ?? null;
  },

  /**
   * Record (or clear) the reveal note from one `APPEARANCE_UPDATE`.
   *
   * `note: null` clears it — an update without a note must show no second line
   * (and must not leave a stale note from an earlier reveal on screen).
   */
  setEntityRevealNote(
    entityId: string,
    note: AvatarRevealNote | null,
    appearanceId = '',
    at = Date.now(),
  ): void {
    if (typeof entityId !== 'string' || entityId === '') return;
    const next = { ...state.revealNoteByEntity };
    const key = typeof note?.key === 'string' ? note.key.trim() : '';
    const text = typeof note?.text === 'string' ? note.text.trim() : '';
    if (!note || (key === '' && text === '')) {
      if (!(entityId in next)) return;
      delete next[entityId];
      setState({ revealNoteByEntity: next });
      return;
    }
    const params: Record<string, string> = {};
    if (note.params && typeof note.params === 'object') {
      for (const [name, value] of Object.entries(note.params)) {
        if (typeof value === 'string') params[name] = value;
      }
    }
    next[entityId] = {
      id: `${appearanceId}:${at}`,
      entityId,
      appearanceId,
      note: { key, text, params },
      at,
    };
    setState({ revealNoteByEntity: next });
  },

  /** The current reveal note for an entity, or `null`. */
  revealNoteFor(entityId: string): AvatarRevealNoteEntry | null {
    return state.revealNoteByEntity[entityId] ?? null;
  },

  /** Drop the reveal note for one entity (chat unmount / next send). */
  clearEntityRevealNote(entityId: string): void {
    if (!(entityId in state.revealNoteByEntity)) return;
    const next = { ...state.revealNoteByEntity };
    delete next[entityId];
    setState({ revealNoteByEntity: next });
  },

  /**
   * Record one lip-sync frame. Deliberately tolerant: a malformed frame must
   * never break playback.
   */
  setEntitySpeaking(
    entityId: string,
    speaking: { active?: boolean; viseme?: string | null; amplitude?: number; t?: number },
  ): void {
    if (typeof entityId !== 'string' || entityId === '') return;
    const amplitude =
      typeof speaking?.amplitude === 'number' && Number.isFinite(speaking.amplitude)
        ? Math.min(1, Math.max(0, speaking.amplitude))
        : 0;
    const viseme =
      typeof speaking?.viseme === 'string' && speaking.viseme !== '' ? speaking.viseme : null;
    setState({
      speakingByEntity: {
        ...state.speakingByEntity,
        [entityId]: {
          active: speaking?.active === true,
          viseme,
          amplitude,
          t:
            typeof speaking?.t === 'number' && Number.isFinite(speaking.t)
              ? speaking.t
              : Date.now(),
        },
      },
    });
  },

  /** Drop an entity's lip-sync mirror (stage teardown). */
  clearEntitySpeaking(entityId: string): void {
    if (!(entityId in state.speakingByEntity)) return;
    const next = { ...state.speakingByEntity };
    delete next[entityId];
    setState({ speakingByEntity: next });
  },

  /** The last lip-sync frame for an entity, or `null`. */
  currentSpeakingFor(entityId: string): AvatarSpeakingFrame | null {
    return state.speakingByEntity[entityId] ?? null;
  },

  // ── stage status ─────────────────────────────────────────────────────
  setStageStatus(status: StageStatus, error: string | null = null): void {
    setState({ stageStatus: status, stageError: error });
  },

  // ── stage handle registry + dispatch seam ────────────────────────────
  /** Register the live stage handle, flushing events queued while hydrating. */
  registerStageHandle(entityId: string, handle: StageHandle): void {
    if (!handle || typeof handle.dispatch !== 'function') return;
    handlesByEntity.set(entityId, handle);
    const queued = pendingEventsByEntity.get(entityId);
    if (queued && queued.length > 0) {
      pendingEventsByEntity.delete(entityId);
      for (const event of queued) {
        try {
          handle.dispatch(event);
        } catch {
          /* a destroyed handle must not break the flush */
        }
      }
    }
  },

  /**
   * Unregister a handle (teardown). Only removes it when it is still the
   * registered one, so a late teardown cannot evict its replacement.
   */
  unregisterStageHandle(entityId: string, handle?: StageHandle): void {
    const current = handlesByEntity.get(entityId);
    if (!handle || current === handle) {
      handlesByEntity.delete(entityId);
      pendingEventsByEntity.delete(entityId);
    }
  },

  /**
   * Forward a garment switch to the live stage only when the switched binding
   * is the one mounted there. A missing handle (chat-only / not mounted) or a
   * different active binding is a no-op.
   */
  sendStageGarments(entityId: string, action: SetGarmentsPayload): boolean {
    if (typeof entityId !== 'string' || entityId === '') return false;
    if (!action || typeof action !== 'object') return false;
    const appearanceId =
      typeof action.appearance_id === 'string' ? action.appearance_id.trim() : '';
    if (appearanceId === '') return false;
    const handle = handlesByEntity.get(entityId);
    if (!handle) return false;
    const active = state.activeAppearanceByEntity[entityId];
    if (active && active.id !== appearanceId) return false;
    try {
      const snapshot = handle.snapshot?.() as
        | { appearance?: { bindingId?: string | null } }
        | undefined;
      const mountedBinding = snapshot?.appearance?.bindingId;
      if (
        typeof mountedBinding === 'string' &&
        mountedBinding !== '' &&
        mountedBinding !== appearanceId
      ) {
        return false;
      }
    } catch {
      /* readback is diagnostic; the cached active binding already decided */
    }
    return avatarStageActions.dispatchStageEvent(entityId, {
      type: 'setGarments',
      payload: action,
    });
  },

  /**
   * The dispatch-queue seam. Forwards to the live stage handle when one is
   * mounted; queues (bounded) while the stage is hydrating; drops when there is
   * no stage — chat-only is a zero-rendering guarantee, so nothing may be
   * accumulated for a stage that does not exist.
   *
   * @returns true when the event reached a live handle.
   */
  dispatchStageEvent(entityId: string, event: StageEvent): boolean {
    if (!event || typeof event !== 'object' || typeof event.type !== 'string') return false;
    const handle = handlesByEntity.get(entityId);
    if (handle) {
      try {
        handle.dispatch(event);
        return true;
      } catch {
        // A stage destroyed between registration and dispatch must not throw
        // into the caller (the engine event path).
        handlesByEntity.delete(entityId);
        return false;
      }
    }
    if (state.stageStatus === STAGE_STATUS.HYDRATING) {
      const queue = pendingEventsByEntity.get(entityId) ?? [];
      if (queue.length >= PENDING_EVENT_LIMIT) queue.shift();
      queue.push(event);
      pendingEventsByEntity.set(entityId, queue);
    }
    return false;
  },

  /** Is a live stage handle registered for this entity? */
  hasStageHandle(entityId: string): boolean {
    return handlesByEntity.has(entityId);
  },

  /** Read the registered handle without exposing the map. */
  getStageHandle(entityId: string): StageHandle | null {
    return handlesByEntity.get(entityId) ?? null;
  },

  /** Pending (queued) event count for an entity — tests + diagnostics. */
  pendingEventCount(entityId: string): number {
    return pendingEventsByEntity.get(entityId)?.length ?? 0;
  },
};

// ---------------------------------------------------------------------------
// React binding
// ---------------------------------------------------------------------------

/**
 * Selector hook over the store. `useSyncExternalStore` re-renders only when the
 * selector's value changes, so per-frame lip-sync writes do not re-render the
 * whole screen (select `active` booleans, not the frame object).
 */
export function useAvatarStageStore<T>(selector: (snapshot: AvatarStageState) => T): T {
  return useSyncExternalStore(
    avatarStageActions.subscribe,
    () => selector(state),
    () => selector(state),
  );
}

/** Seed the snapshot cache without a fetch (tests + the boot probe). */
export function seedAvatarStageSnapshot(entityId: string, snapshot?: unknown): void {
  avatarStageActions.setEntityAvatarState(
    entityId,
    snapshot ?? emptyAvatarStateSnapshot(entityId),
  );
}

export { STAGE_STATUS, AVATAR_SURFACES, DEFAULT_STAGE_MODE };
export type { AvatarSurface, StageStatus };

export default avatarStageActions;
