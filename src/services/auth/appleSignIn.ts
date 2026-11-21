/**
 * Apple Sign-In wrapper
 *
 * Thin typed wrapper around `@invertase/react-native-apple-authentication`.
 * Exports `signInWithApple()` (returns an `AppleSignInResult` with the identity
 * token AND the first-login name) and a typed error discriminator.
 *
 * ── 09.3-11 NOTE: THE E16 NAME CAPTURE LIVES HERE ─────────────────────────
 * `signInWithApple` has NO caller in this build. The app signs in through the
 * PORTAL (Option B, owner-ruled 2026-10-17 — LoginScreen has no native Apple
 * button), so there is no native-Apple signup surface to attach a registration
 * form to. That is a deliberate product decision, not an omission here.
 *
 * The FIRST-LOGIN NAME CAPTURE (E16, D-SOC-14) is nonetheless implemented: Apple
 * returns `fullName` exactly ONCE per Apple ID, so discarding it loses the name
 * forever — the documented trap. The capture is SILENT (no prompt, no screen)
 * and a MISSING name is `null`, never an error surface; the server then derives
 * a wordlist handle. Whatever native Apple path is later reintroduced gets the
 * name for free instead of re-opening this defect.
 *
 * Consequence: the Apple half of SOC-21 cannot be exercised while the portal
 * owns sign-in. Recorded as an unmet sub-row in `09.3-11-SUMMARY.md` rather than
 * faked by inventing a second, parallel sign-in surface.
 *
 * The iOS SIWA capability + entitlement + provisioning profile are applied
 * in Phase 8-1 — SIWA won't work at runtime until then. The wrapper
 * compiles and type-checks regardless.
 *
 * API notes:
 * - `appleAuth.performRequest()` throws on cancellation with
 *   `error.code === appleAuth.Error.CANCELED`.
 * - `appleAuth.isSupported` is `false` on Android and iOS < 13.
 * - `identityToken` is `string | null` on the response; `null` on failure.
 * - `identityToken.email` is only present on the FIRST authorization;
 *   subsequent logins omit it — the backend resolves by `sub`.
 */

import appleAuth from '@invertase/react-native-apple-authentication';

// ── Typed error discriminator ─────────────────────────────────────────

export enum AppleSignInErrorType {
  /** User cancelled the sign-in flow. */
  CANCELLED = 'CANCELLED',
  /** Apple Sign-In is not configured or not available on this device. */
  NOT_CONFIGURED = 'NOT_CONFIGURED',
  /** Other / unexpected failure. */
  UNKNOWN = 'UNKNOWN',
}

/**
 * Typed error thrown by `signInWithApple()`.
 *
 * Consumers switch on `.type` to branch UI behaviour:
 * - `CANCELLED` → silently dismiss (no error toast)
 * - `NOT_CONFIGURED` → show i18n "not available" message
 * - `UNKNOWN` → show generic error
 */
export class AppleSignInError extends Error {
  constructor(
    public readonly type: AppleSignInErrorType,
    message: string,
  ) {
    super(message);
    this.name = 'AppleSignInError';
  }
}

// ── Sign-in wrapper ───────────────────────────────────────────────────

/**
 * The name Apple hands back on the FIRST authorization only (E16, D-SOC-14).
 *
 * Apple returns `fullName` exactly once — on the first sign-in for this app.
 * Every later request returns nulls, which is the trap the phase exists to
 * avoid: an app that reads the name only later never gets it. This value is
 * captured silently and passed into signup/derivation; a MISSING name is not an
 * error and simply yields a wordlist handle server-side.
 */
export interface AppleCapturedName {
  givenName: string | null;
  familyName: string | null;
}

export interface AppleSignInResult {
  identityToken: string;
  /**
   * The name, when Apple supplied one. `null` on a return visit — which is
   * NORMAL, not a failure, and must never surface as an error.
   */
  name: AppleCapturedName | null;
}

/**
 * Launch the native Apple Sign-In flow (iOS only).
 *
 * Steps:
 * 1. Quick check `appleAuth.isSupported` (false on Android / iOS < 13).
 * 2. Present the Apple Sign-In credential sheet.
 * 3. Extract the `identityToken` AND the first-login `fullName` (E16).
 * 4. Return both on success.
 *
 * All failures are mapped to `AppleSignInError` with a typed `.type`
 * discriminator for clean UI branching.
 */
export async function signInWithApple(): Promise<AppleSignInResult> {
  // ── Step 1: Quick availability check ──────────────────────────────
  if (!appleAuth.isSupported) {
    throw new AppleSignInError(
      AppleSignInErrorType.NOT_CONFIGURED,
      'Apple Sign-In is not supported on this device or iOS version',
    );
  }

  // ── Step 2: Native sign-in ────────────────────────────────────────
  try {
    const appleAuthRequestResponse = await appleAuth.performRequest({
      requestedOperation: appleAuth.Operation.LOGIN,
      requestedScopes: [appleAuth.Scope.EMAIL, appleAuth.Scope.FULL_NAME],
    });

    const identityToken = appleAuthRequestResponse.identityToken;
    if (!identityToken) {
      throw new AppleSignInError(
        AppleSignInErrorType.UNKNOWN,
        'Apple Sign-In returned no identityToken',
      );
    }

    // ── Step 3: capture the first-login name, silently (E16) ─────────
    // Present only on the FIRST authorization. Absent on every later one —
    // that is normal, and this returns null rather than raising anything.
    const fullName = appleAuthRequestResponse.fullName;
    const given = fullName?.givenName?.trim() || null;
    const family = fullName?.familyName?.trim() || null;
    const name: AppleCapturedName | null =
      given || family ? { givenName: given, familyName: family } : null;

    return { identityToken, name };
  } catch (err: unknown) {
    // Rethrow our own typed errors as-is
    if (err instanceof AppleSignInError) {
      throw err;
    }

    // Map invertase SDK error codes to typed errors
    if (err && typeof err === 'object' && 'code' in err) {
      const code = (err as { code: unknown }).code;

      if (code === appleAuth.Error.CANCELED) {
        throw new AppleSignInError(
          AppleSignInErrorType.CANCELLED,
          'User cancelled the Apple Sign-In flow',
        );
      }

      if (
        code === appleAuth.Error.INVALID_RESPONSE ||
        code === appleAuth.Error.NOT_HANDLED
      ) {
        throw new AppleSignInError(
          AppleSignInErrorType.NOT_CONFIGURED,
          'Apple Sign-In is not available or not configured on this device',
        );
      }
    }

    // Fallback: anything else → UNKNOWN
    throw new AppleSignInError(
      AppleSignInErrorType.UNKNOWN,
      err instanceof Error ? err.message : 'An unknown Apple Sign-In error occurred',
    );
  }
}
