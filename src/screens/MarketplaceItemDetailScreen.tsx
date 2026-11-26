/**
 * MarketplaceItemDetailScreen — preview any marketplace listing and Acquire it
 * (Buy for N Bits or Get Free).
 *
 * ══ THE LOCKED-PREVIEW CONTRACT (E14, D-MKT-10) ══════════════════════════
 *
 * `snapshot` is `CharacterSnapshot | null` and the ABSENCE IS MEANINGFUL: the
 * backend populates it for the CREATOR only. A buyer and a stranger get the
 * preview fields and nothing else. This screen must therefore never assume the
 * card exists:
 *
 *   • It renders name + avatar + description + `previewText` + preview image,
 *     all of which are public.
 *   • It renders WHICHEVER preview fields exist — a text-only teaser is fine, an
 *     image-only listing is fine, neither is fine (name/avatar/description plus
 *     the unlock hint). It never renders an empty media frame or a broken image
 *     placeholder implying hidden content sits one tap away.
 *   • A missing/forbidden listing renders the existing honest not-found error,
 *     never a locked shell with fabricated preview.
 *
 * `previewImageUrl` is a plain URL on the wire; `previewImageData` (base64) is
 * the legacy shape and is null on a cloud read. Either one is enough to render.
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
import { ThemedEmptyState } from '../components/themed/ThemedEmptyState';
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
import {
  formatCoinPrice,
  listingKindIcon,
  listingKindLabelKey,
} from '../utils/marketTypes';
import { purchasesEnabled } from '../services/variant/purchaseAccess';
import type { RootStackParamList } from '../navigation/AppNavigator';

type RouteParams = RouteProp<RootStackParamList, 'MarketplaceItemDetail'>;

/**
 * Resolve the URL/URI to hand an `<Image>` for the listing's preview, or null.
 *
 * Handles BOTH shapes and never fabricates one: a plain URL (cloud wire), a
 * base64 pair (legacy), or a data URL already embedded in the base64 field.
 */
function previewImageSource(listing: MarketplaceListingDetail): string | null {
  if (listing.previewImageUrl && listing.previewImageUrl.trim()) {
    return listing.previewImageUrl;
  }
  const data = listing.previewImageData;
  if (!data || !data.trim()) return null;
  if (data.startsWith('data:')) return data;
  if (listing.previewMimeType && listing.previewMimeType.trim()) {
    return createDataURL(data, listing.previewMimeType);
  }
  return null;
}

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
  const [notFound, setNotFound] = useState(false);
  const [acquiring, setAcquiring] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setNotFound(false);
    try {
      const detail = await getListing(listingId);
      setListing(detail);
      // Owned state is derived honestly from the library (never assumed).
      const library = await getLibrary();
      setOwned(library.some(e => e.listingId === listingId));
      const mine = await getMyListings();
      setIsSeller(mine.some(l => l.id === listingId));
    } catch (err) {
      // Missing / forbidden → the honest not-found state. A locked shell with a
      // fabricated preview is exactly what E14 forbids.
      setListing(null);
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  }, [listingId]);

  React.useEffect(() => {
    void load();
  }, [load]);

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
      // Deliveries land in MyLibrary for every kind (the app has no
      // materialized-profile deep link yet).
      navigation.navigate('MyLibrary');
    } catch (err) {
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
    if (listing.priceCoins > 0) {
      showAlert(
        t('acquireTitle').replace('{{name}}', listing.title),
        t('acquireBody')
          .replace('{{name}}', listing.title)
          .replace('{{priceText}}', `${formatCoinPrice(listing.priceCoins)} Bits`),
        [
          { text: t('buyCancel'), style: 'cancel' },
          {
            text: t('acquireConfirm').replace('{{price}}', formatCoinPrice(listing.priceCoins)),
            onPress: doAcquire,
          },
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

  if (notFound || !listing) {
    return (
      <ThemedView variant="base" style={styles.container}>
        <ScreenHeader title={t('title')} onBack={() => navigation.goBack()} />
        <ThemedEmptyState
          icon="storefront-outline"
          title={t('noListingsTitle')}
          subtitle={t('noResultsHint')}
          action={
            <ThemedButton
              label={t('retryAction')}
              variant="secondary"
              icon="reload"
              onPress={() => void load()}
            />
          }
        />
      </ThemedView>
    );
  }

  // An unresolvable kind shows NO family at all — icon and label are the
  // neutral package glyph/empty string, never a guessed "Characters".
  const kind = listing.kind;
  const kindIcon = kind ? listingKindIcon(kind) : 'package-variant-closed';
  const kindLabel = kind ? t(listingKindLabelKey(kind)) : '';
  const priceText = listing.priceCoins > 0 ? formatCoinPrice(listing.priceCoins) : t('priceFree');
  const isFree = listing.priceCoins === 0;
  const imageUri = previewImageSource(listing);

  // The unlock hint applies to a PAID, unowned listing only. `snapshot` plays no
  // part in it: the absence of the card is the normal, expected state.
  const showUnlockHint = !owned && listing.priceCoins > 0 && canPurchase;

  return (
    <ThemedView variant="base" style={styles.container}>
      <ScreenHeader
        title={listing.title}
        subtitle={kindLabel || undefined}
        onBack={() => navigation.goBack()}
      />

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: safeBottom + 120 }]}>
        {/* ── Preview card ─────────────────────────────────────────────── */}
        <View
          style={[
            styles.previewCard,
            { backgroundColor: hexToRgba(baseHex, 0.5), borderColor: hexToRgba(accent, 0.25) },
          ]}
        >
          <View style={[styles.previewMedia, { borderColor: hexToRgba(accent, 0.3) }]}>
            {imageUri ? (
              <Image source={{ uri: imageUri }} style={styles.previewImage} resizeMode="cover" />
            ) : (
              // No preview image at all → the kind icon tile. This is a complete
              // representation, not a placeholder for withheld content.
              <View style={[styles.previewIcon, { backgroundColor: hexToRgba(accent, 0.14) }]}>
                <Icon name={kindIcon} size={40} color={accent} />
              </View>
            )}
            {/* Kind tag over the card media — omitted entirely when the kind
                could not be named (an empty pill would read as a bug). */}
            {kindLabel ? (
              <View style={[styles.typeTag, { backgroundColor: 'rgba(11,11,16,0.78)' }]}>
                <Icon name={kindIcon} size={11} color={accent} />
                <Text style={[styles.typeTagText, { color: accent }]}>{kindLabel}</Text>
              </View>
            ) : null}
          </View>
          <Text style={[styles.price, { color: listing.priceCoins > 0 ? accent : '#2ea043' }]}>
            {priceText}
          </Text>
          {isFree ? <FreeBadge label={t('listFree')} /> : null}
          {listing.creatorName ? (
            <Text style={[styles.creator, { color: theme.colors.text.muted }]} numberOfLines={1}>
              {listing.creatorName}
            </Text>
          ) : null}
        </View>

        {/* ── Description (public on every listing) ────────────────────── */}
        {listing.description ? (
          <Text style={[styles.summary, { color: theme.colors.text.primary }]}>
            {listing.description}
          </Text>
        ) : null}

        {/* ── Tags ─────────────────────────────────────────────────────── */}
        {listing.tags.length > 0 ? (
          <View style={styles.tags}>
            {listing.tags.slice(0, 6).map(tag => (
              <View key={tag} style={[styles.tag, { borderColor: hexToRgba(accent, 0.3) }]}>
                <Text style={[styles.tagText, { color: theme.colors.text.muted }]}>{tag}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* ── Preview text / unlock hint (public teaser) ───────────────── */}
        {listing.previewText ? (
          <View
            style={[
              styles.textPreview,
              { backgroundColor: hexToRgba(baseHex, 0.4), borderColor: hexToRgba(accent, 0.2) },
            ]}
          >
            <Text style={[styles.previewText, { color: theme.colors.text.muted }]}>
              {listing.previewText}
              {showUnlockHint ? '…' : ''}
            </Text>
            {showUnlockHint ? (
              <Text style={[styles.unlockHint, { color: theme.colors.text.disabled }]}>
                {t('unlockHint')}
              </Text>
            ) : null}
          </View>
        ) : showUnlockHint ? (
          // No teaser text — the hint still stands on its own rather than being
          // swallowed by a missing block.
          <Text style={[styles.unlockHint, styles.unlockHintAlone, { color: theme.colors.text.disabled }]}>
            {t('unlockHint')}
          </Text>
        ) : null}

        <Text style={[styles.meta, { color: theme.colors.text.muted }]}>
          {t('salesCountLabel', { count: listing.salesCount })}
        </Text>
      </ScrollView>

      {/* Sticky acquire bar — hidden in store builds for a PAID, unowned item. */}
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
                    : t('acquireConfirm').replace('{{price}}', formatCoinPrice(listing.priceCoins))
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
  creator: {
    fontSize: 12,
    marginTop: 6,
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
  previewText: { fontSize: 14, lineHeight: 20 },
  unlockHint: {
    marginTop: 8,
    fontSize: 12,
    fontStyle: 'italic',
  },
  unlockHintAlone: {
    marginBottom: 12,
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
