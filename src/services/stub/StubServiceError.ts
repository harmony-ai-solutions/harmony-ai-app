/**
 * StubServiceError — shared app-local error base for the in-memory stub
 * service layer (marketplace / wallet / social / notifications).
 *
 * Generalizes the observable surface of `APIError` from
 * `@harmony-ai-solutions/soulbits-api-client` (verified against its
 * `dist/index.d.ts`, lines 5372–5389) so UI code can branch on the same
 * `status` / `code` / quota getters whether the backing implementation is
 * this stub or the future real backend. The UI never imports the client's
 * `APIError` directly — it catches these app-local errors instead (the swap
 * seam stays app-owned).
 *
 * Wire-shape parity (binding, A1 directive):
 *   - 402 `quota_exceeded`  → `upgradeUrl` + `coinsAvailable` present
 *   - 504 `gateway_timeout` → `taskId` present
 *   - `isAuthError`   → status 401 | 403
 *   - `isQuotaError`  → status 402
 *   - `isRateLimited` → status 429
 *   - `isServerError` → status >= 500
 *
 * Domain subclasses (`MarketplaceError`, `WalletError`, `SocialError`,
 * `NotificationError`) give the UI a typed catch surface per domain while
 * sharing the single status/code taxonomy.
 */

/** Optional structured fields carried on a stub error (mirrors APIError). */
export interface StubServiceErrorOptions {
  /** Machine-readable backend error code (e.g. 'not_found', 'quota_exceeded'). */
  code?: string;
  /** Present on 402 quota_exceeded — where the user can buy more credits. */
  upgradeUrl?: string;
  currentTier?: string;
  requiredTier?: string;
  /** Present on 402 quota_exceeded — remaining wallet balance. */
  coinsAvailable?: number;
  /** Present on 504 gateway_timeout — id of the async gateway task. */
  taskId?: string;
}

// ── NO PLACEHOLDER UPGRADE DESTINATION ────────────────────────────────────
//
// An upgrade-URL constant pointing at a path this deployment never implemented
// used to live here and was stamped onto every synthesized 402. It was DELETED
// in 09.2-09 (D-ECO-14): an invented destination is worse than none, because it
// sends the user to a 404 while looking authoritative.
//
// A 402 from the real server carries its own `upgradeUrl` (see
// `CoinShortfallError` / the wallet payload) and that value is used as-is. When
// a synthesized error has no server-supplied destination — as below, where the
// local preview ledger has no server to ask — `upgradeUrl` is left ABSENT. The
// caller then resolves the canonical upgrade URL (product id + declared build
// channel) through `services/payments/upgradeUrl.ts`, or falls back to the
// in-app Buy Bits surface. Never a fabricated domain, never a coming-soon state.

export class StubServiceError extends Error {
  /** HTTP-like status of the stub operation. */
  readonly status: number;
  /** Machine-readable error code, when present (e.g. 'quota_exceeded'). */
  readonly code?: string;
  /** Present on 402 quota_exceeded — upgrade destination. */
  readonly upgradeUrl?: string;
  readonly currentTier?: string;
  readonly requiredTier?: string;
  /** Present on 402 quota_exceeded — remaining wallet balance. */
  readonly coinsAvailable?: number;
  /** Present on 504 gateway_timeout — async gateway task id. */
  readonly taskId?: string;

  constructor(status: number, message: string, opts: StubServiceErrorOptions = {}) {
    super(message);
    this.name = 'StubServiceError';
    this.status = status;
    this.code = opts.code;
    this.upgradeUrl = opts.upgradeUrl;
    this.currentTier = opts.currentTier;
    this.requiredTier = opts.requiredTier;
    this.coinsAvailable = opts.coinsAvailable;
    this.taskId = opts.taskId;
  }

  /** True for 401 Unauthorized / 403 Forbidden responses. */
  get isAuthError(): boolean {
    return this.status === 401 || this.status === 403;
  }

  /** True for 402 Payment Required (quota exhausted / insufficient credits). */
  get isQuotaError(): boolean {
    return this.status === 402;
  }

  /** True for 429 Too Many Requests. */
  get isRateLimited(): boolean {
    return this.status === 429;
  }

  /** True for any 5xx server error. */
  get isServerError(): boolean {
    return this.status >= 500;
  }
}

/** Marketplace-domain errors (listing lookup, publish, delist, acquire). */
export class MarketplaceError extends StubServiceError {
  constructor(status: number, message: string, opts: StubServiceErrorOptions = {}) {
    super(status, message, opts);
    this.name = 'MarketplaceError';
  }
}

/** Wallet-domain errors (debit validation). */
export class WalletError extends StubServiceError {
  constructor(status: number, message: string, opts: StubServiceErrorOptions = {}) {
    super(status, message, opts);
    this.name = 'WalletError';
  }
}

/** Social-domain errors (profiles, posts, follows, blocks). */
export class SocialError extends StubServiceError {
  constructor(status: number, message: string, opts: StubServiceErrorOptions = {}) {
    super(status, message, opts);
    this.name = 'SocialError';
  }
}

/** Notification-domain errors. */
export class NotificationError extends StubServiceError {
  constructor(status: number, message: string, opts: StubServiceErrorOptions = {}) {
    super(status, message, opts);
    this.name = 'NotificationError';
  }
}

/**
 * Thrown when a wallet debit would take the balance negative — i.e.
 * `MarketplaceService.acquire` on a listing priced above the current balance.
 *
 * Per the wire contract this is a MarketplaceError (status 402, code
 * `'quota_exceeded'`, carrying the remaining `coinsAvailable`) so the UI can
 * state the shortfall from the server's own number.
 *
 * `upgradeUrl` is deliberately ABSENT here. This error is synthesized by the
 * local preview ledger, which has no server to name a destination; inventing
 * one would be the placeholder this phase deleted. Callers resolve the real
 * destination through `services/payments/upgradeUrl.ts`, which prefers a
 * server value and otherwise builds the canonical URL from a product id — and
 * when it has neither, the in-app Buy Bits surface is the fallback.
 */
export class InsufficientCreditsError extends MarketplaceError {
  constructor(coinsAvailable: number, message?: string) {
    super(
      402,
      message ?? `insufficient coins (${coinsAvailable} available)`,
      {
        code: 'quota_exceeded',
        coinsAvailable,
      },
    );
    this.name = 'InsufficientCreditsError';
  }
}