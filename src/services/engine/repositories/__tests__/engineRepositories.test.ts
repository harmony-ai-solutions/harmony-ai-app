/**
 * Management-API repository adapters — unit tests (task 3-2).
 */

jest.mock('../../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import RNFS from 'react-native-fs';
import { engineApiClient, EngineApiUnsupportedError } from '../../EngineApiClient';
import { resetEngineServiceForTests, setEngineConnection } from '../../EngineService';
import { createMockManagementServer } from '../../__tests__/mockManagementServer';
import * as interactionsRepo from '../interactions';
import * as messagesRepo from '../conversation_messages';
import * as emojiRepo from '../emoji_actions';
import * as emotionRepo from '../emotion_state';
import * as memoriesRepo from '../memories';
import * as chatSettingsRepo from '../chatConversationSettings';
import * as charactersRepo from '../characters';
import * as entitiesRepo from '../entities';
import * as providersRepo from '../providers';
import * as modulesRepo from '../modules';
import * as userEntitiesRepo from '../userEntities';
import * as ragRepo from '../ragCollections';
import {
  rememberHeldPlaybackIds,
  resetPlaybackTrackingForTests,
} from '../../../playbackTrackingStore';

const CONN = {
  wsPort: 1,
  wssPort: 0,
  adminPort: 2,
  bind: '127.0.0.1',
  pid: 1,
  dataDir: '',
  token: 'tok',
};

const chatListRow = (over: Record<string, unknown> = {}) => ({
  interaction_id: 'i1',
  participant_key: 'e1+e2',
  interaction_scope: 'private',
  participant_ids: '["e1","e2"]',
  last_message: null,
  last_message_at: null,
  unread_count: 0,
  pinned: false,
  archived: false,
  reply_mode: 'realistic',
  ...over,
});

function install(server: ReturnType<typeof createMockManagementServer>) {
  engineApiClient.setFetchImpl(server.fetch);
}

beforeEach(() => {
  resetEngineServiceForTests();
  setEngineConnection(CONN);
});

afterAll(() => {
  resetEngineServiceForTests();
});

describe('interactions adapter', () => {
  it('derives the sorted pair key for entityHasPhoneInteraction', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /interactions/,
        json: { interactions: [{ id: 'i1' }], has_more: false, next_offset: null },
      },
    ]);
    install(server);
    await expect(interactionsRepo.entityHasPhoneInteraction('e2', 'e1')).resolves.toBe(true);
    expect(server.lastCall('GET', /interactions/)!.query.participant_key).toBe('e1+e2');
  });

  it('returns the newest message as the last message', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /messages/,
        json: {
          messages: [
            {
              id: 'm2',
              entity_id: 'e1',
              sender_entity_id: 'e2',
              content: 'newest',
              message_type: 'text',
              emotional_state_bits: 0,
              is_recon_followup: false,
              is_edited: false,
              created_at: '2026-10-11T10:00:00Z',
              updated_at: '2026-10-11T10:00:00Z',
              deleted_at: null,
            },
          ],
          has_more: false,
          next_cursor: null,
        },
      },
    ]);
    install(server);
    const last = await interactionsRepo.getLastInteractionMessage('e1', 'e1+e2');
    expect(last?.id).toBe('m2');
  });

  it('skips a held newest message and returns the previous visible reply', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /messages/,
        json: {
          messages: [
            {
              id: 'visible',
              entity_id: 'e1',
              sender_entity_id: 'e2',
              content: 'visible',
              message_type: 'combined',
              emotional_state_bits: 0,
              is_recon_followup: false,
              is_edited: false,
              created_at: '2026-10-11T10:00:00Z',
              updated_at: '2026-10-11T10:00:00Z',
              deleted_at: null,
            },
            {
              id: 'held',
              entity_id: 'e1',
              sender_entity_id: 'e2',
              content: 'held',
              message_type: 'combined',
              playback_state: 'held',
              emotional_state_bits: 0,
              is_recon_followup: false,
              is_edited: false,
              created_at: '2026-10-11T10:05:00Z',
              updated_at: '2026-10-11T10:05:00Z',
              deleted_at: null,
            },
          ],
          has_more: false,
          next_cursor: null,
        },
      },
    ]);
    install(server);
    const last = await interactionsRepo.getLastInteractionMessage('e1', 'e1+e2');
    expect(last?.id).toBe('visible');
  });

  it('write paths throw EngineApiUnsupportedError', async () => {
    await expect(
      interactionsRepo.createInteraction({} as never),
    ).rejects.toBeInstanceOf(EngineApiUnsupportedError);
  });
});

describe('global inbox adapter (task 02-1)', () => {
  const messageDto = (over: Record<string, unknown> = {}) => ({
    id: 'm1',
    entity_id: 'user',
    sender_entity_id: 'e2',
    interaction_id: 'i1',
    content: 'text',
    message_type: 'combined',
    audio_mime_type: 'audio/wav',
    emotional_state_bits: 0,
    is_recon_followup: false,
    is_edited: false,
    is_pinned: false,
    is_read: false,
    playback_state: null,
    created_at: '2026-10-11T10:00:00Z',
    updated_at: '2026-10-11T10:00:00Z',
    deleted_at: null,
    ...over,
  });
  const globalRow = (over: Record<string, unknown> = {}) => ({
    ...chatListRow(),
    entity_id: 'e2',
    last_activity_at: '2026-10-11T10:00:00Z',
    muted: false,
    entity_disabled: false,
    partner_entity_id: 'user',
    partner_display_name: 'Aria',
    partner_profile_id: 'p1',
    ...over,
  });

  it('maps the global page (companion metadata, archived array, pagination) and sends pov/limit/offset/include_archived', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/chat-list',
        json: {
          conversations: [
            globalRow({
              unread_count: 2,
              pinned: true,
              last_message: {
                id: 'm9',
                entity_id: 'e2',
                sender_entity_id: 'user',
                interaction_id: 'i1',
                content: 'see you tonight',
                message_type: 'text',
                emotional_state_bits: 0,
                is_recon_followup: false,
                is_edited: false,
                is_pinned: false,
                is_read: false,
                created_at: '2026-10-11T10:00:00Z',
                updated_at: '2026-10-11T10:00:00Z',
                deleted_at: null,
              },
              last_message_at: '2026-10-11T10:00:00Z',
            }),
          ],
          archived: [globalRow({ participant_key: 'e1+e3', archived: true })],
          has_more: true,
          next_offset: 20,
        },
      },
    ]);
    install(server);

    const page = await interactionsRepo.getGlobalInboxPage('user', {
      limit: 20,
      offset: 0,
      includeArchived: true,
    });

    const call = server.lastCall('GET', '/api/entities/chat-list')!;
    expect(call.query).toEqual({
      pov_entity_id: 'user',
      limit: '20',
      offset: '0',
      include_archived: '1',
    });

    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({
      interactionId: 'i1',
      participantKey: 'e1+e2',
      interactionScope: 'private',
      participantIds: '["e1","e2"]',
      unreadCount: 2,
      pinned: true,
      archived: false,
      replyMode: 'realistic',
      entityId: 'e2',
      partnerEntityId: 'user',
      partnerDisplayName: 'Aria',
      partnerProfileId: 'p1',
      muted: false,
      entityDisabled: false,
      lastMessageAt: '2026-10-11T10:00:00Z',
      lastActivityAt: '2026-10-11T10:00:00Z',
    });
    expect(page.rows[0].lastMessage?.content).toBe('see you tonight');

    // Archived threads ride in their own array and are always archived:true.
    expect(page.archived).toHaveLength(1);
    expect(page.archived[0]).toMatchObject({ participantKey: 'e1+e3', archived: true });

    expect(page.hasMore).toBe(true);
    expect(page.nextOffset).toBe(20);
  });

  it('hides a held last message from the preview and unread count, using the previous visible reply', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/chat-list',
        json: {
          conversations: [
            globalRow({
              unread_count: 2,
              last_message: messageDto({
                id: 'held-last',
                playback_state: 'held',
                content: 'held text',
                is_read: false,
                created_at: '2026-10-11T10:05:00Z',
              }),
              last_message_at: '2026-10-11T10:05:00Z',
            }),
          ],
          has_more: false,
          next_offset: null,
        },
      },
      {
        method: 'GET',
        path: /messages/,
        json: {
          messages: [
            messageDto({
              id: 'visible-prev',
              content: 'visible text',
              is_read: false,
              created_at: '2026-10-11T10:00:00Z',
            }),
            messageDto({
              id: 'held-last',
              playback_state: 'held',
              content: 'held text',
              is_read: false,
              created_at: '2026-10-11T10:05:00Z',
            }),
          ],
          has_more: false,
          next_cursor: null,
        },
      },
    ]);
    install(server);

    const page = await interactionsRepo.getGlobalInboxPage('user', {
      limit: 20,
      offset: 0,
    });

    expect(page.rows[0].lastMessage?.id).toBe('visible-prev');
    expect(page.rows[0].lastMessage?.content).toBe('visible text');
    expect(page.rows[0].unreadCount).toBe(1);
    expect(page.rows[0].lastMessageAt).toBe('2026-10-11T10:00:00.000Z');

    const call = server.lastCall('GET', /messages/)!;
    expect(call.query.limit).toBe('50');
  });

  it('excludes an older superseded held reply from the unread count under a visible latest reply', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/chat-list',
        json: {
          conversations: [
            globalRow({
              unread_count: 2,
              last_message: messageDto({
                id: 'later-visible',
                content: 'later reply',
                is_read: false,
                created_at: '2026-10-11T10:05:00Z',
              }),
              last_message_at: '2026-10-11T10:05:00Z',
            }),
          ],
          has_more: false,
          next_offset: null,
        },
      },
      {
        method: 'GET',
        path: /messages/,
        json: {
          messages: [
            messageDto({
              id: 'superseded-held',
              playback_state: 'held',
              content: 'hidden old reply',
              is_read: false,
              created_at: '2026-10-11T10:00:00Z',
            }),
            messageDto({
              id: 'later-visible',
              content: 'later reply',
              is_read: false,
              created_at: '2026-10-11T10:05:00Z',
            }),
          ],
          has_more: false,
          next_cursor: null,
        },
      },
    ]);
    install(server);

    const page = await interactionsRepo.getGlobalInboxPage('user', {
      limit: 20,
      offset: 0,
    });

    expect(page.rows[0].lastMessage?.id).toBe('later-visible');
    expect(page.rows[0].unreadCount).toBe(1);
  });

  it('hides a call-mode held reply from preview and unread before its state syncs', async () => {
    resetPlaybackTrackingForTests();
    rememberHeldPlaybackIds(['held-early']);
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/chat-list',
        json: {
          conversations: [
            globalRow({
              unread_count: 1,
              last_message: messageDto({
                id: 'held-early',
                playback_state: null,
                content: 'held before sync',
                is_read: false,
                created_at: '2026-10-11T10:05:00Z',
              }),
              last_message_at: '2026-10-11T10:05:00Z',
            }),
          ],
          has_more: false,
          next_offset: null,
        },
      },
      {
        method: 'GET',
        path: /messages/,
        json: {
          messages: [
            messageDto({
              id: 'visible-before',
              content: 'visible before',
              is_read: true,
              created_at: '2026-10-11T10:00:00Z',
            }),
            messageDto({
              id: 'held-early',
              playback_state: null,
              content: 'held before sync',
              is_read: false,
              created_at: '2026-10-11T10:05:00Z',
            }),
          ],
          has_more: false,
          next_cursor: null,
        },
      },
    ]);
    install(server);

    const page = await interactionsRepo.getGlobalInboxPage('user', {
      limit: 20,
      offset: 0,
    });
    expect(page.rows[0].lastMessage?.id).toBe('visible-before');
    expect(page.rows[0].unreadCount).toBe(0);
    resetPlaybackTrackingForTests();
  });

  it('drops a held-only preview and its unread when the messages read fails', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/chat-list',
        json: {
          conversations: [
            globalRow({
              unread_count: 1,
              last_message: messageDto({
                id: 'held-only',
                playback_state: 'held',
                content: 'secret',
                is_read: false,
              }),
              last_message_at: '2026-10-11T10:05:00Z',
            }),
          ],
          has_more: false,
          next_offset: null,
        },
      },
    ]);
    install(server);

    const page = await interactionsRepo.getGlobalInboxPage('user', {
      limit: 20,
      offset: 0,
    });

    expect(page.rows[0].lastMessage).toBeNull();
    expect(page.rows[0].lastMessageAt).toBeNull();
    expect(page.rows[0].unreadCount).toBe(0);
  });

  it('forwards offset for later pages and omits include_archived when not asked', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/chat-list',
        respond: req => ({
          json: {
            conversations: [globalRow({ participant_key: `e1+${req.query.offset}` })],
            has_more: false,
            next_offset: null,
          },
        }),
      },
    ]);
    install(server);

    const page = await interactionsRepo.getGlobalInboxPage('user', { limit: 20, offset: 40 });

    const call = server.lastCall('GET', '/api/entities/chat-list')!;
    expect(call.query).toEqual({ pov_entity_id: 'user', limit: '20', offset: '40' });
    expect(page.rows[0].participantKey).toBe('e1+40');
    expect(page.archived).toEqual([]);
    expect(page.hasMore).toBe(false);
    expect(page.nextOffset).toBeNull();
  });

  it('treats a 404 as UNSUPPORTED (an engine without the global route)', async () => {
    // Only the per-entity route exists → the global call 404s.
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /\/api\/entities\/[^/]+\/chat-list$/,
        json: { conversations: [], has_more: false, next_offset: null },
      },
    ]);
    install(server);

    await expect(
      interactionsRepo.getGlobalInboxPage('user', { limit: 20, offset: 0 }),
    ).rejects.toBeInstanceOf(EngineApiUnsupportedError);
  });

  it('treats an unrecognised 200 shape as UNSUPPORTED (contract mismatch)', async () => {
    const server = createMockManagementServer([
      { method: 'GET', path: '/api/entities/chat-list', json: { rows: [] } },
    ]);
    install(server);

    await expect(
      interactionsRepo.getGlobalInboxPage('user', { limit: 20, offset: 0 }),
    ).rejects.toBeInstanceOf(EngineApiUnsupportedError);
  });
});

describe('conversation_messages adapter', () => {
  it('maps a message page', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /messages/,
        json: {
          messages: [
            {
              id: 'm1',
              entity_id: 'e1',
              sender_entity_id: 'e2',
              content: 'hi',
              message_type: 'text',
              emotional_state_bits: 0,
              is_recon_followup: false,
              is_edited: false,
              created_at: '2026-10-11T10:00:00Z',
              updated_at: '2026-10-11T10:00:00Z',
              deleted_at: null,
            },
          ],
          has_more: true,
          next_cursor: 'opaque-cursor',
        },
      },
    ]);
    install(server);
    const msgs = await messagesRepo.getConversationMessagesByParticipantKey('e1', 'e1+e2', 20);
    expect(msgs).toHaveLength(1);
    expect(msgs[0].id).toBe('m1');
  });

  it('full image scan walks every page and returns metadata only', async () => {
    const imageRow = (id: string, base64: string, mime = 'image/png') => ({
      id,
      entity_id: 'e1',
      sender_entity_id: 'e2',
      content: '',
      message_type: 'image',
      image_data: base64,
      image_mime_type: mime,
      emotional_state_bits: 0,
      is_recon_followup: false,
      is_edited: false,
      created_at: '2026-10-11T10:00:00Z',
      updated_at: '2026-10-11T10:00:00Z',
      deleted_at: null,
    });
    const textRow = {
      id: 'm2',
      entity_id: 'e1',
      sender_entity_id: 'e2',
      content: 'hi',
      message_type: 'text',
      emotional_state_bits: 0,
      is_recon_followup: false,
      is_edited: false,
      created_at: '2026-10-11T09:00:00Z',
      updated_at: '2026-10-11T09:00:00Z',
      deleted_at: null,
    };

    // Newest page first, then the older page via the opaque cursor. m4 repeats
    // m1's bytes (a re-sent picture) and must not produce a second tile.
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /messages/,
        respond: req =>
          req.query.before === 'c1'
            ? {
                json: {
                  messages: [imageRow('m3', 'BASE64_B'), imageRow('m4', 'BASE64_A')],
                  has_more: false,
                  next_cursor: null,
                },
              }
            : {
                json: {
                  messages: [imageRow('m1', 'BASE64_A'), textRow],
                  has_more: true,
                  next_cursor: 'c1',
                },
              },
      },
    ]);
    install(server);

    const refs = await messagesRepo.getConversationImageMessages('e1', 'e1+e2');

    expect(refs.map(ref => ref.messageId)).toEqual(['m1', 'm3']);
    expect(refs[0].mimeType).toBe('image/png');
    expect(refs[0].byteLength).toBe(Math.floor(('BASE64_A'.length * 3) / 4));
    // Metadata only — no base64 ever leaves the scan.
    expect(Object.keys(refs[0])).not.toContain('image_data');
    // First request is the newest page (no cursor); the second follows c1.
    const messagesCalls = server.calls.filter(
      call => call.method === 'GET' && call.path.endsWith('/messages'),
    );
    expect(messagesCalls).toHaveLength(2);
    expect(messagesCalls[0].query.before).toBeUndefined();
    expect(messagesCalls[1].query.before).toBe('c1');
  });

  it('fetches a single message image by id', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/messages/m1/image',
        bytes: new Uint8Array([1, 2, 3]),
        headers: { 'content-type': 'image/png' },
      },
    ]);
    install(server);

    const base64 = await messagesRepo.getConversationMessageImageBase64('m1');
    expect(base64).toBe('AQID');
  });

  it('builds unread counts from the global inbox pages', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /chat-list/,
        json: {
          conversations: [chatListRow({ participant_key: 'e1+e2', unread_count: 3 })],
          has_more: false,
          next_offset: null,
        },
      },
    ]);
    install(server);
    const map = await messagesRepo.getUnreadCountByParticipantKeys(['e1+e2', 'e1+e3'], 'e1');
    expect(map.get('e1+e2')).toBe(3);
    expect(map.has('e1+e3')).toBe(false);
  });

  it('write paths throw EngineApiUnsupportedError', async () => {
    await expect(
      messagesRepo.createConversationMessage({} as never),
    ).rejects.toBeInstanceOf(EngineApiUnsupportedError);
  });
});

describe('conversation_messages writes', () => {
  it('PATCHes only the engine-patchable fields', async () => {
    const server = createMockManagementServer([
      { method: 'PATCH', path: '/api/messages/m1', json: { status: 'message updated' } },
    ]);
    install(server);
    await messagesRepo.updateConversationMessage('m1', {
      content: 'edited',
      is_edited: true,
      // engine-unpatchable fields must NOT be sent
      message_type: 'combined' as never,
    });
    const call = server.lastCall('PATCH', '/api/messages/m1')!;
    expect(call.body).toEqual({ content: 'edited', is_edited: true });
  });

  it('rejects a patch with only engine-unpatchable fields', async () => {
    const server = createMockManagementServer([]);
    install(server);
    await expect(
      messagesRepo.updateConversationMessage('m1', { message_type: 'combined' } as never),
    ).rejects.toBeInstanceOf(EngineApiUnsupportedError);
  });

  it('soft-deletes via DELETE /api/messages/:id', async () => {
    const server = createMockManagementServer([
      { method: 'DELETE', path: '/api/messages/m1', json: { status: 'message deleted' } },
    ]);
    install(server);
    await messagesRepo.deleteConversationMessage('m1');
    expect(server.lastCall('DELETE', '/api/messages/m1')).toBeDefined();
  });

  it('clears a conversation via the entity-scoped DELETE', async () => {
    const server = createMockManagementServer([
      {
        method: 'DELETE',
        path: /\/api\/entities\/e1\/conversations\/.*\/messages/,
        json: { status: 'conversation cleared', interactions: 1, messages: 3 },
      },
    ]);
    install(server);
    await messagesRepo.deleteConversationByParticipantKey('e1', 'e1+e2');
    const call = server.lastCall('DELETE', /conversations/)!;
    expect(call.path).toBe('/api/entities/e1/conversations/e1%2Be2/messages');
  });

  it('marks a conversation read and returns the updated count', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: /\/api\/entities\/e1\/conversations\/.*\/read/,
        json: { status: 'ok', updated: 4 },
      },
    ]);
    install(server);
    const updated = await messagesRepo.markConversationMessagesRead('e1+e2', 'e1', 'm9');
    expect(updated).toBe(4);
    const call = server.lastCall('POST', /\/read/)!;
    expect(call.body).toEqual({ read: true, up_to_message_id: 'm9' });
  });

  it('marks unread with read:false', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: /\/api\/entities\/e1\/conversations\/.*\/read/,
        json: { status: 'ok', updated: 1 },
      },
    ]);
    install(server);
    await messagesRepo.markConversationMessagesUnread('e1+e2', 'e1');
    expect(server.lastCall('POST', /\/read/)!.body).toEqual({ read: false });
  });
});

describe('chatConversationSettings adapter', () => {
  it('pins via PUT chat-settings', async () => {
    const server = createMockManagementServer([
      { method: 'PUT', path: /\/api\/entities\/e1\/chat-settings\/.*/, json: { pinned: 1 } },
    ]);
    install(server);
    await chatSettingsRepo.setConversationPinned('e1+e2', 'e1', true);
    const call = server.lastCall('PUT', /chat-settings/)!;
    expect(call.path).toBe('/api/entities/e1/chat-settings/e1%2Be2');
    expect(call.body).toEqual({ pinned: true });
  });

  it('archives via PUT chat-settings', async () => {
    const server = createMockManagementServer([
      { method: 'PUT', path: /chat-settings/, json: { archived: 1 } },
    ]);
    install(server);
    await chatSettingsRepo.setConversationArchived('e1+e2', 'e1', true);
    expect(server.lastCall('PUT', /chat-settings/)!.body).toEqual({ archived: true });
  });

  it('writes reply_mode via PUT chat-settings', async () => {
    const server = createMockManagementServer([
      { method: 'PUT', path: /chat-settings/, json: { reply_mode: 'instant' } },
    ]);
    install(server);
    await chatSettingsRepo.setReplyMode('e1+e2', 'e1', 'instant');
    const call = server.lastCall('PUT', /chat-settings/)!;
    expect(call.path).toBe('/api/entities/e1/chat-settings/e1%2Be2');
    expect(call.body).toEqual({ reply_mode: 'instant' });
  });

  it('throws when the POV entity id is missing', async () => {
    const server = createMockManagementServer([]);
    install(server);
    await expect(
      chatSettingsRepo.setConversationPinned('e1+e2', null, true),
    ).rejects.toThrow(/needs the POV entity id/);
  });
});

describe('emoji_actions writes', () => {
  it('creates an action with stringified JSON columns', async () => {
    const server = createMockManagementServer([
      { method: 'POST', path: '/api/entities/e1/emoji-actions', status: 201, json: {} },
    ]);
    install(server);
    await emojiRepo.createEmojiAction({
      id: 'a1',
      entityId: 'e1',
      emojiNative: '❤️',
      emotionEffect: { emotion: 'joy', delta: 2 },
      metabolismVector: null,
      substitutionText: '*hugs*',
      autoGenerated: false,
      isDefault: false,
    } as never);
    const call = server.lastCall('POST', '/api/entities/e1/emoji-actions')!;
    expect(call.body).toMatchObject({
      id: 'a1',
      emoji_native: '❤️',
      emotion_effect: JSON.stringify({ emotion: 'joy', delta: 2 }),
      metabolism_vector: null,
      substitution_text: '*hugs*',
    });
  });

  it('upserts: falls back to create when the action is absent (404)', async () => {
    const server = createMockManagementServer([
      { method: 'PUT', path: '/api/entities/e1/emoji-actions/a1', status: 404, json: { error: 'nf' } },
      { method: 'POST', path: '/api/entities/e1/emoji-actions', status: 201, json: {} },
    ]);
    install(server);
    await emojiRepo.upsertEmojiAction({
      id: 'a1',
      entityId: 'e1',
      emojiNative: '❤️',
      emotionEffect: null,
      metabolismVector: null,
      substitutionText: null,
      autoGenerated: true,
      isDefault: true,
    } as never);
    expect(server.lastCall('POST', '/api/entities/e1/emoji-actions')).toBeDefined();
  });

  it('deletes defaults and returns the count', async () => {
    const server = createMockManagementServer([
      {
        method: 'DELETE',
        path: '/api/entities/e1/emoji-actions',
        respond: () => ({ json: { status: 'ok', deleted: 5 } }),
      },
    ]);
    install(server);
    const deleted = await emojiRepo.deleteDefaultEmojiActions('e1');
    expect(deleted).toBe(5);
    expect(server.lastCall('DELETE', '/api/entities/e1/emoji-actions')!.query.scope).toBe('default');
  });
});

describe('characters adapter', () => {
  const profileDto = (over: Record<string, unknown> = {}) => ({
    id: 'p1',
    name: 'Aria',
    description: '',
    personality: '',
    is_favorite: 1,
    created_at: '2026-10-11T10:00:00Z',
    updated_at: '2026-10-11T10:00:00Z',
    ...over,
  });

  it('reads a profile with the additive favorite/timestamp fields', async () => {
    const server = createMockManagementServer([
      { method: 'GET', path: '/api/character-profiles/p1', json: profileDto() },
    ]);
    install(server);
    const profile = await charactersRepo.getCharacterProfile('p1');
    expect(profile?.is_favorite).toBe(1);
    expect(profile?.created_at.toISOString()).toBe('2026-10-11T10:00:00.000Z');
  });

  it('toggles favorite via PUT .../favorite', async () => {
    const server = createMockManagementServer([
      { method: 'GET', path: '/api/character-profiles/p1', json: profileDto({ is_favorite: 0 }) },
      { method: 'PUT', path: '/api/character-profiles/p1/favorite', json: { id: 'p1', is_favorite: true } },
    ]);
    install(server);
    const next = await charactersRepo.toggleCharacterFavorite('p1');
    expect(next).toBe(true);
    expect(server.lastCall('PUT', '/api/character-profiles/p1/favorite')!.body).toEqual({
      is_favorite: true,
    });
  });

  it('uploads an image by writing base64 to a cache file and sending its file:// URI (RN multipart)', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: '/api/character-profiles/p1/images',
        status: 201,
        json: { id: 'i1' },
      },
      {
        method: 'PUT',
        path: '/api/character-profiles/p1/images/i1/set-primary',
        json: { status: 'ok' },
      },
    ]);
    install(server);
    const writeSpy = jest.spyOn(RNFS, 'writeFile');
    const unlinkSpy = jest.spyOn(RNFS, 'unlink');
    const append = jest.spyOn(
      FormData.prototype as unknown as { append: () => void },
      'append',
    );

    try {
      const id = await charactersRepo.createCharacterImage({
        character_profile_id: 'p1',
        image_data: 'AQID',
        mime_type: 'image/png',
        description: 'portrait',
        is_primary: true,
        display_order: 0,
        vl_model_interpretation: '',
        vl_model: '',
        updated_at: new Date(0),
      } as any);

      expect(id).toBe('i1');
      expect(writeSpy).toHaveBeenCalledWith(
        expect.stringMatching(/character-image-.*\.png$/),
        'AQID',
        'base64',
      );
      const path = (writeSpy.mock.calls[0] as unknown[])[0] as string;
      const calls = append.mock.calls as unknown as Array<unknown[]>;
      expect(calls[0]).toEqual([
        'file',
        { uri: `file://${path}`, name: 'image.png', type: 'image/png' },
      ]);
      expect(calls[1]).toEqual(['description', 'portrait']);
      expect(unlinkSpy).toHaveBeenCalledWith(path);
      expect(
        server.lastCall('PUT', '/api/character-profiles/p1/images/i1/set-primary'),
      ).toBeTruthy();
    } finally {
      append.mockRestore();
      writeSpy.mockRestore();
      unlinkSpy.mockRestore();
    }
  });

  it('cleans up the temp image file even when the upload fails', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: '/api/character-profiles/p1/images',
        status: 500,
        json: { error: 'boom' },
      },
    ]);
    install(server);
    const writeSpy = jest.spyOn(RNFS, 'writeFile');
    const unlinkSpy = jest.spyOn(RNFS, 'unlink');

    try {
      await expect(
        charactersRepo.createCharacterImage({
          character_profile_id: 'p1',
          image_data: 'AQID',
          mime_type: 'image/jpeg',
          description: '',
          is_primary: false,
          display_order: 0,
          vl_model_interpretation: '',
          vl_model: '',
          updated_at: new Date(0),
        } as any),
      ).rejects.toThrow(/boom/);
      const path = (writeSpy.mock.calls[0] as unknown[])[0] as string;
      expect(path).toMatch(/character-image-.*\.jpg$/);
      expect(unlinkSpy).toHaveBeenCalledWith(path);
    } finally {
      writeSpy.mockRestore();
      unlinkSpy.mockRestore();
    }
  });

  it('composes images + bytes into data URLs (3-4 step 1c)', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/character-profiles/p1/images',
        json: [
          {
            id: 'i1',
            character_profile_id: 'p1',
            mime_type: 'image/png',
            description: 'avatar',
            is_primary: true,
            display_order: 0,
            created_at: '2026-10-11T10:00:00Z',
          },
        ],
      },
      {
        method: 'GET',
        path: '/api/character-profiles/p1/images/i1',
        bytes: new Uint8Array([1, 2, 3]),
      },
    ]);
    install(server);
    const infos = await charactersRepo.getCharacterImagesWithDataURLs('p1');
    expect(infos).toHaveLength(1);
    expect(infos[0].data_url).toBe('data:image/png;base64,AQID');
    expect(infos[0].is_primary).toBe(true);
  });

  describe('display images — thumbnails + cache (contract 1.8.0)', () => {
    const primaryInfo = (over: Record<string, unknown> = {}) => ({
      id: 'i1',
      character_profile_id: 'p1',
      mime_type: 'image/gif',
      description: 'avatar',
      is_primary: true,
      display_order: 0,
      has_thumbnail: true,
      created_at: '2026-10-11T10:00:00Z',
      ...over,
    });

    const imagePath = '/api/character-profiles/p1/images/i1';

    beforeEach(() => {
      charactersRepo.clearCharacterImageCache();
    });

    it('getPrimaryImage costs 2 requests, asks for the thumb and propagates its mime', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [primaryInfo()],
        },
        {
          method: 'GET',
          path: imagePath,
          bytes: new Uint8Array([1, 2, 3]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ]);
      install(server);

      const image = await charactersRepo.getPrimaryImage('p1');

      expect(server.calls).toHaveLength(2);
      expect(server.lastCall('GET', imagePath)!.query.variant).toBe('thumb');
      // The original is a GIF, the preview is a JPEG — the data URL must use
      // the RESPONSE mime, not the metadata mime.
      expect(image?.mime_type).toBe('image/jpeg');
      expect(charactersRepo.imageToDataURL(image!)).toBe('data:image/jpeg;base64,AQID');
      expect(image?.character_profile_id).toBe('p1');
      expect(image?.id).toBe('i1');
      expect(image?.is_primary).toBe(true);
    });

    it('falls back to the original when the thumb 404s, keeping the original mime', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [primaryInfo()],
        },
        {
          method: 'GET',
          path: imagePath,
          respond: req =>
            req.query.variant === 'thumb'
              ? {
                  status: 404,
                  json: {
                    error: 'no thumbnail available for this image',
                    fallback: 'original',
                  },
                }
              : {
                  bytes: new Uint8Array([4, 5, 6]),
                  headers: { 'content-type': 'image/gif' },
                },
        },
      ]);
      install(server);

      const image = await charactersRepo.getPrimaryImage('p1');

      // list + thumb 404 + original fallback
      expect(server.calls).toHaveLength(3);
      expect(server.lastCall('GET', imagePath)!.query.variant).toBeUndefined();
      expect(image?.mime_type).toBe('image/gif');
      expect(charactersRepo.imageToDataURL(image!)).toBe('data:image/gif;base64,BAUG');
    });

    it('fetches the original directly when the engine has no thumbnail', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [primaryInfo({ has_thumbnail: false })],
        },
        {
          method: 'GET',
          path: imagePath,
          bytes: new Uint8Array([7]),
          headers: { 'content-type': 'image/png' },
        },
      ]);
      install(server);

      const image = await charactersRepo.getPrimaryImage('p1');

      expect(server.calls).toHaveLength(2);
      expect(server.lastCall('GET', imagePath)!.query.variant).toBeUndefined();
      expect(image?.mime_type).toBe('image/png');
    });

    it('serves a repeat getPrimaryImage from cache without a second byte fetch', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [primaryInfo()],
        },
        {
          method: 'GET',
          path: imagePath,
          bytes: new Uint8Array([1, 2, 3]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ]);
      install(server);

      await charactersRepo.getPrimaryImage('p1');
      await charactersRepo.getPrimaryImage('p1');

      // Two metadata lists (cheap), ONE byte fetch.
      expect(server.calls.filter(c => c.path === imagePath)).toHaveLength(1);
    });

    it('dedupes concurrent byte fetches for the same key', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [primaryInfo()],
        },
        {
          method: 'GET',
          path: imagePath,
          bytes: new Uint8Array([1, 2, 3]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ]);
      install(server);

      const [a, b] = await Promise.all([
        charactersRepo.getPrimaryImage('p1'),
        charactersRepo.getPrimaryImage('p1'),
      ]);

      expect(a?.image_data).toBe('AQID');
      expect(b?.image_data).toBe('AQID');
      expect(
        server.calls.filter(c => c.path === imagePath && c.query.variant === 'thumb'),
      ).toHaveLength(1);
    });

    it('getCharacterImagesMetadata lists metadata with no blob GET', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [primaryInfo(), primaryInfo({ id: 'i2', is_primary: false })],
        },
      ]);
      install(server);

      const images = await charactersRepo.getCharacterImagesMetadata('p1');

      expect(server.calls).toHaveLength(1);
      expect(images).toHaveLength(2);
      expect(images[0].image_data).toBe('');
      expect(images[0].has_thumbnail).toBe(true);
      expect(images[1].is_primary).toBe(false);
    });

    it('treats an empty (Go nil-slice) image list as [] rather than null', async () => {
      // The engine marshals an empty Go slice to JSON null; screens call
      // `.map`/`.find` on the result, so the client must normalize it.
      const server = createMockManagementServer([
        { method: 'GET', path: '/api/character-profiles/p1/images', json: null },
      ]);
      install(server);

      await expect(charactersRepo.getCharacterImagesMetadata('p1')).resolves.toEqual([]);
      await expect(charactersRepo.getPrimaryImage('p1')).resolves.toBeNull();
    });

    it('shouldUseThumbnail implements the thumbnail_state table', () => {
      expect(
        charactersRepo.shouldUseThumbnail({ thumbnail_state: 'ready', has_thumbnail: false }),
      ).toBe(true);
      expect(
        charactersRepo.shouldUseThumbnail({ thumbnail_state: 'pending', has_thumbnail: false }),
      ).toBe(true);
      expect(
        charactersRepo.shouldUseThumbnail({
          thumbnail_state: 'unavailable',
          has_thumbnail: true,
        }),
      ).toBe(false);
      // Older engine: legacy boolean only.
      expect(charactersRepo.shouldUseThumbnail({ has_thumbnail: true })).toBe(true);
      expect(charactersRepo.shouldUseThumbnail({ has_thumbnail: false })).toBe(false);
      expect(charactersRepo.shouldUseThumbnail({})).toBe(false);
    });

    it('backfills a legacy pending row via ?variant=thumb (has_thumbnail false)', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [
            primaryInfo({
              thumbnail_state: 'pending',
              has_thumbnail: false,
              mime_type: 'image/gif',
            }),
          ],
        },
        {
          method: 'GET',
          path: imagePath,
          bytes: new Uint8Array([1, 2, 3]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ]);
      install(server);

      const image = await charactersRepo.getPrimaryImage('p1');

      expect(server.lastCall('GET', imagePath)!.query.variant).toBe('thumb');
      expect(image?.mime_type).toBe('image/jpeg');
      expect(charactersRepo.imageToDataURL(image!)).toBe('data:image/jpeg;base64,AQID');
    });

    it('never requests the thumb for an unavailable row and fetches the original', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [
            primaryInfo({
              thumbnail_state: 'unavailable',
              has_thumbnail: false,
              mime_type: 'image/png',
            }),
          ],
        },
        {
          method: 'GET',
          path: imagePath,
          bytes: new Uint8Array([9]),
          headers: { 'content-type': 'image/png' },
        },
      ]);
      install(server);

      const image = await charactersRepo.getPrimaryImage('p1');

      expect(
        server.calls.filter(c => c.path === imagePath && c.query.variant === 'thumb'),
      ).toHaveLength(0);
      expect(server.lastCall('GET', imagePath)!.query.variant).toBeUndefined();
      expect(image?.mime_type).toBe('image/png');
      expect(server.calls).toHaveLength(2);
    });

    it('uses the thumb for a ready row without fetching the original', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [primaryInfo({ thumbnail_state: 'ready', has_thumbnail: true })],
        },
        {
          method: 'GET',
          path: imagePath,
          bytes: new Uint8Array([1, 2, 3]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ]);
      install(server);

      await charactersRepo.getPrimaryImage('p1');

      expect(server.calls).toHaveLength(2);
      expect(server.lastCall('GET', imagePath)!.query.variant).toBe('thumb');
      expect(
        server.calls.filter(
          c => c.path === imagePath && c.query.variant === undefined,
        ),
      ).toHaveLength(0);
    });

    it('caps concurrent thumbnail fetches and never queues originals behind them', async () => {
      const routes = Array.from({ length: 6 }, (_, i) => [
        {
          method: 'GET',
          path: `/api/character-profiles/p${i}/images`,
          json: [
            primaryInfo({
              id: `i${i}`,
              character_profile_id: `p${i}`,
              thumbnail_state: 'pending',
              has_thumbnail: false,
            }),
          ],
        },
        {
          method: 'GET',
          path: `/api/character-profiles/p${i}/images/i${i}`,
          bytes: new Uint8Array([i + 1]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ]).flat();
      const server = createMockManagementServer(routes);

      let activeThumbFetches = 0;
      let maxActiveThumbFetches = 0;
      const gates: Array<() => void> = [];
      engineApiClient.setFetchImpl(async (url, init) => {
        if (!String(url).includes('variant=thumb')) return server.fetch(url, init);
        activeThumbFetches += 1;
        maxActiveThumbFetches = Math.max(maxActiveThumbFetches, activeThumbFetches);
        await new Promise<void>(resolve => gates.push(resolve));
        activeThumbFetches -= 1;
        return server.fetch(url, init);
      });

      const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
      const calls = Array.from({ length: 6 }, (_, i) =>
        charactersRepo.getPrimaryImage(`p${i}`),
      );

      for (let i = 0; i < 20 && gates.length < charactersRepo.MAX_CONCURRENT_THUMBNAIL_FETCHES; i++) {
        await tick();
      }
      expect(gates.length).toBe(charactersRepo.MAX_CONCURRENT_THUMBNAIL_FETCHES);
      // Additional ticks must NOT start a fourth thumb fetch.
      await tick();
      await tick();
      expect(gates.length).toBe(charactersRepo.MAX_CONCURRENT_THUMBNAIL_FETCHES);

      for (let guard = 0; guard < 100; guard++) {
        if (gates.length === 0) {
          await tick();
          if (gates.length === 0) break;
        }
        gates.shift()!();
        await tick();
      }
      await Promise.all(calls);

      expect(maxActiveThumbFetches).toBe(charactersRepo.MAX_CONCURRENT_THUMBNAIL_FETCHES);
      expect(maxActiveThumbFetches).toBeLessThanOrEqual(3);
    });

    it('collapses duplicate queued keys to one request under the semaphore', async () => {
      const routes = Array.from({ length: 4 }, (_, i) => [
        {
          method: 'GET',
          path: `/api/character-profiles/p${i}/images`,
          json: [
            primaryInfo({
              id: `i${i}`,
              character_profile_id: `p${i}`,
              thumbnail_state: 'pending',
              has_thumbnail: false,
            }),
          ],
        },
        {
          method: 'GET',
          path: `/api/character-profiles/p${i}/images/i${i}`,
          bytes: new Uint8Array([i + 1]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ]).flat();
      const server = createMockManagementServer(routes);

      const thumbRequests: Record<string, number> = {};
      const gates: Array<() => void> = [];
      engineApiClient.setFetchImpl(async (url, init) => {
        const text = String(url);
        if (!text.includes('variant=thumb')) return server.fetch(url, init);
        const path = new URL(text).pathname;
        thumbRequests[path] = (thumbRequests[path] ?? 0) + 1;
        await new Promise<void>(resolve => gates.push(resolve));
        return server.fetch(url, init);
      });

      const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
      // Saturate the three slots.
      const saturating = [0, 1, 2].map(i => charactersRepo.getPrimaryImage(`p${i}`));
      for (let i = 0; i < 20 && gates.length < 3; i++) await tick();
      expect(gates.length).toBe(3);

      // Two callers for the SAME key join while it is still queued.
      const duplicateA = charactersRepo.getPrimaryImage('p3');
      const duplicateB = charactersRepo.getPrimaryImage('p3');
      await tick();

      for (let guard = 0; guard < 100; guard++) {
        if (gates.length === 0) {
          await tick();
          if (gates.length === 0) break;
        }
        gates.shift()!();
        await tick();
      }
      await Promise.all([...saturating, duplicateA, duplicateB]);

      expect(thumbRequests['/api/character-profiles/p3/images/i3']).toBe(1);
    });

    it('builds an authenticated URL source for thumbnails and originals', () => {
      expect(charactersRepo.characterImageSource('p1', 'i1', 'thumb')).toEqual({
        uri: 'http://127.0.0.1:2/api/character-profiles/p1/images/i1?variant=thumb',
        headers: { 'X-Loopback-Token': 'tok' },
      });
      expect(charactersRepo.characterImageSource('p1', 'i1')).toEqual({
        uri: 'http://127.0.0.1:2/api/character-profiles/p1/images/i1',
        headers: { 'X-Loopback-Token': 'tok' },
      });
    });
  });

  describe('display images — request-count reductions', () => {
    const BASE64_TYPE = 'application/vnd.soulbits.image-base64+json';
    const imagePath = '/api/character-profiles/p1/images/i1';

    beforeEach(() => {
      charactersRepo.clearCharacterImageCache();
    });

    it('parses the base64 JSON envelope without arrayBuffer()', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: imagePath,
          json: { data: 'AQID', mime_type: 'image/jpeg' },
          headers: { 'content-type': `${BASE64_TYPE}; charset=utf-8` },
        },
      ]);
      install(server);

      const bytes = await engineApiClient.fetchCharacterImageBytes('p1', 'i1', {
        variant: 'thumb',
      });

      expect(bytes).toEqual({ data: 'AQID', contentType: 'image/jpeg' });
      const call = server.lastCall('GET', imagePath)!;
      // The negotiation header is what makes the engine answer with base64.
      expect(call.headers.Accept).toBe(`${BASE64_TYPE}, */*`);
      expect(call.query.variant).toBe('thumb');
    });

    it('still decodes raw bytes when the engine answers with image/jpeg', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: imagePath,
          bytes: new Uint8Array([1, 2, 3]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ]);
      install(server);

      const bytes = await engineApiClient.fetchCharacterImageBytes('p1', 'i1');

      expect(bytes).toEqual({ data: 'AQID', contentType: 'image/jpeg' });
    });

    it('shares ONE metadata list between concurrent getCharacterImagesMetadata + getPrimaryImage', async () => {
      const server = createMockManagementServer([
        {
          method: 'GET',
          path: '/api/character-profiles/p1/images',
          json: [
            {
              id: 'i1',
              character_profile_id: 'p1',
              mime_type: 'image/jpeg',
              description: 'avatar',
              is_primary: true,
              display_order: 0,
              thumbnail_state: 'ready',
              has_thumbnail: true,
              created_at: '2026-10-11T10:00:00Z',
            },
          ],
        },
        {
          method: 'GET',
          path: imagePath,
          bytes: new Uint8Array([1, 2, 3]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ]);
      install(server);

      const [images, primary] = await Promise.all([
        charactersRepo.getCharacterImagesMetadata('p1'),
        charactersRepo.getPrimaryImage('p1'),
      ]);

      expect(images).toHaveLength(1);
      expect(primary?.image_data).toBe('AQID');
      // ONE list request for both callers (was 2 before the in-flight dedupe).
      expect(
        server.calls.filter(c => c.path === '/api/character-profiles/p1/images'),
      ).toHaveLength(1);
    });

    it('serves a ready thumbnail while three pending generations hold every slot', async () => {
      const info = (i: number, state: 'ready' | 'pending') => ({
        id: `i${i}`,
        character_profile_id: `p${i}`,
        mime_type: 'image/gif',
        description: 'avatar',
        is_primary: true,
        display_order: 0,
        thumbnail_state: state,
        has_thumbnail: state === 'ready',
        created_at: '2026-10-11T10:00:00Z',
      });
      const routes = [
        ...Array.from({ length: 3 }, (_, i) => [
          {
            method: 'GET',
            path: `/api/character-profiles/p${i}/images`,
            json: [info(i, 'pending')],
          },
          {
            method: 'GET',
            path: `/api/character-profiles/p${i}/images/i${i}`,
            bytes: new Uint8Array([1, 2, 3]),
            headers: { 'content-type': 'image/jpeg' },
          },
        ]).flat(),
        {
          method: 'GET',
          path: '/api/character-profiles/p3/images',
          json: [info(3, 'ready')],
        },
        {
          method: 'GET',
          path: '/api/character-profiles/p3/images/i3',
          bytes: new Uint8Array([4, 5, 6]),
          headers: { 'content-type': 'image/jpeg' },
        },
      ];
      const server = createMockManagementServer(routes);

      let activePending = 0;
      let maxActivePending = 0;
      const gates: Array<() => void> = [];
      engineApiClient.setFetchImpl(async (url, init) => {
        const text = String(url);
        if (!text.includes('variant=thumb')) return server.fetch(url, init);
        // The READY row is an already-stored blob — never gated (and never
        // queued behind the generation semaphore).
        if (text.includes('/p3/')) return server.fetch(url, init);
        activePending += 1;
        maxActivePending = Math.max(maxActivePending, activePending);
        await new Promise<void>(resolve => gates.push(resolve));
        activePending -= 1;
        return server.fetch(url, init);
      });

      const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
      const saturating = [0, 1, 2].map(i => charactersRepo.getPrimaryImage(`p${i}`));
      for (let i = 0; i < 20 && gates.length < charactersRepo.MAX_CONCURRENT_THUMBNAIL_FETCHES; i++) {
        await tick();
      }
      expect(gates.length).toBe(charactersRepo.MAX_CONCURRENT_THUMBNAIL_FETCHES);

      // All three slots are held by PENDING generations; the ready row still
      // resolves immediately (no semaphore wait).
      const ready = await charactersRepo.getPrimaryImage('p3');
      expect(ready?.image_data).toBe('BAUG');

      for (let guard = 0; guard < 100; guard++) {
        if (gates.length === 0) {
          await tick();
          if (gates.length === 0) break;
        }
        gates.shift()!();
        await tick();
      }
      await Promise.all(saturating);

      expect(maxActivePending).toBeLessThanOrEqual(
        charactersRepo.MAX_CONCURRENT_THUMBNAIL_FETCHES,
      );
    });
  });

  it('hasChatPickerLibrary is true when a live non-persona profile exists', async () => {
    const server = createMockManagementServer([
      { method: 'GET', path: '/api/character-profiles', json: [profileDto()] },
      { method: 'GET', path: '/api/entities', json: {} },
    ]);
    install(server);
    await expect(charactersRepo.hasChatPickerLibrary()).resolves.toBe(true);
  });

  it('composes chat-picker rows and hides already-chatted entities (3-4 step 1c)', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/character-profiles',
        json: [
          profileDto({ id: 'p1', name: 'Aria' }),
          profileDto({ id: 'p2', name: 'Bella' }),
          profileDto({ id: 'p3', name: 'Cara' }),
          profileDto({ id: 'pu', name: 'You' }),
        ],
      },
      {
        method: 'GET',
        path: '/api/entities',
        json: {
          e1: {
            character_profile: { id: 'p1', name: 'Aria' },
            alias: 'Aria',
            entity_type: 'ai',
            is_muted: false,
            is_disabled: false,
            character_profile_id: 'p1',
          },
          e2: {
            character_profile: { id: 'p3', name: 'Cara' },
            alias: 'Cara',
            entity_type: 'ai',
            is_muted: false,
            is_disabled: false,
            character_profile_id: 'p3',
          },
          user: {
            character_profile: { id: 'pu', name: 'You' },
            alias: 'You',
            entity_type: 'user',
            is_muted: false,
            is_disabled: false,
            character_profile_id: 'pu',
          },
        },
      },
      {
        method: 'GET',
        path: /\/api\/entities\/user\/interactions/,
        json: {
          interactions: [{ id: 'i1', participant_ids: '["user","e2"]' }],
          has_more: false,
          next_offset: null,
        },
      },
    ]);
    install(server);
    const rows = await charactersRepo.getChatPickerRows('user');
    // Bella is an unreferenced card; Aria is an unused entity; Cara is hidden
    // (the persona already chatted with e2); the persona profile "You" is
    // excluded (persona-owned). Sorted by resolved label.
    expect(rows.map(r => (r.kind === 'card' ? r.profile.name : r.entity.alias))).toEqual([
      'Aria',
      'Bella',
    ]);
  });
});

describe('character stats adapter (task 3-4)', () => {
  it('reads per-entity stats and zero-defaults an absent id', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/stats/characters',
        json: { stats: { e1: { likes: 2, chats: 3 } } },
      },
    ]);
    install(server);
    await expect(charactersRepo.getCharacterStats('e1')).resolves.toEqual({ likes: 2, chats: 3 });
    await expect(charactersRepo.getCharacterStats('missing')).resolves.toEqual({
      likes: 0,
      chats: 0,
    });
  });
});

describe('entities adapter', () => {
  it('maps the entity map with additive fields', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities',
        json: {
          e1: {
            character_profile: { id: 'p1', name: 'Aria', description: '', personality: '' },
            modules: {},
            lifecycle_config: '{}',
            alias: 'Aria',
            entity_type: 'ai',
            is_muted: false,
            is_disabled: false,
            character_profile_id: 'p1',
            rag_reindex_required: false,
            created_at: '2026-10-11T10:00:00Z',
            updated_at: '2026-10-11T10:00:00Z',
            deleted_at: null,
          },
        },
      },
    ]);
    install(server);
    const entities = await entitiesRepo.getAllEntities();
    expect(entities).toHaveLength(1);
    expect(entities[0]).toMatchObject({
      id: 'e1',
      character_profile_id: 'p1',
      rag_reindex_required: 0,
    });
  });

  it('derives the module mapping from the entity config modules (task 3-4)', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/e1',
        json: {
          character_profile: { id: 'p1', name: 'Aria', description: '', personality: '' },
          modules: { backend: { id: 'b1' }, cognition: { id: '' }, vision: { id: 'v1' } },
          lifecycle_config: '{}',
          alias: 'Aria',
          entity_type: 'ai',
          is_muted: false,
          is_disabled: false,
        },
      },
    ]);
    install(server);
    const mapping = await entitiesRepo.getEntityModuleMapping('e1');
    expect(mapping).toMatchObject({
      entity_id: 'e1',
      backend_config_id: 'b1',
      cognition_config_id: null,
      vision_config_id: 'v1',
      tts_config_id: null,
    });
  });

  it('writes the full 8-slot mapping via PUT .../mappings', async () => {
    const server = createMockManagementServer([
      { method: 'PUT', path: '/api/entities/e1/mappings', json: { status: 'entity mappings updated' } },
    ]);
    install(server);
    await entitiesRepo.createOrUpdateEntityModuleMapping({
      entity_id: 'e1',
      backend_config_id: 'b1',
      cognition_config_id: '',
      imagination_config_id: null,
      movement_config_id: null,
      rag_config_id: null,
      stt_config_id: null,
      tts_config_id: null,
      vision_config_id: null,
    });
    expect(server.lastCall('PUT', '/api/entities/e1/mappings')!.body).toEqual({
      backend_config_id: 'b1',
      cognition_config_id: null,
      imagination_config_id: null,
      movement_config_id: null,
      rag_config_id: null,
      stt_config_id: null,
      tts_config_id: null,
      vision_config_id: null,
    });
  });
});

describe('providers adapter (accounts API)', () => {
  const accountRow = (over: Record<string, unknown> = {}) => ({
    id: 'acc1',
    type: 'openai',
    name: 'default',
    api_key: 'sk',
    base_url: '',
    extra: '{}',
    created_at: '2026-10-11T10:00:00Z',
    updated_at: '2026-10-11T10:00:00Z',
    deleted_at: null,
    ...over,
  });

  it('lists accounts grouped by type', async () => {
    const server = createMockManagementServer([
      { method: 'GET', path: '/api/providers', json: { providers: { openai: [accountRow()] } } },
    ]);
    install(server);
    const accounts = await providersRepo.listAccounts('openai');
    expect(accounts.map(a => a.id)).toEqual(['acc1']);
    expect(accounts[0].created_at).toBeInstanceOf(Date);
    expect(server.lastCall('GET', '/api/providers')!.query.type).toBe('openai');
  });

  it('getAccount returns null on a 404', async () => {
    const server = createMockManagementServer([
      { method: 'GET', path: /\/api\/providers\//, status: 404, json: { error: 'nf' } },
    ]);
    install(server);
    await expect(providersRepo.getAccount('missing')).resolves.toBeNull();
  });

  it('getAccount recovers the type from the merged-object response', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/providers/acc1',
        json: { provider: 'openai', config: { id: 'acc1', api_key: 'sk', model: 'gpt-4o' } },
      },
    ]);
    install(server);
    const account = await providersRepo.getAccount('acc1');
    expect(account).toMatchObject({ id: 'acc1', type: 'openai', api_key: 'sk' });
  });

  it('creates an account with {type, account} and returns the engine-minted id', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: '/api/providers',
        json: { provider: 'openai', config: { id: 'new-acc', name: 'default' } },
      },
    ]);
    install(server);
    const id = await providersRepo.createAccount('openai', { name: 'default', api_key: 'sk' });
    expect(id).toBe('new-acc');
    expect(server.lastCall('POST', '/api/providers')!.body).toEqual({
      type: 'openai',
      account: { name: 'default', api_key: 'sk' },
    });
  });

  it('updates an account with an {account} partial merge', async () => {
    const server = createMockManagementServer([
      {
        method: 'PUT',
        path: '/api/providers/acc1',
        json: { provider: 'openai', config: { id: 'acc1', name: 'renamed' } },
      },
    ]);
    install(server);
    await providersRepo.updateAccount('acc1', { name: 'renamed' });
    expect(server.lastCall('PUT', '/api/providers/acc1')!.body).toEqual({
      account: { name: 'renamed' },
    });
  });

  it('deletes an account', async () => {
    const server = createMockManagementServer([
      { method: 'DELETE', path: '/api/providers/acc1', json: { status: 'provider account deleted' } },
    ]);
    install(server);
    await expect(providersRepo.deleteAccount('acc1')).resolves.toBeUndefined();
    expect(server.lastCall('DELETE', '/api/providers/acc1')).toBeDefined();
  });

  it('surfaces the 409 referencing_configs as a ProviderInUseError', async () => {
    const server = createMockManagementServer([
      {
        method: 'DELETE',
        path: '/api/providers/acc1',
        status: 409,
        json: {
          error: 'provider_in_use',
          referencing_configs: [{ module: 'backend', name: 'b', id: 'mc1' }],
        },
      },
    ]);
    install(server);
    const err = await providersRepo.deleteAccount('acc1').catch(e => e);
    expect(err).toBeInstanceOf(providersRepo.ProviderInUseError);
    expect((err as providersRepo.ProviderInUseError).referencingConfigs).toEqual([
      { module: 'backend', name: 'b', id: 'mc1' },
    ]);
  });
});

describe('modules adapter (flat account FK + capability overlay)', () => {
  it('maps a composite read to the flat row with the account FK + overlay', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/module-configs/backend',
        json: [
          {
            id: 'b1',
            name: 'default',
            provider: 'openai',
            provider_account_id: 'acc1',
            openai: { id: 'acc1', api_key: 'sk', model: 'gpt-4o', temperature: 0.7 },
            deleted_at: null,
          },
        ],
      },
    ]);
    install(server);
    const configs = await modulesRepo.getAllBackendConfigs();
    expect(configs[0]).toMatchObject({
      id: 'b1',
      provider_account_id: 'acc1',
    });
    // The account half (id/api_key) is stripped; the overlay is the remainder.
    expect(JSON.parse(configs[0].capability_json)).toEqual({ model: 'gpt-4o', temperature: 0.7 });
  });

  it('projects the engine squashed ElevenLabs read into the app snake_case overlay', async () => {
    // Real engine composite shape: the inlined provider struct carries its
    // legacy squashed JSON tags (`voiceid`, `similarityboost`, `apikey`, …).
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/module-configs/tts',
        json: [
          {
            id: 't1',
            name: 'Voice',
            provider: 'elevenlabs',
            outputtype: 'mp3',
            wordstoreplace: '{}',
            vocalizenonverbal: true,
            elevenlabs: {
              id: 'acc-el',
              apikey: 'el-secret',
              baseurl: '',
              voiceid: '21m00Tcm4TlvDq8ikWAM',
              modelid: 'eleven_multilingual_v2',
              stability: 0.5,
              similarityboost: 0.8,
              style: 0.1,
              speakerboost: 1,
              speed: 1.2,
              output_format: 'mp3_44100_128',
              seed: 3,
            },
            deleted_at: null,
          },
        ],
      },
    ]);
    install(server);
    const configs = await modulesRepo.getAllTTSConfigs();
    expect(configs[0]).toMatchObject({
      id: 't1',
      provider: 'elevenlabs',
      provider_account_id: 'acc-el',
      output_type: 'mp3',
      vocalize_nonverbal: 1,
    });
    const overlay = JSON.parse(configs[0].capability_json);
    expect(overlay).toMatchObject({
      voice_id: '21m00Tcm4TlvDq8ikWAM',
      model_id: 'eleven_multilingual_v2',
      similarity_boost: 0.8,
      speaker_boost: 1,
    });
    expect(overlay).not.toHaveProperty('apikey');
    expect(overlay).not.toHaveProperty('voiceid');
  });

  it('writes the flat provider_account_id + capability_json body straight from the row', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: '/api/module-configs/backend',
        status: 201,
        json: { id: 'mc-new', status: 'ok' },
      },
    ]);
    install(server);
    const id = await modulesRepo.createBackendConfig({
      name: 'cfg',
      provider: 'openai',
      provider_account_id: 'acc1',
      capability_json: JSON.stringify({ model: 'gpt-4o' }),
    });
    expect(id).toBe('mc-new');
    expect(server.lastCall('POST', '/api/module-configs/backend')!.body).toEqual({
      name: 'cfg',
      provider: 'openai',
      provider_account_id: 'acc1',
      capability_json: { model: 'gpt-4o' },
    });
  });

  it('does not read the referenced account on write (6-3 removed the stash/fallback)', async () => {
    const server = createMockManagementServer([
      {
        method: 'PUT',
        path: '/api/module-configs/backend/mc1',
        json: { status: 'ok' },
      },
    ]);
    install(server);
    await modulesRepo.updateBackendConfig({
      id: 'mc1',
      name: 'cfg',
      provider: 'openai',
      provider_account_id: 'acc1',
      capability_json: '{}',
      deleted_at: null,
    });
    // No GET /api/providers/:id was issued to resolve the overlay.
    expect(server.lastCall('GET', /\/api\/providers\//)).toBeUndefined();
    expect(server.lastCall('PUT', '/api/module-configs/backend/mc1')!.body).toEqual({
      name: 'cfg',
      provider: 'openai',
      provider_account_id: 'acc1',
    });
  });

  it('maps the STT dual-slot composite read', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/module-configs/stt',
        json: [
          {
            id: 's1',
            name: 'stt',
            transcription: { provider: 'openai', openai: { id: 'tx1', model: 'whisper-1' } },
            vad: { provider: 'soulvoice', soulvoice: { id: 'vad1', model: 'silero-vad' } },
            streamrecording: {
              mainstreamtimemillis: 500,
              transitionstreamtimemillis: 250,
              maxbuffercount: 10,
            },
            deleted_at: null,
          },
        ],
      },
    ]);
    install(server);
    const configs = await modulesRepo.getAllSTTConfigs();
    expect(configs[0]).toMatchObject({
      transcription_provider_account_id: 'tx1',
      vad_provider_account_id: 'vad1',
    });
    expect(JSON.parse(configs[0].transcription_capability_json)).toEqual({ model: 'whisper-1' });
    expect(JSON.parse(configs[0].vad_capability_json)).toEqual({ model: 'silero-vad' });
  });

  it('writes the STT dual-slot flat body (overlay from the row, disabled VAD)', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: '/api/module-configs/stt',
        status: 201,
        json: { id: 's-new', status: 'ok' },
      },
    ]);
    install(server);
    await modulesRepo.createSTTConfig({
      name: 'stt',
      transcription_provider: 'openai',
      transcription_provider_account_id: 'tx1',
      transcription_capability_json: JSON.stringify({ model: 'whisper-1' }),
      vad_provider: 'disabled',
      vad_provider_account_id: null,
      vad_capability_json: '{}',
      main_stream_time_millis: 500,
      transition_stream_time_millis: 250,
      max_buffer_count: 10,
    });
    const body = server.lastCall('POST', '/api/module-configs/stt')!.body as Record<string, unknown>;
    expect(body.transcription).toEqual({
      provider: 'openai',
      provider_account_id: 'tx1',
      capability_json: { model: 'whisper-1' },
    });
    expect(body.vad).toEqual({ provider: 'disabled' });
    expect(body.streamrecording).toEqual({
      mainstreamtimemillis: 500,
      transitionstreamtimemillis: 250,
      maxbuffercount: 10,
    });
  });
});

describe('modules adapter — cognition decision slot (DM-2)', () => {
  it('maps the nested decision object into the flat decision_* fields without secrets', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/module-configs/cognition',
        json: [
          {
            id: 'c1',
            name: 'cog',
            provider: 'opencodego',
            provider_account_id: 'chat-acc',
            opencodego: { id: 'chat-acc', api_key: 'chat-key', model: 'deepseek-v4.1-flash' },
            maxcognitionevents: 10,
            generateexpressions: true,
            decision: {
              provider: 'opencodego',
              provider_account_id: 'dec-acc',
              capability_json: { model: 'jev-1.14', timeout_ms: 1500 },
              calls: { expression: true, emotion: false },
              opencodego: {
                id: 'dec-acc',
                name: 'Decision',
                api_key: 'dec-secret',
                model: 'jev-1.14',
                timeout_ms: 1500,
              },
            },
            deleted_at: null,
          },
        ],
      },
    ]);
    install(server);
    const configs = await modulesRepo.getAllCognitionConfigs();
    expect(configs[0]).toMatchObject({
      provider: 'opencodego',
      provider_account_id: 'chat-acc',
      decision_provider: 'opencodego',
      decision_provider_account_id: 'dec-acc',
    });
    expect(JSON.parse(configs[0].decision_capability_json)).toEqual({
      model: 'jev-1.14',
      timeout_ms: 1500,
    });
    expect(configs[0].decision_capability_json).not.toContain('dec-secret');
    expect(JSON.parse(configs[0].decision_calls_json)).toEqual({
      expression: true,
      emotion: false,
    });
  });

  it('maps an absent/empty decision slot to empty flat fields and "{}" calls', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/module-configs/cognition',
        json: [
          {
            id: 'c2',
            name: 'cog-off',
            provider: 'opencodego',
            provider_account_id: 'chat-acc',
            maxcognitionevents: 10,
            generateexpressions: false,
            decision: { provider: '', calls: {} },
            deleted_at: null,
          },
        ],
      },
    ]);
    install(server);
    const configs = await modulesRepo.getAllCognitionConfigs();
    expect(configs[0]).toMatchObject({
      decision_provider: '',
      decision_provider_account_id: null,
      decision_capability_json: '{}',
      decision_calls_json: '{}',
    });
  });

  it('writes the nested decision body with calls and no secrets', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: '/api/module-configs/cognition',
        status: 201,
        json: { id: 'c-new', status: 'ok' },
      },
    ]);
    install(server);
    await modulesRepo.createCognitionConfig({
      name: 'cog',
      provider: 'opencodego',
      provider_account_id: 'chat-acc',
      capability_json: JSON.stringify({ model: 'deepseek-v4.1-flash' }),
      max_cognition_events: 10,
      generate_expressions: 1,
      decision_provider: 'opencodego',
      decision_provider_account_id: 'dec-acc',
      decision_capability_json: JSON.stringify({ model: 'jev-1.14', timeout_ms: 1500 }),
      decision_calls_json: JSON.stringify({ expression: false }),
    });
    const body = server.lastCall('POST', '/api/module-configs/cognition')!.body as Record<string, any>;
    expect(body.decision).toEqual({
      provider: 'opencodego',
      provider_account_id: 'dec-acc',
      capability_json: { model: 'jev-1.14', timeout_ms: 1500 },
      calls: { expression: false },
    });
    expect(JSON.stringify(body)).not.toContain('api_key');
  });

  it('writes OpenRouter with a model and OpenAI Compatible with an empty model (DM-2b)', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: '/api/module-configs/cognition',
        status: 201,
        json: { id: 'c-new', status: 'ok' },
      },
    ]);
    install(server);
    await modulesRepo.createCognitionConfig({
      name: 'cog-router',
      provider: 'opencodego',
      provider_account_id: 'chat-acc',
      capability_json: '{}',
      max_cognition_events: 10,
      generate_expressions: 0,
      decision_provider: 'openrouter',
      decision_provider_account_id: 'or-acc',
      decision_capability_json: JSON.stringify({ model: 'cloudflare/clef-flash' }),
      decision_calls_json: '{}',
    });
    await modulesRepo.createCognitionConfig({
      name: 'cog-local',
      provider: 'opencodego',
      provider_account_id: 'chat-acc',
      capability_json: '{}',
      max_cognition_events: 10,
      generate_expressions: 0,
      decision_provider: 'openaicompatible',
      decision_provider_account_id: 'local-acc',
      decision_capability_json: JSON.stringify({ model: '' }),
      decision_calls_json: '{}',
    });
    const calls = server.calls.filter(
      (c) => c.method === 'POST' && c.path === '/api/module-configs/cognition',
    );
    expect(calls).toHaveLength(2);
    expect((calls[0].body as Record<string, any>).decision).toEqual({
      provider: 'openrouter',
      provider_account_id: 'or-acc',
      capability_json: { model: 'cloudflare/clef-flash' },
      calls: { expression: true },
    });
    expect((calls[1].body as Record<string, any>).decision).toEqual({
      provider: 'openaicompatible',
      provider_account_id: 'local-acc',
      capability_json: { model: '' },
      calls: { expression: true },
    });
  });

  it('defaults an untouched call switch to expression true when the slot is configured', async () => {
    const server = createMockManagementServer([
      {
        method: 'PUT',
        path: '/api/module-configs/cognition/c1',
        json: { status: 'ok' },
      },
    ]);
    install(server);
    await modulesRepo.updateCognitionConfig({
      id: 'c1',
      name: 'cog',
      provider: 'opencodego',
      provider_account_id: 'chat-acc',
      capability_json: '{}',
      max_cognition_events: 10,
      generate_expressions: 0,
      decision_provider: 'opencodego',
      decision_provider_account_id: 'dec-acc',
      decision_capability_json: JSON.stringify({ model: 'jev-1.14' }),
      decision_calls_json: '{}',
      deleted_at: null,
    });
    const body = server.lastCall('PUT', '/api/module-configs/cognition/c1')!.body as Record<string, any>;
    expect(body.decision).toEqual({
      provider: 'opencodego',
      provider_account_id: 'dec-acc',
      capability_json: { model: 'jev-1.14' },
      calls: { expression: true },
    });
  });

  it('omits the decision object for an empty or disabled slot', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: '/api/module-configs/cognition',
        status: 201,
        json: { id: 'c-new', status: 'ok' },
      },
    ]);
    install(server);
    for (const decisionProvider of ['', 'disabled']) {
      await modulesRepo.createCognitionConfig({
        name: 'cog',
        provider: 'opencodego',
        provider_account_id: 'chat-acc',
        capability_json: '{}',
        max_cognition_events: 10,
        generate_expressions: 0,
        decision_provider: decisionProvider,
        decision_provider_account_id: null,
        decision_capability_json: '{}',
        decision_calls_json: '{}',
      });
    }
    const calls = server.calls.filter(
      (c) => c.method === 'POST' && c.path === '/api/module-configs/cognition',
    );
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.body).not.toHaveProperty('decision');
    }
  });

  it('maps the four call flags flat ↔ nested with the right values (DM-2d)', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/module-configs/cognition',
        json: [
          {
            id: 'c-legacy',
            name: 'cog-legacy',
            provider: 'opencodego',
            provider_account_id: 'chat-acc',
            maxcognitionevents: 10,
            generateexpressions: true,
            decision: {
              provider: 'opencodego',
              provider_account_id: 'dec-acc',
              capability_json: { model: 'jev-1.14' },
              calls: { expression: true },
            },
            deleted_at: null,
          },
        ],
      },
      {
        method: 'POST',
        path: '/api/module-configs/cognition',
        status: 201,
        json: { id: 'c-new', status: 'ok' },
      },
    ]);
    install(server);
    // A body saved before DM-2d (only expression) reads as only expression;
    // the screen applies the three off defaults and saves all four flags.
    const legacy = (await modulesRepo.getAllCognitionConfigs())[0];
    expect(JSON.parse(legacy.decision_calls_json)).toEqual({ expression: true });

    await modulesRepo.createCognitionConfig({
      name: 'cog-four',
      provider: 'opencodego',
      provider_account_id: 'chat-acc',
      capability_json: '{}',
      max_cognition_events: 10,
      generate_expressions: 0,
      decision_provider: 'opencodego',
      decision_provider_account_id: 'dec-acc',
      decision_capability_json: JSON.stringify({ model: 'jev-1.14' }),
      decision_calls_json: JSON.stringify({
        expression: false,
        emotion: true,
        recon: false,
        outreach: true,
      }),
    });
    const body = server.lastCall('POST', '/api/module-configs/cognition')!.body as Record<string, any>;
    expect(body.decision.calls).toEqual({
      expression: false,
      emotion: true,
      recon: false,
      outreach: true,
    });
  });
});

describe('providers adapter — decision account in use (DM-2)', () => {
  it('counts a flat decision_provider_account_id reference', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/module-configs/cognition',
        json: [
          {
            id: 'c1',
            name: 'cog',
            provider: 'opencodego',
            provider_account_id: 'chat-acc',
            decision_provider: 'opencodego',
            decision_provider_account_id: 'dec-acc',
          },
        ],
      },
    ]);
    install(server);
    await expect(providersRepo.isAccountInUse('dec-acc')).resolves.toBe(true);
    await expect(providersRepo.isAccountInUse('someone-else')).resolves.toBe(false);
  });

  it('counts a nested decision provider block reference', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/module-configs/cognition',
        json: [
          {
            id: 'c1',
            name: 'cog',
            provider: 'opencodego',
            provider_account_id: 'chat-acc',
            decision: { provider: 'opencodego', opencodego: { id: 'dec-nested' } },
          },
        ],
      },
    ]);
    install(server);
    await expect(providersRepo.isAccountInUse('dec-nested')).resolves.toBe(true);
  });
});

describe('userEntities adapter', () => {
  it('derives personas from user-type entities', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities',
        json: {
          user: {
            character_profile: { id: 'p1', name: 'You', description: 'me', personality: 'kind' },
            modules: {},
            lifecycle_config: '{}',
            alias: 'You',
            entity_type: 'user',
            is_muted: false,
            is_disabled: false,
            character_profile_id: 'p1',
          },
          e1: {
            character_profile: { id: 'p2', name: 'Aria', description: '', personality: '' },
            modules: {},
            lifecycle_config: '{}',
            alias: 'Aria',
            entity_type: 'ai',
            is_muted: false,
            is_disabled: false,
            character_profile_id: 'p2',
          },
        },
      },
      { method: 'GET', path: '/api/character-profiles/p1/images', json: [] },
    ]);
    install(server);
    const personas = await userEntitiesRepo.getUserEntities();
    expect(personas.map(p => p.id)).toEqual(['user']);
    expect(personas[0]).toMatchObject({ name: 'You', description: 'me', personality: 'kind' });
  });
});

describe('emoji_actions adapter', () => {
  it('keys actions by emoji native', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /emoji-actions/,
        json: {
          emoji_actions: [
            {
              id: 'a1',
              entity_id: 'e1',
              emoji_native: '❤️',
              auto_generated: false,
              is_default: true,
              deleted_at: null,
              created_at: '2026-10-11T10:00:00Z',
              updated_at: '2026-10-11T10:00:00Z',
            },
          ],
        },
      },
    ]);
    install(server);
    const map = await emojiRepo.getEmojiActionsForEntity('e1');
    expect(map.get('❤️')?.isDefault).toBe(true);
    expect(await emojiRepo.countEmojiActions('e1')).toBe(1);
  });
});

describe('emotion_state adapter', () => {
  it('returns null when the engine has no live state', async () => {
    const server = createMockManagementServer([
      { method: 'GET', path: /emotion/, json: { emotion_state: null, emotion_derived: null } },
    ]);
    install(server);
    await expect(emotionRepo.getEmotionState('e1')).resolves.toBeNull();
    await expect(emotionRepo.getEmotionSnapshot('e1')).resolves.toEqual({
      state: null,
      derived: null,
    });
  });

  it('reads the state + derived view in ONE request', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /emotion/,
        json: {
          emotion_state: { entity_id: 'e1', joy_intensity: 9.4, last_update: '2026-11-17T14:32:00Z' },
          emotion_derived: {
            dominant_emotion: 'joy',
            dominant_intensity: 9.4,
            intensity_label: 'overwhelming',
            intensity_labels: { joy: 'overwhelming', sadness: 'neutral' },
            active_dyads: [
              {
                keyword: 'affection',
                type: 'primary',
                source_emotions: ['joy', 'trust'],
                source_intensities: [9.4, 6.2],
                combined_intensity: 15.6,
                description: 'a warm sense of affection blooms in your heart',
              },
            ],
            top_emotions: [{ emotion: 'joy', intensity: 9.4, label: 'overwhelming' }],
          },
        },
      },
    ]);
    install(server);
    const snapshot = await emotionRepo.getEmotionSnapshot('e1');
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0].path).toBe('/api/entities/e1/emotion');
    expect(snapshot.state?.joy_intensity).toBe(9.4);
    expect(snapshot.state?.last_update).toBeInstanceOf(Date);
    expect(snapshot.derived?.dominantEmotion).toBe('joy');
    expect(snapshot.derived?.intensityLabel).toBe('overwhelming');
    expect(snapshot.derived?.activeDyads[0].combinedIntensity).toBe(15.6);
    expect(snapshot.derived?.topEmotions).toHaveLength(1);
  });

  it('getEmotionState stays a thin vector-only wrapper (one request)', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /emotion/,
        json: {
          emotion_state: { entity_id: 'e1', joy_intensity: 2.5 },
          emotion_derived: { dominant_emotion: 'joy', dominant_intensity: 2.5 },
        },
      },
    ]);
    install(server);
    const state = await emotionRepo.getEmotionState('e1');
    expect(state?.joy_intensity).toBe(2.5);
    expect(server.calls).toHaveLength(1);
  });

  it('degrades derived to null when an older engine omits emotion_derived', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /emotion/,
        json: { emotion_state: { entity_id: 'e1', joy_intensity: 1.2 } },
      },
    ]);
    install(server);
    const snapshot = await emotionRepo.getEmotionSnapshot('e1');
    expect(snapshot.state?.joy_intensity).toBe(1.2);
    expect(snapshot.derived).toBeNull();
  });
});

describe('memories adapter', () => {
  it('walks pages until exhausted', async () => {
    let call = 0;
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: /memories/,
        respond: () => {
          call += 1;
          if (call === 1) {
            return {
              json: {
                memories: [
                  {
                    id: 'mem1',
                    entity_id: 'e1',
                    compaction_level: 1,
                    content: 'a',
                    emotional_state_bits: 0,
                    created_at: '2026-10-11T10:00:00Z',
                    updated_at: '2026-10-11T10:00:00Z',
                    deleted_at: null,
                  },
                ],
                has_more: true,
                next_offset: 200,
              },
            };
          }
          return {
            json: {
              memories: [
                {
                  id: 'mem2',
                  entity_id: 'e1',
                  compaction_level: 1,
                  content: 'b',
                  emotional_state_bits: 0,
                  created_at: '2026-10-11T11:00:00Z',
                  updated_at: '2026-10-11T11:00:00Z',
                  deleted_at: null,
                },
              ],
              has_more: false,
              next_offset: null,
            },
          };
        },
      },
    ]);
    install(server);
    const mems = await memoriesRepo.getMemoriesForEntity('e1');
    expect(mems.map(m => m.id)).toEqual(['mem1', 'mem2']);
  });
});

describe('ragCollections adapter (tts-voice-ux Phase 6)', () => {
  const collection = {
    name: 'lore',
    documentCount: 2,
    lastUpdated: '2026-11-16T09:00:00Z',
    embeddingDim: 1536,
  };
  const document = {
    id: 'doc-1',
    content: 'The lighthouse keeper watches the harbor.',
    metadata: { source: 'manual' },
    archetype: 'character',
    category: 'bio',
    name: 'The lighthouse keeper',
    createdAt: '2026-11-16T09:00:00Z',
  };

  it('lists collections (empty when the engine sends none)', async () => {
    const server = createMockManagementServer([
      { method: 'GET', path: '/api/entities/e1/rag/collections', json: { collections: [collection] } },
    ]);
    install(server);
    const list = await ragRepo.listRagCollections('e1');
    expect(list.map(c => c.name)).toEqual(['lore']);
    expect(list[0].documentCount).toBe(2);

    const emptyServer = createMockManagementServer([
      { method: 'GET', path: '/api/entities/e1/rag/collections', json: {} },
    ]);
    install(emptyServer);
    await expect(ragRepo.listRagCollections('e1')).resolves.toEqual([]);
  });

  it('reads collection info + stats', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/e1/rag/collections/lore',
        json: {
          info: collection,
          stats: {
            name: 'lore',
            totalDocuments: 2,
            archetypeBreakdown: { character: 1 },
            categoryBreakdown: { character: { bio: 1 } },
            nameBreakdown: {},
            embeddingDimension: 1536,
            lastUpdated: '2026-11-16T09:00:00Z',
          },
        },
      },
    ]);
    install(server);
    const { info, stats } = await ragRepo.getRagCollection('e1', 'lore');
    expect(info?.embeddingDim).toBe(1536);
    expect(stats?.archetypeBreakdown).toEqual({ character: 1 });
  });

  it('lists documents, forwarding only non-empty filters', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/e1/rag/collections/lore/documents',
        json: { documents: [document], total: 1 },
      },
    ]);
    install(server);
    const docs = await ragRepo.getRagDocuments('e1', 'lore', {
      archetype: 'character',
      category: '',
    });
    expect(docs.map(d => d.id)).toEqual(['doc-1']);
    expect(server.lastCall('GET', /\/rag\/collections\/lore\/documents/)!.query).toEqual({
      archetype: 'character',
    });
  });

  it('reads one document and the grouped view', async () => {
    const server = createMockManagementServer([
      {
        method: 'GET',
        path: '/api/entities/e1/rag/collections/lore/documents/doc-1',
        json: { ...document, embedding: [0.1, 0.2] },
      },
      {
        method: 'GET',
        path: '/api/entities/e1/rag/collections/lore/groups',
        json: { collectionName: 'lore', groups: {}, totalDocuments: 0, supported: true },
      },
    ]);
    install(server);
    const detail = await ragRepo.getRagDocument('e1', 'lore', 'doc-1');
    expect(detail.embedding).toEqual([0.1, 0.2]);
    const groups = await ragRepo.getRagCollectionGroups('e1', 'lore');
    expect(groups.collectionName).toBe('lore');
  });

  it('sends a trimmed test query with a default limit of 5', async () => {
    const server = createMockManagementServer([
      {
        method: 'POST',
        path: '/api/entities/e1/rag/collections/lore/test-query',
        json: { query: 'who keeps the lighthouse?', results: [] },
      },
    ]);
    install(server);
    await ragRepo.testRagQuery('e1', 'lore', '  who keeps the lighthouse?  ');
    const call = server.lastCall('POST', '/api/entities/e1/rag/collections/lore/test-query')!;
    expect(call.body).toEqual({ query: 'who keeps the lighthouse?', limit: 5 });
  });

  it('never sends an empty test query', async () => {
    const server = createMockManagementServer([]);
    install(server);
    await expect(ragRepo.testRagQuery('e1', 'lore', '   ')).rejects.toThrow(
      'RAG test query must not be empty',
    );
    expect(server.calls).toHaveLength(0);
  });
});
