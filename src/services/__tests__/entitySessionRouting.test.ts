/**
 * EntitySessionService — connection-exact event routing + session dedup
 * (entity-recreation hijack fix).
 *
 * Observed on device: an entity deleted + recreated while the chat screen
 * was open left the STALE session (old participant set) alive alongside the
 * new chat's session. Both contain the own entity ('user'), and
 * handleEntityEvent resolved sessions by a first-match scan on bare entity
 * id — so the stale session HIJACKED the new chat's INIT_ENTITY response
 * (canonical-id swap landed on the wrong session) while the live greeting
 * utterance was persisted under the new session's abandoned temp id. The
 * chat then showed the preparing bubble forever with no greeting and
 * connectivity never turned active (all-active gate starved → retry storm).
 *
 * The fix: ConnectionManager emits the delivering socket's connectionId
 * with 'event:entity'; handleEntityEvent resolves the session by that exact
 * connection id (connection ids embed the participant-set key). A stale
 * event whose session is gone is DROPPED instead of rerouted. And
 * startInteractionSession now reuses a live session for the same
 * own-entity + participant set instead of stacking a parallel one.
 */
import { EntitySessionService } from '../EntitySessionService';
import { createConversationMessage, messageExists } from '../../services/engine/repositories/conversation_messages';

import { EventEmitter } from 'eventemitter3';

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
    getWSUrl: jest.fn().mockResolvedValue('ws://10.0.2.2:28080/events'),
    getWSSUrl: jest.fn().mockResolvedValue('wss://10.0.2.2:28443/events'),
  },
}));


jest.mock('../../services/engine/repositories/interactions', () => ({
  createInteraction: jest.fn().mockResolvedValue(undefined),
  getSyncedReplyMode: jest.fn().mockResolvedValue('realistic'),
  deriveScopeFromParticipants: jest.fn()
    .mockImplementation((p: string[]) => (p.length <= 1 ? 'world' : p.length === 2 ? 'private' : 'group')),
  // Mirror the real derivation (sorted pair) so connection ids are realistic.
  deriveParticipantKey: jest.fn()
    .mockImplementation((participants: string[], entityId: string) => {
      const partner = participants.find((id: string) => id !== entityId);
      if (!partner) return '';
      return entityId < partner ? `${entityId}+${partner}` : `${partner}+${entityId}`;
    }),
}));

jest.mock('../../services/engine/repositories/conversation_messages', () => ({
  messageExists: jest.fn(),
  createConversationMessage: jest.fn(),
  updateConversationMessage: jest.fn(),
  getConversationMessage: jest.fn(),
}));

jest.mock('../../services/engine/repositories/entities', () => ({
  getEntity: jest.fn().mockResolvedValue(null),
}));



function resetSingleton(): void {
  (EntitySessionService as any).instance = null;
}

describe('EntitySessionService — connection-exact routing (recreation hijack)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConnectionManager.isConnected.mockReturnValue(true);
    mockConnectionManager.createConnection.mockResolvedValue(undefined);
    mockConnectionManager.sendEvent.mockResolvedValue(undefined);
    (messageExists as jest.Mock).mockResolvedValue(false);
    resetSingleton();
  });

  it("routes the new chat's INIT_ENTITY response to the NEW session — the stale session cannot hijack the canonical swap", async () => {
    const svc = EntitySessionService.getInstance();

    // Stale session for the DELETED partner's chat (still alive)…
    const stale = await svc.startInteractionSession('user', ['Isabella', 'user']);
    // …and the fresh session for the recreated entity's chat.
    const fresh = await svc.startInteractionSession('user', ['Isabella 2', 'user']);

    const freshUserConn = fresh.connections.get('user')!.connectionId;

    await (svc as any).handleEntityEvent(
      'user',
      {
        event_type: 'INIT_ENTITY',
        status: 'SUCCESS',
        payload: {
          session_id: 'sess-user-fresh',
          interaction_id: 'canonical-fresh',
          has_first_mes: false,
        },
      },
      freshUserConn,
    );

    // The NEW session adopted the canonical id…
    expect(fresh.interactionId).toBe('canonical-fresh');
    // …and the STALE session was untouched (previously it stole the swap).
    expect(stale.interactionId).not.toBe('canonical-fresh');
  });

  it('emits message:received under the CURRENT canonical interaction id — not the abandoned temp id', async () => {
    const svc = EntitySessionService.getInstance();

    const stale = await svc.startInteractionSession('user', ['Isabella', 'user']);
    void stale;
    const fresh = await svc.startInteractionSession('user', ['Isabella 2', 'user']);

    // Canonical swap lands on the fresh session (connection-exact INIT).
    await (svc as any).handleEntityEvent(
      'user',
      {
        event_type: 'INIT_ENTITY',
        status: 'SUCCESS',
        payload: { session_id: 'sess-user-fresh', interaction_id: 'canonical-fresh', has_first_mes: true },
      },
      fresh.connections.get('user')!.connectionId,
    );
    expect(fresh.interactionId).toBe('canonical-fresh');

    const received = jest.fn();
    svc.on('message:received', received);

    // Live authored greeting arrives on the fresh chat's PARTNER socket.
    await (svc as any).handleEntityEvent(
      'Isabella 2',
      {
        event_type: 'ENTITY_UTTERANCE',
        status: 'NEW',
        event_id: 'evt-greeting-1',
        payload: {
          entity_id: 'Isabella 2',
          message_id: 'msg-greeting-1',
          type: 'verbal',
          message_type: 'greeting',
          content: 'Welcome home hon~',
        },
      },
      fresh.connections.get('Isabella 2')!.connectionId,
    );

    // D-35: no local persist — the event drives a UI refresh; it must be
    // routed under the CURRENT canonical interaction id.
    expect(received).toHaveBeenCalledTimes(1);
    expect(received.mock.calls[0][0]).toBe('canonical-fresh');
    expect(received.mock.calls[0][1]).toMatchObject({
      message_type: 'greeting',
      content: 'Welcome home hon~',
    });
  });

  it('keeps the legacy first-match fallback for events without a connection id', async () => {
    const svc = EntitySessionService.getInstance();

    const only = await svc.startInteractionSession('user', ['Marcella', 'user']);

    const received = jest.fn();
    svc.on('message:received', received);

    await (svc as any).handleEntityEvent('Marcella', {
      event_type: 'ENTITY_UTTERANCE',
      status: 'NEW',
      event_id: 'evt-legacy-1',
      payload: {
        entity_id: 'Marcella',
        message_id: 'msg-legacy-1',
        type: 'verbal',
        content: 'legacy path',
      },
    });

    expect(received).toHaveBeenCalledTimes(1);
    expect(received.mock.calls[0][0]).toBe(only.interactionId);
  });

  it('routes TTS_PLAY_HELD to playback:play-held for the named held reply', async () => {
    const svc = EntitySessionService.getInstance();

    const session = await svc.startInteractionSession('user', ['Isabella 2', 'user']);
    const playHeld = jest.fn();
    svc.on('playback:play-held', playHeld);

    await (svc as any).handleEntityEvent(
      'Isabella 2',
      {
        event_type: 'TTS_PLAY_HELD',
        status: 'NEW',
        event_id: 'evt-play-held-1',
        payload: { message_id: 'msg-held-1', entity_id: 'Isabella 2' },
      },
      session.connections.get('Isabella 2')!.connectionId,
    );

    expect(playHeld).toHaveBeenCalledWith(
      session.interactionId,
      'msg-held-1',
      'Isabella 2',
    );
  });

  it('drops events whose delivering connection belongs to no live session (stale socket)', async () => {
    const svc = EntitySessionService.getInstance();

    await svc.startInteractionSession('user', ['Iris', 'user']);

    const received = jest.fn();
    svc.on('message:received', received);

    await (svc as any).handleEntityEvent(
      'user',
      {
        event_type: 'ENTITY_UTTERANCE',
        status: 'NEW',
        event_id: 'evt-ghost-1',
        payload: { entity_id: 'user', message_id: 'msg-ghost-1', type: 'verbal', content: 'ghost' },
      },
      'entity-user-ghost-key',
    );

    expect(received).not.toHaveBeenCalled();
  });
});

describe('EntitySessionService — startInteractionSession dedup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConnectionManager.isConnected.mockReturnValue(true);
    mockConnectionManager.createConnection.mockResolvedValue(undefined);
    mockConnectionManager.sendEvent.mockResolvedValue(undefined);
    resetSingleton();
  });

  it('reuses the live session for the same own entity + participant set instead of stacking a parallel one', async () => {
    const svc = EntitySessionService.getInstance();

    const first = await svc.startInteractionSession('user', ['Isabella 2', 'user']);
    const second = await svc.startInteractionSession('user', ['user', 'Isabella 2']); // order-insensitive

    expect(second).toBe(first);
    // Only the FIRST start created sockets (N+1 for 2 participants).
    expect(mockConnectionManager.createConnection).toHaveBeenCalledTimes(2);
  });

  it('still creates a fresh session for a DIFFERENT participant set', async () => {
    const svc = EntitySessionService.getInstance();

    const a = await svc.startInteractionSession('user', ['Isabella 2', 'user']);
    const b = await svc.startInteractionSession('user', ['claire', 'user']);

    expect(b).not.toBe(a);
    expect(mockConnectionManager.createConnection).toHaveBeenCalledTimes(4);
  });
});

describe('EntitySessionService — playback signals', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConnectionManager.isConnected.mockReturnValue(true);
    mockConnectionManager.createConnection.mockResolvedValue(undefined);
    mockConnectionManager.sendEvent.mockResolvedValue(undefined);
    resetSingleton();
  });

  it('sends start and done on the speaker connection (done carries the utterance audio_file)', async () => {
    const svc = EntitySessionService.getInstance();
    const session = {
      interactionId: 'ix-play-1',
      interaction: null,
      participantIds: ['char-entity', 'user-entity'],
      ownEntityId: 'user-entity',
      connections: new Map([
        ['char-entity', { connectionId: 'entity-char', status: 'active' as const }],
        ['user-entity', { connectionId: 'entity-user', status: 'active' as const }],
      ]),
      pendingTranscriptions: new Map(),
      replyMode: 'instant',
      initRetryCount: 0,
    };
    (svc as any).sessions.set(session.interactionId, session);
    (svc as any).messageAudioFiles.set('msg-1', 'C:\\soulbits-tmp\\tts\\a.wav');

    await svc.sendPlaybackSignal('ix-play-1', 'char-entity', 'started', {
      messageId: 'msg-1',
      durationSeconds: 2.5,
    });
    expect(mockConnectionManager.sendEvent).toHaveBeenLastCalledWith(
      'entity-char',
      expect.objectContaining({
        event_type: 'TTS_PLAYBACK_STARTED',
        status: 'NEW',
        payload: {
          message_id: 'msg-1',
          entity_id: 'char-entity',
          duration_seconds: 2.5,
        },
      }),
    );

    await svc.sendPlaybackSignal('ix-play-1', 'char-entity', 'done', {
      messageId: 'msg-1',
    });
    expect(mockConnectionManager.sendEvent).toHaveBeenLastCalledWith(
      'entity-char',
      expect.objectContaining({
        event_type: 'TTS_PLAYBACK_DONE',
        status: 'NEW',
        payload: 'C:\\soulbits-tmp\\tts\\a.wav',
      }),
    );
  });

  it('sends an empty-string done payload for a binary-output utterance (no engine file path)', async () => {
    const svc = EntitySessionService.getInstance();
    const session = {
      interactionId: 'ix-play-2',
      interaction: null,
      participantIds: ['char-entity', 'user-entity'],
      ownEntityId: 'user-entity',
      connections: new Map([
        ['char-entity', { connectionId: 'entity-char', status: 'active' as const }],
        ['user-entity', { connectionId: 'entity-user', status: 'active' as const }],
      ]),
      pendingTranscriptions: new Map(),
      replyMode: 'instant',
      initRetryCount: 0,
    };
    (svc as any).sessions.set(session.interactionId, session);

    await svc.sendPlaybackSignal('ix-play-2', 'char-entity', 'done', {
      messageId: 'binary-msg',
    });

    expect(mockConnectionManager.sendEvent).toHaveBeenCalledWith(
      'entity-char',
      expect.objectContaining({
        event_type: 'TTS_PLAYBACK_DONE',
        payload: '',
      }),
    );
  });

  it('sends TTS_PLAYBACK_INTERRUPTED with the exact held/cut/unheard payload and participant_id on the speaker connection', async () => {
    const svc = EntitySessionService.getInstance();
    const session = {
      interactionId: 'ix-play-3',
      interaction: null,
      participantIds: ['char-entity', 'user-entity'],
      ownEntityId: 'user-entity',
      connections: new Map([
        ['char-entity', { connectionId: 'entity-char', status: 'active' as const }],
        ['user-entity', { connectionId: 'entity-user', status: 'active' as const }],
      ]),
      pendingTranscriptions: new Map(),
      replyMode: 'instant',
      initRetryCount: 0,
    };
    (svc as any).sessions.set(session.interactionId, session);

    await svc.sendPlaybackSignal('ix-play-3', 'char-entity', 'interrupted', {
      messageId: 'msg-held',
      state: 'held',
      playedMs: 0,
    });
    expect(mockConnectionManager.sendEvent).toHaveBeenLastCalledWith(
      'entity-char',
      expect.objectContaining({
        event_type: 'TTS_PLAYBACK_INTERRUPTED',
        status: 'NEW',
        payload: {
          message_id: 'msg-held',
          entity_id: 'char-entity',
          played_ms: 0,
          state: 'held',
          participant_id: 'user-entity',
        },
      }),
    );

    await svc.sendPlaybackSignal('ix-play-3', 'char-entity', 'interrupted', {
      messageId: 'msg-cut',
      state: 'cut',
      playedMs: 1234.6,
    });
    expect(mockConnectionManager.sendEvent).toHaveBeenLastCalledWith(
      'entity-char',
      expect.objectContaining({
        event_type: 'TTS_PLAYBACK_INTERRUPTED',
        payload: {
          message_id: 'msg-cut',
          entity_id: 'char-entity',
          played_ms: 1235,
          state: 'cut',
          participant_id: 'user-entity',
        },
      }),
    );

    await svc.sendPlaybackSignal('ix-play-3', 'char-entity', 'interrupted', {
      messageId: 'msg-cut-cause',
      state: 'cut',
      playedMs: 50,
      cause: 'hangup',
    });
    expect(mockConnectionManager.sendEvent).toHaveBeenLastCalledWith(
      'entity-char',
      expect.objectContaining({
        event_type: 'TTS_PLAYBACK_INTERRUPTED',
        payload: {
          message_id: 'msg-cut-cause',
          entity_id: 'char-entity',
          played_ms: 50,
          state: 'cut',
          participant_id: 'user-entity',
          cause: 'hangup',
        },
      }),
    );

    await svc.sendPlaybackSignal('ix-play-3', 'char-entity', 'interrupted', {
      messageId: 'msg-unheard',
      state: 'unheard',
      playedMs: 0,
    });
    expect(mockConnectionManager.sendEvent).toHaveBeenLastCalledWith(
      'entity-char',
      expect.objectContaining({
        event_type: 'TTS_PLAYBACK_INTERRUPTED',
        payload: {
          message_id: 'msg-unheard',
          entity_id: 'char-entity',
          played_ms: 0,
          state: 'unheard',
          participant_id: 'user-entity',
        },
      }),
    );
  });
});

describe('EntitySessionService — setReplyMode live copy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConnectionManager.isConnected.mockReturnValue(true);
    mockConnectionManager.createConnection.mockResolvedValue(undefined);
    mockConnectionManager.sendEvent.mockResolvedValue(undefined);
    resetSingleton();
  });

  it('sends CALL_INTERRUPTED once with duration_ms and cause on the speaker connection', async () => {
    const svc = EntitySessionService.getInstance();
    const session = {
      interactionId: 'ix-call-int-1',
      interaction: null,
      participantIds: ['char-entity', 'user-entity'],
      ownEntityId: 'user-entity',
      connections: new Map([
        ['char-entity', { connectionId: 'entity-char', status: 'active' as const }],
        ['user-entity', { connectionId: 'entity-user', status: 'active' as const }],
      ]),
      pendingTranscriptions: new Map(),
      replyMode: 'instant',
      initRetryCount: 0,
    };
    (svc as any).sessions.set(session.interactionId, session);

    await svc.sendCallInterrupted('ix-call-int-1', 'char-entity', {
      durationMs: 11999.6,
      cause: 'phone_call',
    });

    expect(mockConnectionManager.sendEvent).toHaveBeenCalledTimes(1);
    expect(mockConnectionManager.sendEvent).toHaveBeenCalledWith(
      'entity-char',
      expect.objectContaining({
        event_type: 'CALL_INTERRUPTED',
        status: 'NEW',
        payload: {
          duration_ms: 12000,
          cause: 'phone_call',
        },
      }),
    );
  });

  it('updates session.replyMode, broadcasts SET_REPLY_MODE, and keeps the mode on reconnect', async () => {
    const svc = EntitySessionService.getInstance();
    const session = {
      interactionId: 'ix-reply-1',
      interaction: null,
      participantIds: ['char-entity', 'user-entity'],
      ownEntityId: 'user-entity',
      connections: new Map([
        ['char-entity', { connectionId: 'entity-char', status: 'active' as const }],
        ['user-entity', { connectionId: 'entity-user', status: 'active' as const }],
      ]),
      pendingTranscriptions: new Map(),
      replyMode: 'realistic',
      initRetryCount: 0,
    };
    (svc as any).sessions.set(session.interactionId, session);

    await svc.setReplyMode(session.interactionId, 'instant');

    expect(session.replyMode).toBe('instant');
    expect(mockConnectionManager.sendEvent).toHaveBeenCalledTimes(1);
    expect(mockConnectionManager.sendEvent).toHaveBeenCalledWith(
      'entity-char',
      expect.objectContaining({
        event_type: 'SET_REPLY_MODE',
        payload: { entity_id: 'user-entity', reply_mode: 'instant' },
      }),
    );

    // A reconnect inside the live session sends the updated session copy.
    await (svc as any).sendInitEntityForEntity('char-entity', session);
    const initCall = (mockConnectionManager.sendEvent as jest.Mock).mock.calls.find(
      call => call[1]?.event_type === 'INIT_ENTITY',
    );
    expect(initCall?.[1]?.payload?.reply_mode).toBe('instant');
  });

  it('puts persist in the payload only when supplied and keeps the no-options payload byte-for-byte unchanged', async () => {
    const svc = EntitySessionService.getInstance();
    const session = {
      interactionId: 'ix-reply-2',
      interaction: null,
      participantIds: ['char-entity', 'user-entity'],
      ownEntityId: 'user-entity',
      connections: new Map([
        ['char-entity', { connectionId: 'entity-char', status: 'active' as const }],
        ['user-entity', { connectionId: 'entity-user', status: 'active' as const }],
      ]),
      pendingTranscriptions: new Map(),
      replyMode: 'realistic',
      initRetryCount: 0,
    };
    (svc as any).sessions.set(session.interactionId, session);

    await svc.setReplyMode(session.interactionId, 'instant', { persist: false });
    const liveOnlyPayload = mockConnectionManager.sendEvent.mock.calls[0][1].payload;
    expect(liveOnlyPayload).toEqual({
      entity_id: 'user-entity',
      reply_mode: 'instant',
      persist: false,
    });
    expect(JSON.stringify(liveOnlyPayload)).toBe(
      '{"entity_id":"user-entity","reply_mode":"instant","persist":false}',
    );

    mockConnectionManager.sendEvent.mockClear();
    await svc.setReplyMode(session.interactionId, 'realistic', { persist: true });
    expect(mockConnectionManager.sendEvent.mock.calls[0][1].payload).toEqual({
      entity_id: 'user-entity',
      reply_mode: 'realistic',
      persist: true,
    });

    mockConnectionManager.sendEvent.mockClear();
    await svc.setReplyMode(session.interactionId, 'instant');
    const defaultPayload = mockConnectionManager.sendEvent.mock.calls[0][1].payload;
    expect(defaultPayload).toEqual({
      entity_id: 'user-entity',
      reply_mode: 'instant',
    });
    expect(Object.prototype.hasOwnProperty.call(defaultPayload, 'persist')).toBe(false);
    expect(JSON.stringify(defaultPayload)).toBe(
      '{"entity_id":"user-entity","reply_mode":"instant"}',
    );
  });
});
