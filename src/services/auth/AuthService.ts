/**
 * Cloud Auth Service — singleton
 *
 * Manages the cloud PASETO + refresh-token lifecycle for the soulbits-cloud
 * backend.  Emits `auth:changed` on login/refresh and `auth:expired` when
 * re-authentication is required.
 *
 * CRITICAL: Cloud credentials live in Keychain (service `com.soulbits.cloud.auth`)
 * and are COMPLETELY independent from the self-hosted HL `soulbits_jwt` path
 * (AsyncStorage).  This file never touches AsyncStorage or the HL connection path.
 */

import EventEmitter from 'eventemitter3';
import { AUTH_ENDPOINTS } from '../../config/cloud';
import {
  saveTokens,
  loadTokens,
  clearTokens,
} from './tokenStorage';

// ── Error types ─────────────────────────────────────────────────────────

export class AuthExpiredError extends Error {
  constructor() {
    super('Cloud auth expired — re-authentication required');
    this.name = 'AuthExpiredError';
  }
}

export class AuthError extends Error {
  /**
   * The HTTP status from the failing response, when known.
   *
   * Screens branch on this numeric value (login 403 → VerifyPrompt, social
   * 409 → conflict message, 401 → invalid credentials) rather than
   * substring-matching the message. Substring matching is brittle because the
   * backend 409 body carries its OWN error string ("An account with this
   * email already exists.") — not the status code — so a `message.includes('409')`
   * check can never match.
   */
  /**
   * The server's `errCode`, when the failing body carried one.
   *
   * 09.3 profile writes branch on this (`username_taken`, `username_reserved`,
   * `rename_cooldown`, `avatar_too_large`, `social_banned`, …) so each failure
   * renders its OWN honest message instead of one generic string.
   */
  constructor(
    public readonly action: string,
    message: string,
    public readonly status?: number,
    public readonly code?: string,
  ) {
    super(`Auth ${action} failed: ${message}`);
    this.name = 'AuthError';
  }
}

// ── Events ──────────────────────────────────────────────────────────────

export interface AuthServiceEvents {
  'auth:changed': (paseto: string) => void;
  'auth:expired': () => void;
}

// ── Types ───────────────────────────────────────────────────────────────

export interface UserProfile {
  id: string;
  email: string;
  display_name: string;
  email_verified: boolean;
  // Optional: the backend MeResponse does not currently return tier_id. Kept
  // optional so the type reflects the wire contract honestly.
  tier_id?: string;
  created_at: string;
  // ── Phase 09.3 profile surface (D-SOC-13/14/19) ──────────────────────
  /** The public handle. Always present and non-empty for a real account. */
  username?: string;
  bio?: string;
  /** The SERVED avatar URL, or null/absent when none is set. */
  avatar_url?: string;
  /**
   * When the caller accepted the Terms of Use, or `null` when they have not.
   *
   * This is the app's never-show-the-sheet-again signal and the proactive
   * counterpart to the `403 tou_acceptance_required` a first UGC write would
   * otherwise produce (D-SOC-19). Always emitted by the server.
   */
  touAcceptedAt?: string | null;
}

interface TokenResponse {
  token: string;
  refresh_token: string;
  expires_at: string; // RFC 3339
}

// ── Singleton ───────────────────────────────────────────────────────────

class AuthServiceClass extends EventEmitter<AuthServiceEvents> {
  private static instance: AuthServiceClass;

  /** In-memory cache — avoids a Keychain read on every `getToken()` call. */
  private _paseto: string | null = null;
  private _refresh: string | null = null;

  /**
   * Parsed expiry in ms (Unix epoch milliseconds).
   * Set from `TokenResponse.expires_at` during login / register / refresh.
   * The PASETO v4.local payload is encrypted — we CANNOT decode claims.
   */
  private _expiresAtMs: number = 0;

  /** Refresh deduplication — non-null while a refresh is in-flight. */
  private _refreshing: Promise<boolean> | null = null;

  // ── Construction ──────────────────────────────────────────────────────

  private constructor() {
    super();
  }

  static getInstance(): AuthServiceClass {
    if (!AuthServiceClass.instance) {
      AuthServiceClass.instance = new AuthServiceClass();
    }
    return AuthServiceClass.instance;
  }

  // ── Public API ────────────────────────────────────────────────────────

  // ──── Login / Register ──────────────────────────────────────────────

  /**
   * Email/password login.
   *
   * Resolves once the token pair is stored + cached; emits `auth:changed`.
   * The backend `POST /v1/auth/login` returns ONLY `{token, refresh_token,
   * expires_at}` — no user profile — so this method returns void. The profile
   * is fetched separately via `getProfile()` (the AuthContext `auth:changed`
   * listener does this and populates `user`).
   */
  async login(email: string, password: string): Promise<void> {
    const res = await fetch(AUTH_ENDPOINTS.login, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    if (!res.ok) {
      const body = await parseErrorBody(res);
      throw new AuthError('login', body?.error ?? `HTTP ${res.status}`, res.status);
    }

    const data = (await res.json()) as TokenResponse;
    await this.handleTokenResponse(data);
  }

  /**
   * Create an account.
   *
   * **`username` is REQUIRED** (D-SOC-14): handles are a participation
   * requirement, so the form collects one explicitly and it is NEVER derived
   * from the email local-part (that derivation was removed — T-09.3-46).
   *
   * The server refuses a bad handle with a DISTINCT field-level `errCode` —
   * `username_required` / `username_invalid` / `username_reserved` /
   * `username_taken` / `content_rejected` / `moderation_unavailable` — so the
   * form can render ONE error against ONE field instead of a generic failure.
   * That code is surfaced on the thrown `AuthError.code`.
   *
   * Registration returns 202 + a verification email — no token pair.
   */
  async register(
    email: string,
    password: string,
    username: string,
    displayName?: string,
  ): Promise<void> {
    const res = await fetch(AUTH_ENDPOINTS.register, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        username,
        ...(displayName ? { display_name: displayName } : {}),
      }),
    });

    if (!res.ok) {
      const body = await parseErrorBody(res);
      const code = await readErrCode(res);
      throw new AuthError(
        'register',
        body?.error ?? `HTTP ${res.status}`,
        res.status,
        code,
      );
    }

    // Registration returns 202 + verification email — no token pair.
  }

  // ──── Resend verification email ──────────────────────────────────────

  /**
   * Resend the email-verification email.
   *
   * POST /v1/auth/resend-verification is unauthenticated (no Bearer).
   *
   * @returns An empty object on success, or `{ retryAfter }` when the
   *          backend returns 429 (rate-limited within a 60s cooldown).
   */
  async resendVerification(email: string): Promise<{ retryAfter?: number }> {
    const res = await fetch(AUTH_ENDPOINTS.resendVerification, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });

    if (res.status === 202) {
      return {};
    }

    if (res.status === 429) {
      const body: { error?: string; retry_after?: number } | null =
        await parseErrorBody(res) as { error?: string; retry_after?: number } | null;
      const retryAfter = body?.retry_after ?? 60;
      return { retryAfter };
    }

    const body = await parseErrorBody(res);
    throw new AuthError(
      'resendVerification',
      body?.error ?? `HTTP ${res.status}`,
      res.status,
    );
  }

  // ──── Social login (stubs until 5-4 / 5-5) ─────────────────────────

  /**
   * Google OAuth login (mobile id_token flow). See `login()` for why this
   * returns void (the backend token-pair response carries no user profile).
   */
  async loginWithGoogle(idToken: string): Promise<void> {
    const res = await fetch(AUTH_ENDPOINTS.google, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id_token: idToken }),
    });

    if (!res.ok) {
      const body = await parseErrorBody(res);
      throw new AuthError(
        'loginWithGoogle',
        body?.error ?? `HTTP ${res.status}`,
        res.status,
      );
    }

    const data = (await res.json()) as TokenResponse;
    await this.handleTokenResponse(data);
  }

  /**
   * Apple Sign-In login (identity_token flow). See `login()` for why this
   * returns void (the backend token-pair response carries no user profile).
   */
  async loginWithApple(identityToken: string): Promise<void> {
    const res = await fetch(AUTH_ENDPOINTS.apple, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity_token: identityToken }),
    });

    if (!res.ok) {
      const body = await parseErrorBody(res);
      throw new AuthError(
        'loginWithApple',
        body?.error ?? `HTTP ${res.status}`,
        res.status,
      );
    }

    const data = (await res.json()) as TokenResponse;
    await this.handleTokenResponse(data);
  }

  // ──── Delegated device enrollment (plan 7-15 E2) ────────────────────

  /**
   * Exchange a single-use desktop-issued enrollment grant for this device's OWN
   * cloud session (`POST /v1/auth/device/enroll`).
   *
   * The backend returns EXACTLY the `TokenResponse` shape every login/OAuth path
   * returns, so this funnels through {@link handleTokenResponse} — the same
   * Keychain persistence + `auth:changed` emit as `login()` (NO parallel token
   * path). Throws {@link AuthError} on a rejected grant (401
   * `enrollment_grant_invalid` on replay/expiry) or a transport error.
   */
  async enrollDevice(params: {
    grant: string;
    deviceId: string;
    deviceName: string;
    platform: string;
  }): Promise<void> {
    const res = await fetch(AUTH_ENDPOINTS.deviceEnroll, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant: params.grant,
        device_id: params.deviceId,
        device_name: params.deviceName,
        platform: params.platform,
      }),
    });

    if (!res.ok) {
      const body = await parseErrorBody(res);
      throw new AuthError('enrollDevice', body?.error ?? `HTTP ${res.status}`, res.status);
    }

    const data = (await res.json()) as TokenResponse;
    await this.handleTokenResponse(data);
  }

  // ──── Portal connect-session redeem (Option B sign-in) ──────────────

  /**
   * Persist a token pair redeemed from the portal connect-session poll
   * (`GET /v1/devices/connect-session/{id}` on the `approved` transition).
   *
   * The redeem response is EXACTLY the login `TokenResponse` shape
   * (`{token, refresh_token, expires_at}`), so this funnels through
   * {@link handleTokenResponse} — the IDENTICAL Keychain persistence +
   * `auth:changed` emit as `login()`. There is NO parallel token path: the
   * AuthContext `auth:changed` listener fetches the profile and flips to
   * `authenticated`, exactly as it did for email/password.
   */
  async applyConnectSessionTokens(tokens: {
    token: string;
    refresh_token: string;
    expires_at: string;
  }): Promise<void> {
    await this.handleTokenResponse(tokens);
  }

  // ──── Refresh ───────────────────────────────────────────────────────

  /**
   * Attempt to refresh the token pair.
   *
   * Returns:
   *  - `true`  → refresh succeeded; a new pair is stored + cached.
   *  - `false` → TERMINAL: the refresh token was rejected (HTTP 401) or no
   *              refresh token is cached. The caller should invalidate and
   *              force re-authentication.
   *
   * THROWS on TRANSIENT failures (network error or a non-401 server error such
   * as 5xx). The caller MUST NOT invalidate in that case — the credentials are
   * still valid and the operation can be retried. This distinction is what
   * prevents a momentary network blip during a 401-refresh from logging the
   * user out.
   */
  async refresh(): Promise<boolean> {
    const rt = this._refresh;
    if (!rt) {
      return false;
    }

    let res: Response;
    try {
      res = await fetch(AUTH_ENDPOINTS.refresh, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: rt }),
      });
    } catch {
      // Network error — transient. Surface it so the caller can retry WITHOUT
      // invalidating the (still-valid) credentials.
      throw new Error('Cloud auth refresh failed: network error');
    }

    if (res.status === 401) {
      return false; // refresh token rejected/expired — terminal
    }

    if (!res.ok) {
      // Non-401 server error (5xx, etc.) — transient; do NOT log the user out.
      throw new Error(`Cloud auth refresh failed: HTTP ${res.status}`);
    }

    const data = (await res.json()) as TokenResponse;
    await this.handleTokenResponse(data);
    return true;
  }

  /**
   * Deduplicated refresh — the single refresh entry point for every caller
   * OTHER than `refresh()` itself.
   *
   * Concurrent callers share ONE in-flight refresh (the same `_refreshing`
   * promise {@link fetch} uses), so a proactive startup refresh and a
   * concurrent authenticated 401 retry never rotate the token twice — which,
   * with a rotating refresh token, risks a reuse-detection rejection.
   *
   * Semantics match {@link refresh}: resolves `true` on success, `false` on a
   * TERMINAL failure (rejected refresh token / none cached), and THROWS on a
   * transient failure (network / 5xx) so the caller can retry WITHOUT
   * invalidating the still-valid credentials.
   */
  async refreshDeduped(): Promise<boolean> {
    try {
      return await (this._refreshing ??= this.refresh());
    } finally {
      this._refreshing = null;
    }
  }

  /**
   * Proactive startup refresh (provider-registry follow-up): refresh the token
   * pair when the cached PASETO is expired or within `thresholdMs` of expiry
   * AND a refresh token is available. Routes through {@link refreshDeduped} so
   * it never races a concurrent 401 retry.
   *
   * Returns `true` when a refresh ran and succeeded, `false` when no refresh
   * was needed OR the refresh token was rejected (terminal). THROWS on a
   * transient failure — the startup caller MUST swallow that (a momentary
   * network blip must not log the user out; the lazy 401 path stays
   * authoritative).
   *
   * @param thresholdMs refresh-ahead window (default 5 minutes).
   */
  async refreshIfExpiring(thresholdMs: number = 5 * 60 * 1000): Promise<boolean> {
    // Load the credential (populates _refresh + _expiresAtMs) if the cache is
    // cold. A throw here means there is no credential at all — nothing to do.
    try {
      await this.getToken();
    } catch {
      return false;
    }

    if (!this._refresh) {
      return false; // no refresh token — cannot refresh
    }

    // `_expiresAtMs` is 0 (absent) or NaN (unparseable) → refresh defensively;
    // otherwise refresh once we are inside the threshold window.
    const exp = this._expiresAtMs;
    const needsRefresh = !(exp > 0) || Date.now() >= exp - thresholdMs;
    if (!needsRefresh) {
      return false;
    }

    return this.refreshDeduped();
  }

  // ──── Logout ────────────────────────────────────────────────────────
  /**
   * Best-effort logout: notify the backend, then clear local credentials
   * regardless of the server response.
   */
  async logout(): Promise<void> {
    try {
      const paseto = this._paseto;
      if (paseto) {
        await fetch(AUTH_ENDPOINTS.logout, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${paseto}`,
            'Content-Type': 'application/json',
          },
        });
      }
    } catch {
      // Network error during logout is non-fatal.
    } finally {
      await this.invalidate();
    }
  }

  // ──── Profile ───────────────────────────────────────────────────────

  /**
   * Fetch the current user's profile from `GET /v1/auth/me`.
   *
   * The underlying `this.fetch()` transparently retries once on 401 with
   * a single deduplicated refresh.  If the refresh also fails,
   * `AuthExpiredError` is thrown naturally — callers do NOT need to handle
   * 401 status explicitly.
   */
  async getProfile(): Promise<UserProfile> {
    const res = await this.fetch(AUTH_ENDPOINTS.me);

    if (!res.ok) {
      const body = await parseErrorBody(res);
      throw new AuthError('getProfile', body?.error ?? `HTTP ${res.status}`);
    }

    return (await res.json()) as UserProfile;
  }

  /**
   * Update the current user's display name via `PATCH /v1/auth/me`.
   *
   * The backend accepts `display_name` ONLY (cross-verified 2026-08-24) —
   * username, bio and avatar uploads are extension items (Phase 9). The PATCH
   * follows the same authenticated-fetch path as getProfile() (single
   * deduplicated 401 refresh). Callers should then re-fetch the profile
   * (AuthContext.refreshUser) so `useAuth().user` reflects the new name.
   *
   * @returns The freshly-fetched profile after the PATCH succeeds.
   */
  async updateDisplayName(displayName: string): Promise<UserProfile> {
    return this.updateProfile({ display_name: displayName.trim() });
  }

  /**
   * Edit the caller's identity in ONE all-or-nothing `PATCH /v1/auth/me`.
   *
   * **Pointer semantics:** an omitted field is UNCHANGED. A form editing only
   * the display name must not send a handle it did not touch.
   *
   * `avatar_url` is deliberately NOT accepted here — the write path is retired
   * (`400 avatar_url_not_accepted`). Use {@link uploadAvatar} /
   * {@link removeAvatar}.
   *
   * The failure branch preserves the server's `errCode` on the thrown
   * `AuthError.code` so callers can render the specific field error
   * (`username_taken`, `username_invalid`, `username_reserved`,
   * `bio_too_long`, `rename_cooldown`, `content_rejected`,
   * `moderation_unavailable`, `social_banned`, `profile_edit_unavailable`)
   * instead of a generic message.
   *
   * @returns The freshly-fetched profile after the PATCH succeeds.
   */
  async updateProfile(fields: {
    display_name?: string;
    username?: string;
    bio?: string;
  }): Promise<UserProfile> {
    const body: Record<string, string> = {};
    if (fields.display_name !== undefined) body.display_name = fields.display_name;
    if (fields.username !== undefined) body.username = fields.username;
    if (fields.bio !== undefined) body.bio = fields.bio;

    const res = await this.fetch(AUTH_ENDPOINTS.me, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const parsed = await parseErrorBody(res);
      const code = await readErrCode(res);
      throw new AuthError(
        'updateProfile',
        parsed?.error ?? `HTTP ${res.status}`,
        res.status,
        code,
      );
    }

    return this.getProfile();
  }

  /**
   * Upload a new avatar as a base64 data URL to `POST /v1/auth/me/avatar`.
   *
   * The declared type is not trusted — the server sniffs the bytes. Failures
   * carry their `errCode` (`avatar_too_large` 413, `avatar_unsupported_type`
   * 415, `avatar_unavailable` 503, `social_banned` 403) on the thrown error.
   *
   * @returns The SERVED avatar URL, so no second request is needed.
   */
  async uploadAvatar(imageDataUrl: string): Promise<string | null> {
    const res = await this.fetch(AUTH_ENDPOINTS.avatar, {
      method: 'POST',
      body: JSON.stringify({ image_data_url: imageDataUrl }),
    });

    if (!res.ok) {
      const parsed = await parseErrorBody(res);
      const code = await readErrCode(res);
      throw new AuthError(
        'uploadAvatar',
        parsed?.error ?? `HTTP ${res.status}`,
        res.status,
        code,
      );
    }

    const data = (await res.json().catch(() => null)) as {
      avatarUrl?: string;
      avatar_url?: string;
    } | null;
    return data?.avatarUrl ?? data?.avatar_url ?? null;
  }

  /**
   * Remove the caller's avatar via `DELETE /v1/auth/me/avatar` (204, idempotent).
   *
   * This is the ONLY removal path: `PATCH { avatar_url }` is RETIRED and refuses
   * unconditionally (`400 avatar_url_not_accepted`). No body, no target id — a
   * caller can only ever remove its own picture.
   */
  async removeAvatar(): Promise<void> {
    const res = await this.fetch(AUTH_ENDPOINTS.avatar, { method: 'DELETE' });

    if (!res.ok) {
      const parsed = await parseErrorBody(res);
      const code = await readErrCode(res);
      throw new AuthError(
        'removeAvatar',
        parsed?.error ?? `HTTP ${res.status}`,
        res.status,
        code,
      );
    }
  }

  /**
   * Record the caller's Terms-of-Use acceptance
   * (`POST /v1/auth/me/tou-acceptance`, 204, idempotent, bodyless).
   *
   * Not subject to the social-ban freeze: acceptance is the REMEDY for the
   * state that blocks posting (D-SOC-19). A repeat call changes nothing.
   */
  async acceptTermsOfUse(): Promise<void> {
    const res = await this.fetch(AUTH_ENDPOINTS.touAcceptance, { method: 'POST' });

    if (!res.ok) {
      const parsed = await parseErrorBody(res);
      const code = await readErrCode(res);
      throw new AuthError(
        'acceptTermsOfUse',
        parsed?.error ?? `HTTP ${res.status}`,
        res.status,
        code,
      );
    }
  }

  // ──── Token access ──────────────────────────────────────────────────

  /**
   * Return the current PASETO, loading from Keychain if the cache is cold.
   *
   * The Keychain read only happens once per app session (on first access
   * after a cold start / after `invalidate()`).
   */
  async getToken(): Promise<string> {
    if (this._paseto) {
      return this._paseto;
    }

    const blob = await loadTokens();
    if (!blob) {
      throw new AuthExpiredError();
    }

    this._paseto = blob.paseto;
    this._refresh = blob.refresh;
    this._expiresAtMs = Date.parse(blob.expires_at);
    return this._paseto;
  }

  /**
   * Cached expiry in Unix epoch milliseconds.
   *
   * Returns 0 when no token is loaded (first launch / after logout).
   *
   * CRITICAL: This value is derived from `TokenResponse.expires_at` (RFC 3339),
   * NOT from PASETO claim decoding — v4.local is encrypted and the App has
   * no symmetric key.
   */
  getTokenExpiresAt(): number {
    return this._expiresAtMs;
  }

  /**
   * Check whether the cached PASETO has already expired.
   *
   * Returns `true` when `_expiresAtMs` is set AND `Date.now()` is at or past
   * it.  Returns `false` when no token is cached (`_expiresAtMs === 0`) so
   * callers can always call this safely (if there is no token, the pre-check
   * is a no-op — the subsequent WS dial will fail with a clearer error).
   *
   * Unlike `ConnectionStateManager.getIsTokenExpired()` (which checks the
   * self-hosted JWT), this checks the cloud PASETO expiry.
   */
  isTokenExpired(): boolean {
    return this._expiresAtMs > 0 && Date.now() >= this._expiresAtMs;
  }

  // ──── Invalidation ──────────────────────────────────────────────────

  /**
   * Clear the in-memory cache AND Keychain credentials.
   *
   * Safe to call multiple times.  Emits `auth:expired` so the AuthContext
   * can transition to `unauthenticated`.
   */
  async invalidate(): Promise<void> {
    this._paseto = null;
    this._refresh = null;
    this._expiresAtMs = 0;
    await clearTokens();
    this.emit('auth:expired');
  }

  // ──── Authenticated fetch ───────────────────────────────────────────

  /**
   * Fetch wrapper — attaches the cloud PASETO Bearer token and transparently
   * retries once on 401 with a single deduplicated refresh.
   *
   * 401 body contract (backend `pkg/auth/auth.go:89-107`):
   *   { "error": "token expired" | "token revoked" | "invalid token" }
   *
   * Refresh semantics: a TERMINAL refresh failure (refresh token rejected →
   * `refresh()` returns `false`) invalidates the credentials once and throws
   * `AuthExpiredError`. A TRANSIENT refresh failure (network / 5xx →
   * `refresh()` throws) propagates WITHOUT invalidating, so a momentary
   * network blip does not log the user out.
   */
  async fetch(
    url: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const paseto = await this.getToken();
    const headers = {
      ...init.headers,
      Authorization: `Bearer ${paseto}`,
      'Content-Type': 'application/json',
    };

    const res = await globalThis.fetch(url, { ...init, headers });
    if (res.status !== 401) {
      return res;
    }

    // ── 401 — attempt one deduplicated refresh, then retry once ───────
    const ok = await this.refreshDeduped();
    if (!ok) {
      await this.invalidate();
      throw new AuthExpiredError();
    }

    const fresh = await this.getToken();
    const retryHeaders = {
      ...init.headers,
      Authorization: `Bearer ${fresh}`,
      'Content-Type': 'application/json',
    };
    return globalThis.fetch(url, { ...init, headers: retryHeaders });
  }

  // ── Internal helpers ──────────────────────────────────────────────────

  private async handleTokenResponse(data: TokenResponse): Promise<void> {
    const { token, refresh_token, expires_at } = data;

    // Persist to Keychain
    await saveTokens(token, refresh_token, expires_at);

    // Update in-memory cache
    this._paseto = token;
    this._refresh = refresh_token;
    this._expiresAtMs = Date.parse(expires_at);

    this.emit('auth:changed', token);
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────

async function parseErrorBody(
  res: Response,
): Promise<{ error?: string } | null> {
  try {
    return (await res.clone().json()) as { error?: string };
  } catch {
    return null;
  }
}

/**
 * Read the server's `errCode` from a failure body without consuming the body
 * the caller may still want to parse. Returns undefined when absent or when the
 * body is not JSON.
 */
async function readErrCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.clone().json()) as { errCode?: unknown };
    return typeof body?.errCode === 'string' ? body.errCode : undefined;
  } catch {
    return undefined;
  }
}

// ── Export singleton ────────────────────────────────────────────────────

const AuthService = AuthServiceClass.getInstance();
export default AuthService;
