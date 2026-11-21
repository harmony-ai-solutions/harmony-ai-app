/**
 * BlockedUsersScreen — the "Blocked Users" settings sub-screen (E12).
 *
 * Lists every cloud user the local user has blocked, with avatar + name +
 * `@handle` + a one-tap Unblock action. Data comes from the SERVER block list
 * (`getBlockedUserIds`), and each id is resolved with the public-profile read.
 *
 * ── THE CORRECTNESS BUG THIS SCREEN USED TO HAVE ─────────────────────────
 * An id that failed to resolve was logged and SKIPPED, producing a blocked entry
 * the user could not unblock. Every blocked id now renders a row: an
 * unresolvable id shows `Unknown user` + the `?` avatar + a WORKING Unblock
 * (a blocked user must always be unblockable).
 *
 * Unblocking restores visibility but NOT follow edges (D-SOC-11) — the toast
 * says so. Unblock is a safety control, so it stays enabled even while the
 * caller is socially banned.
 */
import React, { useCallback, useState } from 'react';
import {
  StyleSheet,
  ScrollView,
  View,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/AppToastContext';
import { ThemedView } from '../../components/themed/ThemedView';
import { ThemedText } from '../../components/themed/ThemedText';
import { ThemedCard } from '../../components/themed/ThemedCard';
import { ThemedEmptyState } from '../../components/themed/ThemedEmptyState';
import { ThemedButton } from '../../components/themed/ThemedButton';
import { ScreenHeader } from '../../components/themed/ScreenHeader';
import { hapticLightPress } from '../../utils/haptics';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ProfileAvatar } from '../../components/profile/ProfileAvatar';
import * as SocialService from '../../services/social/SocialService';
import { createLogger } from '../../utils/logger';
import { hexToRgba } from '../../utils/colorUtils';

const log = createLogger('[BlockedUsersScreen]');

/** A blocked cloud user row. Resolution failure is a RENDERABLE state, not a skip. */
interface BlockedUserRow {
  blockedUserId: string;
  blockedDisplayName: string;
  blockedAvatarUrl: string | null;
  /** The public handle, when the profile resolved AND the wire supplied one. */
  blockedUsername?: string;
}

export const BlockedUsersScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { theme } = useAppTheme();
  const { t } = useTranslation('profile');
  const { showToast } = useToast();
  const [entries, setEntries] = useState<BlockedUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const loadBlocked = useCallback(async () => {
    try {
      setLoadError(false);
      setLoading(true);
      const blockedIds = await SocialService.getBlockedUserIds();
      // Resolve every blocked id, but NEVER drop one that fails: an unresolvable
      // id still needs a row so the user can unblock it.
      const rows: BlockedUserRow[] = await Promise.all(
        [...blockedIds].map(async (userId): Promise<BlockedUserRow> => {
          try {
            const profile = await SocialService.getPublicUserProfile(userId);
            return {
              blockedUserId: userId,
              blockedDisplayName: profile.displayName,
              blockedAvatarUrl: profile.avatarUrl,
              blockedUsername: profile.username,
            };
          } catch (err) {
            // A 404 here is also what a BLOCKED pair looks like (D-SOC-11), so
            // an honest placeholder is the only safe rendering — never an
            // inference about why the profile could not be read.
            log.warn(`Could not resolve blocked user ${userId}:`, err);
            return {
              blockedUserId: userId,
              blockedDisplayName: '',
              blockedAvatarUrl: null,
            };
          }
        }),
      );
      rows.sort((a, b) =>
        (a.blockedDisplayName || '').localeCompare(b.blockedDisplayName || ''),
      );
      setEntries(rows);
    } catch (err) {
      // A failed READ is not an empty block list — render an honest error + retry.
      log.error('Failed to load blocked users:', err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadBlocked();
    }, [loadBlocked]),
  );

  const handleUnblock = async (entry: BlockedUserRow) => {
    hapticLightPress();
    try {
      await SocialService.unblockUser(entry.blockedUserId);
      showToast(
        t('userUnblockedToast', {
          name: entry.blockedDisplayName || t('blockedUsersUnknown'),
        }),
      );
      // Edges are NOT restored (D-SOC-11) — say so, so a missing follow is not
      // mistaken for the unblock having failed.
      showToast(t('unblockEdgesNotRestored'));
      await loadBlocked();
    } catch (err) {
      log.warn('Failed to unblock user:', err);
      // Neutral, identical to any network failure — never hints at block state.
      showToast(t('userUnblockFailed'));
    }
  };

  if (!theme) return null;

  return (
    <ThemedView style={styles.container}>
      <ScreenHeader title={t('blockedUsersTitle')} onBack={() => navigation.goBack()} />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {loading ? (
          // E12: first-load spinner. Without it the screen showed an empty card
          // during the first read, which reads as "you blocked nobody".
          <View style={styles.loadingWrap} testID="blocked-users-loading">
            <ActivityIndicator color={theme.colors.accent.primary} />
          </View>
        ) : loadError ? (
          // A failed read is NOT the empty state.
          <ThemedEmptyState
            icon="alert-circle-outline"
            title={t('common:error')}
            subtitle={t('blockedUsersLoadFailed')}
            action={
              <ThemedButton
                label={t('common:retry')}
                onPress={loadBlocked}
                icon="refresh"
                testID="blocked-users-retry"
              />
            }
          />
        ) : entries.length === 0 ? (
          <ThemedEmptyState
            icon="account-cancel-outline"
            title={t('blockedUsersEmpty')}
            subtitle={t('blockedUsersEmptyHint')}
          />
        ) : (
          <ThemedCard elevated accentStripe style={styles.card}>
            {entries.map((entry, index) => {
              const resolved = !!entry.blockedDisplayName;
              const secondary = resolved
                ? entry.blockedUsername
                  ? `@${entry.blockedUsername}`
                  : null
                : t('blockedUsersUnknown');
              return (
                <View key={entry.blockedUserId}>
                  {index > 0 && (
                    <View
                      style={[
                        styles.separator,
                        { backgroundColor: hexToRgba(theme.colors.border.default, 0.3) },
                      ]}
                    />
                  )}
                  <View style={styles.row}>
                    <ProfileAvatar
                      name={entry.blockedDisplayName || '?'}
                      uri={entry.blockedAvatarUrl}
                      size={44}
                    />
                    <View style={styles.rowText}>
                      <ThemedText size={15} weight="bold" numberOfLines={1}>
                        {resolved ? entry.blockedDisplayName : t('blockedUsersUnknown')}
                      </ThemedText>
                      {secondary ? (
                        <ThemedText variant="muted" size={12} numberOfLines={1}>
                          {secondary}
                        </ThemedText>
                      ) : null}
                    </View>
                    <TouchableOpacity
                      onPress={() => handleUnblock(entry)}
                      activeOpacity={0.7}
                      style={[
                        styles.unblockButton,
                        {
                          backgroundColor: hexToRgba(theme.colors.accent.primary, 0.15),
                          borderColor: hexToRgba(theme.colors.accent.primary, 0.4),
                        },
                      ]}
                      testID={`unblock-user-${entry.blockedUserId}`}
                      accessibilityRole="button"
                    >
                      <Icon
                        name="shield-account-outline"
                        size={16}
                        color={theme.colors.accent.primary}
                      />
                      <ThemedText variant="accent" size={13} weight="medium">
                        {t('blockedUsersUnblock')}
                      </ThemedText>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </ThemedCard>
        )}
      </ScrollView>
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
    gap: 16,
  },
  loadingWrap: {
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    gap: 0,
    padding: 0,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 72,
  },
  unblockButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
