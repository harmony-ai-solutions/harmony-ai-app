/**
 * ProfileExtrasService — per-user profile extras (username, bio, avatar),
 * now CLOUD-CANONICAL (Phase 09.3, SOC-21).
 *
 * The cloud `GET /v1/auth/me` profile carries all three fields as of plan 02:
 * `username`, `bio`, `avatar_url` and `touAcceptedAt`. The write paths are:
 *
 *   - `PATCH /v1/auth/me` — username + bio (+ display_name), all-or-nothing
 *   - `POST /v1/auth/me/avatar` — upload, answers the served URL
 *   - `DELETE /v1/auth/me/avatar` — removal (the PATCH `avatar_url` write is
 *     RETIRED and refuses with `400 avatar_url_not_accepted`)
 *
 * ── THE ONE-SHOT LOCAL PROMOTION (recorded planning choice) ───────────────
 * Before 09.3 this module persisted extras per-device in AsyncStorage under
 * `@soulbits_profile/<userId>` (deliberately the old UserProfileStore key so
 * existing dev devices kept their data). Those rows are now a MIGRATION SOURCE,
 * not a store: on the FIRST successful cloud read, if the cloud username/bio/
 * avatar are all empty AND a local row exists, the local values are PATCHed up
 * once and the local row is then discarded. After that this module never reads
 * AsyncStorage again — the cloud is canonical.
 *
 * Honest failures: every write rethrows (no fake success). Avatar removal calls
 * the DELETE endpoint; it does not send an empty `avatar_url`.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import AuthService from '../auth/AuthService';
import { createLogger } from '../../utils/logger';

const log = createLogger('[ProfileExtrasService]');

/** Storage prefix — the pre-09.3 per-device key, now promote-then-discard. */
const STORAGE_PREFIX = '@soulbits_profile';
/** Marker recording that a user's local extras have already been promoted. */
const PROMOTED_PREFIX = '@soulbits_profile_promoted';
/** In-process guard so two concurrent reads promote only once. */
const promoting = new Set<string>();

/** Per-user profile extras (the cloud-canonical shape). */
export interface ProfileExtras {
  username: string;
  bio: string;
  /** The SERVED avatar URL, or null when none is set. */
  avatarUrl: string | null;
}

const EMPTY_EXTRAS: ProfileExtras = { username: '', bio: '', avatarUrl: null };

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}/${userId}`;
}

function promotedKey(userId: string): string {
  return `${PROMOTED_PREFIX}/${userId}`;
}

/** Read a legacy local row, defensively. Used ONLY by the one-shot promotion. */
async function readLegacyExtras(userId: string): Promise<{
  username: string;
  bio: string;
  avatarDataUrl: string | null;
} | null> {
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const rec = parsed as Record<string, unknown>;
    return {
      username: typeof rec.username === 'string' ? rec.username.trim() : '',
      bio: typeof rec.bio === 'string' ? rec.bio.trim() : '',
      avatarDataUrl: typeof rec.avatarDataUrl === 'string' ? rec.avatarDataUrl : null,
    };
  } catch (error) {
    log.error(`Failed to read legacy profile extras for ${userId}:`, error);
    return null;
  }
}

/** Delete the legacy row and stamp the promoted marker. */
async function discardLegacyExtras(userId: string): Promise<void> {
  try {
    await AsyncStorage.multiRemove([storageKey(userId), promotedKey(userId)]);
    await AsyncStorage.setItem(promotedKey(userId), '1');
  } catch (error) {
    // A failed cleanup is not a functional failure — the cloud is already the
    // source of truth. Log and move on; a later read will retry the discard.
    log.warn(`Failed to discard legacy profile extras for ${userId}:`, error);
  }
}

/**
 * Promote a legacy local row into the cloud ONCE, when the cloud fields are all
 * empty and no promotion has happened yet. Best-effort: a failed promotion must
 * never block reading the (empty but honest) cloud profile.
 */
async function maybePromote(userId: string, cloud: ProfileExtras): Promise<ProfileExtras> {
  const cloudEmpty = !cloud.username && !cloud.bio && !cloud.avatarUrl;
  if (!cloudEmpty) return cloud;

  try {
    if (await AsyncStorage.getItem(promotedKey(userId))) return cloud;
  } catch {
    return cloud;
  }

  if (promoting.has(userId)) return cloud;
  promoting.add(userId);
  try {
    const legacy = await readLegacyExtras(userId);
    if (!legacy || (!legacy.username && !legacy.bio && !legacy.avatarDataUrl)) {
      // Nothing to promote — remember that, so we never scan again.
      await AsyncStorage.setItem(promotedKey(userId), '1').catch(() => undefined);
      return cloud;
    }

    let avatarUrl = cloud.avatarUrl;
    if (legacy.avatarDataUrl) {
      try {
        avatarUrl = (await AuthService.uploadAvatar(legacy.avatarDataUrl)) ?? avatarUrl;
      } catch (error) {
        log.warn(`Avatar promotion failed for ${userId} (kept cloud value):`, error);
      }
    }

    if (legacy.username || legacy.bio) {
      try {
        // display_name is deliberately omitted — this promotion owns only the
        // identity fields it migrated, so it cannot clobber a name the user set
        // on another device.
        await AuthService.updateProfile({
          ...(legacy.username ? { username: legacy.username } : {}),
          ...(legacy.bio ? { bio: legacy.bio } : {}),
        });
      } catch (error) {
        // A rejected promotion (e.g. the local handle is already taken) leaves
        // the cloud untouched. Discard anyway: the user can set a fresh handle
        // in Edit Profile, and retrying a permanently-invalid value forever
        // would be worse than the one lost local draft.
        log.warn(`Profile extras promotion failed for ${userId}:`, error);
      }
    }

    await discardLegacyExtras(userId);
    return {
      username: legacy.username || cloud.username,
      bio: legacy.bio || cloud.bio,
      avatarUrl,
    };
  } finally {
    promoting.delete(userId);
  }
}

/**
 * Load the user's profile extras from the cloud (`GET /v1/auth/me`), promoting a
 * legacy local row once if the cloud is empty.
 *
 * Returns the empty shape when the cloud read fails — callers render their
 * honest empty state rather than a fabricated value. This is a read: a failed
 * read must not surface as "you have no username" on a screen that would then
 * invite the user to set one it already has. Callers that need the distinction
 * should use `AuthService.getProfile()` directly.
 */
async function getExtras(userId: string): Promise<ProfileExtras> {
  try {
    const profile = await AuthService.getProfile();
    const cloud: ProfileExtras = {
      username: profile.username ?? '',
      bio: profile.bio ?? '',
      avatarUrl: profile.avatar_url ?? null,
    };
    return await maybePromote(userId, cloud);
  } catch (error) {
    log.error(`Failed to load cloud profile extras for ${userId}:`, error);
    return { ...EMPTY_EXTRAS };
  }
}

/**
 * Save the user's identity fields in ONE all-or-nothing `PATCH /v1/auth/me`.
 *
 * Only the fields the caller actually wants written should be supplied; an
 * omitted field is unchanged (pointer semantics). A non-image avatar change is
 * NOT accepted here — use {@link uploadAvatar} / {@link removeAvatar}.
 *
 * @throws Rethrows the server failure (an `AuthError` carrying the `errCode`).
 *         There is no fake success: the caller reports which field failed.
 */
async function saveExtras(
  _userId: string,
  fields: { username?: string; bio?: string },
): Promise<void> {
  await AuthService.updateProfile({
    ...(fields.username !== undefined ? { username: fields.username.trim() } : {}),
    ...(fields.bio !== undefined ? { bio: fields.bio.trim() } : {}),
  });
  log.info('Saved profile identity fields');
}

/**
 * Upload a new avatar (base64 data URL) and return the SERVED url.
 * @throws Rethrows the server failure (413/415/503/403 with its `errCode`).
 */
async function setAvatar(imageDataUrl: string): Promise<string | null> {
  const url = await AuthService.uploadAvatar(imageDataUrl);
  log.info('Uploaded profile avatar');
  return url;
}

/**
 * Remove the user's avatar via `DELETE /v1/auth/me/avatar`.
 *
 * Idempotent server-side, so a double-fire never surfaces as a failure.
 * @throws Rethrows the server failure.
 */
async function removeAvatar(): Promise<void> {
  await AuthService.removeAvatar();
  log.info('Removed profile avatar');
}

export default {
  getExtras,
  saveExtras,
  setAvatar,
  removeAvatar,
};
