/**
 * BuyCoinsScreen — the Buy-Bits surface (plan 09-12, D-PAY-32).
 *
 * Replaces the "coming soon" placeholder that used to hang off
 * `CoinBalanceDropdown`. Renders the cloud product catalog
 * (`GET /v1/payments/products`, public) with CHANNEL-GATED provider actions:
 *
 *   - Android store build → Google Play (BillingClient 8+, embedded identity)
 *   - iOS store build     → StoreKit 2 (embedded `appAccountToken`)
 *   - sideload / other    → Lemonsqueezy / CoinGate browser checkout with a
 *                           deep-link return into this screen
 *
 * ── HONEST STATES ─────────────────────────────────────────────────────────
 *   - Loading uses the app's accent ActivityIndicator (MarketScreen
 *     precedent) — never a blank panel.
 *   - A load failure renders the honest error row with a Retry affordance.
 *   - A product missing `priceEurCents` / `coinsAmount` renders an explicit
 *     '—' rather than a broken or misleading card.
 *   - A `PENDING` store purchase is rendered as PENDING and NEVER as bought —
 *     the coins only exist once the backend verifies the proof.
 *   - A negative balance is shown verbatim, with an explanation, never
 *     clamped to 0.
 *
 * ── PURCHASE RECOVERY ─────────────────────────────────────────────────────
 * On mount (and whenever the screen regains focus) the platform wrapper's
 * silent recovery pass re-reports any unacknowledged proof. The backend dedups
 * on proof id, so a replay returns `duplicate: true, coinsGranted: 0` — a
 * success that produces NO error and NO dialog.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../contexts/ThemeContext';
import { useAppAlert } from '../contexts/AppAlertContext';
import { useAuth } from '../contexts/AuthContext';
import { ThemedText } from '../components/themed/ThemedText';
import { ThemedView } from '../components/themed/ThemedView';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { hexToRgba } from '../utils/colorUtils';
import { hapticLightPress } from '../utils/haptics';
import { createLogger } from '../utils/logger';
import { isStoreVariant } from '../config/appVariant';
import { walletService } from '../services/wallet/WalletService';
import {
  PaymentsApiError,
  getProducts,
  type PaymentProduct,
} from '../services/payments/paymentsService';
import * as storeBilling from '../services/payments/storeBilling';
import * as storeKit from '../services/payments/storeKit';

const log = createLogger('[BuyCoins]');

/** The store channel this build/services on this platform. */
export type StoreChannel = 'play' | 'apple' | 'browser';

/**
 * Resolve the purchase channel for this build.
 *
 * Store variants are the ONLY builds that may transact through a store SDK;
 * sideload/full builds and any store-less platform fall back to the browser
 * checkout (Lemonsqueezy / CoinGate) with a deep-link return.
 */
export function getStoreChannel(): StoreChannel {
  if (!isStoreVariant()) return 'browser';
  if (Platform.OS === 'android' && storeBilling.isBillingAvailable()) return 'play';
  if (Platform.OS === 'ios' && storeKit.isStoreKitAvailable()) return 'apple';
  return 'browser';
}

/** Format EUR cents for display, e.g. 249 → '€2.49'. */
export function formatEurCents(cents: number): string {
  const euros = cents / 100;
  return `€${euros.toFixed(2)}`;
}

export const BuyCoinsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { theme } = useAppTheme();
  const { t } = useTranslation('wallet');
  const { showAlert } = useAppAlert();
  const { user } = useAuth();

  const userId = user?.id ?? '';

  const [products, setProducts] = useState<PaymentProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [purchasingId, setPurchasingId] = useState<string | null>(null);
  /** Product ids currently in a store PENDING state (never rendered as bought). */
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  /** True while the silent recovery pass is in flight. */
  const [recovering, setRecovering] = useState(false);

  const channel = useMemo(() => getStoreChannel(), []);
  const recoveryRanRef = useRef(false);

  const refreshBalance = useCallback(async () => {
    try {
      const bal = await walletService.getBalance();
      setBalance(bal);
    } catch (err) {
      // Balance failures must not blank the screen — the catalog still renders.
      log.warn('wallet balance refresh failed', err);
    }
  }, []);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const rows = await getProducts();
      setProducts(rows);
    } catch (err) {
      log.warn('product catalog load failed', err);
      setLoadError(
        err instanceof PaymentsApiError && err.message ? err.message : t('catalogErrorBody'),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  /**
   * Silent purchase-recovery-on-launch.
   *
   * Re-reports unacknowledged store proofs. A deduped replay
   * (`duplicate: true, coinsGranted: 0`) is a success: no dialog, no error.
   * Nothing outstanding → no UI at all beyond an internal flag. When this pass
   * actually granted coins we refresh the balance, which re-emits the wallet
   * `ready` status so the Market badge updates too.
   */
  const runRecovery = useCallback(async () => {
    if (!userId) return;
    setRecovering(true);
    try {
      let granted = 0;
      if (channel === 'play') {
        const summary = await storeBilling.runPurchaseRecovery(userId);
        granted += summary.grantedCoins;
      } else if (channel === 'apple') {
        const summary = await storeKit.runPurchaseRecovery(userId);
        granted += summary.grantedCoins;
      }
      if (granted > 0) await refreshBalance();
    } catch (err) {
      // Recovery is best-effort and SILENT by contract — never surfaced.
      log.debug('purchase recovery pass failed silently', err);
    } finally {
      setRecovering(false);
    }
  }, [channel, userId, refreshBalance]);

  useEffect(() => {
    loadCatalog();
    refreshBalance();
  }, [loadCatalog, refreshBalance]);

  // Recovery on first focus (launch) and on every subsequent focus of the
  // wallet surface.
  useFocusEffect(
    useCallback(() => {
      void runRecovery();
      void refreshBalance();
    }, [runRecovery, refreshBalance]),
  );

  const markPending = useCallback((productId: string, pending: boolean) => {
    setPendingIds(prev => {
      const next = new Set(prev);
      if (pending) next.add(productId);
      else next.delete(productId);
      return next;
    });
  }, []);

  const handlePurchase = useCallback(
    async (product: PaymentProduct) => {
      if (!userId) {
        showAlert(t('errorTitle'), t('errorBody'), [{ text: t('common:ok') }], {
          icon: 'account-alert-outline',
        });
        return;
      }
      hapticLightPress();
      setPurchasingId(product.id);

      try {
        if (channel === 'play') {
          const outcome = await storeBilling.purchaseProduct(product.id, userId);
          if (outcome.status === 'pending') {
            markPending(product.id, true);
            showAlert(t('storePendingTitle'), t('storePendingBody'), [
              { text: t('common:ok') },
            ]);
          } else if (outcome.status === 'granted') {
            markPending(product.id, false);
            await refreshBalance();
            showPurchaseGranted(outcome.result.status === 'granted' ? outcome.result.coinsGranted : 0);
          } else if (outcome.status === 'unavailable') {
            showAlert(t('storeUnavailableTitle'), t('storeUnavailableBody'), [
              { text: t('common:ok') },
            ]);
          } else if (outcome.status === 'failed') {
            showAlert(t('purchaseFailedTitle'), t('purchaseFailedBody'), [
              { text: t('common:ok') },
            ]);
          }
          return;
        }

        if (channel === 'apple') {
          const outcome = await storeKit.purchaseProduct(product.id, userId);
          if (outcome.status === 'pending') {
            markPending(product.id, true);
            showAlert(t('storePendingTitle'), t('storePendingBody'), [
              { text: t('common:ok') },
            ]);
          } else if (outcome.status === 'granted') {
            markPending(product.id, false);
            await refreshBalance();
            showPurchaseGranted(
              outcome.result.status === 'granted' ? outcome.result.coinsGranted : 0,
            );
          } else if (outcome.status === 'unavailable') {
            showAlert(t('storeUnavailableTitle'), t('storeUnavailableBody'), [
              { text: t('common:ok') },
            ]);
          } else if (outcome.status === 'failed') {
            showAlert(t('purchaseFailedTitle'), t('purchaseFailedBody'), [
              { text: t('common:ok') },
            ]);
          }
          return;
        }

        // Browser (sideload) checkout — Task 3 wires the deep-link return and
        // the pending-order card; Task 2 establishes the catalog gating.
        showAlert(t('storeUnavailableTitle'), t('checkoutUnavailable'), [
          { text: t('common:ok') },
        ]);
      } catch (err) {
        log.warn('purchase failed', err);
        showAlert(t('purchaseFailedTitle'), t('purchaseFailedBody'), [
          { text: t('common:ok') },
        ]);
      } finally {
        setPurchasingId(null);
      }
    },
    [channel, userId, refreshBalance, showAlert, t, markPending],
  );

  const showPurchaseGranted = useCallback(
    (coinsGranted: number) => {
      if (coinsGranted > 0) {
        showAlert(
          t('purchaseSuccessTitle'),
          t('purchaseSuccessBody', { amount: coinsGranted }),
          [{ text: t('common:ok') }],
          { icon: 'check-circle-outline' },
        );
        return;
      }
      // A deduped replay grants 0 coins — report it as already applied, which
      // is the truth, rather than as a failure.
      showAlert(t('purchaseSuccessTitle'), t('purchaseSuccessBodyZero'), [
        { text: t('common:ok') },
      ]);
    },
    [showAlert, t],
  );

  /** Providers this build may actually use for the product. */
  const availableProviders = useCallback(
    (product: PaymentProduct): string[] => {
      const providers = product.providers ?? [];
      if (channel === 'play') return providers.includes('play') ? ['play'] : [];
      if (channel === 'apple') return providers.includes('apple') ? ['apple'] : [];
      return providers.filter(p => p === 'lemonsqueezy' || p === 'coingate');
    },
    [channel],
  );

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary =
    theme.colors.accent.secondary ?? theme.colors.accent.primaryHover;

  const renderProduct = (product: PaymentProduct) => {
    const providers = availableProviders(product);
    const purchasable = providers.length > 0;
    const inFlight = purchasingId === product.id;
    const isPending = pendingIds.has(product.id);
    const priceText =
      product.priceEurCents !== undefined ? formatEurCents(product.priceEurCents) : t('unknownPrice');
    const amountText =
      product.coinsAmount !== undefined
        ? t('packCoins', { amount: product.coinsAmount })
        : t('unknownAmount');

    return (
      <View
        key={product.id}
        style={[styles.card, { borderColor: hexToRgba(accent, 0.28) }]}
        testID={`wallet-product-${product.id}`}
      >
        <LinearGradient
          colors={[theme.colors.background.elevated, theme.colors.background.surface]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={[StyleSheet.absoluteFill, styles.cardRadius]}
        />
        <LinearGradient
          colors={[accent + 'CC', accentSecondary + '66', 'transparent']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.topStripe}
        />

        <View style={styles.cardBody}>
          <View style={styles.cardMain}>
            <ThemedText
              variant="primary"
              size={16}
              weight="bold"
              numberOfLines={2}
              style={styles.cardTitle}
            >
              {product.displayName || amountText}
            </ThemedText>
            <ThemedText variant="secondary" size={13} numberOfLines={1}>
              {product.kind === 'subscription'
                ? t('subscriptionRow')
                : amountText}
            </ThemedText>
            {product.billingPeriod ? (
              <ThemedText variant="muted" size={12} numberOfLines={1}>
                {t('perPeriod', { period: product.billingPeriod })}
              </ThemedText>
            ) : null}
          </View>

          <View style={styles.cardRight}>
            <ThemedText
              variant="primary"
              size={18}
              weight="bold"
              numberOfLines={1}
              style={styles.priceText}
            >
              {priceText}
            </ThemedText>
            {isPending ? (
              <ThemedText variant="muted" size={11} numberOfLines={1}>
                {t('storePendingTitle')}
              </ThemedText>
            ) : null}
          </View>
        </View>

        <Pressable
          onPress={() => handlePurchase(product)}
          disabled={!purchasable || inFlight}
          accessibilityRole="button"
          accessibilityState={{ disabled: !purchasable || inFlight, busy: inFlight }}
          testID={`wallet-buy-${product.id}`}
          style={[
            styles.buyButton,
            {
              backgroundColor: purchasable
                ? hexToRgba(accent, 0.18)
                : hexToRgba(theme.colors.text.muted, 0.12),
              borderColor: purchasable
                ? hexToRgba(accent, 0.5)
                : hexToRgba(theme.colors.text.muted, 0.3),
            },
          ]}
        >
          {inFlight ? (
            <ActivityIndicator size="small" color={accent} />
          ) : (
            <ThemedText
              variant={purchasable ? 'primary' : 'muted'}
              size={14}
              weight="bold"
              numberOfLines={1}
            >
              {purchasable ? t('buyButton', { price: priceText }) : t('channelUnavailable')}
            </ThemedText>
          )}
        </Pressable>
      </View>
    );
  };

  return (
    <ThemedView variant="base" style={styles.container}>
      <ScreenHeader
        title={t('buyTitle')}
        onBack={() => navigation.goBack()}
      />
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Balance summary — negative shown honestly, never clamped. */}
        <View style={styles.balanceRow}>
          <ThemedText variant="muted" size={12}>
            {t('balanceLabel')}
          </ThemedText>
          {balance === null ? (
            <ActivityIndicator size="small" color={accent} />
          ) : (
            <ThemedText
              variant="primary"
              size={28}
              weight="bold"
              numberOfLines={1}
              adjustsFontSizeToFit
              testID="wallet-balance-figure"
            >
              {balance} {t('bitsLabel')}
            </ThemedText>
          )}
        </View>

        <ThemedText variant="secondary" size={13} style={styles.subtitle}>
          {t('buySubtitle')}
        </ThemedText>

        {loading ? (
          <View style={styles.centerBlock}>
            <ActivityIndicator size="large" color={accent} />
            <ThemedText variant="muted" size={13} style={styles.centerText}>
              {t('loadingCatalog')}
            </ThemedText>
          </View>
        ) : loadError ? (
          <View style={styles.errorBlock} testID="wallet-catalog-error">
            <Icon name="cloud-off-outline" size={28} color={theme.colors.text.muted} />
            <ThemedText variant="primary" size={15} weight="bold" style={styles.centerText}>
              {t('catalogErrorTitle')}
            </ThemedText>
            <ThemedText variant="secondary" size={13} style={styles.centerText}>
              {loadError}
            </ThemedText>
            <Pressable
              onPress={() => void loadCatalog()}
              accessibilityRole="button"
              testID="wallet-catalog-retry"
              style={[
                styles.retryButton,
                { borderColor: hexToRgba(accent, 0.5), backgroundColor: hexToRgba(accent, 0.14) },
              ]}
            >
              <ThemedText variant="primary" size={14} weight="bold">
                {t('retry')}
              </ThemedText>
            </Pressable>
          </View>
        ) : products.length === 0 ? (
          <View style={styles.centerBlock}>
            <Icon name="package-variant-closed" size={28} color={theme.colors.text.muted} />
            <ThemedText variant="primary" size={15} weight="bold" style={styles.centerText}>
              {t('emptyTitle')}
            </ThemedText>
            <ThemedText variant="secondary" size={13} style={styles.centerText}>
              {t('emptyBody')}
            </ThemedText>
          </View>
        ) : (
          products.map(renderProduct)
        )}

        {recovering ? (
          <ThemedText variant="muted" size={11} style={styles.centerText}>
            {t('loading')}
          </ThemedText>
        ) : null}

        <ThemedText variant="muted" size={11} style={styles.footer}>
          {t('footerSecurePayment')}
        </ThemedText>
      </ScrollView>
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingBottom: 40 },
  subtitle: { marginBottom: 18, marginTop: 4 },
  balanceRow: { marginTop: 8, gap: 2 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 12,
    overflow: 'hidden',
    padding: 14,
  },
  cardRadius: { borderRadius: 16 },
  topStripe: { position: 'absolute', top: 0, left: 0, right: 0, height: 2 },
  cardBody: { flexDirection: 'row', alignItems: 'flex-start' },
  cardMain: { flex: 1, gap: 2, paddingRight: 10 },
  cardTitle: { marginBottom: 2 },
  cardRight: { alignItems: 'flex-end', maxWidth: 110 },
  priceText: { textAlign: 'right' },
  buyButton: {
    marginTop: 12,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 40,
  },
  centerBlock: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  centerText: { textAlign: 'center' },
  errorBlock: { alignItems: 'center', paddingVertical: 32, gap: 8 },
  retryButton: {
    marginTop: 8,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 9,
    paddingHorizontal: 22,
  },
  footer: { textAlign: 'center', marginTop: 24 },
});

export default BuyCoinsScreen;
