/**
 * CharacterAppearancesScreen — phone binding rules (avatar feature 5-2).
 *
 * Drives the screen through RNTL with the avatar client mocked (no engine), the
 * same harness the other screen suites use. Pins the behaviour a creator
 * comparing with the desktop depends on:
 *
 *   - bindings render with their active state, and the filtered picker never
 *     offers an item that is already bound;
 *   - picking an item opens the inline editor and SAVE is blocked while the
 *     gating text breaks the shared lint (the model's rule, shown verbatim);
 *   - activating one binding PUTs `is_active` (the engine enforces one-active
 *     inside its own transaction);
 *   - the expression editor shortcut carries the profile id.
 */

import React from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/react-native';

import { CharacterAppearancesScreen } from '../CharacterAppearancesScreen';
import {
  createAppearance,
  deleteAppearance,
  getSet,
  listAppearances,
  listLibrary,
  listSets,
  loadExpressionSetSource,
  updateAppearance,
} from '../../../services/avatar/avatarClient';

const mockGetEntityByCharacterProfileId = jest.fn();
const mockResolvePersonaId = jest.fn();
const mockGetGlobalImpersonatedEntity = jest.fn();
const mockGetEntityRelationship = jest.fn();

jest.mock('../../../database/repositories', () => ({
  getEntityByCharacterProfileId: (...args: unknown[]) =>
    mockGetEntityByCharacterProfileId(...args),
  resolvePersonaId: (...args: unknown[]) => mockResolvePersonaId(...args),
}));

jest.mock('../../../services/ChatPreferencesService', () => ({
  __esModule: true,
  default: {
    getGlobalImpersonatedEntity: (...args: unknown[]) =>
      mockGetGlobalImpersonatedEntity(...args),
  },
}));

jest.mock('../../../services/avatar/avatarService', () => ({
  getEntityRelationship: (...args: unknown[]) =>
    mockGetEntityRelationship(...args),
}));

afterEach(cleanup);
beforeEach(() => {
  cleanup();
  jest.clearAllMocks();
  mockGetEntityByCharacterProfileId.mockResolvedValue({ id: 'ent-1' });
  mockResolvePersonaId.mockResolvedValue('user');
  mockGetGlobalImpersonatedEntity.mockResolvedValue(null);
  mockGetEntityRelationship.mockResolvedValue({
    entityId: 'ent-1',
    partnerId: 'user',
    hasHistory: true,
    unlocks: ['avli-1', 'avli-2'],
    tierBadge: 'close',
  });
});

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockShowAlert = jest.fn();

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
    useRoute: () => ({
      params: { profileId: 'prof-1', profileName: 'Auri' },
    }),
    useFocusEffect: (cb: () => void) => {
      React.useEffect(cb, [cb]);
    },
  };
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (options && typeof options === 'object' && 'count' in options) {
        return `${key}:${String(options.count)}`;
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

jest.mock('jsdom', () => ({}), { virtual: true });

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
        glass: { borderGradientStart: '#333', borderGradientEnd: '#666' },
      },
    },
  }),
}));

jest.mock('../../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: mockShowAlert }),
}));

jest.mock('../../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: jest.fn() }),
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
    ScreenHeader: ({ title, right }: { title: string; right?: unknown }) =>
      React.createElement(
        View,
        { testID: 'screen-header' },
        React.createElement(Text, null, title),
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

jest.mock('../../../components/themed/ThemedEmptyState', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ThemedEmptyState: ({
      title,
      action,
      testID,
    }: {
      title: string;
      action?: unknown;
      testID?: string;
    }) =>
      React.createElement(
        View,
        { testID: testID ?? 'empty-state' },
        React.createElement(Text, null, title),
        action as never,
      ),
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
  listAppearances: jest.fn(),
  listLibrary: jest.fn(),
  listSets: jest.fn(async () => []),
  getSet: jest.fn(),
  loadExpressionSetSource: jest.fn(),
  createAppearance: jest.fn(),
  updateAppearance: jest.fn(),
  deleteAppearance: jest.fn(),
}));

const mockedListAppearances = listAppearances as jest.Mock;
const mockedListLibrary = listLibrary as jest.Mock;
const mockedListSets = listSets as jest.Mock;
const mockedGetSet = getSet as jest.Mock;
const mockedLoadSource = loadExpressionSetSource as jest.Mock;
const mockedCreate = createAppearance as jest.Mock;
const mockedUpdate = updateAppearance as jest.Mock;
const mockedDelete = deleteAppearance as jest.Mock;

beforeEach(() => {
  mockedListSets.mockResolvedValue([]);
  mockedGetSet.mockResolvedValue(null);
});

const appearance = (overrides: Record<string, unknown> = {}) => ({
  id: 'avap-1',
  characterProfileId: 'prof-1',
  libraryItemId: 'avli-1',
  label: 'Default',
  gatingText: '',
  visibility: 'public',
  expressionKeys: null,
  stanceKeys: null,
  isActive: true,
  sortOrder: 0,
  createdAt: '2026-11-22T10:00:00Z',
  updatedAt: '2026-11-22T10:00:00Z',
  deletedAt: null,
  ...overrides,
});

const item = (overrides: Record<string, unknown> = {}) => ({
  id: 'avli-1',
  name: 'Auri',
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

function primeLoads(
  appearances: unknown[] = [appearance()],
  items: unknown[] = [item(), item({ id: 'avli-2', name: 'Bramble' })],
  unlocks: string[] = ['avli-1', 'avli-2'],
) {
  mockedListAppearances.mockResolvedValue(appearances);
  mockedListLibrary.mockResolvedValue(items);
  mockedLoadSource.mockResolvedValue({
    profile: { id: 'prof-1', extensions: '{}' },
    raw: null,
  });
  mockGetEntityRelationship.mockResolvedValue({
    entityId: 'ent-1',
    partnerId: 'user',
    hasHistory: true,
    unlocks,
    tierBadge: 'close',
  });
}

function outfitRow(id: string, lookItemId: string, label: string) {
  return {
    id,
    outfitId: id,
    label,
    form: 'r',
    lookItemId,
    bodyItemId: null,
    garmentItemIds: [],
  };
}

function primeOutfits(relationship: Record<string, unknown>) {
  primeLoads([
    appearance({
      id: 'avap-1',
      outfitRowId: 'avout-1',
      libraryItemId: 'avli-1',
    }),
    appearance({
      id: 'avap-2',
      outfitRowId: 'avout-2',
      libraryItemId: 'avli-2',
      label: 'Bramble',
      isActive: false,
      sortOrder: 1,
    }),
  ]);
  mockGetEntityRelationship.mockResolvedValue({
    entityId: 'ent-1',
    partnerId: 'user',
    hasHistory: true,
    tierBadge: 'close',
    ...relationship,
  });
  mockedListSets.mockResolvedValue([
    { id: 'avset-1', name: 'Draconia', outfitIds: [] },
  ]);
  mockedGetSet.mockResolvedValue({
    id: 'avset-1',
    name: 'Draconia',
    looks: [],
    outfits: [
      outfitRow('avout-1', 'avli-1', 'Default outfit'),
      outfitRow('avout-2', 'avli-2', 'Bramble outfit'),
    ],
  });
}

async function openOutfitPicker() {
  const screen = await render(<CharacterAppearancesScreen />);
  await waitFor(() =>
    expect(screen.getByTestId('appearances-add')).toBeTruthy(),
  );
  await act(async () => {
    fireEvent.press(screen.getByTestId('appearances-add'));
  });
  await waitFor(() =>
    expect(screen.getByTestId('avatar-outfit-avout-1')).toBeTruthy(),
  );
  return screen;
}

describe('CharacterAppearancesScreen', () => {
  it('renders the bindings with their active state', async () => {
    primeLoads();

    const screen = await render(<CharacterAppearancesScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('appearance-avap-1')).toBeTruthy();
    });
    expect(screen.getByTestId('appearance-active-avap-1')).toBeTruthy();
    expect(screen.getByText('bindings.boundTo')).toBeTruthy();
    expect(mockedListAppearances).toHaveBeenCalledWith('prof-1');
  });

  it('lists an empty state when the character has no binding', async () => {
    primeLoads([], [item()]);

    const screen = await render(<CharacterAppearancesScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('appearances-empty')).toBeTruthy();
    });
  });

  it('disables an already-bound item in the library picker', async () => {
    primeLoads();

    const screen = await render(<CharacterAppearancesScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('appearances-add')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('appearances-add'));
    });

    const bound = screen.getByTestId('appearance-picker-item-avli-1');
    const free = screen.getByTestId('appearance-picker-item-avli-2');
    expect(bound.props.accessibilityState.disabled).toBe(true);
    expect(free.props.accessibilityState.disabled).toBe(false);
  });

  it('shows the library item description on the binding and in the picker', async () => {
    primeLoads([appearance()], [
      item({ description: 'Silver silk, moonlit hem' }),
      item({ id: 'avli-2', name: 'Bramble', description: 'Autumn leaves' }),
    ]);

    const screen = await render(<CharacterAppearancesScreen />);
    expect(await screen.findByTestId('appearance-description-avap-1')).toBeTruthy();
    expect(screen.getByText('Silver silk, moonlit hem')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByTestId('appearances-add'));
    });
    const pickerDescription = screen.getByTestId(
      'appearance-picker-description-avli-2',
    );
    expect(pickerDescription.props.children).toBe('Autumn leaves');
    // Descriptions wrap freely (no numberOfLines) for 200 % font scale.
    expect(pickerDescription.props.numberOfLines).toBeUndefined();
    expect(
      screen.getByTestId('appearance-description-avap-1').props.numberOfLines,
    ).toBeUndefined();
  });

  it('lists only unlocked outfits and never shows gate text, lock hints or unlock copy', async () => {
    primeLoads(
      [
        appearance({
          gatingText: 'Reach close to unlock this secret outfit',
        }),
        appearance({
          id: 'avap-locked',
          libraryItemId: 'avli-3',
          label: 'Locked Dress',
          gatingText: 'Reach close to unlock',
          isActive: false,
          sortOrder: 1,
        }),
        appearance({
          id: 'avap-locked-only',
          libraryItemId: 'avli-4',
          label: 'Hidden Cape',
          gatingText: 'Trusted hearts only',
          isActive: false,
          sortOrder: 2,
        }),
      ],
      [
        item({ description: 'Silver silk' }),
        item({ id: 'avli-2', name: 'Bramble' }),
        item({ id: 'avli-3', name: 'Locked Dress' }),
        item({ id: 'avli-4', name: 'Hidden Cape' }),
      ],
      ['avli-1', 'avli-2'],
    );

    const screen = await render(<CharacterAppearancesScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('appearance-avap-1')).toBeTruthy(),
    );

    // Locked bindings are absent entirely.
    expect(screen.queryByTestId('appearance-avap-locked')).toBeNull();
    expect(screen.queryByTestId('appearance-avap-locked-only')).toBeNull();
    // No gate text or locked/unlock explanations anywhere.
    expect(screen.queryByText(/unlock/i)).toBeNull();
    expect(screen.queryByText(/locked/i)).toBeNull();
    expect(screen.queryByText(/reach close/i)).toBeNull();
    expect(screen.queryByText(/trusted hearts/i)).toBeNull();

    // The picker only offers unlocked library items.
    await act(async () => {
      fireEvent.press(screen.getByTestId('appearances-add'));
    });
    expect(screen.getByTestId('appearance-picker-item-avli-1')).toBeTruthy();
    expect(screen.getByTestId('appearance-picker-item-avli-2')).toBeTruthy();
    expect(screen.queryByTestId('appearance-picker-item-avli-3')).toBeNull();
    expect(screen.queryByTestId('appearance-picker-item-avli-4')).toBeNull();

    await act(async () => {
      fireEvent.press(screen.getByTestId('appearance-picker-item-avli-2'));
    });
    expect(screen.getByTestId('appearance-editor')).toBeTruthy();
    // The editor exposes no gate text authoring field.
    expect(screen.queryByTestId('appearance-editor-gating')).toBeNull();
    expect(screen.queryByText(/reach close/i)).toBeNull();
  });

  it('shows the empty state when no bound outfit is unlocked', async () => {
    primeLoads([appearance()], [item()], []);

    const screen = await render(<CharacterAppearancesScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('appearances-empty')).toBeTruthy(),
    );
    expect(screen.queryByTestId('appearance-avap-1')).toBeNull();
    expect(screen.queryByText(/unlock/i)).toBeNull();
  });

  it('uses available_designs when it is an array of strings even if unlocks is empty', async () => {
    primeOutfits({
      unlocks: [],
      available_designs: ['avout-1'],
    });

    const screen = await openOutfitPicker();

    expect(screen.getByTestId('appearance-avap-1')).toBeTruthy();
    expect(screen.queryByTestId('appearance-avap-2')).toBeNull();
    expect(screen.getByTestId('avatar-outfit-avout-1')).toBeTruthy();
    expect(screen.queryByTestId('avatar-outfit-avout-2')).toBeNull();
  });

  it('behaves as before when available_designs is absent', async () => {
    primeOutfits({ unlocks: ['avout-1'] });

    const screen = await openOutfitPicker();

    expect(screen.getByTestId('appearance-avap-1')).toBeTruthy();
    expect(screen.queryByTestId('appearance-avap-2')).toBeNull();
    expect(screen.getByTestId('avatar-outfit-avout-1')).toBeTruthy();
    expect(screen.queryByTestId('avatar-outfit-avout-2')).toBeNull();
  });

  it('does not show an outfit in neither available_designs nor unlocks', async () => {
    primeOutfits({
      unlocks: ['avout-1'],
      available_designs: ['avout-1'],
    });

    const screen = await openOutfitPicker();

    expect(screen.getByTestId('appearance-avap-1')).toBeTruthy();
    expect(screen.queryByTestId('appearance-avap-2')).toBeNull();
    expect(screen.getByTestId('avatar-outfit-avout-1')).toBeTruthy();
    expect(screen.queryByTestId('avatar-outfit-avout-2')).toBeNull();
  });

  it('falls back to unlocks when available_designs is not an array of strings', async () => {
    primeOutfits({
      unlocks: ['avout-1'],
      available_designs: ['avout-2', 7],
    });

    const screen = await openOutfitPicker();

    expect(screen.getByTestId('appearance-avap-1')).toBeTruthy();
    expect(screen.queryByTestId('appearance-avap-2')).toBeNull();
    expect(screen.getByTestId('avatar-outfit-avout-1')).toBeTruthy();
    expect(screen.queryByTestId('avatar-outfit-avout-2')).toBeNull();
  });

  it('falls back to unlocks when available_designs is not an array', async () => {
    primeOutfits({
      unlocks: ['avout-1'],
      available_designs: 'avout-2',
    });

    const screen = await openOutfitPicker();

    expect(screen.getByTestId('appearance-avap-1')).toBeTruthy();
    expect(screen.queryByTestId('appearance-avap-2')).toBeNull();
    expect(screen.getByTestId('avatar-outfit-avout-1')).toBeTruthy();
    expect(screen.queryByTestId('avatar-outfit-avout-2')).toBeNull();
  });

  it('creates the binding with the chosen library item', async () => {
    primeLoads();
    mockedCreate.mockResolvedValue(
      appearance({ id: 'avap-2', libraryItemId: 'avli-2' }),
    );

    const screen = await render(<CharacterAppearancesScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('appearances-add')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('appearances-add'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('appearance-picker-item-avli-2'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('appearance-editor-save'));
    });

    expect(mockedCreate).toHaveBeenCalledWith(
      'prof-1',
      expect.objectContaining({
        libraryItemId: 'avli-2',
        visibility: '',
        expressionKeys: null,
      }),
    );
    const createPayload = mockedCreate.mock.calls[0][1];
    expect(createPayload).not.toHaveProperty('gatingText');
  });

  it('activates a binding through is_active', async () => {
    primeLoads([
      appearance(),
      appearance({
        id: 'avap-2',
        label: 'Storm',
        isActive: false,
        sortOrder: 1,
      }),
    ]);
    mockedUpdate.mockResolvedValue(
      appearance({ id: 'avap-2', isActive: true }),
    );

    const screen = await render(<CharacterAppearancesScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('appearance-toggle-avap-2')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('appearance-toggle-avap-2'));
    });

    expect(mockedUpdate).toHaveBeenCalledWith('prof-1', 'avap-2', {
      isActive: true,
    });
  });

  it('opens the tiered expression editor with the same profile', async () => {
    primeLoads();

    const screen = await render(<CharacterAppearancesScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('appearances-open-expressions')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('appearances-open-expressions'));
    });

    expect(mockNavigate).toHaveBeenCalledWith('ExpressionEditor', {
      profileId: 'prof-1',
      profileName: 'Auri',
    });
  });

  it('removes a binding through the destructive confirm', async () => {
    primeLoads();
    mockedDelete.mockResolvedValue({ status: 'deleted', id: 'avap-1' });

    const screen = await render(<CharacterAppearancesScreen />);
    await waitFor(() =>
      expect(screen.getByTestId('appearance-remove-avap-1')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('appearance-remove-avap-1'));
    });

    expect(mockShowAlert).toHaveBeenCalled();
    const buttons = mockShowAlert.mock.calls[0][2] as Array<{
      style?: string;
      onPress?: () => void;
    }>;
    const destructive = buttons.find(button => button.style === 'destructive');
    expect(destructive).toBeTruthy();

    await act(async () => {
      destructive?.onPress?.();
    });

    expect(mockedDelete).toHaveBeenCalledWith('prof-1', 'avap-1');
  });
});
