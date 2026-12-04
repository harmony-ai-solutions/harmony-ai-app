/**
 * NotificationsScreen — the user's notification feed (cloud-backed, 09.4).
 *
 * ## Rows are structured ingredients
 *
 * The server sends NO rendered sentence (D-NTF-17). A row carries `type`,
 * `actorName`, `targetName` and `actorCount`, and this screen composes the
 * localized string from `notifications.types.<type>` — plural variant when
 * `actorCount > 1`. That is why one row renders correctly in any language.
 *
 * ## Paging
 *
 * Keyset, newest-first. `onEndReached` requests the next page with the opaque
 * `nextCursor` and stops when the server returns `null` (exactly the exhausted
 * signal — never "a short page").
 *
 * ## Behaviour retained from the stub build
 *
 * Opening the feed marks everything read (D-NTF-16, badge clears) and
 * pull-to-refresh still reloads from the top. Both are unchanged user-facing
 * contracts.
 *
 * ## Blocked users
 *
 * The SERVER filters blocked actors at read time, for the list and the unread
 * count through the same filter instance (D-NTF-20). This screen therefore
 * renders server rows as-is; there is no second client-side filter to disagree
 * with the badge.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  FlatList,
  RefreshControl,
  ActivityIndicator,
  TouchableOpacity,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../contexts/ThemeContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ThemedText } from '../components/themed/ThemedText';
import { ThemedEmptyState } from '../components/themed/ThemedEmptyState';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { ProfileAvatar } from '../components/profile/ProfileAvatar';
import { hexToRgba } from '../utils/colorUtils';
import { formatPostDate } from '../utils/dateFormat';
import { createLogger } from '../utils/logger';
import { notificationService } from '../services/social/NotificationService';
import type { NotificationRow, NotificationTypeValue } from '../services/social/NotificationService';
import { routeForType } from '../services/push/fcmHandler';
import type { SocialPushPayload } from '../services/push/fcmHandler';

const log = createLogger('[NotificationsScreen]');

const NS = 'notifications';

/** Page size requested per fetch. */
const PAGE_SIZE = 20;

/** Per-type icon (the pre-09.4 `typeIcon` hints, extended for the taxonomy). */
function typeIcon(type: NotificationTypeValue): string {
  switch (type) {
    case 'follow':
      return 'account-plus-outline';
    case 'profile_like':
    case 'image_like':
    case 'post_like':
      return 'heart-outline';
    case 'image_comment':
    case 'post_comment':
      return 'comment-outline';
    case 'listing_sold':
      return 'tag-outline';
    case 'listing_purchased':
      return 'cart-outline';
    case 'update_available':
      return 'update';
    case 'welcome':
      return 'hand-wave-outline';
    default:
      return 'bell-outline';
  }
}

export const NotificationsScreen: React.FC = () => {
  const { theme } = useAppTheme();
  const { bottom: safeBottom } = useSafeAreaInsets();
  const { t } = useTranslation(NS);
  const navigation = useNavigation<any>();

  const [items, setItems] = useState<NotificationRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** Opaque cursor for the next page; `null` means the feed is exhausted. */
  const nextCursorRef = useRef<string | null>(null);
  /** Guards against concurrent onEndReached firings. */
  const loadingRef = useRef(false);

  /** Fetch the first page from the top (refresh / mount). */
  const loadFirstPage = useCallback(async () => {
    try {
      setError(null);
      const page = await notificationService.list({ limit: PAGE_SIZE });
      setItems(page.rows);
      nextCursorRef.current = page.nextCursor;
    } catch (err) {
      log.error('Failed to load notifications:', err);
      setError(t('loadFailed'));
    } finally {
      setInitialLoading(false);
    }
  }, [t]);

  /** Fetch the next page, appending. No-op once the cursor is null. */
  const loadMore = useCallback(async () => {
    const cursor = nextCursorRef.current;
    if (!cursor || loadingRef.current) return;
    loadingRef.current = true;
    setLoadingMore(true);
    try {
      const page = await notificationService.list({ limit: PAGE_SIZE, cursor });
      setItems(prev => [...prev, ...page.rows]);
      nextCursorRef.current = page.nextCursor;
    } catch (err) {
      log.error('Failed to load more notifications:', err);
      // Keep the cursor so a retry is possible; surface a non-destructive hint.
      setError(t('loadMoreFailed'));
    } finally {
      loadingRef.current = false;
      setLoadingMore(false);
    }
  }, [t]);

  // Load on mount, then mark everything read on open (the badge clears).
  useEffect(() => {
    void (async () => {
      await loadFirstPage();
      void notificationService.refreshUnread();
      try {
        await notificationService.markAllRead();
      } catch (err) {
        log.warn('markAllRead-on-open failed (non-fatal):', err);
      }
    })();
  }, [loadFirstPage]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadFirstPage();
    void notificationService.refreshUnread();
    setRefreshing(false);
  }, [loadFirstPage]);

  if (!theme) return null;

  const accent = theme.colors.accent.primary;

  /**
   * Compose the localized sentence from structured fields.
   *
   * `count` is the number of OTHERS (actorCount - 1) so "Ada and 6 others"
   * reads correctly for actorCount 7. The plural key is chosen on
   * `actorCount > 1`.
   */
  const renderText = (item: NotificationRow): string => {
    const base = `${NS}.types.${item.type}`;
    const fields = {
      actor: item.actorName || t('someone'),
      target: item.targetName ? ` "${item.targetName}"` : '',
      count: Math.max(item.actorCount - 1, 0),
    };
    if (item.actorCount > 1) {
      const plural = t(`${base}.pluralBody`, fields);
      // i18next returns the key itself when a plural variant is missing.
      if (plural && plural !== `${base}.pluralBody`) return plural;
    }
    return t(`${base}.body`, fields);
  };

  /**
   * Row tap → mark read, then deep-link for the types that have a real
   * destination (09.4 / defect D6). The mapping is SINGLE-SOURCED through
   * `routeForType` — the same closed per-type map the push tap uses — so the
   * two legs can never disagree. `{name:'Notifications'}` means "the feed",
   * and a row press already IS the feed, so navigating there would be a
   * pointless self-push; we do nothing for those types.
   */
  const onRowPress = (item: NotificationRow) => {
    if (!item.isRead) {
      void notificationService.markRead(item.id).catch(err => {
        log.warn('markRead failed (non-fatal):', err);
      });
      setItems(prev =>
        prev.map(r => (r.id === item.id ? { ...r, isRead: true } : r)),
      );
    }

    // Adapt the row to the push-payload shape using ONLY its real fields — no
    // fabricated values. `null` fields are the payload's own "absent" markers.
    const payload: SocialPushPayload = {
      type: item.type,
      targetId: item.targetId,
      actorName: item.actorName,
      targetName: item.targetName,
      actorCount: item.actorCount,
      unreadCount: null,
    };
    const route = routeForType(payload);
    if (route.name === 'MarketplaceItemDetail') {
      navigation.navigate('MarketplaceItemDetail', {
        listingId: route.params.listingId,
      });
    }
  };

  const renderRow = (item: NotificationRow) => {
    const unread = !item.isRead;
    return (
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => onRowPress(item)}
        style={[
          styles.row,
          unread && { backgroundColor: hexToRgba(accent, 0.08) },
        ]}
      >
        <ProfileAvatar
          name={item.actorName || '?'}
          uri={null}
          size={40}
          showRing={false}
        />
        <View style={styles.rowBody}>
          <View style={styles.rowTextLine}>
            <Icon
              name={typeIcon(item.type)}
              size={14}
              color={accent}
              style={styles.rowIcon}
            />
            <ThemedText variant="secondary" size={13} style={styles.rowText}>
              {renderText(item)}
            </ThemedText>
          </View>
          <ThemedText variant="muted" size={11} style={styles.rowTime}>
            {formatPostDate(item.createdAt)}
          </ThemedText>
        </View>
        {unread && (
          <View style={[styles.unreadDot, { backgroundColor: accent }]} />
        )}
      </TouchableOpacity>
    );
  };

  return (
    <ThemedView variant="base" style={styles.container}>
      <ScreenHeader title={t('title')} onBack={() => navigation.goBack()} />

      {initialLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={accent} />
        </View>
      ) : (
        <FlatList
          style={{ flex: 1 }}
          data={items}
          keyExtractor={item => item.id}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: safeBottom + 24 },
          ]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[accent]}
              tintColor={accent}
              progressBackgroundColor={theme.colors.background.surface}
            />
          }
          onEndReached={() => {
            void loadMore();
          }}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footer}>
                <ActivityIndicator color={accent} size="small" />
              </View>
            ) : error && items.length > 0 ? (
              <TouchableOpacity
                onPress={() => {
                  setError(null);
                  void loadMore();
                }}
                style={styles.footer}
              >
                <ThemedText variant="muted" size={12}>
                  {t('loadMoreFailed')} · {t('retry')}
                </ThemedText>
              </TouchableOpacity>
            ) : null
          }
          ListEmptyComponent={
            error ? (
              <View style={styles.empty}>
                <ThemedEmptyState
                  icon="alert-circle-outline"
                  title={t('loadFailed')}
                  subtitle={t('retry')}
                  style={styles.empty}
                />
                <TouchableOpacity
                  onPress={() => {
                    setInitialLoading(true);
                    void loadFirstPage();
                  }}
                  style={styles.retryButton}
                >
                  <ThemedText size={13} style={{ color: accent }}>
                    {t('retry')}
                  </ThemedText>
                </TouchableOpacity>
              </View>
            ) : (
              <ThemedEmptyState
                icon="bell-outline"
                title={t('empty')}
                subtitle={t('emptyHint')}
                style={styles.empty}
              />
            )
          }
          renderItem={({ item }) => renderRow(item)}
        />
      )}
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  empty: {
    paddingVertical: 48,
  },
  retryButton: {
    alignSelf: 'center',
    paddingVertical: 8,
  },
  footer: {
    paddingVertical: 16,
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    marginBottom: 6,
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowTextLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowIcon: {
    flexShrink: 0,
  },
  rowText: {
    flex: 1,
  },
  rowTime: {
    marginTop: 1,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});

export default NotificationsScreen;
