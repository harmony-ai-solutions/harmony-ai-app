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
import { PaymentsApiError, getWallet } from '../payments/paymentsService';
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
 * shape (all four fields). `coinsAvailable` may be negative; `upgradeUrl` may
 * be an empty string meaning "no upgrade action".
 */
export async function getSubscription(): Promise<SubscriptionStatus> {
  try {
    const wallet = await getWallet();
    return {
      tier: wallet.tier,
      // Renamed to `coinsAvailable` in Task 4 (wire `coins_available` parity).
      soulCreditsAvailable: wallet.coinsAvailable,
      currentTier: wallet.currentTier,
      upgradeUrl: wallet.upgradeUrl,
    };
  } catch (err) {
    log.warn('cloud wallet subscription fetch failed', err);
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
