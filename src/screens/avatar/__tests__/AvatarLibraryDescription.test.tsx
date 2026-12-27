/**
 * Library item description editors (avatar feature phase 8-6).
 *
 * Pins the creator-facing contract on the Avatar Library screen:
 *   - the import sheet has a description field with helper text, rejects a
 *     too-long or line-broken description BEFORE calling the engine with a
 *     visible message, and sends the trimmed description when valid;
 *   - the detail sheet displays the description and lets the creator edit it
 *     with the same validation before saving through `updateLibraryItem`.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';

import {
  AvatarDetailSheet,
  AvatarImportSheet,
} from '../AvatarLibraryScreen';
import {
  createLibraryItem,
  importLibraryAssets,
  updateLibraryItem,
} from '../../../services/avatar/avatarClient';
import { pick } from '@react-native-documents/picker';

afterEach(cleanup);
beforeEach(() => {
  cleanup();
  jest.clearAllMocks();
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && typeof options === 'object' && 'message' in options
        ? `${key}:${String(options.message)}`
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

jest.mock('../../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: jest.fn() }),
}));

jest.mock('../../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));

jest.mock('../../../contexts/BiometricLockContext', () => ({
  useBiometricLock: () => ({
    withExternalFlow: (fn: () => Promise<unknown>) => fn(),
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

jest.mock('../../../utils/haptics', () => ({
  hapticLightPress: jest.fn(),
}));

jest.mock('../../../services/avatar/riveImport', () => ({
  reconcileWatermarkProvenance: jest.fn(async () => {}),
  scanRiveWatermarkUris: jest.fn(async () => ({
    status: 'idle',
    markers: [],
  })),
}));

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useFocusEffect: () => {},
}));

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return ({ name, ...props }: { name: string }) =>
    React.createElement(Text, props, name);
});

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

jest.mock('../../../components/avatar/AvatarChip', () => {
  const React = require('react');
  const { Text, TouchableOpacity } = require('react-native');
  return {
    __esModule: true,
    AvatarChip: ({
      label,
      onPress,
      disabled,
      selected,
      testID,
    }: Record<string, unknown>) =>
      React.createElement(
        TouchableOpacity,
        {
          onPress,
          disabled,
          selected,
          testID,
          accessibilityState: { disabled: !!disabled, selected: !!selected },
        },
        React.createElement(Text, null, label as string),
      ),
  };
});

jest.mock('../../../components/avatar/WatermarkBadge', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    WatermarkBadge: (props: Record<string, unknown>) =>
      React.createElement(View, props),
  };
});

jest.mock('../../../components/avatar/RiveManifestEditor', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    RiveManifestEditor: (props: Record<string, unknown>) =>
      React.createElement(View, props),
  };
});

jest.mock('../../../components/themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, style, ...props }: Record<string, unknown>) =>
      React.createElement(Text, { style, ...props }, children as never),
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
      disabled,
    }: {
      label: string;
      onPress: () => void;
      testID?: string;
      disabled?: boolean;
    }) =>
      React.createElement(
        View,
        {
          onPress,
          testID,
          accessibilityRole: 'button',
          accessibilityState: { disabled: !!disabled },
        },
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
  getLibraryManifest: jest.fn(async () => null),
  importLibraryAssets: jest.fn(),
  installLibraryBundle: jest.fn(),
  listLibrary: jest.fn(async () => []),
  updateLibraryItem: jest.fn(),
}));

const mockCreate = createLibraryItem as jest.Mock;
const mockImportAssets = importLibraryAssets as jest.Mock;
const mockUpdate = updateLibraryItem as jest.Mock;
const mockPick = pick as jest.Mock;

const libraryItem = (overrides: Record<string, unknown> = {}) => ({
  id: 'avli-1',
  name: 'Auri',
  description: 'Silver hair, moonlit gown',
  variant: 'sheet',
  manifestJson: '{}',
  manifest: {},
  provenanceJson: '{"source":"import"}',
  provenance: { source: 'import' },
  posterAssetId: null,
  thumbAssetId: null,
  createdAt: '2026-11-22T10:00:00Z',
  updatedAt: '2026-11-22T10:00:00Z',
  deletedAt: null,
  assets: [],
  ...overrides,
});

async function renderImportSheet() {
  const screen = await render(
    <AvatarImportSheet
      open
      onClose={jest.fn()}
      onImported={jest.fn()}
      onOpenItem={jest.fn()}
    />,
  );
  await fireEvent.press(screen.getByTestId('avatar-import-mode-files'));
  return screen;
}

describe('AvatarImportSheet description', () => {
  it('opens on the bundle tab and reveals the file form on request', async () => {
    const screen = await render(
      <AvatarImportSheet
        open
        onClose={jest.fn()}
        onImported={jest.fn()}
        onOpenItem={jest.fn()}
      />,
    );
    expect(
      screen.getByTestId('avatar-import-mode-bundle').props.accessibilityState
        .selected,
    ).toBe(true);
    expect(screen.getByTestId('avatar-import-pick-bundle')).toBeTruthy();
    expect(screen.queryByTestId('avatar-import-name')).toBeNull();

    await fireEvent.press(screen.getByTestId('avatar-import-mode-files'));

    expect(screen.getByTestId('avatar-import-name')).toBeTruthy();
    expect(screen.getByTestId('avatar-import-description')).toBeTruthy();
  });

  it('shows the description field with helper text mentioning no line breaks/tabs', async () => {
    const screen = await renderImportSheet();
    expect(screen.getByTestId('avatar-import-description')).toBeTruthy();
    const hint = screen.getByTestId('avatar-import-description-hint');
    expect(hint.props.children).toBe('description.hint');
  });

  it('rejects a too-long description before calling the engine', async () => {
    const screen = await renderImportSheet();
    await fireEvent.changeText(screen.getByTestId('avatar-import-name'), 'Auri');
    await fireEvent.changeText(
      screen.getByTestId('avatar-import-description'),
      'a'.repeat(501),
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('avatar-import-submit'));
    });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.getByText('description.errorTooLong')).toBeTruthy();
  });

  it('rejects a line break or tab before calling the engine', async () => {
    const screen = await renderImportSheet();
    await fireEvent.changeText(screen.getByTestId('avatar-import-name'), 'Auri');
    await fireEvent.changeText(
      screen.getByTestId('avatar-import-description'),
      'first line\nsecond line',
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('avatar-import-submit'));
    });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.getByText('description.errorControlCharacters')).toBeTruthy();
  });

  it('creates the item with the trimmed valid description', async () => {
    mockPick.mockResolvedValue([
      { uri: 'file:///look.png', name: 'look.png', type: 'image/png' },
    ]);
    mockCreate.mockResolvedValue(libraryItem());
    mockImportAssets.mockResolvedValue({
      results: [
        {
          asset: null,
          filename: 'look.png',
          usable: true,
          reasons: [],
          warnings: [],
          flags: {},
        },
      ],
      posterAssetId: null,
      thumbAssetId: null,
      warnings: [],
    });

    const screen = await renderImportSheet();
    await fireEvent.changeText(screen.getByTestId('avatar-import-name'), 'Auri');
    await fireEvent.changeText(
      screen.getByTestId('avatar-import-description'),
      '  Silver hair, moonlit gown  ',
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('avatar-import-pick-files'));
    });
    await waitFor(() => expect(mockPick).toHaveBeenCalled());

    await act(async () => {
      fireEvent.press(screen.getByTestId('avatar-import-submit'));
    });

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Auri',
        description: 'Silver hair, moonlit gown',
      }),
    );
  });
});

describe('AvatarDetailSheet description', () => {
  it('displays the saved description (wrapping, no numberOfLines)', async () => {
    const screen = await render(
      <AvatarDetailSheet
        item={libraryItem() as never}
        onClose={jest.fn()}
        onDelete={jest.fn()}
      />,
    );
    const description = screen.getByTestId('avatar-detail-description');
    expect(description.props.children).toBe('Silver hair, moonlit gown');
    expect(description.props.numberOfLines).toBeUndefined();
  });

  it('shows the no-description copy when empty', async () => {
    const screen = await render(
      <AvatarDetailSheet
        item={libraryItem({ description: '' }) as never}
        onClose={jest.fn()}
        onDelete={jest.fn()}
      />,
    );
    expect(screen.getByTestId('avatar-detail-description').props.children).toBe(
      'library.detail.noDescription',
    );
  });

  it('validates the edit before sending and shows the helper text', async () => {
    const screen = await render(
      <AvatarDetailSheet
        item={libraryItem() as never}
        onClose={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    await fireEvent.press(screen.getByTestId('avatar-detail-edit-description'));
    expect(screen.getByTestId('avatar-detail-description-hint').props.children).toBe(
      'description.hint',
    );

    await fireEvent.changeText(
      screen.getByTestId('avatar-detail-description-input'),
      'bad\tdescription',
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('avatar-detail-description-save'));
    });

    expect(mockUpdate).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('avatar-detail-description-error').props.children,
    ).toBe('description.errorControlCharacters');

    await fireEvent.changeText(
      screen.getByTestId('avatar-detail-description-input'),
      'x'.repeat(501),
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('avatar-detail-description-save'));
    });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('avatar-detail-description-error').props.children,
    ).toBe('description.errorTooLong');
  });

  it('saves a trimmed description and notifies the parent list', async () => {
    const updated = libraryItem({ description: 'Moonlight look' });
    mockUpdate.mockResolvedValue(updated);
    const onUpdated = jest.fn();

    const screen = await render(
      <AvatarDetailSheet
        item={libraryItem({ description: '' }) as never}
        onClose={jest.fn()}
        onDelete={jest.fn()}
        onUpdated={onUpdated}
      />,
    );

    await fireEvent.press(screen.getByTestId('avatar-detail-edit-description'));
    await fireEvent.changeText(
      screen.getByTestId('avatar-detail-description-input'),
      '  Moonlight look  ',
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('avatar-detail-description-save'));
    });

    expect(mockUpdate).toHaveBeenCalledWith('avli-1', {
      description: 'Moonlight look',
    });
    expect(onUpdated).toHaveBeenCalledWith(updated);
    expect(await screen.findByTestId('avatar-detail-description-saved')).toBeTruthy();
    expect(screen.queryByTestId('avatar-detail-description-input')).toBeNull();
  });

  it('shows the engine reject message when the save fails', async () => {
    mockUpdate.mockRejectedValue(
      Object.assign(new Error('description is invalid'), {
        code: 'invalid_description',
        reason: 'description is invalid',
      }),
    );

    const screen = await render(
      <AvatarDetailSheet
        item={libraryItem() as never}
        onClose={jest.fn()}
        onDelete={jest.fn()}
      />,
    );

    await fireEvent.press(screen.getByTestId('avatar-detail-edit-description'));
    await fireEvent.changeText(
      screen.getByTestId('avatar-detail-description-input'),
      'New look',
    );
    await act(async () => {
      fireEvent.press(screen.getByTestId('avatar-detail-description-save'));
    });

    const error = await screen.findByTestId('avatar-detail-description-error');
    expect(String(error.props.children)).toContain(
      'library.detail.descriptionSaveFailed',
    );
    // The editor stays open so the creator can fix and retry.
    expect(screen.getByTestId('avatar-detail-description-input')).toBeTruthy();
  });
});
