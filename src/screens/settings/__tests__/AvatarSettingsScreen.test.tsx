/**
 * AvatarSettingsScreen — the global "Blinking" switch (avatar feature 13-3).
 */

import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockGetAllEntities = jest.fn();
const mockGetEntityAvatarState = jest.fn();

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#7c3aed' },
        background: { base: '#000', surface: '#111', elevated: '#222', hover: '#333' },
        border: { default: '#444' },
        text: { primary: '#fff', secondary: '#ccc', muted: '#888' },
      },
    },
  }),
}));

jest.mock('../../../components/themed/ThemedView', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { ThemedView: ({ children, ...props }: any) => React.createElement(View, props, children) };
});

jest.mock('../../../components/themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    ThemedText: ({ children, ...props }: any) => React.createElement(Text, props, children),
  };
});

jest.mock('../../../components/themed/ThemedCard', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { ThemedCard: ({ children, ...props }: any) => React.createElement(View, props, children) };
});

jest.mock('../../../components/themed/SectionHeader', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { SectionHeader: ({ title }: { title: string }) => React.createElement(Text, null, title) };
});

jest.mock('../../../components/themed/ScreenHeader', () => {
  const React = require('react');
  const { Text, View } = require('react-native');
  return {
    ScreenHeader: ({ title }: { title: string }) => React.createElement(View, null, React.createElement(Text, null, title)),
  };
});

jest.mock('../../../components/settings/SettingsRows', () => {
  const React = require('react');
  const { Text, TouchableOpacity } = require('react-native');
  return {
    SettingsLinkRow: ({ label, onPress, testID }: any) =>
      React.createElement(TouchableOpacity, { onPress, testID }, React.createElement(Text, null, label)),
  };
});

jest.mock('../../../database/repositories', () => ({
  getAllEntities: (...args: unknown[]) => mockGetAllEntities(...args),
}));

jest.mock('../../../services/avatar/avatarService', () => ({
  getEntityAvatarState: (...args: unknown[]) => mockGetEntityAvatarState(...args),
}));

import { AvatarSettingsScreen } from '../AvatarSettingsScreen';
import { avatarStageActions, resetAvatarStageStore } from '../../../store/avatarStageStore';

beforeEach(() => {
  jest.clearAllMocks();
  resetAvatarStageStore();
  mockGetAllEntities.mockResolvedValue([]);
  mockGetEntityAvatarState.mockResolvedValue(null);
});

afterEach(cleanup);

describe('AvatarSettingsScreen — Texture quality', () => {
  it('renders the row under Blinking with all choices and the stored value', async () => {
    avatarStageActions.setTextureQuality('low');
    const view = await render(<AvatarSettingsScreen />);

    expect(view.getByTestId('avatar-settings-texture-quality')).toBeTruthy();
    expect(view.getByText('settings.textureQuality')).toBeTruthy();
    expect(view.getByText('settings.textureQualityHint')).toBeTruthy();
    for (const choice of ['auto', 'high', 'medium', 'low']) {
      expect(view.getByTestId(`avatar-settings-texture-quality-${choice}`)).toBeTruthy();
    }
    expect(
      view.getByTestId('avatar-settings-texture-quality-low').props
        .accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId('avatar-settings-texture-quality-auto').props
        .accessibilityState.selected,
    ).toBe(false);
  });

  it('writes the chosen level to the store', async () => {
    const view = await render(<AvatarSettingsScreen />);
    expect(avatarStageActions.getState().textureQuality).toBe('auto');
    expect(
      view.getByTestId('avatar-settings-texture-quality-auto').props
        .accessibilityState.selected,
    ).toBe(true);

    await act(async () => {
      fireEvent.press(view.getByTestId('avatar-settings-texture-quality-high'));
    });

    expect(avatarStageActions.getState().textureQuality).toBe('high');
    await waitFor(() =>
      expect(
        view.getByTestId('avatar-settings-texture-quality-high').props
          .accessibilityState.selected,
      ).toBe(true),
    );
  });
});

describe('AvatarSettingsScreen — Blinking', () => {
  it('renders the row and switch with the stored value', async () => {
    avatarStageActions.setBlinkEnabled(false);
    const view = await render(<AvatarSettingsScreen />);

    expect(view.getByTestId('avatar-settings-blinking')).toBeTruthy();
    expect(view.getByText('settings.blinking')).toBeTruthy();
    expect(view.getByText('settings.blinkingHint')).toBeTruthy();
    const toggle = view.getByTestId('avatar-settings-blinking-switch');
    expect(toggle.props.value).toBe(false);
    expect(toggle.props.accessibilityLabel).toBe('settings.blinking');
    expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
  });

  it('writes the setting when the switch changes', async () => {
    const view = await render(<AvatarSettingsScreen />);
    const toggle = view.getByTestId('avatar-settings-blinking-switch');
    expect(toggle.props.value).toBe(true);

    await act(async () => {
      fireEvent(toggle, 'valueChange', false);
    });

    expect(avatarStageActions.getState().blinkEnabled).toBe(false);
    await waitFor(() =>
      expect(view.getByTestId('avatar-settings-blinking-switch').props.value).toBe(false),
    );
  });
});
