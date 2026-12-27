/**
 * Phase 6-2 — Rive import sheet watermark override flow.
 *
 * Drives the real `AvatarImportSheet`: a picked `.riv` is scanned before
 * submit, a hit renders the rejection-style panel and blocks submit, and the
 * explicit "import anyway" override is what persists `provenance.watermarked`
 * and lets the import through. No silent import of a watermarked rig.
 */

import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/react-native';
import RNFS from 'react-native-fs';
import { pick } from '@react-native-documents/picker';

import { AvatarImportSheet } from '../AvatarLibraryScreen';
import {
  createLibraryItem,
  getLibraryManifest,
  updateLibraryItem,
} from '../../../services/avatar/avatarClient';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && Object.keys(options).length > 0
        ? `${key}:${JSON.stringify(options)}`
        : key,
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
  const mockReact = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    SheetModal: ({ children }: { children: unknown }) =>
      mockReact.createElement(View, { testID: 'sheet-modal' }, children as never),
  };
});

jest.mock('../../../components/themed/ThemedText', () => {
  const mockReact = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, ...props }: Record<string, unknown>) =>
      mockReact.createElement(Text, props, children as never),
  };
});

jest.mock('../../../components/themed/ThemedButton', () => {
  const mockReact = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({
      label,
      onPress,
      disabled,
      testID,
    }: {
      label: string;
      onPress: () => void;
      disabled?: boolean;
      testID?: string;
    }) =>
      mockReact.createElement(
        View,
        {
          onPress,
          testID,
          accessibilityRole: 'button',
          accessibilityState: { disabled: !!disabled },
          disabled,
        },
        mockReact.createElement(Text, null, label),
      ),
  };
});

jest.mock('../../../components/avatar/AvatarThumb', () => {
  const mockReact = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    AvatarThumb: (props: Record<string, unknown>) =>
      mockReact.createElement(View, props),
  };
});

jest.mock('../../../components/avatar/AvatarChip', () => {
  const mockReact = require('react');
  const { Text, TouchableOpacity } = require('react-native');
  return {
    __esModule: true,
    AvatarChip: ({
      label,
      onPress,
      disabled,
      testID,
    }: {
      label: string;
      onPress?: () => void;
      disabled?: boolean;
      testID?: string;
    }) =>
      mockReact.createElement(
        TouchableOpacity,
        { onPress, disabled, testID },
        mockReact.createElement(Text, null, label),
      ),
  };
});

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => {
  const mockReact = require('react');
  const { Text } = require('react-native');
  return ({ name, ...props }: { name: string }) =>
    mockReact.createElement(Text, props, name);
});

jest.mock('../../../services/avatar/avatarClient', () => ({
  avatarThumbPath: jest.fn(() => null),
  loadAvatarAssetDataUrl: jest.fn(async () => null),
  createLibraryItem: jest.fn(),
  deleteLibraryItem: jest.fn(),
  getLibraryManifest: jest.fn(async () => ({ assets: [] })),
  importLibraryAssets: jest.fn(async () => ({
    results: [],
    warnings: [],
  })),
  installLibraryBundle: jest.fn(),
  listLibrary: jest.fn(async () => []),
  updateLibraryItem: jest.fn(async () => ({})),
}));

function base64Of(text: string): string {
  return Buffer.from(text, 'latin1').toString('base64');
}

async function pickWatermarkedRiv() {
  (pick as jest.Mock).mockResolvedValueOnce([
    { uri: 'file:///tmp/hero.riv', name: 'hero.riv', type: '' },
  ]);
  (RNFS.readFile as jest.Mock).mockResolvedValueOnce(
    base64Of('RIVE\x07Made With Rive'),
  );
}

const props = {
  open: true,
  onClose: jest.fn(),
  onImported: jest.fn(),
  onOpenItem: jest.fn(),
};

describe('AvatarImportSheet — rive watermark gate', () => {
  beforeEach(() => {
    cleanup();
    jest.clearAllMocks();
    (createLibraryItem as jest.Mock).mockResolvedValue({
      id: 'lib-1',
      provenance: { source: 'import' },
    });
    (getLibraryManifest as jest.Mock).mockResolvedValue({
      variant: 'rive',
      assets: [{ id: 'r', flags: { watermarked: true } }],
    });
  });

  afterEach(cleanup);

  it('blocks submit until the explicit override, then imports with the flag', async () => {
    await pickWatermarkedRiv();
    const screen = await render(<AvatarImportSheet {...props} />);
    await fireEvent.press(screen.getByTestId('avatar-import-mode-files'));

    fireEvent.press(screen.getByTestId('avatar-import-pick-files'));

    await waitFor(() => {
      expect(screen.getByTestId('avatar-import-watermark-panel')).toBeTruthy();
    });

    fireEvent.changeText(screen.getByTestId('avatar-import-name'), 'Hero');
    // Blocked: the submit button is disabled. Calling its handler directly
    // must still refuse (fail closed), not import the watermarked rig.
    const blockedSubmit = screen.getByTestId('avatar-import-submit');
    expect(blockedSubmit.props.disabled).toBe(true);
    blockedSubmit.props.onPress();

    await waitFor(() => {
      expect(createLibraryItem).not.toHaveBeenCalled();
    });

    // Explicit override → submit enabled.
    fireEvent.press(screen.getByTestId('avatar-import-watermark-override'));
    await waitFor(() => {
      expect(screen.getByTestId('avatar-import-submit').props.disabled).toBe(
        false,
      );
    });

    fireEvent.press(screen.getByTestId('avatar-import-submit'));

    await waitFor(() => {
      expect(createLibraryItem).toHaveBeenCalledTimes(1);
    });
    expect(createLibraryItem).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Hero',
        variant: 'rive',
        provenance: expect.objectContaining({ watermarked: true }),
      }),
    );
    // Reconciled from the engine's own asset flag, same fact, same row.
    await waitFor(() => {
      expect(updateLibraryItem).toHaveBeenCalledWith('lib-1', {
        provenance: { source: 'import', watermarked: true },
      });
    });
  });

  it('never submits while the scan is in flight', async () => {
    // A read that never settles keeps the gate in `scanning`.
    (RNFS.readFile as jest.Mock).mockReturnValueOnce(new Promise(() => {}));
    (pick as jest.Mock).mockResolvedValueOnce([
      { uri: 'file:///tmp/slow.riv', name: 'slow.riv', type: '' },
    ]);
    const screen = await render(<AvatarImportSheet {...props} />);
    await fireEvent.press(screen.getByTestId('avatar-import-mode-files'));
    fireEvent.press(screen.getByTestId('avatar-import-pick-files'));

    await waitFor(() => {
      expect(
        screen.getByTestId('avatar-import-watermark-scanning'),
      ).toBeTruthy();
    });
    expect(screen.getByTestId('avatar-import-submit').props.disabled).toBe(true);
  });

  it('fails closed when the .riv bytes cannot be read', async () => {
    (RNFS.readFile as jest.Mock).mockRejectedValueOnce(new Error('gone'));
    (pick as jest.Mock).mockResolvedValueOnce([
      { uri: 'file:///tmp/broken.riv', name: 'broken.riv', type: '' },
    ]);
    const screen = await render(<AvatarImportSheet {...props} />);
    await fireEvent.press(screen.getByTestId('avatar-import-mode-files'));
    fireEvent.press(screen.getByTestId('avatar-import-pick-files'));

    await waitFor(() => {
      expect(
        screen.getByText('import.watermark.unreadableTitle'),
      ).toBeTruthy();
    });
    expect(screen.getByTestId('avatar-import-submit').props.disabled).toBe(true);
    expect(
      screen.queryByTestId('avatar-import-watermark-override'),
    ).toBeNull();
  });
});
