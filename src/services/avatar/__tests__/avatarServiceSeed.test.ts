/**
 * Stage seed + stance re-seed (avatar bundle phase 4-2, AvatarBundleSpec §11).
 *
 * The seed takes the active appearance, reads the stance from the snapshot's
 * current expression, fetches the appearance-level document with that stance
 * and mounts it. A stance event whose document names another look re-seeds
 * BEFORE the event is dispatched; the same look does not re-seed.
 */

import type { AppearanceDocument, StageEvent } from '@soulbitsai/avatar-stage';

const mockGetAvatarState = jest.fn();
const mockFetchAppearanceDocument = jest.fn();

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../../engine/EngineApiClient', () => ({
  engineApiClient: {
    getAvatarState: (...args: unknown[]) => mockGetAvatarState(...args),
  },
}));

jest.mock('../../engine/EngineService', () => ({
  getEngineConnection: () => ({
    adminBaseUrl: 'http://127.0.0.1:28081',
    token: 'tok',
  }),
  onEngineConnectionChange: jest.fn(() => () => {}),
}));

jest.mock('../avatarClient', () => ({
  fetchAppearanceDocument: (...args: unknown[]) =>
    mockFetchAppearanceDocument(...args),
}));

import {
  dispatchStageEventWithStanceReseed,
  loadAvatarStageSeed,
  planStageAppearanceReseed,
  planStageGarmentsEvent,
  planStageStanceReseed,
  stageEventAppearanceBindingId,
  stageEventAppearanceReason,
} from '../avatarService';

function appearance(overrides: Record<string, unknown> = {}) {
  return {
    id: 'avap-1',
    character_profile_id: 'prof-1',
    library_item_id: 'avli-1',
    outfit_row_id: 'avout-1',
    label: 'Default',
    gating_text: '',
    visibility: 'public',
    expression_keys_json: 'null',
    stance_keys_json: 'null',
    is_active: 1,
    sort_order: 0,
    created_at: '2026-11-22T10:00:00Z',
    updated_at: '2026-11-22T10:00:00Z',
    deleted_at: null,
    ...overrides,
  };
}

function documentFor(lookId: string, stance = 'seated'): AppearanceDocument {
  return {
    appearance_id: 'avap-1',
    set_id: 'soulbits.draconia.default',
    outfit_id: 'default',
    stance,
    nsfw: false,
    disabled: false,
    look: {
      library_item_id: lookId,
      name: `Look ${lookId}`,
      variant: 'rive',
      manifest: { artboard: 'Draconia' },
      assets: [
        {
          id: 'avat-3',
          kind: 'rive',
          url: '/api/avatar/assets/avat-3',
          poster_url: '/api/avatar/assets/avat-3/poster',
          thumb_url: '/api/avatar/assets/avat-3/thumb',
        },
      ],
    },
    body: null,
    garments: [],
    garments_off: [],
    state: null,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('loadAvatarStageSeed', () => {
  it('fetches the appearance document for the snapshot stance', async () => {
    mockGetAvatarState.mockResolvedValue({
      entity_id: 'ent-1',
      current_expression: {
        emotional_state: 'calm',
        facial_expression: 'soft',
        expression_key: 'neutral',
        stance_key: 'seated',
      },
      active_appearance: appearance(),
      available_appearances: [appearance()],
      expression_set_ref: { set: 'character', registry: true, presences: [] },
    });
    const doc = documentFor('avli-seated', 'seated');
    mockFetchAppearanceDocument.mockResolvedValue(doc);

    const seed = await loadAvatarStageSeed('ent-1');

    expect(mockFetchAppearanceDocument).toHaveBeenCalledWith(
      'prof-1',
      'avap-1',
      'seated',
    );
    expect(seed).toMatchObject({
      entityId: 'ent-1',
      document: doc,
      mountedLookId: 'avli-seated',
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      posterUrl: '/api/avatar/assets/avat-3/poster',
    });
    expect(seed.snapshot.active_appearance?.id).toBe('avap-1');
  });

  it('fetches the default stance when the snapshot has no stance', async () => {
    mockGetAvatarState.mockResolvedValue({
      entity_id: 'ent-1',
      current_expression: null,
      active_appearance: appearance(),
      available_appearances: [appearance()],
      expression_set_ref: { set: 'character', registry: true, presences: [] },
    });
    const doc = documentFor('avli-1', '');
    mockFetchAppearanceDocument.mockResolvedValue(doc);

    const seed = await loadAvatarStageSeed('ent-1');

    expect(mockFetchAppearanceDocument).toHaveBeenCalledWith(
      'prof-1',
      'avap-1',
      '',
    );
    expect(seed.mountedLookId).toBe('avli-1');
  });

  it('resolves with no document when the entity has no appearance', async () => {
    mockGetAvatarState.mockResolvedValue({
      entity_id: 'ent-1',
      current_expression: null,
      active_appearance: null,
      available_appearances: [],
      expression_set_ref: { set: '', registry: false, presences: [] },
    });

    const seed = await loadAvatarStageSeed('ent-1');

    expect(mockFetchAppearanceDocument).not.toHaveBeenCalled();
    expect(seed.document).toBeNull();
    expect(seed.mountedLookId).toBeNull();
  });
});

describe('stance re-seed', () => {
  const stanceEvent = (stanceKey: string): StageEvent =>
    ({
      type: 'AI_EXPRESSION_UPDATE',
      payload: {
        emotional_state: 'calm',
        facial_expression: 'seated',
        stance_key: stanceKey,
      },
      t: 1000,
    }) as StageEvent;

  it('fetches the stance document and re-seeds BEFORE dispatching', async () => {
    const event = stanceEvent('seated');
    const doc = documentFor('avli-seated', 'seated');
    mockFetchAppearanceDocument.mockResolvedValue(doc);
    const order: string[] = [];

    const reseeded = await dispatchStageEventWithStanceReseed(event, {
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
      currentStance: '',
      loadAppearance: loaded => {
        expect(loaded).toBe(doc);
        order.push('load');
      },
      sendEvent: () => {
        order.push('send');
      },
    });

    expect(mockFetchAppearanceDocument).toHaveBeenCalledWith(
      'prof-1',
      'avap-1',
      'seated',
    );
    expect(reseeded).toBe(true);
    expect(order).toEqual(['load', 'send']);
  });

  it('does not re-seed when the document names the mounted look', async () => {
    const event = stanceEvent('seated');
    mockFetchAppearanceDocument.mockResolvedValue(documentFor('avli-1', 'seated'));
    const loadAppearance = jest.fn();
    const sendEvent = jest.fn();

    const reseeded = await dispatchStageEventWithStanceReseed(event, {
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
      currentStance: '',
      loadAppearance,
      sendEvent,
    });

    expect(reseeded).toBe(false);
    expect(loadAppearance).not.toHaveBeenCalled();
    expect(sendEvent).toHaveBeenCalledWith(event);
  });

  it('skips the document fetch for an expression-only update at no stance', async () => {
    const event = {
      type: 'AI_EXPRESSION_UPDATE',
      payload: {
        emotional_state: 'happy',
        facial_expression: 'smile',
        expression_key: 'joy',
      },
      t: 1000,
    } as StageEvent;

    await expect(
      planStageStanceReseed(event, {
        profileId: 'prof-1',
        appearanceId: 'avap-1',
        mountedLookId: 'avli-1',
        currentStance: '',
      }),
    ).resolves.toBeNull();
    expect(mockFetchAppearanceDocument).not.toHaveBeenCalled();
  });

  it('still dispatches when the document fetch fails (fail-open)', async () => {
    mockFetchAppearanceDocument.mockRejectedValue(new Error('engine offline'));
    const sendEvent = jest.fn();

    const reseeded = await dispatchStageEventWithStanceReseed(
      stanceEvent('seated'),
      {
        profileId: 'prof-1',
        appearanceId: 'avap-1',
        mountedLookId: 'avli-1',
        currentStance: '',
        loadAppearance: jest.fn(),
        sendEvent,
      },
    );

    expect(reseeded).toBe(false);
    expect(sendEvent).toHaveBeenCalled();
  });
});

describe('appearance re-seed', () => {
  const appearanceEvent = (
    bindingId?: unknown,
    payload: Record<string, unknown> = {},
  ): StageEvent =>
    ({
      type: 'APPEARANCE_UPDATE',
      payload: {
        entity_id: 'ent-1',
        appearance_id: 'avout-2',
        ...(bindingId !== undefined ? { binding_id: bindingId } : {}),
        preview: {},
        reason: 'activated',
        ...payload,
      },
      t: 1000,
    }) as unknown as StageEvent;

  const stanceEvent = (): StageEvent =>
    ({
      type: 'AI_EXPRESSION_UPDATE',
      payload: { stance_key: 'seated' },
      t: 1000,
    }) as StageEvent;

  it('reads the trimmed binding id of APPEARANCE_UPDATE only', () => {
    expect(stageEventAppearanceBindingId(appearanceEvent('  avap-2  '))).toBe(
      'avap-2',
    );
    expect(stageEventAppearanceBindingId(appearanceEvent())).toBe('');
    expect(stageEventAppearanceBindingId(stanceEvent())).toBeNull();
    expect(stageEventAppearanceBindingId(null)).toBeNull();
  });

  it('resolves another binding and its document look', async () => {
    const doc = documentFor('avli-2', 'seated');
    const fetchDocument = jest.fn().mockResolvedValue(doc);

    const plan = await planStageAppearanceReseed(appearanceEvent(' avap-2 '), {
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
      currentStance: 'seated',
      fetchDocument,
    });

    expect(fetchDocument).toHaveBeenCalledWith('prof-1', 'avap-2', 'seated');
    expect(plan).toEqual({
      appearanceId: 'avap-2',
      document: doc,
      lookId: 'avli-2',
    });
  });

  it('uses the default document fetch and empty stance when absent', async () => {
    const doc = documentFor('avli-default', '');
    mockFetchAppearanceDocument.mockResolvedValue(doc);

    const plan = await planStageAppearanceReseed(appearanceEvent('avap-2'), {
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
    });

    expect(mockFetchAppearanceDocument).toHaveBeenCalledWith(
      'prof-1',
      'avap-2',
      '',
    );
    expect(plan?.lookId).toBe('avli-default');
  });

  it('returns null for the same binding, a missing id, another event or no profile', async () => {
    const fetchDocument = jest.fn();
    const base = {
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
      currentStance: '',
      fetchDocument,
    };

    await expect(
      planStageAppearanceReseed(appearanceEvent('avap-1'), base),
    ).resolves.toBeNull();
    await expect(
      planStageAppearanceReseed(appearanceEvent(), base),
    ).resolves.toBeNull();
    await expect(
      planStageAppearanceReseed(stanceEvent(), base),
    ).resolves.toBeNull();
    await expect(
      planStageAppearanceReseed(appearanceEvent('avap-2'), {
        ...base,
        profileId: null,
      }),
    ).resolves.toBeNull();
    expect(fetchDocument).not.toHaveBeenCalled();
  });

  it('rejects when the appearance document fetch fails', async () => {
    const fetchDocument = jest.fn().mockRejectedValue(new Error('engine offline'));

    await expect(
      planStageAppearanceReseed(appearanceEvent('avap-2'), {
        profileId: 'prof-1',
        appearanceId: 'avap-1',
        mountedLookId: 'avli-1',
        currentStance: '',
        fetchDocument,
      }),
    ).rejects.toThrow('engine offline');
  });

  it('injects the document before sending APPEARANCE_UPDATE and reports the plan', async () => {
    const event = appearanceEvent('avap-2');
    const doc = documentFor('avli-2', 'seated');
    const fetchDocument = jest.fn().mockResolvedValue(doc);
    const order: string[] = [];
    const onAppearanceResolved = jest.fn(plan => {
      order.push('resolved');
      expect(plan).toEqual({
        appearanceId: 'avap-2',
        document: doc,
        lookId: 'avli-2',
      });
    });

    const reseeded = await dispatchStageEventWithStanceReseed(event, {
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
      currentStance: 'seated',
      fetchDocument,
      loadAppearance: loaded => {
        expect(loaded).toBe(doc);
        order.push('load');
      },
      sendEvent: sent => {
        expect(sent).toBe(event);
        order.push('send');
      },
      onAppearanceResolved,
    });

    expect(reseeded).toBe(true);
    expect(order.indexOf('load')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('load')).toBeLessThan(order.indexOf('send'));
    expect(onAppearanceResolved).toHaveBeenCalledTimes(1);
  });

  it('still sends APPEARANCE_UPDATE when the fetch fails (fail-open)', async () => {
    const event = appearanceEvent('avap-2');
    const fetchDocument = jest.fn().mockRejectedValue(new Error('engine offline'));
    const loadAppearance = jest.fn();
    const sendEvent = jest.fn();
    const onAppearanceResolved = jest.fn();

    const reseeded = await dispatchStageEventWithStanceReseed(event, {
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
      currentStance: '',
      fetchDocument,
      loadAppearance,
      sendEvent,
      onAppearanceResolved,
    });

    expect(reseeded).toBe(false);
    expect(loadAppearance).not.toHaveBeenCalled();
    expect(sendEvent).toHaveBeenCalledWith(event);
    expect(onAppearanceResolved).not.toHaveBeenCalled();
  });
});

describe('garment switch events', () => {
  const garmentEvent = (
    bindingId = 'avap-1',
    payload: Record<string, unknown> = {},
  ): StageEvent =>
    ({
      type: 'APPEARANCE_UPDATE',
      payload: {
        entity_id: 'ent-1',
        appearance_id: 'avout-1',
        binding_id: bindingId,
        reason: 'garments',
        preview: {},
        ...payload,
      },
      t: 1000,
    }) as unknown as StageEvent;

  const garmentSnapshot = (overrides: Record<string, unknown> = {}) => ({
    entity_id: 'ent-1',
    current_expression: null,
    active_appearance: appearance({
      garments: [
        { library_item_id: 'gar-1', name: 'Draconia — top garment (VRM)' },
        { library_item_id: 'gar-2', name: 'Draconia — socks garment (VRM)' },
      ],
      garments_off: ['gar-2'],
      nsfw: true,
      ...overrides,
    }),
    available_appearances: [appearance()],
    expression_set_ref: { set: 'character', registry: true, presences: [] },
  });

  it('reads the trimmed garments reason of APPEARANCE_UPDATE only', () => {
    expect(stageEventAppearanceReason(garmentEvent())).toBe('garments');
    expect(stageEventAppearanceReason(garmentEvent('avap-1', { reason: ' activated ' }))).toBe(
      'activated',
    );
    expect(stageEventAppearanceReason(null)).toBeNull();
  });

  it('refreshes the snapshot and sends setGarments for the mounted body', async () => {
    mockGetAvatarState.mockResolvedValue(garmentSnapshot());
    const fetchDocument = jest.fn();
    const loadAppearance = jest.fn();
    const onSnapshotRefreshed = jest.fn();
    const sent: StageEvent[] = [];
    const event = garmentEvent();

    const reseeded = await dispatchStageEventWithStanceReseed(event, {
      entityId: 'ent-1',
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
      currentStance: '',
      fetchDocument,
      loadAppearance,
      sendEvent: next => sent.push(next),
      onSnapshotRefreshed,
    });

    expect(mockGetAvatarState).toHaveBeenCalledWith('ent-1');
    expect(onSnapshotRefreshed).toHaveBeenCalledTimes(1);
    expect(fetchDocument).not.toHaveBeenCalled();
    expect(loadAppearance).not.toHaveBeenCalled();
    expect(sent).toContainEqual(event);
    expect(sent).toContainEqual({
      type: 'setGarments',
      payload: {
        appearance_id: 'avap-1',
        garments: ['gar-1'],
        garments_off: ['gar-2'],
      },
    });
    expect(reseeded).toBe(false);
  });

  it('re-seeds when the refreshed body id no longer matches the mounted one', async () => {
    mockGetAvatarState.mockResolvedValue(
      garmentSnapshot({ library_item_id: 'avli-other' }),
    );
    const doc = documentFor('avli-1', '');
    const fetchDocument = jest.fn().mockResolvedValue(doc);
    const loadAppearance = jest.fn();
    const sendEvent = jest.fn();
    const onAppearanceResolved = jest.fn();

    const reseeded = await dispatchStageEventWithStanceReseed(
      garmentEvent(),
      {
        entityId: 'ent-1',
        profileId: 'prof-1',
        appearanceId: 'avap-1',
        mountedLookId: 'avli-1',
        currentStance: '',
        fetchDocument,
        loadAppearance,
        sendEvent,
        onAppearanceResolved,
      },
    );

    expect(fetchDocument).toHaveBeenCalledWith('prof-1', 'avap-1', '');
    expect(loadAppearance).toHaveBeenCalledWith(doc);
    expect(sendEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'APPEARANCE_UPDATE' }));
    expect(onAppearanceResolved).toHaveBeenCalledWith(
      expect.objectContaining({ appearanceId: 'avap-1' }),
    );
    expect(reseeded).toBe(true);
  });

  it('re-seeds when the garments event names another binding', async () => {
    mockGetAvatarState.mockResolvedValue(
      garmentSnapshot({ id: 'avap-2', library_item_id: 'avli-2' }),
    );
    const doc = { ...documentFor('avli-2', ''), appearance_id: 'avap-2' };
    const fetchDocument = jest.fn().mockResolvedValue(doc);
    const loadAppearance = jest.fn();
    const sendEvent = jest.fn();
    const plan = await planStageGarmentsEvent(garmentEvent('avap-2'), {
      entityId: 'ent-1',
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
      currentStance: '',
      fetchDocument,
    });

    expect(fetchDocument).toHaveBeenCalledWith('prof-1', 'avap-2', '');
    expect(plan).toEqual({
      mode: 'reseed',
      appearanceId: 'avap-2',
      document: doc,
      lookId: 'avli-2',
    });
    expect(loadAppearance).not.toHaveBeenCalled();
    expect(sendEvent).not.toHaveBeenCalled();
  });

  it('fails open when the snapshot refresh fails', async () => {
    mockGetAvatarState.mockRejectedValue(new Error('engine offline'));
    const loadAppearance = jest.fn();
    const sendEvent = jest.fn();
    const event = garmentEvent();

    const reseeded = await dispatchStageEventWithStanceReseed(event, {
      entityId: 'ent-1',
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      mountedLookId: 'avli-1',
      currentStance: '',
      loadAppearance,
      sendEvent,
    });

    expect(reseeded).toBe(false);
    expect(loadAppearance).not.toHaveBeenCalled();
    expect(sendEvent).toHaveBeenCalledWith(event);
  });
});
