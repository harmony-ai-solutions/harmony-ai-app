/**
 * paymentActions — shared side-effectful payment helpers (plan 09-12).
 *
 * Groups the three cross-surface behaviours so screens stay declarative:
 *   1. {@link flowFromQuotaError} — the 402 `quota_exceeded` contract reader.
 *   2. {@link openBrowserCheckout} — sideload checkout + deep-link return.
 *   3. {@link openManageSubscription} — D-PAY-33 self-service deep links.
 */

import { Linking, Platform } from 'react-native';
import { createLogger } from '../../utils/logger';
import { isStoreVariant } from '../../config/appVariant';
import { InsufficientCreditsError } from '../stub/StubServiceError';
import {
  PaymentsApiError,
  createCheckout,
  type CheckoutSession,
  type PaymentProvider,
} from './paymentsService';

const log = createLogger('[PaymentActions]');

// ── 402 contract ──────────────────────────────────────────────────────────

/**
 * A normalized view of the 402 `quota_exceeded` body (plan 09-02).
 *
 * `coinsAvailable` MAY BE NEGATIVE after a clawback and is preserved verbatim —
 * the UI must display the real number rather than clamping it to zero.
 * `upgradeUrl` being an EMPTY STRING means "there is no upgrade action"; it is
 * not an error and must not render a dead CTA.
 *
 * The legacy `payment_required` / `upgrade_url` / `tier_quota` /
 * `current_usage` fields are gone from the backend and are NOT read here.
 */
export interface QuotaExceeded {
  error: 'quota_exceeded';
  message: string;
  coinsAvailable: number;
  upgradeUrl: string;
}

/**
 * Narrow either error family (`InsufficientCreditsError` from the local
 * preview ledger, or `PaymentsApiError` from a real 402 response) to the
 * shared 402 view. Returns `null` for anything that is not a quota error.
 */
export function flowFromQuotaError(err: unknown): QuotaExceeded | null {
  if (err instanceof InsufficientCreditsError) {
    return {
      error: 'quota_exceeded',
      message: err.message,
      coinsAvailable: err.soulCreditsAvailable ?? 0,
      upgradeUrl: err.upgradeUrl ?? '',
    };
  }
  if (err instanceof PaymentsApiError && err.isQuotaError) {
    return {
      error: 'quota_exceeded',
      message: err.message,
      coinsAvailable: err.coinsAvailable ?? 0,
      upgradeUrl: err.upgradeUrl ?? '',
    };
  }
  return null;
}

/** True when a quota error carries a genuine web upgrade destination. */
export function hasWebUpgrade(quota: QuotaExceeded): boolean {
  return /^https?:\/\//i.test(quota.upgradeUrl);
}

// ── Browser checkout (sideload) ───────────────────────────────────────────

/** The app's custom URL scheme base used for the checkout return link. */
export const APP_URL_SCHEME = 'ai.soulbits.chat';

/**
 * Browser-checkout return URL. The provider redirects here when the hosted
 * checkout finishes; the `orderRef` param lets `BuyCoins` resume polling that
 * exact order.
 *
 * NOTE: the return link is only a HINT — it never marks an order paid. See
 * `useOrderPolling`; the server's order state stays authoritative.
 */
export function checkoutReturnUrl(orderRef: string): string {
  const scheme = Platform.OS === 'ios' ? APP_URL_SCHEME : APP_URL_SCHEME;
  return `${scheme}://buy-coins?orderRef=${encodeURIComponent(orderRef)}`;
}

export interface BrowserCheckoutResult {
  session: CheckoutSession;
  /** True when the OS accepted the URL and the browser opened. */
  opened: boolean;
}

/**
 * Start a hosted browser checkout and open it.
 *
 * @throws {PaymentsApiError} when checkout creation fails (the caller renders
 *   the honest error state).
 */
export async function openBrowserCheckout(
  productId: string,
  provider: PaymentProvider,
): Promise<BrowserCheckoutResult> {
  const session = await createCheckout(productId, provider);
  const opened = await Linking.openURL(session.checkoutUrl).then(
    () => true,
    err => {
      log.warn('failed to open checkout URL', err);
      return false;
    },
  );
  return { session, opened };
}

/** Providers usable for browser checkout (never store SDKs). */
export function browserProviders(providers: readonly string[]): PaymentProvider[] {
  return providers.filter(
    (p): p is PaymentProvider => p === 'lemonsqueezy' || p === 'coingate',
  );
}

// ── Manage subscription (D-PAY-33) ────────────────────────────────────────

/**
 * Deep links for self-service subscription management, per platform/channel:
 *   - Android → Play Subscription Center
 *   - iOS     → the Apple ID subscriptions settings pane
 *   - Web/LS  → the provider's customer portal (from subscription data)
 *
 * These are NAVIGATIONAL LINKS ONLY — there is deliberately no confirm dialog
 * and no in-app cancel surface: cancellation is owned by the store.
 */
export const SUBSCRIPTION_LINKS = {
  /** Play Subscription Center (Android). */
  playSubscriptionCenter:
    'https://play.google.com/store/account/subscriptions',
  /** Apple ID → Subscriptions pane (iOS). */
  appleSubscriptions: 'itms-apps://apps.apple.com/account/subscriptions',
} as const;

/**
 * Open the platform-appropriate subscription management surface.
 *
 * @param lsPortalUrl The Lemonsqueezy customer-portal URL for the active
 *   subscription. When present it wins (the user bought through the web), so we
 *   send them where their billing actually lives.
 * @param fallbackUrl  The wallet's `upgradeUrl` as a last resort.
 * @returns true when a handler accepted the URL.
 */
export async function openManageSubscription(
  lsPortalUrl?: string,
  fallbackUrl?: string,
): Promise<boolean> {
  const candidates: string[] = [];

  if (lsPortalUrl && /^https?:\/\//i.test(lsPortalUrl)) {
    candidates.push(lsPortalUrl);
  }
  if (Platform.OS === 'android') {
    candidates.push(SUBSCRIPTION_LINKS.playSubscriptionCenter);
  } else if (Platform.OS === 'ios') {
    candidates.push(SUBSCRIPTION_LINKS.appleSubscriptions);
  }
  if (fallbackUrl && /^https?:\/\//i.test(fallbackUrl)) {
    candidates.push(fallbackUrl);
  }

  for (const url of candidates) {
    try {
      const supported = await Linking.canOpenURL(url).catch(() => false);
      if (!supported && !/^https?:\/\//i.test(url)) continue;
      await Linking.openURL(url);
      return true;
    } catch (err) {
      log.debug(`subscription link failed: ${url}`, err);
    }
  }
  return false;
}

/**
 * True when this build transacts through a store SDK (and therefore must send
 * users to the store's own subscription centre rather than a web portal).
 */
export function usesStoreBilling(): boolean {
  return isStoreVariant();
}

export const paymentActions = {
  flowFromQuotaError,
  hasWebUpgrade,
  openBrowserCheckout,
  browserProviders,
  openManageSubscription,
  checkoutReturnUrl,
};

export default paymentActions;
