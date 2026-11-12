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
 *   - A `PENDING` store purchase (or a 202 + `retryAfterSeconds` verify) is
 *     rendered as PENDING and NEVER as bought — coins only exist once the
 *     backend verifies the proof.
 *   - A negative balance is shown verbatim with an explanation, never clamped.
 *   - Blocked/negative states never hide content; a 'Manage subscription'
 *     entry sits alongside them.
 *
 * ── PURCHASE RECOVERY ─────────────────────────────────────────────────────
 * On mount and on every focus the platform wrapper's silent recovery pass
 * re-reports unacknowledged proofs. The backend dedups on proof id, so a
 * replay returns `duplicate: true, coinsGranted: 0` — a success with NO error
 * and NO dialog.
 *
 * ── ATTESTATION IS SIGNAL-ONLY ────────────────────────────────────────────
 * `useAttestation` is wired here purely to emit a scoring signal. It has no
 * blocking state and cannot gate any flow (D-PAY-15): debug builds, sideloaded
 * APKs, scripts and API-key clients keep working with no token at all.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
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
import { CoinIcon } from '../components/market/CoinIcon';
import { CoinSubPurchaseSheet } from '../components/market/CoinSubPurchaseSheet';
import { resolveUpgradeUrl } from '../services/payments/upgradeUrl';
import {
  PaymentsApiError,
  getProducts,
  getWallet,
  type PaymentProduct,
  type PaymentProvider,
  type WalletSnapshot,
} from '../services/payments/paymentsService';
import {
  browserProviders,
  openBrowserCheckout,
  openManageSubscription,
  type QuotaExceeded,
} from '../services/payments/paymentActions';
import * as storeBilling from '../services/payments/storeBilling';
import * as storeKit from '../services/payments/storeKit';
import { useOrderPolling, formatRemaining, isExpired } from '../hooks/usePaymentsDeepLink';
import { useAttestation } from '../hooks/useAttestation';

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
  return `€${(cents / 100).toFixed(2)}`;
}

/** Route params for the BuyCoins screen. */
interface BuyCoinsRouteParams {
  /** Set when returning from a browser checkout — resume polling this order. */
  orderRef?: string;
  /** A 402 payload handed over by a caller that hit quota_exceeded. */
  quota?: QuotaExceeded;
}

export const BuyCoinsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const params = (route.params ?? {}) as BuyCoinsRouteParams;
  const { theme } = useAppTheme();
  const { t } = useTranslation('wallet');
  const { showAlert } = useAppAlert();
  const { user } = useAuth();

  const userId = user?.id ?? '';

  const [products, setProducts] = useState<PaymentProduct[]>([]);
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [purchasingId, setPurchasingId] = useState<string | null>(null);
  /** Product ids currently in a store PENDING state (never rendered as bought). */
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [recovering, setRecovering] = useState(false);
  /** Countdown tick so the 'Expires in' label re-renders. */
  const [nowMs, setNowMs] = useState(() => Date.now());
  /** The order ref being watched, seeded from the deep-link return param. */
  const [orderRef, setOrderRef] = useState<string | undefined>(params.orderRef);
  /**
   * The subscription product whose coin-purchase sheet is open (phase 09.2).
   * `null` = closed. The sheet mints its own per-attempt idempotency key.
   */
  const [coinSubProduct, setCoinSubProduct] = useState<PaymentProduct | null>(null);

  const channel = useMemo(() => getStoreChannel(), []);

  // Signal-only attestation (D-PAY-15). Non-blocking by construction — no
  // provider token is supplied here, so it settles on 'unattested' quietly.
  useAttestation(true);

  const polling = useOrderPolling(orderRef, Boolean(orderRef));

  const refreshWallet = useCallback(async () => {
    try {
      const snapshot = await getWallet();
      setWallet(snapshot);
    } catch (err) {
      log.warn('wallet fetch failed', err);
      // A balance failure must not blank the screen; the catalog still renders.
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
        err instanceof PaymentsApiError && err.message
          ? err.message
          : t('catalogErrorBody'),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  /**
   * Silent purchase-recovery-on-launch.
   *
   * A deduped replay (`duplicate: true, coinsGranted: 0`) is a success: no
   * dialog, no error. Nothing outstanding → no UI beyond an internal flag.
   */
  const runRecovery = useCallback(async () => {
    if (!userId) return;
    setRecovering(true);
    try {
      let granted = 0;
      if (channel === 'play') {
        granted += (await storeBilling.runPurchaseRecovery(userId)).grantedCoins;
      } else if (channel === 'apple') {
        granted += (await storeKit.runPurchaseRecovery(userId)).grantedCoins;
      }
      if (granted > 0) await refreshWallet();
    } catch (err) {
      log.debug('purchase recovery pass failed silently', err);
    } finally {
      setRecovering(false);
    }
  }, [channel, userId, refreshWallet]);

  useEffect(() => {
    void loadCatalog();
    void refreshWallet();
  }, [loadCatalog, refreshWallet]);

  useFocusEffect(
    useCallback(() => {
      void runRecovery();
      void refreshWallet();
    }, [runRecovery, refreshWallet]),
  );

  // Countdown ticker — only runs while an order is being watched.
  useEffect(() => {
    if (!orderRef || polling.terminal) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [orderRef, polling.terminal]);

  // A paid order changes the balance — refresh once on transition.
  const paidHandledRef = useRef(false);
  useEffect(() => {
    if (polling.order?.status === 'paid' && !paidHandledRef.current) {
      paidHandledRef.current = true;
      void refreshWallet();
    }
  }, [polling.order?.status, refreshWallet]);

  const markPending = useCallback((productId: string, pending: boolean) => {
    setPendingIds(prev => {
      const next = new Set(prev);
      if (pending) next.add(productId);
      else next.delete(productId);
      return next;
    });
  }, []);

  const showGranted = useCallback(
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
      // Deduped replay grants 0 — that is "already applied", not a failure.
      showAlert(t('purchaseSuccessTitle'), t('purchaseSuccessBodyZero'), [
        { text: t('common:ok') },
      ]);
    },
    [showAlert, t],
  );

  const handleStorePurchase = useCallback(
    async (product: PaymentProduct, outcomePromise: Promise<storeBilling.PurchaseOutcome | storeKit.StoreKitOutcome>) => {
      const outcome = await outcomePromise;
      if (outcome.status === 'pending') {
        markPending(product.id, true);
        // 202 + retryAfterSeconds lands here — honest pending, never bought.
        showAlert(t('storePendingTitle'), t('storePendingBody'), [
          { text: t('common:ok') },
        ]);
        return;
      }
      if (outcome.status === 'granted') {
        markPending(product.id, false);
        await refreshWallet();
        showGranted(
          outcome.result.status === 'granted' ? outcome.result.coinsGranted : 0,
        );
        // Emit a wallet status transition so the Market badge refreshes.
        void walletService.getBalance().catch(() => {});
        return;
      }
      if (outcome.status === 'unavailable') {
        showAlert(t('storeUnavailableTitle'), t('storeUnavailableBody'), [
          { text: t('common:ok') },
        ]);
        return;
      }
      if (outcome.status === 'failed') {
        showAlert(t('purchaseFailedTitle'), t('purchaseFailedBody'), [
          { text: t('common:ok') },
        ]);
      }
    },
    [markPending, refreshWallet, showAlert, showGranted, t],
  );

  const handleBrowserPurchase = useCallback(
    async (product: PaymentProduct, provider: PaymentProvider) => {
      try {
        const { session, opened } = await openBrowserCheckout(product.id, provider);
        if (!opened) {
          showAlert(t('storeUnavailableTitle'), t('checkoutOpenFailed'), [
            { text: t('common:ok') },
          ]);
          return;
        }
        // Watch the order; the hosted checkout's return link resumes the same
        // ref via the BuyCoins route param.
        setOrderRef(session.orderRef);
      } catch (err) {
        log.warn('browser checkout failed', err);
        showAlert(t('purchaseFailedTitle'), t('purchaseFailedBody'), [
          { text: t('common:ok') },
        ]);
      }
    },
    [showAlert, t],
  );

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
          await handleStorePurchase(
            product,
            storeBilling.purchaseProduct(product.id, userId),
          );
          return;
        }
        if (channel === 'apple') {
          await handleStorePurchase(
            product,
            storeKit.purchaseProduct(product.id, userId),
          );
          return;
        }
        const providers = browserProviders(product.providers ?? []);
        if (providers.length === 0) {
          showAlert(t('storeUnavailableTitle'), t('checkoutUnavailable'), [
            { text: t('common:ok') },
          ]);
          return;
        }
        await handleBrowserPurchase(product, providers[0]);
      } catch (err) {
        log.warn('purchase failed', err);
        showAlert(t('purchaseFailedTitle'), t('purchaseFailedBody'), [
          { text: t('common:ok') },
        ]);
      } finally {
        setPurchasingId(null);
      }
    },
    [channel, userId, handleStorePurchase, handleBrowserPurchase, showAlert, t],
  );

  const handleManageSubscription = useCallback(async () => {
    hapticLightPress();
    const ok = await openManageSubscription(undefined, wallet?.upgradeUrl || undefined);
    if (!ok) {
      log.debug('no subscription management handler available');
    }
  }, [wallet?.upgradeUrl]);

  /**
   * A7 — the server-supplied upgrade destination, resolved through the shared
   * helper. Precedence is the 402 body first (it is the most specific: it came
   * with THIS refusal), then the wallet payload. An empty string is the
   * server's explicit "no upgrade action", which the helper treats as absent;
   * with no product id known at this point it then resolves to nothing and the
   * CTA is OMITTED rather than rendered as a dead button.
   */
  const resolvedUpgrade = useMemo(
    () =>
      resolveUpgradeUrl({
        serverUrl: params.quota?.upgradeUrl || wallet?.upgradeUrl,
      }),
    [params.quota?.upgradeUrl, wallet?.upgradeUrl],
  );

  /**
   * Coin-funded offers (phase 09.2). A product participates ONLY when the
   * server sent a `coinPrice` — presence, not a truthy number, is the test, and
   * absence means "no coin option" and renders no action at all.
   */
  const coinOfferProducts = useMemo(
    () => products.filter(p => typeof p.coinPrice === 'number' && p.coinPrice > 0),
    [products],
  );

  const openCoinSubSheet = useCallback((product: PaymentProduct) => {
    hapticLightPress();
    setCoinSubProduct(product);
  }, []);

  const closeCoinSubSheet = useCallback(() => setCoinSubProduct(null), []);

  const handleCoinSubPurchased = useCallback(async () => {
    setCoinSubProduct(null);
    await refreshWallet();
    // Emit a wallet status transition so the Market balance badge refreshes.
    void walletService.getBalance().catch(() => {});
  }, [refreshWallet]);

  const handleRecheckout = useCallback(
    (productId: string) => {
      const product = products.find(p => p.id === productId);
      if (!product) return;
      void handlePurchase(product);
    },
    [products, handlePurchase],
  );

  /** Providers this build may actually use for the product. */
  const availableProviders = useCallback(
    (product: PaymentProduct): string[] => {
      const providers = product.providers ?? [];
      if (channel === 'play') return providers.includes('play') ? ['play'] : [];
      if (channel === 'apple') return providers.includes('apple') ? ['apple'] : [];
      return browserProviders(providers);
    },
    [channel],
  );

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary =
    theme.colors.accent.secondary ?? theme.colors.accent.primaryHover;
  const coinsAvailable = wallet?.coinsAvailable;
  const isNegative = coinsAvailable !== undefined && coinsAvailable < 0;

  /**
   * The 402 body handed over by a caller that hit quota_exceeded. Rendered
   * with the remaining balance and, when a destination resolves, an upgrade
   * CTA (`resolvedUpgrade` above owns that precedence).
   */
  const quota = params.quota;

  const renderProduct = (product: PaymentProduct) => {
    const providers = availableProviders(product);
    const purchasable = providers.length > 0;
    const inFlight = purchasingId === product.id;
    const isPending = pendingIds.has(product.id);
    const priceText =
      product.priceEurCents !== undefined
        ? formatEurCents(product.priceEurCents)
        : t('unknownPrice');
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
              {product.kind === 'subscription' ? t('subscriptionRow') : amountText}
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
              numberOfLines={2}
            >
              {purchasable
                ? t('buyButton', { price: priceText })
                : t('channelUnavailable')}
            </ThemedText>
          )}
        </Pressable>
      </View>
    );
  };

  const renderPendingOrder = () => {
    if (!orderRef) return null;
    const order = polling.order;
    const amount = order?.payAmount ?? null;
    const currency = order?.payCurrency ?? null;
    const expired = order ? isExpired(order.expiresAt, nowMs) : false;
    const remaining = formatRemaining(order?.expiresAt, nowMs);
    const isPaid = order?.status === 'paid';

    return (
      <View
        style={[styles.pendingCard, { borderColor: hexToRgba(accent, 0.32) }]}
        testID="wallet-pending-order"
      >
        <View style={styles.pendingHeader}>
          <Icon name="clock-outline" size={16} color={accent} />
          <ThemedText variant="primary" size={13} weight="bold" numberOfLines={1}>
            {t('pendingOrdersTitle')}
          </ThemedText>
          {polling.polling ? <ActivityIndicator size="small" color={accent} /> : null}
        </View>

        <ThemedText variant="primary" size={15} weight="bold" numberOfLines={2}>
          {amount && currency
            ? t('pendingOrderAmount', { amount, currency })
            : t('unknownAmount')}
        </ThemedText>

        <ThemedText variant="muted" size={12} numberOfLines={1}>
          {order?.orderRef ?? orderRef}
        </ThemedText>

        {isPaid ? (
          <ThemedText variant="secondary" size={12} numberOfLines={2}>
            {t('checkoutReturnBody')}
          </ThemedText>
        ) : expired ? (
          <>
            <ThemedText variant="secondary" size={12} numberOfLines={2}>
              {t('pendingOrderExpired')}
            </ThemedText>
            <Pressable
              onPress={() => handleRecheckout(order?.productId ?? '')}
              accessibilityRole="button"
              testID="wallet-recheckout"
              style={[
                styles.retryButton,
                {
                  borderColor: hexToRgba(accent, 0.5),
                  backgroundColor: hexToRgba(accent, 0.14),
                },
              ]}
            >
              <ThemedText variant="primary" size={13} weight="bold">
                {t('recheckout')}
              </ThemedText>
            </Pressable>
          </>
        ) : remaining ? (
          <ThemedText variant="secondary" size={12} numberOfLines={1}>
            {t('pendingOrderExpiresIn', { time: remaining })}
          </ThemedText>
        ) : (
          <ThemedText variant="muted" size={12} numberOfLines={1}>
            {t('unknownAmount')}
          </ThemedText>
        )}

        <ThemedText variant="muted" size={11} numberOfLines={2} style={styles.pendingHint}>
          {t('pendingOrdersHint')}
        </ThemedText>
      </View>
    );
  };

  return (
    <ThemedView variant="base" style={styles.container}>
      <ScreenHeader title={t('buyTitle')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* ── 402 quota_exceeded handoff ── */}
        {quota ? (
          <View
            style={[styles.banner, { borderColor: hexToRgba(accent, 0.34) }]}
            testID="wallet-quota-banner"
          >
            <ThemedText variant="primary" size={14} weight="bold">
              {t('negativeBalanceTitle')}
            </ThemedText>
            <ThemedText variant="secondary" size={13} style={styles.bannerText}>
              {t('purchaseSuccessBody', { amount: quota.coinsAvailable })}
            </ThemedText>
            {/*
              A7 — `resolvedUpgrade` is the shared helper's verdict, which
              prefers the server's own `upgradeUrl` and otherwise builds the
              canonical URL with this build's declared channel. When neither is
              available the helper returns null and the CTA is OMITTED rather
              than rendered as a dead button.
            */}
            {resolvedUpgrade.url ? (
              <Pressable
                onPress={() => {
                  if (resolvedUpgrade.url) {
                    void openManageSubscription(resolvedUpgrade.url);
                  }
                }}
                accessibilityRole="link"
                testID="wallet-quota-upgrade"
              >
                <ThemedText variant="primary" size={13} weight="bold">
                  {t('manageSubscription')}
                </ThemedText>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* ── Balance summary — negative shown honestly, never clamped ── */}
        <View style={styles.balanceRow}>
          <ThemedText variant="muted" size={12}>
            {t('balanceLabel')}
          </ThemedText>
          {coinsAvailable === undefined ? (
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
              {coinsAvailable} {t('bitsLabel')}
            </ThemedText>
          )}
        </View>

        {/* ── Negative balance: honest explanation, content never hidden ── */}
        {isNegative ? (
          <View
            style={[styles.banner, { borderColor: hexToRgba(theme.colors.status.error, 0.4) }]}
            testID="wallet-negative-balance"
          >
            <ThemedText variant="primary" size={14} weight="bold">
              {t('negativeBalanceTitle')}
            </ThemedText>
            <ThemedText variant="secondary" size={13} style={styles.bannerText}>
              {t('negativeBalanceBody')}
            </ThemedText>
            <ThemedText variant="muted" size={12} style={styles.bannerText}>
              {t('negativeBalanceBodyAudit')}
            </ThemedText>
            {/*
              D-ECO-09 — the library is NEVER presented as revoked, even on a
              refund-driven negative balance. The asset is kept.
            */}
            <ThemedText
              variant="secondary"
              size={12}
              style={styles.bannerText}
              testID="wallet-negative-keeps-library"
            >
              {t('negativeBalanceKeepsLibrary')}
            </ThemedText>
          </View>
        ) : null}

        {/* ── Active coin-funded period (A6): Active until, no renew ────── */}
        {wallet?.coinSubscription ? (
          <View
            style={[styles.banner, { borderColor: hexToRgba(theme.colors.status.success, 0.4) }]}
            testID="wallet-coin-sub-active"
          >
            <View style={styles.pendingHeader}>
              <Icon name="check-circle-outline" size={16} color={theme.colors.status.success} />
              <ThemedText variant="primary" size={14} weight="bold" numberOfLines={1}>
                {t('coinSubPeriodHeading')}
              </ThemedText>
            </View>
            <ThemedText variant="primary" size={15} weight="bold" numberOfLines={1}>
              {t('coinSubActiveUntil', {
                // A period with no readable expiry renders an explicit dash —
                // never a fabricated date, never presented as recurring.
                date: wallet.coinSubscription.activeUntil
                  ? new Date(wallet.coinSubscription.activeUntil).toLocaleDateString()
                  : '—',
              })}
            </ThemedText>
            <ThemedText variant="muted" size={12} numberOfLines={2}>
              {t('coinSubLapseNote')}
            </ThemedText>
          </View>
        ) : null}

        <ThemedText variant="secondary" size={13} style={styles.subtitle}>
          {t('buySubtitle')}
        </ThemedText>

        {renderPendingOrder()}

        {/* ── Coin-funded offers (A5/A11): server price, honest shortfall ── */}
        {!loading && !loadError && coinOfferProducts.length > 0 ? (
          <View style={styles.coinOfferBlock} testID="wallet-coin-offers">
            <ThemedText variant="muted" size={12} hierarchy="caption">
              {t('coinSubOfferHeading')}
            </ThemedText>
            {coinOfferProducts.map(product => {
              const price = product.coinPrice ?? 0;
              const affordable = typeof coinsAvailable === 'number' && coinsAvailable >= price;
              return (
                <Pressable
                  key={`coin-${product.id}`}
                  onPress={() => openCoinSubSheet(product)}
                  disabled={!affordable}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !affordable }}
                  testID={`wallet-coin-offer-${product.id}`}
                  style={[
                    styles.coinOfferRow,
                    {
                      borderColor: affordable
                        ? hexToRgba(accent, 0.45)
                        : hexToRgba(theme.colors.text.muted, 0.3),
                      backgroundColor: affordable
                        ? hexToRgba(accent, 0.10)
                        : hexToRgba(theme.colors.text.muted, 0.08),
                    },
                  ]}
                >
                  <View style={styles.coinOfferMain}>
                    <ThemedText
                      variant={affordable ? 'primary' : 'muted'}
                      size={14}
                      weight="bold"
                      numberOfLines={1}
                    >
                      {product.displayName || '—'}
                    </ThemedText>
                    {product.billingPeriod ? (
                      <ThemedText variant="muted" size={11} numberOfLines={1}>
                        {t('perPeriod', { period: product.billingPeriod })}
                      </ThemedText>
                    ) : null}
                  </View>

                  <View style={styles.coinOfferRight}>
                    <View style={styles.coinOfferPrice}>
                      <CoinIcon size={14} />
                      <ThemedText variant="primary" size={14} weight="bold" numberOfLines={1}>
                        {price}
                      </ThemedText>
                    </View>
                    {!affordable ? (
                      <ThemedText
                        variant="muted"
                        size={11}
                        numberOfLines={1}
                        style={{ color: theme.colors.status.error }}
                      >
                        {t('coinSubShortfall', {
                          count: Math.max(0, price - (coinsAvailable ?? 0)),
                        })}
                      </ThemedText>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
            {coinOfferProducts.some(
              p => typeof coinsAvailable === 'number' && coinsAvailable < (p.coinPrice ?? 0),
            ) ? (
              <Pressable
                onPress={() => handlePurchase(coinOfferProducts[0])}
                accessibilityRole="link"
                testID="wallet-coin-buy-bits"
                style={styles.manageRow}
              >
                <Icon name="plus-circle-outline" size={16} color={accent} />
                <ThemedText variant="primary" size={13} weight="medium" numberOfLines={1}>
                  {t('buyBits')}
                </ThemedText>
                <Icon name="chevron-right" size={16} color={theme.colors.text.muted} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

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
                {
                  borderColor: hexToRgba(accent, 0.5),
                  backgroundColor: hexToRgba(accent, 0.14),
                },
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

        {/* ── Manage subscription (D-PAY-33): navigational link, no dialog ── */}
        <Pressable
          onPress={() => void handleManageSubscription()}
          accessibilityRole="link"
          testID="wallet-manage-subscription"
          style={styles.manageRow}
        >
          <Icon name="credit-card-settings-outline" size={18} color={accent} />
          <ThemedText variant="primary" size={14} weight="medium" numberOfLines={1}>
            {t('manageSubscription')}
          </ThemedText>
          <Icon name="chevron-right" size={18} color={theme.colors.text.muted} />
        </Pressable>

        {recovering ? (
          <ThemedText variant="muted" size={11} style={styles.centerText}>
            {t('loading')}
          </ThemedText>
        ) : null}

        <ThemedText variant="muted" size={11} style={styles.footer}>
          {t('footerSecurePayment')}
        </ThemedText>
      </ScrollView>

      {/* ── Coin-sub spend confirmation (A5). Never a red dialog. ─────── */}
      <CoinSubPurchaseSheet
        visible={coinSubProduct !== null}
        product={coinSubProduct}
        coinsAvailable={coinsAvailable}
        onClose={closeCoinSubSheet}
        onPurchased={() => void handleCoinSubPurchased()}
      />
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingBottom: 40 },
  subtitle: { marginBottom: 18, marginTop: 4 },
  balanceRow: { marginTop: 8, gap: 2 },
  banner: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    gap: 4,
  },
  bannerText: { marginTop: 2 },
  pendingCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
    gap: 6,
  },
  pendingHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pendingHint: { marginTop: 2 },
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
    alignSelf: 'flex-start',
  },
  manageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 4,
    marginTop: 8,
  },
  footer: { textAlign: 'center', marginTop: 24 },
  coinOfferBlock: { gap: 8, marginBottom: 16 },
  coinOfferRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    gap: 10,
  },
  coinOfferMain: { flex: 1, minWidth: 0, gap: 2 },
  coinOfferRight: { alignItems: 'flex-end', flexShrink: 0, gap: 2, maxWidth: 150 },
  coinOfferPrice: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});

export default BuyCoinsScreen;
