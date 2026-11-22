/**
 * EditProfileScreen — edit the user's identity: display name, username, bio and
 * avatar (E13 / E14).
 *
 * Every field is CLOUD-CANONICAL as of 09.3 plan 02: `GET /v1/auth/me` returns
 * `username`, `bio`, `avatar_url` and `touAcceptedAt`; writes are
 *
 *   - `PATCH /v1/auth/me` — display_name + username + bio, ALL-OR-NOTHING
 *   - `POST /v1/auth/me/avatar` — upload, answers the served URL
 *   - `DELETE /v1/auth/me/avatar` — removal (the retired `PATCH { avatar_url }`
 *     path is refused with `400 avatar_url_not_accepted`, so it is never used)
 *
 * ── E14 CONTRACT HIGHLIGHTS ───────────────────────────────────────────────
 *   • Field order: Display Name → Username → Bio → Avatar.
 *   • Username: live format validation, lowercase-normalized as typed, and the
 *     NORMALIZED value is displayed so the user sees exactly what will be saved.
 *   • One PATCH writes every changed field. The server is all-or-nothing, so a
 *     partial failure NEVER reports success; the screen names the failing field
 *     and leaves every value as the user typed it (the fix is one edit).
 *   • A failed avatar upload reverts the preview to the SAVED avatar — the
 *     rejected image persists nowhere.
 *   • Reason codes are rendered through i18n, never raw.
 */

import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View,
  StyleSheet,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { launchImageLibrary } from 'react-native-image-picker';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useAppAlert } from '../contexts/AppAlertContext';
import { useBiometricLock } from '../contexts/BiometricLockContext';
import { useToast } from '../contexts/AppToastContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ThemedText } from '../components/themed/ThemedText';
import { ThemedButton } from '../components/themed/ThemedButton';
import { ThemedCard } from '../components/themed/ThemedCard';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { KeyboardAwareScrollView } from '../components/themed/KeyboardAwareScrollView';
import { ProfileAvatar } from '../components/profile/ProfileAvatar';
import AuthService, { AuthError } from '../services/auth/AuthService';
import ProfileExtrasService from '../services/profile/ProfileExtrasService';
import { createLogger } from '../utils/logger';

const log = createLogger('[EditProfileScreen]');

// ── Username rules (shared with registration, E15) ───────────────────────
/** The server's format rule: 3–24 chars, `[a-z0-9_]`, no leading/trailing `_`. */
const USERNAME_MIN = 3;
const USERNAME_MAX = 24;
const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;

/** Lowercase-normalize as typed, so the field shows exactly what will be saved. */
function normalizeUsername(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_]/g, '');
}

/** Classify a normalized handle against the local format rules. */
function usernameFormatError(
  value: string,
): 'usernameFormat' | 'usernameInvalid' | null {
  if (!value) return null; // empty is "not yet filled", not a format violation
  if (
    value.length < USERNAME_MIN ||
    value.length > USERNAME_MAX ||
    !/^[a-z0-9_]+$/.test(value)
  ) {
    return 'usernameFormat';
  }
  if (value.startsWith('_') || value.endsWith('_')) return 'usernameInvalid';
  return null;
}

/**
 * Map a server `errCode` on a profile write onto the profile namespace key that
 * owns its honest copy. Never a raw code in the UI.
 */
function rejectionKeyFor(code: string | undefined): string {
  switch (code) {
    case 'username_invalid':
      return 'usernameInvalid';
    case 'username_reserved':
      return 'usernameUnavailable';
    case 'username_taken':
      return 'usernameTaken';
    case 'bio_too_long':
      return 'bioTooLong';
    case 'content_rejected':
      return 'contentRejected';
    case 'moderation_unavailable':
      return 'moderationUnavailable';
    case 'rename_cooldown':
      return 'usernameCooldown';
    case 'social_banned':
      return 'profileFrozenBanner';
    case 'avatar_too_large':
    case 'avatar_unsupported_type':
    case 'avatar_unavailable':
      return 'avatarRejectedReason';
    default:
      return 'identitySaveFailed';
  }
}

export const EditProfileScreen: React.FC = () => {
  const { theme } = useAppTheme();
  const { bottom: safeBottom } = useSafeAreaInsets();
  const navigation = useNavigation();
  const { t } = useTranslation('profile');
  const { user, status, refreshUser } = useAuth();
  const { showAlert } = useAppAlert();
  const { showToast } = useToast();
  const { withExternalFlow } = useBiometricLock();

  // ── Form state ─────────────────────────────────────────────────────────
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  /** The last SERVER-confirmed avatar — the revert target on a failed upload. */
  const [savedAvatarUri, setSavedAvatarUri] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  /** Inline rejection for a specific field; null when the form is clean. */
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(
    null,
  );
  /** Set when the server refused a rename and supplied a cooldown date. */
  const [renameCooldownUntil, setRenameCooldownUntil] = useState<string | null>(null);

  const usernameRef = useRef<TextInput>(null);
  const bioRef = useRef<TextInput>(null);

  const frozen = false; // set from a banned-state read; see MyProfileScreen banner
  const formatError = usernameFormatError(username);
  const bioMax = 300;

  // ── Load current values ────────────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!user) return;
      try {
        // Cloud-canonical: every identity field comes from `/me` via
        // ProfileExtrasService (which promotes a legacy local row once). The
        // avatar is the SERVED url — there is no local data-URL copy any more.
        const extras = await ProfileExtrasService.getExtras(user.id);
        if (cancelled) return;
        setDisplayName(user.display_name ?? '');
        setUsername(normalizeUsername(extras.username || user.username || ''));
        setBio(extras.bio || user.bio || '');
        const served = extras.avatarUrl ?? user.avatar_url ?? null;
        setSavedAvatarUri(served);
        setAvatarUri(served);
        setLoaded(true);
      } catch (err) {
        log.error('Failed to load profile for editing:', err);
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // ── Avatar handling (E13) ──────────────────────────────────────────────
  const handlePickAvatar = async () => {
    if (frozen) return;
    try {
      const result = await withExternalFlow(() =>
        launchImageLibrary({
          mediaType: 'photo',
          includeBase64: true,
          quality: 0.8,
        }),
      );

      const asset = result.assets?.[0];
      if (!asset?.base64) return;

      const mimeType = asset.type ?? 'image/jpeg';
      // Client-side pre-check produces a LOCAL error with no network round trip.
      // The server cap stays authoritative.
      if (!/^image\/(png|jpe?g|webp)$/i.test(mimeType)) {
        setFieldError({ field: 'avatar', message: t('avatarTypeHint') });
        return;
      }
      const dataUrl = `data:${mimeType};base64,${asset.base64}`;
      // Preview immediately, then upload. On failure the preview reverts.
      setAvatarUri(dataUrl);
      setFieldError(null);
      try {
        const served = await ProfileExtrasService.setAvatar(dataUrl);
        // On pass the RETURNED url is the rendered source.
        const next = served ?? dataUrl;
        setAvatarUri(next);
        setSavedAvatarUri(next);
        await refreshUser();
      } catch (err) {
        // E13/E9: revert to the SAVED avatar and name the stored reason. The
        // rejected image persists nowhere.
        setAvatarUri(savedAvatarUri);
        const code = err instanceof AuthError ? err.code : undefined;
        setFieldError({
          field: 'avatar',
          message: t('avatarRejected', { reason: t(rejectionKeyFor(code)) }),
        });
      }
    } catch (err) {
      log.error('Failed to pick avatar:', err);
      setAvatarUri(savedAvatarUri);
      showAlert(t('common:error'), t('updateFailed', { message: '' }));
    }
  };

  /**
   * Remove the avatar through `DELETE /v1/auth/me/avatar`.
   *
   * No confirm (reversible by re-upload). The placeholder (initial letter) is
   * what `ProfileAvatar` renders for a null uri — never a broken image.
   */
  const handleRemoveAvatar = async () => {
    if (frozen) return;
    try {
      await ProfileExtrasService.removeAvatar();
      setAvatarUri(null);
      setSavedAvatarUri(null);
      await refreshUser();
    } catch (err) {
      log.error('Failed to remove avatar:', err);
      const code = err instanceof AuthError ? err.code : undefined;
      setFieldError({ field: 'avatar', message: t(rejectionKeyFor(code)) });
    }
  };

  // ── Save (E14: all-or-nothing, per-field failure reporting) ────────────
  const handleSave = useCallback(async () => {
    if (!user) return;
    if (frozen) return;

    if (!displayName.trim()) {
      setFieldError({ field: 'displayName', message: t('displayNameRequired') });
      return;
    }
    if (username && formatError) {
      setFieldError({ field: 'username', message: t(formatError) });
      return;
    }
    if (bio.length > bioMax) {
      setFieldError({ field: 'bio', message: t('bioTooLong') });
      return;
    }

    setIsSaving(true);
    setFieldError(null);
    try {
      // ONE PATCH for every changed field — the server is all-or-nothing.
      // Only changed fields are sent (pointer semantics): an untouched handle
      // must not be re-submitted (and cannot trip the rename cooldown).
      const changed: { display_name?: string; username?: string; bio?: string } = {};
      if (displayName.trim() !== (user.display_name ?? '')) {
        changed.display_name = displayName.trim();
      }
      if (username !== (user.username ?? '')) {
        changed.username = username;
      }
      if (bio.trim() !== (user.bio ?? '')) {
        changed.bio = bio.trim();
      }

      if (Object.keys(changed).length > 0) {
        await AuthService.updateProfile(changed);
      }
      await refreshUser();
      showToast(t('profileUpdated'));
      navigation.goBack();
    } catch (err) {
      log.error('Failed to save profile:', err);
      const code = err instanceof AuthError ? err.code : undefined;
      // Name the field the server refused so the fix is one edit. All values
      // stay exactly as typed — nothing is discarded.
      const field =
        code && (code.startsWith('username') || code === 'rename_cooldown')
          ? 'username'
          : code === 'bio_too_long'
            ? 'bio'
            : code && code.startsWith('avatar')
              ? 'avatar'
              : 'form';
      const message = t(rejectionKeyFor(code));
      setFieldError({ field, message });
      // A rename cooldown carries the SERVER's date — never a client timer.
      if (code === 'rename_cooldown') {
        setRenameCooldownUntil(readServerDate(err));
      }
    } finally {
      setIsSaving(false);
    }
  }, [
    user,
    frozen,
    displayName,
    username,
    bio,
    formatError,
    refreshUser,
    showToast,
    navigation,
    t,
  ]);

  // ── Guard: not signed in (after all hooks) ─────────────────────────────
  if (!user) {
    return (
      <ThemedView style={styles.container}>
        <ScreenHeader title={t('editTitle')} onBack={() => navigation.goBack()} />
        <View style={styles.notAuthed}>
          <ThemedText variant="muted">{t('signInHint')}</ThemedText>
        </View>
      </ThemedView>
    );
  }

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const inputStyle = {
    borderColor: theme.colors.border.default,
    backgroundColor: theme.colors.background.surface,
    color: theme.colors.text.primary,
  };
  const readOnly = frozen || isSaving;

  return (
    <ThemedView style={styles.container}>
      <ScreenHeader title={t('editTitle')} onBack={() => navigation.goBack()} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardAvoid}
      >
        <KeyboardAwareScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: 40 + safeBottom }]}
          keyboardShouldPersistTaps="handled"
        >
          {/* ── Frozen-while-banned banner (E10) ── */}
          {frozen && (
            <View
              style={[
                styles.frozenBanner,
                { backgroundColor: theme.colors.status.warningBg, borderColor: theme.colors.status.warning },
              ]}
            >
              <Icon name="alert-outline" size={16} color={theme.colors.status.warning} />
              <ThemedText size={12} style={{ color: theme.colors.status.warning, flex: 1 }}>
                {t('profileFrozenBanner')}
              </ThemedText>
            </View>
          )}

          {/* ── Avatar (E13) ── */}
          <View style={styles.avatarSection}>
            <ProfileAvatar name={displayName || username || '?'} uri={avatarUri} size={96} />
            <View style={styles.avatarActions}>
              <ThemedButton
                label={t('changeAvatar')}
                onPress={handlePickAvatar}
                variant="outline"
                icon="camera-outline"
                style={styles.avatarBtn}
                disabled={readOnly}
                testID="change-avatar-button"
              />
              {savedAvatarUri && (
                <ThemedButton
                  label={t('removeAvatar')}
                  onPress={handleRemoveAvatar}
                  variant="ghost"
                  icon="close"
                  style={styles.avatarBtn}
                  disabled={readOnly}
                />
              )}
            </View>
            <ThemedText size={11} variant="muted" hierarchy="caption">
              {t('avatarTypeHint')}
            </ThemedText>
            {fieldError?.field === 'avatar' && (
              <InlineFieldError message={fieldError.message} color={theme.colors.status.error} />
            )}
          </View>

          {/* ── Fields: Display Name → Username → Bio ── */}
          <ThemedCard style={styles.formCard}>
            {/* Display Name */}
            <View style={styles.fieldGroup}>
              <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
                {t('displayName')}
              </ThemedText>
              <TextInput
                style={[styles.input, inputStyle]}
                value={displayName}
                onChangeText={setDisplayName}
                placeholder={t('displayNamePlaceholder')}
                placeholderTextColor={theme.colors.text.muted}
                autoCapitalize="words"
                autoCorrect={false}
                returnKeyType="next"
                onSubmitEditing={() => usernameRef.current?.focus()}
                editable={!readOnly}
              />
              {fieldError?.field === 'displayName' && (
                <InlineFieldError message={fieldError.message} color={theme.colors.status.error} />
              )}
            </View>

            {/* Username */}
            <View style={styles.fieldGroup}>
              <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
                {t('username')}
              </ThemedText>
              <View style={styles.usernameRow}>
                <ThemedText variant="muted" size={15}>
                  @
                </ThemedText>
                <TextInput
                  ref={usernameRef}
                  style={[styles.input, inputStyle, styles.usernameInput]}
                  value={username}
                  onChangeText={text => setUsername(normalizeUsername(text))}
                  placeholder={t('usernamePlaceholder')}
                  placeholderTextColor={theme.colors.text.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  returnKeyType="next"
                  onSubmitEditing={() => bioRef.current?.focus()}
                  editable={!readOnly && !renameCooldownUntil}
                />
              </View>
              <ThemedText size={11} variant="muted" hierarchy="caption" style={styles.fieldHint}>
                {t('usernameHint')}
              </ThemedText>

              {/* Live format validation */}
              {formatError && (
                <InlineFieldError message={t(formatError)} color={theme.colors.status.error} />
              )}

              {/* Server-date rename cooldown — read-only, never a client timer. */}
              {renameCooldownUntil && (
                <InlineFieldError
                  message={t('usernameCooldown', { date: renameCooldownUntil })}
                  color={theme.colors.status.warning}
                />
              )}

              {/* Inline server rejection for the handle specifically */}
              {fieldError?.field === 'username' && !renameCooldownUntil && (
                <InlineFieldError message={fieldError.message} color={theme.colors.status.error} />
              )}

              {/* E16: optional explainer, own profile only */}
              <ThemedText size={11} variant="muted" hierarchy="caption">
                {t('usernameCurrentExplainer')}
              </ThemedText>
            </View>

            {/* Bio */}
            <View style={styles.fieldGroup}>
              <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
                {t('bio')}
              </ThemedText>
              <TextInput
                ref={bioRef}
                style={[styles.input, inputStyle, styles.bioInput]}
                value={bio}
                onChangeText={setBio}
                placeholder={t('bioPlaceholder')}
                placeholderTextColor={theme.colors.text.muted}
                multiline
                numberOfLines={4}
                textAlignVertical="top"
                editable={!readOnly}
              />
              <ThemedText
                size={11}
                variant={bio.length > bioMax ? 'disabled' : 'muted'}
                hierarchy="caption"
                style={styles.bioCounter}
              >
                {t('bioRemaining', { count: Math.max(0, bioMax - bio.length) })}
              </ThemedText>
              {fieldError?.field === 'bio' && (
                <InlineFieldError message={fieldError.message} color={theme.colors.status.error} />
              )}
            </View>
          </ThemedCard>

          {/* A form-level failure (e.g. all-or-nothing PATCH refused) */}
          {fieldError?.field === 'form' && (
            <InlineFieldError message={fieldError.message} color={theme.colors.status.error} />
          )}

          {/* ── Save ── */}
          <ThemedButton
            label={t('saveChanges')}
            onPress={handleSave}
            disabled={readOnly || status === 'loading'}
            icon="content-save-outline"
            style={styles.saveButton}
            testID="save-profile-button"
          />
        </KeyboardAwareScrollView>
      </KeyboardAvoidingView>
    </ThemedView>
  );
};

/** The shared inline rejection block (E9: one component, reason via i18n). */
const InlineFieldError: React.FC<{ message: string; color: string }> = ({
  message,
  color,
}) => (
  <View style={styles.inlineError}>
    <Icon name="alert-circle-outline" size={14} color={color} />
    <ThemedText size={12} style={{ color, flex: 1 }}>
      {message}
    </ThemedText>
  </View>
);

/**
 * Read the server's cooldown date from a `rename_cooldown` failure body.
 *
 * The wire carries the date; this never starts a client-side timer.
 */
function readServerDate(err: unknown): string | null {
  const body = (err as { body?: { until?: unknown } } | null)?.body;
  if (body && typeof body.until === 'string') return body.until;
  // The AuthError message may carry the human string; prefer the structured
  // field and fall back to undefined rather than inventing a date.
  return null;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  keyboardAvoid: {
    flex: 1,
  },
  scrollContent: {
    padding: 20,
  },
  frozenBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 16,
  },
  avatarSection: {
    alignItems: 'center',
    marginBottom: 20,
    gap: 14,
  },
  avatarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  avatarBtn: {
    minWidth: 130,
  },
  formCard: {
    gap: 16,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    marginBottom: 0,
  },
  fieldHint: {
    marginTop: 2,
  },
  inlineError: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 4,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 44,
  },
  usernameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  usernameInput: {
    flex: 1,
  },
  bioInput: {
    minHeight: 96,
  },
  bioCounter: {
    textAlign: 'right',
    marginTop: 2,
  },
  saveButton: {
    marginTop: 20,
  },
  notAuthed: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
});

export default EditProfileScreen;
