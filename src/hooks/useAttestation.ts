/**
 * useAttestation — SIGNAL-ONLY device attestation (plan 09-12, D-PAY-15).
 *
 * ── THE RULE ──────────────────────────────────────────────────────────────
 * NO CLIENT IS EVER HARD-BLOCKED FOR BEING UNOFFICIAL.
 *
 * Debug builds, sideloaded APKs, scripts and API-key clients are first-class
 * users of this app. Attestation is a fraud-SCORING signal: a missing or
 * failed token yields an "+20 unattested" signal on the server and NOTHING
 * else. This hook therefore:
 *
 *   - has NO blocking state, and no consumer may derive one from it;
 *   - resolves `status` to `'unattested'` (never `'failed'`) whenever the SDK
 *     or the challenge is unavailable;
 *   - swallows every error — it cannot throw into a render path;
 *   - returns `isBlocking: false` as a literal so any future caller that tries
 *     to gate a flow on it is forced to confront that constant.
 *
 * Per D-PAY-15 this holds even if a plan's prose suggests otherwise.
 */

import { useEffect, useRef, useState } from 'react';
import { createLogger } from '../utils/logger';
import {
  getAttestChallenge,
  submitAttestVerdict,
} from '../services/payments/paymentsService';

const log = createLogger('[Attestation]');

export type AttestationStatus = 'idle' | 'collecting' | 'attested' | 'unattested';

export interface AttestationState {
  status: AttestationStatus;
  /**
   * ALWAYS `false`. Attestation is signal-only by construction (D-PAY-15);
   * this literal exists so gating on it is impossible to write by accident.
   */
  isBlocking: false;
}

/**
 * Best-effort attestation.
 *
 * `collectToken` is supplied by a native attestation provider when one is
 * wired for the build. When it is absent — the normal case for debug,
 * sideload and API-key clients — the hook does not even fetch a challenge and
 * settles on `'unattested'`.
 *
 * @param enabled   Set false to skip entirely (defaults to true).
 * @param collectToken Optional platform attestation token provider.
 */
export function useAttestation(
  enabled: boolean = true,
  collectToken?: (nonce: string) => Promise<string | null>,
): AttestationState {
  const [status, setStatus] = useState<AttestationStatus>('idle');
  const ranRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    if (ranRef.current) return;
    ranRef.current = true;

    // No provider → nothing to attest. Stay honest and quiet.
    if (!collectToken) {
      setStatus('unattested');
      return;
    }

    let cancelled = false;
    setStatus('collecting');

    void (async () => {
      try {
        const challenge = await getAttestChallenge();
        if (cancelled) return;
        if (!challenge) {
          setStatus('unattested');
          return;
        }
        const token = await collectToken(challenge.nonce);
        if (cancelled) return;
        if (!token) {
          setStatus('unattested');
          return;
        }
        await submitAttestVerdict(challenge.nonce, token);
        if (!cancelled) setStatus('attested');
      } catch (err) {
        // Never surface, never block — a scoring signal was simply not sent.
        log.debug('attestation skipped (signal-only, non-blocking)', err);
        if (!cancelled) setStatus('unattested');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, collectToken]);

  return { status, isBlocking: false };
}

export default useAttestation;
