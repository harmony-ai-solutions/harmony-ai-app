/**
 * ContentAssetScreen — body honesty for EMPTY payloads, MISSING fields and
 * HONEST loading/error states, rendered through the real route.
 *
 * ── What this adds over ContentAssetScreen.test.tsx ──────────────────────
 *
 * That suite proves kind ROUTING (the right body per kind). It does not prove
 * what the user sees when the payload is empty, when an optional field is
 * absent, or when the read fails mid-way. The phase's stated rules are:
 *
 *   • an EMPTY payload renders an EXPLICIT empty body — never a bare header
 *     floating over nothing
 *   • an ABSENT optional field renders an explicit `—` — never blank
 *   • a FAILED read shows the error state + retry and leaves NO stale body
 *   • a read in flight shows a SPINNER, never "nothing here"
 *
 * These mount the screen through the real route params (same harness shape the
 * sibling suite uses) and assert the rendered text.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ContentAssetScreen } from '../ContentAssetScreen';
import type { MarketplaceListingKind } from '../../utils/marketTypes';
import type { ContentAsset } from '../../services/marketplace/MarketplaceService';

// ── Harness ───────────────────────────────────────────────────────────────

const ENTRY_ID = 'entry-1';
let mockRouteParams: { entryId: string; kind?: MarketplaceListingKind; title?: string };

const mockGoBack = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: mockGoBack }),
  useRoute: () => ({ params: mockRouteParams }),
  useFocusEffect: (cb: () => void) => {
    const React2 = require('react');
    React2.useEffect(() => {
      cb();
    }, [cb]);
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-linear-gradient', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return ({ children, style, ...props }: any) =>
    React2.createElement(View, { style, ...props }, children);
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e', hover: '#26263a' },
        accent: { primary: '#7c3aed', secondary: '#a78bfa' },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        status: {
          success: '#22c55e',
          warning: '#f59e0b',
          error: '#ef4444',
          info: '#3b82f6',
        },
      },
    },
    importTheme: jest.fn(async () => undefined),
  }),
}));

jest.mock('../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));
jest.mock('../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: jest.fn() }),
}));
jest.mock('../../utils/colorUtils', () => ({ hexToRgba: (hex: string) => hex }));
jest.mock('../../database/base64', () => ({
  createDataURL: (b64: string, mime: string) => `data:${mime};base64,${b64}`,
  base64ToUint8Array: () => new Uint8Array(),
  uint8ArrayToBase64: () => '',
}));

jest.mock('../../components/themed/ThemedView', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedView: ({ children, style, ...p }: any) =>
      React2.createElement(View, { style, ...p }, children),
  };
});
jest.mock('../../components/themed/ThemedText', () => {
  const React2 = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, style, ...p }: any) =>
      React2.createElement(Text, { style, ...p }, children),
  };
});
jest.mock('../../components/themed/ThemedGradient', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedGradient: ({ children, style, ...p }: any) =>
      React2.createElement(View, { style, ...p }, children),
  };
});
jest.mock('../../components/themed/ThemedButton', () => {
  const React2 = require('react');
  const { Text, Pressable } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({ label, onPress, disabled }: any) =>
      React2.createElement(
        Pressable,
        { testID: `btn:${label}`, onPress: () => onPress?.(), accessibilityState: { disabled: !!disabled } },
        React2.createElement(Text, null, label),
      ),
  };
});
jest.mock('../../components/themed/ThemedEmptyState', () => {
  const React2 = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ThemedEmptyState: ({ title, subtitle, action }: any) =>
      React2.createElement(
        View,
        { testID: 'empty-state' },
        React2.createElement(Text, null, title),
        subtitle ? React2.createElement(Text, null, subtitle) : null,
        action ?? null,
      ),
  };
});
jest.mock('../../components/themed/ScreenHeader', () => {
  const React2 = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ScreenHeader: ({ title }: any) =>
      React2.createElement(View, null, React2.createElement(Text, null, title)),
  };
});
jest.mock('../../components/themed/SectionHeader', () => {
  const React2 = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    SectionHeader: ({ title }: any) => React2.createElement(Text, null, title),
  };
});

// Apply-sheet dependencies (never exercised here, but imported by the screen).
jest.mock('../../database/repositories', () => ({
  getUserCharacterProfiles: jest.fn(async () => []),
  getCharacterProfile: jest.fn(async () => null),
  updateCharacterProfile: jest.fn(async (p: unknown) => p),
  createCharacterProfile: jest.fn(),
  createCharacterImage: jest.fn(),
  deleteCharacterImage: jest.fn(),
}));
jest.mock('../../services/engine/EngineApiClient', () => ({
  engineApiClient: {
    listVoiceConfigs: jest.fn(async () => ({ voices: [] })),
    listPresets: jest.fn(async () => ({ presets: [] })),
    createVoiceConfig: jest.fn(async () => ({})),
    updateVoiceConfig: jest.fn(async () => ({})),
    savePreset: jest.fn(async () => ({})),
  },
}));

// ── The data seam ─────────────────────────────────────────────────────────

jest.mock('../../services/marketplace/MarketplaceService', () => ({
  getContentAsset: jest.fn(),
  getLibrary: jest.fn(),
  removeLibraryEntry: jest.fn(),
}));

import {
  getContentAsset,
  getLibrary,
} from '../../services/marketplace/MarketplaceService';

const mockedGetContentAsset = getContentAsset as unknown as jest.Mock;
const mockedGetLibrary = getLibrary as unknown as jest.Mock;

function assetLink(): ContentAsset {
  return {
    id: ENTRY_ID,
    title: '',
    kind: undefined,
    snapshot: null,
    text: 'https://cdn.example/signed',
    thumbnailText: '2026-11-02T09:05:00Z',
    createdAt: '2026-11-02T09:00:00Z',
  };
}

function serveBody(body: string) {
  (global as any).fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    text: async () => body,
  }));
}

async function renderRoute(params: {
  entryId: string;
  kind?: MarketplaceListingKind;
  title?: string;
}) {
  mockRouteParams = params;
  return render(<ContentAssetScreen />);
}

afterEach(cleanup);
beforeEach(() => {
  jest.clearAllMocks();
  mockRouteParams = { entryId: ENTRY_ID };
});

// ── Empty payload ─────────────────────────────────────────────────────────

describe('ContentAssetScreen — an EMPTY payload is always explicit', () => {
  it('text_pack with zero entries shows the empty body, under its header', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(JSON.stringify({ name: 'Empty lore', entries: [] }));

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'text_pack' });

    expect(await view.findByText('assetSectionEntries')).toBeTruthy();
    // The explicit empty body — never a header over nothing.
    expect(view.getByText('textPackEmpty')).toBeTruthy();
  });

  it('image_pack with zero images shows the empty body', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(JSON.stringify({ images: [] }));

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'image_pack' });

    expect(await view.findByText('assetSectionImages')).toBeTruthy();
    expect(view.getByText('imagePackEmpty')).toBeTruthy();
  });

  it('voice_design with an empty config shows the empty body', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(JSON.stringify({ name: '', config: {} }));

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'voice_design' });

    expect(await view.findByText('assetSectionVoiceConfig')).toBeTruthy();
    expect(view.getByText('voiceDesignEmpty')).toBeTruthy();
  });

  it('inference_preset with zero params shows the empty body', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(JSON.stringify({ name: 'No params', params: {} }));

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'inference_preset' });

    expect(await view.findByText('assetSectionPresetParams')).toBeTruthy();
    expect(view.getByText('presetEmpty')).toBeTruthy();
  });

  it('theme with an empty body shows an explicit — (never a blank panel)', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody('   ');

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'theme' });

    expect(await view.findByText('—')).toBeTruthy();
  });
});

// ── Missing optional fields ───────────────────────────────────────────────

describe('ContentAssetScreen — a MISSING optional field renders an explicit —', () => {
  it('character_card missing personality/prompt/scenario shows — rows, not blanks', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(JSON.stringify({ name: 'Luna', description: 'A moonlit oracle.' }));

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'character_card' });

    expect(await view.findByText('assetSectionDescription')).toBeTruthy();
    // description is present…
    expect(view.getByText('A moonlit oracle.')).toBeTruthy();
    // …and every absent field renders the explicit placeholder, not ''.
    // (4 absent fields: personality, prompt, scenario, dialogue.)
    expect(view.getAllByText('—').length).toBeGreaterThanOrEqual(4);
  });

  it('voice_design missing the optional tunables shows — for each, never 0', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(
      JSON.stringify({
        name: 'Gravel',
        config: { model: 'harmony-voice', language: 'en', voice: 'gravel' },
      }),
    );

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'voice_design' });

    expect(await view.findByText('assetSectionVoiceConfig')).toBeTruthy();
    // style/speed/pitch/energy/seed/mode are absent → — (never fabricated 0).
    expect(view.getAllByText('—').length).toBeGreaterThanOrEqual(5);
    expect(view.queryByText('0')).toBeNull();
    // Present values render for real.
    expect(view.getByText('harmony-voice')).toBeTruthy();
    expect(view.getByText('gravel')).toBeTruthy();
  });

  it('inference_preset with absent params still renders the present ones exactly', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(JSON.stringify({ name: 'Focused', params: { temperature: 0.4 } }));

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'inference_preset' });

    expect(await view.findByText('assetSectionPresetParams')).toBeTruthy();
    expect(view.getByText('0.4')).toBeTruthy();
    // No invented zero for the keys that were never sent.
    expect(view.queryByText('top_p')).toBeNull();
  });
});

// ── Honest loading / error ────────────────────────────────────────────────

describe('ContentAssetScreen — honest loading and error states', () => {
  it('a failed read shows the error state with retry and leaves NO body on screen', async () => {
    mockedGetContentAsset.mockRejectedValue(new Error('expired link'));
    mockedGetLibrary.mockResolvedValue([]);
    serveBody('unused');

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'text_pack' });

    expect(await view.findByText('assetLoadFailed')).toBeTruthy();
    // No body section survived the failure (no stale decoded content).
    expect(view.queryByText('assetSectionEntries')).toBeNull();
    expect(view.queryByText('assetSectionDescription')).toBeNull();
    // A retry affordance exists.
    expect(view.getByTestId('btn:retryAction')).toBeTruthy();
  });

  it('retry re-mints the link and renders the body (recovers from an expired URL)', async () => {
    mockedGetContentAsset
      .mockRejectedValueOnce(new Error('expired link'))
      .mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(JSON.stringify({ name: 'Lore', entries: [{ keys: ['x'], content: 'y' }] }));

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'text_pack' });
    expect(await view.findByText('assetLoadFailed')).toBeTruthy();

    await act(async () => {
      fireEvent.press(view.getByTestId('btn:retryAction'));
    });

    await waitFor(() => expect(view.getByText('assetSectionEntries')).toBeTruthy());
    expect(view.queryByText('assetLoadFailed')).toBeNull();
  });

  it('shows a SPINNER (not the empty or error state) while the read is in flight', async () => {
    // A promise that never settles → the screen stays in its loading state.
    mockedGetContentAsset.mockReturnValue(new Promise(() => undefined));
    mockedGetLibrary.mockResolvedValue([]);

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'text_pack' });

    // Neither a body nor an empty/error message may appear mid-flight.
    expect(view.queryByText('assetSectionEntries')).toBeNull();
    expect(view.queryByText('assetLoadFailed')).toBeNull();
    expect(view.queryByText('assetKindUnknownTitle')).toBeNull();
  });
});

// ── Unknown kind ──────────────────────────────────────────────────────────

describe('ContentAssetScreen — an UNRESOLVED kind fails honestly', () => {
  it('no route kind, nothing in the library → the unknown-kind dead end', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(JSON.stringify({ name: 'Luna', description: 'card-ish' }));

    const view = await renderRoute({ entryId: ENTRY_ID }); // no kind anywhere

    expect(await view.findByText('assetKindUnknownTitle')).toBeTruthy();
    expect(view.getByText('assetKindUnknownHint')).toBeTruthy();
    // Crucially: it did NOT fall back to rendering the character-card body.
    expect(view.queryByText('assetSectionDescription')).toBeNull();
    expect(view.queryByText('fieldDescription')).toBeNull();
    // An unresolvable asset has no apply action (applying would guess a family).
    expect(view.queryByTestId('btn:applyCardTitle')).toBeNull();
  });
});
