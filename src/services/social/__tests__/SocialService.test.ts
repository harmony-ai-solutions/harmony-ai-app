/**
 * SocialService seam contract tests (09.3).
 *
 * After the swap, `SocialService` delegates to `socialCloudBackend`, which calls
 * the first-party social-service through `@harmony-ai-solutions/soulbits-api-client`.
 * These tests mock that client and assert the properties the UI depends on:
 *
 *   • the `SocialFeed` ENVELOPE is unwrapped (`{posts,nextCursor}` → `posts`)
 *   • `authorAvatarUrl` passes through as null — NEVER fabricated
 *   • the viewer-scoped `liked` flag passes through (no synthetic `false`)
 *   • a non-2xx becomes a `SocialError` carrying only status + code, with NO
 *     blocked/deleted distinction (D-SOC-11)
 *   • `setCharacterCreator` does not exist on the seam (server-derived only)
 *   • post deletion reports the honest `not_supported` gap
 */

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../../auth/AuthService', () => ({
  __esModule: true,
  default: { getToken: jest.fn(async () => 'paseto-token') },
}));

const mockSocial = {
  getProfile: jest.fn(),
  isFollowing: jest.fn(),
  setFollowing: jest.fn(),
  getMyFollowing: jest.fn(),
  getPosts: jest.fn(),
  createPost: jest.fn(),
  likePost: jest.fn(),
  getComments: jest.fn(),
  addComment: jest.fn(),
  deleteComment: jest.fn(),
  getSavedCharacters: jest.fn(),
  getBlockedUserIds: jest.fn(),
  blockUser: jest.fn(),
  unblockUser: jest.fn(),
  report: jest.fn(),
  getCharacterCreator: jest.fn(),
  isCharacterCreator: jest.fn(),
  isCharacterLiked: jest.fn(),
  getCharacterLikesCount: jest.fn(),
  likeCharacter: jest.fn(),
  unlikeCharacter: jest.fn(),
};

jest.mock('../../cloud/soulbitsClient', () => ({
  buildSoulbitsClient: () => ({ social: mockSocial }),
}));

import * as SocialService from '../SocialService';
import { SocialError } from '../../stub/StubServiceError';

/** A successful openapi-fetch-shaped result. */
function ok<T>(data: T) {
  return { data, error: undefined, response: { status: 200 } as Response };
}

/** A failure openapi-fetch-shaped result. */
function fail(status: number, body: Record<string, unknown>) {
  return { data: undefined, error: body, response: { status } as Response };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('SocialService — profiles', () => {
  it('maps the wire profile, collapsing an empty handle to undefined', async () => {
    mockSocial.getProfile.mockResolvedValue(
      ok({
        id: 'u1',
        displayName: 'Aurora Vale',
        avatarUrl: 'https://cdn/a.png',
        avatarText: 'AV',
        bio: null,
        followerCount: 0,
        followingCount: 3,
        username: '',
      }),
    );

    const profile = await SocialService.getPublicUserProfile('u1');
    expect(profile.followerCount).toBe(0); // honest zero, not null
    expect(profile.followingCount).toBe(3);
    expect(profile.username).toBeUndefined(); // handle line is OMITTED, never "@"
  });

  it('maps a non-2xx onto SocialError with NO blocked/deleted distinction', async () => {
    mockSocial.getProfile.mockResolvedValue(fail(404, { error: 'not found', errCode: 'not_found' }));

    await expect(SocialService.getPublicUserProfile('gone')).rejects.toBeInstanceOf(
      SocialError,
    );
    try {
      await SocialService.getPublicUserProfile('gone');
    } catch (err) {
      const e = err as SocialError;
      expect(e.status).toBe(404);
      expect(e.code).toBe('not_found');
      // Nothing on the error can tell a blocked target from a deleted one.
      expect(Object.keys(e).sort()).not.toContain('blocked');
    }
  });
});

describe('SocialService — posts', () => {
  it('unwraps the SocialFeed envelope and passes liked + null avatar through', async () => {
    mockSocial.getPosts.mockResolvedValue(
      ok({
        posts: [
          {
            id: 'p1',
            authorUserId: 'u1',
            authorDisplayName: 'Aurora',
            authorAvatarUrl: null,
            text: 'hello',
            imageData: null,
            imageMimeType: null,
            createdAt: '2026-01-01T00:00:00Z',
            likeCount: 2,
            commentCount: 1,
            liked: true,
          },
        ],
        nextCursor: '',
      }),
    );

    const posts = await SocialService.getPosts({ authorId: 'u1' });
    expect(posts).toHaveLength(1);
    expect(posts[0].liked).toBe(true); // server-read, not a synthetic false
    expect(posts[0].authorAvatarUrl).toBeNull(); // never fabricated
    expect(mockSocial.getPosts).toHaveBeenCalledWith({ authorId: 'u1' });
  });

  it('deletePost reports the honest wire gap instead of faking success', async () => {
    await expect(SocialService.deletePost('p1')).rejects.toMatchObject({
      code: 'not_supported',
    });
  });
});

describe('SocialService — creator attribution', () => {
  it('exposes NO setCharacterCreator (server-derived attribution only)', () => {
    expect(
      (SocialService as unknown as Record<string, unknown>).setCharacterCreator,
    ).toBeUndefined();
  });

  it('isCharacterCreator takes no user argument (the caller is the subject)', async () => {
    mockSocial.isCharacterCreator.mockResolvedValue(ok({ isCreator: true }));
    await expect(SocialService.isCharacterCreator('listing-1')).resolves.toBe(true);
    expect(mockSocial.isCharacterCreator).toHaveBeenCalledWith('listing-1');
  });

  it('a 404 creator read means "none known", not a failure', async () => {
    mockSocial.getCharacterCreator.mockResolvedValue(
      fail(404, { error: 'not found', errCode: 'not_found' }),
    );
    await expect(SocialService.getCharacterCreator('listing-x')).resolves.toBeNull();
  });
});

describe('SocialService — blocks & reports', () => {
  it('getBlockedUserIds returns the outbound set', async () => {
    mockSocial.getBlockedUserIds.mockResolvedValue(ok({ userIds: ['a', 'b'] }));
    const ids = await SocialService.getBlockedUserIds();
    expect([...ids].sort()).toEqual(['a', 'b']);
  });

  it('createReport posts the code vocabulary and returns the id', async () => {
    mockSocial.report.mockResolvedValue(ok({ id: 'r1' }));
    const result = await SocialService.createReport({
      targetType: 'post',
      targetId: 'p1',
      reasonCode: 'harassment',
    });
    expect(result.id).toBe('r1');
    expect(mockSocial.report).toHaveBeenCalledWith({
      targetType: 'post',
      targetId: 'p1',
      reasonCode: 'harassment',
      note: null,
    });
  });
});
