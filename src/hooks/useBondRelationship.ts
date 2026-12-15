/**
 * useBondRelationship — pull-based Bond card reader (avatar feature 8-5/8-6).
 *
 * The engine owns the bond journal and computes the relationship projection on
 * read, so this hook is a thin fetch with the same shape as `useEmotionState`:
 * latest-request-wins, coalesced concurrent refreshes for the same
 * `(entityId, partnerId)` pair, failures keep the last good value and surface
 * `error`, and an invalid pair (missing ids or entity == partner) never fetches.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getEntityRelationship } from '../services/avatar/avatarService';
import type { BondRelationship } from '../services/avatar/avatarBond';
import { createLogger } from '../utils/logger';

const log = createLogger('[useBondRelationship]');

export interface UseBondRelationshipOptions {
  /** Fetch gate — when false nothing is requested (default true). */
  enabled?: boolean;
  /** Any value change triggers a re-read. */
  refreshToken?: number | string;
}

export interface UseBondRelationshipResult {
  relationship: BondRelationship | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useBondRelationship(
  entityId: string | null | undefined,
  partnerId: string | null | undefined,
  options: UseBondRelationshipOptions = {},
): UseBondRelationshipResult {
  const { enabled = true, refreshToken } = options;
  const validPair =
    typeof entityId === 'string' &&
    entityId !== '' &&
    typeof partnerId === 'string' &&
    partnerId !== '' &&
    entityId !== partnerId;
  const pairKey = validPair ? `${entityId}\u0000${partnerId}` : '';

  const [relationship, setRelationship] = useState<BondRelationship | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  const inflightRef = useRef<{ key: string; promise: Promise<void> } | null>(
    null,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // A different pair must never keep showing the previous partner's bond.
  useEffect(() => {
    setRelationship(null);
    setError(null);
  }, [pairKey]);

  const refresh = useCallback(async (): Promise<void> => {
    if (!validPair || !enabled || !entityId || !partnerId) return;
    if (inflightRef.current?.key === pairKey) {
      return inflightRef.current.promise;
    }
    const requestId = ++requestIdRef.current;
    const run = (async () => {
      setLoading(true);
      try {
        const next = await getEntityRelationship(entityId, partnerId);
        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        setRelationship(next);
        setError(null);
      } catch (err) {
        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        const message = err instanceof Error ? err.message : String(err);
        log.warn(`Bond relationship read failed for ${entityId}/${partnerId}:`, err);
        setError(message);
      } finally {
        if (mountedRef.current && requestId === requestIdRef.current) {
          setLoading(false);
        }
      }
    })().finally(() => {
      if (inflightRef.current?.key === pairKey) inflightRef.current = null;
    });
    inflightRef.current = { key: pairKey, promise: run };
    return run;
  }, [validPair, enabled, entityId, partnerId, pairKey]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshToken]);

  return { relationship, loading, error, refresh };
}
