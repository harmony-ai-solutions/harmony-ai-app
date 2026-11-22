/**
 * ExpressionEditorScreen — tiered editor structure (avatar feature 5-2).
 *
 * The owner ruling for the app is "simple by default, advanced as an
 * IN-SECTION expander" (not a basic-only surface, not a separate wizard). This
 * suite pins that shape and that every edit path goes through the shared 2-2
 * model:
 *
 *   - a stored document renders the core-9 rows and the header summary;
 *   - the Advanced sections (idle builder, variants, JSON) are absent until the
 *     expander is pressed, then appear in place;
 *   - flipping a core switch is a MODEL edit (undo becomes available, the
 *     summary/rows follow), never a local copy;
 *   - saving hands the model's serialized JSON to `saveExpressionSet`.
 */

import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/react-native';

import { ExpressionEditorScreen } from '../ExpressionEditorScreen';
import {
  loadExpressionSetSource,
  saveExpressionSet,
} from '../../../services/avatar/avatarClient';

afterEach(cleanup);
beforeEach(() => {
  cleanup();
  jest.clearAllMocks();
});

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: { profileId: 'prof-1', profileName: 'Auri' } }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (options && typeof options === 'object') {
        // Surface the mode so assertions can tell the bounds hint apart.
        return `${key}:${JSON.stringify(options)}`;
      }
      return key;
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
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa' },
        status: { success: '#22c55e', warning: '#f59e0b', error: '#ef4444' },
      },
    },
  }),
}));

jest.mock('../../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));

jest.mock('../../../contexts/BiometricLockContext', () => ({
  useBiometricLock: () => ({ withExternalFlow: (fn: () => unknown) => fn() }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return ({ name, ...props }: { name: string }) =>
    React.createElement(Text, props, name);
});

jest.mock('../../../components/themed/ScreenHeader', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ScreenHeader: ({
      title,
      subtitle,
      right,
    }: {
      title: string;
      subtitle?: string;
      right?: unknown;
    }) =>
      React.createElement(
        View,
        { testID: 'screen-header' },
        React.createElement(Text, null, title),
        subtitle ? React.createElement(Text, null, subtitle) : null,
        right as never,
      ),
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
      disabled,
      testID,
    }: {
      label: string;
      onPress: () => void;
      disabled?: boolean;
      testID?: string;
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

jest.mock('../../../components/themed/ThemedCard', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedCard: ({ children, ...props }: Record<string, unknown>) =>
      React.createElement(View, props, children as never),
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
    }: {
      label: string;
      onPress: () => void;
      disabled?: boolean;
      selected?: boolean;
      testID?: string;
    }) =>
      React.createElement(
        TouchableOpacity,
        {
          onPress,
          disabled,
          testID,
          accessibilityState: { disabled: !!disabled, selected: !!selected },
        },
        React.createElement(Text, null, label),
      ),
  };
});

jest.mock('../../../services/avatar/avatarClient', () => ({
  loadExpressionSetSource: jest.fn(),
  saveExpressionSet: jest.fn(),
}));

const mockedLoadSource = loadExpressionSetSource as jest.Mock;
const mockedSave = saveExpressionSet as jest.Mock;

const STORED = JSON.stringify({
  version: 1,
  entries: [
    { key: 'joy', kind: 'expression', source: 'core' },
    {
      key: 'smirk',
      kind: 'expression',
      source: 'custom',
      description: 'One corner of the mouth up.',
    },
  ],
  idle_rules: [
    { when: { emotion: 'joy', op: '>=', value: 7 }, then: { key: 'joy' } },
  ],
});

function primeLoad(raw: unknown = STORED) {
  mockedLoadSource.mockResolvedValue({
    profile: { id: 'prof-1', extensions: '{}' },
    raw,
  });
}

describe('ExpressionEditorScreen', () => {
  it('renders the core-9 rows and the document summary (simple tier)', async () => {
    primeLoad();

    const screen = await render(<ExpressionEditorScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('expression-core-joy')).toBeTruthy();
    });
    expect(screen.getByTestId('expression-core-neutral')).toBeTruthy();
    expect(screen.getByTestId('expression-summary')).toBeTruthy();
    expect(screen.getByTestId('expression-custom-smirk')).toBeTruthy();
    expect(screen.getByTestId('expression-rule-0')).toBeTruthy();
    // Advanced tools stay collapsed by default.
    expect(screen.queryByTestId('expression-idle-builder')).toBeNull();
    expect(screen.queryByTestId('expression-json-draft')).toBeNull();
  });

  it('expands the advanced tools IN SECTION when the expander is pressed', async () => {
    primeLoad();

    const screen = await render(<ExpressionEditorScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('expression-advanced-toggle')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('expression-advanced-toggle'));
    });

    expect(screen.getByTestId('expression-idle-builder')).toBeTruthy();
    expect(screen.getByTestId('expression-variants-joy')).toBeTruthy();
    expect(screen.getByTestId('expression-json-draft')).toBeTruthy();
    expect(screen.getByTestId('expression-export-json')).toBeTruthy();
    // The simple sections are still there — it is an expander, not a tab swap.
    expect(screen.getByTestId('expression-core-joy')).toBeTruthy();
  });

  it('routes a custom-entry removal through the model (undo becomes available)', async () => {
    primeLoad();

    const screen = await render(<ExpressionEditorScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('expression-remove-smirk')).toBeTruthy(),
    );

    expect(
      screen.getByTestId('expression-undo').props.accessibilityState?.disabled,
    ).toBe(true);

    await act(async () => {
      fireEvent.press(screen.getByTestId('expression-remove-smirk'));
    });

    // The model committed the edit → the row is gone and undo is live.
    expect(screen.queryByTestId('expression-custom-smirk')).toBeNull();
    expect(
      screen.getByTestId('expression-undo').props.accessibilityState?.disabled,
    ).toBe(false);
  });

  it('surfaces the model issue codes for a rejected JSON import', async () => {
    primeLoad();

    const screen = await render(<ExpressionEditorScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('expression-advanced-toggle')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('expression-advanced-toggle'));
    });
    await act(async () => {
      fireEvent.changeText(
        screen.getByTestId('expression-json-draft'),
        JSON.stringify({
          version: 1,
          entries: [{ key: 'smirk', kind: 'expression' }],
          idle_rules: [],
        }),
      );
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('expression-import-json'));
    });

    // The engine-facing code stays visible — the UI never invents its own.
    expect(screen.getByTestId('expression-json-issues')).toBeTruthy();
    expect(screen.getByText(/expression_entry_description/)).toBeTruthy();
  });

  it('saves the model-serialized document through saveExpressionSet', async () => {
    primeLoad();
    mockedSave.mockResolvedValue({ id: 'prof-1' });

    const screen = await render(<ExpressionEditorScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('expression-save')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('expression-save'));
    });

    expect(mockedSave).toHaveBeenCalledWith(
      'prof-1',
      expect.objectContaining({ version: 1 }),
      expect.any(String),
    );
    const [, , json] = mockedSave.mock.calls[0];
    expect(
      JSON.parse(json).entries.map((entry: { key: string }) => entry.key),
    ).toContain('smirk');
  });
});
