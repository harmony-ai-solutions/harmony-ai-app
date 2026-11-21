/**
 * SocialService — app-facing typed API over the REAL social backend (09.3).
 *
 * This is the ONLY module the social screens import. Its public method surface
 * and wire types are preserved verbatim from the pre-09.3 stub seam; what
 * changed is the internals — `socialCloudBackend` calls the first-party
 * social-service over the regenerated `@harmony-ai-solutions/soulbits-api-client`
 * instead of the in-memory `socialStubBackend`.
 *
 * Key design decisions:
 *   - Types stay REST-shaped. `SavedCharacterEntry` intentionally does NOT embed
 *     the local DB `CharacterProfile` — the wire returns a self-contained
 *     profileId/name/avatarText shape instead.
 *   - The pure block-filter helpers live in `src/utils/blockedContentFilters.ts`.
 *     After 09.3 they are DEFENSE-IN-DEPTH over server-filtered data, never the
 *     enforcement layer (the server filters canonically).
 *   - Honest errors: the backend's non-2xx responses surface as `SocialError`
 *     carrying only the server's status and `code`. A block is a NEUTRAL 404 —
 *     byte-identical to an absent target — and this seam never distinguishes
 *     them (D-SOC-11).
 *   - THE CREATOR SEAM IS DEAD: `setCharacterCreator` no longer exists, and
 *     neither does its backend counterpart. Attribution is server-derived only
 *     (D-SOC-01 / Pitfall 3).
 */

import { createLogger } from '../../utils/logger';
import * as socialBackend from './socialCloudBackend';

const log = createLogger('[Social]');

// ── Signed-in identity ─────────────────────────────────────────────────────
// The backend derives the author from the auth token; there is no request field
// for it (T-09.3-01). Screens that need "my own posts" (My Profile > Posts) used
// to pass a fixed stub id here. They now pass the REAL signed-in user id from
// `useAuth().user.id`, which the caller supplies — this module holds no fake
// identity of its own.
//
// The two exports are retained ONLY for the handful of legacy call sites that
// still read them; they are intentionally empty so a screen that forgets to
// supply a real id reads no posts rather than another user's.
/** @deprecated Pass the signed-in user id from `useAuth()` instead. */
export const LOCAL_USER_ID = '';
/** @deprecated The backend derives the display name from the auth token. */
export const LOCAL_USER_DISPLAY_NAME = '';

// ── Types (REST-shaped, documented for the future backend) ───────────────

/** Public cloud-user profile. */
export interface StubUserProfile {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  avatarText?: string;
  bio?: string | null;
  followerCount: number;
  followingCount: number;
  /**
   * The public handle (`§A1`, D-SOC-13). Always present for a real user — the
   * server backfills before serving. Undefined means the wire omitted it (an
   * anonymized/tombstoned read), and the UI then OMITS the whole handle line
   * rather than rendering `@` (E1/E3).
   */
  username?: string;
}

/** A community-feed post. */
export interface StubPost {
  id: string;
  /** Null when the author's account was deleted (D-SOC-18) — never reconstruct. */
  authorUserId: string | null;
  /** The display-name SNAPSHOT taken at creation; survives anonymization. */
  authorDisplayName: string;
  /**
   * **CURRENTLY ALWAYS NULL on the wire.** The feed query does not join
   * `users.avatar_url` (confirmed at `posts.go:1029-1032` by plan 07). Declared
   * nullable because that is the true wire shape — the renderer supplies the
   * initials fallback and must NEVER fabricate a picture.
   */
  authorAvatarUrl: string | null;
  text: string;
  imageData: string | null;
  imageMimeType: string | null;
  /** ISO 8601 timestamp. */
  createdAt: string;
  likeCount: number;
  commentCount: number;
  /** VIEWER-SCOPED like state, resolved per request. Never cached cross-viewer. */
  liked: boolean;
}

/** A comment on a community post. */
export interface StubPostComment {
  id: string;
  postId: string;
  authorUserId: string | null;
  authorDisplayName: string;
  authorAvatarUrl: string | null;
  text: string;
  /** ISO 8601 timestamp. */
  createdAt: string;
}

/** A comment on a gallery image (post). */
export interface StubImageComment {
  id: string;
  imageId: string;
  authorUserId: string | null;
  authorDisplayName: string;
  text: string;
  /** ISO 8601 timestamp. */
  createdAt: string;
}

/** A saved character (My Profile > Saved). Self-contained stub shape. */
export interface SavedCharacterEntry {
  profileId: string;
  name: string;
  avatarText?: string | null;
  /** ISO 8601 timestamp. */
  savedAt: string;
}

/** Server-derived creator attribution (D-SOC-01). */
export interface StubCharacterCreator {
  profileId: string;
  creatorUserId: string;
  creatorDisplayName: string;
  creatorAvatarUrl: string | null;
  /** The creator's handle, when the server supplied one. */
  creatorUsername?: string;
}

// ── Reports (D-SOC-07) ────────────────────────────────────────────────────

/** The four reportable target types (the server's closed vocabulary). */
export type ReportTargetType = 'post' | 'comment' | 'profile' | 'listing';

/** The server's closed report-reason vocabulary. The code is what is stored. */
export type ReportReasonCode =
  | 'sexual_content'
  | 'harassment'
  | 'hate_speech'
  | 'violence'
  | 'illegal_activity'
  | 'copyright'
  | 'spam_or_misleading'
  | 'not_correctly_tagged'
  | 'impersonation'
  | 'other';

export interface ReportInput {
  targetType: ReportTargetType;
  targetId: string;
  reasonCode: ReportReasonCode;
  /** REQUIRED when `reasonCode === 'other'` (`400 report_note_required`). */
  note?: string | null;
}

export interface ReportResult {
  id: string;
}

export interface CreatePostInput {
  text: string;
  imageData?: string | null;
  imageMimeType?: string | null;
}

export interface AddPostCommentInput {
  postId: string;
  text: string;
}

export interface AddImageCommentInput {
  imageId: string;
  text: string;
}

// ── Profiles & follows ────────────────────────────────────────────────────

/** Public profile for a cloud user. @throws {SocialError} 404 when unknown. */
export async function getPublicUserProfile(userId: string): Promise<StubUserProfile> {
  return socialBackend.getUserProfile(userId);
}

/** Follow/unfollow a cloud user; returns the new state. */
export async function toggleFollow(userId: string): Promise<boolean> {
  const following = await socialBackend.toggleFollow(userId);
  log.info(`${following ? 'Followed' : 'Unfollowed'} ${userId}`);
  return following;
}

/** True when the local user follows the given cloud user. */
export async function isFollowing(userId: string): Promise<boolean> {
  return socialBackend.isFollowing(userId);
}

/** Profiles of all followed cloud users. */
export async function getFollowedUsers(): Promise<StubUserProfile[]> {
  return socialBackend.getFollowedUsers();
}

// ── Posts (community feed) ────────────────────────────────────────────────

/** All posts (optionally filtered by author), newest first. */
export async function getPosts(opts?: { authorId?: string }): Promise<StubPost[]> {
  return socialBackend.getPosts(opts);
}

/** Create a post authored by the SIGNED-IN user (identity comes from the token). */
export async function createPost(input: CreatePostInput): Promise<StubPost> {
  const post = await socialBackend.createPost(input);
  log.info(`Created post ${post.id}`);
  return post;
}

/**
 * Delete a post.
 *
 * **Not representable on this backend** — the social plane has no author-facing
 * `DELETE /v1/social/posts/{id}` route (only the moderator takedown). This
 * rethrows the honest `not_supported` failure rather than faking a successful
 * removal. See `socialCloudBackend.deletePost` and the summary's tracked gap.
 */
export async function deletePost(id: string): Promise<void> {
  await socialBackend.deletePost(id);
}

/** Toggle the current user's like on a post; returns the new state. */
export async function togglePostLike(id: string): Promise<boolean> {
  return socialBackend.togglePostLike(id);
}

/** Comments on a post, oldest first. */
export async function getPostComments(id: string): Promise<StubPostComment[]> {
  return socialBackend.getPostComments(id);
}

/** Add a comment to a post. */
export async function addPostComment(input: AddPostCommentInput): Promise<StubPostComment> {
  return socialBackend.addPostComment(input);
}

/** Delete a post comment (author-only — the UI gates this). */
export async function deletePostComment(id: string): Promise<void> {
  await socialBackend.deletePostComment(id);
}

// ── Character social (AIProfileScreen) ───────────────────────────────────
//
// LIKE is keyed to the MARKETPLACE LISTING id (D-SOC-01). A character with no
// listing id cannot be liked — the UI renders the control disabled with the
// honest "isn't published to the cloud" line rather than a silently failing
// button. SAVE is keyed to the caller's LOCAL profile id (D-SOC-02), so
// unlisted/local characters remain savable.

/** Toggle the current user's like on a character LISTING; returns the new state. */
export async function toggleCharacterLike(listingId: string): Promise<boolean> {
  return socialBackend.toggleCharacterLike(listingId);
}

/** True when the current user has liked the character LISTING. */
export async function isCharacterLiked(listingId: string): Promise<boolean> {
  return socialBackend.isCharacterLiked(listingId);
}

/** Total likes on a character LISTING. */
export async function getCharacterLikesCount(listingId: string): Promise<number> {
  return socialBackend.getCharacterLikesCount(listingId);
}

/**
 * Toggle the current user's save on a character; returns the new state.
 *
 * @param listingId the marketplace listing id used as the save key
 * @param body `{ profileId, name }` — REQUIRED to save (the server cannot
 *        resolve a local profile id), ignored to unsave.
 */
export async function toggleCharacterSave(
  listingId: string,
  body?: { profileId: string; name: string; avatarText?: string | null },
): Promise<boolean> {
  return socialBackend.toggleCharacterSave(listingId, body);
}

/** Saved character entries, most recently saved first. */
export async function getSavedCharacterEntries(): Promise<SavedCharacterEntry[]> {
  return socialBackend.getSavedCharacterEntries();
}

// ── Image social (gallery images as posts) ───────────────────────────────

/**
 * Toggle the current user's like on a gallery image; returns the new state.
 *
 * The image routes expose no viewer-liked state read, so the caller supplies
 * the state it is currently rendering (`currentlyLiked`). Omitting it issues a
 * like, matching the wire verb's documented default.
 */
export async function toggleImageLike(
  imageId: string,
  currentlyLiked = false,
): Promise<boolean> {
  return socialBackend.toggleImageLike(imageId, currentlyLiked);
}

/** Total likes on a gallery image. */
export async function getImageLikesCount(imageId: string): Promise<number> {
  return socialBackend.getImageLikesCount(imageId);
}

/** Add a comment to a gallery image. */
export async function addImageComment(input: AddImageCommentInput): Promise<StubImageComment> {
  return socialBackend.addImageComment(input);
}

/** Comments on a gallery image, oldest first. */
export async function getImageComments(imageId: string): Promise<StubImageComment[]> {
  return socialBackend.getImageComments(imageId);
}

/** Delete a gallery-image comment (author-only — the UI gates this). */
export async function deleteImageComment(id: string): Promise<void> {
  await socialBackend.deleteImageComment(id);
}

// ── Block list (D-SOC-11) ────────────────────────────────────────────────

/**
 * The set of blocked cloud user ids — the OUTBOUND list only.
 *
 * People who blocked the caller are deliberately absent. This feeds the app's
 * defense-in-depth client filter over already-server-filtered data; the server
 * remains the canonical filter.
 */
export async function getBlockedUserIds(): Promise<Set<string>> {
  return socialBackend.getBlockedUserIds();
}

/** Block a cloud user (idempotent, mutual, edge-dropping — no notification). */
export async function blockUser(userId: string): Promise<void> {
  await socialBackend.blockUser(userId);
  log.info(`Blocked ${userId}`);
}

/** Unblock a cloud user (idempotent; restores NO follow edge). */
export async function unblockUser(userId: string): Promise<void> {
  await socialBackend.unblockUser(userId);
  log.info(`Unblocked ${userId}`);
}

// ── Creators (SERVER-DERIVED attribution only — NO SETTER) ───────────────
//
// `setCharacterCreator` is DELETED. Attribution a client can declare is
// attribution an attacker can forge (T-09.3-18 / Pitfall 3), so the API client
// exposes no setter and neither does this seam. The old call sites
// (CreateAIScreen, CharacterCardImportService) are deleted with it.

/**
 * The SERVER-DERIVED creator of a character listing, or null when none is
 * known (a 404 from the route is "none", not a failure).
 */
export async function getCharacterCreator(
  listingId: string,
): Promise<StubCharacterCreator | null> {
  return socialBackend.getCharacterCreator(listingId);
}

/**
 * True when the SIGNED-IN caller is the server-derived creator of the listing.
 *
 * The comparison target is the caller, never an argument — accepting a user id
 * here would be the client-declared creator in another costume.
 */
export async function isCharacterCreator(listingId: string): Promise<boolean> {
  return socialBackend.isCharacterCreator(listingId);
}

// ── Reports (D-SOC-07) ────────────────────────────────────────────────────

/**
 * Report a post, comment, profile or listing.
 *
 * A repeat report is a `200` no-op returning the existing id. Reporting works
 * while socially banned (a banned user can still be a victim).
 */
export async function createReport(input: ReportInput): Promise<ReportResult> {
  const result = await socialBackend.createReport(input);
  log.info(`Reported ${input.targetType} ${input.targetId}`);
  return result;
}