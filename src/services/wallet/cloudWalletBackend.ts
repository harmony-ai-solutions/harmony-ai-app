/**
 * cloudWalletBackend — the CLOUD implementation of the WalletService backend
 * seam (plan 09-12, D-PAY-32).
 *
 * Replaces `walletStubBackend` as WalletService's default backing store. The
 * three-function seam shape is unchanged (`getBalance`, `getSubscription`,
 * `debit`) so `WalletService`'s public surface — `getStatus()`,
 * `getBalance()`, `getSubscription()`, `on('status')` — needs no renegotiation.
 *
 * ── DATA SOURCE ───────────────────────────────────────────────────────────
 * `GET /v1/payments/wallet` (PASETO-authenticated, plan 09-03) returns exactly
 * four keys: `tier`, `coinsAvailable`, `currentTier`, `upgradeUrl`. That maps
 * 1:1 onto `SubscriptionStatus`, which is the pre-designed client contract
 * recorded in `.current_work/senju-rebase-integration/
 * 20-Backend-Concept-Marketplace-Profile.md` §2/§6.
 *
 * Two wire details are load-bearing:
 *   - `coinsAvailable` MAY BE NEGATIVE after a clawback. It is propagated
 *     verbatim — never clamped — so the UI can render the honest negative state.
 *   - `upgradeUrl` being an EMPTY STRING means "there is no upgrade action".
 *     It is NOT an error and must not be treated as a missing/failed field.
 *
 * ── ERROR MAPPING ─────────────────────────────────────────────────────────
 * `PaymentsApiError` is translated into the app-local `WalletError` so screens
 * keep catching the single shared `StubServiceError` taxonomy (`status`,
 * `code`, `isQuotaError`, `isAuthError`, …) regardless of the backing
 * implementation. A 401 (expired PASETO) and a 402 (quota) both surface as
 * failed-status wallet errors carrying their HTTP status — the honest error
 * row renders from that, it is never swallowed into a fake zero balance.
 *
 * ── DEBIT (interim bridge — see SUMMARY deviation DEV-09-12-01) ───────────
 * The coin ledger is server-authoritative: there is no client debit endpoint,
 * and this plan does not move `MarketplaceService.acquire` onto the server
 * (that is a later marketplace plan). `debit` therefore delegates to the
 * in-memory stub ledger so the still-stubbed marketplace acquire flow keeps
 * working, and is documented as a LOCAL PREVIEW ledger with no monetary value.
 * Reads (`getBalance`) stay cloud-sourced. When acquire moves server-side this
 * function is deleted rather than reimplemented.
 */

import { createLogger } from '../../utils/logger';
import {
  PaymentsApiError,
  getWallet,
  purchaseCoinSubscription as purchaseCoinSub,
  type CoinPurchaseOutcome,
} from '../payments/paymentsService';
import { WalletError } from '../stub/StubServiceError';
import * as walletStubBackend from './walletStubBackend';
import type { SubscriptionStatus } from './WalletService';

const log = createLogger('[WalletCloud]');

/**
 * Translate a payments-API failure into the app-local wallet error taxonomy.
 *
 * 401/403 stay auth errors, 402 stays a quota error — both carry their status
 * so the wallet surface can render the honest error row with a retry
 * affordance instead of a blank panel.
 */
function toWalletError(err: unknown): WalletError {
  if (err instanceof PaymentsApiError) {
    const opts: { code?: string; upgradeUrl?: string } = {};
    if (err.code !== undefined) opts.code = err.code;
    // Empty string is the legitimate "no upgrade action" value — only forward a
    // non-empty URL so the UI never renders a dead-button CTA.
    if (err.upgradeUrl) opts.upgradeUrl = err.upgradeUrl;
    if (err.isQuotaError) {
      return new WalletError(402, err.message, { ...opts, code: opts.code ?? 'quota_exceeded' });
    }
    return new WalletError(err.status, err.message, opts);
  }
  if (err instanceof WalletError) return err;
  const message = err instanceof Error ? err.message : 'wallet backend unavailable';
  return new WalletError(0, message, { code: 'wallet_unavailable' });
}

/**
 * Current coin balance from the cloud ledger.
 *
 * @throws {WalletError} with the upstream HTTP status (401 on an expired
 *   PASETO, 402 on quota, 5xx on an outage) — never a fabricated value.
 */
export async function getBalance(): Promise<number> {
  try {
    const wallet = await getWallet();
    return wallet.coinsAvailable;
  } catch (err) {
    log.warn('cloud wallet balance fetch failed', err);
    throw toWalletError(err);
  }
}

/**
 * Tier + balance snapshot mapped onto the pre-designed `SubscriptionStatus`
 * shape. `coinsAvailable` may be negative; `upgradeUrl` may be an empty string
 * meaning "no upgrade action".
 *
 * Phase 09.2: `coinSubscription` is THE one additive field (ECO-16). It is
 * passed through present-and-null so the wallet surface can render the prepaid
 * `Active until {{date}}` framing, or nothing at all when there is no
 * coin-funded period. The four locked keys are untouched.
 */
export async function getSubscription(): Promise<SubscriptionStatus> {
  try {
    const wallet = await getWallet();
    return {
      tier: wallet.tier,
      // Renamed to `coinsAvailable` in Task 4 (wire `coins_available` parity).
      coinsAvailable: wallet.coinsAvailable,
      currentTier: wallet.currentTier,
      upgradeUrl: wallet.upgradeUrl,
      // Additive + nullable. `?? null` collapses "absent" and "null" to one
      // branch for callers, which is what the wire contract intends.
      coinSubscription: wallet.coinSubscription ?? null,
    };
  } catch (err) {
    log.warn('cloud wallet subscription fetch failed', err);
    throw toWalletError(err);
  }
}

/**
 * Buy or extend a subscription with coins (phase 09.2, D-ECO-12).
 *
 * Delegates to `paymentsService.purchaseCoinSubscription`, which sends the
 * `X-Idempotency-Key` header. The CALLER owns the key's lifetime: generate a
 * fresh UUID per purchase ATTEMPT, and reuse that same value if the attempt is
 * retried — a new key on retry is a second purchase.
 *
 * A 402 carries `coinsAvailable` plus the server's `upgradeUrl`, so the
 * shortfall is stated from the server's own number with no follow-up read, and
 * nothing is debited. It surfaces here as the app-local `WalletError` carrying
 * that status so wallet callers keep one error taxonomy.
 */
export async function purchaseCoinSubscription(
  productId: string,
  idempotencyKey: string,
): Promise<CoinPurchaseOutcome> {
  try {
    return await purchaseCoinSub(productId, idempotencyKey);
  } catch (err) {
    log.warn('coin subscription purchase failed', err);
    throw toWalletError(err);
  }
}

/**
 * Debit the LOCAL preview ledger (interim bridge — see the file docstring).
 *
 * Server-side coin spending is authoritative; this only keeps the in-memory
 * marketplace preview purchase path working. It throws the same typed
 * `InsufficientCreditsError` / `WalletError` the stub always did.
 */
export async function debit(amount: number): Promise<void> {
  return walletStubBackend.debit(amount);
}

/**
 * Test seam: reset the local preview ledger. Mirrors the stub's
 * `__resetForTests` so suites that previously reset the stub keep working
 * after the backend swap.
 */
export function __resetForTests(): void {
  walletStubBackend.__resetForTests();
}
