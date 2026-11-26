/**
 * MyListingsScreen — the user's published marketplace items: edit / delist /
 * re-list, sales counts, price or Free, and (D-MKT-08) WHY a listing was removed.
 *
 * Data: MarketplaceService.getMyListings() on focus. It is the only response
 * that carries the creator-only `removalReason`.
 *
 * Honest states: loading spinner · failed read → honest error + retry (never a
 * silent empty) · empty → ThemedEmptyState.
 */
import React, { useCallback, useState } from 'react';
import { FlatList, View, Text, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTranslation } from 'react-i18next';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useAppTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/AppToastContext';
import { useAppAlert } from '../contexts/AppAlertContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { ThemedEmptyState } from '../components/themed/ThemedEmptyState';
import { ThemedButton } from '../components/themed/ThemedButton';
import { ListingManageRow } from '../components/market/ListingManageRow';
import { hexToRgba } from '../utils/colorUtils';
import {
  getMyListings,
  delistListing,
  relistListing,
  type MarketplaceListingSummary,
} from '../services/marketplace/MarketplaceService';
import { kindToLegacyItemType } from '../utils/marketTypes';

export const MyListingsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { t } = useTranslation('market');
  const { theme } = useAppTheme();
  const { user: authUser } = useAuth();
  const { showToast } = useToast();
  const { showAlert } = useAppAlert();

  /**
   * A10 — the creator-earnings entry renders ONLY once auth has hydrated.
   *
   * `useAuth().user` is non-null only after the profile read has resolved, so
   * gating on it prevents the flash of a creator-only link to a signed-out or
   * still-loading user. An unknown state renders NO entry rather than a
   * speculative one; direct navigation without earnings data still lands on the
   * screen's documented empty state, never an error shell.
   */
  const showEarningsEntry = Boolean(authUser);

  const [listings, setListings] = useState<MarketplaceListingSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      setListings(await getMyListings());
    } catch {
      // A failed read must never leave stale rows that look current.
      setListings([]);
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const retry = useCallback(() => {
    setIsLoading(true);
    void load();
  }, [load]);

  const handleDelist = async (listing: MarketplaceListingSummary) => {
    try {
      await delistListing(listing.id);
      setListings(prev =>
        prev.map(p => (p.id === listing.id ? { ...p, status: 'removed' as const } : p)),
      );
      showToast(t('delist'));
      // A self-delist has no moderator reason; reload so the reason block
      // reflects the server's actual state rather than a guessed one.
      void load();
    } catch {
      showToast(t('publishFailed'));
    }
  };

  const handleRelist = async (listing: MarketplaceListingSummary) => {
    try {
      await relistListing(listing.id);
      setListings(prev =>
        prev.map(p => (p.id === listing.id ? { ...p, status: 'active' as const } : p)),
      );
      showToast(t('relist'));
    } catch {
      showToast(t('publishFailed'));
    }
  };

  const confirmDelist = (listing: MarketplaceListingSummary) => {
    showAlert(
      t('delist'),
      t('buyersKeepCopy'),
      [
        { text: t('buyCancel'), style: 'cancel' },
        {
          text: t('delist'),
          style: 'destructive',
          onPress: () => handleDelist(listing),
        },
      ],
      { icon: 'close-circle-outline' },
    );
  };

  if (!theme) return null;

  const accent = theme.colors.accent.primary;

  return (
    <ThemedView variant="base" style={styles.container}>
      <ScreenHeader
        title={t('myListingsTitle')}
        onBack={() => navigation.goBack()}
        titleRight={
          <View style={styles.headerActions}>
            {showEarningsEntry ? (
              <Pressable
                onPress={() => navigation.navigate('CreatorEarnings')}
                accessibilityRole="button"
                accessibilityLabel={t('earningsEntryAccessibilityLabel')}
                testID="my-listings-earnings-entry"
                style={[styles.earningsBtn, { borderColor: hexToRgba(accent, 0.4) }]}
              >
                <Icon name="chart-line" size={15} color={accent} />
                <Text style={[styles.earningsBtnText, { color: accent }]} numberOfLines={1}>
                  {t('earningsEntry')}
                </Text>
              </Pressable>
            ) : null}
            <ThemedButton
              label={t('sell')}
              variant="secondary"
              icon="plus"
              onPress={() => navigation.navigate('MarketplacePublish', {})}
              style={styles.sellBtn}
            />
          </View>
        }
      />
      <FlatList
        style={styles.list}
        data={listings}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          isLoading ? (
            <View style={styles.centered}>
              <ActivityIndicator size="large" color={theme.colors.accent.primary} />
            </View>
          ) : loadError ? (
            <ThemedEmptyState
              icon="cloud-off-outline"
              title={t('browseFailed')}
              subtitle={t('sourcePickerErrorBody')}
              action={
                <ThemedButton
                  label={t('retryAction')}
                  variant="secondary"
                  icon="reload"
                  onPress={retry}
                />
              }
            />
          ) : (
            <ThemedEmptyState
              icon="storefront-outline"
              title={t('listingsEmpty')}
              subtitle={t('listingsEmptyHint')}
            />
          )
        }
        renderItem={({ item }) => (
          <ListingManageRow
            title={item.title}
            // `null` for an unresolvable kind → the row shows its neutral
            // glyph rather than borrowing the character icon.
            itemType={kindToLegacyItemType(item.kind)}
            priceCoins={item.priceCoins}
            // Pass the status THROUGH as received. Forcing a fallback here is
            // what let an absent status render as "Active".
            status={item.status}
            salesCount={item.salesCount}
            removalReason={item.removalReason ?? null}
            t={t}
            onEdit={() => navigation.navigate('MarketplacePublish', { listingId: item.id })}
            onToggleStatus={() =>
              item.status === 'removed' ? handleRelist(item) : confirmDelist(item)
            }
            onEditAndRepublish={() =>
              // Editing re-enters auto-moderation (D-MKT-05).
              navigation.navigate('MarketplacePublish', { listingId: item.id })
            }
          />
        )}
      />
    </ThemedView>
  );
};

export default MyListingsScreen;

const styles = StyleSheet.create({
  container: { flex: 1 },
  list: { flex: 1 },
  listContent: { padding: 20, flexGrow: 1 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 80,
  },
  sellBtn: { paddingHorizontal: 12 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  earningsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: 120,
  },
  earningsBtnText: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
});
