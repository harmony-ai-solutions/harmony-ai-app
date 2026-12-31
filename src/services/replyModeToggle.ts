/**
 * Persist a reply-mode toggle first, then best-effort broadcast it to a live
 * session.
 *
 * The engine chat-settings PUT is the stored truth read by the next session
 * init; the WS `SET_REPLY_MODE` broadcast only updates an already-active
 * session. The success toast is emitted only after the stored write succeeds;
 * a failed write shows the failure toast instead.
 */

import type { ChatReplyMode } from './ChatPreferencesService';
import { setReplyMode } from './engine/repositories/chatConversationSettings';
import EntitySessionService from './EntitySessionService';
import { createLogger } from '../utils/logger';

const log = createLogger('[replyModeToggle]');

export interface ReplyModeToggleOptions {
  participantKey: string;
  /** POV entity id (the persona the chat is viewed as). */
  entityId: string | null;
  interactionId: string;
  mode: ChatReplyMode;
  successMessage: string;
  failureMessage: string;
  showToast: (message: string) => void;
}

export async function applyReplyModeToggle(options: ReplyModeToggleOptions): Promise<boolean> {
  const {
    participantKey,
    entityId,
    interactionId,
    mode,
    successMessage,
    failureMessage,
    showToast,
  } = options;

  try {
    await setReplyMode(participantKey, entityId, mode);
  } catch (error) {
    log.error('Failed to persist reply mode:', error);
    showToast(failureMessage);
    return false;
  }

  try {
    // No-op (logs a warning) when no session matches — safe best-effort.
    await EntitySessionService.setReplyMode(interactionId, mode);
  } catch (error) {
    log.warn('Failed to broadcast reply mode to live session:', error);
  }

  showToast(successMessage);
  return true;
}
