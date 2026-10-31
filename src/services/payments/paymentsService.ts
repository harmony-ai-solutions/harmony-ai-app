/**
 * paymentsService — typed client for the Soulbits payments API (plan 09-12).
 *
 * Wraps the backend routes that back the Buy-Bits / wallet surface:
 *
 *   GET  /v1/payments/wallet            [PASETO]  → exactly four keys
 *   GET  /v1/payments/wallet/history    [PASETO]  → { entries, nextCursor? }
 *   GET  /v1/payments/products          [public]  → PaymentProduct[]
 *   POST /v1/payments/checkout          [PASETO]  → 201 CheckoutSession
 *   GET  /v1/payments/orders/{ref}      [PASETO]  → PaymentOrder (404 if not owner)
 *   POST /v1/payments/store/verify      [PASETO]  → 200 granted | 202 pending
 *   POST /v1/payments/attest/challenge  [PASETO]  → nonce (signal-only)
 *   POST /v1/payments/attest/verdict    [PASETO]  → best-effort, never throws
 *
 * ── TRANSPORT ─────────────────────────────────────────────────────────────
 * Deliberately reuses the app's EXISTING authenticated-fetch primitive
 * (`authFetch` → `AuthService.fetch`), which injects the PASETO bearer header
 * and performs the single deduplicated 401 refresh-then-retry. No second HTTP
 * client and no second token source is introduced — `SyncRotationClient`
 * established this raw-fetch-over-authFetch pattern for `/v1/account/*`.
 *
 * ── WIRE CONTRACT ─────────────────────────────────────────────────────────
 * All money is **int64 cents**; all field names are **camelCase**. The 402 body
 * is the plan-09-02 shape and carries `coinsAvailable` (which MAY be negative
 * after a clawback) plus `upgradeUrl` (empty string = "no upgrade action", NOT
 * an error). The legacy `payment_required` / `upgrade_url` / `tier_quota` /
 * `current_usage` fields are gone and are never parsed here.
 *
 * ── TOKEN HYGIENE (T-09-12-02) ────────────────────────────────────────────
 * Purchase tokens / JWS proofs are bearer-equivalent. They exist only as
 * arguments to {@link storeVerify} and are never logged, cached, or persisted.
 */

import { CLOUD_HOSTS } from '../../config/cloud';
import { authFetch } from '../auth/authFetch';
import { createLogger } from '../../utils/logger';

const log = createLogger('[Payments]');

// ── Wire types ────────────────────────────────────────────────────────────

/** `GET /v1/payments/wallet` — exactly four keys, all present. */
export interface WalletSnapshot {
  /** Tier id, e.g. `core`. */
  tier: string;
  /**
   * Coin balance in whole coins (int64 on the wire). May be NEGATIVE after a
   * clawback — the UI must render that honestly rather than clamping to 0.
   */
  coinsAvailable: number;
  /** Human-readable tier name, e.g. `Core`. */
  currentTier: string;
  /** Where to send an upgrade; EMPTY STRING means "no upgrade action". */
  upgradeUrl: string;
}

/** One wallet-ledger entry. */
export interface WalletHistoryEntry {
  /** Ledger kind, e.g. `purchase`. */
  kind: string;
  /** Signed coin delta (negative for clawbacks/spend). */
  delta: number;
  /** Balance after this entry was applied. */
  resultingBalance: number;
  /** Provider that caused the entry, e.g. `lemonsqueezy`. */
  causeProvider: string;
  /** Provider-side reference (order id, proof id, …). */
  causeRef: string;
  /** RFC 3339 timestamp. */
  createdAt: string;
}

/** One page of wallet history. `nextCursor` is present ONLY when another page exists. */
export interface WalletHistoryPage {
  entries: WalletHistoryEntry[];
  nextCursor?: string;
}

/** A purchasable product from the public catalog. */
export interface PaymentProduct {
  /** Catalog id, e.g. `coins_s`. */
  id: string;
  /** `credit_pack` | `subscription` | … */
  kind: string;
  displayName: string;
  /** Present on credit packs. MAY be absent — the UI renders an explicit '—'. */
  coinsAmount?: number;
  /** Price in EUR cents. MAY be absent — the UI renders an explicit '—'. */
  priceEurCents?: number;
  /** Providers that can fulfil this product, e.g. `['lemonsqueezy']`. */
  providers: string[];
  /** Present on subscription rows ONLY. */
  billingPeriod?: string;
}

/**
 * Provider ids. `play` / `apple` are in-app store channels; `lemonsqueezy` /
 * `coingate` are the browser (sideload) checkout channels.
 */
export type PaymentProvider = 'lemonsqueezy' | 'coingate' | 'play' | 'apple';

/** `POST /v1/payments/checkout` (201). */
export interface CheckoutSession {
  checkoutUrl: string;
  orderRef: string;
  provider: string;
  productId: string;
  /** RFC 3339 expiry of the hosted checkout session. */
  expiresAt: string;
}

/** Server-side order lifecycle. */
export type OrderStatus =
  | 'pending'
  | 'confirming'
  | 'paid'
  | 'failed'
  | 'expired'
  | 'under_review'
  | 'refunded';

/** Terminal statuses — polling must stop once one of these is observed. */
export const TERMINAL_ORDER_STATUSES: readonly OrderStatus[] = [
  'paid',
  'failed',
  'expired',
  'refunded',
];

/** True when the order can no longer change and polling should stop. */
export function isTerminalOrderStatus(status: OrderStatus): boolean {
  return TERMINAL_ORDER_STATUSES.includes(status);
}

/** `GET /v1/payments/orders/{ref}`. */
export interface PaymentOrder {
  orderRef: string;
  provider: string;
  productId: string;
  status: OrderStatus;
  /** Price in EUR cents. */
  eurCents: number;
  /** Crypto amount to send (crypto orders only). Absent → render '—'. */
  payAmount?: string;
  /** Crypto currency, e.g. `BTC`. Absent → render '—'. */
  payCurrency?: string;
  /** RFC 3339 expiry; drives the 'Expires in' countdown. */
  expiresAt?: string;
}

/** `POST /v1/payments/store/verify` request. */
export interface StoreVerifyRequest {
  provider: 'play' | 'apple';
  productId: string;
  /**
   * The purchase proof: the Play purchase token, or the StoreKit 2 JWS
   * transaction. Bearer-equivalent — never logged or persisted.
   */
  proof: string;
  /** Play only — the obfuscated account id embedded at launch (D-PAY-09). */
  obfuscatedAccountId?: string;
  /** Play only — the obfuscated profile id embedded at launch (D-PAY-09). */
  obfuscatedProfileId?: string;
  /** Apple only — the appAccountToken UUID embedded at purchase time. */
  appAccountToken?: string;
}

/** Fresh grant (200). */
export interface StoreVerifyGranted {
  status: 'granted';
  provider: string;
  productId: string;
  /** Coins credited by THIS call. 0 for a replay or a subscription activation. */
  coinsGranted: number;
  /** Balance after the grant. 0 for subscription activations. */
  coinsAvailable: number;
  /**
   * True when the proof was already redeemed. This is a SUCCESS, not an error:
   * the purchase-recovery path re-reports proofs on every launch and relies on
   * the server dedup returning `duplicate: true, coinsGranted: 0`.
   */
  duplicate: boolean;
}

/** Pending verification (202) — the store has not settled the purchase yet. */
export interface StoreVerifyPending {
  status: 'pending';
  provider: string;
  productId: string;
  /** Backoff hint for the next re-report attempt. */
  retryAfterSeconds: number;
}

export type StoreVerifyResult = StoreVerifyGranted | StoreVerifyPending;

/** A nonce from `POST /v1/payments/attest/challenge` (signal-only). */
export interface AttestChallenge {
  nonce: string;
  /** RFC 3339 expiry; absent when the server does not set one. */
  expiresAt?: string;
}

// ── Errors ────────────────────────────────────────────────────────────────

/**
 * A payments-API failure carrying the observable HTTP surface the UI branches
 * on. Mirrors the `StubServiceError` taxonomy so screens treat both alike.
 */
export class PaymentsApiError extends Error {
  readonly status: number;
  /** Machine-readable backend code, e.g. `quota_exceeded`. */
  readonly code?: string;
  /**
   * Present on 402 `quota_exceeded` — remaining coin balance. MAY be NEGATIVE
   * (post-clawback); callers must not clamp it before display.
   */
  readonly coinsAvailable?: number;
  /** Present on 402 `quota_exceeded` — upgrade destination (may be empty). */
  readonly upgradeUrl?: string;

  constructor(
    status: number,
    message: string,
    opts: { code?: string; coinsAvailable?: number; upgradeUrl?: string } = {},
  ) {
    super(message);
    this.name = 'PaymentsApiError';
    this.status = status;
    this.code = opts.code;
    this.coinsAvailable = opts.coinsAvailable;
    this.upgradeUrl = opts.upgradeUrl;
  }

  /** 402 — insufficient coins. */
  get isQuotaError(): boolean {
    return this.status === 402;
  }

  /** 401 / 403. */
  get isAuthError(): boolean {
    return this.status === 401 || this.status === 403;
  }

  /** 404 — e.g. an order ref the caller does not own (never 403). */
  get isNotFound(): boolean {
    return this.status === 404;
  }

  /**
   * 503 — money-in disabled, kill switch, or ACKNOWLEDGE FAILED. The grant did
   * NOT happen and the SAME proof is retryable, so the recovery path may
   * re-report it later without any risk of double-crediting.
   */
  get isServiceUnavailable(): boolean {
    return this.status === 503;
  }
}

// ── Transport plumbing ────────────────────────────────────────────────────

/** Injectable fetch (tests). Defaults to the app's authenticated fetch. */
export type PaymentsFetch = (url: string, init?: RequestInit) => Promise<Response>;

let fetchImpl: PaymentsFetch = authFetch;
/** Public (unauthenticated) fetch — the catalog endpoint needs no bearer. */
let publicFetchImpl: PaymentsFetch = (url, init) => globalThis.fetch(url, init);

/**
 * Override the transport (tests / offline harnesses). Passing `undefined`
 * restores the production defaults.
 */
export function __setPaymentsFetchForTests(
  authed?: PaymentsFetch,
  isPublic?: PaymentsFetch,
): void {
  fetchImpl = authed ?? authFetch;
  publicFetchImpl = isPublic ?? ((url, init) => globalThis.fetch(url, init));
}

function baseUrl(): string {
  return CLOUD_HOSTS.session.replace(/\/$/, '');
}

function apiUrl(path: string): string {
  return `${baseUrl()}${path}`;
}

/** Path constants (exported for tests + callers that need to match on them). */
export const PAYMENTS_PATHS = {
  wallet: '/v1/payments/wallet',
  walletHistory: '/v1/payments/wallet/history',
  products: '/v1/payments/products',
  checkout: '/v1/payments/checkout',
  order: (ref: string) => `/v1/payments/orders/${encodeURIComponent(ref)}`,
  storeVerify: '/v1/payments/store/verify',
  attestChallenge: '/v1/payments/attest/challenge',
  attestVerdict: '/v1/payments/attest/verdict',
} as const;

interface ErrorBody {
  error?: string;
  message?: string;
  code?: string;
  coinsAvailable?: unknown;
  upgradeUrl?: unknown;
}

/**
 * Read an error body defensively. The 402 contract is the plan-09-02 shape
 * (`error`/`message`/`coinsAvailable`/`upgradeUrl`) — legacy keys are ignored.
 */
async function parseErrorBody(res: Response): Promise<ErrorBody | null> {
  try {
    const body: unknown = await res.json();
    if (body && typeof body === 'object') return body as ErrorBody;
    return null;
  } catch {
    return null;
  }
}

function numOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function strOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Build a {@link PaymentsApiError} from a non-OK response.
 *
 * The 402 arm lifts `coinsAvailable` + `upgradeUrl` off the plan-09-02 body so
 * the UI can cite the remaining balance and offer the upgrade CTA without any
 * re-reading of the response.
 */
async function toApiError(res: Response, fallbackMessage: string): Promise<PaymentsApiError> {
  const body = await parseErrorBody(res);
  const code = strOrUndefined(body?.code) ?? strOrUndefined(body?.error);
  const message = strOrUndefined(body?.message) ?? fallbackMessage;
  if (res.status === 402) {
    return new PaymentsApiError(402, message, {
      code: code ?? 'quota_exceeded',
      coinsAvailable: numOrUndefined(body?.coinsAvailable),
      upgradeUrl: strOrUndefined(body?.upgradeUrl) ?? '',
    });
  }
  return new PaymentsApiError(res.status, message, { code });
}

async function getJson<T>(path: string, what: string, fetcher: PaymentsFetch): Promise<T> {
  const res = await fetcher(apiUrl(path), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw await toApiError(res, `${what} failed (${res.status})`);
  return (await res.json()) as T;
}

async function postJson<T>(
  path: string,
  payload: unknown,
  what: string,
  opts: { expect?: readonly number[] } = {},
): Promise<{ status: number; body: T }> {
  const res = await fetchImpl(apiUrl(path), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const expect = opts.expect ?? [200];
  if (!expect.includes(res.status) || !res.ok) {
    throw await toApiError(res, `${what} failed (${res.status})`);
  }
  return { status: res.status, body: (await res.json()) as T };
}

// ── Wallet ────────────────────────────────────────────────────────────────

/** `GET /v1/payments/wallet` — tier + coin balance (authenticated). */
export async function getWallet(): Promise<WalletSnapshot> {
  const raw = await getJson<Record<string, unknown>>(
    PAYMENTS_PATHS.wallet,
    'wallet fetch',
    fetchImpl,
  );
  const coinsAvailable = numOrUndefined(raw?.coinsAvailable);
  if (coinsAvailable === undefined) {
    throw new PaymentsApiError(500, 'wallet response missing coinsAvailable');
  }
  return {
    tier: strOrUndefined(raw?.tier) ?? 'free',
    // Negative balances are legitimate (clawbacks) — preserved verbatim.
    coinsAvailable,
    currentTier: strOrUndefined(raw?.currentTier) ?? strOrUndefined(raw?.tier) ?? 'Free',
    // '' is meaningful ("no upgrade action") — preserved, not defaulted away.
    upgradeUrl: strOrUndefined(raw?.upgradeUrl) ?? '',
  };
}

/** `GET /v1/payments/wallet/history` — one page of ledger entries. */
export async function getWalletHistory(cursor?: string): Promise<WalletHistoryPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const raw = await getJson<{ entries?: unknown; nextCursor?: unknown }>(
    `${PAYMENTS_PATHS.walletHistory}${query}`,
    'wallet history fetch',
    fetchImpl,
  );
  const entries = Array.isArray(raw?.entries) ? (raw.entries as WalletHistoryEntry[]) : [];
  const nextCursor = strOrUndefined(raw?.nextCursor);
  return nextCursor === undefined ? { entries } : { entries, nextCursor };
}

// ── Catalog ───────────────────────────────────────────────────────────────

/**
 * `GET /v1/payments/products` — the PUBLIC catalog. No bearer token is sent:
 * the endpoint is public and the list must render for signed-out browsers too.
 */
export async function getProducts(): Promise<PaymentProduct[]> {
  const res = await publicFetchImpl(apiUrl(PAYMENTS_PATHS.products), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw await toApiError(res, `product catalog fetch failed (${res.status})`);
  const raw: unknown = await res.json();
  if (!Array.isArray(raw)) return [];
  return raw.map((row: unknown): PaymentProduct => {
    const r = (row ?? {}) as Record<string, unknown>;
    const providers = Array.isArray(r.providers)
      ? (r.providers as unknown[]).filter((p): p is string => typeof p === 'string')
      : [];
    const product: PaymentProduct = {
      id: strOrUndefined(r.id) ?? '',
      kind: strOrUndefined(r.kind) ?? '',
      displayName: strOrUndefined(r.displayName) ?? '',
      providers,
    };
    const coinsAmount = numOrUndefined(r.coinsAmount);
    if (coinsAmount !== undefined) product.coinsAmount = coinsAmount;
    const priceEurCents = numOrUndefined(r.priceEurCents);
    if (priceEurCents !== undefined) product.priceEurCents = priceEurCents;
    const billingPeriod = strOrUndefined(r.billingPeriod);
    if (billingPeriod !== undefined) product.billingPeriod = billingPeriod;
    return product;
  });
}

// ── Checkout (browser / sideload) ─────────────────────────────────────────

/**
 * `POST /v1/payments/checkout` (201) — start a hosted checkout for a product.
 * Returns the hosted `checkoutUrl` plus the `orderRef` used for polling.
 */
export async function createCheckout(
  productId: string,
  provider: PaymentProvider,
): Promise<CheckoutSession> {
  const { body } = await postJson<CheckoutSession>(
    PAYMENTS_PATHS.checkout,
    { productId, provider },
    'checkout create',
    { expect: [200, 201] },
  );
  return body;
}

// ── Orders ────────────────────────────────────────────────────────────────

/**
 * `GET /v1/payments/orders/{ref}` — server-authoritative order state.
 *
 * A non-owner gets **404** (never 403), so the caller can present "not found"
 * without leaking order existence.
 */
export async function getOrder(orderRef: string): Promise<PaymentOrder> {
  return getJson<PaymentOrder>(PAYMENTS_PATHS.order(orderRef), 'order fetch', fetchImpl);
}

// ── Store verification ────────────────────────────────────────────────────

/**
 * `POST /v1/payments/store/verify` — hand a store proof to the backend.
 *
 * Returns the granted result on 200 (including `duplicate: true` replays, which
 * are a success) or the pending result on 202. A 503 means ACKNOWLEDGE FAILED /
 * money-in disabled / kill switch: the grant did NOT happen and the SAME proof
 * stays retryable, so the recovery path simply re-reports it later.
 *
 * The proof is passed straight into the request body and is never logged.
 */
export async function storeVerify(req: StoreVerifyRequest): Promise<StoreVerifyResult> {
  const res = await fetchImpl(apiUrl(PAYMENTS_PATHS.storeVerify), {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (res.status !== 200 && res.status !== 202) {
    throw await toApiError(res, `store verification failed (${res.status})`);
  }
  const body = (await res.json()) as Record<string, unknown>;
  const status = strOrUndefined(body?.status);
  if (status === 'pending') {
    const retryAfterSeconds = numOrUndefined(body?.retryAfterSeconds) ?? 30;
    return {
      status: 'pending',
      provider: strOrUndefined(body?.provider) ?? req.provider,
      productId: strOrUndefined(body?.productId) ?? req.productId,
      retryAfterSeconds,
    };
  }
  return {
    status: 'granted',
    provider: strOrUndefined(body?.provider) ?? req.provider,
    productId: strOrUndefined(body?.productId) ?? req.productId,
    coinsGranted: numOrUndefined(body?.coinsGranted) ?? 0,
    coinsAvailable: numOrUndefined(body?.coinsAvailable) ?? 0,
    duplicate: body?.duplicate === true,
  };
}

// ── Attestation (SIGNAL-ONLY — D-PAY-15) ──────────────────────────────────
//
// Attestation is a fraud SCORING signal. It must never gate a user-facing
// flow: debug builds, sideloaded APKs, scripts and API-key clients are
// first-class users and simply present no token. Consequently BOTH functions
// below are structurally non-blocking — they resolve to a null/void result and
// swallow every error instead of throwing, so no caller can accidentally turn
// a missing attestation token into a hard stop.

/**
 * `POST /v1/payments/attest/challenge` — fetch a nonce for the attestation
 * SDK. Resolves to `null` on ANY failure. Never throws, never blocks.
 */
export async function getAttestChallenge(): Promise<AttestChallenge | null> {
  try {
    const res = await fetchImpl(apiUrl(PAYMENTS_PATHS.attestChallenge), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      log.debug(`attest challenge unavailable (${res.status}) — continuing unattested`);
      return null;
    }
    const body = (await res.json()) as Record<string, unknown>;
    const nonce = strOrUndefined(body?.nonce);
    if (!nonce) return null;
    const challenge: AttestChallenge = { nonce };
    const expiresAt = strOrUndefined(body?.expiresAt);
    if (expiresAt !== undefined) challenge.expiresAt = expiresAt;
    return challenge;
  } catch (err) {
    log.debug('attest challenge failed — continuing unattested', err);
    return null;
  }
}

/**
 * `POST /v1/payments/attest/verdict` — submit the SDK's verdict token.
 * Best-effort: resolves `void` on every outcome. Never throws, never blocks.
 */
export async function submitAttestVerdict(
  nonce: string,
  token: string,
): Promise<void> {
  try {
    await fetchImpl(apiUrl(PAYMENTS_PATHS.attestVerdict), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ nonce, token }),
    });
  } catch (err) {
    log.debug('attest verdict submission failed — ignored (signal-only)', err);
  }
}

export const paymentsService = {
  getWallet,
  getWalletHistory,
  getProducts,
  createCheckout,
  getOrder,
  storeVerify,
  getAttestChallenge,
  submitAttestVerdict,
};

export default paymentsService;
