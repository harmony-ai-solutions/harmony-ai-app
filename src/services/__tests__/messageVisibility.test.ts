/**
 * D359 held-reply visibility helper: hidden until the local started marker
 * fires; the launch-scoped marker reset makes the engine data authoritative
 * after an app restart.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  filterVisibleConversationMessages,
  isMessageHiddenFromUser,
} from '../messageVisibility';
import {
  markPlaybackStarted,
  rememberHeldPlaybackIds,
  resetPlaybackTrackingForTests,
} from '../playbackTrackingStore';

const storage = new Map<string, string>();

function message(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    sender_entity_id: 'char-entity',
    playback_state: null as 'held' | 'cut' | 'unheard' | null,
    ...over,
  };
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

describe('messageVisibility (D359 held replies)', () => {
  it('hides a partner held reply and keeps every other message visible', () => {
    const held = message('held', { playback_state: 'held' });
    const cut = message('cut', { playback_state: 'cut' });
    const text = message('text');
    const ownHeld = message('own-held', {
      sender_entity_id: 'user-entity',
      playback_state: 'held',
    });

    expect(isMessageHiddenFromUser(held, { ownEntityId: 'user-entity' })).toBe(true);
    expect(isMessageHiddenFromUser(ownHeld, { ownEntityId: 'user-entity' })).toBe(false);
    expect(isMessageHiddenFromUser(cut, { ownEntityId: 'user-entity' })).toBe(false);
    expect(isMessageHiddenFromUser(text, { ownEntityId: 'user-entity' })).toBe(false);
    expect(
      filterVisibleConversationMessages([held, text, cut], {
        ownEntityId: 'user-entity',
      }).map(m => m.id),
    ).toEqual(['text', 'cut']);
  });

  it('hides an auto-player held reply before its state reaches the data', () => {
    const notYetSynced = message('held-early', { playback_state: null });
    expect(
      isMessageHiddenFromUser(notYetSynced, {
        ownEntityId: 'user-entity',
        heldMessageIds: new Set(['held-early']),
      }),
    ).toBe(true);

    rememberHeldPlaybackIds(['held-global']);
    expect(
      isMessageHiddenFromUser(
        message('held-global', { playback_state: null }),
        { ownEntityId: 'user-entity' },
      ),
    ).toBe(true);
    expect(
      isMessageHiddenFromUser(
        { message_id: 'held-global', sender_entity_id: 'char-entity', playback_state: null },
        { ownEntityId: 'user-entity' },
      ),
    ).toBe(true);
  });

  it('shows a held reply from the moment playback starts (local started marker)', async () => {
    rememberHeldPlaybackIds(['held-play']);
    const held = message('held-play', { playback_state: 'held' });
    expect(isMessageHiddenFromUser(held, { ownEntityId: 'user-entity' })).toBe(true);
    await markPlaybackStarted('held-play');
    expect(isMessageHiddenFromUser(held, { ownEntityId: 'user-entity' })).toBe(false);
  });

  it('respects an explicit started set', () => {
    const held = message('held-set', { playback_state: 'held' });
    expect(
      isMessageHiddenFromUser(held, {
        ownEntityId: 'user-entity',
        startedMessageIds: new Set(['held-set']),
      }),
    ).toBe(false);
  });

  it('after a restart the cleared data decides (launch markers reset)', async () => {
    rememberHeldPlaybackIds(['held-launch']);
    await markPlaybackStarted('held-play');
    resetPlaybackTrackingForTests();

    // Data still held after restart → still hidden.
    expect(
      isMessageHiddenFromUser(
        message('held-play', { playback_state: 'held' }),
        { ownEntityId: 'user-entity' },
      ),
    ).toBe(true);
    // The launch-held marker is gone too; the cleared data shows the row.
    expect(
      isMessageHiddenFromUser(
        message('held-launch', { playback_state: null }),
        { ownEntityId: 'user-entity' },
      ),
    ).toBe(false);
  });
});
