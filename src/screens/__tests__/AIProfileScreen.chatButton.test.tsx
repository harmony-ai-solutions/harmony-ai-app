/**
 * AIProfileScreen — the primary chat button has exactly ONE state.
 *
 * REGRESSION (owner-reported): the button used to branch on `listing` and
 * render a padlock (`lock-clock`) plus a "Chat · N Bits" price label. That
 * branch was unreachable by construction:
 *
 *   • This screen only ever opens for a character profile ON THIS DEVICE
 *     (the engine profile list, a saved local profile, or a chat's partner).
 *   • `getListingForProfile` is CREATOR-SCOPED server-side
 *     (`WHERE creator_user_id = ? AND source_profile_id = ?`), so a resolved
 *     listing always belongs to the viewer.
 *
 * Therefore a creator opening their OWN published character saw a padlock and
 * a price on content they wrote — the actual user-facing bug. The only correct
 * rendering is the normal Chat button.
 */

import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { AIProfileScreen } from '../AIProfileScreen';
import { getListingForProfile } from '../../services/marketplace/MarketplaceService';
import { getEntityByCharacterProfileId } from '../../database/repositories';

const THEME = {
  colors: {
    accent: {
      primary: '#b84fd0',
      secondary: '#4a5fcf',
      primaryHover: '#a13fbb',
      secondaryHover: '#3d4fb0',
    },
    background: { base: '#0b0f19', surface: '#0f1525', elevated: '#151d30', hover: '#1a2138' },
    border: { default: '#2a3350', focus: '#b84fd0', hover: '#3a4568', accent: '#b84fd0' },
    text: { primary: '#f0edf6', secondary: '#c9c5da', muted: '#9692b0', disabled: '#555' },
    status: { error: '#ef4444', success: '#22c55e', warning: '#f59e0b', info: '#3b82f6' },
    gradients: { primary: '', secondary: '', surface: '' },
    glass: {
      cardOpacity: 0.5,
      glowOpacity: 0.08,
      glowRadius: 14,
      borderGradientStart: 'rgba(255,255,255,0.4)',
      borderGradientEnd: 'rgba(184,79,208,0.4)',
    },
    typography: { headerOpacity: 1, subtextOpacity: 0.7, captionOpacity: 0.5 },
  },
} as any;

/**
 * `t` echoes the key so a missing/extra label is observable, and serialises
 * interpolation options so a PRICE label cannot hide behind a matching key.
 */
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}|${JSON.stringify(opts)}` : key,
  }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
    useRoute: () => ({ params: { profileId: 'p1' } }),
    useFocusEffect: (cb: () => void) => {
      React.useEffect(cb, [cb]);
    },
  };
});

// LinearGradient → plain View so the button's children are queryable.
jest.mock('react-native-linear-gradient', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, style, ...props }: any) =>
    React.createElement(View, { style, ...props }, children);
});

// The icon NAME is rendered as text, which is how the padlock is detected.
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return ({ name, ...props }: any) => React.createElement(Text, { ...props }, name);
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
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../../utils/haptics', () => ({
  hapticLightPress: jest.fn(),
}));

jest.mock('../../services/social/SocialService', () => ({
  getSavedCharacterEntries: jest.fn(async () => []),
  isCharacterLiked: jest.fn(async () => false),
  getCharacterLikesCount: jest.fn(async () => 0),
  getCharacterCreator: jest.fn(async () => null),
  isCharacterCreator: jest.fn(async () => true),
  isFollowing: jest.fn(async () => false),
  getImageLikesCount: jest.fn(async () => 0),
  getImageComments: jest.fn(async () => []),
  toggleCharacterLike: jest.fn(),
  toggleCharacterSave: jest.fn(),
}));

jest.mock('../../services/CharacterChatService', () => ({
  openCharacterChat: jest.fn(),
}));

// Both seam functions are overridable per test; the default is "no listing".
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
  getCharacterImagesMetadata: jest.fn(async () => []),
  getPrimaryImage: jest.fn(async () => null),
  getSiblingCharacterProfiles: jest.fn(async () => []),
  getCharacterStats: jest.fn(async () => ({ likes: 0, chats: 0 })),
  getCachedImageBytes: jest.fn(async () => null),
  imageToDataURL: jest.fn(() => null),
  shouldUseThumbnail: jest.fn(() => false),
  duplicateAIPartner: jest.fn(),
  getEntityByCharacterProfileId: jest.fn(),
  setEntityDisabled: jest.fn(),
  setEntityMuted: jest.fn(),
  createUserPersonaFromCard: jest.fn(),
  ReservedEntityNameError: class ReservedEntityNameError extends Error {},
}));

jest.mock('../../components/modals/ImageViewerModal', () => ({
  __esModule: true,
  ImageViewerModal: () => null,
}));

const { getAICharacterProfile } = require('../../database/repositories');
const mockGetAICharacterProfile = getAICharacterProfile as jest.Mock;
const mockGetListingForProfile = getListingForProfile as jest.Mock;
const mockGetEntity = getEntityByCharacterProfileId as jest.Mock;

const profile = {
  id: 'p1',
  name: 'Iris',
  description: '',
  personality: '',
  scenario: '',
  first_mes: '',
  mes_example: '',
  alternate_greetings: '',
  post_history_instructions: '',
  creator_notes: '',
  creator: '',
  character_version: '',
  nickname: '',
  tags: '',
  group_only_greetings: '',
  extensions: '',
  assets: '',
  card_provenance: '',
  character_book: '',
  voice_characteristics: '',
  base_prompt: '',
  typing_speed_wpm: 0,
  audio_response_chance_percent: 0,
  vision_config_id: null,
  lifecycle_config: '{}',
  is_favorite: 0,
  created_at: new Date(),
  updated_at: new Date(),
  deleted_at: null,
};

/** The creator's OWN listing, as `getListingForProfile` returns it. */
const ownListing = {
  id: 'listing-1',
  kind: 'character_card',
  title: 'Iris',
  description: '',
  tags: [],
  priceCoins: 25,
  status: 'active',
  creatorName: 'Me',
  salesCount: 0,
  createdAt: '2026-11-01T10:00:00Z',
  snapshot: { name: 'Iris' },
  previewText: null,
  previewImageData: null,
  previewMimeType: null,
  previewImageUrl: null,
} as any;

/**
 * Render and settle the profile load INCLUDING the listing-state write.
 *
 * `getListingForProfile` is called TWICE during a load: once inside the social
 * block (line ~335, for the listing id) and once for the `listing` state that
 * this test is about (line ~435). Waiting for a single call — or for the call
 * alone — settles far too early and silently asserts on the pre-listing render,
 * which would let the buggy branch pass. Wait for the SECOND call, then let its
 * continuations flush.
 */
async function renderProfile() {
  const utils = await render(<AIProfileScreen />);
  await waitFor(() => expect(mockGetAICharacterProfile).toHaveBeenCalled());
  await waitFor(() =>
    expect(mockGetListingForProfile.mock.calls.length).toBeGreaterThanOrEqual(2),
  );
  // `setListing` runs in the continuation after the second resolution.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  return utils;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetAICharacterProfile.mockResolvedValue(profile);
  mockGetEntity.mockResolvedValue({ id: 'ent-1', is_disabled: 0, is_muted: 0 });
  mockGetListingForProfile.mockResolvedValue(null);
});

describe('AIProfileScreen — chat button state', () => {
  it("shows the normal Chat button for the creator's OWN published character", async () => {
    // The creator-scoped endpoint resolves → this is the creator's own listing.
    mockGetListingForProfile.mockResolvedValue(ownListing);

    const { getByTestId, getByText, queryByText } = await renderProfile();

    const button = getByTestId('ai-profile-chat-button');
    expect(button).toBeTruthy();
    // Asserted through `waitFor` so this cannot pass on an earlier frame: with
    // the old `listing ? … : …` branch restored, `lock-clock` remains on screen
    // and this retries until it times out (RED).
    await waitFor(() => {
      expect(getByText('aiChatButton')).toBeTruthy();
      expect(getByText('chat-processing')).toBeTruthy();
      // No padlock, no Bits price — the bug this test pins.
      expect(queryByText('lock-clock')).toBeNull();
      expect(queryByText(/chatPriceLabel/)).toBeNull();
    });
    // The button is never mislabelled with a price for screen readers.
    expect(button.props.accessibilityLabel).toBe('aiChatButton');
  });

  it('shows the normal Chat button when the character has no listing', async () => {
    mockGetListingForProfile.mockResolvedValue(null);

    const { getByTestId, getByText, queryByText } = await renderProfile();

    expect(getByTestId('ai-profile-chat-button')).toBeTruthy();
    await waitFor(() => {
      expect(getByText('aiChatButton')).toBeTruthy();
      expect(getByText('chat-processing')).toBeTruthy();
      expect(queryByText('lock-clock')).toBeNull();
      expect(queryByText(/chatPriceLabel/)).toBeNull();
    });
  });
});
