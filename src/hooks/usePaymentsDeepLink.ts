/**
 * usePaymentsDeepLink — browser-checkout return handling (plan 09-12).
 *
 * The sideload (non-store) purchase path opens a hosted Lemonsqueezy / CoinGate
 * checkout in the browser. When the provider redirects back into the app we
 * land on `BuyCoins` with an `orderRef` route param (the return route is
 * registered in `AppNavigator`).
 *
 * ── SECURITY (T-09-12-03) ─────────────────────────────────────────────────
 * A return link is ONLY a hint that the user finished paying. It NEVER marks an
 * order paid locally: the hook immediately re-reads the server-authoritative
 * order state via `GET /v1/payments/orders/{ref}`. A spoofed deep link can
 * therefore do nothing except make us ask the server, which answers honestly.
 *
 * ── TERMINAL STATES ───────────────────────────────────────────────────────
 * Polling runs until a terminal status (`paid` / `failed` / `expired` /
 * `refunded`) or the poll budget is exhausted, and the timer is ALWAYS cleared
 * on unmount and on focus loss so nothing leaks between visits.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { createLogger } from '../utils/logger';
import {
  PaymentsApiError,
  getOrder,
  isTerminalOrderStatus,
  type PaymentOrder,
} from '../services/payments/paymentsService';

const log = createLogger('[PaymentsDeepLink]');

/** Poll cadence for a confirming order. */
export const ORDER_POLL_INTERVAL_MS = 5000;
/** Maximum number of polls before giving up (5s × 60 = 5 minutes). */
export const ORDER_POLL_MAX_ATTEMPTS = 60;

export interface UseOrderPollingResult {
  order: PaymentOrder | null;
  /** True while a poll is in flight. */
  polling: boolean;
  /** Honest, user-facing failure (network / 404) — null when healthy. */
  error: string | null;
  /** True once a terminal status has been observed (polling has stopped). */
  terminal: boolean;
  /** Manual re-check (used by the pending card's retry affordance). */
  refresh: () => Promise<void>;
}

/**
 * Poll `GET /v1/payments/orders/{ref}` until the order reaches a terminal
 * state.
 *
 * `enabled: false` (no orderRef) is a no-op. A 404 means the order does not
 * belong to this account — surfaced as an honest error, never retried.
 */
export function useOrderPolling(
  orderRef: string | undefined,
  enabled: boolean,
): UseOrderPollingResult {
  const [order, setOrder] = useState<PaymentOrder | null>(null);
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [terminal, setTerminal] = useState(false);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptsRef = useRef(0);
  const cancelledRef = useRef(false);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const pollOnce = useCallback(
    async (ref: string): Promise<boolean> => {
      setPolling(true);
      try {
        const fresh = await getOrder(ref);
        if (cancelledRef.current) return true;
        setOrder(fresh);
        setError(null);
        if (isTerminalOrderStatus(fresh.status)) {
          setTerminal(true);
          return true;
        }
        return false;
      } catch (err) {
        if (cancelledRef.current) return true;
        if (err instanceof PaymentsApiError && err.isNotFound) {
          // Not this account's order — stop, do not spin.
          setError('not_found');
          setTerminal(true);
          return true;
        }
        log.debug('order poll failed — will retry', err);
        setError('transient');
        return false;
      } finally {
        if (!cancelledRef.current) setPolling(false);
      }
    },
    [],
  );

  const scheduleNext = useCallback(
    (ref: string) => {
      if (cancelledRef.current) return;
      if (attemptsRef.current >= ORDER_POLL_MAX_ATTEMPTS) return;
      timerRef.current = setTimeout(async () => {
        attemptsRef.current += 1;
        const done = await pollOnce(ref);
        if (!done) scheduleNext(ref);
      }, ORDER_POLL_INTERVAL_MS);
    },
    [pollOnce],
  );

  const refresh = useCallback(async () => {
    if (!orderRef || !enabled) return;
    const done = await pollOnce(orderRef);
    if (!done) {
      clearTimer();
      scheduleNext(orderRef);
    }
  }, [orderRef, enabled, pollOnce, clearTimer, scheduleNext]);

  useEffect(() => {
    cancelledRef.current = false;
    if (!orderRef || !enabled) {
      clearTimer();
      return () => clearTimer();
    }
    attemptsRef.current = 0;
    setTerminal(false);
    setError(null);
    void refresh();

    // Pause polling while the app is backgrounded; resume on foreground.
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        if (!terminal) void refresh();
      } else {
        clearTimer();
      }
    });

    return () => {
      cancelledRef.current = true;
      clearTimer();
      sub.remove();
    };
    // `terminal` is intentionally excluded: it gates the AppState resume only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderRef, enabled, refresh, clearTimer]);

  // Stop the timer the moment a terminal status is observed.
  useEffect(() => {
    if (terminal) clearTimer();
  }, [terminal, clearTimer]);

  return { order, polling, error, terminal, refresh };
}

/** Format a remaining-duration in whole minutes/seconds for the countdown. */
export function formatRemaining(expiresAt: string | undefined, nowMs: number): string | null {
  if (!expiresAt) return null;
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry)) return null;
  const remaining = Math.max(0, expiry - nowMs);
  const totalSeconds = Math.floor(remaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${minutes % 60}m`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** True when the order's expiry timestamp is in the past. */
export function isExpired(expiresAt: string | undefined, nowMs: number): boolean {
  if (!expiresAt) return false;
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry)) return false;
  return expiry <= nowMs;
}
