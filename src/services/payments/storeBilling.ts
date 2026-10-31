/**
 * storeBilling — Google Play Billing (BillingClient 8+) wrapper (plan 09-12).
 *
 * ── WHY PBL 8+ ────────────────────────────────────────────────────────────
 * Google's Play Billing Library 8 deadline (31 Aug 2026) has already passed
 * (09-RESEARCH "State of the Art"), so `com.android.billingclient:billing:8.x`
 * is a hard release requirement, not an upgrade nicety — releases built against
 * PBL ≤ 7 are rejected. The dependency is pinned in
 * `android/app/build.gradle`.
 *
 * ── EMBEDDED IDENTITY (D-PAY-09) ──────────────────────────────────────────
 * Every purchase launch embeds the authenticated user's identity so the
 * backend can bind the proof to an account:
 *   - `obfuscatedAccountId`  = stable, hashed account reference
 *   - `obfuscatedProfileId`  = stable, hashed profile reference
 * Both are derived deterministically from the cloud user id by
 * {@link deriveObfuscatedIds} — the raw user id is never sent to the store.
 *
 * ── PENDING IS NOT GRANTED ────────────────────────────────────────────────
 * A `PENDING` purchase (cash-based payment methods) is surfaced as
 * `{status: 'pending'}` and NEVER as bought. The UI renders it as pending with
 * a retry hint; the coins only appear after the backend verifies the proof.
 *
 * ── PURCHASE RECOVERY ─────────────────────────────────────────────────────
 * {@link runPurchaseRecovery} re-queries `queryPurchasesAsync` and re-reports
 * every unacknowledged proof on launch and on wallet-surface focus. The
 * backend dedups on proof id, so a replay is SAFE and comes back as
 * `duplicate: true, coinsGranted: 0` — a silent success, never an error.
 *
 * ── NATIVE SURFACE ────────────────────────────────────────────────────────
 * The JS side talks to `NativeModules.SoulbitsBilling` (the same
 * one-bridge-name pattern used by `SoulbitsNotifications`, `KeepScreenOn`,
 * `SoulbitsApkInstall`, …). When the module is absent (iOS, debug JS harness,
 * unit tests) every call degrades honestly to `unavailable` rather than
 * throwing — no purchase surface ever hard-crashes or pretends to succeed.
 */

import { NativeModules, Platform } from 'react-native';
import { createLogger } from '../../utils/logger';
import {
  storeVerify,
  type StoreVerifyResult,
} from '../payments/paymentsService';

const log = createLogger('[StoreBilling]');

// ── Native module surface ─────────────────────────────────────────────────

/** One Play product detail, flattened to the fields the UI needs. */
export interface PlayProductDetails {
  productId: string;
  title: string;
  /** Formatted, localized price string, e.g. `€2.49`. */
  formattedPrice?: string;
  /** Price in micros, as Play reports it. */
  priceAmountMicros?: number;
  currencyCode?: string;
  description?: string;
}

/** A purchase as reported by `queryPurchasesAsync` / the purchase flow. */
export interface PlayPurchase {
  productId: string;
  /** The purchase token — bearer-equivalent, never logged/persisted. */
  purchaseToken: string;
  /**
   * `purchased` | `pending` | `unspecified`.
   * PENDING purchases are cash-based and must NEVER render as bought.
   */
  purchaseState: 'purchased' | 'pending' | 'unspecified';
  /** False until the backend acknowledges the grant. */
  isAcknowledged: boolean;
  orderId?: string;
}

/** The bridge contract implemented by `NativeModules.SoulbitsBilling`. */
interface SoulbitsBillingNativeModule {
  startConnection(): Promise<boolean>;
  queryProductDetails(
    productIds: string[],
  ): Promise<{ products?: PlayProductDetails[] }>;
  launchPurchase(
    productId: string,
    obfuscatedAccountId: string,
    obfuscatedProfileId: string,
  ): Promise<{ purchase?: PlayPurchase; cancelled?: boolean }>;
  launchSubscription(
    productId: string,
    obfuscatedAccountId: string,
    obfuscatedProfileId: string,
  ): Promise<{ purchase?: PlayPurchase; cancelled?: boolean }>;
  queryPurchasesAsync(): Promise<{ purchases?: PlayPurchase[] }>;
  acknowledgePurchase(purchaseToken: string): Promise<boolean>;
  endConnection(): Promise<void>;
}

/** The native module, or `undefined` when this build/platform has no billing. */
function native(): SoulbitsBillingNativeModule | undefined {
  if (Platform.OS !== 'android') return undefined;
  return NativeModules.SoulbitsBilling as SoulbitsBillingNativeModule | undefined;
}

// ── Identity embedding ────────────────────────────────────────────────────

/**
 * Deterministic 64-bit-ish FNV-1a hex digest. Small, dependency-free, and
 * stable across launches — the store only needs an opaque, non-reversible
 * account handle.
 */
function stableHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return (
    h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
  );
}

/**
 * Derive the Play obfuscated account / profile ids from the authenticated
 * cloud user id (D-PAY-09).
 *
 * The raw user id never reaches Google — both values are one-way digests. They
 * are deterministic so the backend can re-derive and cross-check them against
 * the proof's embedded identity.
 */
export function deriveObfuscatedIds(userId: string): {
  obfuscatedAccountId: string;
  obfuscatedProfileId: string;
} {
  return {
    obfuscatedAccountId: `acct-${stableHash(`account:${userId}`)}`,
    obfuscatedProfileId: `prof-${stableHash(`profile:${userId}`)}`,
  };
}

// ── Connection / availability ─────────────────────────────────────────────

let connected = false;

/** True when this platform/build can run Play Billing at all. */
export function isBillingAvailable(): boolean {
  return native() !== undefined;
}

/** Open the BillingClient connection (idempotent). */
export async function connect(): Promise<boolean> {
  const mod = native();
  if (!mod) return false;
  if (connected) return true;
  try {
    connected = await mod.startConnection();
    return connected;
  } catch (err) {
    log.warn('billing connection failed', err);
    connected = false;
    return false;
  }
}

/** Close the BillingClient connection. */
export async function disconnect(): Promise<void> {
  const mod = native();
  if (!mod || !connected) return;
  connected = false;
  try {
    await mod.endConnection();
  } catch (err) {
    log.debug('billing disconnect failed', err);
  }
}

// ── Catalog ───────────────────────────────────────────────────────────────

/**
 * Resolve Play product details for the given product ids. Returns `[]` when
 * billing is unavailable, so the catalog falls back to cloud price data.
 */
export async function queryProductDetails(
  productIds: string[],
): Promise<PlayProductDetails[]> {
  const mod = native();
  if (!mod || productIds.length === 0) return [];
  if (!(await connect())) return [];
  try {
    const res = await mod.queryProductDetails(productIds);
    return res?.products ?? [];
  } catch (err) {
    log.warn('queryProductDetails failed', err);
    return [];
  }
}

// ── Purchase ──────────────────────────────────────────────────────────────

/** Outcome of a purchase launch. `pending` is NOT a success. */
export type PurchaseOutcome =
  | { status: 'granted'; result: StoreVerifyResult; purchase: PlayPurchase }
  | { status: 'pending'; retryAfterSeconds: number; purchase: PlayPurchase }
  | { status: 'cancelled' }
  | { status: 'unavailable' }
  | { status: 'failed'; message: string };

/**
 * Launch a one-time product purchase with the identity embedded (D-PAY-09),
 * then immediately hand the proof to the backend.
 *
 * A `pending` purchase resolves to `{status: 'pending'}` — the caller renders
 * the pending state and MUST NOT treat the coins as bought.
 */
export async function purchaseProduct(
  productId: string,
  userId: string,
): Promise<PurchaseOutcome> {
  const mod = native();
  if (!mod) return { status: 'unavailable' };
  if (!(await connect())) return { status: 'unavailable' };

  const { obfuscatedAccountId, obfuscatedProfileId } =
    deriveObfuscatedIds(userId);

  let purchase: PlayPurchase | undefined;
  try {
    const res = await mod.launchPurchase(
      productId,
      obfuscatedAccountId,
      obfuscatedProfileId,
    );
    if (res?.cancelled || !res?.purchase) return { status: 'cancelled' };
    purchase = res.purchase;
  } catch (err) {
    log.warn('launchPurchase failed', err);
    return {
      status: 'failed',
      message: err instanceof Error ? err.message : 'purchase launch failed',
    };
  }

  // PENDING (cash-based) — honest pending state, never "bought".
  if (purchase.purchaseState === 'pending') {
    return { status: 'pending', retryAfterSeconds: 30, purchase };
  }

  return reportPurchase(purchase, userId);
}

/**
 * Launch a subscription purchase with the identity embedded (D-PAY-09).
 * Same pending/never-granted semantics as {@link purchaseProduct}.
 */
export async function purchaseSubscription(
  productId: string,
  userId: string,
): Promise<PurchaseOutcome> {
  const mod = native();
  if (!mod) return { status: 'unavailable' };
  if (!(await connect())) return { status: 'unavailable' };

  const { obfuscatedAccountId, obfuscatedProfileId } =
    deriveObfuscatedIds(userId);

  let purchase: PlayPurchase | undefined;
  try {
    const res = await mod.launchSubscription(
      productId,
      obfuscatedAccountId,
      obfuscatedProfileId,
    );
    if (res?.cancelled || !res?.purchase) return { status: 'cancelled' };
    purchase = res.purchase;
  } catch (err) {
    log.warn('launchSubscription failed', err);
    return {
      status: 'failed',
      message: err instanceof Error ? err.message : 'purchase launch failed',
    };
  }

  if (purchase.purchaseState === 'pending') {
    return { status: 'pending', retryAfterSeconds: 30, purchase };
  }

  return reportPurchase(purchase, userId);
}

/**
 * Report a Play purchase proof to `/v1/payments/store/verify` and acknowledge
 * it on the granted path.
 *
 * The proof (purchase token) is passed straight through to the verify call and
 * is never logged or persisted (T-09-12-02).
 */
export async function reportPurchase(
  purchase: PlayPurchase,
  userId: string,
): Promise<PurchaseOutcome> {
  const { obfuscatedAccountId, obfuscatedProfileId } =
    deriveObfuscatedIds(userId);

  let result: StoreVerifyResult;
  try {
    result = await storeVerify({
      provider: 'play',
      productId: purchase.productId,
      proof: purchase.purchaseToken,
      obfuscatedAccountId,
      obfuscatedProfileId,
    });
  } catch (err) {
    // A 503 (money-in disabled / kill switch / ACKNOWLEDGE FAILED) means the
    // grant did NOT happen and the SAME proof stays retryable — recovery will
    // re-report it, so this is not fatal here.
    log.warn('store verify failed — will retry on next recovery pass', err);
    return {
      status: 'failed',
      message: err instanceof Error ? err.message : 'verification failed',
    };
  }

  if (result.status === 'pending') {
    return {
      status: 'pending',
      retryAfterSeconds: result.retryAfterSeconds,
      purchase,
    };
  }

  // Granted — acknowledge so Google stops refunding/reclaiming the purchase.
  // A deduped replay (`duplicate: true, coinsGranted: 0`) is still a success
  // and still needs acknowledging; acknowledgement failure is swallowed
  // because recovery will re-report (and re-ack) on the next pass.
  if (!purchase.isAcknowledged) {
    const mod = native();
    if (mod) {
      try {
        await mod.acknowledgePurchase(purchase.purchaseToken);
      } catch (err) {
        log.warn('acknowledge failed — recovery will retry', err);
      }
    }
  }

  return { status: 'granted', result, purchase };
}

// ── Purchase recovery on launch ───────────────────────────────────────────

/** Summary of one silent recovery pass. */
export interface RecoverySummary {
  /** Proofs re-reported this pass. */
  reported: number;
  /** Replays the backend deduped (`duplicate: true, coinsGranted: 0`). */
  duplicates: number;
  /** Proofs still pending at the store / backend. */
  pending: number;
  /** Proofs that failed (503/network) — retried on the next pass. */
  failed: number;
  /** True when this pass changed the balance (caller should refresh). */
  grantedCoins: number;
}

/**
 * Silent purchase-recovery-on-launch.
 *
 * Re-queries `queryPurchasesAsync` and re-reports every purchase that the
 * backend has not yet confirmed. This is intentionally QUIET:
 *   - a deduped replay (`duplicate: true, coinsGranted: 0`) is a success and
 *     produces no error;
 *   - nothing pending → zero UI at all (the caller shows at most a `syncing`
 *     wallet status while the pass is in flight);
 *   - failures are recorded and left for the next pass.
 *
 * Safe to call on every app start and on every wallet-surface focus.
 */
export async function runPurchaseRecovery(
  userId: string,
): Promise<RecoverySummary> {
  const summary: RecoverySummary = {
    reported: 0,
    duplicates: 0,
    pending: 0,
    failed: 0,
    grantedCoins: 0,
  };

  const mod = native();
  if (!mod || !userId) return summary;
  if (!(await connect())) return summary;

  let purchases: PlayPurchase[] = [];
  try {
    const res = await mod.queryPurchasesAsync();
    purchases = res?.purchases ?? [];
  } catch (err) {
    log.debug('queryPurchasesAsync failed — nothing to recover', err);
    return summary;
  }

  for (const purchase of purchases) {
    // Already acknowledged AND unpurchased-state → nothing to do.
    if (purchase.purchaseState === 'pending') {
      summary.pending += 1;
      continue;
    }
    if (purchase.isAcknowledged) continue;

    summary.reported += 1;
    const outcome = await reportPurchase(purchase, userId);
    if (outcome.status === 'granted') {
      // A duplicate is a success: no error, no UI.
      if (outcome.result.status === 'granted' && outcome.result.duplicate) {
        summary.duplicates += 1;
      } else if (outcome.result.status === 'granted') {
        summary.grantedCoins += outcome.result.coinsGranted;
      }
    } else if (outcome.status === 'pending') {
      summary.pending += 1;
    } else if (outcome.status === 'failed') {
      summary.failed += 1;
    }
  }

  return summary;
}
