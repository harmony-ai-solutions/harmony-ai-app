/**
 * ProfileExtrasService tests — cloud-canonical (09.3).
 *
 * As of 09.3 the service reads `GET /v1/auth/me` and writes through
 * `PATCH /v1/auth/me` + the avatar endpoints. AsyncStorage is now a ONE-SHOT
 * promotion source (a legacy per-device row migrated up once, then discarded),
 * not a store — so the tests below assert against a mocked AuthService and the
 * dispatch of writes to the right endpoint.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import AuthService from '../../auth/AuthService';
import ProfileExtrasService from '../ProfileExtrasService';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../../auth/AuthService', () => ({
  __esModule: true,
  default: {
    getProfile: jest.fn(),
    updateProfile: jest.fn(),
    uploadAvatar: jest.fn(),
    removeAvatar: jest.fn(),
  },
}));

const auth = AuthService as unknown as {
  getProfile: jest.Mock;
  updateProfile: jest.Mock;
  uploadAvatar: jest.Mock;
  removeAvatar: jest.Mock;
};

function cloudProfile(fields: {
  username?: string;
  bio?: string;
  avatar_url?: string;
}) {
  return {
    id: 'user-1',
    email: 'a@b.c',
    display_name: 'Sky',
    email_verified: true,
    created_at: '2026-01-01T00:00:00Z',
    ...fields,
  };
}

describe('ProfileExtrasService (cloud-canonical)', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
    auth.getProfile.mockResolvedValue(cloudProfile({}));
    auth.updateProfile.mockResolvedValue(cloudProfile({}));
    auth.uploadAvatar.mockResolvedValue('https://cdn/avatar.png');
    auth.removeAvatar.mockResolvedValue(undefined);
  });

  it('reads username/bio/avatar from the cloud profile', async () => {
    auth.getProfile.mockResolvedValue(
      cloudProfile({
        username: 'skyfarer',
        bio: 'Moonlit oracle.',
        avatar_url: 'https://cdn/a.png',
      }),
    );
    // A populated cloud profile means nothing to promote, so the returned shape
    // is exactly the cloud values.
    await expect(ProfileExtrasService.getExtras('user-1')).resolves.toEqual({
      username: 'skyfarer',
      bio: 'Moonlit oracle.',
      avatarUrl: 'https://cdn/a.png',
    });
  });

  it('returns the empty shape when the cloud read fails (no fabrication)', async () => {
    auth.getProfile.mockRejectedValue(new Error('network'));
    await expect(ProfileExtrasService.getExtras('user-1')).resolves.toEqual({
      username: '',
      bio: '',
      avatarUrl: null,
    });
  });

  it('promotes a legacy local row ONCE when the cloud fields are all empty', async () => {
    await AsyncStorage.setItem(
      '@soulbits_profile/user-1',
      JSON.stringify({
        username: 'legacy_handle',
        bio: 'legacy bio',
        avatarDataUrl: null,
      }),
    );

    const extras = await ProfileExtrasService.getExtras('user-1');

    expect(auth.updateProfile).toHaveBeenCalledWith({
      username: 'legacy_handle',
      bio: 'legacy bio',
    });
    expect(extras.username).toBe('legacy_handle');
    // The legacy row is discarded and a promoted marker stamped.
    expect(await AsyncStorage.getItem('@soulbits_profile/user-1')).toBeNull();
    expect(
      await AsyncStorage.getItem('@soulbits_profile_promoted/user-1'),
    ).toBe('1');
  });

  it('does NOT re-promote after the marker is set', async () => {
    await AsyncStorage.setItem('@soulbits_profile_promoted/user-1', '1');
    await AsyncStorage.setItem(
      '@soulbits_profile/user-1',
      JSON.stringify({ username: 'stale', bio: '', avatarDataUrl: null }),
    );

    await ProfileExtrasService.getExtras('user-1');

    expect(auth.updateProfile).not.toHaveBeenCalled();
  });

  it('does NOT promote when the cloud already has a username', async () => {
    auth.getProfile.mockResolvedValue(cloudProfile({ username: 'cloud_handle' }));
    await AsyncStorage.setItem(
      '@soulbits_profile/user-1',
      JSON.stringify({ username: 'legacy', bio: '', avatarDataUrl: null }),
    );

    await ProfileExtrasService.getExtras('user-1');

    expect(auth.updateProfile).not.toHaveBeenCalled();
  });

  it('saveExtras PATCHes only the supplied fields (pointer semantics)', async () => {
    await ProfileExtrasService.saveExtras('user-1', { bio: '  new bio  ' });
    expect(auth.updateProfile).toHaveBeenCalledWith({ bio: 'new bio' });
  });

  it('saveExtras rethrows a server failure (no fake success)', async () => {
    auth.updateProfile.mockRejectedValue(new Error('username_taken'));
    await expect(
      ProfileExtrasService.saveExtras('user-1', { username: 'taken' }),
    ).rejects.toThrow('username_taken');
  });

  it('setAvatar uploads through the avatar endpoint', async () => {
    await expect(
      ProfileExtrasService.setAvatar('data:image/png;base64,abc'),
    ).resolves.toBe('https://cdn/avatar.png');
    expect(auth.uploadAvatar).toHaveBeenCalledWith('data:image/png;base64,abc');
  });

  it('removeAvatar calls DELETE /v1/auth/me/avatar (never a PATCH)', async () => {
    await ProfileExtrasService.removeAvatar();
    expect(auth.removeAvatar).toHaveBeenCalledTimes(1);
    expect(auth.updateProfile).not.toHaveBeenCalled();
  });
});
