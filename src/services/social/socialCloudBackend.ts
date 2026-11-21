/**
 * socialCloudBackend — the REAL social backend (Phase 09.3, SOC-21).
 *
 * This module serves the same seam contract `socialStubBackend` served, but
 * every method is a call to the first-party social-service over the regenerated
 * `@harmony-ai-solutions/soulbits-api-client`. It is selected by `SocialService`
 * at import time; the in-memory stub is NOT in the runtime path for any data
 * operation (no silent fallback to fixtures when the network fails — a failed
 * call surfaces as an honest `SocialError`, never fake success or stale seed
 * data).
 *
 * ── WIRE CONTRACT NOTES (verified against the shipped spec, 09.3-07) ───────
 *
 *   • `GET /v1/social/posts` returns the `SocialFeed` ENVELOPE
 *     `{posts, nextCursor}` — not a bare array. `nextCursor` is the EMPTY
 *     STRING on the last page (never null), so `if (!nextCursor) stop` is right.
 *
 *   • `SocialPost.authorAvatarUrl` IS CURRENTLY ALWAYS `null` — the feed query
 *     does not join `users.avatar_url` (confirmed at
 *     `cmd/social-service/handlers/posts.go:1029-1032` by plan 07). It is
 *     declared nullable because that is the true wire shape, not because the
 *     value is sometimes populated. **Clients render the initials fallback** —
 *     this module passes the null through verbatim and never fabricates a URL.
 *
 *   • A block is a NEUTRAL 404. A blocked pair gets the same `404 not_found`
 *     body an absent target gets, byte-for-byte. This module must not attempt
 *     to distinguish blocked from deleted (D-SOC-11) — every non-2xx becomes a
 *     `SocialError` carrying only the server's status and code.
 *
 *   • `liked` on a post is VIEWER-SCOPED and resolved per request. It is passed
 *     through on `StubPost.liked`; never cached across viewers.
 *
 *   • `SocialProfile.username` is always present and non-empty for a real user
 *     (server backfills before serving). This module still collapses an empty
 *     string to `undefined` so the UI's "omit the handle line" rule (E1/E3) is
 *     driven by the data, not by a special case.
 *
 *   • `SocialCharacterCreator` has NO client-side setter anywhere in the API
 *     client — attribution a client can declare is attribution an attacker can
 *     forge (T-09.3-18). `setCharacterCreator` is therefore GONE from this
 *     module and its backend (the seam's stub exporter is deleted too).
 *
 *   • Character/image social is keyed to the MARKETPLACE LISTING id (D-SOC-01),
 *     except saves, which are keyed to the caller's LOCAL profile id (D-SOC-02)
 *     so unlisted characters remain savable.
 */

import { APIError } from '@harmony-ai-solutions/soulbits-api-client';
import AuthService from '../auth/AuthService';
import { buildSoulbitsClient } from '../cloud/soulbitsClient';
import { CLOUD_HOSTS } from '../../config/cloud';
import { SocialError } from '../stub/StubServiceError';
import { createLogger } from '../../utils/logger';
import type {
  ReportInput,
  ReportResult,
  SavedCharacterEntry,
  StubCharacterCreator,
  StubImageComment,
  StubPost,
  StubPostComment,
  StubUserProfile,
} from './SocialService';

const log = createLogger('[Social/cloud]');

// ── Client plumbing ──────────────────────────────────────────────────────

/**
 * Build a social client bound to the caller's current PASETO.
 *
 * The social-service lives behind the SAME gateway host as auth in cloud mode
 * (`/v1/social/*` is an ALB path rule), so `cloudURL` is `CLOUD_HOSTS.auth`.
 */
async function buildClient() {
  const paseto = await AuthService.getToken();
  if (!paseto) {
    throw new SocialError(401, 'sign in to use social features', {
      code: 'unauthorized',
    });
  }
  return buildSoulbitsClient({ paseto, cloudURL: CLOUD_HOSTS.auth });
}

/** True when an unknown value is an `APIError` from the JS client. */
function isAPIError(error: unknown): error is APIError {
  return error instanceof APIError;
}

/** The HTTP status carried by an unknown error, when it has one. */
function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * The server's machine-readable code from a failure body.
 *
 * The social plane sends `{ error: "<prose>", errCode: "<code>" }`. The client's
 * own `APIError` maps `code` from `body.error` (the PROSE) before ever looking at
 * `error_code`, so it will happily hand back a human sentence in a field callers
 * branch on. `errCode` is the contract, so it is read here directly and takes
 * precedence — falling back to the client's `code` only when `errCode` is absent.
 */
function errCodeOf(body: unknown, fallback: string | undefined): string | undefined {
  if (body && typeof body === 'object') {
    const rec = body as Record<string, unknown>;
    if (typeof rec.errCode === 'string' && rec.errCode) return rec.errCode;
    if (typeof rec.error_code === 'string' && rec.error_code) return rec.error_code;
  }
  return fallback;
}

/**
 * Map a client `APIError` (or any thrown value) onto the app-local
 * `SocialError` taxonomy the UI already branches on.
 *
 * The app never imports the client's error type in UI code — the swap seam stays
 * app-owned — so this boundary translation is mandatory. Only the server's
 * `status` and `errCode` cross the boundary: there is deliberately no "blocked"
 * flag, because the server does not send one and inferring it would be the
 * tip-off D-SOC-11 forbids.
 */
function toSocialError(error: unknown, fallbackMessage: string): SocialError {
  if (error instanceof SocialError) return error;

  if (isAPIError(error)) {
    return new SocialError(error.status, error.message || fallbackMessage, {
      code: errCodeOf(error, error.code),
    });
  }

  const status = statusOf(error);
  if (typeof status === 'number') {
    return new SocialError(status, fallbackMessage);
  }

  return new SocialError(0, fallbackMessage, { code: 'network_error' });
}

/**
 * Unwrap an openapi-fetch result, throwing the app-local error on failure.
 *
 * This mirrors the client's own `unwrap()` helper, but converts to `SocialError`
 * so the seam stays app-owned — and reads `errCode` off the RAW body, because
 * the client's `APIError` shadows that field with the prose `error` string.
 */
async function unwrapSocial<T>(
  result: { data?: T; error?: unknown; response: Response },
  fallbackMessage: string,
): Promise<T> {
  if (result.error !== undefined) {
    const apiError = new APIError(
      result.response.status,
      result.error as Record<string, unknown>,
    );
    // Preserve the contract field: the body's `errCode`, not APIError's prose.
    const code = errCodeOf(result.error, apiError.code);
    throw new SocialError(result.response.status, apiError.message || fallbackMessage, {
      code,
    });
  }
  return result.data as T;
}

// ── Mapping helpers ──────────────────────────────────────────────────────

/** A wire `SocialProfile` → the frozen `StubUserProfile` seam shape. */
function toUserProfile(data: {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  avatarText: string | null;
  bio: string | null;
  followerCount: number;
  followingCount: number;
  username: string;
}): StubUserProfile {
  return {
    id: data.id,
    displayName: data.displayName,
    avatarUrl: data.avatarUrl,
    avatarText: data.avatarText ?? undefined,
    bio: data.bio,
    followerCount: data.followerCount,
    followingCount: data.followingCount,
    // An empty handle is ABSENT, not an empty string: the handle line is then
    // omitted rather than rendering `@` (E1/E3). The server backfills real
    // users, so this only fires for an anonymized/tombstoned read.
    username: data.username || undefined,
  };
}

/** A wire `SocialPost` → the frozen `StubPost` seam shape. */
function toPost(data: {
  id: string;
  authorUserId: string | null;
  authorDisplayName: string;
  authorAvatarUrl: string | null;
  text: string;
  imageData: string | null;
  imageMimeType: string | null;
  createdAt: string;
  likeCount: number;
  commentCount: number;
  liked: boolean;
}): StubPost {
  return {
    id: data.id,
    authorUserId: data.authorUserId,
    authorDisplayName: data.authorDisplayName,
    // Passed through verbatim. The wire is currently ALWAYS null here; the
    // renderer supplies the initials fallback. Never fabricate an avatar.
    authorAvatarUrl: data.authorAvatarUrl,
    text: data.text,
    imageData: data.imageData,
    imageMimeType: data.imageMimeType,
    createdAt: data.createdAt,
    likeCount: data.likeCount,
    commentCount: data.commentCount,
    liked: data.liked,
  };
}

/** A wire `SocialComment` → the frozen `StubPostComment` seam shape. */
function toPostComment(data: {
  id: string;
  postId: string;
  authorUserId: string | null;
  authorDisplayName: string;
  text: string;
  createdAt: string;
}): StubPostComment {
  return {
    id: data.id,
    postId: data.postId,
    authorUserId: data.authorUserId,
    authorDisplayName: data.authorDisplayName,
    // The comment projection carries no avatar field; null is the honest value
    // and `ProfileAvatar` renders its `?` placeholder from it (E6).
    authorAvatarUrl: null,
    text: data.text,
    createdAt: data.createdAt,
  };
}

/** A wire `SocialImageComment` → the frozen `StubImageComment` seam shape. */
function toImageComment(data: {
  id: string;
  postId: string;
  authorUserId: string | null;
  authorDisplayName: string;
  text: string;
  createdAt: string;
}): StubImageComment {
  return {
    id: data.id,
    // `imageId` IS the post id (D-SOC-03) — a wire-level identity statement.
    imageId: data.postId,
    authorUserId: data.authorUserId,
    authorDisplayName: data.authorDisplayName,
    text: data.text,
    createdAt: data.createdAt,
  };
}

// ── Profiles & follows ───────────────────────────────────────────────────

/** Public profile for a cloud user (UUID or `@handle`). @throws {SocialError} */
export async function getUserProfile(idOrHandle: string): Promise<StubUserProfile> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.getProfile(idOrHandle),
    `failed to load profile ${idOrHandle}`,
  );
  return toUserProfile(data);
}

/** True when the local user follows the given cloud user. */
export async function isFollowing(idOrHandle: string): Promise<boolean> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.isFollowing(idOrHandle),
    `failed to read follow state for ${idOrHandle}`,
  );
  return data.following;
}

/**
 * Toggle a follow; returns the new state.
 *
 * Reads the current state first so the toggle direction is explicit rather than
 * assumed — a stale screen that believes it follows someone must be able to
 * unfollow. Both directions are idempotent server-side, so a race is a state,
 * not an error.
 */
export async function toggleFollow(idOrHandle: string): Promise<boolean> {
  const client = await buildClient();
  const current = await unwrapSocial(
    await client.social.isFollowing(idOrHandle),
    `failed to read follow state for ${idOrHandle}`,
  );
  const next = !current.following;
  const data = await unwrapSocial(
    await client.social.setFollowing(idOrHandle, next),
    `failed to ${next ? 'follow' : 'unfollow'} ${idOrHandle}`,
  );
  log.info(`${data.following ? 'Followed' : 'Unfollowed'} ${idOrHandle}`);
  return data.following;
}

/** Profiles of all followed cloud users. */
export async function getFollowedUsers(): Promise<StubUserProfile[]> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.getMyFollowing(),
    'failed to load followed users',
  );
  return data.map(toUserProfile);
}

// ── Posts (community feed) ───────────────────────────────────────────────

/**
 * One page of posts (optionally filtered by author server-side), newest first.
 *
 * `authorId` is a SERVER filter now — the seam keeps its signature and the
 * filtering simply moved out of the client.
 */
export async function getPosts(opts?: { authorId?: string }): Promise<StubPost[]> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.getPosts(opts?.authorId ? { authorId: opts.authorId } : undefined),
    'failed to load posts',
  );
  return data.posts.map(toPost);
}

/** Create a post authored by the signed-in user. THE gated write. */
export async function createPost(input: {
  text: string;
  imageData?: string | null;
  imageMimeType?: string | null;
}): Promise<StubPost> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.createPost({
      text: input.text,
      imageData: input.imageData ?? null,
      imageMimeType: input.imageMimeType ?? null,
    }),
    'failed to publish post',
  );
  log.info(`Created post ${data.id}`);
  return toPost(data);
}

/**
 * Delete a post.
 *
 * **THE WIRE CANNOT EXPRESS THIS.** The social plane has no
 * `DELETE /v1/social/posts/{id}` route — verified against both the shipped
 * OpenAPI spec (`pkg/openapi/openapi.yaml`, which exposes only the two COMMENT
 * delete verbs) and the live route table in
 * `cmd/social-service/handlers/posts.go`, where the sole `r.Delete(` is
 * `/social/comments/{id}`. The only post removal that exists is the MODERATOR
 * takedown (`POST /v1/admin/social/posts/{id}/takedown`), which a non-moderator
 * cannot call.
 *
 * Rather than fake a success or silently no-op, this throws the honest
 * `not_supported` error so the caller's existing failure path reports the truth.
 * Recorded as a tracked gap in `09.3-11-SUMMARY.md`. The `Report post` entry
 * (D-SOC-07) remains the mechanism a user actually has for objectionable
 * content.
 */
export async function deletePost(id: string): Promise<void> {
  throw new SocialError(501, `post deletion is not available on this backend: ${id}`, {
    code: 'not_supported',
  });
}

/**
 * Toggle the local user's like on a post; returns the new state.
 *
 * The returned state is the SERVER's, never a local flip (E4/E5: no optimistic
 * state survives a failure).
 */
export async function togglePostLike(postId: string): Promise<boolean> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.likePost(postId),
    `failed to toggle like on post ${postId}`,
  );
  return data.liked;
}

/** Comments on a post, oldest first (a bare array on the wire). */
export async function getPostComments(postId: string): Promise<StubPostComment[]> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.getComments(postId),
    `failed to load comments for ${postId}`,
  );
  return data.map(toPostComment);
}

/** Add a comment to a post. Rides the same gates as creating a post. */
export async function addPostComment(input: {
  postId: string;
  text: string;
}): Promise<StubPostComment> {
  const client = await buildClient();
  const data = await unwrapSocial(
    // `postId` in the body is cross-checked against the path server-side; omit
    // it to avoid a needless disagreement check.
    await client.social.addComment(input.postId, { text: input.text }),
    `failed to comment on post ${input.postId}`,
  );
  return toPostComment(data);
}

/** Delete a post comment (author or moderator only). */
export async function deletePostComment(id: string): Promise<void> {
  const client = await buildClient();
  await unwrapSocial(
    await client.social.deleteComment(id),
    `failed to delete comment ${id}`,
  );
}

// ── Character social (listing-keyed, D-SOC-01) ───────────────────────────

/** True when the current user has liked the character listing. */
export async function isCharacterLiked(listingId: string): Promise<boolean> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.isCharacterLiked(listingId),
    `failed to read character like state for ${listingId}`,
  );
  return data.liked;
}

/** Toggle the character like; returns the new state. */
export async function toggleCharacterLike(listingId: string): Promise<boolean> {
  const client = await buildClient();
  const current = await unwrapSocial(
    await client.social.isCharacterLiked(listingId),
    `failed to read character like state for ${listingId}`,
  );
  if (current.liked) {
    const data = await unwrapSocial(
      await client.social.unlikeCharacter(listingId),
      `failed to unlike character ${listingId}`,
    );
    return data.liked;
  }
  const data = await unwrapSocial(
    await client.social.likeCharacter(listingId),
    `failed to like character ${listingId}`,
  );
  return data.liked;
}

/** Total likes on a character listing. */
export async function getCharacterLikesCount(listingId: string): Promise<number> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.getCharacterLikesCount(listingId),
    `failed to read character like count for ${listingId}`,
  );
  return data.likeCount;
}

/** Toggle the character save; returns the new state. */
export async function toggleCharacterSave(
  listingId: string,
  body?: { profileId: string; name: string; avatarText?: string | null },
): Promise<boolean> {
  const client = await buildClient();
  const saved = await client.social.getSavedCharacters();
  const list = await unwrapSocial(saved, 'failed to read saved characters');
  const isSaved = list.some(entry => entry.profileId === listingId);
  if (isSaved) {
    const data = await unwrapSocial(
      await client.social.unsaveCharacter(listingId),
      `failed to unsave character ${listingId}`,
    );
    return data.saved;
  }
  if (!body) {
    throw new SocialError(400, 'saving requires { profileId, name }', {
      code: 'bad_request',
    });
  }
  const data = await unwrapSocial(
    await client.social.saveCharacter(listingId, body),
    `failed to save character ${listingId}`,
  );
  return data.saved;
}

/** Saved character entries, most recently saved first. */
export async function getSavedCharacterEntries(): Promise<SavedCharacterEntry[]> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.getSavedCharacters(),
    'failed to load saved characters',
  );
  return data.map(entry => ({
    profileId: entry.profileId,
    name: entry.name,
    avatarText: entry.avatarText,
    savedAt: entry.savedAt,
  }));
}

// ── Image social (imageId IS a post id, D-SOC-03) ────────────────────────

/**
 * Toggle the current user's like on a gallery image; returns the new state.
 *
 * The image routes expose NO viewer-liked state read (unlike posts, which carry
 * `liked` on the row, and characters, which have `/liked`). The caller therefore
 * supplies the state it is currently rendering, and this module issues the
 * matching explicit verb — never a blind POST that would re-like an image the
 * viewer already liked. When the caller cannot say (`currentlyLiked = false`,
 * the default), a like is issued, matching the wire verb's documented default.
 */
export async function toggleImageLike(
  imageId: string,
  currentlyLiked = false,
): Promise<boolean> {
  const client = await buildClient();
  const data = currentlyLiked
    ? await unwrapSocial(
        await client.social.unlikeImage(imageId),
        `failed to unlike image ${imageId}`,
      )
    : await unwrapSocial(
        await client.social.likeImage(imageId),
        `failed to like image ${imageId}`,
      );
  return data.liked;
}

/** Total likes on a gallery image. */
export async function getImageLikesCount(imageId: string): Promise<number> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.getImageLikesCount(imageId),
    `failed to read image like count for ${imageId}`,
  );
  return data.likeCount;
}

/** Add a comment to a gallery image. Rides the full gate chain, incl. ToU. */
export async function addImageComment(input: {
  imageId: string;
  text: string;
}): Promise<StubImageComment> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.addImageComment(input.imageId, { text: input.text }),
    `failed to comment on image ${input.imageId}`,
  );
  return toImageComment(data);
}

/** Comments on a gallery image, oldest first. */
export async function getImageComments(imageId: string): Promise<StubImageComment[]> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.getImageComments(imageId),
    `failed to load image comments for ${imageId}`,
  );
  return data.map(toImageComment);
}

/** Delete a gallery-image comment (author or moderator only). */
export async function deleteImageComment(id: string): Promise<void> {
  const client = await buildClient();
  await unwrapSocial(
    await client.social.deleteImageComment(id),
    `failed to delete image comment ${id}`,
  );
}

// ── Block list (D-SOC-11) ────────────────────────────────────────────────

/**
 * The set of blocked cloud user ids — the OUTBOUND list only.
 *
 * People who blocked the caller are deliberately absent: learning them would be
 * the tip-off the block model forbids. This feeds the app's defense-in-depth
 * client filter; the server remains the canonical filter.
 */
export async function getBlockedUserIds(): Promise<Set<string>> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.getBlockedUserIds(),
    'failed to load blocked users',
  );
  return new Set(data.userIds);
}

/** Block a cloud user (idempotent, mutual, edge-dropping). */
export async function blockUser(userId: string): Promise<void> {
  const client = await buildClient();
  await unwrapSocial(
    await client.social.blockUser(userId),
    `failed to block user ${userId}`,
  );
  log.info(`Blocked ${userId}`);
}

/** Unblock a cloud user (idempotent; restores NO edge). */
export async function unblockUser(userId: string): Promise<void> {
  const client = await buildClient();
  await unwrapSocial(
    await client.social.unblockUser(userId),
    `failed to unblock user ${userId}`,
  );
  log.info(`Unblocked ${userId}`);
}

// ── Reports (D-SOC-07) ───────────────────────────────────────────────────

/** Report a post, comment, profile or listing. A repeat is a 200 no-op. */
export async function createReport(input: ReportInput): Promise<ReportResult> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.report({
      targetType: input.targetType,
      targetId: input.targetId,
      reasonCode: input.reasonCode,
      note: input.note ?? null,
    }),
    'failed to send report',
  );
  return { id: data.id };
}

// ── Creators (server-derived only — NO setter exists) ────────────────────

/**
 * The SERVER-DERIVED creator of a listing, or null when none is known.
 *
 * There is deliberately NO `setCharacterCreator` counterpart anywhere in this
 * module or in the API client: attribution a client can declare is attribution
 * an attacker can forge (T-09.3-18). The app's old client-declared call site is
 * deleted along with this seam.
 */
export async function getCharacterCreator(
  listingId: string,
): Promise<StubCharacterCreator | null> {
  const client = await buildClient();
  try {
    const data = await unwrapSocial(
      await client.social.getCharacterCreator(listingId),
      `failed to load creator for ${listingId}`,
    );
    return {
      profileId: listingId,
      creatorUserId: data.userId,
      creatorDisplayName: data.displayName || data.username || '',
      // The creator projection carries no avatar URL. Null is the honest value
      // and `ProfileAvatar` renders the initials/`?` placeholder from it.
      creatorAvatarUrl: null,
    };
  } catch (error) {
    // A listing with no creator answers 404 — that is "none known", not a
    // failure to render. Anything else propagates as an honest error.
    const status = statusOf(error);
    if (status === 404) return null;
    throw error;
  }
}

/** True when the caller is the server-derived creator of the listing. */
export async function isCharacterCreator(listingId: string): Promise<boolean> {
  const client = await buildClient();
  const data = await unwrapSocial(
    await client.social.isCharacterCreator(listingId),
    `failed to read creator state for ${listingId}`,
  );
  return data.isCreator;
}
