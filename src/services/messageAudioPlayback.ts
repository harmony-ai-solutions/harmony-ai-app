/**
 * Shared chat-message audio loading path.
 *
 * The chat bubble's tap and call-mode auto-play both go through this module so
 * they fetch/load the same bytes with the same avatar role: the SPEAKER's entity
 * (`sender_entity_id`, not the viewer's `entity_id`) and `drivesAvatar: !isOwn`.
 */

import AudioPlayer from './AudioPlayer';
import { getConversationMessageAudioBase64 } from './engine/repositories/conversation_messages';

export interface PlayableMessage {
  id: string;
  sender_entity_id: string;
  audio_data?: string | null;
  audio_mime_type?: string | null;
}

/** Avatar role handed to the shared player for one message. */
export function messageAudioRole(
  message: Pick<PlayableMessage, 'sender_entity_id'>,
  isOwn: boolean,
): { entityId: string; drivesAvatar: boolean } {
  return {
    entityId: message.sender_entity_id,
    drivesAvatar: !isOwn,
  };
}

/**
 * Load (if not already the current track) and leave ready to resume. The tap
 * path calls this with the user's `isOwn`; call-mode auto-play calls it with
 * `false` because it only plays the partner's replies.
 */
export async function loadMessageAudioForPlayback(
  message: PlayableMessage,
  base64Audio: string,
  isOwn: boolean,
): Promise<void> {
  if (AudioPlayer.isMessageLoaded(message.id)) return;
  await AudioPlayer.loadAudioForMessage(
    message.id,
    base64Audio,
    message.audio_mime_type || 'audio/wav',
    messageAudioRole(message, isOwn),
  );
}

/** Fetch the audio bytes for a metadata-only row (or reuse inline bytes). */
export async function fetchMessageAudioBase64(
  message: Pick<PlayableMessage, 'id' | 'audio_data'>,
): Promise<string | null> {
  if (message.audio_data) return message.audio_data;
  const bytes = await getConversationMessageAudioBase64(message.id);
  return bytes || null;
}
