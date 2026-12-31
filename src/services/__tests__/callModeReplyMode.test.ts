/**
 * Call-mode reply-mode switch: live-only instant on enter, stored restore on
 * leave, never a stored write.
 */

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../engine/repositories/chatConversationSettings', () => ({
  getReplyMode: jest.fn(),
  setReplyMode: jest.fn(),
}));

jest.mock('../EntitySessionService', () => ({
  __esModule: true,
  default: {
    getInteractionSession: jest.fn(),
    setReplyMode: jest.fn(),
  },
}));

import {
  getReplyMode as readStoredReplyMode,
  setReplyMode as writeStoredReplyMode,
} from '../engine/repositories/chatConversationSettings';
import EntitySessionService from '../EntitySessionService';
import {
  enterCallModeReplyMode,
  leaveCallModeReplyMode,
} from '../callModeReplyMode';

const mockReadStored = readStoredReplyMode as jest.Mock;
const mockWriteStored = writeStoredReplyMode as jest.Mock;
const mockGetSession = EntitySessionService.getInteractionSession as jest.Mock;
const mockSetLive = EntitySessionService.setReplyMode as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockReadStored.mockResolvedValue('realistic');
  mockSetLive.mockResolvedValue(undefined);
  mockGetSession.mockReturnValue({ replyMode: 'realistic' });
});

describe('call-mode reply mode', () => {
  it('entering call mode switches the live session to instant without writing the stored preference', async () => {
    await enterCallModeReplyMode('ix-1');

    expect(mockGetSession).toHaveBeenCalledWith('ix-1');
    expect(mockSetLive).toHaveBeenCalledWith('ix-1', 'instant', { persist: false });
    expect(mockWriteStored).not.toHaveBeenCalled();
  });

  it('keeps a session that is already instant instant (no broadcast needed)', async () => {
    mockGetSession.mockReturnValue({ replyMode: 'instant' });

    await enterCallModeReplyMode('ix-1');

    expect(mockSetLive).not.toHaveBeenCalled();
    expect(mockWriteStored).not.toHaveBeenCalled();
  });

  it('with no live session, does nothing and leaves the stored value as truth', async () => {
    mockGetSession.mockReturnValue(null);

    await enterCallModeReplyMode('ix-1');
    await leaveCallModeReplyMode('ix-1', 'e1+e2', 'user');

    expect(mockSetLive).not.toHaveBeenCalled();
    expect(mockReadStored).not.toHaveBeenCalled();
    expect(mockWriteStored).not.toHaveBeenCalled();
  });

  it('leaving call mode restores the live session to the stored preference read through the repository', async () => {
    mockGetSession.mockReturnValue({ replyMode: 'instant' });
    mockReadStored.mockResolvedValue('realistic');

    await leaveCallModeReplyMode('ix-1', 'e1+e2', 'user');

    expect(mockReadStored).toHaveBeenCalledWith('e1+e2', 'user');
    expect(mockSetLive).toHaveBeenCalledWith('ix-1', 'realistic', { persist: false });
    expect(mockWriteStored).not.toHaveBeenCalled();
  });

  it('leaving with a stored instant preference leaves an instant session instant', async () => {
    mockGetSession.mockReturnValue({ replyMode: 'instant' });
    mockReadStored.mockResolvedValue('instant');

    await leaveCallModeReplyMode('ix-1', 'e1+e2', 'user');

    expect(mockReadStored).toHaveBeenCalledWith('e1+e2', 'user');
    expect(mockSetLive).not.toHaveBeenCalled();
    expect(mockWriteStored).not.toHaveBeenCalled();
  });

  it('is best-effort: live switch and stored read failures never throw', async () => {
    mockSetLive.mockRejectedValueOnce(new Error('socket closed'));
    await expect(enterCallModeReplyMode('ix-1')).resolves.toBeUndefined();

    mockGetSession.mockReturnValue({ replyMode: 'instant' });
    mockReadStored.mockRejectedValueOnce(new Error('engine offline'));
    await expect(
      leaveCallModeReplyMode('ix-1', 'e1+e2', 'user'),
    ).resolves.toBeUndefined();
  });

  it('does not apply a stale restore after call mode was re-entered', async () => {
    mockGetSession.mockReturnValue({ replyMode: 'instant' });
    mockReadStored.mockResolvedValue('realistic');

    await leaveCallModeReplyMode('ix-1', 'e1+e2', 'user', {
      shouldApply: () => false,
    });

    expect(mockReadStored).toHaveBeenCalled();
    expect(mockSetLive).not.toHaveBeenCalled();
  });
});
