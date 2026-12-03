/**
 * ContentAssetScreen — per-kind route plumbing tests.
 *
 * ── Why this file exists ─────────────────────────────────────────────────
 *
 * `ContentAssetScreen`, `ApplyImportSheet` and `AssetDetailBodies` were each
 * correct in isolation, but nothing exercised them through the REAL navigation
 * route. That gap let a regression live: the content-asset lookup handed the
 * screen a hardcoded `kind: 'character_card'`, so four of the six kinds decoded
 * as a character card (creating a junk character profile on apply), and
 * `image_pack` decoded to nothing at all (the apply then threw).
 *
 * These tests mount the screen with the actual route params the library passes
 * and assert the CORRECT per-kind body is what renders. They fail against the
 * hardcoded-kind implementation and pass once the kind is carried through the
 * route (and honestly resolved when it is absent).
 *
 * ── Contract covered ─────────────────────────────────────────────────────
 *
 *   - all six kinds render their own body (never a card body for a text pack)
 *   - a missing `kind` param resolves from the library record
 *   - an unresolvable kind shows the honest unknown-kind state, never the card
 *   - a `text_pack` apply writes the lorebook / prompt and NEVER the character
 *     `description` (the legacy write the plan prohibited)
 *   - MyLibraryScreen passes BOTH the kind and the real listing title
 */

import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ContentAssetScreen } from '../ContentAssetScreen';
import { MyLibraryScreen } from '../MyLibraryScreen';
import type { MarketplaceListingKind } from '../../utils/marketTypes';
import type {
  ContentAsset,
  OwnedLibraryEntry,
} from '../../services/marketplace/MarketplaceService';

// ── Harness ───────────────────────────────────────────────────────────────

const ENTRY_ID = 'entry-1';

/**
 * The live route params — swappable per test. This IS the route contract under
 * test. Prefixed `mock` so Jest's `jest.mock` factory scope rule permits it.
 */
let mockRouteParams: { entryId: string; kind?: MarketplaceListingKind; title?: string };

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
  useRoute: () => ({ params: mockRouteParams }),
  // MyLibraryScreen loads on focus; run the callback once per effect.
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

const mockImportTheme = jest.fn(async () => undefined);

jest.mock('../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e', hover: '#26263a' },
        accent: {
          primary: '#7c3aed',
          secondary: '#a78bfa',
          primaryHover: '#8b5cf6',
          secondaryHover: '#c4b5fd',
        },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        status: {
          success: '#22c55e',
          successBg: 'rgba(34,197,94,0.1)',
          warning: '#f59e0b',
          warningBg: 'rgba(245,158,11,0.1)',
          error: '#ef4444',
          errorBg: 'rgba(239,68,68,0.1)',
          info: '#3b82f6',
          infoBg: 'rgba(59,130,246,0.1)',
        },
        border: { default: '#333333', focus: '#7c3aed', hover: '#444444', accent: '#7c3aed' },
        gradients: { primary: '#7c3aed', secondary: '#4a4a6a', surface: '#1e1e2e' },
        glass: {
          cardOpacity: 0.5,
          glowOpacity: 0.08,
          glowRadius: 14,
          borderGradientStart: '#fff',
          borderGradientEnd: '#a78bfa',
        },
        typography: { headerOpacity: 1.0, subtextOpacity: 0.7, captionOpacity: 0.5 },
      },
    },
    importTheme: mockImportTheme,
  }),
}));

jest.mock('../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));

jest.mock('../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: jest.fn() }),
}));

jest.mock('../../utils/colorUtils', () => ({
  hexToRgba: (hex: string) => hex,
}));

jest.mock('../../database/base64', () => ({
  createDataURL: (b64: string, mime: string) => `data:${mime};base64,${b64}`,
  base64ToUint8Array: () => new Uint8Array(),
  uint8ArrayToBase64: () => '',
}));

// Presentational shells → plain RN primitives, so labels are queryable and the
// button labels carry a stable testID.
jest.mock('../../components/themed/ThemedView', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedView: ({ children, style, ...props }: any) =>
      React2.createElement(View, { style, ...props }, children),
  };
});

jest.mock('../../components/themed/ThemedText', () => {
  const React2 = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, style, ...props }: any) =>
      React2.createElement(Text, { style, ...props }, children),
  };
});

jest.mock('../../components/themed/ThemedGradient', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedGradient: ({ children, style, ...props }: any) =>
      React2.createElement(View, { style, ...props }, children),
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
        {
          testID: `btn:${label}`,
          onPress: () => onPress?.(),
          accessibilityState: { disabled: !!disabled },
        },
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

// ── The data seam ─────────────────────────────────────────────────────────

jest.mock('../../services/marketplace/MarketplaceService', () => ({
  getContentAsset: jest.fn(),
  getLibrary: jest.fn(),
  removeLibraryEntry: jest.fn(),
}));

import {
  getContentAsset,
  getLibrary,
  removeLibraryEntry,
} from '../../services/marketplace/MarketplaceService';

const mockedGetContentAsset = getContentAsset as unknown as jest.Mock;
const mockedGetLibrary = getLibrary as unknown as jest.Mock;
const mockedRemoveLibraryEntry = removeLibraryEntry as unknown as jest.Mock;

// ── Apply-sheet dependencies (only exercised by the text-pack apply test) ──

const mockUpdateCharacterProfile = jest.fn(async (p: any) => p);
const mockGetCharacterProfile = jest.fn();
const mockGetUserCharacterProfiles = jest.fn();
const mockCreateCharacterProfile = jest.fn();
const mockCreateCharacterImage = jest.fn();
const mockDeleteCharacterImage = jest.fn();

jest.mock('../../database/repositories', () => ({
  getUserCharacterProfiles: (includeDeleted?: boolean) =>
    mockGetUserCharacterProfiles(includeDeleted),
  getCharacterProfile: (id: string, includeDeleted?: boolean) =>
    mockGetCharacterProfile(id, includeDeleted),
  updateCharacterProfile: (profile: unknown) => mockUpdateCharacterProfile(profile),
  createCharacterProfile: (profile: unknown) => mockCreateCharacterProfile(profile),
  createCharacterImage: (input: unknown) => mockCreateCharacterImage(input),
  deleteCharacterImage: (imageId: string, profileId: string) =>
    mockDeleteCharacterImage(imageId, profileId),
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

// ── Fixtures ──────────────────────────────────────────────────────────────

/**
 * The presigned-URL read. The wire genuinely carries NO kind and NO title:
 * `AssetResponse` is `{url, expiresAt}`. `kind` is intentionally `undefined`
 * here so these tests prove the screen stops relying on it.
 */
function assetLink(): ContentAsset {
  return {
    id: ENTRY_ID,
    title: '',
    kind: undefined as unknown as MarketplaceListingKind,
    snapshot: null,
    text: 'https://cdn.example/signed',
    thumbnailText: '2026-11-02T09:05:00Z',
    createdAt: '2026-11-02T09:00:00Z',
  };
}

/** A library record: the kind and the listing title live HERE. */
function libraryEntry(
  kind: MarketplaceListingKind | undefined,
  title = 'Luna Lore Pack',
): OwnedLibraryEntry {
  return {
    id: ENTRY_ID,
    listingId: 'listing-1',
    title,
    kind: 'purchase',
    acquiredAt: '2026-11-02T09:00:00Z',
    listingStatus: 'active',
    listingRemoved: false,
    latestAvailableVersion: 1,
    updateAvailable: false,
    asset: {
      id: ENTRY_ID,
      title,
      kind: kind as MarketplaceListingKind,
      snapshot: null,
      text: null,
      thumbnailText: null,
      createdAt: '2026-11-02T09:00:00Z',
    },
  };
}

const TEXT_PACK_BODY = JSON.stringify({
  name: 'Lore',
  description: 'pack',
  entries: [{ keys: ['dragon'], content: 'Dragons hoard gold.' }],
});

const IMAGE_PACK_BODY = JSON.stringify({
  images: [{ image_data: 'AAAA', mime_type: 'image/png', description: 'Front view' }],
});

const VOICE_BODY = JSON.stringify({
  name: 'Gravel',
  config: { model: 'harmony-voice', language: 'en', voice: 'gravel' },
});

const PRESET_BODY = JSON.stringify({
  name: 'Focused',
  params: { temperature: 0.4, top_p: 0.9 },
});

const CARD_BODY = JSON.stringify({
  name: 'Luna',
  description: 'A moonlit oracle.',
  personality: 'quiet',
});

const THEME_BODY = JSON.stringify({ name: 'Noir', palette: { accent: '#ff0000' } });

const BODIES: Record<MarketplaceListingKind, string> = {
  character_card: CARD_BODY,
  text_pack: TEXT_PACK_BODY,
  image_pack: IMAGE_PACK_BODY,
  voice_design: VOICE_BODY,
  inference_preset: PRESET_BODY,
  theme: THEME_BODY,
};

/** Section header each body renders — the discriminator for "correct body". */
const BODY_MARKER: Record<MarketplaceListingKind, string> = {
  character_card: 'assetSectionDescription',
  text_pack: 'assetSectionEntries',
  image_pack: 'assetSectionImages',
  voice_design: 'assetSectionVoiceConfig',
  inference_preset: 'assetSectionPresetParams',
  // ThemeBody renders the document verbatim with no section header.
  theme: '',
};

const ALL_KINDS = Object.keys(BODIES) as MarketplaceListingKind[];

/** Point fetch at a kind's body (the presigned URL's content). */
function serveBody(body: string) {
  (global as any).fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    text: async () => body,
  }));
}

/**
 * Render the screen through the real route params and return its handle.
 *
 * RNTL v14's `render` is ASYNC — awaiting it is required before querying.
 */
async function renderRoute(params: {
  entryId: string;
  kind?: MarketplaceListingKind;
  title?: string;
}) {
  mockRouteParams = params;
  return render(<ContentAssetScreen />);
}

// ── Per-kind bodies through the real route ────────────────────────────────

describe('ContentAssetScreen — per-kind body through the real route params', () => {
  it.each(ALL_KINDS)(
    '%s: renders its own body when the route carries the kind (wire carries none)',
    async kind => {
      mockedGetContentAsset.mockResolvedValue(assetLink());
      // The library deliberately returns NOTHING here, so the route param is the
      // ONLY possible source of the kind. This is what stops the test passing
      // vacuously via the fallback lookup when the route is ignored.
      mockedGetLibrary.mockResolvedValue([]);
      serveBody(BODIES[kind]);

      const view = await renderRoute({ entryId: ENTRY_ID, kind });

      if (kind === 'theme') {
        // ThemeBody renders the document itself — and must NOT be the card body.
        expect(await view.findByText(/Noir/)).toBeTruthy();
        expect(view.queryByText('assetSectionDescription')).toBeNull();
        return;
      }

      expect(await view.findByText(BODY_MARKER[kind])).toBeTruthy();

      // The single most important assertion: no other kind's body is present.
      for (const other of ALL_KINDS) {
        if (other === kind || BODY_MARKER[other] === '') continue;
        expect(view.queryByText(BODY_MARKER[other])).toBeNull();
      }
    },
  );

  it('text_pack: never renders the character-card body (the junk-profile path)', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]); // route is the only kind source
    serveBody(TEXT_PACK_BODY);

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'text_pack' });

    expect(await view.findByText('assetSectionEntries')).toBeTruthy();
    // A card body here is what created a junk character on apply.
    expect(view.queryByText('assetSectionDescription')).toBeNull();
    expect(view.queryByText('fieldDescription')).toBeNull();
    // The chip names the real family, proving the kind survived the route.
    expect(view.getAllByText('listingKindTextPack').length).toBeGreaterThan(0);
  });

  it('image_pack: renders the image body rather than an undecodable body', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([]); // route is the only kind source
    serveBody(IMAGE_PACK_BODY);

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'image_pack' });

    expect(await view.findByText('assetSectionImages')).toBeTruthy();
    // UndecodableBody renders assetLoadFailedHint under the kind label.
    expect(view.queryByText('assetLoadFailedHint')).toBeNull();
    expect(view.queryByText('assetSectionDescription')).toBeNull();
  });

  it('the ROUTE kind wins over a conflicting library record', async () => {
    // The library claims character_card; the route says text_pack. The route is
    // the authoritative carrier (MyLibraryScreen reads it straight off the
    // delivered asset), so the text-pack body must win — a card body here is
    // precisely the junk-profile bug.
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([libraryEntry('character_card')]);
    serveBody(TEXT_PACK_BODY);

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'text_pack' });

    expect(await view.findByText('assetSectionEntries')).toBeTruthy();
    expect(view.queryByText('assetSectionDescription')).toBeNull();
  });
});

// ── Fallback resolution ───────────────────────────────────────────────────

describe('ContentAssetScreen — kind resolution when the route has no kind', () => {
  it('resolves the kind from the library record (deep link / older entry)', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([libraryEntry('text_pack', 'Luna Lore Pack')]);
    serveBody(TEXT_PACK_BODY);

    const view = await renderRoute({ entryId: ENTRY_ID }); // no kind param at all

    expect(await view.findByText('assetSectionEntries')).toBeTruthy();
    expect(view.queryByText('assetSectionDescription')).toBeNull();
    expect(mockedGetLibrary).toHaveBeenCalled();
  });

  it('shows an honest unknown-kind state — never the card body — when nothing resolves a kind', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    // The entry is absent from the library, so no ownership row can supply a kind.
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(TEXT_PACK_BODY);

    const view = await renderRoute({ entryId: ENTRY_ID }); // no kind param

    expect(await view.findByText('assetKindUnknownTitle')).toBeTruthy();
    expect(view.queryByText('assetSectionDescription')).toBeNull();
    expect(view.queryByText('assetSectionEntries')).toBeNull();
  });

  it('uses the real listing title from the library record (never a blank header)', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    mockedGetLibrary.mockResolvedValue([libraryEntry('voice_design', 'Gravel Voice')]);
    serveBody(VOICE_BODY);

    const view = await renderRoute({ entryId: ENTRY_ID }); // no kind, no title

    expect(await view.findByText('assetSectionVoiceConfig')).toBeTruthy();
    expect(view.getAllByText('Gravel Voice').length).toBeGreaterThan(0);
  });
});

// ── The legacy-write regression ───────────────────────────────────────────

describe('ContentAssetScreen — text_pack apply writes the lorebook, never description', () => {
  const profile = {
    id: 'char-1',
    name: 'Hero',
    description: 'Original description — MUST NOT CHANGE',
    personality: 'brave',
    base_prompt: '',
    scenario: '',
    character_book: '',
    mes_example: '',
    voice_characteristics: '',
    typing_speed_wpm: 0,
    audio_response_chance_percent: 0,
    vision_config_id: null,
    lifecycle_config: '{}',
    created_at: new Date(),
    updated_at: new Date(),
    deleted_at: null,
  };

  beforeEach(() => {
    mockGetUserCharacterProfiles.mockResolvedValue([profile]);
    mockGetCharacterProfile.mockResolvedValue(profile);
    mockUpdateCharacterProfile.mockClear();
  });

  it('writes structured entries into character_book and leaves description untouched', async () => {
    mockedGetContentAsset.mockResolvedValue(assetLink());
    // Route is the only kind source: under the old hardcoded-kind behaviour this
    // test renders a CARD body and never finds the text-pack apply button.
    mockedGetLibrary.mockResolvedValue([]);
    serveBody(TEXT_PACK_BODY);

    const view = await renderRoute({ entryId: ENTRY_ID, kind: 'text_pack' });

    // Wait for the text-pack body, then open the apply sheet.
    expect(await view.findByText('assetSectionEntries')).toBeTruthy();
    await act(async () => {
      fireEvent.press(view.getByTestId('btn:applyTextPackTitle'));
    });

    // Pick the character target.
    const target = await view.findByText('Hero');
    await act(async () => {
      fireEvent.press(target);
    });

    // Apply — the sheet's confirm button.
    const apply = await view.findByTestId('btn:applyConfirm');
    await act(async () => {
      fireEvent.press(apply);
    });

    await waitFor(() => expect(mockUpdateCharacterProfile).toHaveBeenCalled());

    expect(mockUpdateCharacterProfile).toHaveBeenCalledTimes(1);
    const written = mockUpdateCharacterProfile.mock.calls[0][0] as any;

    // The lorebook received the structured entry…
    expect(written.character_book).toBeTruthy();
    expect(written.character_book).toContain('Dragons hoard gold.');

    // …and the character DESCRIPTION was never written. This is the legacy
    // free-form apply-to-character mapping the plan explicitly prohibited.
    expect(written.description).toBe(profile.description);
    expect(written.description).not.toContain('Dragons hoard gold.');

    // No junk character profile was created for a text pack.
    expect(mockCreateCharacterProfile).not.toHaveBeenCalled();
    expect(mockedRemoveLibraryEntry).not.toHaveBeenCalled();
  });
});

// ── The library → route handoff ───────────────────────────────────────────

describe('MyLibraryScreen — passes kind and the real title into the route', () => {
  it('navigates with the delivered kind and the library listing title', async () => {
    mockedGetLibrary.mockResolvedValue([
      libraryEntry('voice_design', 'Gravel Voice'),
      libraryEntry('image_pack', 'Six Views'),
    ]);

    const view = await render(<MyLibraryScreen />);

    const row = await view.findByText('Six Views');
    fireEvent.press(row);

    expect(mockNavigate).toHaveBeenCalledWith('ContentAsset', {
      entryId: ENTRY_ID,
      kind: 'image_pack',
      title: 'Six Views',
    });
  });
});

// ── Lifecycle ────────────────────────────────────────────────────────────

afterEach(cleanup);
beforeEach(() => {
  jest.clearAllMocks();
  mockRouteParams = { entryId: ENTRY_ID };
});
