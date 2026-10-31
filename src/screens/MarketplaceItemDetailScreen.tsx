/**
 * MarketplaceItemDetailScreen — preview any marketplace listing and Acquire it
 * (Buy for N SOULs or Get Free). The stub marketplace delivers a content asset
 * into the library on success (My Library); there is no local character clone
 * materialization — acquisition is honest: owned state flips ONLY on success.
 */

import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Image,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/AppToastContext';
import { useAppAlert } from '../contexts/AppAlertContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { ThemedButton } from '../components/themed/ThemedButton';
import { FreeBadge } from '../components/market/FreeBadge';
import { hexToRgba } from '../utils/colorUtils';
import { createDataURL } from '../database/base64';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  getListing,
  getLibrary,
  getMyListings,
  acquire,
  type MarketplaceListingDetail,
} from '../services/marketplace/MarketplaceService';
import {
  flowFromQuotaError,
  hasWebUpgrade,
  openManageSubscription,
} from '../services/payments/paymentActions';
import { itemTypeIcon, formatSoulPrice } from '../utils/marketTypes';
import { purchasesEnabled } from '../services/variant/purchaseAccess';
import type { RootStackParamList } from '../navigation/AppNavigator';

type RouteParams = RouteProp<RootStackParamList, 'MarketplaceItemDetail'>;

export const MarketplaceItemDetailScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<RouteParams>();
  const { listingId } = route.params;
  const { t } = useTranslation('market');
  const { theme } = useAppTheme();
  const { showToast } = useToast();
  const { showAlert } = useAppAlert();
  const { bottom: safeBottom } = useSafeAreaInsets();

  // Store variant (plan 7-14): purchases are disabled at launch — every PAID
  // acquire action is hidden (free claims stay; the listing remains browsable).
  const canPurchase = purchasesEnabled();

  const [listing, setListing] = useState<MarketplaceListingDetail | null>(null);
  const [owned, setOwned] = useState(false);
  const [isSeller, setIsSeller] = useState(false);
  const [loading, setLoading] = useState(true);
  const [acquiring, setAcquiring] = useState(false);

  const load = useCallback(async () => {
    try {
      const detail = await getListing(listingId);
      setListing(detail);
      // Owned state is derived honestly from the stub library (never assumed).
      const library = await getLibrary();
      setOwned(library.some(e => e.listingId === listingId));
      const mine = await getMyListings();
      setIsSeller(mine.some(l => l.id === listingId));
    } catch (err) {
      setListing(null);
    } finally {
      setLoading(false);
    }
  }, [listingId]);

  React.useEffect(() => {
    load();
  }, [load]);

  /**
   * Open the Buy-Bits surface, handing over the 402 payload so the screen can
   * cite the real remaining balance and offer the web upgrade when one exists.
   */
  const openBuyCoins = useCallback(
    (quota?: { coinsAvailable: number; upgradeUrl: string } | null) => {
      navigation.navigate('BuyCoins', quota ? { quota } : undefined);
    },
    [navigation],
  );

  const doAcquire = async () => {
    if (!listing) return;
    setAcquiring(true);
    try {
      await acquire(listing.id);
      // Owned flips ONLY on success — the D1-1 fake-success `finally` bug is
      // gone by construction.
      setOwned(true);
      showToast(t('acquireSuccess').replace('{{name}}', listing.title));
      // Non-character listings (text/theme — no frozen card to materialize)
      // deliver a content asset straight into MyLibrary — keep that honest
      // post-acquire navigation. `kind` is the wire truth; the snapshot-null
      // check is a defensive fallback for older shapes.
      if (listing.kind ? listing.kind !== 'character_card' : !listing.snapshot) {
        navigation.navigate('MyLibrary');
        return;
      }
      // Character acquisitions would deep-link to the materialized profile.
      // TODO(backend): when the marketplace backend materializes acquired
      // character cards into local profiles
      // (20-Backend-Concept-Marketplace-Profile.md §7), restore post-acquire
      // deep-linking to the AI profile:
      //   navigation.navigate('AIProfile', { profileId: outcome.profileId });
      // (The future backend acquire returns the materialized profileId; the
      // stub's AcquireResult only carries deliveredEntryId/deliveredAssetId.)
      // Until then, character copies land in MyLibrary like every other asset.
      navigation.navigate('MyLibrary');
    } catch (err) {
      // 402 quota_exceeded (plan 09-02 contract): title 'Not enough Bits', body
      // citing the REMAINING balance (which may be NEGATIVE post-clawback), and
      // a primary 'Buy Bits' CTA into BuyCoinsScreen. The web upgradeUrl is
      // offered instead when the backend supplies one.
      const quota = flowFromQuotaError(err);
      if (quota) {
        const buttons: { text: string; onPress?: () => void; style?: 'cancel' }[] = [];
        if (hasWebUpgrade(quota)) {
          buttons.push({
            text: t('wallet:manageSubscription'),
            onPress: () => {
              void openManageSubscription(quota.upgradeUrl);
            },
          });
        }
        buttons.push({
          text: t('wallet:buyBits'),
          onPress: () => openBuyCoins(quota),
        });
        buttons.push({ text: t('buyCancel'), style: 'cancel' });
        showAlert(
          t('wallet:negativeBalanceTitle'),
          t('insufficientBodyCoins', { available: quota.coinsAvailable }),
          buttons,
          { icon: 'diamond-stone' },
        );
      } else {
        showToast(t('acquireFailed'));
      }
    } finally {
      setAcquiring(false);
    }
  };

  const handleAcquire = async () => {
    if (!listing) return;
    // Paid items → confirm first; free items → straight in.
    if (listing.priceSouls > 0) {
      showAlert(
        t('acquireTitle').replace('{{name}}', listing.title),
        t('acquireBody')
          .replace('{{name}}', listing.title)
          .replace('{{priceText}}', `${formatSoulPrice(listing.priceSouls)} Souls`),
        [
          { text: t('buyCancel'), style: 'cancel' },
          { text: t('acquireConfirm').replace('{{price}}', formatSoulPrice(listing.priceSouls)), onPress: doAcquire },
        ],
        { icon: 'storefront-outline', blockBackdropDismiss: true },
      );
      return;
    }
    await doAcquire();
  };
  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;

  if (loading) {
    return (
      <ThemedView variant="base" style={styles.container}>
        <ScreenHeader title={t('title')} onBack={() => navigation.goBack()} />
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={accent} />
        </View>
      </ThemedView>
    );
  }

  if (!listing) {
    return (
      <ThemedView variant="base" style={styles.container}>
        <ScreenHeader title={t('title')} onBack={() => navigation.goBack()} />
        <View style={styles.centered}>
          <Text style={{ color: theme.colors.text.muted }}>{t('noListingsTitle')}</Text>
        </View>
      </ThemedView>
    );
  }

  const typeIcon = itemTypeIcon('character'); // stub feed = character cards
  const priceText = listing.priceSouls > 0 ? formatSoulPrice(listing.priceSouls) : t('priceFree');
  const isFree = listing.priceSouls === 0;

  return (
    <ThemedView variant="base" style={styles.container}>
      <ScreenHeader
        title={listing.title}
        subtitle={t('itemTypeCharacter')}
        onBack={() => navigation.goBack()}
      />

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: safeBottom + 120 }]}>
        {/* Preview */}
        <View
          style={[
            styles.previewCard,
            { backgroundColor: hexToRgba(baseHex, 0.5), borderColor: hexToRgba(accent, 0.25) },
          ]}
        >
          <View style={[styles.previewMedia, { borderColor: hexToRgba(accent, 0.3) }]}>
            {listing.previewImageData && listing.previewMimeType ? (
              <Image
                source={{
                  uri: createDataURL(listing.previewImageData, listing.previewMimeType),
                }}
                style={styles.previewImage}
                resizeMode="cover"
              />
            ) : (
              <View style={[styles.previewIcon, { backgroundColor: hexToRgba(accent, 0.14) }]}>
                <Icon name={typeIcon} size={40} color={accent} />
              </View>
            )}
            {/* Type tag overlay */}
            <View style={[styles.typeTag, { backgroundColor: 'rgba(11,11,16,0.78)' }]}>
              <Icon name={typeIcon} size={11} color={accent} />
              <Text style={[styles.typeTagText, { color: accent }]}>
                {t('itemTypeCharacter')}
              </Text>
            </View>
          </View>
          <Text style={[styles.price, { color: listing.priceSouls > 0 ? accent : '#2ea043' }]}>
            {priceText}
          </Text>
          {isFree ? <FreeBadge label={t('listFree')} /> : null}
        </View>

        {/* Description (the stub detail's full text) */}
        {listing.description ? (
          <Text style={[styles.summary, { color: theme.colors.text.primary }]}>
            {listing.description}
          </Text>
        ) : null}

        {/* Tags */}
        {listing.tags.length > 0 && (
          <View style={styles.tags}>
            {listing.tags.slice(0, 6).map((tag: string) => (
              <View
                key={tag}
                style={[styles.tag, { borderColor: hexToRgba(accent, 0.3) }]}
              >
                <Text style={[styles.tagText, { color: theme.colors.text.muted }]}>{tag}</Text>
              </View>
            ))}
          </View>
        )}

        {/* Preview text / unlock hint (paid teaser shown before acquisition) */}
        {listing.previewText ? (
          <View
            style={[
              styles.textPreview,
              { backgroundColor: hexToRgba(baseHex, 0.4), borderColor: hexToRgba(accent, 0.2) },
            ]}
          >
            <Text style={[{ color: theme.colors.text.muted, fontSize: 14 }]}>
              {listing.previewText}
              {!owned && listing.priceSouls > 0 ? '…' : ''}
            </Text>
            {!owned && listing.priceSouls > 0 && canPurchase ? (
              <Text style={[styles.unlockHint, { color: theme.colors.text.disabled }]}>
                {t('unlockHint')}
              </Text>
            ) : null}
          </View>
        ) : null}

        <Text style={[styles.meta, { color: theme.colors.text.muted }]}>
          {t('salesCountLabel', { count: listing.salesCount })}
        </Text>
      </ScrollView>

      {/* Sticky acquire bar — hidden in store builds for a PAID, unowned item
          (purchases are disabled at launch); owned and free items keep it. */}
      {owned || isFree || canPurchase ? (
        <View style={[styles.acquireBar, { paddingBottom: safeBottom + 12 }]}>
          {owned ? (
            <ThemedButton
              label={isSeller ? t('sellerLabel') : t('ownLabel')}
              variant="secondary"
              icon="check"
              onPress={() => navigation.goBack()}
            />
          ) : (
            <ThemedButton
              label={
                acquiring
                  ? '...'
                  : isFree
                    ? t('acquireFreeConfirm')
                    : t('acquireConfirm').replace('{{price}}', formatSoulPrice(listing.priceSouls))
              }
              variant={isFree ? 'secondary' : 'primary'}
              icon={isFree ? 'gift-outline' : 'cart-outline'}
              disabled={acquiring}
              onPress={handleAcquire}
            />
          )}
        </View>
      ) : null}
    </ThemedView>
  );
};

export default MarketplaceItemDetailScreen;

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    padding: 20,
  },
  previewCard: {
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 30,
    alignItems: 'center',
    marginBottom: 16,
  },
  previewIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  previewMedia: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    marginBottom: 12,
  },
  previewImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  typeTag: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  typeTagText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.3 },
  price: {
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 6,
  },
  summary: {
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 12,
  },
  tags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  tag: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  tagText: { fontSize: 12, fontWeight: '600' },
  textPreview: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 12,
  },
  unlockHint: {
    marginTop: 8,
    fontSize: 12,
    fontStyle: 'italic',
  },
  meta: {
    fontSize: 13,
    marginTop: 4,
  },
  acquireBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    paddingTop: 12,
    backgroundColor: 'rgba(10,10,14,0.85)',
  },
});