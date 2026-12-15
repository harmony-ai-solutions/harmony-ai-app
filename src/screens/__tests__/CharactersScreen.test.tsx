/**
 * CharactersScreen — 4-3 tag + creator filtering tests.
 *
 * Verifies:
 *  - the TagChips filter row renders from distinct library tags
 *  - multi-select OR tag filtering (a profile matches if ANY of its tags is in
 *    the selected set)
 *  - creator filter via the card's attribution tap; combined with tag filters
 *  - clear filters restores the full list
 *  - reduced-motion renders the active-filter banner statically (no animation)
 */

import React from 'react';
import { act, cleanup, fireEvent, render, userEvent } from '@testing-library/react-native';
import { CharactersScreen } from '../CharactersScreen';
import type { CharacterProfile } from '../../database/models';

// Explicit cleanup — RNTL auto-cleanup plus multiple screen roots in one file.
afterEach(cleanup);
beforeEach(cleanup);

// Heavy full-screen async renders: the default 5s ceiling flakes on slower CI
// runners (deterministic on the Ubuntu 26 image) while always passing locally.
jest.setTimeout(15000);

let user: ReturnType<typeof userEvent.setup>;
beforeEach(() => {
  user = userEvent.setup();
});

// ── Mutable reduced-motion flag (flipped per test) ─────────────────────────
let mockReduceMotion = false;
jest.mock('../../hooks/useReducedMotion', () => ({
  useReducedMotion: () => mockReduceMotion,
}));

const mockShowAlert = jest.fn();
const mockShowToast = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('react-native-linear-gradient', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, style, ...props }: any) =>
    React.createElement(View, { style, ...props }, children);
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// CharactersScreen shows themed toasts (favorites/categories feedback) —
// mock the toast context so renders don't require AppToastProvider.
jest.mock('../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));

// The screen reads the signed-in user (senju's creator/profile features) —
// mock auth so renders don't require AuthProvider (null user is handled).
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

// Stable navigation mock — the from-card test asserts the navigate call.
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useNavigation: () => ({ navigate: mockNavigate }),
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
  };
});

jest.mock('../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#7c3aed', secondary: '#a78bfa' },
        background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e' },
        border: { default: '#333333' },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        status: { success: '#22c55e', warning: '#f59e0b', error: '#ef4444' },
        gradients: {
          primary: 'linear-gradient(135deg, #7c3aed 0%, #a78bfa 100%)',
          secondary: 'linear-gradient(135deg, #33334d 0%, #4a4a6a 100%)',
          surface: 'linear-gradient(135deg, rgba(124, 58, 237, 0.05) 0%, rgba(167, 139, 250, 0.05) 100%)',
        },
        glass: {
          cardOpacity: 0.5,
          glowOpacity: 0.08,
          glowRadius: 14,
          borderGradientStart: '#fff',
          borderGradientEnd: '#a78bfa',
        },
      },
    },
  }),
}));

jest.mock('../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: mockShowAlert }),
}));

// Categories are SYNCED rows now (engine step 5, "path b"): the screen only
// talks to the service for reads + the membership write. Mock the whole facade
// so no engine client / AsyncStorage is touched; individual tests override
// `getCategories`/`setProfileMembership` through these handles.
const mockGetCategories = jest.fn();
const mockSetProfileMembership = jest.fn();
jest.mock('../../services/CategoryPreferencesService', () => ({
  __esModule: true,
  default: {
    getCategories: (...args: unknown[]) => mockGetCategories(...args),
    setProfileMembership: (...args: unknown[]) => mockSetProfileMembership(...args),
    createCategory: jest.fn(),
    renameCategory: jest.fn(),
    deleteCategory: jest.fn(),
    reorderCategories: jest.fn(),
    migrateLegacyCategories: jest.fn(),
  },
}));

jest.mock('../../contexts/BiometricLockContext', () => ({
  useBiometricLock: () => ({ withExternalFlow: (fn: any) => fn() }),
}));

jest.mock('../../components/navigation/GlassTabBar', () => ({
  TAB_BAR_CONTENT_PAD: 120,
  TAB_BAR_FAB_OFFSET: 116,
}));

jest.mock('../../utils/colorUtils', () => ({
  hexToRgba: (hex: string, alpha: number) => hex,
}));

jest.mock('../../services/engine/repositories/characters', () => ({
  getAllCharacterProfiles: jest.fn(),
  getCharacterImages: jest.fn(),
  getCharacterImagesMetadata: jest.fn(),
  getPrimaryImage: jest.fn(),
  getDistinctTags: jest.fn(),
  deleteCharacterProfile: jest.fn(),
  createCharacterProfile: jest.fn(),
  createCharacterImage: jest.fn(),
  updateCharacterProfile: jest.fn(),
  // Senju's load-path additions — empty results so loadFavoritesAndCategories
  // completes without favorites/category data.
  getFavoriteCharacterProfileIds: jest.fn().mockResolvedValue([]),
}));

// The screen fetches the blocked-user id set from the SocialService stub and
// passes it to the PURE utils filter (which no-ops on an empty set). Mock the
// service so the block list starts clean in tests.
jest.mock('../../services/social/SocialService', () => ({
  getBlockedUserIds: jest.fn().mockResolvedValue(new Set()),
}));

jest.mock('../../services/engine/repositories/entities', () => ({
  getAllEntities: jest.fn().mockResolvedValue([]),
  createEntity: jest.fn(),
  createEntityModuleMapping: jest.fn(),
  getEntityByCharacterProfileId: jest.fn().mockResolvedValue(null),
  // Typed error class mirrored from the real repo module (D33 instanceof).
  ReservedEntityNameError: class ReservedEntityNameError extends Error {
    constructor(name: string) {
      super(`"${name}" is a reserved name — rename the card and retry`);
      this.name = 'ReservedEntityNameError';
    }
  },
}));

// Chat-open service: mocked so tests can drive its failure surface (the
// reserved-name card flow asserts the dedicated D33 alert).
jest.mock('../../services/CharacterChatService', () => ({
  __esModule: true,
  openCharacterChat: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/engine/repositories/interactions', () => ({
  deriveParticipantKey: jest.fn().mockReturnValue('pk'),
  deriveScopeFromParticipants: jest.fn().mockReturnValue('one_on_one'),
}));

jest.mock('../../services/engine/repositories/userEntities', () => ({
  resolvePersonaId: jest.fn().mockResolvedValue('user'),
  createUserPersonaFromCard: jest.fn(),
}));

jest.mock('../../services/ChatPreferencesService', () => ({
  __esModule: true,
  default: {
    getGlobalImpersonatedEntity: jest.fn().mockResolvedValue(null),
  },
}));

// Captured `sync:data-applied` handler so tests can drive the reload triggers
// (4-1 / 3-4) from the mocked SyncService.
let syncDataAppliedHandler: ((payload: { tables: string[] }) => void) | null = null;


jest.mock('../../services/CharacterCardImportService', () => ({
  CharacterCardImportError: class CharacterCardImportError extends Error {
    code?: string;
  },
  persistMappedCharacterCard: jest.fn(),
}));

jest.mock('../../components/character-card/editor-sections/ImportReviewSheet', () => ({
  __esModule: true,
  ImportReviewSheet: () => null,
  buildImportDetectionSummary: () => ({}),
}));

// TagChips filter-mode mock: mirrors the real dual-use behaviour — suggestions
// add to the selected set, tapping a selected chip removes it. Plain View +
// onPress so RNTL fireEvent.press reaches the handler (proven pattern).
jest.mock('../../components/character-card/TagChips', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    TagChips: ({ tags, onChange, suggestions }: any) => {
      const visibleSuggestions = suggestions.filter(
        (s: string) => !tags.some((t: string) => t.toLowerCase() === s.toLowerCase()),
      );
      return React.createElement(
        View,
        { testID: 'tag-chips-filter' },
        visibleSuggestions.map((s: string) =>
          React.createElement(
            View,
            {
              key: s,
              testID: `filter-tag-${s}`,
              onPress: () => onChange([...tags, s]),
              accessibilityRole: 'button',
            },
            React.createElement(Text, null, s),
          ),
        ),
        tags.map((t: string) =>
          React.createElement(
            View,
            {
              key: t,
              testID: `filter-tag-selected-${t}`,
              onPress: () => onChange(tags.filter((x: string) => x !== t)),
              accessibilityRole: 'button',
            },
            React.createElement(Text, null, `selected:${t}`),
          ),
        ),
      );
    },
  };
});

// CharacterProfileCard mock: a card shell + a tappable creator attribution
// (drives the screen's creator filter — the wiring under test) + a long-press
// target (drives the context menu) + a chat button (drives handleChatPress —
// the reserved-name card-flow test).
jest.mock('../../components/characters/CharacterProfileCard', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    CharacterProfileCard: ({ profile, onCreatorPress, onLongPress, onChatPress }: any) =>
      React.createElement(
        View,
        { testID: `card-${profile.id}` },
        React.createElement(Text, null, profile.name),
        React.createElement(
          View,
          {
            testID: `longpress-${profile.id}`,
            onPress: () => onLongPress?.(profile),
            accessibilityRole: 'button',
          },
        ),
        React.createElement(
          View,
          {
            testID: `creator-attribution-${profile.id}`,
            onPress: () => onCreatorPress?.(profile.creator),
            accessibilityRole: 'button',
          },
          React.createElement(Text, null, `by ${profile.creator}`),
        ),
        React.createElement(
          View,
          {
            testID: `chat-${profile.id}`,
            onPress: () => onChatPress?.(),
            accessibilityRole: 'button',
          },
        ),
      ),
  };
});

// "New AI partner?" bottom sheet: expose the two routing intents the screen
// wires — fresh create + "From an Existing One" (live-link picker).
jest.mock('../../components/characters/CreatePartnerModal', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    CreatePartnerModal: ({ visible, onNewPartner, onFromExisting }: any) =>
      visible
        ? React.createElement(
            View,
            { testID: 'create-partner-modal' },
            React.createElement(View, {
              testID: 'partner-new',
              onPress: onNewPartner,
              accessibilityRole: 'button',
            }),
            React.createElement(View, {
              testID: 'partner-from-existing',
              onPress: onFromExisting,
              accessibilityRole: 'button',
            }),
          )
        : null,
  };
});

// Card picker: loads profiles from the (mocked) repo when visible and exposes
// one tappable row per profile driving `onSelect` — the routing seam under test.
jest.mock('../../components/characters/AICardPickerModal', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    AICardPickerModal: ({ visible, onSelect }: any) => {
      const [profiles, setProfiles] = React.useState([]);
      React.useEffect(() => {
        if (!visible) return;
        let cancelled = false;
        require('../../services/engine/repositories/characters')
          .getAllCharacterProfiles()
          .then((rows: any[]) => {
            if (!cancelled) setProfiles(rows);
          });
        return () => {
          cancelled = true;
        };
      }, [visible]);
      if (!visible) return null;
      return React.createElement(
        View,
        { testID: 'ai-card-picker-modal' },
        profiles.map((p: any) =>
          React.createElement(View, {
            key: p.id,
            testID: `picker-select-${p.id}`,
            onPress: () => onSelect(p),
            accessibilityRole: 'button',
          }),
        ),
      );
    },
  };
});

// Long-press context menu: expose the "Create persona from this card" action
// (decision 4/7/12 — immediate full-copy → editor) and the "Add to category"
// entry (membership write seam).
jest.mock('../../components/characters/CharacterCardMenuModal', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    CharacterCardMenuModal: ({ visible, onCreatePersonaFromCard, onAddToCategory }: any) =>
      visible
        ? React.createElement(
            View,
            { testID: 'card-menu-modal' },
            React.createElement(View, {
              testID: 'menu-create-persona',
              onPress: () => onCreatePersonaFromCard(),
              accessibilityRole: 'button',
            }),
            React.createElement(View, {
              testID: 'menu-add-to-category',
              onPress: () => onAddToCategory(),
              accessibilityRole: 'button',
            }),
          )
        : null,
  };
});

jest.mock('../../components/themed/ThemedView', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, ThemedView: ({ children, style, ...props }: any) =>
    React.createElement(View, { style, ...props }, children) };
});

jest.mock('../../components/themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, ThemedText: ({ children, style, ...props }: any) =>
    React.createElement(Text, { style, ...props }, children) };
});

jest.mock('../../components/themed/ThemedButton', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({ label, onPress, testID, ...props }: any) =>
      React.createElement(
        View,
        { onPress: () => onPress(), testID, accessibilityRole: 'button', ...props },
        React.createElement(Text, { testID: `${testID}-label` }, label),
      ),
  };
});

jest.mock('../../components/themed/ThemedFab', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, ThemedFab: (props: any) => React.createElement(View, { ...props }) };
});

jest.mock('../../components/themed/ScreenHeader', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ScreenHeader: ({ children, ...props }: any) =>
      React.createElement(View, { testID: 'screen-header-mock', ...props }, children),
  };
});

import {
  getAllCharacterProfiles,
  getCharacterImages,
  getCharacterImagesMetadata,
  getPrimaryImage,
  getDistinctTags,
} from '../../services/engine/repositories/characters';

const mockGetAll = getAllCharacterProfiles as jest.Mock;
const mockGetImages = getCharacterImages as jest.Mock;
const mockGetImagesMetadata = getCharacterImagesMetadata as jest.Mock;
const mockGetPrimaryImage = getPrimaryImage as jest.Mock;
const mockGetDistinctTags = getDistinctTags as jest.Mock;

function makeProfile(id: string, name: string, tags: string[], creator: string): CharacterProfile {
  return {
    id,
    name,
    description: `${name} description`,
    personality: '',
    voice_characteristics: '',
    base_prompt: '',
    scenario: '',
    typing_speed_wpm: 60,
    audio_response_chance_percent: 50,
    vision_config_id: null,
    lifecycle_config: '{}',
    first_mes: '',
    mes_example: '',
    alternate_greetings: '',
    post_history_instructions: '',
    creator_notes: '',
    creator,
    character_version: '1.0',
    nickname: '',
    tags: JSON.stringify(tags),
    group_only_greetings: '',
    extensions: '',
    assets: '',
    card_provenance: '',
    character_book: 'null',
    created_at: new Date(),
    updated_at: new Date(),
    deleted_at: null,
  };
}

const PROFILES = [
  makeProfile('p1', 'Aria', ['fantasy', 'mage'], 'Emberforge'),
  makeProfile('p2', 'Bryn', ['fantasy', 'rogue'], 'Other Co'),
  makeProfile('p3', 'Cara', ['music'], 'Emberforge'),
];

const ALL_TAGS = ['fantasy', 'mage', 'music', 'rogue'];

async function flush() {
  // Drain the full async load chain: loadProfiles has multiple sequential
  // awaits (getAll → filterBlocked → getDistinctTags → image loop) plus the
  // concurrent favorites/categories load — a single tick is not enough.
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function renderScreen(categories: unknown[] = []) {
  mockGetAll.mockResolvedValue(PROFILES);
  mockGetImages.mockResolvedValue([]);
  mockGetImagesMetadata.mockResolvedValue([]);
  mockGetPrimaryImage.mockResolvedValue(null);
  mockGetDistinctTags.mockResolvedValue(ALL_TAGS);
  mockGetCategories.mockResolvedValue(categories);
  // RNTL v14 `render` is async here (React 19) — await it like the existing
  // screen tests do (`await render(...)` in chatDetailScenarioGenerate.test).
  const utils = await render(<CharactersScreen />);
  await flush();
  return utils;
}

type RenderUtils = Awaited<ReturnType<typeof render>>;

function cardIds(utils: RenderUtils): string[] {
  return utils
    .getAllByTestId(/^card-/)
    .map(node => node.props.testID as string)
    .sort();
}

describe('CharactersScreen — tag filtering (4-3)', () => {
  it('renders the collapsible Filter panel collapsed by default, expanded with top suggestions', async () => {
    const utils = await renderScreen();

    expect(utils.getByTestId('tag-filter-row')).toBeTruthy();
    expect(utils.getByTestId('tag-filter-toggle')).toBeTruthy();
    expect(utils.getByText('filterPanelTitle')).toBeTruthy();
    // Collapsed: no suggestion chips mounted yet.
    expect(utils.queryByTestId('filter-tag-fantasy')).toBeNull();

    await user.press(utils.getByTestId('tag-filter-toggle'));
    expect(utils.getByTestId('filter-tag-fantasy')).toBeTruthy();
    expect(utils.getByTestId('filter-tag-music')).toBeTruthy();
    expect(utils.getByTestId('tag-filter-show-all')).toBeTruthy();
    expect(cardIds(utils)).toEqual(['card-p1', 'card-p2', 'card-p3']);
  });

  it('filters by multi-select OR: any tag in the selected set matches', async () => {
    const utils = await renderScreen();
    await user.press(utils.getByTestId('tag-filter-toggle'));

    // Select "fantasy" → Aria + Bryn (both fantasy), Cara hidden.
    await user.press(utils.getByTestId('filter-tag-fantasy'));
    expect(cardIds(utils)).toEqual(['card-p1', 'card-p2']);
    expect(utils.queryByTestId('card-p3')).toBeNull();

    // Add "music" → Cara matches too (OR), all three visible again.
    await user.press(utils.getByTestId('filter-tag-music'));
    expect(cardIds(utils)).toEqual(['card-p1', 'card-p2', 'card-p3']);
  });

  it('narrows the tag filter when a selected tag is de-selected', async () => {
    const utils = await renderScreen();
    await user.press(utils.getByTestId('tag-filter-toggle'));

    // Select "fantasy" AND "music" → OR: all three match.
    await user.press(utils.getByTestId('filter-tag-fantasy'));
    await user.press(utils.getByTestId('filter-tag-music'));
    expect(cardIds(utils)).toEqual(['card-p1', 'card-p2', 'card-p3']);

    // De-select "music" → only fantasy-tagged profiles remain (p1 + p2).
    await user.press(utils.getByTestId('filter-tag-selected-music'));
    expect(cardIds(utils)).toEqual(['card-p1', 'card-p2']);
  });
});

describe('CharactersScreen — creator filtering (4-3)', () => {
  it('tapping a card creator filters the list to that creator', async () => {
    const utils = await renderScreen();

    await user.press(utils.getByTestId('creator-attribution-p1')); // Emberforge

    expect(utils.getByText('filterByCreator')).toBeTruthy();
    expect(cardIds(utils)).toEqual(['card-p1', 'card-p3']);
    expect(utils.queryByTestId('card-p2')).toBeNull();
  });

  it('clear filters restores the full list (creator + tags)', async () => {
    const utils = await renderScreen();

    await user.press(utils.getByTestId('creator-attribution-p1')); // Emberforge
    expect(cardIds(utils)).toEqual(['card-p1', 'card-p3']);

    await user.press(utils.getByTestId('tag-filter-toggle'));
    await user.press(utils.getByTestId('filter-tag-fantasy')); // + fantasy
    expect(cardIds(utils)).toEqual(['card-p1']);

    // "Clear filters" lives inside the banner, which animates in (opacity 0
    // until the timing runs) — userEvent skips hidden elements, so use
    // fireEvent here (it dispatches regardless of visibility).
    await fireEvent.press(utils.getByTestId('clear-filters'));
    expect(cardIds(utils)).toEqual(['card-p1', 'card-p2', 'card-p3']);
  });
});

describe('CharactersScreen — synced category filtering (engine step 5)', () => {
  const syncedCategory = (
    id: string,
    name: string,
    profileIds: string[],
  ) => ({
    id,
    name,
    sort_order: 0,
    created_at: new Date(0),
    updated_at: new Date(0),
    member_count: profileIds.length,
    profile_ids: profileIds,
  });

  async function selectCategory(utils: RenderUtils, categoryId: string) {
    await user.press(utils.getByTestId('category-filter-dropdown'));
    await user.press(utils.getByTestId(`category-option-${categoryId}`));
  }

  it('filters by membership ROWS (not by profile tags)', async () => {
    // "Heroes" contains p1 + p3 — neither carries a "heroes" tag.
    const utils = await renderScreen([
      syncedCategory('cat-heroes', 'Heroes', ['p1', 'p3']),
    ]);

    await selectCategory(utils, 'cat-heroes');

    expect(cardIds(utils)).toEqual(['card-p1', 'card-p3']);
    expect(utils.queryByTestId('card-p2')).toBeNull();
  });

  it('a tag matching a category NAME does not grant membership', async () => {
    // p1/p2 carry the "fantasy" TAG, but the "Fantasy" CATEGORY has no
    // membership rows — tags are no longer the category source.
    const utils = await renderScreen([syncedCategory('cat-fantasy', 'Fantasy', [])]);

    await selectCategory(utils, 'cat-fantasy');

    expect(utils.queryAllByTestId(/^card-/)).toHaveLength(0);
    expect(utils.getByText('categoryEmptyTitle')).toBeTruthy();
  });

  it('"Add to category" toggles a membership row through the service', async () => {
    mockSetProfileMembership.mockResolvedValue(undefined);
    const utils = await renderScreen([syncedCategory('cat-heroes', 'Heroes', [])]);

    await user.press(utils.getByTestId('longpress-p1'));
    await user.press(utils.getByTestId('menu-add-to-category'));
    await user.press(utils.getByTestId('category-toggle-cat-heroes'));

    expect(mockSetProfileMembership).toHaveBeenCalledWith('cat-heroes', 'p1', true);
    // The profile's legacy tags are untouched by a category change — the screen
    // never writes profiles for a category operation.
    const profile = PROFILES.find(p => p.id === 'p1')!;
    expect(JSON.parse(profile.tags ?? '[]')).toEqual(['fantasy', 'mage']);
  });
});

describe('CharactersScreen — reduced motion (4-3)', () => {
  afterEach(() => {
    mockReduceMotion = false;
  });

  it('animates the active-filter banner when reduced motion is off', async () => {
    mockReduceMotion = false;
    const utils = await renderScreen();

    await user.press(utils.getByTestId('creator-attribution-p1'));
    expect(utils.getByTestId('active-filter-banner-animated')).toBeTruthy();
    expect(utils.queryByTestId('active-filter-banner-static')).toBeNull();
  });

  it('renders the banner statically when reduced motion is on', async () => {
    mockReduceMotion = true;
    const utils = await renderScreen();

    await user.press(utils.getByTestId('creator-attribution-p1'));
    expect(utils.getByTestId('active-filter-banner-static')).toBeTruthy();
    expect(utils.queryByTestId('active-filter-banner-animated')).toBeNull();
  });
});

describe('CharactersScreen — avatar hydration (contract 1.8.0)', () => {
  it('uses the metadata list + thumbnail primary (no gallery blob reads)', async () => {
    const image = (over: Record<string, unknown>) => ({
      id: 'i1',
      character_profile_id: 'p1',
      image_data: '',
      mime_type: 'image/gif',
      description: 'avatar',
      is_primary: true,
      has_thumbnail: true,
      display_order: 0,
      vl_model: '',
      vl_model_interpretation: '',
      created_at: new Date(),
      updated_at: new Date(),
      deleted_at: null,
      ...over,
    });

    mockGetAll.mockResolvedValue([PROFILES[0]]);
    mockGetImagesMetadata.mockResolvedValue([
      image({ id: 'i1' }),
      image({ id: 'i2', is_primary: false, display_order: 1 }),
    ]);
    // Thumbnail bytes: a GIF original comes back as JPEG — the data URL must
    // carry the thumbnail mime.
    mockGetPrimaryImage.mockResolvedValue(
      image({ image_data: 'AQID', mime_type: 'image/jpeg' }),
    );

    const utils = await renderScreen();

    expect(utils.getByTestId('card-p1')).toBeTruthy();
    expect(mockGetImagesMetadata).toHaveBeenCalledWith('p1');
    expect(mockGetPrimaryImage).toHaveBeenCalledWith('p1');
    expect(mockGetImages).not.toHaveBeenCalled();
  });
});

describe('CharactersScreen — create persona from card (decision 4/7/12)', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
    const { createUserPersonaFromCard } =
      require('../../services/engine/repositories/userEntities');
    (createUserPersonaFromCard as jest.Mock).mockResolvedValue({
      id: 'Aria 2',
      name: 'Aria 2',
      description: 'Aria description',
      personality: 'Aria personality',
      avatarUri: null,
    });
  });

  it('immediately full-copies the card and opens the persona editor on the new persona', async () => {
    const { createUserPersonaFromCard } =
      require('../../services/engine/repositories/userEntities');
    const utils = await renderScreen();

    // Long-press a card → context menu.
    await fireEvent.press(utils.getByTestId('longpress-p1'));
    expect(utils.getByTestId('card-menu-modal')).toBeTruthy();

    // "Create persona from this card" → immediate full copy + editor opens.
    await fireEvent.press(utils.getByTestId('menu-create-persona'));
    await flush();

    expect(createUserPersonaFromCard).toHaveBeenCalledWith('p1');
    expect(mockNavigate).toHaveBeenCalledWith('PersonaEdit', { entityId: 'Aria 2' });
    // The editor opens on the NEW persona (id) — the identity-only prefill
    // path is retired.
    expect(mockNavigate).not.toHaveBeenCalledWith(
      'PersonaEdit',
      expect.objectContaining({ prefill: expect.anything() }),
    );
  });
});

describe('CharactersScreen — new-partner picker routing (live link)', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
  });

  it('routes "From an Existing One" to the LIVE-LINK param (prefillProfileId, no fork)', async () => {
    const utils = await renderScreen();

    // FAB → "From an Existing One" → card picker opens.
    await fireEvent.press(utils.getByTestId('add-ai-partner'));
    await fireEvent.press(utils.getByTestId('partner-from-existing'));
    expect(utils.getByTestId('ai-card-picker-modal')).toBeTruthy();

    // Pick a card → CreateAI with the LIVE-LINK param (the new AI entity
    // references the SAME character profile — the fork param is retired).
    await fireEvent.press(utils.getByTestId('picker-select-p1'));
    await flush();

    expect(mockNavigate).toHaveBeenCalledWith('CreateAI', {
      prefillProfileId: 'p1',
    });
    expect(mockNavigate).not.toHaveBeenCalledWith(
      'CreateAI',
      expect.objectContaining({ duplicateProfileId: expect.anything() }),
    );
  });

  it('routes "New partner" to a bare CreateAI (fresh-profile mode unchanged)', async () => {
    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('add-ai-partner'));
    await fireEvent.press(utils.getByTestId('partner-new'));

    expect(mockNavigate).toHaveBeenCalledWith('CreateAI', {});
    expect(mockNavigate).not.toHaveBeenCalledWith(
      'CreateAI',
      expect.objectContaining({
        prefillProfileId: expect.anything(),
        duplicateProfileId: expect.anything(),
      }),
    );
  });
});

describe('CharactersScreen — reserved-name card flow (D33 / review-5 UX pin)', () => {
  it('a card whose name is reserved shows the dedicated alert — never the generic chatOpenFailed', async () => {
    const { openCharacterChat } = require('../../services/CharacterChatService');
    const { ReservedEntityNameError } = require('../../services/engine/repositories/entities');
    (openCharacterChat as jest.Mock).mockRejectedValue(
      new ReservedEntityNameError('user'),
    );

    const utils = await renderScreen();

    await fireEvent.press(utils.getByTestId('chat-p1'));
    await flush();

    expect(openCharacterChat).toHaveBeenCalledTimes(1);
    expect(mockShowAlert).toHaveBeenCalledTimes(1);
    expect(mockShowAlert).toHaveBeenCalledWith('common:error', 'chatOpenReservedName');
    expect(mockShowAlert).not.toHaveBeenCalledWith('common:error', 'chatOpenFailed');
  });
});

describe('CharactersScreen — generic error Copy diagnostics', () => {
  it('offers a Copy diagnostics action that copies the report and toasts', async () => {
    const Clipboard = require('@react-native-clipboard/clipboard');
    const { openCharacterChat } = require('../../services/CharacterChatService');
    (openCharacterChat as jest.Mock).mockRejectedValue(new Error('generic failure'));
    mockShowAlert.mockClear();
    mockShowToast.mockClear();
    (Clipboard.setString as jest.Mock).mockClear();

    const utils = await renderScreen();
    await fireEvent.press(utils.getByTestId('chat-p1'));
    await flush();

    expect(mockShowAlert).toHaveBeenCalledTimes(1);
    const buttons = mockShowAlert.mock.calls[0][2];
    const copyButton = buttons.find((b: any) => b.text === 'common:copyDiagnostics');
    expect(copyButton).toBeTruthy();

    copyButton.onPress();
    await flush();

    expect(Clipboard.setString).toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith('common:diagnosticsCopied');
  });
});

// Task 3-4: the `sync:data-applied` reload triggers are gone with the sync
// stack (the engine management API is the data layer; the screen re-reads on
// focus).
