/**
 * ModuleConfigEditScreen — Wave 2 screen & slot orchestration.
 *
 * Covers the phase docs' component-test list at the screen level:
 *  - single-slot unified `General & Provider` card + `Simple | Advanced`
 *    switch living in the Capability header (Phase 2-3);
 *  - module-scoped capability fields: Backend never renders/persists TTS or
 *    Imagination keys (Phase 1-2 / 3-1);
 *  - the collapsed unsupported-params drawer instead of an orange warning wall
 *    (Phase 2-2);
 *  - Cognition `generate_expressions` toggle writing 1/0 (Phase 3-2);
 *  - RAG hiding `embedding_concurrency` until Advanced (Phase 3-4);
 *  - STT's interactive Stage 1 VAD ↔ Stage 2 Transcription pipeline (3-6);
 *  - Imagination xAI using `image_model` + aspect-ratio chips (3-8);
 *  - the STT dual-slot save round-trip (flat account FK + capability overlay).
 *
 * The screen pulls in the whole repository/context layer, so those are mocked
 * down to the minimum the render paths touch. The capability-registry hook is
 * mocked so the picker options are deterministic; the live-discovery hook is
 * real (its fetch hits the mocked engine client), so debounce/cache are covered.
 */

import React from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import {
  CUSTOM_MODEL_INPUT_TESTID,
  MODEL_STALE_TESTID,
} from '../../../components/config/CatalogModelSelect';
import type { ModelInfoDto } from '../../../services/engine/EngineApiClient';

afterEach(async () => {
  await cleanup();
});
beforeEach(async () => {
  await cleanup();
  mockModuleType = 'backend';
  mockConfigId = undefined;
  mockGoBack.mockReset();
  mockShowAlert.mockReset();
  mockCatalog = { openai: OPENAI_CATALOG };
  resetPresetsCache();
  clearProviderModelCache();
  (engineApiClient.listPresets as jest.Mock).mockReset().mockResolvedValue({ presets: [] });
  (engineApiClient.getPreset as jest.Mock).mockReset();
  (engineApiClient.getProviderCapabilities as jest.Mock).mockReset();
  (engineApiClient.listProviderModels as jest.Mock)
    .mockReset()
    .mockResolvedValue({ models: [], voices: [] });
  (listAccounts as jest.Mock).mockReset().mockResolvedValue([]);
  (createAccount as jest.Mock).mockReset().mockResolvedValue('acc-new');
  (createSTTConfig as jest.Mock).mockReset().mockResolvedValue('s-new');
  (getSTTConfig as jest.Mock).mockReset().mockResolvedValue(null);
  (createBackendConfig as jest.Mock).mockReset().mockResolvedValue('b-new');
  (createCognitionConfig as jest.Mock).mockReset().mockResolvedValue('c-new');
  (getCognitionConfig as jest.Mock).mockReset().mockResolvedValue(null);
  (updateCognitionConfig as jest.Mock).mockReset().mockResolvedValue(undefined);
  (createTTSConfig as jest.Mock).mockReset().mockResolvedValue('t-new');
  setAppVariantForTests('full');
});

afterEach(() => {
  setAppVariantForTests(null);
});

/** Module type the mocked `useRoute` reports; reset per test. */
let mockModuleType = 'backend';
/** Existing config id for edit-mode tests; reset per test. */
let mockConfigId: string | undefined;
/** Catalog returned by the mocked capability-registry hook. */
let mockCatalog: Record<string, ModelInfoDto[]> = {};

const mockGoBack = jest.fn();
const mockShowAlert = jest.fn();

const OPENAI_CATALOG: ModelInfoDto[] = [
  { id: 'gpt-6-astra', label: 'gpt-6-astra', capabilities: ['chat'], context: 1050000, provenance: 'known' },
  // Declares a param set that omits `temperature` → unsupported drawer.
  { id: 'no-temp-model', label: 'no-temp-model', capabilities: ['chat'], param_support: ['top_p'] },
];

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../../../utils/haptics', () => ({ hapticLightPress: jest.fn() }));

jest.mock('react-native-linear-gradient', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, style, ...props }: any) =>
    React.createElement(View, { style, ...props }, children);
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#7c3aed', secondary: '#a78bfa' },
        background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e' },
        border: { default: '#333333' },
        glass: { borderGradientStart: '#333333', borderGradientEnd: '#555555', cardOpacity: 0.6 },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        status: { success: '#22c55e', warning: '#f59e0b', error: '#ef4444' },
      },
    },
  }),
}));

jest.mock('../../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: (...args: unknown[]) => mockShowAlert(...args) }),
}));

jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({
    params: {
      moduleType: mockModuleType,
      ...(mockConfigId ? { configId: mockConfigId } : {}),
    },
  }),
  useNavigation: () => ({ goBack: mockGoBack, navigate: jest.fn() }),
  useFocusEffect: (cb: () => void) => {
    const React = require('react');
    React.useEffect(() => {
      cb();
    }, []);
  },
}));

// Themed primitives → plain RN views so the screen renders without gradients.
jest.mock('../../../components/themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, ThemedText: ({ children, style, ...p }: any) => React.createElement(Text, { style, ...p }, children) };
});
jest.mock('../../../components/themed/ThemedView', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, ThemedView: ({ children, style, ...p }: any) => React.createElement(View, { style, ...p }, children) };
});
jest.mock('../../../components/themed/ThemedCard', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, ThemedCard: ({ children, style, ...p }: any) => React.createElement(View, { style, ...p }, children) };
});
jest.mock('../../../components/themed/SectionHeader', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    SectionHeader: ({ title, right, ...p }: any) =>
      React.createElement(View, p, React.createElement(Text, null, title), right),
  };
});
jest.mock('../../../components/themed/ScreenHeader', () => {
  const React = require('react');
  const { View } = require('react-native');
  // Render the `right` action + children so the header's save button is present.
  return {
    __esModule: true,
    ScreenHeader: ({ right, children, ...p }: any) =>
      React.createElement(View, p, right, children),
  };
});
// ThemedButton (used by AccountForm) needs a richer theme than the minimal mock;
// render it as a plain pressable carrying its testID + onPress.
jest.mock('../../../components/themed/ThemedButton', () => {
  const React = require('react');
  const { TouchableOpacity, Text } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({ label, onPress, testID, disabled }: any) =>
      React.createElement(
        TouchableOpacity,
        { onPress, testID, disabled, accessibilityRole: 'button' },
        React.createElement(Text, null, label),
      ),
  };
});

// Capability-registry hook → deterministic catalog (the registry fetch itself is
// covered by its own tests).
jest.mock('../../../hooks/useProviderCapabilityCatalog', () => ({
  useProviderCapabilityCatalog: () => ({
    catalog: mockCatalog,
    paramMapping: {},
    loading: false,
    error: null,
    refresh: jest.fn(),
  }),
}));

// Engine management client: keep the real module surface but stub the singleton.
jest.mock('../../../services/engine/EngineApiClient', () => {
  const actual = jest.requireActual('../../../services/engine/EngineApiClient');
  return {
    ...actual,
    engineApiClient: {
      listPresets: jest.fn(),
      getPreset: jest.fn(),
      getProviderCapabilities: jest.fn(),
      listProviderModels: jest.fn(),
    },
  };
});

// Heavy collaborators not exercised on these paths.
jest.mock('../../../components/config/SttTestPanel', () => ({ SttTestPanel: () => null }));
jest.mock('../../../components/config/TtsTestPanel', () => ({ TtsTestPanel: () => null }));
jest.mock('../../../components/config/SoulbitsModelSelect', () => ({ SoulbitsModelSelect: () => null }));
jest.mock('../../../components/config/AdvancedSamplingParams', () => ({ AdvancedSamplingParams: () => null }));

jest.mock('../../../services/variant/entityAccess', () => ({
  invalidateEntityAccessCache: jest.fn(),
}));

jest.mock('../../../services/voiceInput/personaVoice', () => ({
  disablePersonaVoice: jest.fn(async () => undefined),
}));

// Full repository surface → inert jest.fn()s.
jest.mock('../../../database/repositories', () => {
  const names = [
    'createBackendConfig', 'updateBackendConfig', 'getBackendConfig', 'deleteBackendConfig',
    'createCognitionConfig', 'updateCognitionConfig', 'getCognitionConfig', 'deleteCognitionConfig',
    'createMovementConfig', 'updateMovementConfig', 'getMovementConfig', 'deleteMovementConfig',
    'createRAGConfig', 'updateRAGConfig', 'getRAGConfig', 'deleteRAGConfig',
    'createSTTConfig', 'updateSTTConfig', 'getSTTConfig', 'deleteSTTConfig',
    'createTTSConfig', 'updateTTSConfig', 'getTTSConfig', 'deleteTTSConfig',
    'createVisionConfig', 'updateVisionConfig', 'getVisionConfig', 'deleteVisionConfig',
    'createImaginationConfig', 'updateImaginationConfig', 'getImaginationConfig', 'deleteImaginationConfig',
    'listAccounts', 'createAccount',
  ];
  const mod: Record<string, jest.Mock> = {};
  for (const name of names) mod[name] = jest.fn();
  return mod;
});

import { ModuleConfigEditScreen } from '../ModuleConfigEditScreen';
import { engineApiClient } from '../../../services/engine/EngineApiClient';
import { resetPresetsCache } from '../../../hooks/usePresets';
import { clearProviderModelCache } from '../../../services/providers/providerModelFetch';
import {
  listAccounts,
  createAccount,
  createSTTConfig,
  getSTTConfig,
  createBackendConfig,
  createCognitionConfig,
  getCognitionConfig,
  updateCognitionConfig,
  createTTSConfig,
} from '../../../database/repositories';
import { disablePersonaVoice } from '../../../services/voiceInput/personaVoice';
import { setAppVariantForTests } from '../../../config/appVariant';
import type { ProviderAccount } from '../../../database/models';

const account = (over: Partial<ProviderAccount> & { id: string; type: string; name: string }): ProviderAccount => ({
  api_key: 'sk-1234567890',
  base_url: '',
  extra: '{}',
  created_at: null,
  updated_at: null,
  deleted_at: null,
  ...over,
});

async function renderScreen() {
  const utils = await render(<ModuleConfigEditScreen />);
  // Wait for the create-mode load to settle (provider chips appear).
  await waitFor(() => expect(utils.getAllByText('OpenAI').length).toBeGreaterThan(0));
  return utils;
}

describe('ModuleConfigEditScreen — unified General & Provider flow (2-3)', () => {
  it('renders one General & Provider card and puts the mode switch in the Capability header', async () => {
    const utils = await renderScreen();

    // Config name + provider chips live in a single top card.
    expect(utils.getByText('generalAndProvider')).toBeTruthy();
    expect(utils.getByTestId('config-name-provider')).toBeTruthy();
    // The standalone General card is gone for single-slot modules.
    expect(utils.queryByText('general')).toBeNull();

    await fireEvent.press(utils.getByText('OpenAI'));

    await waitFor(() => expect(utils.getByText('capabilityChat')).toBeTruthy());
    // Account is inline — no separate Account section header.
    expect(utils.getByTestId('account-none-provider')).toBeTruthy();
    expect(utils.getByTestId('account-add-provider')).toBeTruthy();

    // Simple | Advanced now lives in the Capability SectionHeader.
    expect(utils.getByTestId('mode-simple-button')).toBeTruthy();
    expect(utils.getByTestId('mode-advanced-button')).toBeTruthy();

    // The header save affordance is the 32×32 pink rounded-square badge.
    expect(utils.getByTestId('header-save-button')).toBeTruthy();

    // Simple hides deep sampling; Advanced reveals it.
    expect(utils.queryByText('Temperature')).toBeNull();
    await fireEvent.press(utils.getByTestId('mode-advanced-button'));
    await waitFor(() => expect(utils.getByText('Temperature')).toBeTruthy());
  });

  it('auto-collapses the account step to a caption when only one exists', async () => {
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'a1', type: 'openai', name: 'Personal key' }),
    ]);
    const utils = await renderScreen();

    await fireEvent.press(utils.getByText('OpenAI'));

    const caption = await waitFor(() => utils.getByTestId('account-collapse-provider'));
    expect(caption).toBeTruthy();
    expect(utils.getByText(/Account:/)).toBeTruthy();
    // The single account is auto-selected → the model Fetch button is enabled.
    expect(utils.queryByTestId('account-option-provider-a1')).toBeNull();
  });

  it('renders selectable account chips when several accounts exist', async () => {
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'a1', type: 'openai', name: 'Personal' }),
      account({ id: 'a2', type: 'openai', name: 'Work' }),
    ]);
    const utils = await renderScreen();

    await fireEvent.press(utils.getByText('OpenAI'));

    await waitFor(() => expect(utils.getByTestId('account-option-provider-a1')).toBeTruthy());
    expect(utils.getByTestId('account-option-provider-a2')).toBeTruthy();
    expect(utils.queryByTestId('account-collapse-provider')).toBeNull();
  });
});

describe('ModuleConfigEditScreen — capability picker + unsupported drawer', () => {
  it('renders the catalog-backed model picker for a provider with catalog entries', async () => {
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    const modelRow = await waitFor(() => utils.getByLabelText('Model'));
    await fireEvent.press(modelRow);
    await waitFor(() => expect(utils.getByText('gpt-6-astra')).toBeTruthy());
    expect(utils.getByText('modelCustom')).toBeTruthy();
  });

  it('collapses unsupported params into one drawer in Advanced mode (never blocks)', async () => {
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    // Pick the model that declares a param set omitting temperature.
    await fireEvent.press(utils.getByLabelText('Model'));
    await waitFor(() => expect(utils.getByText('no-temp-model')).toBeTruthy());
    await fireEvent.press(utils.getByText('no-temp-model'));

    // Simple mode hides the deep param entirely.
    expect(utils.queryByText('Temperature')).toBeNull();

    // Advanced: the unsupported param is tucked into the footer drawer.
    await fireEvent.press(utils.getByTestId('mode-advanced-button'));
    const drawer = await waitFor(() => utils.getByTestId('unsupported-params-drawer-provider'));
    expect(drawer).toBeTruthy();
    expect(utils.queryByText('Temperature')).toBeNull();

    await fireEvent.press(drawer);
    await waitFor(() => expect(utils.getByText('Temperature')).toBeTruthy());
  });
});

describe('ModuleConfigEditScreen — module-scoped fields per module', () => {
  it('Backend Simple mode excludes TTS and Imagination keys', async () => {
    const utils = await renderScreen();
    // soulbitscloud declares chat + TTS + imagination fields in one schema.
    await fireEvent.press(utils.getByText('Soulbits Cloud'));

    await waitFor(() => expect(utils.getByText('capabilityChat')).toBeTruthy());
    expect(utils.queryByText('Voice')).toBeNull();
    expect(utils.queryByText('Speed')).toBeNull();
    expect(utils.queryByText('Image Aspect Ratio')).toBeNull();
    expect(utils.queryByText('Normalize Loudness')).toBeNull();
  });

  it('Cognition generate_expressions toggle writes 1 / 0', async () => {
    mockModuleType = 'cognition';
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    const toggle = await waitFor(() => utils.getByTestId('module-field-generate_expressions'));
    await fireEvent(toggle, 'valueChange', true);

    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Subconscious');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.generate_expressions).toBe(1);
  });

  it('Cognition generate_expressions writes 0 when disabled', async () => {
    mockModuleType = 'cognition';
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    const toggle = await waitFor(() => utils.getByTestId('module-field-generate_expressions'));
    await fireEvent(toggle, 'valueChange', true);
    await fireEvent(toggle, 'valueChange', false);

    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Subconscious');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.generate_expressions).toBe(0);
  });

  it('RAG renders Embedding Concurrency inside the capability footer (Advanced only)', async () => {
    mockModuleType = 'rag';
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    await waitFor(() => expect(utils.getByText('capabilityEmbeddings')).toBeTruthy());
    // Simple: the footer stays hidden and there is no standalone RAG card.
    expect(utils.queryByText('Embedding Concurrency')).toBeNull();
    expect(utils.queryByText('RAG Settings')).toBeNull();

    await fireEvent.press(utils.getByTestId('mode-advanced-button'));
    await waitFor(() => expect(utils.getByText('Embedding Concurrency')).toBeTruthy());
    // Still no third card — the field lives in the CAPABILITY footer.
    expect(utils.getByTestId('module-field-embedding_concurrency')).toBeTruthy();
    expect(utils.queryByText('RAG Settings')).toBeNull();
    expect(utils.getAllByText('capabilityEmbeddings').length).toBe(1);
  });

  it('RAG shows the embedding dimension metadata badge', async () => {
    mockModuleType = 'rag';
    mockCatalog = {
      openai: [
        {
          id: 'text-embedding-3-small',
          label: 'text-embedding-3-small',
          capabilities: ['embedding'],
          meta: { embedding_dimensions: 1536 },
        },
      ],
    };
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    await fireEvent.press(utils.getByLabelText('embeddingModel'));
    await waitFor(() => expect(utils.getByText('text-embedding-3-small')).toBeTruthy());
    await fireEvent.press(utils.getByText('text-embedding-3-small'));

    await waitFor(() => expect(utils.getByTestId('embedding-dims-provider')).toBeTruthy());
    expect(utils.getByText('embeddingDimensions')).toBeTruthy();
  });

  it('fetches the RAG live list with module=rag and hides chat models from the embedding picker (DM-2d)', async () => {
    mockModuleType = 'rag';
    mockCatalog = {
      openai: [{ id: 'cat-embed', label: 'Catalog Embed', capabilities: ['embedding'] }],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'a1', type: 'openai', name: 'Personal' }),
    ]);
    (engineApiClient.listProviderModels as jest.Mock).mockResolvedValue({
      models: [
        { id: 'live-embed', label: 'Live Embed', capabilities: ['embedding'] },
        { id: 'live-embed-chat', label: 'Live Embed Chat', capabilities: ['embedding', 'chat'] },
        { id: 'live-chat', label: 'Live Chat', capabilities: ['chat'] },
        { id: 'live-untyped', label: 'Live Untyped' },
      ],
      voices: [],
    });
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    // The request body for the embedding slot is unchanged: module=rag.
    await waitFor(() =>
      expect(engineApiClient.listProviderModels).toHaveBeenCalledWith({
        type: 'openai',
        module: 'rag',
        api_key: 'sk-1234567890',
        extra: {},
      }),
    );
    await fireEvent.press(utils.getByLabelText('embeddingModel'));
    await waitFor(() => expect(utils.getAllByText('Live Embed').length).toBeGreaterThan(0));
    expect(utils.getAllByText('Live Embed Chat').length).toBeGreaterThan(0);
    expect(utils.getAllByText('Live Untyped').length).toBeGreaterThan(0);
    expect(utils.queryByText('Live Chat')).toBeNull();
    expect(utils.queryByText('Catalog Embed')).toBeNull();
  });

  it('Imagination xAI uses image_model and aspect-ratio chips', async () => {
    mockModuleType = 'imagination';
    mockCatalog = {
      xai: [
        {
          id: 'grok-imagine-image-2.0',
          label: 'grok-imagine-image-2.0',
          capabilities: ['image'],
        },
      ],
    };
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('xAI / Grok'));

    await waitFor(() => expect(utils.getByText('Image Model')).toBeTruthy());
    // Aspect-ratio pill selector is the shared chips control.
    expect(utils.getByText('Image Aspect Ratio')).toBeTruthy();
    expect(utils.getByText('1:1 Square')).toBeTruthy();
    expect(utils.getByText('16:9 Landscape')).toBeTruthy();
    // The chat `model` is scoped out of Imagination on xAI.
    expect(utils.queryByText('Model')).toBeNull();
  });
});

describe('ModuleConfigEditScreen — module card titles (design parity)', () => {
  it.each([
    ['movement', 'movementExecution'],
    ['vision', 'imagePreprocessing'],
    ['cognition', 'cognitionSettings'],
  ])('%s uses the designed module card title', async (moduleId, titleKey) => {
    mockModuleType = moduleId;
    const utils = await renderScreen();
    expect(utils.getByText(titleKey)).toBeTruthy();
  });
});

describe('ModuleConfigEditScreen — TTS voice design & behavior (File 3)', () => {
  it('renders the VOICE DESIGN & CAPABILITY header + model metadata badge', async () => {
    mockModuleType = 'tts';
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    await waitFor(() => expect(utils.getByText('voiceDesignCapability')).toBeTruthy());
    expect(utils.getByText('ttsModel')).toBeTruthy();
    expect(utils.getByText('badgeTtsMultiVoice')).toBeTruthy();
    // OpenAI gpt-4o-mini-tts uses the 11-voice chip row + instructions prompt.
    expect(utils.getByText('Voice')).toBeTruthy();
    expect(utils.getByText('alloy')).toBeTruthy();
    expect(utils.getByText('coral')).toBeTruthy();
    expect(utils.getByText('Voice Design Instructions (gpt-4o-mini-tts)')).toBeTruthy();
  });

  it('renders TTS MODULE BEHAVIOR with the toggle + pronunciation overrides and saves them', async () => {
    mockModuleType = 'tts';
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    await waitFor(() => expect(utils.getByText('moduleBehaviorTts')).toBeTruthy());
    expect(utils.getByText('voiceTestStudio')).toBeTruthy();
    expect(utils.getByText('directEngineSynthesis')).toBeTruthy();
    // Legacy `output_type` is persisted but never rendered.
    expect(utils.queryByText('Output Type')).toBeNull();

    const toggle = utils.getByTestId('module-field-vocalize_nonverbal');
    expect(toggle).toBeTruthy();
    await fireEvent(toggle, 'valueChange', true);

    await fireEvent.changeText(
      utils.getByTestId('module-field-words_to_replace'),
      'Soulbits=Soul-bits',
    );
    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Claire Voice');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createTTSConfig).toHaveBeenCalledTimes(1));
    const body = (createTTSConfig as jest.Mock).mock.calls[0][0];
    expect(body.vocalize_nonverbal).toBe(1);
    expect(body.words_to_replace).toBe('Soulbits=Soul-bits');
  });
});

describe('ModuleConfigEditScreen — Add account (shared AccountForm)', () => {
  it('creates an account from the inline form and selects it', async () => {
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    await fireEvent.press(utils.getByTestId('account-add-provider'));

    // The shared AccountForm renders the openai account schema.
    const nameField = await waitFor(() => utils.getByTestId('account-field-name'));
    await fireEvent.changeText(nameField, 'My key');
    await fireEvent.changeText(utils.getByTestId('account-field-api_key'), 'sk-abcdef1234');
    await fireEvent.press(utils.getByTestId('account-submit'));

    await waitFor(() =>
      expect(createAccount).toHaveBeenCalledWith('openai', {
        name: 'My key',
        api_key: 'sk-abcdef1234',
      }),
    );
  });
});

describe('ModuleConfigEditScreen — account-switch revalidation (§3.2)', () => {
  it('marks a saved model stale when the new account’s live list lacks it (never drops it)', async () => {
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'a1', type: 'openai', name: 'Personal', base_url: 'http://a1' }),
      account({ id: 'a2', type: 'openai', name: 'Work', base_url: 'http://a2' }),
    ]);
    (engineApiClient.listProviderModels as jest.Mock).mockImplementation(async (body: any) => {
      if (body.base_url === 'http://a1') return { models: [{ id: 'model-x', label: 'model-x' }] };
      return { models: [{ id: 'model-y', label: 'model-y' }] };
    });

    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    // Switch to account a1 → debounced live fetch returns model-x.
    await fireEvent.press(utils.getByTestId('account-option-provider-a1'));
    await waitFor(() => expect(engineApiClient.listProviderModels).toHaveBeenCalled());

    // Select model-x (now offered by the live list).
    await fireEvent.press(utils.getByLabelText('Model'));
    await waitFor(() => expect(utils.getByText('model-x')).toBeTruthy());
    await fireEvent.press(utils.getByText('model-x'));

    // Switch to account a2 → its live list lacks model-x → stale marker.
    await fireEvent.press(utils.getByTestId('account-option-provider-a2'));
    await waitFor(() => expect(utils.getByTestId(MODEL_STALE_TESTID)).toBeTruthy());
    // The stale value is still present (never silently dropped).
    expect(utils.getByText('model-x')).toBeTruthy();
  });

  it('debounces + caches: switching back to a fetched account issues no new request', async () => {
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'a1', type: 'openai', name: 'Personal', base_url: 'http://a1' }),
      account({ id: 'a2', type: 'openai', name: 'Work', base_url: 'http://a2' }),
    ]);
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    await fireEvent.press(utils.getByTestId('account-option-provider-a1'));
    await waitFor(() => expect(engineApiClient.listProviderModels).toHaveBeenCalledTimes(1));

    await fireEvent.press(utils.getByTestId('account-option-provider-a2'));
    await waitFor(() => expect(engineApiClient.listProviderModels).toHaveBeenCalledTimes(2));

    // Back to a1 → served from the discovery cache.
    await fireEvent.press(utils.getByTestId('account-option-provider-a1'));
    await new Promise((r) => setTimeout(r, 400));
    expect(engineApiClient.listProviderModels).toHaveBeenCalledTimes(2);
  });
});

describe('ModuleConfigEditScreen — STT 2-stage realtime pipeline (3-6)', () => {
  it('renders the pipeline banner + ONE single stage card, and saves both slots', async () => {
    mockModuleType = 'stt';
    const utils = await renderScreen();

    // Card 1: Realtime Audio Pipeline (Config Name + stage flow), with its own
    // Simple | Advanced switch. No separate General card.
    expect(utils.getByText('sttPipelineTitle')).toBeTruthy();
    expect(utils.getByTestId('config-name-stt')).toBeTruthy();
    expect(utils.queryByText('general')).toBeNull();

    // Both stage nodes are always visible.
    expect(utils.getByTestId('stt-stage-vad')).toBeTruthy();
    expect(utils.getByTestId('stt-stage-transcription')).toBeTruthy();

    // Default stage is transcription → its single combined card renders.
    expect(utils.getByText('stage2CardTitle')).toBeTruthy();
    expect(utils.getByText('stage2Badge')).toBeTruthy();
    expect(utils.getAllByText('OpenAI').length).toBe(1);
    expect(utils.getAllByText('Ollama (experimental)').length).toBe(1);
    // No account/model controls until a provider is chosen.
    expect(utils.queryByTestId('account-none-transcription')).toBeNull();
    // AutoVAD is off until the VAD provider is configured.
    expect(utils.queryByText('autoVadActive')).toBeNull();

    await fireEvent.press(utils.getByText('OpenAI'));
    await waitFor(() => expect(utils.getByTestId('account-none-transcription')).toBeTruthy());

    // Switch to Stage 1 VAD → only the VAD slot renders (its own provider list).
    await fireEvent.press(utils.getByTestId('stt-stage-vad'));
    await waitFor(() => expect(utils.getByText('stage1CardTitle')).toBeTruthy());
    expect(utils.getByText('stage1Badge')).toBeTruthy();
    expect(utils.queryByText('stage2CardTitle')).toBeNull();
    expect(utils.getAllByText('Soulbits Cloud').length).toBe(1);
    expect(utils.getAllByText('Soulvoice').length).toBe(1);
    expect(utils.getAllByText('Local (Silero)').length).toBe(1);
    // Transcription-only providers are gone from the VAD stage.
    expect(utils.queryByText('OpenAI')).toBeNull();

    await fireEvent.press(utils.getByText('Soulbits Cloud'));
    await waitFor(() => expect(utils.getByTestId('account-managed-vad')).toBeTruthy());
    // Card 1 now reports the AutoVAD pipeline as active.
    expect(utils.getByText('autoVadActive')).toBeTruthy();

    // Switch back to confirm Stage 2 kept its provider.
    await fireEvent.press(utils.getByTestId('stt-stage-transcription'));
    await waitFor(() => expect(utils.getByText('stage2CardTitle')).toBeTruthy());

    await fireEvent.changeText(utils.getByTestId('config-name-stt'), 'Voice');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createSTTConfig).toHaveBeenCalledTimes(1));
    const body = (createSTTConfig as jest.Mock).mock.calls[0][0];
    expect(body.transcription_provider).toBe('openai');
    expect(body.transcription_provider_account_id).toBeNull();
    expect(typeof body.transcription_capability_json).toBe('string');
    expect(body.vad_provider).toBe('soulbitscloud');
    expect(typeof body.vad_capability_json).toBe('string');
    expect(body.name).toBe('Voice');
  });

  it('offers the local Silero VAD provider without an account picker and notes the model requirement', async () => {
    mockModuleType = 'stt';
    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('stt-stage-vad'));
    await waitFor(() => expect(utils.getByText('stage1CardTitle')).toBeTruthy());
    await fireEvent.press(utils.getByText('Local (Silero)'));

    await waitFor(() => expect(utils.getByTestId('provider-model-note-vad')).toBeTruthy());
    expect(utils.getByText('localVadRequiresModel')).toBeTruthy();
    expect(utils.queryByTestId('account-none-vad')).toBeNull();
    expect(utils.queryByTestId('account-add-vad')).toBeNull();
  });

  it('clears the VAD provider from the Disabled chip and saves an empty VAD slot', async () => {
    mockModuleType = 'stt';
    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('stt-stage-vad'));
    await waitFor(() => expect(utils.getByText('stage1CardTitle')).toBeTruthy());
    await fireEvent.press(utils.getByText('Soulbits Cloud'));
    await waitFor(() => expect(utils.getByTestId('account-managed-vad')).toBeTruthy());

    await fireEvent.press(utils.getByTestId('provider-disabled-vad'));
    await waitFor(() => expect(utils.queryByTestId('account-managed-vad')).toBeNull());
    expect(utils.queryByText('autoVadActive')).toBeNull();

    // Stage 2 must still be configured; the VAD slot is optional (manual PT).
    await fireEvent.press(utils.getByTestId('stt-stage-transcription'));
    await fireEvent.press(utils.getByText('OpenAI'));
    await fireEvent.changeText(utils.getByTestId('config-name-stt'), 'Manual Voice');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createSTTConfig).toHaveBeenCalledTimes(1));
    const body = (createSTTConfig as jest.Mock).mock.calls[0][0];
    expect(body.vad_provider).toBe('');
  });

  it('writes the voice-input OFF sentinel from the transcription stage chip (edit mode)', async () => {
    mockModuleType = 'stt';
    mockConfigId = 'stt-existing';
    (getSTTConfig as jest.Mock).mockResolvedValue({
      id: 'stt-existing',
      name: 'Persona voice input',
      main_stream_time_millis: 2000,
      transition_stream_time_millis: 1000,
      max_buffer_count: 5,
      transcription_provider: 'openai',
      transcription_provider_account_id: null,
      transcription_capability_json: '{}',
      vad_provider: 'disabled',
      vad_provider_account_id: null,
      vad_capability_json: '{}',
      deleted_at: null,
    });

    const utils = await renderScreen();
    await waitFor(() => expect(utils.getByText('stage2CardTitle')).toBeTruthy());

    await fireEvent.press(utils.getByTestId('provider-disabled-transcription'));

    await waitFor(() => expect(disablePersonaVoice).toHaveBeenCalledWith('stt-existing'));
    expect(mockGoBack).toHaveBeenCalled();
  });

  it('hides the stream buffer card until Advanced', async () => {
    mockModuleType = 'stt';
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));

    expect(utils.queryByText('sttBufferTitle')).toBeNull();
    await fireEvent.press(utils.getByTestId('mode-advanced-button'));
    await waitFor(() => expect(utils.getByText('sttBufferTitle')).toBeTruthy());
    expect(utils.getByTestId('module-field-main_stream_time_millis')).toBeTruthy();
    expect(utils.getByTestId('module-field-transition_stream_time_millis')).toBeTruthy();
    expect(utils.getByTestId('module-field-max_buffer_count')).toBeTruthy();
    expect(utils.getByText('chunkWindow')).toBeTruthy();
    expect(utils.getByText('transitionOverlap')).toBeTruthy();
    expect(utils.getByText('maxSpeechChunks')).toBeTruthy();
  });
});

describe('ModuleConfigEditScreen — cognition decision slot (DM-2)', () => {
  const cognitionRow = (over: Record<string, unknown> = {}) => ({
    id: 'cog-1',
    name: 'Subconscious',
    provider: 'opencodego',
    provider_account_id: 'dg1',
    capability_json: JSON.stringify({ model: 'deepseek-v4.1-flash' }),
    max_cognition_events: 10,
    generate_expressions: 1,
    decision_provider: '',
    decision_provider_account_id: null,
    decision_capability_json: '{}',
    decision_calls_json: '{}',
    deleted_at: null,
    ...over,
  });

  it('renders the optional decision slot with copy and saves the slot + call switch', async () => {
    mockModuleType = 'cognition';
    mockCatalog = {
      opencodego: [{ id: 'jev-1.14', label: 'jev-1.14', capabilities: ['decision'] }],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    const utils = await renderScreen();

    // Heading, hint and the three copy sentences are rendered.
    expect(utils.getByText('decisionSlotTitle')).toBeTruthy();
    expect(utils.getByText('decisionSlotHint')).toBeTruthy();
    expect(utils.getByText('decisionFallbackHint')).toBeTruthy();
    expect(utils.getByText('decisionPrivacyNotice')).toBeTruthy();
    expect(utils.getByText('decisionCostNotice')).toBeTruthy();
    // Expression switch appears only once a decision provider is chosen.
    expect(utils.queryByTestId('decision-call-expression')).toBeNull();

    await fireEvent.press(utils.getByTestId('provider-option-provider-opencodego'));
    await fireEvent.press(utils.getByTestId('provider-option-decision-opencodego'));

    const callSwitch = await waitFor(() =>
      utils.getByTestId('decision-call-expression'),
    );
    expect(callSwitch.props.value).toBe(true);
    expect(utils.getByText('decisionCallsTitle')).toBeTruthy();
    expect(utils.getByText('decisionCallExpression')).toBeTruthy();
    // Four switches render in order: expression, feelings, recon, outreach.
    const switches = utils.getAllByTestId(/^decision-call-(expression|emotion|recon|outreach)$/);
    expect(switches.map((s) => s.props.testID)).toEqual([
      'decision-call-expression',
      'decision-call-emotion',
      'decision-call-recon',
      'decision-call-outreach',
    ]);
    expect(switches.map((s) => s.props.value)).toEqual([true, false, false, false]);
    expect(utils.getByText('decisionCallEmotion')).toBeTruthy();
    expect(utils.getByText('decisionCallEmotionHint')).toBeTruthy();
    expect(utils.getByText('decisionCallRecon')).toBeTruthy();
    expect(utils.getByText('decisionCallReconHint')).toBeTruthy();
    expect(utils.getByText('decisionCallOutreach')).toBeTruthy();
    expect(utils.getByText('decisionCallOutreachHint')).toBeTruthy();
    // Decision model defaults to jev-1.14 and is the only capability field.
    expect(utils.getByLabelText('decisionSlotModel')).toBeTruthy();

    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Subconscious');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.provider).toBe('opencodego');
    expect(body.decision_provider).toBe('opencodego');
    expect(body.decision_provider_account_id).toBe('dg1');
    expect(JSON.parse(body.decision_capability_json)).toEqual({ model: 'jev-1.14' });
    expect(JSON.parse(body.decision_calls_json)).toEqual({
      expression: true,
      emotion: false,
      recon: false,
      outreach: false,
    });
    // No account secrets leak into the flat module config.
    expect(JSON.stringify(body)).not.toContain('sk-');
  });

  it('unchecking the expression switch persists an explicit false', async () => {
    mockModuleType = 'cognition';
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    const utils = await renderScreen();
    await fireEvent.press(utils.getByTestId('provider-option-provider-opencodego'));
    await fireEvent.press(utils.getByTestId('provider-option-decision-opencodego'));

    const callSwitch = await waitFor(() =>
      utils.getByTestId('decision-call-expression'),
    );
    await fireEvent(callSwitch, 'valueChange', false);
    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Subconscious');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(JSON.parse(body.decision_calls_json)).toEqual({
      expression: false,
      emotion: false,
      recon: false,
      outreach: false,
    });
  });

  it('toggles each of the three new switches and saves all four right values (DM-2d)', async () => {
    mockModuleType = 'cognition';
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    const utils = await renderScreen();
    await fireEvent.press(utils.getByTestId('provider-option-provider-opencodego'));
    await fireEvent.press(utils.getByTestId('provider-option-decision-opencodego'));

    const byId = (id: string) => utils.getByTestId(id);
    await waitFor(() => expect(byId('decision-call-emotion')).toBeTruthy());
    expect([
      byId('decision-call-expression').props.value,
      byId('decision-call-emotion').props.value,
      byId('decision-call-recon').props.value,
      byId('decision-call-outreach').props.value,
    ]).toEqual([true, false, false, false]);

    // Toggle each new switch on; the value flips in state immediately.
    await fireEvent(byId('decision-call-emotion'), 'valueChange', true);
    expect(byId('decision-call-emotion').props.value).toBe(true);
    await fireEvent(byId('decision-call-recon'), 'valueChange', true);
    expect(byId('decision-call-recon').props.value).toBe(true);
    await fireEvent(byId('decision-call-outreach'), 'valueChange', true);
    expect(byId('decision-call-outreach').props.value).toBe(true);

    // Mixed final state: expression off, emotion on, recon off, outreach on.
    await fireEvent(byId('decision-call-expression'), 'valueChange', false);
    await fireEvent(byId('decision-call-recon'), 'valueChange', false);
    expect([
      byId('decision-call-expression').props.value,
      byId('decision-call-emotion').props.value,
      byId('decision-call-recon').props.value,
      byId('decision-call-outreach').props.value,
    ]).toEqual([false, true, false, true]);

    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Subconscious');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(JSON.parse(body.decision_calls_json)).toEqual({
      expression: false,
      emotion: true,
      recon: false,
      outreach: true,
    });
  });

  it('loads a saved body with only expression with the three new switches off and saves all four (DM-2d)', async () => {
    mockModuleType = 'cognition';
    mockConfigId = 'cog-1';
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    (getCognitionConfig as jest.Mock).mockResolvedValue(
      cognitionRow({
        decision_provider: 'opencodego',
        decision_provider_account_id: 'dg1',
        decision_capability_json: JSON.stringify({ model: 'jev-1.14' }),
        decision_calls_json: JSON.stringify({ expression: true }),
      }),
    );

    const utils = await renderScreen();
    await waitFor(() => expect(utils.getByTestId('decision-call-expression')).toBeTruthy());
    expect([
      utils.getByTestId('decision-call-expression').props.value,
      utils.getByTestId('decision-call-emotion').props.value,
      utils.getByTestId('decision-call-recon').props.value,
      utils.getByTestId('decision-call-outreach').props.value,
    ]).toEqual([true, false, false, false]);

    await fireEvent.press(utils.getByLabelText('Save configuration'));
    await waitFor(() => expect(updateCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (updateCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(JSON.parse(body.decision_calls_json)).toEqual({
      expression: true,
      emotion: false,
      recon: false,
      outreach: false,
    });
  });

  it('persists the four switches across leaving the screen and a fresh launch (DM-2d)', async () => {
    mockModuleType = 'cognition';
    mockConfigId = 'cog-1';
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    let stored: Record<string, any> = cognitionRow({
      decision_provider: 'opencodego',
      decision_provider_account_id: 'dg1',
      decision_capability_json: JSON.stringify({ model: 'jev-1.14' }),
      decision_calls_json: JSON.stringify({
        expression: true,
        emotion: false,
        recon: false,
        outreach: false,
      }),
    });
    (getCognitionConfig as jest.Mock).mockImplementation(async () => stored);
    (updateCognitionConfig as jest.Mock).mockImplementation(async (body: Record<string, any>) => {
      stored = { ...stored, ...body };
    });

    const first = await renderScreen();
    await waitFor(() => expect(first.getByTestId('decision-call-emotion')).toBeTruthy());
    await fireEvent(first.getByTestId('decision-call-emotion'), 'valueChange', true);
    await fireEvent(first.getByTestId('decision-call-outreach'), 'valueChange', true);
    await fireEvent.press(first.getByLabelText('Save configuration'));
    await waitFor(() => expect(updateCognitionConfig).toHaveBeenCalledTimes(1));
    expect(JSON.parse(stored.decision_calls_json)).toEqual({
      expression: true,
      emotion: true,
      recon: false,
      outreach: true,
    });

    // Leave the screen, then mount fresh against the same persisted body
    // (the unit-level stand-in for a process restart).
    await first.unmount();
    const fresh = await renderScreen();
    await waitFor(() => expect(fresh.getByTestId('decision-call-expression')).toBeTruthy());
    expect([
      fresh.getByTestId('decision-call-expression').props.value,
      fresh.getByTestId('decision-call-emotion').props.value,
      fresh.getByTestId('decision-call-recon').props.value,
      fresh.getByTestId('decision-call-outreach').props.value,
    ]).toEqual([true, true, false, true]);
  });

  it('leaves an empty decision slot valid on save', async () => {
    mockModuleType = 'cognition';
    const utils = await renderScreen();
    await fireEvent.press(utils.getByTestId('provider-option-provider-opencodego'));
    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Subconscious');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.decision_provider).toBe('');
    expect(body.decision_provider_account_id).toBeNull();
    expect(body.decision_capability_json).toBe('{}');
    expect(body.decision_calls_json).toBe('{}');
  });

  it('edit mode defaults untouched calls to expression true and loads the saved model', async () => {
    mockModuleType = 'cognition';
    mockConfigId = 'cog-1';
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    (getCognitionConfig as jest.Mock).mockResolvedValue(
      cognitionRow({
        decision_provider: 'opencodego',
        decision_provider_account_id: 'dg1',
        decision_capability_json: JSON.stringify({ model: 'jev-1.14' }),
        decision_calls_json: '{}',
      }),
    );

    const utils = await renderScreen();
    const callSwitch = await waitFor(() =>
      utils.getByTestId('decision-call-expression'),
    );
    expect(callSwitch.props.value).toBe(true);

    await fireEvent.press(utils.getByLabelText('Save configuration'));
    await waitFor(() => expect(updateCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (updateCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.id).toBe('cog-1');
    expect(body.decision_provider).toBe('opencodego');
    expect(JSON.parse(body.decision_capability_json)).toEqual({ model: 'jev-1.14' });
    expect(JSON.parse(body.decision_calls_json)).toEqual({
      expression: true,
      emotion: false,
      recon: false,
      outreach: false,
    });
  });

  it('clearing the decision provider via Off gives the empty state and clears the slot', async () => {
    mockModuleType = 'cognition';
    mockConfigId = 'cog-1';
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    (getCognitionConfig as jest.Mock).mockResolvedValue(
      cognitionRow({
        decision_provider: 'opencodego',
        decision_provider_account_id: 'dg1',
        decision_capability_json: JSON.stringify({ model: 'jev-1.14' }),
        decision_calls_json: JSON.stringify({
          expression: false,
          emotion: true,
          recon: true,
          outreach: true,
        }),
      }),
    );

    const utils = await renderScreen();
    await waitFor(() => expect(utils.getByTestId('decision-call-expression')).toBeTruthy());
    expect([
      utils.getByTestId('decision-call-expression').props.value,
      utils.getByTestId('decision-call-emotion').props.value,
      utils.getByTestId('decision-call-recon').props.value,
      utils.getByTestId('decision-call-outreach').props.value,
    ]).toEqual([false, true, true, true]);
    await fireEvent.press(utils.getByTestId('provider-disabled-decision'));

    // Empty state: no capability model field and no call switch.
    await waitFor(() => expect(utils.queryByTestId('decision-call-expression')).toBeNull());
    expect(utils.queryByTestId('decision-call-emotion')).toBeNull();
    expect(utils.queryByTestId('decision-call-recon')).toBeNull();
    expect(utils.queryByTestId('decision-call-outreach')).toBeNull();
    expect(utils.queryByLabelText('decisionSlotModel')).toBeNull();

    await fireEvent.press(utils.getByLabelText('Save configuration'));
    await waitFor(() => expect(updateCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (updateCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.decision_provider).toBe('');
    expect(body.decision_provider_account_id).toBeNull();
    expect(body.decision_capability_json).toBe('{}');
    expect(body.decision_calls_json).toBe('{}');
  });

  it('associates a persisted legacy "disabled" decision provider with the empty state', async () => {
    mockModuleType = 'cognition';
    mockConfigId = 'cog-1';
    (getCognitionConfig as jest.Mock).mockResolvedValue(
      cognitionRow({
        decision_provider: 'disabled',
        decision_provider_account_id: null,
        decision_capability_json: '{}',
        decision_calls_json: '{}',
      }),
    );

    const utils = await renderScreen();
    await waitFor(() => expect(utils.getByText('decisionSlotTitle')).toBeTruthy());
    expect(utils.queryByTestId('decision-call-expression')).toBeNull();
    expect(utils.queryByLabelText('decisionSlotModel')).toBeNull();
  });

  it('hides the decision slot in the store variant (no decision provider option)', async () => {
    mockModuleType = 'cognition';
    setAppVariantForTests('store');
    const utils = await render(<ModuleConfigEditScreen />);
    await waitFor(() => expect(utils.getByText('Soulbits Cloud')).toBeTruthy());

    expect(utils.queryByText('decisionSlotTitle')).toBeNull();
    expect(utils.queryByTestId('provider-option-decision-opencodego')).toBeNull();

    await fireEvent.press(utils.getByTestId('provider-option-provider-soulbitscloud'));
    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Cloud cog');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.provider).toBe('soulbitscloud');
    expect(body.decision_provider).toBe('');
    expect(body.decision_provider_account_id).toBeNull();
    expect(body.decision_capability_json).toBe('{}');
    expect(body.decision_calls_json).toBe('{}');
  });

  it('offers only decision-tagged catalog rows in the decision model picker', async () => {
    mockModuleType = 'cognition';
    mockCatalog = {
      opencodego: [
        { id: 'jev-1.14', label: 'jev-1.14', capabilities: ['decision'] },
        { id: 'deepseek-v4.1-flash', label: 'deepseek-v4.1-flash', capabilities: ['chat'] },
      ],
    };
    const utils = await renderScreen();
    await fireEvent.press(utils.getByTestId('provider-option-decision-opencodego'));

    const modelSelect = await waitFor(() => utils.getByLabelText('decisionSlotModel'));
    // The decision slot offers live discovery (Fetch button), but no account
    // exists here, so no discovery request can run yet.
    expect(utils.getByTestId('catalog-model-fetch')).toBeTruthy();
    await new Promise((r) => setTimeout(r, 300));
    expect(engineApiClient.listProviderModels).not.toHaveBeenCalled();
    await fireEvent.press(modelSelect);
    await waitFor(() => expect(utils.getAllByText('jev-1.14').length).toBeGreaterThan(0));
    expect(utils.getByText('modelCustom')).toBeTruthy();
    // The chat model is filtered out of the decision picker.
    expect(utils.queryByText('deepseek-v4.1-flash')).toBeNull();
  });

  it('offers OpenRouter decision rows by label with Custom model and requires a model (DM-2b)', async () => {
    mockModuleType = 'cognition';
    mockCatalog = {
      opencodego: [{ id: 'jev-1.14', label: 'jev-1.14', capabilities: ['decision'] }],
      openrouter: [
        {
          id: 'cloudflare/clef-flash',
          label: 'Clef Flash (24,576 context, below 32k)',
          capabilities: ['decision'],
        },
        { id: 'typesafe/jev-1.14', label: 'Jev 1.14', capabilities: ['decision'] },
        { id: 'openrouter/chat-row', label: 'Chat Row', capabilities: ['chat'] },
      ],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'cg1', type: 'opencodego', name: 'Go' }),
      account({ id: 'or1', type: 'openrouter', name: 'Router' }),
    ]);
    const utils = await renderScreen();

    // Decision slot only (primary unset): OpenRouter runs live discovery with
    // module=decision; the default empty/error-free mock keeps the catalogue.
    await fireEvent.press(utils.getByTestId('provider-option-decision-openrouter'));
    await waitFor(() => expect(utils.getByText('decisionCostNoticeOpenRouter')).toBeTruthy());
    expect(utils.getByTestId('account-collapse-decision')).toBeTruthy();
    expect(utils.getByTestId('catalog-model-fetch')).toBeTruthy();
    await waitFor(() =>
      expect(engineApiClient.listProviderModels).toHaveBeenCalledWith({
        type: 'openrouter',
        module: 'decision',
        api_key: 'sk-1234567890',
        extra: {},
      }),
    );

    // A model is required: saving without one is blocked.
    await fireEvent.press(utils.getByTestId('provider-option-provider-opencodego'));
    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Subconscious');
    await fireEvent.press(utils.getByLabelText('Save configuration'));
    expect(createCognitionConfig).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(mockShowAlert).toHaveBeenCalledWith('common:error', 'decisionModelRequired'),
    );

    // Picker lists the decision rows by their full labels (notes included) +
    // a Custom model escape; chat rows are excluded.
    const modelSelect = await waitFor(() => utils.getByLabelText('decisionSlotModel'));
    await fireEvent.press(modelSelect);
    await waitFor(() =>
      expect(utils.getAllByText('Clef Flash (24,576 context, below 32k)').length).toBeGreaterThan(0),
    );
    expect(utils.getAllByText('Jev 1.14').length).toBeGreaterThan(0);
    expect(utils.getByText('modelCustom')).toBeTruthy();
    expect(utils.queryByText('Chat Row')).toBeNull();

    await fireEvent.press(utils.getAllByText('Clef Flash (24,576 context, below 32k)')[0]);
    await fireEvent.press(utils.getByLabelText('Save configuration'));
    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.provider).toBe('opencodego');
    expect(body.decision_provider).toBe('openrouter');
    expect(body.decision_provider_account_id).toBe('or1');
    expect(JSON.parse(body.decision_capability_json)).toEqual({
      model: 'cloudflare/clef-flash',
    });
    expect(JSON.parse(body.decision_calls_json)).toEqual({
      expression: true,
      emotion: false,
      recon: false,
      outreach: false,
    });
    expect(JSON.stringify(body)).not.toContain('sk-');
  });

  it('saves a local OpenAI-compatible decision with an empty model and its base-URL account (DM-2b)', async () => {
    mockModuleType = 'cognition';
    mockCatalog = {
      opencodego: [{ id: 'jev-1.14', label: 'jev-1.14', capabilities: ['decision'] }],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'cg1', type: 'opencodego', name: 'Go' }),
      account({
        id: 'local1',
        type: 'openaicompatible',
        name: 'llama.cpp',
        api_key: '',
        base_url: 'http://localhost:8190/v1',
      }),
    ]);
    const utils = await renderScreen();

    // Decision slot only first, so the free-text model input is unique.
    await fireEvent.press(utils.getByTestId('provider-option-decision-openaicompatible'));
    await waitFor(() =>
      expect(utils.getByText('decisionCostNoticeOpenAICompatible')).toBeTruthy(),
    );
    await waitFor(() => expect(utils.getByTestId('account-collapse-decision')).toBeTruthy());
    expect(utils.getByText(/localhost:8190\/v1/)).toBeTruthy();
    // Local server has no embedded catalogue rows: free-text model, empty value.
    const modelInput = await waitFor(() => utils.getByTestId(CUSTOM_MODEL_INPUT_TESTID));
    expect(modelInput.props.value).toBe('');
    expect(utils.queryByTestId('catalog-model-fetch')).toBeNull();
    // A local single-model server sends no discovery for the decision slot.
    await new Promise((r) => setTimeout(r, 300));
    expect(engineApiClient.listProviderModels).not.toHaveBeenCalled();

    await fireEvent.press(utils.getByTestId('provider-option-provider-opencodego'));
    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Subconscious');
    await fireEvent.press(utils.getByLabelText('Save configuration'));
    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.provider).toBe('opencodego');
    expect(body.decision_provider).toBe('openaicompatible');
    expect(body.decision_provider_account_id).toBe('local1');
    expect(JSON.parse(body.decision_capability_json)).toEqual({ model: '' });
    expect(JSON.parse(body.decision_calls_json)).toEqual({
      expression: true,
      emotion: false,
      recon: false,
      outreach: false,
    });
    expect(JSON.stringify(body)).not.toContain('localhost');
    expect(JSON.stringify(body)).not.toContain('sk-');
  });

  it('lets the decision slot add an OpenAI-compatible account with a base URL and optional key (DM-2b)', async () => {
    mockModuleType = 'cognition';
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'cg1', type: 'opencodego', name: 'Go' }),
    ]);
    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('provider-option-provider-opencodego'));
    await fireEvent.press(utils.getByTestId('provider-option-decision-openaicompatible'));
    await waitFor(() => expect(utils.getByTestId('account-add-decision')).toBeTruthy());
    await fireEvent.press(utils.getByTestId('account-add-decision'));

    // The OpenAI-compatible account form exposes base_url; the key stays optional.
    await waitFor(() => expect(utils.getByTestId('account-field-base_url')).toBeTruthy());
    await fireEvent.changeText(utils.getByTestId('account-field-name'), 'Local llama.cpp');
    await fireEvent.changeText(
      utils.getByTestId('account-field-base_url'),
      'http://localhost:8190/v1',
    );
    await fireEvent.press(utils.getByTestId('account-submit'));
    await waitFor(() =>
      expect(createAccount).toHaveBeenCalledWith('openaicompatible', {
        name: 'Local llama.cpp',
        api_key: '',
        base_url: 'http://localhost:8190/v1',
      }),
    );
    // The modal closes only after the new account id is selected.
    await waitFor(() => expect(utils.queryByTestId('account-field-base_url')).toBeNull());

    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Subconscious');
    await fireEvent.press(utils.getByLabelText('Save configuration'));
    await waitFor(() => expect(createCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (createCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(body.decision_provider).toBe('openaicompatible');
    expect(body.decision_provider_account_id).toBe('acc-new');
    expect(JSON.parse(body.decision_capability_json)).toEqual({ model: '' });
  });

  it('fetches the decision catalogue with module=decision and the account key + base URL (DM-2c)', async () => {
    mockModuleType = 'cognition';
    mockCatalog = {
      opencodego: [{ id: 'jev-1.14', label: 'Catalog Jev', capabilities: ['decision'] }],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({
        id: 'dg1',
        type: 'opencodego',
        name: 'Go',
        api_key: 'sk-go-key',
        base_url: 'https://go.example.test/v1',
      }),
    ]);
    (engineApiClient.listProviderModels as jest.Mock).mockResolvedValue({
      models: [{ id: 'jev-1.14', label: 'Jev 1.14 (live)', capabilities: ['decision'] }],
      voices: [],
    });
    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('provider-option-decision-opencodego'));
    await waitFor(() =>
      expect(engineApiClient.listProviderModels).toHaveBeenCalledWith({
        type: 'opencodego',
        module: 'decision',
        api_key: 'sk-go-key',
        base_url: 'https://go.example.test/v1',
        extra: {},
      }),
    );
    // Labels come from the live list when it is used.
    await waitFor(() => expect(utils.getAllByText('Jev 1.14 (live)').length).toBeGreaterThan(0));
    const modelSelect = utils.getByLabelText('decisionSlotModel');
    await fireEvent.press(modelSelect);
    await waitFor(() => expect(utils.getAllByText('Jev 1.14 (live)').length).toBeGreaterThan(0));
    expect(utils.queryByText('Catalog Jev')).toBeNull();
    expect(utils.getByText('modelCustom')).toBeTruthy();
  });

  it('offers only the decision entries from a mixed live decision list (DM-2c)', async () => {
    mockModuleType = 'cognition';
    mockCatalog = {
      opencodego: [{ id: 'jev-1.14', label: 'Catalog Jev', capabilities: ['decision'] }],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    (engineApiClient.listProviderModels as jest.Mock).mockResolvedValue({
      models: [
        { id: 'jev-1.14', label: 'Jev 1.14 live', capabilities: ['decision'] },
        { id: 'chat-live', label: 'Chat Live', capabilities: ['chat'] },
        { id: 'embed-live', label: 'Embed Live', capabilities: ['embedding'] },
        { id: 'untyped-live', label: 'Untyped Live' },
      ],
      voices: [],
    });
    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('provider-option-decision-opencodego'));
    await waitFor(() => expect(engineApiClient.listProviderModels).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(utils.getAllByText('Jev 1.14 live').length).toBeGreaterThan(0));
    await fireEvent.press(utils.getByLabelText('decisionSlotModel'));
    await waitFor(() => expect(utils.getAllByText('Jev 1.14 live').length).toBeGreaterThan(0));
    expect(utils.queryByText('Chat Live')).toBeNull();
    expect(utils.queryByText('Embed Live')).toBeNull();
    expect(utils.queryByText('Untyped Live')).toBeNull();
    expect(utils.queryByText('Catalog Jev')).toBeNull();
    expect(utils.getByText('modelCustom')).toBeTruthy();
  });

  it('falls back to the catalogue when the live list has no decision entry (engine without discovery change, DM-2c)', async () => {
    mockModuleType = 'cognition';
    mockCatalog = {
      opencodego: [
        { id: 'jev-1.14', label: 'Catalog Jev', capabilities: ['decision'] },
        { id: 'gemini-decision-2', label: 'Catalog Gemini Decision 2', capabilities: ['decision'] },
      ],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    (engineApiClient.listProviderModels as jest.Mock).mockResolvedValue({
      // Pre-DM-1E engine returns the provider's whole untyped list.
      models: [
        { id: 'deepseek-v4.1-flash', label: 'Chat Live', capabilities: ['chat'] },
        { id: 'text-embedding-3-small', label: 'Embed Live', capabilities: ['embedding'] },
        { id: 'legacy-untyped', label: 'Untyped Live' },
      ],
      voices: [],
    });
    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('provider-option-decision-opencodego'));
    await waitFor(() => expect(engineApiClient.listProviderModels).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 60));
    await fireEvent.press(utils.getByLabelText('decisionSlotModel'));
    await waitFor(() => expect(utils.getAllByText('Catalog Jev').length).toBeGreaterThan(0));
    expect(utils.getAllByText('Catalog Gemini Decision 2').length).toBeGreaterThan(0);
    expect(utils.getByText('modelCustom')).toBeTruthy();
    expect(utils.queryByText('Chat Live')).toBeNull();
    expect(utils.queryByText('Embed Live')).toBeNull();
    expect(utils.queryByText('Untyped Live')).toBeNull();
  });

  it('falls back to the catalogue on an engine error and shows the fetch error (DM-2c)', async () => {
    mockModuleType = 'cognition';
    mockCatalog = {
      opencodego: [{ id: 'jev-1.14', label: 'Catalog Jev', capabilities: ['decision'] }],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    (engineApiClient.listProviderModels as jest.Mock).mockResolvedValue({
      models: [],
      voices: [],
      error: 'Provider unreachable',
    });
    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('provider-option-decision-opencodego'));
    await waitFor(() => expect(engineApiClient.listProviderModels).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(utils.getByText('modelFetchError')).toBeTruthy());
    await fireEvent.press(utils.getByLabelText('decisionSlotModel'));
    await waitFor(() => expect(utils.getAllByText('Catalog Jev').length).toBeGreaterThan(0));
    expect(utils.getByText('modelCustom')).toBeTruthy();
  });

  it('falls back on a failed/timed-out decision fetch and Fetch retries after the failure (DM-2c)', async () => {
    mockModuleType = 'cognition';
    mockCatalog = {
      opencodego: [{ id: 'jev-1.14', label: 'Catalog Jev', capabilities: ['decision'] }],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    (engineApiClient.listProviderModels as jest.Mock)
      .mockRejectedValueOnce(new Error('Request timed out'))
      .mockResolvedValueOnce({
        models: [{ id: 'jev-1.14', label: 'Jev 1.14 live', capabilities: ['decision'] }],
        voices: [],
      });
    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('provider-option-decision-opencodego'));
    await waitFor(() => expect(engineApiClient.listProviderModels).toHaveBeenCalledTimes(1));
    // Failed fetch: error shown, catalogue still offered.
    await waitFor(() => expect(utils.getByText('modelFetchError')).toBeTruthy());
    expect(utils.getAllByText('Catalog Jev').length).toBeGreaterThan(0);
    // The explicit Fetch action retries (failed listings are not cached).
    await fireEvent.press(utils.getByTestId('catalog-model-fetch'));
    await waitFor(() => expect(engineApiClient.listProviderModels).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(utils.getAllByText('Jev 1.14 live').length).toBeGreaterThan(0));
    expect(utils.queryByText('modelFetchError')).toBeNull();
  });

  it('keeps a saved decision model absent from both lists visible as the current value (DM-2c)', async () => {
    mockModuleType = 'cognition';
    mockConfigId = 'cog-1';
    mockCatalog = {
      opencodego: [
        { id: 'jev-1.14', label: 'Catalog Jev', capabilities: ['decision'] },
        { id: 'gemini-decision-2', label: 'Catalog Gemini Decision 2', capabilities: ['decision'] },
      ],
    };
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'dg1', type: 'opencodego', name: 'Go' }),
    ]);
    (engineApiClient.listProviderModels as jest.Mock).mockResolvedValue({
      models: [
        // Keeps the primary cognition slot's saved model valid (no stale mark there).
        { id: 'deepseek-v4.1-flash', label: 'Live DeepSeek', capabilities: ['chat'] },
        { id: 'gemini-decision-1', label: 'Live Gemini Decision 1', capabilities: ['decision'] },
        { id: 'jev-1.14', label: 'Live Jev', capabilities: ['decision'] },
      ],
      voices: [],
    });
    (getCognitionConfig as jest.Mock).mockResolvedValue(
      cognitionRow({
        decision_provider: 'opencodego',
        decision_provider_account_id: 'dg1',
        decision_capability_json: JSON.stringify({ model: 'retired-decision-model' }),
        decision_calls_json: '{}',
      }),
    );
    const utils = await renderScreen();

    // The primary cognition slot and the decision slot each discover; the
    // decision slot must send module=decision.
    await waitFor(() =>
      expect(
        (engineApiClient.listProviderModels as jest.Mock).mock.calls.some(
          ([body]) => body.type === 'opencodego' && body.module === 'decision',
        ),
      ).toBe(true),
    );
    // Stale marker only appears after the live list is in use.
    await waitFor(() => expect(utils.getByTestId(MODEL_STALE_TESTID)).toBeTruthy());
    // The saved model is absent from both lists but stays the current value.
    expect(utils.getAllByText('retired-decision-model').length).toBeGreaterThan(0);
    await fireEvent.press(utils.getByLabelText('decisionSlotModel'));
    await waitFor(() =>
      expect(utils.getAllByText('Live Gemini Decision 1').length).toBeGreaterThan(0),
    );
    expect(utils.getAllByText('retired-decision-model').length).toBeGreaterThan(0);
    expect(utils.getByText('modelCustom')).toBeTruthy();

    await fireEvent.press(utils.getByLabelText('Save configuration'));
    await waitFor(() => expect(updateCognitionConfig).toHaveBeenCalledTimes(1));
    const body = (updateCognitionConfig as jest.Mock).mock.calls[0][0];
    expect(JSON.parse(body.decision_capability_json)).toEqual({
      model: 'retired-decision-model',
    });
  });
});

describe('ModuleConfigEditScreen — standard save writes the flat FK + overlay', () => {
  it('creates a backend config with provider_account_id + capability_json', async () => {
    (listAccounts as jest.Mock).mockResolvedValue([
      account({ id: 'a1', type: 'openai', name: 'Personal' }),
    ]);
    const utils = await renderScreen();
    await fireEvent.press(utils.getByText('OpenAI'));
    // The single account is auto-selected (collapsed caption).
    await waitFor(() => expect(utils.getByTestId('account-collapse-provider')).toBeTruthy());

    await fireEvent.changeText(utils.getByTestId('config-name-provider'), 'Chat');
    await fireEvent.press(utils.getByLabelText('Save configuration'));

    await waitFor(() => expect(createBackendConfig).toHaveBeenCalledTimes(1));
    const body = (createBackendConfig as jest.Mock).mock.calls[0][0];
    expect(body.provider).toBe('openai');
    expect(body.provider_account_id).toBe('a1');
    expect(typeof body.capability_json).toBe('string');
    expect(JSON.parse(body.capability_json).model).toBe('gpt-4o');
  });
});
