/**
 * Unheard-reply trigger (realtime-stage 2-2c): selection, bound, skipping and
 * the awaited order before the next user message goes out.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ConversationMessage } from '../../database/models';
import {
  MAX_UNHEARD_REPLIES_PER_TURN,
  reportUnheardRepliesBeforeSend,
  selectUnheardReplies,
} from '../playbackInterruptionTrigger';
import {
  getPlaybackTrackingEntries,
  markPlaybackReported,
  markPlaybackStarted,
  markMessageTracked,
  resetPlaybackTrackingForTests,
  wasPlaybackReported,
} from '../playbackTrackingStore';

const storage = new Map<string, string>();

function message(id: string, over: Partial<ConversationMessage> = {}): ConversationMessage {
  const now = new Date(Date.now() + 60_000);
  return {
    id,
    entity_id: 'user-entity',
    sender_entity_id: 'char-entity',
    interaction_id: 'ix-1',
    content: `text-${id}`,
    audio_data: null,
    audio_mime_type: 'audio/wav',
    audio_duration: 1.5,
    image_data: null,
    image_mime_type: null,
    vl_model: null,
    vl_model_interpretation: null,
    emotional_state_bits: 0,
    is_recon_followup: false,
    is_edited: false,
    edit_of_message_id: null,
    reactions_json: null,
    reply_to_message_id: null,
    playback_state: null,
    played_ms: null,
    is_pinned: false,
    message_type: 'combined',
    is_read: true,
    created_at: now,
    updated_at: now,
    deleted_at: null,
    ...over,
  };
}

function markTracked(id: string) {
  return markMessageTracked(id, { force: true });
}

beforeEach(() => {
  jest.clearAllMocks();
  storage.clear();
  (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) =>
    storage.has(key) ? storage.get(key)! : null,
  );
  (AsyncStorage.setItem as jest.Mock).mockImplementation(async (key: string, value: string) => {
    storage.set(key, value);
  });
  resetPlaybackTrackingForTests();
});

describe('unheard reply trigger', () => {
  it('sends once for tracked, unstarted, unreported audible partner replies and skips the rest', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const messages = [
      message('unheard-1'),
      message('started-1'),
      message('reported-1'),
      message('held-row', { playback_state: 'held' }),
      message('cut-row', { playback_state: 'cut' }),
      message('own-1', { sender_entity_id: 'user-entity' }),
      message('text-only', { message_type: 'text', audio_mime_type: null }),
      message('old-row', { created_at: new Date(0) }),
      message('deleted-1', { deleted_at: new Date() }),
    ];
    await markTracked('unheard-1');
    await markTracked('started-1');
    await markPlaybackStarted('started-1');
    await markTracked('reported-1');
    await markPlaybackReported('reported-1');
    await markTracked('held-row');
    await markTracked('cut-row');
    await markTracked('own-1');
    await markTracked('text-only');
    await markTracked('deleted-1');

    await reportUnheardRepliesBeforeSend({
      messages,
      ownEntityId: 'user-entity',
      interactionId: 'ix-1',
      sendSignal: send,
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('ix-1', 'char-entity', 'interrupted', {
      messageId: 'unheard-1',
      state: 'unheard',
      playedMs: 0,
    });
    expect(await wasPlaybackReported('unheard-1')).toBe(true);

    // Already reported locally: a second turn sends nothing for it.
    send.mockClear();
    await reportUnheardRepliesBeforeSend({
      messages,
      ownEntityId: 'user-entity',
      interactionId: 'ix-1',
      sendSignal: send,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('bounds the trigger to the last ten qualifying replies by arrival', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const messages = Array.from({ length: 12 }, (_, index) => message(`m-${index + 1}`));
    for (let index = 1; index <= 12; index += 1) {
      await markTracked(`m-${index}`);
    }

    await reportUnheardRepliesBeforeSend({
      messages,
      ownEntityId: 'user-entity',
      interactionId: 'ix-1',
      sendSignal: send,
    });

    expect(send).toHaveBeenCalledTimes(MAX_UNHEARD_REPLIES_PER_TURN);
    expect(send.mock.calls.map(call => call[3].messageId)).toEqual([
      'm-3',
      'm-4',
      'm-5',
      'm-6',
      'm-7',
      'm-8',
      'm-9',
      'm-10',
      'm-11',
      'm-12',
    ]);
  });

  it('awaits every signal before the caller sends the user message', async () => {
    const events: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const send = jest.fn(async () => {
      events.push('signal');
      await gate;
    });
    await markTracked('m-order');
    const messages = [message('m-order')];

    const reportPromise = reportUnheardRepliesBeforeSend({
      messages,
      ownEntityId: 'user-entity',
      interactionId: 'ix-1',
      sendSignal: send,
    }).then(() => {
      events.push('message');
    });

    for (let i = 0; i < 20 && events.length === 0; i += 1) {
      await Promise.resolve();
    }
    expect(events).toEqual(['signal']);

    release();
    await reportPromise;
    expect(events).toEqual(['signal', 'message']);
  });

  it('does not track older rows from the sync path and never reports them', async () => {
    const send = jest.fn().mockResolvedValue(undefined);
    const oldMessage = message('old-sync', { created_at: new Date(0) });
    await reportUnheardRepliesBeforeSend({
      messages: [oldMessage],
      ownEntityId: 'user-entity',
      interactionId: 'ix-1',
      sendSignal: send,
    });
    expect(send).not.toHaveBeenCalled();
    expect((await getPlaybackTrackingEntries())['old-sync']).toBeUndefined();
  });

  it('selectUnheardReplies returns only eligible replies', async () => {
    await markTracked('eligible');
    const entries = await getPlaybackTrackingEntries();
    expect(
      selectUnheardReplies(
        [message('eligible'), message('unheard-untracked')],
        'user-entity',
        entries,
      ).map(item => item.id),
    ).toEqual(['eligible']);
  });
});
