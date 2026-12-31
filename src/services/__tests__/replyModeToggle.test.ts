/**
 * Reply-mode toggle orchestration: persist first, broadcast best-effort, and
 * show success/failure honestly.
 */

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../engine/repositories/chatConversationSettings', () => ({
  setReplyMode: jest.fn(),
}));

jest.mock('../EntitySessionService', () => ({
  __esModule: true,
  default: { setReplyMode: jest.fn() },
}));

import { setReplyMode as persistReplyMode } from '../engine/repositories/chatConversationSettings';
import EntitySessionService from '../EntitySessionService';
import { applyReplyModeToggle } from '../replyModeToggle';

const mockPersist = persistReplyMode as jest.Mock;
const mockLiveSet = EntitySessionService.setReplyMode as jest.Mock;

function options(over: Record<string, unknown> = {}) {
  return {
    participantKey: 'e1+e2',
    entityId: 'user',
    interactionId: 'int-1',
    mode: 'instant' as const,
    successMessage: 'Instant replies enabled',
    failureMessage: 'Failed to update reply mode',
    showToast: jest.fn(),
    ...over,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPersist.mockResolvedValue(undefined);
  mockLiveSet.mockResolvedValue(undefined);
});

describe('applyReplyModeToggle', () => {
  it('shows success only after the stored write resolves, then broadcasts live', async () => {
    let resolvePersist!: () => void;
    mockPersist.mockReturnValueOnce(
      new Promise<void>(resolve => {
        resolvePersist = resolve;
      }),
    );
    const opts = options();

    const pending = applyReplyModeToggle(opts);
    expect(mockPersist).toHaveBeenCalledWith('e1+e2', 'user', 'instant');
    expect(mockLiveSet).not.toHaveBeenCalled();
    expect(opts.showToast).not.toHaveBeenCalled();

    resolvePersist();
    await expect(pending).resolves.toBe(true);

    expect(mockLiveSet).toHaveBeenCalledWith('int-1', 'instant');
    expect(opts.showToast).toHaveBeenCalledWith('Instant replies enabled');
  });

  it('shows the failure toast and does not broadcast when the stored write fails', async () => {
    mockPersist.mockRejectedValueOnce(new Error('offline'));
    const opts = options();

    await expect(applyReplyModeToggle(opts)).resolves.toBe(false);

    expect(opts.showToast).toHaveBeenCalledTimes(1);
    expect(opts.showToast).toHaveBeenCalledWith('Failed to update reply mode');
    expect(mockLiveSet).not.toHaveBeenCalled();
  });

  it('keeps success and the stored truth when the live broadcast fails', async () => {
    mockLiveSet.mockRejectedValueOnce(new Error('socket closed'));
    const opts = options();

    await expect(applyReplyModeToggle(opts)).resolves.toBe(true);

    expect(opts.showToast).toHaveBeenCalledWith('Instant replies enabled');
  });

  it('broadcasts the live switch with no persist flag (menu persistence path unchanged)', async () => {
    const opts = options();

    await expect(applyReplyModeToggle(opts)).resolves.toBe(true);

    expect(mockLiveSet).toHaveBeenCalledTimes(1);
    expect(mockLiveSet.mock.calls[0]).toEqual(['int-1', 'instant']);
  });
});
