/**
 * useProviderModels — per-slot live model/voice discovery hook
 * (provider-registry 6-3, plan §6.2/§3.2).
 *
 * Owns the on-demand "Fetch from provider" state for ONE provider slot:
 *  - `fetchNow()` runs the discovery immediately (the explicit button);
 *  - `scheduleFetch()` debounces it (account-switch revalidation, plan §3.2);
 *  - the underlying {@link fetchProviderModels} caches by account signature.
 *
 * `models`/`voices` stay `null` until the first fetch so the caller can tell
 * "not fetched yet" (show the offline catalog) from "fetched, empty".
 *
 * The discovery state belongs to ONE identity (provider type + module +
 * account). Changing any of them — a provider-type switch or an account switch
 * — clears the previous provider's rows and error at once (in the same render),
 * cancels any pending debounced fetch, and invalidates in-flight work. A late
 * answer from the old identity is never written: every write is guarded by the
 * request sequence AND the identity it answers (DM-2e).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModelInfoDto, VoiceInfoDto } from '../services/engine/EngineApiClient';
import { fetchProviderModels } from '../services/providers/providerModelFetch';
import { parseAccountExtra } from '../constants/accountFieldSchemas';
import { supportsLiveModelFetch } from '../constants/providerFieldSchemas';
import type { ProviderAccount } from '../database/models';

/** Default debounce for account-switch revalidation (ms). */
export const PROVIDER_MODEL_DEBOUNCE_MS = 200;

export interface UseProviderModelsResult {
  /** Live-discovered models, or null before the first fetch. */
  models: ModelInfoDto[] | null;
  /** Live-discovered account voices (ElevenLabs), or null before the first fetch. */
  voices: VoiceInfoDto[] | null;
  fetching: boolean;
  error: string | null;
  /** Run the discovery immediately (button press). */
  fetchNow: () => void;
  /** Run the discovery after a short debounce (account switch). */
  scheduleFetch: () => void;
}

interface UseProviderModelsParams {
  type: string;
  account: ProviderAccount | null;
  module: string;
  debounceMs?: number;
}

interface ProviderModelState {
  /** Identity of the provider/account the stored values belong to. */
  identity: string;
  models: ModelInfoDto[] | null;
  voices: VoiceInfoDto[] | null;
  fetching: boolean;
  error: string | null;
}

const EMPTY_DISCOVERY = {
  models: null,
  voices: null,
  fetching: false,
  error: null,
} as const;

export function useProviderModels({
  type,
  account,
  module,
  debounceMs = PROVIDER_MODEL_DEBOUNCE_MS,
}: UseProviderModelsParams): UseProviderModelsResult {
  const accountId = account?.id ?? '';
  const accountKey = account?.api_key ?? '';
  const accountBase = account?.base_url ?? '';
  const accountExtra = account?.extra ?? '';

  // Identity of the provider/account the picker shows right now. A change of
  // provider type, module, account or its connection fields is a new scope.
  const identity = JSON.stringify([
    type,
    module,
    accountId,
    accountKey,
    accountBase,
    accountExtra,
  ]);

  const [state, setState] = useState<ProviderModelState>(() => ({
    identity,
    ...EMPTY_DISCOVERY,
  }));

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  // Guards against a slow in-flight fetch clobbering a newer one.
  const requestSeq = useRef(0);
  // Identity whose answers may be written to the state.
  const activeIdentity = useRef(identity);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  // Provider type / account changed: invalidate in-flight and debounced work
  // from the previous scope and clear what was showing for it. The render-time
  // `state.identity === identity` check below already returns the cleared
  // values for this render, so nothing of the old provider is ever visible
  // under the new provider's name.
  useEffect(() => {
    if (activeIdentity.current === identity) return;
    activeIdentity.current = identity;
    requestSeq.current += 1;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setState({ identity, ...EMPTY_DISCOVERY });
  }, [identity]);

  const run = useCallback(async () => {
    if (!type || !accountId || !supportsLiveModelFetch(type, module)) return;
    const requestIdentity = identity;
    if (activeIdentity.current !== requestIdentity) return;
    const seq = ++requestSeq.current;
    setState((prev) => ({
      identity: requestIdentity,
      models: prev.identity === requestIdentity ? prev.models : null,
      voices: prev.identity === requestIdentity ? prev.voices : null,
      fetching: true,
      error: null,
    }));
    try {
      const res = await fetchProviderModels({
        type,
        module,
        ...(accountKey ? { api_key: accountKey } : {}),
        ...(accountBase ? { base_url: accountBase } : {}),
        extra: parseAccountExtra(accountExtra),
      });
      if (
        !alive.current ||
        seq !== requestSeq.current ||
        activeIdentity.current !== requestIdentity
      ) {
        return;
      }
      setState({
        identity: requestIdentity,
        models: res.models,
        voices: res.voices,
        fetching: false,
        error: res.error ?? null,
      });
    } catch (e) {
      if (
        !alive.current ||
        seq !== requestSeq.current ||
        activeIdentity.current !== requestIdentity
      ) {
        return;
      }
      setState((prev) => ({
        identity: requestIdentity,
        models: prev.identity === requestIdentity ? prev.models : null,
        voices: prev.identity === requestIdentity ? prev.voices : null,
        fetching: false,
        error: (e as Error)?.message ?? 'Failed to fetch models',
      }));
    }
  }, [identity, type, module, accountId, accountKey, accountBase, accountExtra]);

  const fetchNow = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    void run();
  }, [run]);

  const scheduleFetch = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      void run();
    }, debounceMs);
  }, [run, debounceMs]);

  // Never surface state recorded for another provider/account — even before
  // the reset effect has run.
  const isCurrent = state.identity === identity;

  return {
    models: isCurrent ? state.models : null,
    voices: isCurrent ? state.voices : null,
    fetching: isCurrent ? state.fetching : false,
    error: isCurrent ? state.error : null,
    fetchNow,
    scheduleFetch,
  };
}
