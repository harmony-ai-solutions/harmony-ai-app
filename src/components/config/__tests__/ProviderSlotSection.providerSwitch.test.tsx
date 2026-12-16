/**
 * ProviderSlotSection — provider-switch state reset (DM-2e).
 *
 * Uses the REAL `useProviderModels` hook with the engine client mocked:
 *  - switching the decision picker OpenRouter → OpenAI Compatible clears the
 *    OpenRouter live rows immediately, shows the free-text input, and sends no
 *    discovery request for the new provider;
 *  - switching OpenCode Go (rejected key, error shown) → Soulbits Cloud clears
 *    the error and shows Soulbits Cloud's catalogue rows (the cloud catalog
 *    service is mocked);
 *  - switching to a provider whose live listing fails shows THAT provider's
 *    catalogue fallback, never the previous provider's rows.
 */

import React, { useCallback, useState } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import type { ModelInfoDto } from '../../../services/engine/EngineApiClient';
import type { ProviderAccount } from '../../../database/models';
import type { SlotState } from '../ProviderSlotSection';

let mockCatalog: Record<string, ModelInfoDto[]> = {};

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#7c3aed', secondary: '#a78bfa' },
        background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e' },
        border: { default: '#333333' },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        status: { success: '#22c55e', warning: '#f59e0b', error: '#ef4444' },
      },
    },
  }),
}));

jest.mock('../../../utils/haptics', () => ({ hapticLightPress: jest.fn() }));

jest.mock('react-native-linear-gradient', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, style, ...props }: any) =>
    React.createElement(View, { style, ...props }, children);
});

jest.mock('../../themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, style, variant, size, weight, ...props }: any) =>
      React.createElement(Text, { style, ...props }, children),
  };
});

jest.mock('../../themed/ThemedCard', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedCard: ({ children, style, ...props }: any) =>
      React.createElement(View, { style, ...props }, children),
  };
});

jest.mock('../../themed/SectionHeader', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    SectionHeader: ({ title, right, ...props }: any) =>
      React.createElement(View, props, React.createElement(Text, null, title), right),
  };
});

// Deterministic offline capability registry (its own fetch is covered elsewhere).
jest.mock('../../../hooks/useProviderCapabilityCatalog', () => ({
  useProviderCapabilityCatalog: () => ({
    catalog: mockCatalog,
    paramMapping: {},
    loading: false,
    error: null,
    refresh: jest.fn(),
  }),
}));

// Engine management client: keep the module surface, stub the singleton.
jest.mock('../../../services/engine/EngineApiClient', () => {
  const actual = jest.requireActual('../../../services/engine/EngineApiClient');
  return {
    ...actual,
    engineApiClient: {
      listProviderModels: jest.fn(),
    },
  };
});

// SoulbitsModelSelect's rows come from the cloud catalog service.
jest.mock('../../../services/cloud/soulbitsModelsCatalog', () => ({
  fetchModelsForModule: jest.fn(async () => ({
    models: [
      { id: 'qwen3-embedding-4b', name: 'Qwen3 Embedding 4B' },
      { id: 'harrier-oss-vl-0.6b', name: 'Harrier OSS vl 0.6B' },
    ],
    source: 'live',
  })),
}));

jest.mock('../AdvancedSamplingParams', () => ({ AdvancedSamplingParams: () => null }));
jest.mock('../VoiceProfileBar', () => ({ VoiceProfileBar: () => null }));
jest.mock('../VoiceCloneAndDesignSection', () => ({
  VoiceCloneAndDesignSection: () => null,
}));

import { ProviderSlotSection } from '../ProviderSlotSection';
import { CUSTOM_MODEL_INPUT_TESTID } from '../CatalogModelSelect';
import { engineApiClient } from '../../../services/engine/EngineApiClient';
import { clearProviderModelCache } from '../../../services/providers/providerModelFetch';
import { fetchModelsForModule } from '../../../services/cloud/soulbitsModelsCatalog';

const listProviderModels = engineApiClient.listProviderModels as jest.Mock;
const fetchCloudModels = fetchModelsForModule as jest.Mock;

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

const OR_ACCOUNT = account({ id: 'or1', type: 'openrouter', name: 'Router' });
const LOCAL_ACCOUNT = account({
  id: 'local1',
  type: 'openaicompatible',
  name: 'Local',
  api_key: '',
  base_url: 'http://localhost:8190/v1',
});
const GO_ACCOUNT = account({ id: 'go1', type: 'opencodego', name: 'Go', api_key: 'sk-go' });
const CLOUD_ACCOUNT = account({ id: 'cloud1', type: 'soulbitscloud', name: 'Soulbits Cloud' });

const OR_LIVE_MODEL: ModelInfoDto = {
  id: 'openrouter/decision',
  label: 'OpenRouter Decision Live',
  capabilities: ['decision'],
};

function harness(
  initialType: string,
  moduleType: string,
  accounts: ProviderAccount[],
  providerIds: string[],
) {
  return function Harness() {
    const [state, setState] = useState<SlotState>({
      providerType: initialType,
      accountId: null,
      capability: {},
    });
    const typeAccounts = accounts.filter((a) => a.type === state.providerType);
    const onProviderChange = useCallback((type: string) => {
      setState({ providerType: type, accountId: null, capability: {} });
    }, []);
    const onAccountChange = useCallback((accountId: string | null) => {
      setState((prev) => ({ ...prev, accountId }));
    }, []);
    const onCapabilityChange = useCallback((key: string, value: any) => {
      setState((prev) => ({ ...prev, capability: { ...prev.capability, [key]: value } }));
    }, []);
    return (
      <ProviderSlotSection
        slot="provider"
        slotLabel=""
        modelModuleType={moduleType}
        providerOptions={providerIds.map((id) => ({ id, name: id, icon: 'cloud' }))}
        state={state}
        accounts={typeAccounts}
        showAdvanced={false}
        explicitFields={{}}
        onProviderChange={onProviderChange}
        onAccountChange={onAccountChange}
        onCapabilityChange={onCapabilityChange}
        onAddAccount={jest.fn()}
      />
    );
  };
}

beforeEach(() => {
  clearProviderModelCache();
  mockCatalog = {};
  listProviderModels.mockReset();
  fetchCloudModels.mockClear();
});

afterEach(async () => {
  await cleanup();
});

describe('ProviderSlotSection — provider switch clears previous discovery state (DM-2e)', () => {
  it('OpenRouter → OpenAI Compatible: live rows gone at once, free-text input, no request', async () => {
    listProviderModels.mockImplementation(async (body: { type: string }) =>
      body.type === 'openrouter'
        ? { models: [OR_LIVE_MODEL], voices: [] }
        : { models: [], voices: [] },
    );
    const Harness = harness(
      'openrouter',
      'decision',
      [OR_ACCOUNT, LOCAL_ACCOUNT],
      ['openrouter', 'openaicompatible'],
    );
    const utils = await render(<Harness />);

    await waitFor(() =>
      expect(listProviderModels).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'openrouter', module: 'decision' }),
      ),
    );
    const modelSelect = await waitFor(() => utils.getByLabelText('decisionSlotModel'));
    await fireEvent.press(modelSelect);
    await waitFor(() => expect(utils.getAllByText('OpenRouter Decision Live').length).toBeGreaterThan(0));

    await fireEvent.press(utils.getByTestId('provider-option-provider-openaicompatible'));

    // Rows and error of the previous provider are gone immediately.
    expect(utils.queryByText('OpenRouter Decision Live')).toBeNull();
    expect(utils.queryByText('modelFetchError')).toBeNull();
    expect(utils.getByTestId(CUSTOM_MODEL_INPUT_TESTID)).toBeTruthy();

    // No discovery request is sent for the local OpenAI-compatible provider.
    await new Promise((r) => setTimeout(r, 350));
    expect(
      listProviderModels.mock.calls.filter(([body]) => body.type === 'openaicompatible'),
    ).toHaveLength(0);
    expect(listProviderModels).toHaveBeenCalledTimes(1);
  });

  it('OpenCode Go rejected key (error shown) → Soulbits Cloud: error gone, Soulbits catalogue rows shown', async () => {
    listProviderModels.mockImplementation(async (body: { type: string }) => {
      if (body.type === 'opencodego') {
        return {
          models: [],
          voices: [],
          error: 'opencodego API error (401): Invalid credential',
        };
      }
      return { models: [], voices: [] };
    });
    const Harness = harness(
      'opencodego',
      'rag',
      [GO_ACCOUNT, CLOUD_ACCOUNT],
      ['opencodego', 'soulbitscloud'],
    );
    const utils = await render(<Harness />);

    await waitFor(() => expect(utils.getByText('modelFetchError')).toBeTruthy());

    await fireEvent.press(utils.getByTestId('provider-option-provider-soulbitscloud'));

    // The OpenCode Go error is gone at once, and live discovery starts for
    // the new provider (Soulbits Cloud supports it for the RAG module).
    expect(utils.queryByText('modelFetchError')).toBeNull();
    await waitFor(() =>
      expect(listProviderModels).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'soulbitscloud', module: 'rag' }),
      ),
    );

    // Soulbits Cloud's own catalogue rows are shown (no OpenCode Go rows).
    await waitFor(() => expect(utils.getByLabelText('model')).toBeTruthy());
    await fireEvent.press(utils.getByLabelText('model'));
    await waitFor(() => expect(utils.getAllByText('Qwen3 Embedding 4B').length).toBeGreaterThan(0));
    expect(utils.getAllByText('Harrier OSS vl 0.6B').length).toBeGreaterThan(0);
    expect(fetchCloudModels).toHaveBeenCalledWith('rag');
    expect(utils.queryByText('modelFetchError')).toBeNull();
  });

  it('OpenRouter live rows → OpenCode Go failed listing: the new provider catalogue fallback is used', async () => {
    mockCatalog = {
      opencodego: [
        { id: 'go-catalog-decision', label: 'Go Catalog Decision', capabilities: ['decision'] },
        { id: 'go-catalog-chat', label: 'Go Catalog Chat', capabilities: ['chat'] },
      ],
    };
    listProviderModels.mockImplementation(async (body: { type: string }) => {
      if (body.type === 'openrouter') return { models: [OR_LIVE_MODEL], voices: [] };
      return { models: [], voices: [], error: 'go listing rejected' };
    });
    const Harness = harness(
      'openrouter',
      'decision',
      [OR_ACCOUNT, GO_ACCOUNT],
      ['openrouter', 'opencodego'],
    );
    const utils = await render(<Harness />);

    await waitFor(() =>
      expect(listProviderModels).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'openrouter', module: 'decision' }),
      ),
    );
    await fireEvent.press(await waitFor(() => utils.getByLabelText('decisionSlotModel')));
    await waitFor(() => expect(utils.getAllByText('OpenRouter Decision Live').length).toBeGreaterThan(0));

    await fireEvent.press(utils.getByTestId('provider-option-provider-opencodego'));

    expect(utils.queryByText('OpenRouter Decision Live')).toBeNull();
    await waitFor(() => expect(utils.getByText('modelFetchError')).toBeTruthy());
    await fireEvent.press(await waitFor(() => utils.getByLabelText('decisionSlotModel')));
    await waitFor(() => expect(utils.getAllByText('Go Catalog Decision').length).toBeGreaterThan(0));
    // Earlier rules hold: decision picker still hides chat catalogue rows.
    expect(utils.queryByText('Go Catalog Chat')).toBeNull();
  });
});
