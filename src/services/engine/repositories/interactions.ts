/**
 * Interactions — management-API-backed repository adapter (task 3-2).
 *
 * Backed by the 3-1b read endpoint
 * `GET /api/entities/:id/interactions` (+ the chat-list / messages
 * endpoints for the derived reads). Implements the *read* surface of the
 * existing `src/database/repositories/interactions.ts` interface; write paths
 * have no management endpoint yet and throw {@link EngineApiUnsupportedError}.
 */

import type { ConversationMessage, Interaction } from '../../../database/models';
import { engineApiClient } from '../EngineApiClient';
import type {
  ChatListRowDto,
  GlobalChatListResponseDto,
  GlobalChatListRowDto,
  InteractionDto,
} from '../EngineApiClient';
import { mapConversationMessage, mapInteraction } from '../engineApiMappers';
import { EngineApiError, EngineApiUnsupportedError } from '../EngineApiClient';
import {
  filterVisibleConversationMessages,
  isMessageHiddenFromUser,
} from '../../messageVisibility';

/** One row of the paginated phone-conversation list (re-homed from the SQLite repo). */
export interface PhoneConversationPageRow {
  interactionId: string;
  interactionScope: string;
  participantKey: string;
  participantIds: string;
  /**
   * Pre-hydrated fields straight off the engine's chat-list row
   * (`GET /api/entities/chat-list`). The screen uses them as-is instead of
   * re-fetching the last message / profile / settings per conversation; they
   * stay OPTIONAL so callers that build rows by hand (tests) still work.
   */
  lastMessage?: ConversationMessage | null;
  lastMessageAt?: string | null;
  unreadCount?: number;
  pinned?: boolean;
  archived?: boolean;
  replyMode?: 'realistic' | 'instant';
  /**
   * GLOBAL inbox extras (`GET /api/entities/chat-list`, task 02-1). The
   * route fills them so the inbox can name/badge a row without another
   * request.
   *
   * `entityId` is the AI companion that owns the thread (NOT the persona the
   * list is pivoted on), `partnerEntityId` is the other side of a 1:1 thread.
   */
  entityId?: string;
  partnerEntityId?: string;
  partnerDisplayName?: string;
  partnerProfileId?: string;
  /** Companion's `entities.is_muted` / `entities.is_disabled`. */
  muted?: boolean;
  entityDisabled?: boolean;
  lastActivityAt?: string | null;
}

/** One global-inbox page: active rows plus the bounded archived array. */
export interface GlobalInboxPage {
  rows: PhoneConversationPageRow[];
  archived: PhoneConversationPageRow[];
  hasMore: boolean;
  nextOffset: number | null;
}

/**
 * Derive the interaction scope from the number of participants:
 * 0/1 → "world", 2 → "private", 3+ → "group" (engine contract).
 */
export function deriveScopeFromParticipants(participantIds: string[]): string {
  const count = participantIds.length;
  if (count <= 1) return 'world';
  if (count === 2) return 'private';
  return 'group';
}

/**
 * Derive the participant key (engine contract): private → sorted own+partner
 * pair; group → sorted full set; world → "".
 */
export function deriveParticipantKey(
  participantIds: string[],
  entityId: string,
  scope: string,
): string {
  const count = participantIds.length;
  if (count <= 1) return '';
  if (scope === 'private' || count === 2) {
    const partner = participantIds.find(id => id !== entityId);
    if (!partner) return '';
    return entityId < partner ? `${entityId}+${partner}` : `${partner}+${entityId}`;
  }
  return [...participantIds].sort().join('+');
}

/** Find an interaction by id across every entity's interaction list. */
export async function getInteractionById(id: string): Promise<Interaction | null> {
  const entities = await engineApiClient.listEntities();
  for (const entityId of Object.keys(entities)) {
    const rows = await listInteractions(entityId, { limit: 200 });
    const match = rows.find(r => r.id === id);
    if (match) return mapInteraction(match);
  }
  return null;
}

/** Derive the sorted-pair participant key (mirrors the app/engine convention). */
function pairKey(a: string, b: string): string {
  return a < b ? `${a}+${b}` : `${b}+${a}`;
}

async function listInteractions(
  entityId: string,
  filters: Parameters<typeof engineApiClient.entityInteractions>[1],
): Promise<InteractionDto[]> {
  const res = await engineApiClient.entityInteractions(entityId, filters);
  return res.interactions ?? [];
}

export async function getRecentPhoneInteractions(
  entity_id: string,
  limit: number = 50,
): Promise<Interaction[]> {
  const rows = await listInteractions(entity_id, { presence_type: 'phone', limit });
  return rows.map(mapInteraction);
}

export async function getActiveInteractionsByEntity(
  entity_id: string,
): Promise<Interaction[]> {
  const rows = await listInteractions(entity_id, { status: 'active', limit: 200 });
  return rows.map(mapInteraction);
}

export async function getInteractionByParticipantKey(
  entity_id: string,
  participant_key: string,
): Promise<Interaction | null> {
  const rows = await listInteractions(entity_id, {
    participant_key,
    status: 'active',
    limit: 1,
  });
  return rows.length > 0 ? mapInteraction(rows[0]) : null;
}

/**
 * Map one engine chat-list row onto the shape the screen consumes.
 */
function mapChatListRow(row: ChatListRowDto): PhoneConversationPageRow {
  return {
    interactionId: row.interaction_id,
    interactionScope: row.interaction_scope,
    participantKey: row.participant_key,
    participantIds: row.participant_ids,
    lastMessage: row.last_message ? mapConversationMessage(row.last_message) : null,
    lastMessageAt: row.last_message_at ?? null,
    unreadCount: row.unread_count ?? 0,
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    replyMode: row.reply_mode === 'instant' ? 'instant' : 'realistic',
  };
}

/** Same mapping plus the global-inbox companion metadata (task 02-1). */
function mapGlobalChatListRow(row: GlobalChatListRowDto): PhoneConversationPageRow {
  return {
    ...mapChatListRow(row),
    entityId: row.entity_id || undefined,
    partnerEntityId: row.partner_entity_id || undefined,
    partnerDisplayName: row.partner_display_name || undefined,
    partnerProfileId: row.partner_profile_id || undefined,
    muted: typeof row.muted === 'boolean' ? row.muted : undefined,
    entityDisabled: typeof row.entity_disabled === 'boolean' ? row.entity_disabled : undefined,
    lastActivityAt: row.last_activity_at ?? null,
  };
}

const INBOX_HELD_SCAN_PAGE_SIZE = 50;
const INBOX_HELD_SCAN_MAX_PAGES = 5;

/**
 * D359: a held reply is invisible to the user, so it must not feed the chat
 * list preview or unread count. The engine inbox row only says the newest row
 * is held; when that happens we walk back just far enough to find the newest
 * visible reply and count any hidden unread held rows in that same window.
 */
async function resolveVisibleInboxRow(
  row: PhoneConversationPageRow,
  povEntityId: string | undefined,
): Promise<PhoneConversationPageRow> {
  const lastMessage = row.lastMessage;
  const lastHidden =
    !!lastMessage && isMessageHiddenFromUser(lastMessage, { ownEntityId: povEntityId });
  const rawUnread = row.unreadCount ?? 0;
  // Nothing hidden to resolve: ordinary rows stay untouched (no extra reads).
  if (!lastHidden && rawUnread <= 0) return row;

  const entityId = povEntityId || row.entityId || row.partnerEntityId || '';
  let lastVisible: ConversationMessage | null = lastHidden ? null : lastMessage ?? null;
  let hiddenUnread = 0;

  if (entityId && row.participantKey) {
    try {
      let before: string | undefined;
      let seenUnreadPartner = 0;
      for (let page = 0; page < INBOX_HELD_SCAN_MAX_PAGES; page += 1) {
        const res = await engineApiClient.entityMessages(entityId, row.participantKey, {
          limit: INBOX_HELD_SCAN_PAGE_SIZE,
          before,
        });
        const pageMessages = (res.messages ?? []).map(mapConversationMessage);
        if (pageMessages.length === 0) break;

        if (lastHidden) {
          for (let i = pageMessages.length - 1; i >= 0; i -= 1) {
            const message = pageMessages[i];
            if (!isMessageHiddenFromUser(message, { ownEntityId: entityId })) {
              lastVisible = message;
              break;
            }
          }
        }
        for (const message of pageMessages) {
          if (!message || message.deleted_at) continue;
          if (message.sender_entity_id === entityId) continue;
          if (message.is_read === false) {
            seenUnreadPartner += 1;
            if (isMessageHiddenFromUser(message, { ownEntityId: entityId })) {
              hiddenUnread += 1;
            }
          }
        }

        if (
          (!lastHidden || lastVisible) &&
          (rawUnread <= 0 || seenUnreadPartner >= rawUnread)
        ) {
          break;
        }
        if (!res.has_more || !res.next_cursor) break;
        before = res.next_cursor;
      }
    } catch {
      if (!lastHidden) return row;
      // The preview must still hide the held row even when the messages read
      // fails; fall back to the row itself for the unread adjustment.
      lastVisible = null;
      hiddenUnread = lastMessage?.is_read === false ? 1 : 0;
    }
  } else if (lastHidden) {
    hiddenUnread = lastMessage?.is_read === false ? 1 : 0;
  }

  if (!lastHidden && hiddenUnread === 0) return row;
  return {
    ...row,
    lastMessage: lastVisible,
    lastMessageAt: lastVisible ? lastVisible.created_at.toISOString() : null,
    unreadCount: Math.max(0, rawUnread - hiddenUnread),
  };
}

/**
 * One page of the GLOBAL inbox (`GET /api/entities/chat-list`, task 02-1):
 * every conversation across every companion in a single call, ordered by the
 * engine (pinned DESC, last activity DESC, deduped by participant_key) and
 * pivoted on `povEntityId` for the dedupe/unread count.
 *
 * Archived threads arrive in a SEPARATE bounded array (only when
 * `includeArchived` is set — callers should ask for it on the first page
 * only). Both arrays carry the same fully-hydrated row shape, so the screen's
 * Phase-B hydration fallbacks stay no-ops.
 *
 * Contract mismatch (a response without a `conversations` array, or a 404)
 * throws {@link EngineApiUnsupportedError} so the caller can surface a real
 * contract failure. Any other error propagates unchanged.
 *
 * `povEntityId` is the persona the inbox is pivoted on. Omit it for the
 * unpivoted companion view (every thread, `entityId` = owning companion).
 */
export async function getGlobalInboxPage(
  povEntityId: string | undefined,
  options: { limit: number; offset: number; includeArchived?: boolean },
): Promise<GlobalInboxPage> {
  let res: GlobalChatListResponseDto;
  try {
    res = await engineApiClient.globalChatList({
      povEntityId,
      limit: options.limit,
      offset: options.offset,
      includeArchived: options.includeArchived,
    });
  } catch (error) {
    if (error instanceof EngineApiUnsupportedError) throw error;
    if (error instanceof EngineApiError && error.isNotFound) {
      throw new EngineApiUnsupportedError('getGlobalInboxPage (global chat-list route absent)');
    }
    throw error;
  }

  // A 200 alone is not proof of support: a route that answers with some other
  // JSON shape is just as unusable as a 404.
  if (!Array.isArray(res?.conversations)) {
    throw new EngineApiUnsupportedError('getGlobalInboxPage (unexpected response shape)');
  }

  const rows = await Promise.all(
    res.conversations.map(row =>
      resolveVisibleInboxRow(mapGlobalChatListRow(row), povEntityId),
    ),
  );
  const archivedRows = await Promise.all(
    (res.archived ?? []).map(row =>
      resolveVisibleInboxRow({ ...mapGlobalChatListRow(row), archived: true }, povEntityId),
    ),
  );

  return {
    rows,
    archived: archivedRows,
    hasMore: Boolean(res.has_more),
    nextOffset:
      typeof res.next_offset === 'number' && Number.isFinite(res.next_offset)
        ? res.next_offset
        : null,
  };
}

export async function entityHasPhoneInteraction(
  entityId: string,
  partnerEntityId: string,
): Promise<boolean> {
  const rows = await listInteractions(entityId, {
    presence_type: 'phone',
    participant_key: pairKey(entityId, partnerEntityId),
    limit: 1,
  });
  return rows.length > 0;
}

export async function getLastInteractionMessage(
  entity_id: string,
  participant_key: string,
): Promise<ConversationMessage | null> {
  // Walk backwards only when the newest rows are hidden held replies (D359).
  let before: string | undefined;
  for (let page = 0; page < INBOX_HELD_SCAN_MAX_PAGES; page += 1) {
    const res = await engineApiClient.entityMessages(entity_id, participant_key, {
      limit: 20,
      before,
    });
    const rows = filterVisibleConversationMessages(
      (res.messages ?? []).map(mapConversationMessage),
      { ownEntityId: entity_id },
    );
    if (rows.length > 0) return rows[rows.length - 1];
    if (!res.has_more || !res.next_cursor) break;
    before = res.next_cursor;
  }
  return null;
}

export async function createInteraction(_interaction: Interaction): Promise<void> {
  throw new EngineApiUnsupportedError('createInteraction');
}

export async function updateInteraction(_interaction: Interaction): Promise<void> {
  throw new EngineApiUnsupportedError('updateInteraction');
}
