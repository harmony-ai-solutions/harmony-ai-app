/**
 * Call-mode reply mode switching.
 *
 * Entering call mode switches the LIVE session to `instant` without writing the
 * stored preference; leaving it reads the stored preference through the engine
 * repository's read and restores the live session to it. Both halves are
 * best-effort and never block entering/leaving call mode.
 *
 * When there is no live session there is nothing to switch: the stored value is
 * the truth, and this module performs no repository read/write. A session that
 * starts later while call mode is open is switched live from the screen's
 * `session:started` path.
 */

import { getReplyMode } from './engine/repositories/chatConversationSettings';
import EntitySessionService from './EntitySessionService';
import { createLogger } from '../utils/logger';

const log = createLogger('[callModeReplyMode]');

export interface LeaveCallModeOptions {
  /** Optional guard so a fast re-entry/unmount cannot restore a stale read. */
  shouldApply?: () => boolean;
}

/** Entering call mode: best-effort live switch to instant (no stored write). */
export async function enterCallModeReplyMode(interactionId: string): Promise<void> {
  if (!interactionId) return;
  const session = EntitySessionService.getInteractionSession(interactionId);
  if (!session) {
    log.debug(
      `Call mode enter: no live session for interaction ${interactionId}; stored reply mode is the truth`,
    );
    return;
  }
  if (session.replyMode === 'instant') return;
  try {
    await EntitySessionService.setReplyMode(interactionId, 'instant', {
      persist: false,
    });
  } catch (error) {
    log.warn(`Call mode enter: failed to switch live reply mode to instant:`, error);
  }
}

/**
 * Leaving call mode: read the stored preference through the repository and
 * restore the live session to it, best-effort.
 */
export async function leaveCallModeReplyMode(
  interactionId: string,
  participantKey: string,
  entityId: string | null,
  options: LeaveCallModeOptions = {},
): Promise<void> {
  if (!interactionId) return;
  const session = EntitySessionService.getInteractionSession(interactionId);
  if (!session) {
    log.debug(
      `Call mode leave: no live session for interaction ${interactionId}; stored reply mode is the truth`,
    );
    return;
  }
  try {
    const stored = await getReplyMode(participantKey, entityId);
    if (options.shouldApply && !options.shouldApply()) return;
    const live = EntitySessionService.getInteractionSession(interactionId) ?? session;
    if (live.replyMode === stored) return;
    await EntitySessionService.setReplyMode(interactionId, stored, {
      persist: false,
    });
  } catch (error) {
    log.warn(`Call mode leave: failed to restore live reply mode:`, error);
  }
}
