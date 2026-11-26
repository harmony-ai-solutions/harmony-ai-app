/**
 * MarketplacePublishScreen — publish OUTCOME honesty.
 *
 * ── The contract (D-MKT-05 / UI-SPEC Copywriting) ────────────────────────
 *
 * Pre-moderation can return `active` (live now) or `pending` (in review). The
 * toast must reflect the SERVER's status:
 *
 *   active   → "it's live on the Market now"
 *   pending  → "it's in review"        (never "live")
 *   failure  → "couldn't publish"      (never a success toast)
 *
 * A `pending` listing toasted as live is the dishonesty this test exists to
 * prevent. The screen is mounted through the real wizard path (theme flow, the
 * shortest four-step legacy flow) and driven to the preview step.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';

import { MarketplacePublishScreen } from '../MarketplacePublishScreen';

// ── Harness ───────────────────────────────────────────────────────────────

const mockShowToast = jest.fn();
const mockGoBack = jest.fn();
const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
  useRoute: () => ({ params: {} }),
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
  return ({ children, style, ...p }: any) => React2.createElement(View, { style, ...p }, children);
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
        status: { success: '#22c55e', warning: '#f59e0b', error: '#ef4444', info: '#3b82f6' },
      },
    },
  }),
}));

jest.mock('../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('../../contexts/BiometricLockContext', () => ({
  useBiometricLock: () => ({ withExternalFlow: (fn: () => unknown) => fn() }),
}));
jest.mock('../../utils/colorUtils', () => ({ hexToRgba: (hex: string) => hex }));

jest.mock('react-native-image-picker', () => ({ launchImageLibrary: jest.fn() }));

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
jest.mock('../../components/themed/ThemedView', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedView: ({ children, style, ...p }: any) => React2.createElement(View, { style, ...p }, children),
  };
});
jest.mock('../../components/themed/ScreenHeader', () => {
  const React2 = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ScreenHeader: ({ title, right }: any) =>
      React2.createElement(View, null, React2.createElement(Text, null, title), right ?? null),
  };
});
jest.mock('../../components/themed/KeyboardAwareScrollView', () => {
  const React2 = require('react');
  const { ScrollView } = require('react-native');
  return {
    __esModule: true,
    KeyboardAwareScrollView: ({ children, ...p }: any) =>
      React2.createElement(ScrollView, p, children),
  };
});
// The step sub-components are out of scope; stub them to null so the wizard
// chrome (type cards, details inputs, preview + CTA) is what we drive.
jest.mock('../../components/market/VisibilitySettingsSection', () => ({
  VisibilitySettingsSection: () => null,
}));
jest.mock('../../components/market/SourcePickerStep', () => ({
  SourcePickerStep: () => null,
}));
jest.mock('../../components/market/PayloadSummaryStep', () => ({
  PayloadSummaryStep: () => null,
}));

jest.mock('../../database/repositories', () => ({
  getUserCharacterProfiles: jest.fn(async () => []),
  getCharacterProfile: jest.fn(async () => null),
  getPrimaryImage: jest.fn(async () => null),
}));

// The publish seam — the return value IS the assertion target.
jest.mock('../../services/marketplace/MarketplaceService', () => ({
  publishListing: jest.fn(),
  getListing: jest.fn(),
  updateListing: jest.fn(),
}));
import { publishListing } from '../../services/marketplace/MarketplaceService';
const mockedPublish = publishListing as unknown as jest.Mock;

afterEach(cleanup);
beforeEach(() => {
  jest.clearAllMocks();
});

/** Drive the theme flow to the preview step and press Publish. */
async function publishTheme() {
  const view = await render(<MarketplacePublishScreen />);

  // Step 1 — pick the "theme" kind card. The label is the kind's i18n key.
  await act(async () => {
    fireEvent.press(view.getByText('listingKindTheme'));
  });
  // Step 2 — source step: Continue.
  await act(async () => {
    fireEvent.press(view.getByTestId('btn:nextStep'));
  });
  // Step 3 — details: Continue.
  await act(async () => {
    fireEvent.press(view.getByTestId('btn:nextStep'));
  });
  // Step 5 — preview: Publish.
  await act(async () => {
    fireEvent.press(view.getByTestId('btn:publish'));
  });
  return view;
}

// ── Outcome honesty ───────────────────────────────────────────────────────

describe('MarketplacePublishScreen — the toast reflects the SERVER status', () => {
  it('a PENDING listing is toasted as "in review", never "live"', async () => {
    mockedPublish.mockResolvedValue({ id: 'l1', status: 'pending', title: 'T' });

    await publishTheme();

    await waitFor(() => expect(mockShowToast).toHaveBeenCalled());
    const shown = mockShowToast.mock.calls.map(c => c[0]);
    expect(shown).toContain('publishOutcomeInReview');
    expect(shown).not.toContain('publishOutcomeLive');
  });

  it('an ACTIVE listing is toasted as live', async () => {
    mockedPublish.mockResolvedValue({ id: 'l1', status: 'active', title: 'T' });

    await publishTheme();

    await waitFor(() => expect(mockShowToast).toHaveBeenCalled());
    const shown = mockShowToast.mock.calls.map(c => c[0]);
    expect(shown).toContain('publishOutcomeLive');
    expect(shown).not.toContain('publishOutcomeInReview');
  });

  it('a FAILED publish never toasts success', async () => {
    mockedPublish.mockRejectedValue(new Error('network down'));

    await publishTheme();

    await waitFor(() => expect(mockShowToast).toHaveBeenCalled());
    const shown = mockShowToast.mock.calls.map(c => c[0]);
    expect(shown).toContain('publishFailed');
    expect(shown).not.toContain('publishOutcomeLive');
    expect(shown).not.toContain('publishOutcomeInReview');
  });

  it('a quota rejection surfaces the quota copy, still not a success', async () => {
    mockedPublish.mockRejectedValue({ isQuotaError: true });

    await publishTheme();

    await waitFor(() => expect(mockShowToast).toHaveBeenCalled());
    const shown = mockShowToast.mock.calls.map(c => c[0]);
    expect(shown).toContain('publishQuotaExceeded');
    expect(shown).not.toContain('publishOutcomeLive');
  });
});
