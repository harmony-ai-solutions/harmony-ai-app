/**
 * EntitySessionService — avatar engine-event wiring (avatar feature 5-1).
 *
 * Drives real events through `handleEntityEvent` against a mocked
 * ConnectionManager, and asserts the three observable effects:
 *
 *   1. `AI_EXPRESSION_UPDATE` → store chip feed + a stage event on the
 *      dispatch seam (delivered to the registered handle);
 *   2. `APPEARANCE_UPDATE` → stage event + a FORCED snapshot refresh, and the
 *      optional reveal note is stored (cleared when the update has none);
 *   3. `AVATAR_V1_REQUEST_CAPABILITIES` → the register answer on the DELIVERING
 *      socket, with plugin id `soulbits.app.ui`, and total SILENCE when the
 *      appearance declares the literal `"null"` key list;
 *   4. `AVATAR_V1_PRESENCE_REJECTED` and malformed payloads degrade to a log
 *      (never a throw into the socket path).
 */

import { EventEmitter } from 'eventemitter3';
import type { StageEvent, StageHandle } from '@soulbitsai/avatar-stage';

let mockConnectionManager: EventEmitter & {
  isConnected: jest.Mock;
  createConnection: jest.Mock;
  sendEvent: jest.Mock;
  disconnectConnection: jest.Mock;
};

jest.mock('react-native-device-info', () => ({
  getUniqueId: jest.fn().mockResolvedValue('test-device'),
}));

jest.mock('react-native-track-player', () => ({
  default: { setupPlayer: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../AudioPlayer', () => ({
  __esModule: true,
  default: { stop: jest.fn().mockResolvedValue(undefined) },
  AudioPlayer: class {},
}));

jest.mock('../connection/ConnectionManager', () => {
  const { EventEmitter: EE } = require('eventemitter3');
  const cm = new EE();
  cm.isConnected = jest.fn().mockReturnValue(true);
  cm.createConnection = jest.fn().mockResolvedValue(undefined);
  cm.sendEvent = jest.fn().mockResolvedValue(undefined);
  cm.disconnectConnection = jest.fn();
  cm.getEntityConnection = jest.fn().mockReturnValue(null);
  mockConnectionManager = cm as any;
  return { __esModule: true, default: cm };
});

jest.mock('../ConnectionStateManager', () => ({
  __esModule: true,
  default: {
    getCurrentSource: jest.fn().mockResolvedValue('selfhosted'),
    getSecurityMode: jest.fn().mockResolvedValue('insecure-ssl'),
    getWSSUrl: jest.fn().mockResolvedValue('wss://10.0.2.2:28443/events'),
    getWSUrl: jest.fn().mockResolvedValue('ws://10.0.2.2:28080/events'),
  },
}));

jest.mock('../engine/repositories/interactions', () => ({
  createInteraction: jest.fn().mockResolvedValue(undefined),
  deriveScopeFromParticipants: jest.fn().mockReturnValue('private'),
  deriveParticipantKey: jest.fn().mockReturnValue('claire+user'),
}));

jest.mock('../engine/repositories/conversation_messages', () => ({
  messageExists: jest.fn(),
  createConversationMessage: jest.fn(),
  updateConversationMessage: jest.fn(),
  getConversationMessage: jest.fn(),
}));

/** The avatar read path is the engine — mocked to a controllable snapshot. */
const mockGetEntityAvatarState = jest.fn();
jest.mock('../avatar/avatarService', () => ({
  getEntityAvatarState: (entityId: string) => mockGetEntityAvatarState(entityId),
}));

import { EntitySessionService } from '../EntitySessionService';
import { avatarStageActions, resetAvatarStageStore, STAGE_STATUS } from '../../store/avatarStageStore';

// ── Harness ─────────────────────────────────────────────────────────────────

const initSuccess = (payload: Record<string, unknown>, capabilities: string[]) => ({
  event_id: `evt-${Math.random().toString(36).slice(2, 8)}`,
  event_type: 'INIT_ENTITY',
  status: 'SUCCESS',
  payload: { ...payload, capabilities },
});

const appearance = (overrides: Record<string, unknown> = {}) => ({
  id: 'avap-1',
  character_profile_id: 'prof-1',
  library_item_id: 'avli-1',
  label: 'Default',
  gating_text: '',
  visibility: 'public',
  expression_keys_json: '["neutral","joy"]',
  stance_keys_json: '["idle"]',
  is_active: 1,
  sort_order: 0,
  created_at: '2026-11-22T10:00:00Z',
  updated_at: '2026-11-22T10:00:00Z',
  deleted_at: null,
  ...overrides,
});

const snapshotPayload = (overrides: Record<string, unknown> = {}) => ({
  entity_id: 'claire',
  current_expression: null,
  active_appearance: appearance(),
  available_appearances: [appearance()],
  expression_set_ref: { set: 'character', registry: true, presences: [] },
  ...overrides,
});

const fakeHandle = (): StageHandle & { dispatched: StageEvent[] } => {
  const handle = {
    dispatched: [] as StageEvent[],
    dispatch(event: StageEvent) {
      handle.dispatched.push(event);
    },
    snapshot: () => ({}) as never,
    destroy: () => {},
  };
  return handle;
};

interface Harness {
  svc: EntitySessionService;
  charConn: string;
}

async function startStartedSession(): Promise<Harness> {
  const svc = EntitySessionService.getInstance();
  const session = await svc.startInteractionSession('user', ['user', 'claire'], 'realistic');
  const userConn = session.connections.get('user')!.connectionId;
  const charConn = session.connections.get('claire')!.connectionId;
  await (svc as any).handleEntityEvent(
    'user',
    initSuccess({ interaction_id: 'ix-user-pov' }, ['stt', 'tts']),
    userConn,
  );
  await (svc as any).handleEntityEvent(
    'claire',
    initSuccess({ interaction_id: 'ix-char-pov' }, ['cognition', 'tts']),
    charConn,
  );
  return { svc, charConn };
}

/** Outbound sends whose event_type is an avatar register message. */
function registerSends() {
  return mockConnectionManager.sendEvent.mock.calls
    .map(call => ({ cid: call[0] as string, event: call[1] as any }))
    .filter(row => String(row.event?.event_type ?? '').startsWith('AVATAR_V1_REGISTER'));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockConnectionManager.isConnected.mockReturnValue(true);
  mockConnectionManager.createConnection.mockResolvedValue(undefined);
  mockConnectionManager.sendEvent.mockResolvedValue(undefined);
  mockGetEntityAvatarState.mockResolvedValue(snapshotPayload());
  resetAvatarStageStore();
  (EntitySessionService as any).instance = null;
});

// ── Expression ──────────────────────────────────────────────────────────────

describe('AI_EXPRESSION_UPDATE', () => {
  it('records the chip feed and forwards a stage event to the live handle', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-expr',
        event_type: 'AI_EXPRESSION_UPDATE',
        status: 'NEW',
        payload: {
          entity_id: 'claire',
          emotional_state: 'happy',
          facial_expression: 'soft_smile',
          expression_key: 'joy',
          expression_set: 'character',
          source: 'turn',
        },
      },
      charConn,
    );

    expect(avatarStageActions.currentExpressionFor('claire')).toMatchObject({
      expression_key: 'joy',
      emotional_state: 'happy',
    });
    expect(handle.dispatched).toHaveLength(1);
    expect(handle.dispatched[0]).toMatchObject({
      type: 'AI_EXPRESSION_UPDATE',
      payload: expect.objectContaining({ expression_key: 'joy' }),
    });
    expect(typeof handle.dispatched[0].t).toBe('number');
  });

  it('forwards pose_probe to setPoseProbe on the chat stage only, absent axes as 0', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    const previewHandle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);
    avatarStageActions.registerStageHandle('claire', previewHandle, 'preview');

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-expr-probe',
        event_type: 'AI_EXPRESSION_UPDATE',
        status: 'NEW',
        payload: {
          entity_id: 'claire',
          emotional_state: 'happy',
          facial_expression: 'soft_smile',
          expression_key: 'joy',
          pose_probe: { head_yaw: 35, head_pitch: -20, hips_yaw: 20 },
        },
      },
      charConn,
    );

    expect(handle.dispatched).toHaveLength(2);
    expect(handle.dispatched[0].type).toBe('AI_EXPRESSION_UPDATE');
    expect(handle.dispatched[1]).toMatchObject({
      type: 'setPoseProbe',
      payload: { headYaw: 35, headPitch: -20, headRoll: 0, hipsYaw: 20 },
    });
    expect(previewHandle.dispatched).toHaveLength(0);
    expect(avatarStageActions.currentExpressionFor('claire')).toMatchObject({
      pose_probe: { head_yaw: 35, head_pitch: -20, hips_yaw: 20 },
    });
  });

  it('forwards an empty pose_probe as a zeroed probe', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-expr-probe-zero',
        event_type: 'AI_EXPRESSION_UPDATE',
        status: 'NEW',
        payload: {
          entity_id: 'claire',
          emotional_state: 'calm',
          facial_expression: 'smile',
          pose_probe: {},
        },
      },
      charConn,
    );

    expect(handle.dispatched).toHaveLength(2);
    expect(handle.dispatched[1]).toMatchObject({
      type: 'setPoseProbe',
      payload: { headYaw: 0, headPitch: 0, headRoll: 0, hipsYaw: 0 },
    });
  });

  it('leaves the stage probe untouched without pose_probe', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-expr-no-probe',
        event_type: 'AI_EXPRESSION_UPDATE',
        status: 'NEW',
        payload: {
          entity_id: 'claire',
          emotional_state: 'calm',
          facial_expression: 'smile',
          expression_key: 'neutral',
        },
      },
      charConn,
    );

    expect(handle.dispatched).toHaveLength(1);
    expect(handle.dispatched[0].type).toBe('AI_EXPRESSION_UPDATE');
    expect(handle.dispatched.some(event => event.type === 'setPoseProbe')).toBe(false);
  });

  it('drops a non-number probe axis and keeps the valid siblings', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-expr-probe-bad-axis',
        event_type: 'AI_EXPRESSION_UPDATE',
        status: 'NEW',
        payload: {
          entity_id: 'claire',
          emotional_state: 'calm',
          facial_expression: 'smile',
          pose_probe: { head_yaw: '35', head_pitch: 15, hips_yaw: null },
        },
      },
      charConn,
    );

    expect(handle.dispatched).toHaveLength(2);
    expect(handle.dispatched[1]).toMatchObject({
      type: 'setPoseProbe',
      payload: { headYaw: 0, headPitch: 15, headRoll: 0, hipsYaw: 0 },
    });
  });

  it('a malformed payload is dropped without dispatching or throwing', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await expect(
      (svc as any).handleEntityEvent(
        'claire',
        { event_id: 'evt-bad', event_type: 'AI_EXPRESSION_UPDATE', status: 'NEW', payload: {} },
        charConn,
      ),
    ).resolves.toBeUndefined();
    expect(handle.dispatched).toHaveLength(0);
    expect(avatarStageActions.currentExpressionFor('claire')).toBeNull();
  });

  it('queues during hydration and flushes on register', async () => {
    const { svc, charConn } = await startStartedSession();
    avatarStageActions.setStageStatus(STAGE_STATUS.HYDRATING);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-expr-2',
        event_type: 'AI_EXPRESSION_UPDATE',
        status: 'NEW',
        payload: { emotional_state: 'calm', facial_expression: 'smile', expression_key: 'neutral' },
      },
      charConn,
    );
    expect(avatarStageActions.pendingEventCount('claire')).toBe(1);

    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);
    expect(handle.dispatched).toHaveLength(1);
  });
});

// ── Appearance ──────────────────────────────────────────────────────────────

describe('APPEARANCE_UPDATE', () => {
  it('forwards a stage event AND force-refreshes the snapshot cache', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);
    // Warm the cache with the old count, then have the engine answer with two.
    avatarStageActions.setEntityAvatarState('claire', snapshotPayload());
    mockGetEntityAvatarState.mockResolvedValue(
      snapshotPayload({
        active_appearance: appearance({ id: 'avap-2' }),
        available_appearances: [appearance({ id: 'avap-2' }), appearance({ id: 'avap-3' })],
      }),
    );

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-appearance',
        event_type: 'APPEARANCE_UPDATE',
        status: 'NEW',
        payload: { entity_id: 'claire', appearance_id: 'avap-2', reason: 'reveal' },
      },
      charConn,
    );

    expect(handle.dispatched[0]).toMatchObject({
      type: 'APPEARANCE_UPDATE',
      payload: { entity_id: 'claire', appearance_id: 'avap-2', reason: 'reveal' },
    });
    expect(mockGetEntityAvatarState).toHaveBeenCalledWith('claire');
    expect(avatarStageActions.appearanceCountFor('claire')).toBe(2);
    expect(avatarStageActions.getState().activeAppearanceByEntity['claire']).toMatchObject({
      id: 'avap-2',
    });
  });

  it('records the reveal note when APPEARANCE_UPDATE carries one', async () => {
    const { svc, charConn } = await startStartedSession();
    avatarStageActions.setEntityAvatarState('claire', snapshotPayload());

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-appearance-note',
        event_type: 'APPEARANCE_UPDATE',
        status: 'NEW',
        payload: {
          entity_id: 'claire',
          appearance_id: 'avap-2',
          reason: 'reveal',
          note: {
            key: 'reveal.changed_outfit',
            text: '*Claire switches to their Moon Gown*',
            params: { name: 'Claire', design: 'Moon Gown' },
          },
        },
      },
      charConn,
    );

    expect(avatarStageActions.revealNoteFor('claire')).toMatchObject({
      appearanceId: 'avap-2',
      note: {
        key: 'reveal.changed_outfit',
        text: '*Claire switches to their Moon Gown*',
        params: { name: 'Claire', design: 'Moon Gown' },
      },
    });
  });

  it('clears the previous reveal note when APPEARANCE_UPDATE has none', async () => {
    const { svc, charConn } = await startStartedSession();
    avatarStageActions.setEntityAvatarState('claire', snapshotPayload());
    avatarStageActions.setEntityRevealNote('claire', {
      key: 'reveal.changed_outfit',
      text: '*Claire switches to their Moon Gown*',
      params: { name: 'Claire' },
    });
    expect(avatarStageActions.revealNoteFor('claire')).not.toBeNull();

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-appearance-no-note',
        event_type: 'APPEARANCE_UPDATE',
        status: 'NEW',
        payload: {
          entity_id: 'claire',
          appearance_id: 'avap-3',
          reason: 'reveal',
        },
      },
      charConn,
    );

    expect(avatarStageActions.revealNoteFor('claire')).toBeNull();
  });

  it('a failed refresh keeps the previous cache (no throw)', async () => {
    const { svc, charConn } = await startStartedSession();
    avatarStageActions.setEntityAvatarState('claire', snapshotPayload());
    mockGetEntityAvatarState.mockRejectedValue(new Error('engine offline'));

    await expect(
      (svc as any).handleEntityEvent(
        'claire',
        {
          event_id: 'evt-appearance-2',
          event_type: 'APPEARANCE_UPDATE',
          status: 'NEW',
          payload: { entity_id: 'claire', appearance_id: 'avap-2' },
        },
        charConn,
      ),
    ).resolves.toBeUndefined();
    expect(avatarStageActions.appearanceCountFor('claire')).toBe(1);
  });
});

// ── Register handshake ──────────────────────────────────────────────────────

describe('AVATAR_V1_REQUEST_CAPABILITIES', () => {
  it('answers on the delivering socket with the app plugin id and the REAL wire types', async () => {
    const { svc, charConn } = await startStartedSession();
    avatarStageActions.setEntityAvatarState('claire', snapshotPayload());
    mockConnectionManager.sendEvent.mockClear();

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-req',
        event_type: 'AVATAR_V1_REQUEST_CAPABILITIES',
        status: 'NEW',
        payload: { entity_id: 'claire' },
      },
      charConn,
    );

    const sends = registerSends();
    expect(sends).toHaveLength(2);
    expect(sends.every(send => send.cid === charConn)).toBe(true);
    expect(sends.map(send => send.event.event_type)).toEqual([
      'AVATAR_V1_REGISTER_EXPRESSIONS',
      'AVATAR_V1_REGISTER_STANCES',
    ]);
    expect(sends[0].event.payload).toEqual({
      plugin_id: 'soulbits.app.ui',
      entries: [{ key: 'neutral' }, { key: 'joy' }],
    });
    expect(sends[1].event.payload).toEqual({
      plugin_id: 'soulbits.app.ui',
      entries: [{ key: 'idle' }],
    });
  });

  it('stays SILENT when the bound appearance declares the literal "null" key list', async () => {
    const { svc, charConn } = await startStartedSession();
    avatarStageActions.setEntityAvatarState(
      'claire',
      snapshotPayload({
        active_appearance: appearance({
          expression_keys_json: 'null',
          stance_keys_json: 'null',
        }),
      }),
    );
    mockConnectionManager.sendEvent.mockClear();

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-req-2',
        event_type: 'AVATAR_V1_REQUEST_CAPABILITIES',
        status: 'NEW',
        payload: { entity_id: 'claire' },
      },
      charConn,
    );

    expect(registerSends()).toHaveLength(0);
  });

  it('fetches the snapshot when the cache is cold before answering', async () => {
    const { svc, charConn } = await startStartedSession();
    mockConnectionManager.sendEvent.mockClear();

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-req-3',
        event_type: 'AVATAR_V1_REQUEST_CAPABILITIES',
        status: 'NEW',
        payload: { entity_id: 'claire' },
      },
      charConn,
    );

    expect(mockGetEntityAvatarState).toHaveBeenCalledWith('claire');
    expect(registerSends()).toHaveLength(2);
  });
});

// ── Presence rejected + preload ─────────────────────────────────────────────

describe('AVATAR_V1_PRESENCE_REJECTED + EXPRESSION_SET', () => {
  it('a rejected presence is logged, not thrown, and reaches no handle', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await expect(
      (svc as any).handleEntityEvent(
        'claire',
        {
          event_id: 'evt-rejected',
          event_type: 'AVATAR_V1_PRESENCE_REJECTED',
          status: 'ERROR',
          payload: {
            entity_id: 'claire',
            plugin_id: 'soulbits.app.ui',
            reason: 'claimed by a newer session',
          },
        },
        charConn,
      ),
    ).resolves.toBeUndefined();
    expect(handle.dispatched).toHaveLength(0);
  });

  it('EXPRESSION_SET is forwarded to the stage as a vocabulary preload', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-set',
        event_type: 'EXPRESSION_SET',
        status: 'NEW',
        payload: {
          plugin_id: 'soulbits.app.ui',
          effective_set: { expressions: [{ key: 'joy' }], stances: [] },
          merge_note: [],
        },
      },
      charConn,
    );

    expect(handle.dispatched[0]).toMatchObject({ type: 'EXPRESSION_SET' });
    // The host also caches the preload (phase 5-1 step 5) for diagnostics and
    // for the register handshake's vocabulary name.
    expect(avatarStageActions.expressionSetFor('claire')).toMatchObject({
      plugin_id: 'soulbits.app.ui',
    });
  });

  it('a genuinely unknown event type still hits the default logging path', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await expect(
      (svc as any).handleEntityEvent(
        'claire',
        { event_id: 'evt-unknown', event_type: 'SOME_FUTURE_EVENT', status: 'NEW', payload: {} },
        charConn,
      ),
    ).resolves.toBeUndefined();
    expect(handle.dispatched).toHaveLength(0);
  });
});

// ── Activity / mouth channels (phase 3-3 desktop parity) ────────────────────

describe('activity and mouth event forwarding', () => {
  it('ENTITY_UTTERANCE opens the speaking window', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-utt',
        event_type: 'ENTITY_UTTERANCE',
        status: 'NEW',
        payload: {
          entity_id: 'claire',
          message_id: 'm-1',
          type: 'UTTERANCE_VERBAL',
          content: 'hello',
          audio: '',
          audio_file: '',
          audio_type: '',
          audio_duration: 3,
        },
      },
      charConn,
    );

    expect(handle.dispatched).toHaveLength(1);
    expect(handle.dispatched[0]).toMatchObject({
      type: 'ENTITY_UTTERANCE',
      payload: expect.objectContaining({ entity_id: 'claire', audio_duration: 3 }),
    });
  });

  it('ENTITY_UTTERANCE_EDIT forwards the same payload shape', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-utt-edit',
        event_type: 'ENTITY_UTTERANCE_EDIT',
        status: 'NEW',
        payload: {
          entity_id: 'claire',
          message_id: 'm-1',
          type: 'UTTERANCE_VERBAL',
          content: 'edited',
          audio: '',
          audio_file: '',
          audio_type: '',
        },
      },
      charConn,
    );

    expect(handle.dispatched[0]).toMatchObject({
      type: 'ENTITY_UTTERANCE_EDIT',
      payload: expect.objectContaining({ content: 'edited' }),
    });
  });

  it.each([
    ['STT_SPEECH_STARTED', {}],
    ['STT_SPEECH_STOPPED', {}],
    ['STT_START_LISTEN', {}],
    ['STT_STOP_LISTEN', {}],
  ])('%s forwards with the session entity fallback', async (eventType, payload) => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      { event_id: `evt-${eventType}`, event_type: eventType, status: 'NEW', payload },
      charConn,
    );

    expect(handle.dispatched).toHaveLength(1);
    expect(handle.dispatched[0]).toMatchObject({ type: eventType, payload: {} });
  });

  it('TYPING_INDICATOR still emits the chat typing event and drives the stage', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);
    const typingListener = jest.fn();
    svc.on('typing:indicator', typingListener);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-typing',
        event_type: 'TYPING_INDICATOR',
        status: 'NEW',
        payload: { entity_id: 'claire', is_typing: true },
      },
      charConn,
    );

    expect(typingListener).toHaveBeenCalledWith(expect.any(String), 'claire', true);
    expect(handle.dispatched[0]).toMatchObject({
      type: 'TYPING_INDICATOR',
      payload: { entity_id: 'claire', is_typing: true },
    });
  });

  it('host/viseme forwards to the stage (entity from payload)', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-viseme',
        event_type: 'host/viseme',
        status: 'NEW',
        payload: { entity_id: 'claire', viseme: 'aa', amplitude: 0.8 },
      },
      charConn,
    );

    expect(handle.dispatched[0]).toMatchObject({
      type: 'host/viseme',
      payload: { viseme: 'aa', amplitude: 0.8 },
    });
  });

  it('host/playback without entity_id falls back to the session entity', async () => {
    const { svc, charConn } = await startStartedSession();
    const handle = fakeHandle();
    avatarStageActions.registerStageHandle('claire', handle);

    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-playback',
        event_type: 'host/playback',
        status: 'NEW',
        payload: { active: false },
      },
      charConn,
    );

    expect(handle.dispatched[0]).toMatchObject({
      type: 'host/playback',
      payload: { active: false },
    });
  });
});
