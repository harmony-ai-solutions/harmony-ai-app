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
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AvatarClientError } from '@soulbitsai/avatar-profile-client';

import {
  AvatarLibraryScreen,
  BundleResultSheet,
  BundleSummarySheet,
  groupLibraryBySet,
  ImportFailureBanner,
  IMPORT_KIND_OPTIONS,
} from '../AvatarLibraryScreen';
import type {
  AvatarLibraryItem,
  AvatarOutfit,
  AvatarSet,
  AvatarSetDetail,
  BundleInspectResult,
  BundleInstallResult,
} from '../../../services/avatar/avatarClient';
import { normalizeImportFailure } from '../../../utils/avatarRejectCodes';

const avatarClient = require('../../../services/avatar/avatarClient');

afterEach(cleanup);
beforeEach(() => {
  jest.clearAllMocks();
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => `t:${key}`,
  }),
}));

jest.mock('@react-navigation/native', () => {
  const ReactLib = require('react');
  return {
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
    useFocusEffect: (callback: () => void) => {
      ReactLib.useEffect(() => callback(), [callback]);
    },
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: jest.fn() }),
}));

jest.mock('../../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));

jest.mock('../../../contexts/BiometricLockContext', () => ({
  useBiometricLock: () => ({ withExternalFlow: (fn: () => unknown) => fn() }),
}));

jest.mock('../../../services/engine/repositories/characters', () => ({
  getAllCharacterProfiles: jest.fn(async () => []),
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

const BUNDLE_SET_FIXTURE: AvatarSet = {
  id: 'avset-1',
  setId: 'soulbits.draconia.default',
  author: 'Soulbits',
  name: 'Draconia — default outfit',
  description: '',
  licence: 'proprietary',
  provenanceJson: '{}',
  bundleSha256: 'abc',
  version: 1,
  profileId: 'prof-1',
  cardProfilesJson: '[]',
  cardSha256: '',
  lastResultJson: '{}',
  createdAt: '2026-12-24T10:00:00Z',
  updatedAt: '2026-12-24T10:00:00Z',
  deletedAt: null,
};

function libraryItem(
  id: string,
  name: string,
  patch: Partial<AvatarLibraryItem> = {},
): AvatarLibraryItem {
  return {
    id,
    name,
    variant: 'rive',
    provenance: {},
    manifest: {},
    createdAt: '2026-12-24T10:00:00Z',
    updatedAt: '2026-12-24T10:00:00Z',
    deletedAt: null,
    ...patch,
  } as AvatarLibraryItem;
}

const DEFAULT_OUTFIT_FIXTURE: AvatarOutfit = {
  id: 'avout-1',
  setId: 'avset-1',
  outfitId: 'default',
  label: 'Default outfit',
  visibility: 'public',
  form: 'r',
  lookItemId: 'avli-default',
  state: null,
  stanceLooks: { seated: 'avli-stance' },
  bodyItemId: null,
  garmentItemIds: [],
  nsfw: false,
  disabled: false,
  wornFirst: true,
  gatingText: '',
  gatingJson: '{}',
  expressionKeys: null,
  stanceKeys: null,
  sortOrder: 0,
  createdAt: '2026-12-24T10:00:00Z',
  updatedAt: '2026-12-24T10:00:00Z',
  deletedAt: null,
};

const SUMMARY_FIXTURE: BundleInspectResult = {
  set: {
    id: 'avset-1',
    name: 'Draconia — default outfit',
    author: 'Soulbits',
    licence: 'proprietary',
  },
  characterCard: true,
  looks: [
    { id: 'avli-default', role: 'look', name: 'Front', variant: 'rive' },
  ],
  outfits: [
    {
      id: 'default',
      label: 'Default outfit',
      lookCount: 2,
      stanceCount: 1,
      nsfw: false,
      disabled: false,
    },
  ],
  wornFirst: 'default',
  counts: { looks: 2, outfits: 1, nsfw: 0, disabled: 0 },
};

const RESULT_FIXTURE: BundleInstallResult = {
  alreadyInstalled: false,
  bundleSha256: 'abc',
  set: {
    rowId: 'avset-1',
    id: 'soulbits.draconia.default',
    author: 'Soulbits',
    name: 'Draconia — default outfit',
    licence: 'proprietary',
    version: 1,
  },
  characterCard: { status: 'changed', profileId: 'prof-1' },
  looks: [],
  outfits: [
    {
      id: 'default',
      rowId: 'avout-1',
      label: 'Default outfit',
      appearanceId: 'avap-1',
      bound: true,
      worn: true,
      nsfw: false,
      disabled: false,
    },
  ],
  counts: {
    looks: 1,
    outfits: 1,
    assetsImported: 0,
    assetsReused: 0,
    nsfw: 0,
    disabled: 0,
  },
  warnings: [],
  code: null,
};

jest.mock('../../../services/avatar/avatarClient', () => ({
  avatarThumbPath: jest.fn(() => null),
  loadAvatarAssetDataUrl: jest.fn(async () => null),
  createLibraryItem: jest.fn(),
  deleteLibraryItem: jest.fn(),
  getLibraryManifest: jest.fn(),
  importLibraryAssets: jest.fn(),
  installLibraryBundle: jest.fn(),
  listLibrary: jest.fn(async () => []),
  listSets: jest.fn(async () => []),
  getSet: jest.fn(),
  inspectBundle: jest.fn(),
  applySetCardAction: jest.fn(async () => ({ action: 'overwrite', profiles: [] })),
  bindSet: jest.fn(),
  updateLibraryItem: jest.fn(),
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

describe('bundle summary and result sheets', () => {
  it('renders the summary from fixtures and offers install/cancel', async () => {
    const onCancel = jest.fn();
    const onInstall = jest.fn();
    const screen = await render(
      <BundleSummarySheet
        summary={SUMMARY_FIXTURE}
        onCancel={onCancel}
        onInstall={onInstall}
      />,
    );

    expect(screen.getByTestId('avatar-bundle-summary')).toBeTruthy();
    expect(screen.getByTestId('avatar-summary-picture')).toBeTruthy();
    expect(screen.getByText('Draconia — default outfit')).toBeTruthy();
    expect(screen.getByTestId('avatar-summary-author').props.children).toBe(
      'Soulbits',
    );
    expect(screen.getByTestId('avatar-summary-licence').props.children).toBe(
      'proprietary',
    );
    expect(screen.getByText('t:bundle.summary.cardYes')).toBeTruthy();
    expect(screen.getByTestId('avatar-summary-outfit-default')).toBeTruthy();
    expect(screen.getByTestId('avatar-summary-counts')).toBeTruthy();
    expect(screen.getByTestId('avatar-summary-worn-first')).toBeTruthy();
    expect(screen.queryByTestId('avatar-summary-details-body')).toBeNull();
    await fireEvent.press(screen.getByTestId('avatar-summary-details'));
    expect(screen.getByTestId('avatar-summary-details-body')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('avatar-bundle-summary-cancel'));
    await fireEvent.press(screen.getByTestId('avatar-bundle-summary-install'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onInstall).toHaveBeenCalledTimes(1);
  });

  it('shows bound/worn state and warnings on the result sheet', async () => {
    const onClose = jest.fn();
    const screen = await render(
      <BundleResultSheet
        result={{ ...RESULT_FIXTURE, warnings: ['unsupported_format_version'] }}
        onClose={onClose}
      />,
    );

    expect(screen.getByTestId('avatar-bundle-result')).toBeTruthy();
    expect(screen.getByText('t:bundle.result.bound')).toBeTruthy();
    expect(screen.getByTestId('avatar-result-worn')).toBeTruthy();
    expect(
      screen.getByTestId('avatar-result-warning-unsupported_format_version'),
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId('avatar-bundle-result-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('offers both card options when the card changed and calls the chosen action', async () => {
    avatarClient.applySetCardAction.mockResolvedValue({
      action: 'copy',
      profiles: [{ profileId: 'prof-2', backupId: null }],
    });
    const screen = await render(
      <BundleResultSheet result={RESULT_FIXTURE} onClose={jest.fn()} />,
    );

    expect(screen.getByTestId('avatar-card-options')).toBeTruthy();
    expect(screen.getByTestId('avatar-card-option-overwrite')).toBeTruthy();
    expect(screen.getByTestId('avatar-card-option-copy')).toBeTruthy();
    expect(screen.getByText('t:bundle.cardChanged.overwriteTitle')).toBeTruthy();
    expect(
      screen.getByText('t:bundle.cardChanged.overwriteConsequence'),
    ).toBeTruthy();
    expect(screen.getByText('t:bundle.cardChanged.copyTitle')).toBeTruthy();
    expect(
      screen.getByText('t:bundle.cardChanged.copyConsequence'),
    ).toBeTruthy();
    // The engine warning stays behind the collapsed Details row.
    expect(screen.queryByTestId('avatar-result-warning-card_changed')).toBeNull();
    await fireEvent.press(
      screen.getByTestId('avatar-card-changed-details-toggle'),
    );
    expect(
      screen.getByTestId('avatar-result-warning-card_changed'),
    ).toBeTruthy();

    await fireEvent.press(screen.getByTestId('avatar-card-option-copy'));
    await waitFor(() => {
      expect(avatarClient.applySetCardAction).toHaveBeenCalledWith(
        'avset-1',
        'copy',
      );
    });
    expect(await screen.findByTestId('avatar-card-action-done')).toBeTruthy();
    expect(screen.getByText('t:bundle.cardChanged.copyDone')).toBeTruthy();
    expect(screen.getByTestId('avatar-bundle-result-close')).toBeTruthy();
  });
});

describe('library grouped by set', () => {
  const detail: AvatarSetDetail = {
    ...BUNDLE_SET_FIXTURE,
    looks: [],
    outfits: [DEFAULT_OUTFIT_FIXTURE],
  };

  it('lists a set once with its looks inside and hides garment/stance entries', () => {
    const items = [
      libraryItem('avli-default', 'Front', {
        setRowId: 'avset-1',
        lookId: 'front',
        role: 'look',
      }),
      libraryItem('avli-stance', 'Seated', {
        setRowId: 'avset-1',
        lookId: 'seated',
        role: 'look',
      }),
      libraryItem('avli-garment', 'Dress garment', {
        setRowId: 'avset-1',
        role: 'garment',
      }),
      libraryItem('avli-body', 'Body', {
        setRowId: 'avset-1',
        role: 'body',
      }),
      libraryItem('avli-loose', 'Loose look'),
    ];

    const grouped = groupLibraryBySet(
      items,
      [BUNDLE_SET_FIXTURE],
      [detail],
    );

    expect(grouped.sets).toHaveLength(1);
    expect(grouped.sets[0].looks.map(look => look.id)).toEqual([
      'avli-default',
    ]);
    expect(grouped.loose.map(item => item.id)).toEqual(['avli-loose']);
  });

  it('renders the set once on the library screen with only its looks', async () => {
    avatarClient.listLibrary.mockResolvedValue([
      libraryItem('avli-default', 'Front', {
        setRowId: 'avset-1',
        lookId: 'front',
        role: 'look',
      }),
      libraryItem('avli-stance', 'Seated', {
        setRowId: 'avset-1',
        lookId: 'seated',
        role: 'look',
      }),
      libraryItem('avli-garment', 'Dress garment', {
        setRowId: 'avset-1',
        role: 'garment',
      }),
      libraryItem('avli-loose', 'Loose look'),
    ]);
    avatarClient.listSets.mockResolvedValue([BUNDLE_SET_FIXTURE]);
    avatarClient.getSet.mockResolvedValue(detail);

    const screen = await render(<AvatarLibraryScreen />);
    expect(await screen.findByTestId('avatar-library-set-avset-1')).toBeTruthy();
    expect(
      await screen.findByTestId('avatar-library-set-look-avli-default'),
    ).toBeTruthy();
    expect(
      screen.queryByTestId('avatar-library-set-look-avli-stance'),
    ).toBeNull();
    expect(
      screen.queryByTestId('avatar-library-set-look-avli-garment'),
    ).toBeNull();
    expect(screen.queryByTestId('avatar-library-item-avli-garment')).toBeNull();
    expect(screen.getByTestId('avatar-library-item-avli-loose')).toBeTruthy();
  });
});
