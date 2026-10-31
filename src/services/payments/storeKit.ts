/**
 * storeKit — StoreKit 2 wrapper (iOS) for plan 09-12.
 *
 * ── EMBEDDED IDENTITY (D-PAY-09) ──────────────────────────────────────────
 * Every purchase is launched with an `appAccountToken` — a **UUID** minted
 * deterministically from the authenticated cloud user id by
 * {@link appAccountTokenFor} and persisted per user (see
 * `loadPersistedAppAccountToken` / `persistAppAccountToken`). Apple echoes the
 * token back on the resulting `Transaction`, which lets the backend bind the
 * JWS proof to an account without trusting any client-asserted identity.
 *
 * The UUID is DETERMINISTIC (UUID-v5-style hash of `userId`), so it survives
 * reinstall and never needs to be re-negotiated — but it is also persisted to
 * AsyncStorage so a future switch to random UUIDs can reuse the same seam.
 *
 * ── UNFINISHED TRANSACTIONS ───────────────────────────────────────────────
 * StoreKit 2 delivers `Transaction.unfinished` for anything not yet `finish()`ed
 * (app killed mid-purchase, network loss, …). {@link runPurchaseRecovery}
 * re-reports each unfinished transaction's JWS to
 * `/v1/payments/store/verify` and calls `finish()` only after the backend
 * confirms. The backend dedups on proof id, so a replay is SAFE and returns
 * `duplicate: true, coinsGranted: 0` — a silent success, never an error.
 *
 * ── PENDING ───────────────────────────────────────────────────────────────
 * StoreKit 2 reports deferred / Ask-to-Buy purchases through
 * `Product.PurchaseResult.pending`. That resolves to `{status: 'pending'}`
 * and MUST NOT render as bought.
 *
 * ── NATIVE SURFACE ────────────────────────────────────────────────────────
 * JS talks to `NativeModules.SoulbitsStoreKit` (one bridge name, same pattern
 * as `SoulbitsNotifications`). When absent (Android, debug harness, tests)
 * every call degrades honestly to `unavailable` — never a crash, never a fake
 * success.
 */

import { NativeModules, Platform } from 'react-native';
import { createLogger } from '../../utils/logger';
import { storeVerify, type StoreVerifyResult } from '../payments/paymentsService';

const log = createLogger('[StoreKit]');

// ── Native module surface ─────────────────────────────────────────────────

/** One StoreKit 2 product, flattened for the UI. */
export interface AppleProduct {
  productId: string;
  displayName: string;
  /** Localized, formatted price string. */
  displayPrice?: string;
  price?: number;
  currencyCode?: string;
  description?: string;
}

/** One StoreKit 2 transaction, as surfaced by the bridge. */
export interface AppleTransaction {
  productId: string;
  /** The signed JWS representation — bearer-equivalent, never logged. */
  jws: string;
  /** The `appAccountToken` embedded at purchase time (UUID string). */
  appAccountToken?: string;
  transactionId?: string;
  /** True once `finish()` has been called on the device. */
  finished: boolean;
  /** `purchased` | `pending` | `failed` (mirrors the PurchaseResult cases). */
  state: 'purchased' | 'pending' | 'failed';
}

/** The bridge contract implemented by `NativeModules.SoulbitsStoreKit`. */
interface SoulbitsStoreKitNativeModule {
  products(productIds: string[]): Promise<{ products?: AppleProduct[] }>;
  purchase(productId: string, appAccountToken: string): Promise<{
    transaction?: AppleTransaction;
    cancelled?: boolean;
    pending?: boolean;
  }>;
  currentEntitlements(): Promise<{ transactions?: AppleTransaction[] }>;
  unfinished(): Promise<{ transactions?: AppleTransaction[] }>;
  finish(transactionId: string): Promise<boolean>;
}

/** The native module, or `undefined` when this platform has no StoreKit. */
function native(): SoulbitsStoreKitNativeModule | undefined {
  if (Platform.OS !== 'ios') return undefined;
  return NativeModules.SoulbitsStoreKit as SoulbitsStoreKitNativeModule | undefined;
}

// ── appAccountToken minting + persistence ─────────────────────────────────

/**
 * The AsyncStorage key holding the minted `appAccountToken` per user.
 *
 * Persistence keeps the SAME UUID across launches so Apple's echoed token and
 * our stored copy always agree. Storage is best-effort: if it is unavailable
 * the deterministic derivation below still yields the identical UUID.
 */
function storageKey(userId: string): string {
  return `@soulbits_payments/appAccountToken/${userId}`;
}

/** AsyncStorage is imported lazily so this module stays test-friendly. */
type KVStore = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

function kv(): KVStore | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('@react-native-async-storage/async-storage');
    const store = (mod?.default ?? mod) as KVStore | undefined;
    return store ?? null;
  } catch {
    return null;
  }
}

/**
 * Mint a deterministic, RFC-4122-shaped UUIDv5-style token from the user id.
 *
 * Deterministic by design: the SAME user always gets the SAME
 * `appAccountToken`, including across reinstalls, so Apple-side transactions
 * and our stored value can never drift. Apple only requires an opaque UUID.
 */
export function appAccountTokenFor(userId: string): string {
  // FNV-1a over three salted passes → 128 bits laid out as a v5 UUID.
  const digest = (salt: string): string => {
    let h1 = 0x811c9dc5;
    let h2 = 0xc2b2ae35;
    const input = `${salt}:${userId}`;
    for (let i = 0; i < input.length; i += 1) {
      const c = input.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= c + i;
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return (
      h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')
    );
  };

  const hex = (digest('a') + digest('b') + digest('c') + digest('d')).slice(0, 32);
  const variantNibble = ((parseInt(hex[16] ?? '8', 16) & 0x3) | 0x8).toString(16);
  // version 5, variant 10xx — RFC 4122 layout.
  const uuid =
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-` +
    `${variantNibble}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  return uuid;
}

/**
 * Read the user's persisted `appAccountToken`, minting AND persisting it on
 * first use. Always resolves — storage failure falls back to the deterministic
 * derivation, which produces the same UUID anyway.
 */
export async function loadPersistedAppAccountToken(
  userId: string,
): Promise<string> {
  const derived = appAccountTokenFor(userId);
  const store = kv();
  if (!store) return derived;
  try {
    const stored = await store.getItem(storageKey(userId));
    if (stored) return stored;
    await store.setItem(storageKey(userId), derived);
    return derived;
  } catch (err) {
    log.debug('appAccountToken storage unavailable — using derived token', err);
    return derived;
  }
}

// ── Availability / catalog ────────────────────────────────────────────────

/** True when this platform/build can run StoreKit 2 at all. */
export function isStoreKitAvailable(): boolean {
  return native() !== undefined;
}

/** Resolve StoreKit 2 products for the given product ids (empty when absent). */
export async function queryProducts(productIds: string[]): Promise<AppleProduct[]> {
  const mod = native();
  if (!mod || productIds.length === 0) return [];
  try {
    const res = await mod.products(productIds);
    return res?.products ?? [];
  } catch (err) {
    log.warn('StoreKit products() failed', err);
    return [];
  }
}

// ── Purchase ──────────────────────────────────────────────────────────────

/** Outcome of a StoreKit purchase. `pending` is NOT a success. */
export type StoreKitOutcome =
  | { status: 'granted'; result: StoreVerifyResult; transaction: AppleTransaction }
  | { status: 'pending'; retryAfterSeconds: number; transaction?: AppleTransaction }
  | { status: 'cancelled' }
  | { status: 'unavailable' }
  | { status: 'failed'; message: string };

/**
 * Launch a StoreKit 2 purchase with `appAccountToken` embedded (D-PAY-09),
 * then hand the JWS proof to the backend.
 *
 * `Product.PurchaseResult.pending` (Ask-to-Buy / deferred) resolves to
 * `{status: 'pending'}` — the caller renders pending and never shows coins as
 * bought.
 */
export async function purchaseProduct(
  productId: string,
  userId: string,
): Promise<StoreKitOutcome> {
  const mod = native();
  if (!mod) return { status: 'unavailable' };

  const appAccountToken = await loadPersistedAppAccountToken(userId);

  let transaction: AppleTransaction | undefined;
  try {
    const res = await mod.purchase(productId, appAccountToken);
    if (res?.cancelled) return { status: 'cancelled' };
    if (res?.pending) return { status: 'pending', retryAfterSeconds: 30 };
    if (!res?.transaction) return { status: 'cancelled' };
    transaction = res.transaction;
  } catch (err) {
    log.warn('StoreKit purchase failed', err);
    return {
      status: 'failed',
      message: err instanceof Error ? err.message : 'purchase failed',
    };
  }

  if (transaction.state === 'pending') {
    return { status: 'pending', retryAfterSeconds: 30, transaction };
  }
  if (transaction.state === 'failed') {
    return { status: 'failed', message: 'StoreKit reported a failed transaction' };
  }

  return reportTransaction(transaction, userId);
}

/**
 * Report a StoreKit transaction's JWS to `/v1/payments/store/verify`, then
 * `finish()` it on the granted path.
 *
 * The JWS is bearer-equivalent: it is passed straight through and never
 * logged or persisted (T-09-12-02).
 */
export async function reportTransaction(
  transaction: AppleTransaction,
  userId: string,
): Promise<StoreKitOutcome> {
  const appAccountToken =
    transaction.appAccountToken ?? (await loadPersistedAppAccountToken(userId));

  let result: StoreVerifyResult;
  try {
    result = await storeVerify({
      provider: 'apple',
      productId: transaction.productId,
      proof: transaction.jws,
      appAccountToken,
    });
  } catch (err) {
    // 503 (money-in disabled / kill switch / ACKNOWLEDGE FAILED) means the
    // grant did NOT happen; the same proof stays retryable, and recovery
    // re-reports it because the transaction stays unfinished.
    log.warn('store verify failed — transaction stays unfinished for recovery', err);
    return {
      status: 'failed',
      message: err instanceof Error ? err.message : 'verification failed',
    };
  }

  if (result.status === 'pending') {
    return {
      status: 'pending',
      retryAfterSeconds: result.retryAfterSeconds,
      transaction,
    };
  }

  // Granted (including a deduped replay) → finish so Apple stops re-delivering
  // it. A finish() failure is harmless: recovery re-reports next launch.
  if (!transaction.finished && transaction.transactionId) {
    const mod = native();
    if (mod) {
      try {
        await mod.finish(transaction.transactionId);
      } catch (err) {
        log.warn('StoreKit finish() failed — recovery will retry', err);
      }
    }
  }

  return { status: 'granted', result, transaction };
}

// ── Purchase recovery on launch ───────────────────────────────────────────

/** Summary of one silent recovery pass. */
export interface StoreKitRecoverySummary {
  reported: number;
  duplicates: number;
  pending: number;
  failed: number;
  grantedCoins: number;
}

/**
 * Silent purchase-recovery-on-launch for iOS.
 *
 * Reads `Transaction.unfinished`, re-reports each proof, and finishes only the
 * ones the backend confirmed. A deduped replay (`duplicate: true,
 * coinsGranted: 0`) is a success and produces NO error; nothing outstanding →
 * no UI at all.
 */
export async function runPurchaseRecovery(
  userId: string,
): Promise<StoreKitRecoverySummary> {
  const summary: StoreKitRecoverySummary = {
    reported: 0,
    duplicates: 0,
    pending: 0,
    failed: 0,
    grantedCoins: 0,
  };

  const mod = native();
  if (!mod || !userId) return summary;

  let transactions: AppleTransaction[] = [];
  try {
    const res = await mod.unfinished();
    transactions = res?.transactions ?? [];
  } catch (err) {
    log.debug('StoreKit unfinished() failed — nothing to recover', err);
    return summary;
  }

  for (const transaction of transactions) {
    if (transaction.state === 'pending') {
      summary.pending += 1;
      continue;
    }
    summary.reported += 1;
    const outcome = await reportTransaction(transaction, userId);
    if (outcome.status === 'granted') {
      const granted = outcome.result;
      if (granted.status === 'granted' && granted.duplicate) {
        summary.duplicates += 1;
      } else if (granted.status === 'granted') {
        summary.grantedCoins += granted.coinsGranted;
      }
    } else if (outcome.status === 'pending') {
      summary.pending += 1;
    } else if (outcome.status === 'failed') {
      summary.failed += 1;
    }
  }

  return summary;
}
