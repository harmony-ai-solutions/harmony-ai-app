/**
 * Call-mode microphone controls: the once-only permission request with its
 * reason and the per-chat remembered mute preference.
 */

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

const mockCheckPermission = jest.fn();
const mockRequestPermission = jest.fn();

jest.mock('../../utils/permissions', () => {
  const actual = jest.requireActual('../../utils/permissions');
  return {
    ...actual,
    checkPermission: (...args: any[]) => mockCheckPermission(...args),
    requestPermission: (...args: any[]) => mockRequestPermission(...args),
  };
});

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
  removeItem: jest.fn(() => Promise.resolve()),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CALL_MIC_PERMISSION_ASKED_KEY,
  ensureCallMicPermission,
  resetCallMicPermissionForTests,
} from '../callModeMicPermission';
import {
  CALL_MIC_MUTED_PREFIX,
  getCallMicMuted,
  getCallMicMutedSync,
  hasCallMicMutedSync,
  resetCallMicPrefsForTests,
  setCallMicMuted,
} from '../callModeMicPrefs';
import { PERMISSIONS, PermissionResult } from '../../utils/permissions';

const RATIONALE = {
  title: 'Use the microphone in calls',
  message: 'Call mode keeps the microphone open to hear your phrases.',
  buttonPositive: 'Continue',
};

describe('ensureCallMicPermission', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetCallMicPermissionForTests();
  });

  it('returns true without prompting when the microphone is already granted', async () => {
    mockCheckPermission.mockResolvedValue(true);
    await expect(ensureCallMicPermission(RATIONALE)).resolves.toBe(true);
    expect(mockRequestPermission).not.toHaveBeenCalled();
  });

  it('asks once with the rationale and does not ask again after a denial', async () => {
    mockCheckPermission.mockResolvedValue(false);
    mockRequestPermission.mockResolvedValue(PermissionResult.DENIED);

    await expect(ensureCallMicPermission(RATIONALE)).resolves.toBe(false);
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
    expect(mockRequestPermission).toHaveBeenCalledWith(
      PERMISSIONS.RECORD_AUDIO,
      RATIONALE,
    );
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      CALL_MIC_PERMISSION_ASKED_KEY,
      '1',
    );

    await expect(ensureCallMicPermission(RATIONALE)).resolves.toBe(false);
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
  });

  it('returns true when the single request is granted', async () => {
    mockCheckPermission.mockResolvedValue(false);
    mockRequestPermission.mockResolvedValue(PermissionResult.GRANTED);
    await expect(ensureCallMicPermission(RATIONALE)).resolves.toBe(true);
    expect(mockRequestPermission).toHaveBeenCalledTimes(1);
  });
});

describe('call-mode mute preference', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetCallMicPrefsForTests();
  });

  it('defaults to unmuted and remembers a value per chat', async () => {
    expect(getCallMicMutedSync('chat-a')).toBe(false);
    expect(hasCallMicMutedSync('chat-a')).toBe(false);

    await setCallMicMuted('chat-a', true);
    await expect(getCallMicMuted('chat-a')).resolves.toBe(true);
    expect(getCallMicMutedSync('chat-a')).toBe(true);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      `${CALL_MIC_MUTED_PREFIX}chat-a`,
      '1',
    );

    await setCallMicMuted('chat-b', false);
    await expect(getCallMicMuted('chat-b')).resolves.toBe(false);
    expect(getCallMicMutedSync('chat-b')).toBe(false);
    expect(getCallMicMutedSync('chat-a')).toBe(true);
  });

  it('reads a persisted mute value into the sync mirror', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('1');
    await expect(getCallMicMuted('chat-persisted')).resolves.toBe(true);
    expect(getCallMicMutedSync('chat-persisted')).toBe(true);
    expect(AsyncStorage.getItem).toHaveBeenCalledWith(
      `${CALL_MIC_MUTED_PREFIX}chat-persisted`,
    );
  });

  it('persists unmute as 0 and returns false for missing keys', async () => {
    await setCallMicMuted('chat-c', false);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      `${CALL_MIC_MUTED_PREFIX}chat-c`,
      '0',
    );
    await expect(getCallMicMuted('')).resolves.toBe(false);
  });
});
