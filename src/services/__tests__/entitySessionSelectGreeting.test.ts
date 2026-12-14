/**
 * EntitySessionService — SELECT_GREETING dispatch + response handling
 * (engine contract 1.15.0, authored-opening selection).
 *
 * Verifies:
 *  - the exact request payload `{entity_id, target_entity_id, greeting_index}`
 *    on the character's connection, with NO interaction_id (the engine resolves
 *    the session's interaction itself);
 *  - `-1` is sent as a real value (never omitted);
 *  - SUCCESS `replaced_in_place: true` resolves on the SAME interaction and
 *    does NOT re-key the session;
 *  - SUCCESS `replaced_in_place: false` resolves with the new interaction and
 *    re-keys the session (mirrors START_NEW_SCENARIO);
 *  - ERROR rejects with the engine's reason.
 */
import { EntitySessionService } from '../EntitySessionService';
import type { InteractionSession } from '../EntitySessionService';

let mockConnectionManager: any;

jest.mock('react-native-device-info', () => ({
  getUniqueId: jest.fn().mockResolvedValue('test-device'),
}));

jest.mock('react-native-track-player', () => ({
  default: {
    setupPlayer: jest.fn().mockResolvedValue(undefined),
    add: jest.fn().mockResolvedValue(undefined),
    play: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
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
  cm.sendEvent = jest.fn().mockResolvedValue(undefined);
  cm.disconnectConnection = jest.fn();
  cm.createConnection = jest.fn().mockResolvedValue(undefined);
  cm.getEntityConnection = jest.fn().mockReturnValue(null);
  mockConnectionManager = cm;
  return { __esModule: true, default: cm };
});

jest.mock('../../services/engine/repositories/interactions', () => ({
  createInteraction: jest.fn().mockResolvedValue(undefined),
  deriveScopeFromParticipants: jest.fn().mockReturnValue('one_on_one'),
  deriveParticipantKey: jest.fn().mockReturnValue('pk'),
}));

jest.mock('../../services/engine/repositories/conversation_messages', () => ({
  messageExists: jest.fn(),
  createConversationMessage: jest.fn(),
  updateConversationMessage: jest.fn(),
  getConversationMessage: jest.fn(),
}));

function resetSingleton(): void {
  (EntitySessionService as any).instance = null;
}

function makeSession(interactionId = 'ix-select'): InteractionSession {
  return {
    interactionId,
    interaction: null,
    participantIds: ['char-entity', 'user-entity'],
    ownEntityId: 'user-entity',
    connections: new Map([
      ['char-entity', { connectionId: 'entity-char-x', status: 'active' as const }],
      ['user-entity', { connectionId: 'entity-user-x', status: 'active' as const }],
    ]),
    pendingTranscriptions: new Map(),
    replyMode: 'realistic',
    initRetryCount: 0,
  };
}

function successResponse(eventId: string, payload: Record<string, unknown>) {
  return { event_type: 'SELECT_GREETING', status: 'SUCCESS', event_id: eventId, payload };
}

describe('EntitySessionService — selectGreeting (SELECT_GREETING, contract 1.15.0)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetSingleton();
  });

  it('sends SELECT_GREETING with the exact payload (no interaction_id)', async () => {
    const svc = EntitySessionService.getInstance();
    const session = makeSession();
    (svc as any).sessions.set(session.interactionId, session);

    const pending = svc.selectGreeting({
      entityId: 'char-entity',
      targetEntityId: 'user-entity',
      greetingIndex: 3,
    });

    // Flush the async dispatch (await sendEvent).
    await Promise.resolve();
    expect(mockConnectionManager.sendEvent).toHaveBeenCalledTimes(1);
    const [connectionId, event] = mockConnectionManager.sendEvent.mock.calls[0];
    // The character's connection carries the event (it owns the card).
    expect(connectionId).toBe('entity-char-x');
    expect(event.event_type).toBe('SELECT_GREETING');
    expect(event.status).toBe('NEW');
    expect(event.payload).toEqual({
      entity_id: 'char-entity',
      target_entity_id: 'user-entity',
      greeting_index: 3,
    });
    expect(event.payload).not.toHaveProperty('interaction_id');
    expect(event.payload).not.toHaveProperty('mode');

    (svc as any).handleSelectGreetingResponse(
      'char-entity',
      successResponse(event.event_id, {
        interaction_id: session.interactionId,
        greeting: 'December 1994 — Fourth Year, Yule Ball',
        greeting_index: 3,
        replaced_in_place: true,
      }),
      session,
      session.interactionId,
    );

    await expect(pending).resolves.toEqual({
      greeting: 'December 1994 — Fourth Year, Yule Ball',
      interactionId: session.interactionId,
      greetingIndex: 3,
      replacedInPlace: true,
    });
  });

  it('sends greeting_index -1 as a real value (start without an opening)', async () => {
    const svc = EntitySessionService.getInstance();
    const session = makeSession();
    (svc as any).sessions.set(session.interactionId, session);

    const pending = svc.selectGreeting({
      entityId: 'char-entity',
      targetEntityId: 'user-entity',
      greetingIndex: -1,
    });

    await Promise.resolve();
    const [, event] = mockConnectionManager.sendEvent.mock.calls[0];
    expect(event.payload).toHaveProperty('greeting_index');
    expect(event.payload.greeting_index).toBe(-1);

    (svc as any).handleSelectGreetingResponse(
      'char-entity',
      successResponse(event.event_id, {
        interaction_id: session.interactionId,
        greeting: '',
        greeting_index: -1,
        replaced_in_place: true,
      }),
      session,
      session.interactionId,
    );
    await expect(pending).resolves.toEqual({
      greeting: '',
      interactionId: session.interactionId,
      greetingIndex: -1,
      replacedInPlace: true,
    });
  });

  it('does NOT re-key the session when the opening replaced in place', async () => {
    const svc = EntitySessionService.getInstance();
    const session = makeSession();
    (svc as any).sessions.set(session.interactionId, session);

    const pending = svc.selectGreeting({
      entityId: 'char-entity',
      targetEntityId: 'user-entity',
      greetingIndex: 0,
    });
    await Promise.resolve();
    const [, event] = mockConnectionManager.sendEvent.mock.calls[0];

    (svc as any).handleSelectGreetingResponse(
      'char-entity',
      successResponse(event.event_id, {
        interaction_id: session.interactionId,
        greeting: 'Default opening text',
        greeting_index: 0,
        replaced_in_place: true,
      }),
      session,
      session.interactionId,
    );
    await pending;

    expect(session.interactionId).toBe('ix-select');
    expect((svc as any).sessions.has('ix-select')).toBe(true);
    expect((svc as any).sessions.get('ix-select')).toBe(session);
  });

  it('re-keys the session to the new interaction on a restart (replaced_in_place=false)', async () => {
    const svc = EntitySessionService.getInstance();
    const session = makeSession();
    (svc as any).sessions.set(session.interactionId, session);

    const pending = svc.selectGreeting({
      entityId: 'char-entity',
      targetEntityId: 'user-entity',
      greetingIndex: 7,
    });
    await Promise.resolve();
    const [, event] = mockConnectionManager.sendEvent.mock.calls[0];

    (svc as any).handleSelectGreetingResponse(
      'char-entity',
      successResponse(event.event_id, {
        interaction_id: 'ix-brand-new',
        greeting: 'May 1998 — After the Battle',
        greeting_index: 7,
        replaced_in_place: false,
      }),
      session,
      session.interactionId,
    );

    await expect(pending).resolves.toEqual({
      greeting: 'May 1998 — After the Battle',
      interactionId: 'ix-brand-new',
      greetingIndex: 7,
      replacedInPlace: false,
    });
    expect(session.interactionId).toBe('ix-brand-new');
    expect((svc as any).sessions.has('ix-brand-new')).toBe(true);
    expect((svc as any).sessions.has('ix-select')).toBe(false);
  });

  it('rejects with the engine error (nothing mutated)', async () => {
    const svc = EntitySessionService.getInstance();
    const session = makeSession();
    (svc as any).sessions.set(session.interactionId, session);

    const pending = svc.selectGreeting({
      entityId: 'char-entity',
      targetEntityId: 'user-entity',
      greetingIndex: 99,
    });
    await Promise.resolve();
    const [, event] = mockConnectionManager.sendEvent.mock.calls[0];

    (svc as any).handleSelectGreetingResponse(
      'char-entity',
      {
        event_type: 'SELECT_GREETING',
        status: 'ERROR',
        event_id: event.event_id,
        payload: { error: 'out of range: this card has 3 alternate greeting(s)' },
      },
      session,
      session.interactionId,
    );

    await expect(pending).rejects.toThrow('out of range');
    expect(session.interactionId).toBe('ix-select');
  });

  it('rejects when no active session exists for the entity', async () => {
    const svc = EntitySessionService.getInstance();
    await expect(
      svc.selectGreeting({
        entityId: 'char-entity',
        targetEntityId: 'user-entity',
        greetingIndex: 1,
      }),
    ).rejects.toThrow('No active session');
  });
});
