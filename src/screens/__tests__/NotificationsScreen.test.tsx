/**
 * NotificationsScreen — feed row press → deep link (phase 09.4, defect D6).
 *
 * The second leg of D6: a row tap marked the row read and returned. These lock
 * that a `listing_*` row opens `MarketplaceItemDetail` and a `post_comment` row
 * does NOT navigate (it resolves to `{name:'Notifications'}`, which is the feed
 * we're already on — a self-push would be wrong).
 *
 * The mapping must stay single-sourced: the screen feeds the row into
 * `routeForType`, so a destination change there cannot drift from the push tap.
 */

import React from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    // Return the key verbatim — the assertions target behavior, not copy.
    t: (key: string) => key,
  }),
}));

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// `jest.mock` factories are hoisted, so mocks are created INSIDE the factory
// (referencing an outer `const` here would read it before initialisation).
jest.mock('../../services/social/NotificationService', () => ({
  __esModule: true,
  notificationService: {
    list: jest.fn(),
    markRead: jest.fn(async (_id: string) => undefined),
    markAllRead: jest.fn(async () => undefined),
    refreshUnread: jest.fn(async () => undefined),
  },
}));

jest.mock('../../contexts/ThemeContext', () => ({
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

// Rendering is irrelevant here — flatten the themed chrome to plain views so a
// row's TouchableOpacity is easy to press.
jest.mock('../../components/themed/ThemedView', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedView: ({ children, ...p }: any) => React.createElement(View, p, children),
  };
});
jest.mock('../../components/themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, ...p }: any) => React.createElement(Text, p, children),
  };
});
jest.mock('../../components/themed/ThemedEmptyState', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, ThemedEmptyState: (p: any) => React.createElement(View, p) };
});
jest.mock('../../components/themed/ScreenHeader', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, ScreenHeader: (p: any) => React.createElement(View, p) };
});
jest.mock('../../components/profile/ProfileAvatar', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, ProfileAvatar: (p: any) => React.createElement(View, p) };
});

import { notificationService } from '../../services/social/NotificationService';
import { NotificationsScreen } from '../NotificationsScreen';

const mockMarkRead = notificationService.markRead as jest.Mock;
const mockMarkAllRead = notificationService.markAllRead as jest.Mock;

type Row = {
  id: string;
  type: string;
  actorUserId: string | null;
  actorName: string;
  targetId: string;
  targetName: string;
  actorCount: number;
  isRead: boolean;
  createdAt: string;
};

function row(overrides: Partial<Row>): Row {
  return {
    id: 'n-1',
    type: 'listing_sold',
    actorUserId: 'u-1',
    actorName: 'Ada',
    targetId: 'listing-77',
    targetName: 'Vintage Lamp',
    actorCount: 1,
    isRead: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function primeList(rows: Row[]) {
  (notificationService.list as jest.Mock).mockResolvedValue({
    rows,
    nextCursor: null,
  });
}

beforeEach(() => {
  cleanup();
  jest.clearAllMocks();
  mockMarkRead.mockResolvedValue(undefined);
  mockMarkAllRead.mockResolvedValue(undefined);
});

describe('NotificationsScreen row press', () => {
  it('a listing_sold row navigates to MarketplaceItemDetail with its targetId', async () => {
    primeList([row({ type: 'listing_sold', targetId: 'listing-77' })]);
    const screen = await render(<NotificationsScreen />);

    await fireEvent.press(screen.getByText('notifications.types.listing_sold.body'));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('MarketplaceItemDetail', {
        listingId: 'listing-77',
      });
    });
  });

  it('a listing_purchased row also navigates to MarketplaceItemDetail', async () => {
    primeList([row({ id: 'n-2', type: 'listing_purchased', targetId: 'listing-88' })]);
    const screen = await render(<NotificationsScreen />);

    await fireEvent.press(
      screen.getByText('notifications.types.listing_purchased.body'),
    );

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('MarketplaceItemDetail', {
        listingId: 'listing-88',
      });
    });
  });

  it('a post_comment row does NOT navigate (already on the feed)', async () => {
    primeList([row({ id: 'n-3', type: 'post_comment', targetId: 'post-9' })]);
    const screen = await render(<NotificationsScreen />);

    await fireEvent.press(screen.getByText('notifications.types.post_comment.body'));

    // Give the async mark-read a tick; navigation must stay untouched.
    await waitFor(() => expect(mockMarkRead).toHaveBeenCalled());
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('still marks an unread row read on press', async () => {
    primeList([row({ id: 'n-4', type: 'listing_sold', isRead: false })]);
    const screen = await render(<NotificationsScreen />);

    await fireEvent.press(screen.getByText('notifications.types.listing_sold.body'));

    await waitFor(() => {
      expect(mockMarkRead).toHaveBeenCalledWith('n-4');
    });
  });
});
