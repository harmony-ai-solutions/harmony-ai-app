/**
 * WalletService — coin wallet status + balance (CLOUD backend, plan 09-12).
 *
 * An EventEmitter status singleton (`idle | syncing | ready | failed`) in the
 * style of `CloudSessionService` — the UI subscribes to `'status'` transitions
 * and reads the balance via the typed API.
 *
 * ── BACKEND SWAP (09-12, D-PAY-32) ────────────────────────────────────────
 * The backing store is now `cloudWalletBackend`, which reads
 * `GET /v1/payments/wallet`. The PUBLIC SURFACE IS DELIBERATELY UNCHANGED:
 * `getStatus()`, `getBalance()`, `getSubscription()`, `on('status')` and the
 * `SubscriptionStatus` shape all stay exactly as the pre-designed seam
 * contract recorded in `20-Backend-Concept` §2/§6. That is why the Market
 * balance badge and `MarketScreen`'s `on('status')` refresh keep working
 * without modification — a `ready` emission after a purchase reloads the badge.
 *
 * `walletStubBackend` remains importable (and is still used by
 * `cloudWalletBackend.debit` as the interim local preview ledger) so tests and
 * offline harnesses keep a functional seam.
 *
 * Key design decisions:
 *   - `debit(amount)` is INTERNAL — only `MarketplaceService.acquire` uses it.
 *     UI screens should call `MarketplaceService.acquire` (which checks the
 *     balance and throws `InsufficientCreditsError` when short) instead.
 *   - An `InsufficientCreditsError` from `debit` is a business error, NOT a
 *     wallet failure — the status returns to `ready` (the wallet is healthy,
 *     the user is just short). Unexpected errors flip the status to `failed`.
 *   - A cloud auth/quota failure surfaces as `failed` plus a typed `WalletError`
 *     carrying the HTTP status, so the wallet surface can render the honest
 *     error row with a retry affordance instead of a blank panel.
 *
 * Singleton — use `walletService` (the exported instance).
 */

import EventEmitter from 'eventemitter3';
import * as walletBackend from './cloudWalletBackend';
import { InsufficientCreditsError, WalletError } from '../stub/StubServiceError';
import type { CoinPurchaseOutcome } from '../payments/paymentsService';

// The swapped backend (`cloudWalletBackend`) owns its own logging, so this
// class needs no instance-level logger.

// ── Types ─────────────────────────────────────────────────────────────────

export type WalletStatus = 'idle' | 'syncing' | 'ready' | 'failed';

/**
 * An ACTIVE coin-funded subscription period (phase 09.2, ECO-16/D-ECO-12).
 *
 * `activeUntil` is the `current_period_end` of the user's active
 * `provider='coin'` row. A stacked purchase EXTENDS this instant rather than
 * creating a second period (D-PAY-22).
 */
export interface CoinSubscriptionStatus {
  /** The tier this prepaid period entitles the user to (`core` | `infinite`). */
  tierId: string;
  /** RFC 3339 end of the paid period. */
  activeUntil: string;
}

/**
 * Subscription/tier status — the PRE-DESIGNED seam contract (20-Backend-Concept
 * §2/§6), now populated from `GET /v1/payments/wallet` (09-03).
 *
 * Field-by-field mapping from the wire (all camelCase; coins are int64):
 *   - `tier`           ← `tier`           (e.g. `core`)
 *   - `coinsAvailable` ← `coinsAvailable` (MAY BE NEGATIVE after a clawback —
 *                        never clamped by the client)
 *   - `currentTier`    ← `currentTier`    (e.g. `Core`)
 *   - `upgradeUrl`     ← `upgradeUrl`     (EMPTY STRING = "no upgrade action",
 *                        which is a normal state and not an error)
 *
 * Renamed from `soulCreditsAvailable` to `coinsAvailable` in plan 09-12 Task 4
 * for wire parity with the backend's `coins_available` field.
 *
 * ── THE FOUR KEYS ABOVE ARE LOCKED (ECO-16) ───────────────────────────────
 * `tier`, `coinsAvailable`, `currentTier`, `upgradeUrl` are the pre-designed
 * client contract and stay exactly as they are. Phase 09.2 adds ONE additive
 * nullable field — `coinSubscription` — because a bare tier id cannot express
 * the prepaid-lapse framing the wallet surface has to render ("Active until
 * {{date}}"). It is present-and-null when the user has no coin-funded period,
 * so a caller can branch on `=== null` / `== null` without a presence test.
 *
 * Nothing else was added, and the `on('status')` refresh contract is unchanged:
 * a `ready` emission after any money movement still reloads the balance badge.
 */
export interface SubscriptionStatus {
  tier: string;
  coinsAvailable: number;
  currentTier?: string;
  upgradeUrl?: string;
  /**
   * Phase 09.2 additive. `null` = no active coin-funded period.
   * NEVER presented as a recurring subscription: a coin period lapses at
   * `activeUntil` and does not auto-renew (D-PAY-19).
   */
  coinSubscription?: CoinSubscriptionStatus | null;
}

interface WalletEvents {
  status: (status: WalletStatus) => void;
}

// ── Service ───────────────────────────────────────────────────────────────

export class WalletServiceClass extends EventEmitter<WalletEvents> {
  private static instance: WalletServiceClass | null = null;

  private status: WalletStatus = 'idle';

  private constructor() {
    super();
  }

  static getInstance(): WalletServiceClass {
    if (!WalletServiceClass.instance) {
      WalletServiceClass.instance = new WalletServiceClass();
    }
    return WalletServiceClass.instance;
  }

  // ── Accessors ───────────────────────────────────────────────────────────

  getStatus(): WalletStatus {
    return this.status;
  }

  // ── Balance / subscription ──────────────────────────────────────────────

  /**
   * Current wallet balance (souls). Transitions the status
   * `idle → syncing → ready` (or `failed` on an unexpected backend error).
   */
  async getBalance(): Promise<number> {
    this.setStatus('syncing');
    try {
      const balance = await walletBackend.getBalance();
      this.setStatus('ready');
      return balance;
    } catch (e) {
      this.setStatus('failed');
      throw e;
    }
  }

  /**
   * Subscription/tier status for the current user (stub: tier `free`, balance
   * as `coinsAvailable`). Same status transitions as `getBalance`.
   */
  async getSubscription(): Promise<SubscriptionStatus> {
    this.setStatus('syncing');
    try {
      const subscription = await walletBackend.getSubscription();
      this.setStatus('ready');
      return subscription;
    } catch (e) {
      this.setStatus('failed');
      throw e;
    }
  }

  // ── Internal debit (used by MarketplaceService.acquire) ─────────────────

  /**
   * Debit the wallet. INTERNAL — used by `MarketplaceService.acquire`; UI
   * should call `acquire` instead (it validates balance + throws the typed
   * `InsufficientCreditsError` when short).
   *
   * @throws {InsufficientCreditsError} 402 `quota_exceeded` when the balance
   *   is short. The wallet status returns to `ready` (business error, not a
   *   wallet failure).
   */
  async debit(amount: number): Promise<void> {
    this.setStatus('syncing');
    try {
      await walletBackend.debit(amount);
      this.setStatus('ready');
    } catch (e) {
      if (e instanceof InsufficientCreditsError) {
        // Business error — the wallet itself is healthy; stay usable.
        this.setStatus('ready');
        throw e;
      }
      this.setStatus('failed');
      throw e;
    }
  }

  // ── Coin-funded subscription purchase (phase 09.2, D-ECO-12) ────────────

  /**
   * Buy or extend a subscription with coins.
   *
   * Send-safe by construction: the caller supplies the idempotency key, so a
   * retried attempt that reuses its key debits once. This method does NOT mint
   * a key for you — generating one here would defeat that guarantee, because
   * two calls from a double-tap would each get a fresh key and become two
   * purchases.
   *
   * After a success the status transitions `syncing → ready`, which is the
   * existing `on('status')` refresh path every balance badge already listens
   * to — no new event and no shape change (ECO-16).
   *
   * @throws {InsufficientError} 402 when the balance is short. Nothing is
   *   debited on that path, and the status returns to `ready` (the wallet is
   *   healthy; the user is simply short).
   */
  async purchaseCoinSubscription(
    productId: string,
    idempotencyKey: string,
  ): Promise<CoinPurchaseOutcome> {
    this.setStatus('syncing');
    try {
      const outcome = await walletBackend.purchaseCoinSubscription(
        productId,
        idempotencyKey,
      );
      this.setStatus('ready');
      return outcome;
    } catch (e) {
      if (e instanceof WalletError && e.isQuotaError) {
        // Business error — the wallet itself is healthy; stay usable.
        this.setStatus('ready');
        throw e;
      }
      this.setStatus('failed');
      throw e;
    }
  }

  // ── Internals ───────────────────────────────────────────────────────────

  private setStatus(status: WalletStatus): void {
    this.status = status;
    this.emit('status', status);
  }
}

// ── Singleton export ──────────────────────────────────────────────────────

export const walletService = WalletServiceClass.getInstance();
export default walletService;