/**
 * Unheard-reply trigger (realtime-stage 2-2c).
 *
 * Before the user's next message of an interaction goes out (a text, a voice
 * note, or a call phrase), report every audible reply of hers that arrived
 * from this version on, was never started, and was not already reported
 * (held / cut), bounded to the last ten by arrival. The caller awaits this
 * function before sending the user's message, so the signals reach the engine
 * first.
 */

import { indicatesAudio } from '../components/chat/ChatBubble';
import type { ConversationMessage } from '../database/models';
import { createLogger } from '../utils/logger';
import {
  getPlaybackTrackingEntries,
  markPlaybackReported,
  observeStoredMessages,
  type PlaybackTrackingEntries,
} from './playbackTrackingStore';

const log = createLogger('[PlaybackInterruptionTrigger]');

/** Maximum unheard signals emitted for one user turn (last ten by arrival). */
export const MAX_UNHEARD_REPLIES_PER_TURN = 10;

export type UnheardSignalSender = (
  interactionId: string,
  entityId: string,
  signal: 'interrupted',
  info: {
    messageId: string;
    state: 'unheard';
    playedMs: number;
  },
) => Promise<void> | void;

/**
 * Pure selection over a chronological message list. Returns up to `limit`
 * qualifying replies in arrival order (the LAST `limit`).
 */
export function selectUnheardReplies(
  messages: ConversationMessage[],
  ownEntityId: string,
  entries: PlaybackTrackingEntries,
  limit: number = MAX_UNHEARD_REPLIES_PER_TURN,
): ConversationMessage[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const eligible = messages.filter(message => {
    if (!message || !message.id || message.deleted_at) return false;
    if (!message.sender_entity_id || message.sender_entity_id === ownEntityId) return false;
    if (!indicatesAudio(message)) return false;
    const entry = entries[message.id];
    if (!entry || entry.tracked !== true) return false;
    if (entry.started === true || entry.reported === true) return false;
    // A reply already recorded by the engine as held/cut/unheard is reported.
    if (
      message.playback_state === 'held' ||
      message.playback_state === 'cut' ||
      message.playback_state === 'unheard'
    ) {
      return false;
    }
    return true;
  });
  if (eligible.length === 0) return [];
  const max = Math.max(0, Math.floor(limit));
  if (max === 0) return [];
  return eligible.slice(-max);
}

export interface ReportUnheardRepliesOptions {
  messages: ConversationMessage[];
  ownEntityId: string;
  interactionId: string;
  sendSignal: UnheardSignalSender;
  onError?: (error: unknown, message: ConversationMessage) => void;
}

/**
 * Report unheard replies for the interaction. Marks the messages tracked from
 * the sync/read path first, sends each signal in arrival order (awaited), and
 * marks each reported locally after the signal resolves.
 */
export async function reportUnheardRepliesBeforeSend(
  options: ReportUnheardRepliesOptions,
): Promise<ConversationMessage[]> {
  const { messages, ownEntityId, interactionId, sendSignal, onError } = options;
  if (!interactionId || !Array.isArray(messages) || messages.length === 0) return [];

  // Sync/read ingestion: rows arriving from this version on become tracked
  // here even if the screen's observation effect has not run yet. Older rows
  // are skipped inside the store by the persisted baseline.
  await observeStoredMessages(messages);
  const entries = await getPlaybackTrackingEntries();
  const candidates = selectUnheardReplies(messages, ownEntityId, entries);
  if (candidates.length === 0) return [];

  const reported: ConversationMessage[] = [];
  for (const message of candidates) {
    const entityId = message.sender_entity_id;
    if (!entityId) continue;
    try {
      await sendSignal(interactionId, entityId, 'interrupted', {
        messageId: message.id,
        state: 'unheard',
        playedMs: 0,
      });
      await markPlaybackReported(message.id);
      reported.push(message);
    } catch (error) {
      // Leave the local marker unreported so a later turn can retry the
      // signal; the user's message still goes out after the loop.
      onError?.(error, message);
      log.warn(`Failed to send unheard playback signal for ${message.id}:`, error);
    }
  }
  return reported;
}
