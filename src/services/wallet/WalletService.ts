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
import { createLogger } from '../../utils/logger';
import * as walletBackend from './cloudWalletBackend';
import { InsufficientCreditsError } from '../stub/StubServiceError';

const log = createLogger('[Wallet]');

// ── Types ─────────────────────────────────────────────────────────────────

export type WalletStatus = 'idle' | 'syncing' | 'ready' | 'failed';

/**
 * Subscription/tier status — the PRE-DESIGNED seam contract (20-Backend-Concept
 * §2/§6), now populated from `GET /v1/payments/wallet` (09-03).
 *
 * Field-by-field mapping from the wire:
 *   - `tier`                ← `tier`         (e.g. `core`)
 *   - `soulCreditsAvailable`← `coinsAvailable` (int64 coins; MAY BE NEGATIVE
 *                             after a clawback — never clamped)
 *   - `currentTier`         ← `currentTier`  (e.g. `Core`)
 *   - `upgradeUrl`          ← `upgradeUrl`   (EMPTY STRING = "no upgrade action",
 *                             which is a normal state and not an error)
 *
 * The balance field is renamed `coinsAvailable` in plan 09-12 Task 4 for wire
 * parity with `coins_available`; until then the pre-designed name is kept so
 * the swap stays a genuinely internals-only change.
 */
export interface SubscriptionStatus {
  tier: string;
  soulCreditsAvailable: number;
  currentTier?: string;
  upgradeUrl?: string;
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
   * as `soulCreditsAvailable`). Same status transitions as `getBalance`.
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

  // ── Internals ───────────────────────────────────────────────────────────

  private setStatus(status: WalletStatus): void {
    this.status = status;
    this.emit('status', status);
  }
}

// ── Singleton export ──────────────────────────────────────────────────────

export const walletService = WalletServiceClass.getInstance();
export default walletService;