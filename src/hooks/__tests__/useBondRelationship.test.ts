/**
 * useBondRelationship — Bond card fetch hook (phases 8-5/8-6).
 *
 * Covers: fetch on mount for a valid pair; invalid pairs never fetch; refresh
 * re-reads; failures keep the last good value and surface the error; switching
 * partner clears the previous partner's bond; refreshToken triggers a re-read.
 */

import { act, renderHook, waitFor } from '@testing-library/react-native';
import { getEntityRelationship } from '../../services/avatar/avatarService';
import type { BondRelationship } from '../../services/avatar/avatarBond';
import { useBondRelationship } from '../useBondRelationship';

jest.mock('../../services/avatar/avatarService', () => ({
  getEntityRelationship: jest.fn(),
}));

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

const mockGet = getEntityRelationship as jest.Mock;

const REL: BondRelationship = {
  entityId: 'char-1',
  partnerId: 'user-1',
  hasHistory: true,
  unlocks: ['avli-2'],
  tierBadge: 'trusted',
  meters: {
    interactionsCount: 25,
    voiceMinutes: 3,
    activeDays: 2,
    messagesCount: 80,
    trust: 2,
    affection: 1.5,
    missing: 0,
    missingElapsedDays: 0,
  },
  achievements: { appearanceUnlocks: ['avli-2'], milestones: [] },
};

describe('useBondRelationship', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue(REL);
  });

  it('fetches the relationship for a valid pair on mount', async () => {
    const { result } = await renderHook(() =>
      useBondRelationship('char-1', 'user-1'),
    );

    await waitFor(() => expect(result.current.relationship).toEqual(REL));
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith('char-1', 'user-1');
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('never fetches for an invalid pair (missing ids, same entity)', async () => {
    await renderHook(() => useBondRelationship(null, 'user-1'));
    await renderHook(() => useBondRelationship('char-1', ''));
    await renderHook(() => useBondRelationship('same', 'same'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('does not fetch when disabled', async () => {
    await renderHook(() =>
      useBondRelationship('char-1', 'user-1', { enabled: false }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('refresh() re-reads on demand', async () => {
    const { result } = await renderHook(() =>
      useBondRelationship('char-1', 'user-1'),
    );
    await waitFor(() => expect(result.current.relationship).not.toBeNull());

    await act(async () => {
      await result.current.refresh();
    });
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good value and surfaces the error when a read fails', async () => {
    const { result } = await renderHook(() =>
      useBondRelationship('char-1', 'user-1'),
    );
    await waitFor(() => expect(result.current.relationship).not.toBeNull());

    mockGet.mockRejectedValueOnce(new Error('engine down'));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.relationship).toEqual(REL);
    expect(result.current.error).toBe('engine down');
    expect(result.current.loading).toBe(false);

    mockGet.mockResolvedValueOnce({ ...REL, tierBadge: 'close' });
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.relationship?.tierBadge).toBe('close');
    expect(result.current.error).toBeNull();
  });

  it('clears the previous partner bond when the pair changes', async () => {
    const { result, rerender } = await renderHook(
      ({ partner }: { partner: string }) =>
        useBondRelationship('char-1', partner),
      { initialProps: { partner: 'user-1' } },
    );
    await waitFor(() => expect(result.current.relationship).not.toBeNull());

    let resolveNext: (value: BondRelationship) => void = () => {};
    mockGet.mockImplementationOnce(
      () =>
        new Promise<BondRelationship>(resolve => {
          resolveNext = resolve;
        }),
    );

    await act(async () => {
      await rerender({ partner: 'user-2' });
    });
    expect(result.current.relationship).toBeNull();

    await act(async () => {
      resolveNext({ ...REL, partnerId: 'user-2', tierBadge: '' });
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.relationship?.partnerId).toBe('user-2'));
  });

  it('re-reads when refreshToken changes', async () => {
    const { result, rerender } = await renderHook(
      ({ token }: { token: number }) =>
        useBondRelationship('char-1', 'user-1', { refreshToken: token }),
      { initialProps: { token: 0 } },
    );
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));

    await act(async () => {
      await rerender({ token: 1 });
    });
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    expect(result.current.relationship).not.toBeNull();
  });
});
