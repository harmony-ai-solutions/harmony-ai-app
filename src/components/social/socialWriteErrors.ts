/**
 * Shared mapping from a gated-write failure to the ONE rejection surface (E9)
 * plus the acceptance gate (D-SOC-19).
 *
 * Every gated write — a post, a post comment, an image comment — rides the same
 * server chain (ban → ToU → anti-spam → classifier), so the failures are the
 * same vocabulary and must be presented the same way. Centralising the mapping
 * is what keeps the five gated surfaces honest and consistent instead of each
 * inventing its own copy.
 */

import type { RejectionKind } from './ModerationRejection';

/** The server `errCode` carried by a thrown `SocialError`, if any. */
export function errCodeOf(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

/** The retry window (seconds) from a 429, when the server supplied one. */
export function retryAfterOf(err: unknown): number | null {
  const raw = (err as { retryAfter?: unknown } | null)?.retryAfter;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  return null;
}

/** The `reasonCode` a classifier rejection carries, when present. */
export function reasonCodeOf(err: unknown): string | null {
  const raw = (err as { reasonCode?: unknown } | null)?.reasonCode;
  return typeof raw === 'string' ? raw : null;
}

/** What a submit handler should do about a failure. */
export type WriteFailure =
  /** Open the ToU acceptance sheet, then retry the same draft. */
  | { action: 'tou' }
  /** Render the shared inline rejection. */
  | {
      action: 'reject';
      kind: RejectionKind;
      reason: string | null;
      retryWindow: string | null;
      /** Seconds for the client-side clock, when the server demanded a wait. */
      cooldownSeconds: number | null;
    };

/**
 * Classify a gated-write failure.
 *
 * `tou_acceptance_required` becomes `action: 'tou'` — NEVER a rejection, because
 * acceptance is the remedy, not a content verdict.
 */
export function classifyWriteFailure(err: unknown): WriteFailure {
  const code = errCodeOf(err);

  if (code === 'tou_acceptance_required') return { action: 'tou' };

  switch (code) {
    case 'content_rejected':
      return {
        action: 'reject',
        kind: 'rejected',
        reason: reasonCodeOf(err),
        retryWindow: null,
        cooldownSeconds: null,
      };
    case 'moderation_unavailable':
      return {
        action: 'reject',
        kind: 'unavailable',
        reason: null,
        retryWindow: null,
        cooldownSeconds: null,
      };
    case 'duplicate_content':
      return {
        action: 'reject',
        kind: 'duplicate',
        reason: null,
        retryWindow: null,
        cooldownSeconds: null,
      };
    case 'cooldown':
    case 'social_rate_limited': {
      const seconds = retryAfterOf(err) ?? 30;
      return {
        action: 'reject',
        kind: 'rateLimited',
        reason: null,
        retryWindow: `${seconds}s`,
        cooldownSeconds: seconds,
      };
    }
    case 'social_banned':
      return {
        action: 'reject',
        kind: 'banned',
        reason: reasonCodeOf(err),
        retryWindow: null,
        cooldownSeconds: null,
      };
    default:
      // Neutral — identical to a network failure, never hints at target state.
      return {
        action: 'reject',
        kind: 'unavailable',
        reason: null,
        retryWindow: null,
        cooldownSeconds: null,
      };
  }
}
