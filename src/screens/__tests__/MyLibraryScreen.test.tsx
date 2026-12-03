/**
 * MyLibraryScreen — honest states.
 *
 * ── The rules (E10) ──────────────────────────────────────────────────────
 *
 *   loading  → a SPINNER. The "nothing here" empty state must NOT appear while
 *              a read is still in flight (that reads as "you own nothing").
 *   error    → an honest message + Retry, and NO stale rows left behind. A
 *              previous successful read must not survive a later failed one.
 *   empty    → ThemedEmptyState with real copy.
 *   populated→ one LibraryItemRow per entry, across ALL SIX kinds.
 *
 * The stale-clearing case is the subtle one: it needs a SECOND load to fail
 * after a first one succeeded, so the focus effect is driven twice.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';

import { MyLibraryScreen } from '../MyLibraryScreen';
import { MARKETPLACE_LISTING_KINDS, listingKindLabelKey } from '../../utils/marketTypes';
import type { MarketplaceListingKind } from '../../utils/marketTypes';
import type { OwnedLibraryEntry } from '../../services/marketplace/MarketplaceService';

// ── Focus-effect control ──────────────────────────────────────────────────

let mockFocusCallbacks: Array<() => void> = [];

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useFocusEffect: (cb: () => void) => {
    const React2 = require('react');
    React2.useEffect(() => {
      mockFocusCallbacks.push(cb);
      cb();
    }, [cb]);
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        background: { base: '#0f0f1a', surface: '#151d30' },
        accent: { primary: '#7c3aed' },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        status: { info: '#3b82f6', error: '#ef4444', warning: '#f59e0b', success: '#22c55e' },
      },
    },
  }),
}));
jest.mock('../../utils/colorUtils', () => ({ hexToRgba: (hex: string) => hex }));
jest.mock('../../components/navigation/GlassTabBar', () => ({ TAB_BAR_CONTENT_PAD: 0 }));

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
    ScreenHeader: ({ title }: any) => React2.createElement(View, null, React2.createElement(Text, null, title)),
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
jest.mock('../../components/themed/ThemedButton', () => {
  const React2 = require('react');
  const { Text, Pressable } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({ label, onPress }: any) =>
      React2.createElement(
        Pressable,
        { testID: `btn:${label}`, onPress: () => onPress?.() },
        React2.createElement(Text, null, label),
      ),
  };
});

// ── The data seam ─────────────────────────────────────────────────────────

jest.mock('../../services/marketplace/MarketplaceService', () => ({
  getLibrary: jest.fn(),
  removeLibraryEntry: jest.fn(),
  getContentAsset: jest.fn(),
  updateLibraryEntry: jest.fn(),
}));
import {
  getLibrary,
  updateLibraryEntry,
} from '../../services/marketplace/MarketplaceService';
const mockedGetLibrary = getLibrary as unknown as jest.Mock;
const mockedUpdateLibraryEntry = updateLibraryEntry as unknown as jest.Mock;

function entry(kind: MarketplaceListingKind, title: string): OwnedLibraryEntry {
  return {
    id: `entry-${kind}`,
    listingId: `listing-${kind}`,
    title,
    kind: 'purchase',
    acquiredAt: '2026-11-02T09:00:00Z',
    listingStatus: 'active',
    listingRemoved: false,
    latestAvailableVersion: 1,
    updateAvailable: false,
    asset: {
      id: `entry-${kind}`,
      title,
      kind,
      snapshot: null,
      text: null,
      thumbnailText: null,
      createdAt: '2026-11-02T09:00:00Z',
    },
  };
}

afterEach(cleanup);
beforeEach(() => {
  jest.clearAllMocks();
  mockFocusCallbacks = [];
});

// ── Loading ───────────────────────────────────────────────────────────────

describe('MyLibraryScreen — loading', () => {
  it('shows a spinner and NOT the "empty" copy while the read is in flight', async () => {
    mockedGetLibrary.mockReturnValue(new Promise(() => undefined)); // never settles

    const view = await render(<MyLibraryScreen />);

    // The spinner is present (a bare ActivityIndicator is otherwise unaddressable).
    expect(view.queryAllByTestId('library-loading')).toHaveLength(1);
    // The "you own nothing" state must not flash mid-load.
    expect(view.queryByText('libraryEmpty')).toBeNull();
    expect(view.queryByText('libraryLoadFailed')).toBeNull();
  });
});

// ── Empty ─────────────────────────────────────────────────────────────────

describe('MyLibraryScreen — empty', () => {
  it('renders the empty state with real copy (not the error shell)', async () => {
    mockedGetLibrary.mockResolvedValue([]);

    const view = await render(<MyLibraryScreen />);

    await waitFor(() => expect(view.getByText('libraryEmpty')).toBeTruthy());
    expect(view.getByText('libraryEmptyHint')).toBeTruthy();
    expect(view.queryByText('libraryLoadFailed')).toBeNull();
  });
});

// ── Error + no stale rows ─────────────────────────────────────────────────

describe('MyLibraryScreen — error is honest', () => {
  it('a failed FIRST read shows the error state with retry and no rows', async () => {
    mockedGetLibrary.mockRejectedValue(new Error('offline'));

    const view = await render(<MyLibraryScreen />);

    await waitFor(() => expect(view.getByText('libraryLoadFailed')).toBeTruthy());
    expect(view.getByTestId('btn:retryAction')).toBeTruthy();
    // No empty-state lie, and no rows.
    expect(view.queryByText('libraryEmpty')).toBeNull();
    expect(view.queryByText('Luna')).toBeNull();
  });

  it('a failed SECOND read does NOT leave the previously loaded rows on screen', async () => {
    // First load succeeds with one row…
    mockedGetLibrary.mockResolvedValueOnce([entry('theme', 'Luna')]);
    const view = await render(<MyLibraryScreen />);
    await waitFor(() => expect(view.getByText('Luna')).toBeTruthy());

    // …the next load fails. Drive the focus effect again.
    mockedGetLibrary.mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      // The last captured focus callback is the live one.
      mockFocusCallbacks[mockFocusCallbacks.length - 1]();
    });

    await waitFor(() => expect(view.getByText('libraryLoadFailed')).toBeTruthy());
    // THE stale-data assertion: the row is GONE, not frozen on screen.
    expect(view.queryByText('Luna')).toBeNull();
  });

  it('retry recovers and renders the rows again', async () => {
    mockedGetLibrary.mockRejectedValueOnce(new Error('offline'));
    const view = await render(<MyLibraryScreen />);
    await waitFor(() => expect(view.getByText('libraryLoadFailed')).toBeTruthy());

    mockedGetLibrary.mockResolvedValueOnce([entry('text_pack', 'Lore')]);
    await act(async () => {
      fireEvent.press(view.getByTestId('btn:retryAction'));
    });

    await waitFor(() => expect(view.getByText('Lore')).toBeTruthy());
    expect(view.queryByText('libraryLoadFailed')).toBeNull();
  });
});

// ── Six-kind matrix at the screen level ───────────────────────────────────

describe('MyLibraryScreen — one row per kind, each with its own label', () => {
  it('renders every delivered kind with its correct family label', async () => {
    mockedGetLibrary.mockResolvedValue(
      (MARKETPLACE_LISTING_KINDS as readonly MarketplaceListingKind[]).map(k =>
        entry(k, `Item ${k}`),
      ),
    );

    const view = await render(<MyLibraryScreen />);

    await waitFor(() => expect(view.getByText('Item theme')).toBeTruthy());
    for (const kind of MARKETPLACE_LISTING_KINDS) {
      expect(view.getByText(`Item ${kind}`)).toBeTruthy();
      // The meta line joins the kind label and the acquisition date with " · ",
      // so match the label as a substring of that composed line.
      expect(
        view.getAllByText(new RegExp(`^${listingKindLabelKey(kind)}( ·|$)`)).length,
      ).toBeGreaterThan(0);
    }
  });

  it('an entry whose kind could not be resolved renders NO family label', async () => {
    const unresolved = entry('theme', 'Mystery copy');
    // Simulate the seam returning no kind for this entry.
    (unresolved.asset as { kind?: MarketplaceListingKind }).kind = undefined;
    mockedGetLibrary.mockResolvedValue([unresolved]);

    const view = await render(<MyLibraryScreen />);

    await waitFor(() => expect(view.getByText('Mystery copy')).toBeTruthy());
    for (const kind of MARKETPLACE_LISTING_KINDS) {
      // Regex, not exact match — the composed meta line would otherwise hide a
      // leaked label behind the trailing date.
      expect(view.queryByText(new RegExp(listingKindLabelKey(kind)))).toBeNull();
    }
  });
});

// ── Buyer-side removal label (ECO-17 money policy) ────────────────────────

describe('MyLibraryScreen — "Removed from Market" label', () => {
  // The screen renders `t('removedFromMarket')`, and this suite's `t` returns
  // the raw key, so the label's presence is exactly `getByText('removedFromMarket')`.
  const LABEL = 'removedFromMarket';

  it('renders the label when listingRemoved is true (moderation takedown)', async () => {
    const takedown = { ...entry('theme', 'Taken down'), listingRemoved: true };
    mockedGetLibrary.mockResolvedValue([takedown]);

    const view = await render(<MyLibraryScreen />);

    await waitFor(() => expect(view.getByText('Taken down')).toBeTruthy());
    expect(view.getByText(LABEL)).toBeTruthy();
  });

  it('does NOT render the label for a creator self-delist (status removed, listingRemoved false)', async () => {
    // This is the case a naive `listingStatus === 'removed'` implementation gets
    // wrong: the listing IS status 'removed', but the buyer keeps their copy and
    // must not see the punitive label (D-ECO-10 / D-MKT-04).
    const selfDelist = {
      ...entry('theme', 'Self delisted'),
      listingStatus: 'removed' as const,
      listingRemoved: false,
    };
    mockedGetLibrary.mockResolvedValue([selfDelist]);

    const view = await render(<MyLibraryScreen />);

    await waitFor(() => expect(view.getByText('Self delisted')).toBeTruthy());
    expect(view.queryByText(LABEL)).toBeNull();
  });

  it('does NOT render the label for an ordinary active or pending entry', async () => {
    mockedGetLibrary.mockResolvedValue([
      { ...entry('theme', 'Active one'), listingStatus: 'active' as const },
      { ...entry('text_pack', 'Pending one'), listingStatus: 'pending' as const },
    ]);

    const view = await render(<MyLibraryScreen />);

    await waitFor(() => expect(view.getByText('Active one')).toBeTruthy());
    expect(view.getByText('Pending one')).toBeTruthy();
    expect(view.queryByText(LABEL)).toBeNull();
  });
});

// ── Update available (Option D) ───────────────────────────────────────────

describe('MyLibraryScreen — update available (Option D)', () => {
  it('renders a quiet "Update available" affordance when updateAvailable is true', async () => {
    mockedGetLibrary.mockResolvedValue([
      { ...entry('theme', 'Has update'), updateAvailable: true, latestAvailableVersion: 4 },
    ]);

    const view = await render(<MyLibraryScreen />);

    await waitFor(() => expect(view.getByText('Has update')).toBeTruthy());
    expect(view.getByTestId('library-update-available')).toBeTruthy();
  });

  it('renders NO affordance for a current entry (updateAvailable false)', async () => {
    mockedGetLibrary.mockResolvedValue([entry('theme', 'Current')]);

    const view = await render(<MyLibraryScreen />);

    await waitFor(() => expect(view.getByText('Current')).toBeTruthy());
    expect(view.queryByTestId('library-update-available')).toBeNull();
  });

  it('does NOT call the update endpoint until the user confirms', async () => {
    mockedGetLibrary.mockResolvedValue([
      { ...entry('theme', 'Has update'), updateAvailable: true, latestAvailableVersion: 4 },
    ]);

    const view = await render(<MyLibraryScreen />);
    await waitFor(() => expect(view.getByTestId('library-update-available')).toBeTruthy());

    // Nothing has fired just by rendering the offer.
    expect(mockedUpdateLibraryEntry).not.toHaveBeenCalled();
  });
});
