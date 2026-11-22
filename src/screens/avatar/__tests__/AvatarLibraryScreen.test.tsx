/**
 * ImportFailureBanner — the typed-reject surface (avatar feature 5-2).
 *
 * The contract is that the engine's reject codes appear VERBATIM next to their
 * human strings, the per-file outcomes stay visible, and the UI says the file
 * was kept (the engine stores a rejected asset instead of dropping it). This is
 * the same banner shape the desktop shows, so a creator comparing the two sees
 * the same words.
 */

import React from 'react';
import { cleanup, render } from '@testing-library/react-native';
import { AvatarClientError } from '@soulbitsai/avatar-profile-client';

import {
  ImportFailureBanner,
  IMPORT_KIND_OPTIONS,
} from '../AvatarLibraryScreen';
import { normalizeImportFailure } from '../../../utils/avatarRejectCodes';

afterEach(cleanup);
beforeEach(cleanup);

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => `t:${key}`,
  }),
}));

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#7c3aed', secondary: '#a78bfa' },
        background: {
          base: '#0f0f1a',
          surface: '#151d30',
          elevated: '#1e1e2e',
        },
        border: { default: '#333333' },
        text: { primary: '#ffffff', muted: '#aaaaaa' },
        status: { success: '#22c55e', warning: '#f59e0b', error: '#ef4444' },
        typography: { subtextOpacity: 0.7, captionOpacity: 0.5 },
      },
    },
  }),
}));

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../../../components/character-card/SheetModal', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    SheetModal: ({ children }: { children: unknown }) =>
      React.createElement(View, null, children as never),
  };
});

jest.mock('../../../components/avatar/AvatarThumb', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    AvatarThumb: (props: Record<string, unknown>) =>
      React.createElement(View, props),
  };
});

jest.mock('../../../components/themed/ThemedButton', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({
      label,
      onPress,
      testID,
    }: {
      label: string;
      onPress: () => void;
      testID?: string;
    }) =>
      React.createElement(
        View,
        { onPress, testID, accessibilityRole: 'button' },
        React.createElement(Text, null, label),
      ),
  };
});

jest.mock('../../../components/themed/ScreenHeader', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ScreenHeader: () => React.createElement(View, null),
  };
});

jest.mock('../../../components/themed/ThemedEmptyState', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedEmptyState: () => React.createElement(View, null),
  };
});

jest.mock('../../../services/avatar/avatarClient', () => ({
  avatarThumbPath: jest.fn(() => null),
  loadAvatarAssetDataUrl: jest.fn(async () => null),
  createLibraryItem: jest.fn(),
  deleteLibraryItem: jest.fn(),
  getLibraryManifest: jest.fn(),
  importLibraryAssets: jest.fn(),
  installLibraryBundle: jest.fn(),
  listLibrary: jest.fn(async () => []),
}));

describe('ImportFailureBanner', () => {
  it('prints the engine codes verbatim with their human strings', async () => {
    const failure = normalizeImportFailure(
      new AvatarClientError({
        code: 'too_long',
        reason: 'clip is 12s (max 10s)',
        status: 422,
        fields: {
          results: [
            { filename: 'a.mp4', usable: false, reasons: ['too_long'] },
            {
              filename: 'b.webm',
              usable: false,
              reasons: ['sole_webm_source'],
            },
            { filename: 'c.png', usable: true, reasons: [] },
          ],
        },
        body: {},
      }),
    );

    const screen = await render(
      <ImportFailureBanner failure={failure} itemId={null} />,
    );

    expect(screen.getByTestId('avatar-import-failure')).toBeTruthy();
    // Verbatim codes (never re-worded)…
    expect(screen.getAllByText('too_long').length).toBeGreaterThan(0);
    expect(screen.getAllByText('sole_webm_source').length).toBeGreaterThan(0);
    // …beside their 1:1 human strings.
    expect(screen.getByText('t:reject.codes.too_long')).toBeTruthy();
    expect(screen.getByText('t:reject.codes.sole_webm_source')).toBeTruthy();
    expect(screen.getByText('clip is 12s (max 10s)')).toBeTruthy();
    // The per-file outcome list stays visible, including the usable file.
    expect(screen.getByText('a.mp4')).toBeTruthy();
    expect(screen.getByText('t:library.detail.usable')).toBeTruthy();
    // A rejected file is KEPT, never dropped.
    expect(screen.getByText('t:import.keptFile')).toBeTruthy();
    expect(screen.queryByTestId('avatar-import-open-item')).toBeNull();
  });

  it('offers "open item" when the engine created the item before rejecting', async () => {
    const failure = normalizeImportFailure({
      code: 'too_long',
      status: 422,
      fields: { results: [] },
    });
    const onOpenItem = jest.fn();

    const screen = await render(
      <ImportFailureBanner
        failure={failure}
        itemId="avli-9"
        onOpenItem={onOpenItem}
      />,
    );

    expect(screen.getByText('t:import.itemCreated')).toBeTruthy();
    screen.getByTestId('avatar-import-open-item').props.onPress();
    expect(onOpenItem).toHaveBeenCalledWith('avli-9');
  });

  it('does not claim a kept file for an HTTP-class failure', async () => {
    const failure = normalizeImportFailure({
      code: 'server_error',
      message: 'boom',
      status: 500,
    });

    const screen = await render(
      <ImportFailureBanner failure={failure} itemId={null} />,
    );

    expect(screen.getByText('t:import.failedGeneric')).toBeTruthy();
    expect(screen.queryByText('t:import.keptFile')).toBeNull();
  });
});

describe('import kind options', () => {
  it('offers detect plus every engine asset kind', () => {
    expect([...IMPORT_KIND_OPTIONS]).toEqual([
      '',
      'still',
      'clip',
      'poster',
      'thumb',
      'model',
      'rive',
      'manifest',
    ]);
  });
});
