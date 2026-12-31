/**
 * EntitySessionService — avatar thinking wiring (avatar feature 7-4e C2/C3).
 *
 * Pins:
 *   - `RECORDING_INDICATOR` (audio mode) reaches the stage as `TYPING_INDICATOR`
 *     (`thinking`) with both values;
 *   - the app-owned wait starts `thinking` true at the send;
 *   - it ends on the first of: an engine indicator (any value), the reply's
 *     utterance, a failure of the send or the reply, or the 60 s timeout;
 *   - once an engine indicator arrives the engine owns the flag (the timeout
 *     never clears it), and a later engine indicator still sets it after the
 *     wait ended;
 *   - the preview stage is never driven by any of it.
 */

import { EventEmitter } from 'eventemitter3';
import type { StageEvent, StageHandle } from '@soulbitsai/avatar-stage';

let mockConnectionManager: EventEmitter & {
  isConnected: jest.Mock;
  createConnection: jest.Mock;
  sendEvent: jest.Mock;
  disconnectConnection: jest.Mock;
  getEntityConnection: jest.Mock;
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
    getSecurityMode: jest.fn().mockResolvedValue('unsecure'),
    getWSUrl: jest.fn().mockResolvedValue('ws://localhost:28080'),
    getWSSUrl: jest.fn().mockResolvedValue('wss://localhost:28443'),
  },
}));

jest.mock('../engine/repositories/interactions', () => ({
  createInteraction: jest.fn().mockResolvedValue(undefined),
  deriveScopeFromParticipants: jest.fn().mockReturnValue('one_on_one'),
  deriveParticipantKey: jest.fn().mockReturnValue('claire+user'),
}));

jest.mock('../engine/repositories/conversation_messages', () => ({
  messageExists: jest.fn(),
  createConversationMessage: jest.fn(),
  updateConversationMessage: jest.fn(),
  getConversationMessage: jest.fn(),
}));

jest.mock('../engine/repositories/entities', () => ({
  getEntity: jest.fn().mockResolvedValue(null),
}));

jest.mock('../engine/repositories/chatConversationSettings', () => ({
  getReplyMode: jest.fn().mockResolvedValue('realistic'),
}));

const mockGetEntityAvatarState = jest.fn();
jest.mock('../avatar/avatarService', () => ({
  getEntityAvatarState: (entityId: string) => mockGetEntityAvatarState(entityId),
}));

import { EntitySessionService } from '../EntitySessionService';
import type { InteractionSession } from '../EntitySessionService';
import { avatarStageActions, resetAvatarStageStore } from '../../store/avatarStageStore';

const initSuccess = (payload: Record<string, unknown>, capabilities: string[]) => ({
  event_id: `evt-${Math.random().toString(36).slice(2, 8)}`,
  event_type: 'INIT_ENTITY',
  status: 'SUCCESS',
  payload: { ...payload, capabilities },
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
  session: InteractionSession;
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
  return { svc, session, charConn };
}

function typingValues(handle: { dispatched: StageEvent[] }): boolean[] {
  return handle.dispatched
    .filter(event => event.type === 'TYPING_INDICATOR')
    .map(event => Boolean((event.payload as { is_typing?: boolean }).is_typing));
}

const recordingEvent = (isRecording: boolean) => ({
  event_id: `evt-rec-${isRecording}`,
  event_type: 'RECORDING_INDICATOR',
  status: 'NEW',
  payload: { entity_id: 'claire', is_recording: isRecording },
});

const typingEvent = (isTyping: boolean) => ({
  event_id: `evt-typing-${isTyping}`,
  event_type: 'TYPING_INDICATOR',
  status: 'NEW',
  payload: { entity_id: 'claire', is_typing: isTyping },
});

const replyUtterance = () => ({
  event_id: 'evt-reply',
  event_type: 'ENTITY_UTTERANCE',
  status: 'NEW',
  payload: {
    entity_id: 'claire',
    message_id: 'msg-reply-1',
    type: 'UTTERANCE_VERBAL',
    content: 'Hello there',
    audio: '',
    audio_file: '',
    audio_type: '',
    audio_duration: 1,
  },
});

const registerHandles = () => {
  const handle = fakeHandle();
  const preview = fakeHandle();
  avatarStageActions.registerStageHandle('claire', handle);
  avatarStageActions.registerStageHandle('claire', preview, 'preview');
  return { handle, preview };
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockConnectionManager.isConnected.mockReturnValue(true);
  mockConnectionManager.createConnection.mockResolvedValue(undefined);
  mockConnectionManager.sendEvent.mockResolvedValue(undefined);
  mockGetEntityAvatarState.mockResolvedValue(null);
  resetAvatarStageStore();
  (EntitySessionService as any).instance = null;
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  resetAvatarStageStore();
  (EntitySessionService as any).instance = null;
});

// ── Call mode: recording indicator is not thinking ─────────────────────────

describe('call mode suppresses the recording indicator as thinking', () => {
  it('does not forward RECORDING_INDICATOR as TYPING_INDICATOR and does not start a thinking wait', async () => {
    const { svc, session, charConn } = await startStartedSession();
    const { handle } = registerHandles();
    const listener = jest.fn();
    svc.on('recording:indicator', listener);

    svc.setCallModeActive('claire', true);
    await (svc as any).handleEntityEvent('claire', recordingEvent(true), charConn);
    await (svc as any).handleEntityEvent('claire', recordingEvent(false), charConn);

    expect(typingValues(handle)).toEqual([]);
    // The UI event bus still receives the indicator for non-stage consumers.
    expect(listener).toHaveBeenCalledWith(expect.any(String), 'claire', true);
    expect(listener).toHaveBeenCalledWith(expect.any(String), 'claire', false);

    // A send in call mode does not arm the app-owned thinking wait.
    await svc.sendTextMessage(session.interactionId, 'Hi Claire');
    expect(typingValues(handle)).toEqual([]);

    // Leaving call mode restores the normal mapping.
    svc.setCallModeActive('claire', false);
    await (svc as any).handleEntityEvent('claire', recordingEvent(true), charConn);
    expect(typingValues(handle)).toEqual([true]);
  });
});

// ── C2: recording indicator as thinking ─────────────────────────────────────

describe('RECORDING_INDICATOR drives the stage thinking', () => {
  it.each([true, false])(
    'is_recording=%s reaches the stage as TYPING_INDICATOR and never the preview',
    async isRecording => {
      const { svc, charConn } = await startStartedSession();
      const { handle, preview } = registerHandles();
      const listener = jest.fn();
      svc.on('recording:indicator', listener);

      await (svc as any).handleEntityEvent('claire', recordingEvent(isRecording), charConn);

      expect(listener).toHaveBeenCalledWith(expect.any(String), 'claire', isRecording);
      expect(handle.dispatched).toHaveLength(1);
      expect(handle.dispatched[0]).toMatchObject({
        type: 'TYPING_INDICATOR',
        payload: { entity_id: 'claire', is_typing: isRecording },
      });
      expect(preview.dispatched).toHaveLength(0);
    },
  );
});

// ── C3: the app-owned wait ──────────────────────────────────────────────────

describe('the app-owned thinking wait', () => {
  it('starts thinking at the send and drives only the chat stage', async () => {
    const { svc, session } = await startStartedSession();
    const { handle, preview } = registerHandles();

    await svc.sendTextMessage(session.interactionId, 'Hi Claire');

    expect(typingValues(handle)).toEqual([true]);
    expect(preview.dispatched).toHaveLength(0);
  });

  it('ends on the typing indicator of any value and hands the flag to the engine', async () => {
    const { svc, session, charConn } = await startStartedSession();
    const { handle } = registerHandles();

    await svc.sendTextMessage(session.interactionId, 'Hi Claire');
    expect(typingValues(handle)).toEqual([true]);

    // Engine indicator true ends the wait WITHOUT a local false in between.
    await (svc as any).handleEntityEvent('claire', typingEvent(true), charConn);
    expect(typingValues(handle)).toEqual([true, true]);

    // The cleared timeout must not overwrite the engine-owned true.
    jest.advanceTimersByTime(60_000);
    expect(typingValues(handle)).toEqual([true, true]);

    await (svc as any).handleEntityEvent('claire', typingEvent(false), charConn);
    expect(typingValues(handle)).toEqual([true, true, false]);
  });

  it('ends on the reply utterance and clears thinking', async () => {
    const { svc, session, charConn } = await startStartedSession();
    const { handle } = registerHandles();

    await svc.sendTextMessage(session.interactionId, 'Hi Claire');
    await (svc as any).handleEntityEvent('claire', replyUtterance(), charConn);

    expect(typingValues(handle)).toEqual([true, false]);
    jest.advanceTimersByTime(60_000);
    expect(typingValues(handle)).toEqual([true, false]);
  });

  it('ends on a failure of the send', async () => {
    const { svc, session } = await startStartedSession();
    const { handle } = registerHandles();
    mockConnectionManager.sendEvent.mockRejectedValueOnce(new Error('socket down'));

    await expect(svc.sendTextMessage(session.interactionId, 'Hi Claire')).rejects.toThrow(
      'socket down',
    );

    expect(typingValues(handle)).toEqual([true, false]);
  });

  it('ends on a failure of the reply', async () => {
    const { svc, session, charConn } = await startStartedSession();
    const { handle } = registerHandles();

    await svc.sendTextMessage(session.interactionId, 'Hi Claire');
    await (svc as any).handleEntityEvent(
      'claire',
      {
        event_id: 'evt-reply-error',
        event_type: 'ENTITY_UTTERANCE',
        status: 'ERROR',
        payload: { entity_id: 'claire', message_id: 'msg-reply-1' },
      },
      charConn,
    );

    expect(typingValues(handle)).toEqual([true, false]);
  });

  it('ends on the 60 second timeout', async () => {
    const { svc, session } = await startStartedSession();
    const { handle } = registerHandles();

    await svc.sendTextMessage(session.interactionId, 'Hi Claire');
    expect(typingValues(handle)).toEqual([true]);

    jest.advanceTimersByTime(59_999);
    expect(typingValues(handle)).toEqual([true]);
    jest.advanceTimersByTime(1);
    expect(typingValues(handle)).toEqual([true, false]);
  });

  it('lets an engine indicator after the wait ended set the flag again', async () => {
    const { svc, session, charConn } = await startStartedSession();
    const { handle } = registerHandles();

    await svc.sendTextMessage(session.interactionId, 'Hi Claire');
    await (svc as any).handleEntityEvent('claire', replyUtterance(), charConn);
    expect(typingValues(handle)).toEqual([true, false]);

    await (svc as any).handleEntityEvent('claire', typingEvent(true), charConn);
    await (svc as any).handleEntityEvent('claire', recordingEvent(true), charConn);
    expect(typingValues(handle)).toEqual([true, false, true, true]);

    await (svc as any).handleEntityEvent('claire', recordingEvent(false), charConn);
    expect(typingValues(handle)).toEqual([true, false, true, true, false]);
  });

  it('gives the flag to a recording indicator received during the wait', async () => {
    const { svc, session, charConn } = await startStartedSession();
    const { handle } = registerHandles();

    await svc.sendTextMessage(session.interactionId, 'Hi Claire');
    await (svc as any).handleEntityEvent('claire', recordingEvent(true), charConn);
    expect(typingValues(handle)).toEqual([true, true]);

    jest.advanceTimersByTime(60_000);
    expect(typingValues(handle)).toEqual([true, true]);

    await (svc as any).handleEntityEvent('claire', recordingEvent(false), charConn);
    expect(typingValues(handle)).toEqual([true, true, false]);
  });

  it('never drives the preview stage through either path', async () => {
    const { svc, session, charConn } = await startStartedSession();
    const { handle, preview } = registerHandles();

    await svc.sendTextMessage(session.interactionId, 'Hi Claire');
    await (svc as any).handleEntityEvent('claire', recordingEvent(true), charConn);
    await (svc as any).handleEntityEvent('claire', recordingEvent(false), charConn);
    await svc.sendTextMessage(session.interactionId, 'Still there?');
    await (svc as any).handleEntityEvent('claire', replyUtterance(), charConn);
    jest.advanceTimersByTime(60_000);

    expect(handle.dispatched.length).toBeGreaterThan(0);
    expect(preview.dispatched).toHaveLength(0);
  });
});
