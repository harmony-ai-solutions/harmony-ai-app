/**
 * Avatar view-mode store (avatar feature 3-3 / 5-1).
 *
 * The contract tables are imported from the vendored package, so "the app host
 * agrees with the contract" is CHECKED rather than re-typed:
 *
 *   MODE_RESOLUTION_CASES  → `resolveEntityStageMode`
 *   STAGE_TRANSITION_CASES → `modeTransitionAction`
 *   MODE_SWITCHER_CASES    → `resolveDockState` + the pill's store gate
 *   CAPABILITY_FLAG_SNAPSHOT → `capabilityFlagsForMode` / `getCapabilityFlag`
 *
 * Plus the integration half no shared table covers: AsyncStorage persistence
 * (round-trip + untrusted values), the dispatch-queue seam, the handle registry
 * and the zero-rendering gate (`shouldMountStage`).
 */

import {
  CAPABILITY_FLAG_SNAPSHOT,
  MODE_RESOLUTION_CASES,
  MODE_SWITCHER_CASES,
  STAGE_TRANSITION_CASES,
} from '@soulbitsai/avatar-stage/testdata';
import {
  CAPABILITY_FLAGS,
  capabilityFlagsForMode,
  getCapabilityFlag,
} from '@soulbitsai/avatar-stage';
import type { StageEvent, StageHandle, StageMode } from '@soulbitsai/avatar-stage';

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import {
  avatarStageActions as store,
  hydrateAvatarStageStore,
  resetAvatarStageStore,
  STAGE_STATUS,
} from '../avatarStageStore';
import {
  AVATAR_STAGE_STORAGE_KEY,
  appearanceCountOf,
  loadAvatarPreferences,
  modeTransitionAction,
  normalizeAvatarStateSnapshot,
  persistAvatarPreferences,
  resolveDockState,
  resolveEntityStageMode,
  resolveEntityStageModeDetailed,
  shouldMountStage,
  type AvatarPreferenceStorage,
} from '../avatarStageUtils';

// ── In-memory storage (tests real key names + untrusted values) ─────────────

function makeStorage(initial: Record<string, string> = {}): AvatarPreferenceStorage & {
  map: Map<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: jest.fn(async (key: string) => map.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      map.set(key, value);
    }),
  };
}

const emptySnapshot = (entityId: string, appearances: number) => ({
  entity_id: entityId,
  current_expression: null,
  active_appearance: null,
  available_appearances: Array.from({ length: appearances }, (_, i) => ({
    id: `avap-${i}`,
    character_profile_id: 'prof-1',
    library_item_id: `avli-${i}`,
    label: `look ${i}`,
    gating_text: '',
    visibility: 'public',
    expression_keys_json: 'null',
    stance_keys_json: 'null',
    is_active: i === 0 ? 1 : 0,
    sort_order: i,
    created_at: '2026-11-22T10:00:00Z',
    updated_at: '2026-11-22T10:00:00Z',
    deleted_at: null,
  })),
  expression_set_ref: { set: 'character', registry: true, presences: [] },
});

const fakeHandle = (): StageHandle & { dispatched: StageEvent[]; destroyed: boolean } => {
  const handle = {
    dispatched: [] as StageEvent[],
    destroyed: false,
    dispatch(event: StageEvent) {
      handle.dispatched.push(event);
    },
    snapshot: () => ({}) as never,
    destroy() {
      handle.destroyed = true;
    },
  };
  return handle;
};

beforeEach(() => {
  resetAvatarStageStore();
});

// ── Contract tables ─────────────────────────────────────────────────────────

describe('mode resolution — shared MODE_RESOLUTION_CASES', () => {
  it.each(MODE_RESOLUTION_CASES.map(c => [c.id, c] as const))(
    '%s resolves to the documented mode (and reason)',
    (_id, row) => {
      const prefs = {
        modeByEntity: (row.storedPreference
          ? { 'ent-1': row.storedPreference }
          : {}) as Record<string, StageMode>,
        avatarsOff: row.avatarsOff,
      };
      expect(resolveEntityStageMode(prefs, 'ent-1', row.appearanceCount)).toBe(row.expected);
      expect(resolveEntityStageModeDetailed(prefs, 'ent-1', row.appearanceCount)).toEqual({
        mode: row.expected,
        reason: row.reason,
      });
    },
  );

  it('normalises untrusted appearance counts the way the contract does', () => {
    const prefs = { modeByEntity: { e: 'side-by-side' as const }, avatarsOff: false };
    expect(resolveEntityStageMode(prefs, 'e', Number.NaN)).toBe('chat-only');
    expect(resolveEntityStageMode(prefs, 'e', -3)).toBe('chat-only');
    expect(resolveEntityStageMode(prefs, 'e', 0.9)).toBe('chat-only');
    expect(resolveEntityStageMode(prefs, 'e', 1.9)).toBe('side-by-side');
  });

  it('a hand-edited (invalid) stored value resolves to chat-only', () => {
    const prefs = { modeByEntity: { e: 'FULLSCREEN' as never }, avatarsOff: false };
    expect(resolveEntityStageModeDetailed(prefs, 'e', 3)).toEqual({
      mode: 'chat-only',
      reason: 'invalid-preference',
    });
  });
});

describe('stage transitions — shared STAGE_TRANSITION_CASES', () => {
  it.each(STAGE_TRANSITION_CASES.map(c => [c.id, c] as const))('%s → %s', (_id, row) => {
    expect(modeTransitionAction(row.from, row.to)).toBe(row.expected);
  });
});

describe('mode switcher — shared MODE_SWITCHER_CASES', () => {
  it.each(MODE_SWITCHER_CASES.map(c => [c.id, c] as const))(
    '%s visibility/enabled',
    (_id, row) => {
      const state = resolveDockState({
        appearanceCount: row.appearanceCount,
        avatarsOff: row.avatarsOff,
        context: row.context,
      });
      expect(state.visible).toBe(row.expectedVisible);
      expect(state.enabled).toBe(row.expectedEnabled);
    },
  );

  it('the store gate matches the table for the main chat surface', () => {
    resetAvatarStageStore();
    store.setEntityAvatarState('ent-1', emptySnapshot('ent-1', 0));
    expect(store.resolveDock('ent-1')).toMatchObject({ visible: true, enabled: false });

    store.setEntityAvatarState('ent-1', emptySnapshot('ent-1', 1));
    expect(store.resolveDock('ent-1')).toMatchObject({ visible: true, enabled: true });

    store.setAvatarsOff(true);
    expect(store.resolveDock('ent-1')).toMatchObject({ visible: false, enabled: false });
  });
});

describe('capability flags — registry snapshot', () => {
  it('declares exactly the snapshot flags (ids/phases/modes/status)', () => {
    expect(
      CAPABILITY_FLAGS.map(({ id, phase, modes, status }) => ({ id, phase, modes, status })),
    ).toEqual(
      CAPABILITY_FLAG_SNAPSHOT.map(({ id, phase, modes, status }) => ({ id, phase, modes, status })),
    );
  });

  it('chat-only shows no flag; side-by-side shows camera; fullscreen shows both', () => {
    expect(capabilityFlagsForMode('chat-only')).toHaveLength(0);
    expect(capabilityFlagsForMode('side-by-side').map(f => f.id)).toEqual(['camera']);
    expect(capabilityFlagsForMode('fullscreen').map(f => f.id)).toEqual([
      'camera',
      'realtime-chat-in-fullscreen',
    ]);
    expect(getCapabilityFlag('camera')?.phase).toBe('10');
    // The retired stream-variant flag must never reappear.
    expect(CAPABILITY_FLAGS.map(f => f.id)).not.toContain('stream');
  });
});

// ── Zero-rendering gate ─────────────────────────────────────────────────────

describe('shouldMountStage — the zero-rendering guarantee', () => {
  it('mounts only for a stage mode with an appearance, avatars on, on the chat surface', () => {
    expect(
      shouldMountStage({ mode: 'side-by-side', appearanceCount: 1, avatarsOff: false }),
    ).toBe(true);
    expect(
      shouldMountStage({ mode: 'fullscreen', appearanceCount: 3, avatarsOff: false }),
    ).toBe(true);
    expect(shouldMountStage({ mode: 'chat-only', appearanceCount: 3, avatarsOff: false })).toBe(
      false,
    );
    expect(shouldMountStage({ mode: 'side-by-side', appearanceCount: 0, avatarsOff: false })).toBe(
      false,
    );
    expect(shouldMountStage({ mode: 'side-by-side', appearanceCount: 1, avatarsOff: true })).toBe(
      false,
    );
    expect(
      shouldMountStage({
        mode: 'side-by-side',
        appearanceCount: 1,
        avatarsOff: false,
        surface: 'floating-chat',
      }),
    ).toBe(false);
  });

  it('the store gate uses the cached snapshot', () => {
    store.setEntityAvatarState('ent-1', emptySnapshot('ent-1', 2));
    expect(store.appearanceCountFor('ent-1')).toBe(2);
    expect(store.shouldMountStage('ent-1')).toBe(false); // never auto-enter
    store.setMode('ent-1', 'side-by-side');
    expect(store.shouldMountStage('ent-1')).toBe(true);
    store.setAvatarsOff(true);
    expect(store.shouldMountStage('ent-1')).toBe(false);
  });
});

// ── Preferences (AsyncStorage) ──────────────────────────────────────────────

describe('preferences persistence', () => {
  it('round-trips through the storage key', async () => {
    const storage = makeStorage();
    await persistAvatarPreferences(
      {
        modeByEntity: { 'ent-1': 'fullscreen', bad: 'nope' as never },
        avatarsOff: true,
        blinkEnabled: false,
        renderByEntity: {},
        textureQuality: 'low',
      },
      storage,
    );
    expect(storage.map.has(AVATAR_STAGE_STORAGE_KEY)).toBe(true);
    await expect(loadAvatarPreferences(storage)).resolves.toEqual({
      modeByEntity: { 'ent-1': 'fullscreen' },
      avatarsOff: true,
      blinkEnabled: false,
      renderByEntity: {},
      textureQuality: 'low',
    });
  });

  it('never throws on a corrupt store', async () => {
    const storage = makeStorage({ [AVATAR_STAGE_STORAGE_KEY]: '{not json' });
    await expect(loadAvatarPreferences(storage)).resolves.toEqual({
      modeByEntity: {},
      avatarsOff: false,
      blinkEnabled: true,
      renderByEntity: {},
      textureQuality: 'auto',
    });
  });

  it('hydrates the store once and persists setMode/setAvatarsOff/setBlinkEnabled through it', async () => {
    const storage = makeStorage({
      [AVATAR_STAGE_STORAGE_KEY]: JSON.stringify({
        modeByEntity: { 'ent-1': 'side-by-side' },
        avatarsOff: false,
      }),
    });
    resetAvatarStageStore({ storage });
    await hydrateAvatarStageStore();
    expect(store.getState().hydrated).toBe(true);
    expect(store.getState().modeByEntity['ent-1']).toBe('side-by-side');
    // Older stored preferences without the blink field default to blinking on.
    expect(store.getState().blinkEnabled).toBe(true);
    // Older stored preferences without textureQuality default to Automatic.
    expect(store.getState().textureQuality).toBe('auto');

    expect(store.setMode('ent-1', 'fullscreen')).toBe(true);
    expect(store.setMode('ent-1', 'nonsense' as never)).toBe(false);
    store.setAvatarsOff(true);
    store.setBlinkEnabled(false);
    expect(store.setTextureQuality('medium')).toBe(true);
    expect(store.setTextureQuality('nonsense' as never)).toBe(false);

    const parsed = JSON.parse(storage.map.get(AVATAR_STAGE_STORAGE_KEY) ?? '{}');
    expect(parsed).toEqual({
      modeByEntity: { 'ent-1': 'fullscreen' },
      avatarsOff: true,
      blinkEnabled: false,
      renderByEntity: {},
      textureQuality: 'medium',
    });
  });

  it('loads an invalid stored textureQuality as Automatic and persists valid values', async () => {
    const storage = makeStorage({
      [AVATAR_STAGE_STORAGE_KEY]: JSON.stringify({
        textureQuality: 'ultra',
      }),
    });
    await expect(loadAvatarPreferences(storage)).resolves.toMatchObject({
      textureQuality: 'auto',
    });

    resetAvatarStageStore({ storage: makeStorage() });
    expect(store.getState().textureQuality).toBe('auto');
    expect(store.setTextureQuality('hi' as never)).toBe(false);
    expect(store.getState().textureQuality).toBe('auto');
    expect(store.setTextureQuality('high')).toBe(true);
    expect(store.getState().textureQuality).toBe('high');
  });

  it('broadcasts the blink change to every live stage without re-seeding', () => {
    const first = fakeHandle();
    const second = fakeHandle();
    store.registerStageHandle('ent-1', first);
    store.registerStageHandle('ent-2', second);

    store.setBlinkEnabled(false);
    expect(store.getState().blinkEnabled).toBe(false);
    expect(first.dispatched).toEqual([{ type: 'setBlink', payload: { enabled: false } }]);
    expect(second.dispatched).toEqual([{ type: 'setBlink', payload: { enabled: false } }]);
    expect(first.destroyed).toBe(false);
    expect(second.destroyed).toBe(false);

    // Setting the same value again does not re-send.
    store.setBlinkEnabled(false);
    expect(first.dispatched).toHaveLength(1);
    expect(second.dispatched).toHaveLength(1);

    store.setBlinkEnabled(true);
    expect(first.dispatched[1]).toEqual({ type: 'setBlink', payload: { enabled: true } });
    expect(second.dispatched[1]).toEqual({ type: 'setBlink', payload: { enabled: true } });
  });

  it('avatarsOff does NOT rewrite the stored per-entity preference', () => {
    store.setEntityAvatarState('ent-1', emptySnapshot('ent-1', 1));
    store.setMode('ent-1', 'fullscreen');
    store.setAvatarsOff(true);
    expect(store.getState().modeByEntity['ent-1']).toBe('fullscreen');
    expect(store.resolvedModeFor('ent-1')).toBe('chat-only');
    store.setAvatarsOff(false);
    expect(store.resolvedModeFor('ent-1')).toBe('fullscreen');
  });

  it('exitFullscreen returns to the previous mode (or chat-only on a cold start)', () => {
    store.setEntityAvatarState('ent-1', emptySnapshot('ent-1', 1));
    store.setMode('ent-1', 'fullscreen');
    // No previous mode recorded for a cold start: safe baseline.
    expect(store.exitFullscreen('ent-1')).toBe('chat-only');

    store.setMode('ent-1', 'side-by-side');
    store.setMode('ent-1', 'fullscreen');
    expect(store.exitFullscreen('ent-1')).toBe('side-by-side');
  });
});

// ── Snapshot cache + feeds ──────────────────────────────────────────────────

describe('snapshot cache + live feeds', () => {
  it('normalises and projects the active appearance', () => {
    store.setEntityAvatarState('ent-1', emptySnapshot('ent-1', 2));
    const state = store.getState();
    expect(state.snapshotCache['ent-1'].available_appearances).toHaveLength(2);
    expect(appearanceCountOf(state.snapshotCache['ent-1'])).toBe(2);
    // No active binding in the fixture ⇒ null projection.
    expect(state.activeAppearanceByEntity['ent-1']).toBeNull();
  });

  it('normalises a partial payload instead of throwing', () => {
    const snapshot = normalizeAvatarStateSnapshot({ entity_id: 'e' }, 'e');
    expect(snapshot.available_appearances).toEqual([]);
    expect(snapshot.active_appearance).toBeNull();
    expect(snapshot.expression_set_ref).toEqual({ set: '', registry: false, presences: [] });
  });

  it('coalesces concurrent ensureAvatarState calls and honours force', async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const fetcher = jest.fn(
      () => new Promise<unknown>(resolve => {
        resolveFirst = resolve;
      }),
    );
    const first = store.ensureAvatarState('ent-1', fetcher);
    const second = store.ensureAvatarState('ent-1', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    resolveFirst(emptySnapshot('ent-1', 1));
    await Promise.all([first, second]);
    expect(store.appearanceCountFor('ent-1')).toBe(1);

    // Warm cache answers without a fetch.
    await store.ensureAvatarState('ent-1', fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    const forced = store.ensureAvatarState('ent-1', async () => emptySnapshot('ent-1', 2), {
      force: true,
    });
    await forced;
    expect(store.appearanceCountFor('ent-1')).toBe(2);
  });

  it('expression + speaking feeds clamp and clear', () => {
    store.setEntityExpression('ent-1', { emotional_state: 'calm', facial_expression: 'smile' });
    expect(store.currentExpressionFor('ent-1')).toMatchObject({ emotional_state: 'calm' });
    store.setEntityExpression('ent-1', null);
    expect(store.currentExpressionFor('ent-1')).toBeNull();

    store.setEntitySpeaking('ent-1', { active: true, viseme: 'aa', amplitude: 4 });
    expect(store.currentSpeakingFor('ent-1')).toMatchObject({
      active: true,
      viseme: 'aa',
      amplitude: 1,
    });
    store.setEntitySpeaking('ent-1', { active: false, viseme: '', amplitude: Number.NaN });
    expect(store.currentSpeakingFor('ent-1')).toMatchObject({ viseme: null, amplitude: 0 });
    store.clearEntitySpeaking('ent-1');
    expect(store.currentSpeakingFor('ent-1')).toBeNull();
  });
});

// ── Handle registry + dispatch seam ────────────────────────────────────────

describe('stage handle registry + dispatch queue', () => {
  const expression: StageEvent = {
    type: 'AI_EXPRESSION_UPDATE',
    payload: { emotional_state: 'calm', facial_expression: 'smile' },
  };

  it('drops events when no stage exists (chat-only accumulates nothing)', () => {
    store.setStageStatus(STAGE_STATUS.IDLE);
    expect(store.dispatchStageEvent('ent-1', expression)).toBe(false);
    expect(store.pendingEventCount('ent-1')).toBe(0);
  });

  it('queues while hydrating and flushes on register', () => {
    store.setStageStatus(STAGE_STATUS.HYDRATING);
    expect(store.dispatchStageEvent('ent-1', expression)).toBe(false);
    expect(store.pendingEventCount('ent-1')).toBe(1);

    const handle = fakeHandle();
    store.registerStageHandle('ent-1', handle);
    expect(handle.dispatched).toEqual([expression]);
    expect(store.pendingEventCount('ent-1')).toBe(0);
    expect(store.hasStageHandle('ent-1')).toBe(true);
  });

  it('bounds the hydration queue (oldest dropped)', () => {
    store.setStageStatus(STAGE_STATUS.HYDRATING);
    for (let i = 0; i < 40; i += 1) {
      store.dispatchStageEvent('ent-1', {
        type: 'AI_EXPRESSION_UPDATE',
        payload: { emotional_state: `s${i}`, facial_expression: 'x' },
      });
    }
    expect(store.pendingEventCount('ent-1')).toBe(32);
    const handle = fakeHandle();
    store.registerStageHandle('ent-1', handle);
    expect(handle.dispatched).toHaveLength(32);
    expect((handle.dispatched[31].payload as { emotional_state: string }).emotional_state).toBe(
      's39',
    );
  });

  it('forwards straight to a live handle and survives a destroyed one', () => {
    const handle = fakeHandle();
    store.registerStageHandle('ent-1', handle);
    expect(store.dispatchStageEvent('ent-1', expression)).toBe(true);
    expect(handle.dispatched).toHaveLength(1);

    handle.dispatch = () => {
      throw new Error('destroyed');
    };
    expect(store.dispatchStageEvent('ent-1', expression)).toBe(false);
    expect(store.hasStageHandle('ent-1')).toBe(false);
  });

  it('unregister only removes the matching handle', () => {
    const first = fakeHandle();
    const second = fakeHandle();
    store.registerStageHandle('ent-1', first);
    store.registerStageHandle('ent-1', second);
    store.unregisterStageHandle('ent-1', first);
    expect(store.getStageHandle('ent-1')).toBe(second);
    store.unregisterStageHandle('ent-1');
    expect(store.hasStageHandle('ent-1')).toBe(false);
  });

  it('forwards setGarments only when the switched binding is the mounted one', () => {
    const snapshot = emptySnapshot('ent-1', 1);
    const active = snapshot.available_appearances[0];
    store.setEntityAvatarState(
      'ent-1',
      normalizeAvatarStateSnapshot(
        { ...snapshot, active_appearance: active },
        'ent-1',
      ),
    );
    const handle = fakeHandle();
    store.registerStageHandle('ent-1', handle);
    const action = {
      appearance_id: 'avap-0',
      garments: ['gar-1'],
      garments_off: ['gar-2'],
    };

    expect(store.sendStageGarments('ent-1', action)).toBe(true);
    expect(handle.dispatched).toEqual([
      { type: 'setGarments', payload: action },
    ]);

    expect(
      store.sendStageGarments('ent-1', {
        ...action,
        appearance_id: 'avap-2',
      }),
    ).toBe(false);
    expect(handle.dispatched).toHaveLength(1);
  });

  it('does not send setGarments when no stage handle is mounted', () => {
    expect(
      store.sendStageGarments('ent-1', {
        appearance_id: 'avap-0',
        garments: [],
        garments_off: [],
      }),
    ).toBe(false);
  });

  it('reset destroys every registered handle', () => {
    const handle = fakeHandle();
    store.registerStageHandle('ent-1', handle);
    resetAvatarStageStore();
    expect(handle.destroyed).toBe(true);
    expect(store.hasStageHandle('ent-1')).toBe(false);
  });

  it('notifies subscribers and stops after unsubscribe', () => {
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    store.setAvatarsOff(true);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.setAvatarsOff(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
