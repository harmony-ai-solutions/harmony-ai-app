/**
 * Per-character / per-avatar render overrides (phase 14-3, stage 0.7.0).
 *
 * Covers the store + persistence half: the persisted shape
 * `renderByEntity[entityId][avatarKey]`, untrusted-value sanitising, the
 * effective merge with the avatar's authored settings, and the live
 * `setRender` broadcast (latest wins, no stage re-seed).
 */

import type { StageEvent, StageHandle } from '@soulbitsai/avatar-stage';

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import {
  avatarStageActions as store,
  hydrateAvatarStageStore,
  resetAvatarStageStore,
} from '../avatarStageStore';
import {
  AVATAR_STAGE_STORAGE_KEY,
  loadAvatarPreferences,
  persistAvatarPreferences,
  sanitizeRenderMap,
  type AvatarPreferenceStorage,
} from '../avatarStageUtils';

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

function fakeHandle(): StageHandle & { dispatched: StageEvent[]; destroyed: boolean } {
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
}

beforeEach(() => {
  resetAvatarStageStore();
});

describe('renderByEntity storage shape', () => {
  it('sanitises untrusted stored maps: drops bad shapes, empty sets and invalid fields', () => {
    expect(
      sanitizeRenderMap({
        'ent-1': {
          'set-1': {
            style: 'toon',
            outline: { width: 9, color: '#AABBCC' },
            light: { direction: 'frontLeft' },
            bogus: true,
          },
          'empty-set': { style: 'film' },
          '': { style: 'toon' },
          unreadable: 'nope',
        },
        'ent-2': [],
        'ent-3': { 'set-3': { shading: { depth: 0.4 } } },
      }),
    ).toEqual({
      'ent-1': {
        'set-1': {
          style: 'toon',
          outline: { color: '#aabbcc' },
          light: { direction: 'frontLeft' },
        },
      },
      'ent-3': { 'set-3': { shading: { depth: 0.4 } } },
    });
    expect(sanitizeRenderMap(null)).toEqual({});
    expect(sanitizeRenderMap('nope')).toEqual({});
  });

  it('round-trips through the storage key; older documents load as an empty map', async () => {
    const storage = makeStorage();
    await persistAvatarPreferences(
      {
        modeByEntity: {},
        avatarsOff: false,
        blinkEnabled: true,
        renderByEntity: {
          'ent-1': { 'soulbits.set': { style: 'toon', shading: { depth: 0.7 } } },
        },
        textureQuality: 'auto',
      },
      storage,
    );
    await expect(loadAvatarPreferences(storage)).resolves.toMatchObject({
      renderByEntity: {
        'ent-1': { 'soulbits.set': { style: 'toon', shading: { depth: 0.7 } } },
      },
    });

    const older = makeStorage({
      [AVATAR_STAGE_STORAGE_KEY]: JSON.stringify({
        modeByEntity: { 'ent-1': 'side-by-side' },
        avatarsOff: false,
      }),
    });
    await expect(loadAvatarPreferences(older)).resolves.toEqual({
      modeByEntity: { 'ent-1': 'side-by-side' },
      avatarsOff: false,
      blinkEnabled: true,
      renderByEntity: {},
      textureQuality: 'auto',
    });
  });

  it('hydrates renderByEntity from storage', async () => {
    const storage = makeStorage({
      [AVATAR_STAGE_STORAGE_KEY]: JSON.stringify({
        renderByEntity: {
          'ent-1': { 'set-1': { style: 'toon', outline: { width: 0.25 } } },
        },
      }),
    });
    resetAvatarStageStore({ storage });
    await hydrateAvatarStageStore();
    expect(store.getState().renderByEntity).toEqual({
      'ent-1': { 'set-1': { style: 'toon', outline: { width: 0.25 } } },
    });
  });
});

describe('render override actions + live setRender', () => {
  it('stores per entity + avatar key, persists at once, and sends the effective settings', async () => {
    const storage = makeStorage();
    resetAvatarStageStore({ storage });
    const handle = fakeHandle();
    store.registerStageHandle('ent-1', handle);
    store.rememberAuthoredRender('ent-1', 'set-1', {
      style: 'toon',
      shading: { tint: '#c08a9a', depth: 0.5 },
    });

    expect(
      store.setRenderOverrides('ent-1', 'set-1', { shading: { depth: 0.8 } }),
    ).toBe(true);
    expect(store.renderOverridesFor('ent-1', 'set-1')).toEqual({
      shading: { depth: 0.8 },
    });
    expect(handle.dispatched).toContainEqual({
      type: 'setRender',
      payload: {
        render: {
          style: 'toon',
          shading: { tint: '#c08a9a', depth: 0.8 },
        },
      },
    });
    // The stage was not re-seeded.
    expect(handle.dispatched.some(event => event.type !== 'setRender')).toBe(false);

    const parsed = JSON.parse(storage.map.get(AVATAR_STAGE_STORAGE_KEY) ?? '{}');
    expect(parsed.renderByEntity).toEqual({
      'ent-1': { 'set-1': { shading: { depth: 0.8 } } },
    });

    // A second avatar under the same character is a separate bag.
    store.setRenderOverrides('ent-1', 'set-2', { style: 'toon' });
    expect(store.renderOverridesFor('ent-1', 'set-1')).toEqual({
      shading: { depth: 0.8 },
    });
    expect(store.renderOverridesFor('ent-1', 'set-2')).toEqual({ style: 'toon' });
  });

  it('merges with an explicitly passed authored setting and drops invalid fields', () => {
    const handle = fakeHandle();
    store.registerStageHandle('ent-1', handle);
    store.setRenderOverrides(
      'ent-1',
      'set-1',
      { outline: { width: 4 }, light: { direction: 'front' } },
      { style: 'toon', outline: { width: 0.5 } },
    );
    expect(store.renderOverridesFor('ent-1', 'set-1')).toEqual({
      light: { direction: 'front' },
    });
    expect(handle.dispatched[handle.dispatched.length - 1]).toEqual({
      type: 'setRender',
      payload: {
        render: { style: 'toon', outline: { width: 0.5 }, light: { direction: 'front' } },
      },
    });
  });

  it('clears one avatar changes on reset and falls back to authored, or Soft when none', () => {
    const handle = fakeHandle();
    store.registerStageHandle('ent-1', handle);
    store.rememberAuthoredRender('ent-1', 'set-1', { style: 'toon' });
    store.setRenderOverrides('ent-1', 'set-1', { style: 'pbr' });
    handle.dispatched.length = 0;

    expect(store.clearRenderOverrides('ent-1', 'set-1')).toBe(true);
    expect(store.renderOverridesFor('ent-1', 'set-1')).toEqual({});
    expect(store.getState().renderByEntity).toEqual({});
    expect(handle.dispatched).toEqual([
      { type: 'setRender', payload: { render: { style: 'toon' } } },
    ]);

    // No authored settings left: null restores the stage's Soft defaults.
    store.rememberAuthoredRender('ent-1', 'set-1', {});
    store.setRenderOverrides('ent-1', 'set-1', { style: 'toon' });
    handle.dispatched.length = 0;
    store.clearRenderOverrides('ent-1', 'set-1');
    expect(handle.dispatched).toEqual([
      { type: 'setRender', payload: { render: null } },
    ]);
  });

  it('broadcasts to the chat handle and the screen preview handle', () => {
    const main = fakeHandle();
    const preview = fakeHandle();
    store.registerStageHandle('ent-1', main, 'main');
    store.registerStageHandle('ent-1', preview, 'preview');
    expect(store.hasStageHandle('ent-1')).toBe(true);
    expect(store.hasStageHandle('ent-1', 'preview')).toBe(true);

    store.setRenderOverrides('ent-1', 'set-1', { style: 'toon' });
    const expected: StageEvent = {
      type: 'setRender',
      payload: { render: { style: 'toon' } },
    };
    expect(main.dispatched).toContainEqual(expected);
    expect(preview.dispatched).toContainEqual(expected);

    // The blink switch reaches both live stages too.
    main.dispatched.length = 0;
    preview.dispatched.length = 0;
    store.setBlinkEnabled(false);
    expect(main.dispatched).toContainEqual({
      type: 'setBlink',
      payload: { enabled: false },
    });
    expect(preview.dispatched).toContainEqual({
      type: 'setBlink',
      payload: { enabled: false },
    });
  });

  it('unregistering one scope leaves the other handle registered', () => {
    const main = fakeHandle();
    const preview = fakeHandle();
    store.registerStageHandle('ent-1', main, 'main');
    store.registerStageHandle('ent-1', preview, 'preview');
    store.unregisterStageHandle('ent-1', preview, 'preview');
    expect(store.hasStageHandle('ent-1', 'preview')).toBe(false);
    expect(store.hasStageHandle('ent-1', 'main')).toBe(true);
  });

  it('ignores empty ids and keeps effectiveRenderFor pure', () => {
    expect(store.setRenderOverrides('', 'set-1', { style: 'toon' })).toBe(false);
    expect(store.setRenderOverrides('ent-1', '', { style: 'toon' })).toBe(false);
    store.rememberAuthoredRender('ent-1', 'set-1', { style: 'toon' });
    store.setRenderOverrides('ent-1', 'set-1', { shading: { depth: 0.4 } });
    expect(store.effectiveRenderFor('ent-1', 'set-1')).toEqual({
      style: 'toon',
      shading: { depth: 0.4 },
    });
    expect(store.effectiveRenderFor('ent-1', 'set-1', {})).toEqual({
      shading: { depth: 0.4 },
    });
  });
});
