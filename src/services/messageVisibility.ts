/**
 * Message visibility filter for the user-facing conversation surfaces
 * (realtime-stage 2-2c / D359).
 *
 * A partner reply that is held (by the auto-player, before its state reaches
 * the app through sync, or by the data's `playback_state === 'held'`) belongs
 * to the character alone: it is not a bubble in the chat, not a line in the
 * call transcript, not unread, and not a chat-list preview. It becomes visible
 * once its playback starts (TTS_PLAY_HELD or the short-transition release):
 * the local tracking store records that start marker immediately, without
 * waiting for the engine sync to clear the row. After an app restart the
 * launch-scoped markers are empty and the engine data is authoritative.
 *
 * One helper for every list builder (ChatDetail chat + transcript sheet,
 * the chat list and the future call view).
 */

import {
  hasPlaybackHeldThisLaunch,
  hasPlaybackStartedThisLaunch,
} from './playbackTrackingStore';

export interface VisibleMessageLike {
  id?: string | null;
  /** Live utterance payloads name the message_id rather than id. */
  message_id?: string | null;
  sender_entity_id?: string | null;
  playback_state?: 'cut' | 'held' | 'unheard' | null;
}

export interface MessageVisibilityOptions {
  /**
   * POV entity. When supplied, only partner-sent messages can be hidden;
   * the caller's own messages are always visible.
   */
  ownEntityId?: string | null;
  /** Optional extra started ids (tests / a caller's own marker set). */
  startedMessageIds?: ReadonlySet<string>;
  /** Held replies known to the screen/auto-player (hides before data sync). */
  heldMessageIds?: ReadonlySet<string>;
}

/** True when a held partner reply must stay out of every user-facing surface. */
export function isMessageHiddenFromUser(
  message: VisibleMessageLike | null | undefined,
  options: MessageVisibilityOptions = {},
): boolean {
  if (!message) return false;
  if (options.ownEntityId && message.sender_entity_id === options.ownEntityId) {
    return false;
  }
  const id = message.id ?? message.message_id;
  // Playback start always reveals the reply (TTS_PLAY_HELD / short release).
  if (id && (options.startedMessageIds?.has(id) || hasPlaybackStartedThisLaunch(id))) {
    return false;
  }
  // The app's own hold knowledge hides it at once, whatever the data says.
  if (id && (options.heldMessageIds?.has(id) || hasPlaybackHeldThisLaunch(id))) {
    return true;
  }
  return message.playback_state === 'held';
}

/**
 * Filter a chronological message list to what the user may see. Preserves
 * order and returns the same item references for visible rows.
 */
export function filterVisibleConversationMessages<T extends VisibleMessageLike>(
  messages: readonly T[],
  options: MessageVisibilityOptions = {},
): T[] {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  return messages.filter(message => !isMessageHiddenFromUser(message, options));
}
