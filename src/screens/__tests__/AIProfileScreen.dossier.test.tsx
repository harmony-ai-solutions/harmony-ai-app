/**
 * AIProfileScreen — Direction B (Dossier / Collectible) layout tests.
 *
 * Pins: framed portrait card + name plate + label chips, sticky quick-jump
 * strip (About · Gallery · Forks · Details), Bio panel with the shared
 * CharacterDescription (clamp → Read more / Show less, paragraph restoration,
 * meta), gallery / forks / details / owner-tools cards, bottom dock
 * (Chat pill + Favorite / Save) and the owner pencil in the header — plus the
 * empty-description owner/visitor edge cases.
 */

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AIProfileScreen } from '../AIProfileScreen';
import { jumpScrollTarget } from '../../components/characters/ProfileDossierParts';

const mockNavigate = jest.fn();

const THEME = {
  colors: {
    accent: {
      primary: '#b84fd0',
      secondary: '#4a5fcf',
      primaryHover: '#cf6be5',
      secondaryHover: '#6b7de8',
    },
    background: { base: '#0b0f19', surface: '#0f1525', elevated: '#151d30', hover: '#1e2842' },
    border: { default: '#2e2355', focus: '#b84fd0', hover: '#3e2a6b', accent: '#b84fd0' },
    text: { primary: '#f0edf6', secondary: '#d2cde3', muted: '#9692b0', disabled: '#6b6780' },
    status: { error: '#ef5350', success: '#4caf82', warning: '#f0a23b', info: '#4d9bf0' },
    gradients: { primary: '', secondary: '', surface: '' },
    glass: {
      cardOpacity: 0.48,
      glowOpacity: 0.25,
      glowRadius: 24,
      borderGradientStart: 'rgba(255,255,255,0.45)',
      borderGradientEnd: 'rgba(184,79,208,0.30)',
    },
    typography: { headerOpacity: 1, subtextOpacity: 0.7, captionOpacity: 0.5 },
  },
} as any;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: any) => {
      const k = key.includes(':') ? key.split(':').slice(1).join(':') : key;
      switch (k) {
        case 'paragraphsMeta':
          return `${opts.count} paragraphs · ${opts.minutes} min read`;
        case 'paragraphCount':
          return `${opts.count} paragraphs`;
        case 'readMoreAbout':
          return `Read more about ${opts.name}`;
        case 'showLessAbout':
          return `Show less about ${opts.name}`;
        case 'imagesCount':
          return `${opts.count} images`;
        case 'forksCount':
          return `${opts.count} forks`;
        case 'aiCreatorBadge':
          return `Created by ${opts.name}`;
        default:
          return k;
      }
    },
  }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn(), setParams: jest.fn() }),
    useRoute: () => ({ params: { profileId: 'p1' } }),
    useFocusEffect: (cb: () => void) => {
      React.useEffect(cb, [cb]);
    },
  };
});

jest.mock('../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({ theme: THEME }),
}));
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', display_name: 'Me' } }),
}));
jest.mock('../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));
jest.mock('../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: jest.fn() }),
}));
jest.mock('../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));
jest.mock('../../utils/haptics', () => ({ hapticLightPress: jest.fn() }));

jest.mock('../../services/social/SocialService', () => ({
  getSavedCharacterEntries: jest.fn(async () => []),
  isCharacterLiked: jest.fn(async () => false),
  getCharacterLikesCount: jest.fn(async () => 128),
  getCharacterCreator: jest.fn(async () => ({
    creatorUserId: 'u-creator',
    creatorDisplayName: 'Aria',
    creatorAvatarUrl: null,
  })),
  isCharacterCreator: jest.fn(async () => true),
  isFollowing: jest.fn(async () => false),
  getImageLikesCount: jest.fn(async () => 0),
  getImageComments: jest.fn(async () => []),
}));
jest.mock('../../services/CharacterChatService', () => ({
  openCharacterChat: jest.fn(),
}));
jest.mock('../../services/marketplace/MarketplaceService', () => ({
  getListingForProfile: jest.fn(async () => null),
  isChatLocked: jest.fn(async () => false),
}));
jest.mock('../../services/ChatBackgroundService', () => ({
  __esModule: true,
  default: {
    getChatBackgroundRecord: jest.fn(async () => ({ ref: null, dim: 40, transparency: 100 })),
    setChatBackgroundProfile: jest.fn(),
    clearChatBackground: jest.fn(),
  },
}));

jest.mock('../../database/repositories', () => ({
  getAICharacterProfile: jest.fn(),
  getCharacterImagesMetadata: jest.fn(),
  getPrimaryImage: jest.fn(async () => null),
  getSiblingCharacterProfiles: jest.fn(async () => []),
  getCharacterStats: jest.fn(async () => ({ likes: 0, chats: 42 })),
  getCachedImageBytes: jest.fn(async () => ({ data: 'IMG', contentType: 'image/jpeg' })),
  imageToDataURL: jest.fn(() => null),
  shouldUseThumbnail: jest.fn(() => false),
  duplicateAIPartner: jest.fn(),
  getEntityByCharacterProfileId: jest.fn(async () => ({ id: 'ent-1', is_disabled: 0, is_muted: 0 })),
  setEntityDisabled: jest.fn(),
  setEntityMuted: jest.fn(),
  createUserPersonaFromCard: jest.fn(),
  ReservedEntityNameError: class ReservedEntityNameError extends Error {},
}));

jest.mock('../../components/modals/ImageViewerModal', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ImageViewerModal: ({ visible }: any) =>
      visible ? React.createElement(View, { testID: 'image-viewer-mock' }) : null,
  };
});

const {
  getAICharacterProfile,
  getCharacterImagesMetadata,
  getSiblingCharacterProfiles,
} = require('../../database/repositories');
const SocialService = require('../../services/social/SocialService');

const LONG_DESCRIPTION = [
  "Draconia Malfoy is Lucius and Narcissa Malfoy's only child, born 5 June 1980 and raised at Malfoy Manor in Wiltshire. She grew up with money, servants, old names, and the quiet assumption that a Malfoy should enter any room already knowing where she belongs in it.",
  'She is pale and sharp-featured, with green eyes and platinum-blonde hair that is carefully kept and grows long through adolescence, usually parted or swept away from her face. Her clothes are immaculate without looking fussy.',
  'Harry became the great irritation of her school life almost immediately. He was famous without trying, unimpressed by money, and repeatedly interfered with things she wanted.',
  'What she feels about Harry is not a secret she keeps well so much as a secret she keeps loudly. She will insult him, correct him, follow him through corridors and rearrange an afternoon around the chance of meeting him.',
].join('\n\n');

const SHORT_DESCRIPTION =
  'A soft-spoken archivist who remembers every book he has ever touched.';

const baseProfile = {
  id: 'p1',
  name: 'Draconia Malfoy',
  description: LONG_DESCRIPTION,
  personality: '',
  voice_characteristics: '',
  base_prompt: '',
  scenario: '',
  typing_speed_wpm: 0,
  audio_response_chance_percent: 0,
  vision_config_id: null,
  lifecycle_config: '{}',
  creator: 'Aria',
  character_version: '1',
  tags: JSON.stringify([
    'Enemies to Lovers',
    'Female Draco',
    'Harry Potter',
    'Hogwarts',
    'Rivalry',
    'Slytherin',
  ]),
  created_at: new Date(),
  updated_at: new Date(),
  deleted_at: null,
};

const galleryImage = {
  id: 'i1',
  character_profile_id: 'p1',
  image_data: '',
  mime_type: 'image/jpeg',
  description: '',
  is_primary: true,
  display_order: 0,
  vl_model: '',
  vl_model_interpretation: '',
  created_at: new Date('2026-10-12T09:00:00Z'),
  updated_at: new Date('2026-10-12T09:00:00Z'),
  deleted_at: null,
};

async function renderProfile() {
  const utils = await render(<AIProfileScreen />);
  await waitFor(() => expect(getCharacterImagesMetadata).toHaveBeenCalled());
  await act(async () => {
    await Promise.resolve();
  });
  return utils;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockNavigate.mockReset();
  (getAICharacterProfile as jest.Mock).mockResolvedValue(baseProfile);
  (getCharacterImagesMetadata as jest.Mock).mockResolvedValue([galleryImage]);
  (getSiblingCharacterProfiles as jest.Mock).mockResolvedValue([
    { ...baseProfile, id: 'p2', name: 'Draconia Malfoy 2' },
  ]);
  SocialService.isCharacterCreator.mockResolvedValue(true);
  SocialService.getCharacterLikesCount.mockResolvedValue(128);
});

describe('AIProfileScreen — Direction B dossier layout', () => {
  it('renders the framed portrait card, label chips, quick-jump, bio panel, cards and dock', async () => {
    const utils = await renderProfile();

    // Header: back + "Character" + owner pencil
    expect(utils.getByText('characterTitle')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-edit-button')).toBeTruthy();

    // Framed portrait card + overlapping name plate + tagline
    expect(utils.getByTestId('ai-profile-avatar')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-name').props.children).toBe(
      'Draconia Malfoy',
    );
    expect(utils.getByTestId('ai-profile-tagline').props.children).toBe(
      "Lucius and Narcissa Malfoy's only child, born 5 June 1980 and raised at Malfoy Manor in Wiltshire.",
    );

    // Label tag chips (all 6 fit under max=6, no +N)
    expect(utils.getByTestId('ai-profile-tags')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-tag-0')).toBeTruthy();
    expect(utils.queryByTestId('ai-profile-tag-more')).toBeNull();

    // Sticky quick-jump strip: About · Gallery · Forks · Details
    expect(utils.getByTestId('profile-jump-strip')).toBeTruthy();
    expect(utils.getByTestId('profile-jump-about')).toBeTruthy();
    expect(utils.getByTestId('profile-jump-gallery')).toBeTruthy();
    expect(utils.getByTestId('profile-jump-forks')).toBeTruthy();
    expect(utils.getByTestId('profile-jump-details')).toBeTruthy();

    // Bio panel + shared description (clamped + Read more, meta)
    expect(utils.getByTestId('ai-profile-bio-panel')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-bio-paragraph-0')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-bio-toggle')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-bio-toggle').props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: false }),
    );
    expect(utils.getByTestId('ai-profile-bio-meta').props.children).toBe(
      '4 paragraphs · 1 min read',
    );

    // Gallery / Forks / Details / Owner tools cards
    expect(utils.getByTestId('ai-profile-gallery-section')).toBeTruthy();
    expect(utils.getByTestId('ai-image-tile-i1')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-forks-section')).toBeTruthy();
    expect(utils.getByTestId('ai-copy-row')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-details-section')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-creator-badge')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-follow-button')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-tools-section')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-edit-tool')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-duplicate-button')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-disable-button')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-mute-button')).toBeTruthy();

    // Bottom dock
    expect(utils.getByTestId('ai-profile-chat-button')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-like-button')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-save-button')).toBeTruthy();
  });

  it('expands the bio with Read more and collapses with Show less', async () => {
    const utils = await renderProfile();
    await fireEvent.press(utils.getByTestId('ai-profile-bio-toggle'));
    expect(utils.getByTestId('ai-profile-bio-toggle').props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: true }),
    );
    expect(utils.getByText('showLess')).toBeTruthy();
    expect(utils.queryByTestId('ai-profile-bio-fade')).toBeNull();

    await fireEvent.press(utils.getByTestId('ai-profile-bio-toggle'));
    expect(utils.getByTestId('ai-profile-bio-toggle').props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: false }),
    );
  });

  it('quick-jump pill becomes active and scrolling targets the measured section offset', async () => {
    const utils = await renderProfile();
    expect(jumpScrollTarget(900, 44)).toBe(852);
    expect(jumpScrollTarget(undefined, 44)).toBeNull();

    const detailsSection = utils.getByTestId('ai-profile-details-section');
    await fireEvent(detailsSection, 'layout', {
      nativeEvent: { layout: { y: 1200, height: 200, width: 360, x: 0 } },
    });
    const gallerySection = utils.getByTestId('ai-profile-gallery-section');
    await fireEvent(gallerySection, 'layout', {
      nativeEvent: { layout: { y: 700, height: 200, width: 360, x: 0 } },
    });

    // Tap Gallery → its pill is the selected one (no scroll-spy).
    await fireEvent.press(utils.getByTestId('profile-jump-gallery'));
    expect(utils.getByTestId('profile-jump-gallery').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );
    expect(utils.getByTestId('profile-jump-about').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: false }),
    );

    await fireEvent.press(utils.getByTestId('profile-jump-details'));
    expect(utils.getByTestId('profile-jump-details').props.accessibilityState).toEqual(
      expect.objectContaining({ selected: true }),
    );
  });

  it('owner with an empty description sees "Add a description" inside the Bio panel', async () => {
    (getAICharacterProfile as jest.Mock).mockResolvedValue({
      ...baseProfile,
      description: '',
      tags: '',
    });
    const utils = await renderProfile();
    expect(utils.getByTestId('ai-profile-bio-panel')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-add-description')).toBeTruthy();
    expect(utils.queryByTestId('ai-profile-bio-toggle')).toBeNull();
    expect(utils.queryByTestId('ai-profile-tags')).toBeNull();
    expect(utils.getByTestId('profile-jump-about')).toBeTruthy();
  });

  it('visitor with an empty description sees no Bio section and no About pill', async () => {
    SocialService.isCharacterCreator.mockResolvedValue(false);
    (getAICharacterProfile as jest.Mock).mockResolvedValue({
      ...baseProfile,
      description: '',
      tags: '',
    });
    const utils = await renderProfile();
    expect(utils.queryByTestId('ai-profile-bio-panel')).toBeNull();
    expect(utils.queryByTestId('ai-profile-add-description')).toBeNull();
    expect(utils.queryByTestId('profile-jump-about')).toBeNull();
    expect(utils.queryByTestId('ai-profile-edit-button')).toBeNull();
    expect(utils.getByTestId('profile-jump-gallery')).toBeTruthy();
  });

  it('hidden Lore section: no Lore card and a 4-item jump strip (About · Gallery · Forks · Details)', async () => {
    const utils = await renderProfile();
    expect(utils.queryByTestId('ai-profile-lore-section')).toBeNull();
    expect(utils.queryByTestId('profile-jump-lore')).toBeNull();
    const jumpKeys = utils
      .getAllByTestId(/^profile-jump-(about|gallery|lore|forks|details)$/)
      .map(node => node.props.testID);
    expect(jumpKeys).toEqual([
      'profile-jump-about',
      'profile-jump-gallery',
      'profile-jump-forks',
      'profile-jump-details',
    ]);
    // Scenario / Creator's notes are absent when the profile has no content there.
    expect(utils.queryByTestId('ai-profile-scenario-section')).toBeNull();
    expect(utils.queryByTestId('ai-profile-creator-notes-section')).toBeNull();
  });

  it('renders 3 lore entries (title/keys, enabled marker, clamped body + Read more) and the Lore jump pill', async () => {
    const LONG_LORE =
      'The Malfoy family has held a seat of quiet influence in wizarding Britain for centuries. ' +
      'Their estate at Wiltshire is warded against intruders, their library is older than the Ministry, ' +
      'and every portrait in the east wing has an opinion about how the house should be run. ' +
      'Draconia learned to read in that library before she learned to walk, and she remembers every book.';
    const loreProfile = {
      ...baseProfile,
      character_book: JSON.stringify({
        name: 'Malfoy Lore',
        entries: [
          {
            name: 'Hogwarts',
            keys: ['school', 'castle'],
            content: LONG_LORE,
            enabled: true,
          },
          {
            keys: ['Malfoy Manor', 'Wiltshire'],
            content: 'A cold, gleaming estate.',
            enabled: false,
          },
          {
            name: '',
            comment: '',
            keys: [],
            content: 'Library rules: silence, gloves, no ink on the manuscripts.',
            enabled: true,
          },
        ],
        extensions: {},
      }),
    };
    (getAICharacterProfile as jest.Mock).mockResolvedValue(loreProfile);
    const utils = await renderProfile();

    expect(utils.getByTestId('ai-profile-lore-section')).toBeTruthy();
    expect(utils.getByTestId('profile-jump-lore')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-lore-entry-0')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-lore-entry-1')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-lore-entry-2')).toBeTruthy();

    // Titles: explicit name; keys when no name; content fallback when empty.
    expect(utils.getByTestId('ai-profile-lore-entry-title-0').props.children).toBe(
      'Hogwarts',
    );
    expect(utils.getByTestId('ai-profile-lore-entry-title-1').props.children).toBe(
      'Malfoy Manor · Wiltshire',
    );
    // Empty name/comment/keys falls back to the first words of the content.
    expect(utils.getByTestId('ai-profile-lore-entry-title-2').props.children).toBe(
      'Library rules: silence, gloves, no ink…',
    );

    // Key chips + enabled / disabled markers.
    expect(utils.getByTestId('ai-profile-lore-keys-0')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-lore-key-0-0')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-lore-status-0')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-lore-status-1')).toBeTruthy();

    // Long entry uses CharacterDescription with Read more; short one does not.
    expect(utils.getByTestId('ai-profile-lore-0-toggle')).toBeTruthy();
    expect(utils.queryByTestId('ai-profile-lore-1-toggle')).toBeNull();
    await fireEvent.press(utils.getByTestId('ai-profile-lore-0-toggle'));
    expect(utils.getByTestId('ai-profile-lore-0-toggle').props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: true }),
    );
  });

  it('owner sees the Lore Edit shortcut and it deep-links the editor at the Lorebook section', async () => {
    (getAICharacterProfile as jest.Mock).mockResolvedValue({
      ...baseProfile,
      character_book: JSON.stringify({
        entries: [{ keys: ['k'], content: 'Some lore', enabled: true }],
      }),
    });
    const utils = await renderProfile();
    const editShortcut = utils.getByTestId('ai-profile-lore-edit');
    expect(editShortcut).toBeTruthy();
    await fireEvent.press(editShortcut);
    expect(mockNavigate).toHaveBeenCalledWith('CreateAI', {
      editProfileId: 'p1',
      initialSection: 'lorebook',
    });
  });

  it('non-owner sees the Lore section without the Edit shortcut', async () => {
    SocialService.isCharacterCreator.mockResolvedValue(false);
    (getAICharacterProfile as jest.Mock).mockResolvedValue({
      ...baseProfile,
      character_book: JSON.stringify({
        entries: [{ keys: ['k'], content: 'Some lore', enabled: true }],
      }),
    });
    const utils = await renderProfile();
    expect(utils.getByTestId('ai-profile-lore-section')).toBeTruthy();
    expect(utils.queryByTestId('ai-profile-lore-edit')).toBeNull();
  });

  it('shows Scenario and Creator\'s notes cards when present', async () => {
    (getAICharacterProfile as jest.Mock).mockResolvedValue({
      ...baseProfile,
      scenario:
        'September 1995. The Hogwarts Express leaves King\'s Cross at eleven sharp, and the corridors are already talking about the new Defence Against the Dark Arts teacher.',
      creator_notes: 'A slow-burn rivals story. Play Draconia as guarded but curious.',
    });
    const utils = await renderProfile();
    expect(utils.getByTestId('ai-profile-scenario-section')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-scenario-paragraph-0')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-creator-notes-section')).toBeTruthy();
    expect(utils.getByTestId('ai-profile-creator-notes-paragraph-0')).toBeTruthy();
  });

  it('very short description renders without Read more or fade', async () => {
    (getAICharacterProfile as jest.Mock).mockResolvedValue({
      ...baseProfile,
      description: SHORT_DESCRIPTION,
    });
    const utils = await renderProfile();
    expect(utils.getByTestId('ai-profile-bio-paragraph-0')).toBeTruthy();
    expect(utils.queryByTestId('ai-profile-bio-toggle')).toBeNull();
    expect(utils.queryByTestId('ai-profile-bio-fade')).toBeNull();
    expect(utils.queryByTestId('ai-profile-bio-meta')).toBeNull();
    expect(utils.queryByTestId('ai-profile-tagline')).toBeNull(); // ≤ 90 chars
  });
});
