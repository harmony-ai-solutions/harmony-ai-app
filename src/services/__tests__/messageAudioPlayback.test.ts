/**
 * Shared message-audio path: tap and call-mode auto-play load through the same
 * role (speaker entity + drivesAvatar) and fetch bytes from the same endpoint.
 */

jest.mock('../AudioPlayer', () => ({
  __esModule: true,
  default: {
    isMessageLoaded: jest.fn(),
    loadAudioForMessage: jest.fn(),
  },
}));

jest.mock('../engine/repositories/conversation_messages', () => ({
  getConversationMessageAudioBase64: jest.fn(),
}));

import AudioPlayer from '../AudioPlayer';
import { getConversationMessageAudioBase64 } from '../engine/repositories/conversation_messages';
import {
  fetchMessageAudioBase64,
  loadMessageAudioForPlayback,
  messageAudioRole,
} from '../messageAudioPlayback';

const mockIsLoaded = AudioPlayer.isMessageLoaded as jest.Mock;
const mockLoad = AudioPlayer.loadAudioForMessage as jest.Mock;
const mockFetch = getConversationMessageAudioBase64 as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockIsLoaded.mockReturnValue(false);
  mockLoad.mockResolvedValue(undefined);
  mockFetch.mockResolvedValue('UVVJRFJBPT0=');
});

describe('messageAudioPlayback', () => {
  it('uses the speaker entity and drivesAvatar for a partner reply (auto-play path is isOwn=false)', async () => {
    expect(
      messageAudioRole(
        { sender_entity_id: 'char-entity' },
        false,
      ),
    ).toEqual({ entityId: 'char-entity', drivesAvatar: true });

    await loadMessageAudioForPlayback(
      {
        id: 'm1',
        sender_entity_id: 'char-entity',
        audio_mime_type: 'audio/wav',
      },
      'QUJDRA==',
      false,
    );

    expect(mockLoad).toHaveBeenCalledWith(
      'm1',
      'QUJDRA==',
      'audio/wav',
      { entityId: 'char-entity', drivesAvatar: true },
    );
  });

  it('never assigns drivesAvatar to a user recording', async () => {
    expect(
      messageAudioRole({ sender_entity_id: 'user-entity' }, true),
    ).toEqual({ entityId: 'user-entity', drivesAvatar: false });

    await loadMessageAudioForPlayback(
      {
        id: 'own-1',
        sender_entity_id: 'user-entity',
        audio_mime_type: 'audio/wav',
      },
      'QUJDRA==',
      true,
    );

    expect(mockLoad).toHaveBeenCalledWith(
      'own-1',
      'QUJDRA==',
      'audio/wav',
      { entityId: 'user-entity', drivesAvatar: false },
    );
  });

  it('does not reload the message already loaded in the shared player', async () => {
    mockIsLoaded.mockReturnValue(true);
    await loadMessageAudioForPlayback(
      { id: 'm1', sender_entity_id: 'char-entity' },
      'QUJDRA==',
      false,
    );
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it('fetches metadata-only audio bytes lazily and prefers inline bytes', async () => {
    expect(await fetchMessageAudioBase64({ id: 'meta', audio_data: null })).toBe(
      'UVVJRFJBPT0=',
    );
    expect(mockFetch).toHaveBeenCalledWith('meta');

    mockFetch.mockClear();
    expect(
      await fetchMessageAudioBase64({ id: 'inline', audio_data: 'QUJDRA==' }),
    ).toBe('QUJDRA==');
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
