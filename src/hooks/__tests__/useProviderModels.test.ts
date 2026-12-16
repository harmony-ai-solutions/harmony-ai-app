/**
 * useProviderModels — provider/account switch behaviour (DM-2e).
 *
 * The discovery state belongs to one provider identity. Switching provider
 * type or account clears the previous provider's rows and error immediately,
 * sends no discovery request for a provider without live discovery, and ignores
 * a late answer from the previous provider. Same-provider refetching and the
 * "failed listing is not cached" rule stay as before.
 *
 * The engine client is mocked; the real fetch wrapper (and its cache) is used.
 */

import { act, cleanup, renderHook, waitFor } from '@testing-library/react-native';
import { useProviderModels } from '../useProviderModels';
import { engineApiClient } from '../../services/engine/EngineApiClient';
import { clearProviderModelCache } from '../../services/providers/providerModelFetch';
import type { ModelInfoDto } from '../../services/engine/EngineApiClient';
import type { ProviderAccount } from '../../database/models';

jest.mock('../../services/engine/EngineApiClient', () => ({
  engineApiClient: {
    listProviderModels: jest.fn(),
  },
}));

const listProviderModels = engineApiClient.listProviderModels as jest.Mock;

const account = (
  over: Partial<ProviderAccount> & { id: string; type: string; name: string },
): ProviderAccount => ({
  api_key: 'sk-1234567890',
  base_url: '',
  extra: '{}',
  created_at: null,
  updated_at: null,
  deleted_at: null,
  ...over,
});

const orAccount = account({ id: 'or1', type: 'openrouter', name: 'Router' });
const localAccount = account({
  id: 'local1',
  type: 'openaicompatible',
  name: 'Local',
  api_key: '',
  base_url: 'http://localhost:8190/v1',
});
const goAccount = account({ id: 'go1', type: 'opencodego', name: 'Go', api_key: 'sk-go' });
const cloudAccount = account({ id: 'cloud1', type: 'soulbitscloud', name: 'Cloud' });
const openaiA1 = account({ id: 'oa1', type: 'openai', name: 'Personal', base_url: 'http://a1' });
const openaiA2 = account({ id: 'oa2', type: 'openai', name: 'Work', base_url: 'http://a2' });

const orModel: ModelInfoDto = {
  id: 'openrouter/decision',
  label: 'OpenRouter Decision',
  capabilities: ['decision'],
};
const goModel: ModelInfoDto = {
  id: 'go-decision',
  label: 'Go Decision',
  capabilities: ['decision'],
};
const soulbitsEmbed: ModelInfoDto = {
  id: 'soulbits-embed',
  label: 'Soulbits Embed',
  capabilities: ['embedding'],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  clearProviderModelCache();
  listProviderModels.mockReset();
});

afterEach(cleanup);

describe('useProviderModels — provider/account switch (DM-2e)', () => {
  it('clears OpenRouter rows on switching to OpenAI Compatible and sends no request for it', async () => {
    listProviderModels.mockResolvedValue({ models: [orModel], voices: [] });
    const { result, rerender } = await renderHook(
      (props: { type: string; account: ProviderAccount | null }) =>
        useProviderModels({ ...props, module: 'decision', debounceMs: 5 }),
      { initialProps: { type: 'openrouter', account: orAccount } },
    );

    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() => expect(result.current.models).toEqual([orModel]));
    expect(listProviderModels).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender({ type: 'openaicompatible', account: localAccount });
    });

    // Cleared at once, in the same render — not after a debounce/fetch fails.
    expect(result.current.models).toBeNull();
    expect(result.current.voices).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.fetching).toBe(false);

    // No discovery request for the provider without live discovery.
    await act(async () => {
      result.current.fetchNow();
      result.current.scheduleFetch();
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(listProviderModels).toHaveBeenCalledTimes(1);
    expect(listProviderModels).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'openaicompatible' }),
    );
  });

  it('clears an OpenCode Go fetch error on switching to Soulbits Cloud', async () => {
    listProviderModels.mockImplementation(async (body: { type: string }) => {
      if (body.type === 'opencodego') {
        return {
          models: [],
          voices: [],
          error: 'opencodego API error (401): Invalid credential',
        };
      }
      return { models: [soulbitsEmbed], voices: [] };
    });
    const { result, rerender } = await renderHook(
      (props: { type: string; account: ProviderAccount | null }) =>
        useProviderModels({ ...props, module: 'rag', debounceMs: 5 }),
      { initialProps: { type: 'opencodego', account: goAccount } },
    );

    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() =>
      expect(result.current.error).toBe('opencodego API error (401): Invalid credential'),
    );

    await act(async () => {
      rerender({ type: 'soulbitscloud', account: cloudAccount });
    });

    // The old provider's error is gone immediately; the new provider has no
    // carried-over rows (its catalogue fallback is computed by the caller).
    expect(result.current.error).toBeNull();
    expect(result.current.models).toBeNull();

    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() => expect(result.current.models).toEqual([soulbitsEmbed]));
    expect(result.current.error).toBeNull();
    expect(listProviderModels).toHaveBeenLastCalledWith({
      type: 'soulbitscloud',
      module: 'rag',
      api_key: 'sk-1234567890',
      extra: {},
    });
  });

  it('ignores a previous provider response that resolves after the switch; the new rows stand', async () => {
    const oldResponse = deferred<{ models: ModelInfoDto[]; voices: [] }>();
    listProviderModels
      .mockImplementationOnce(() => oldResponse.promise)
      .mockResolvedValueOnce({ models: [goModel], voices: [] });

    const { result, rerender } = await renderHook(
      (props: { type: string; account: ProviderAccount | null }) =>
        useProviderModels({ ...props, module: 'decision', debounceMs: 5 }),
      { initialProps: { type: 'openrouter', account: orAccount } },
    );

    await act(async () => {
      result.current.fetchNow();
    });
    expect(listProviderModels).toHaveBeenCalledTimes(1);
    expect(result.current.fetching).toBe(true);

    await act(async () => {
      rerender({ type: 'opencodego', account: goAccount });
    });
    expect(result.current.models).toBeNull();
    expect(result.current.fetching).toBe(false);

    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() => expect(result.current.models).toEqual([goModel]));
    expect(listProviderModels).toHaveBeenCalledTimes(2);

    // The OpenRouter call resolves late — it must not overwrite OpenCode Go.
    await act(async () => {
      oldResponse.resolve({ models: [orModel], voices: [] });
    });
    expect(result.current.models).toEqual([goModel]);
    expect(result.current.error).toBeNull();
    expect(result.current.fetching).toBe(false);
  });

  it('ignores a late previous-provider response after switching to a provider with no discovery', async () => {
    const oldResponse = deferred<{ models: ModelInfoDto[]; voices: [] }>();
    listProviderModels.mockImplementationOnce(() => oldResponse.promise);

    const { result, rerender } = await renderHook(
      (props: { type: string; account: ProviderAccount | null }) =>
        useProviderModels({ ...props, module: 'decision', debounceMs: 5 }),
      { initialProps: { type: 'openrouter', account: orAccount } },
    );

    await act(async () => {
      result.current.fetchNow();
    });
    expect(listProviderModels).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender({ type: 'openaicompatible', account: localAccount });
    });
    expect(result.current.models).toBeNull();

    await act(async () => {
      oldResponse.resolve({ models: [orModel], voices: [] });
    });
    expect(result.current.models).toBeNull();
    expect(result.current.fetching).toBe(false);
    expect(listProviderModels).toHaveBeenCalledTimes(1);
  });

  it('clears rows on an account switch of the same provider type', async () => {
    listProviderModels.mockImplementation(async (body: { base_url?: string }) =>
      body.base_url === 'http://a2'
        ? { models: [{ id: 'model-y', label: 'model-y' }], voices: [] }
        : { models: [{ id: 'model-x', label: 'model-x' }], voices: [] },
    );
    const { result, rerender } = await renderHook(
      (props: { account: ProviderAccount | null }) =>
        useProviderModels({ type: 'openai', account: props.account, module: 'backend', debounceMs: 5 }),
      { initialProps: { account: openaiA1 } },
    );

    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() =>
      expect(result.current.models).toEqual([{ id: 'model-x', label: 'model-x' }]),
    );

    await act(async () => {
      rerender({ account: openaiA2 });
    });
    expect(result.current.models).toBeNull();
    expect(result.current.error).toBeNull();
    expect(result.current.fetching).toBe(false);

    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() =>
      expect(result.current.models).toEqual([{ id: 'model-y', label: 'model-y' }]),
    );
  });

  it('keeps same-provider refetching as before (cached listing, rows preserved)', async () => {
    listProviderModels.mockResolvedValue({
      models: [{ id: 'gpt-live', label: 'GPT Live', capabilities: ['chat'] }],
      voices: [],
    });
    const { result, rerender } = await renderHook(
      (props: { account: ProviderAccount | null }) =>
        useProviderModels({ type: 'openai', account: props.account, module: 'backend', debounceMs: 5 }),
      { initialProps: { account: openaiA1 } },
    );

    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() => expect(result.current.models).toHaveLength(1));
    expect(listProviderModels).toHaveBeenCalledTimes(1);

    // Same provider + same account: no clear, and the cached listing is reused.
    await act(async () => {
      rerender({ account: openaiA1 });
    });
    expect(result.current.models).toEqual([
      { id: 'gpt-live', label: 'GPT Live', capabilities: ['chat'] },
    ]);
    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() => expect(result.current.fetching).toBe(false));
    expect(result.current.models).toHaveLength(1);
    expect(result.current.error).toBeNull();
    expect(listProviderModels).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed listing: a later refetch retries and clears the error', async () => {
    listProviderModels
      .mockRejectedValueOnce(new Error('Request timed out'))
      .mockResolvedValueOnce({ models: [goModel], voices: [] });
    const { result } = await renderHook(() =>
      useProviderModels({ type: 'opencodego', account: goAccount, module: 'decision', debounceMs: 5 }),
    );

    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() => expect(result.current.error).toBe('Request timed out'));
    expect(result.current.models).toBeNull();

    await act(async () => {
      result.current.fetchNow();
    });
    await waitFor(() => expect(result.current.models).toEqual([goModel]));
    expect(result.current.error).toBeNull();
    expect(listProviderModels).toHaveBeenCalledTimes(2);
  });
});
