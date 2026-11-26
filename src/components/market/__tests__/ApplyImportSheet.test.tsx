/**
 * ApplyImportSheet — per-kind apply/import honesty.
 *
 * ── Contract these tests pin ─────────────────────────────────────────────
 *
 *   • an OVERWRITE confirm fires ONLY when the target is already non-empty
 *     (vanishing content must never be surprising — T-09.1-10-01)
 *   • the confirmation COPY matches the action: a text_pack APPEND says
 *     "add / nothing is removed", never "replace what's there" (T-09.1-10, the
 *     09.1-10 append-vs-replace fix)
 *   • a CANCELLED confirm is SILENT — no failure message, target untouched
 *     (the `APPLY_CANCELLED` sentinel)
 *   • text_pack writes character_book / base_prompt and NEVER the character
 *     `description` (the legacy write the plan prohibited)
 *
 * The sheet is mounted directly with the exact props `ContentAssetScreen`
 * passes, and `showAlert` is captured so the confirm path is drivable.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';

import { ApplyImportSheet } from '../ApplyImportSheet';
import type { DecodedAsset } from '../../../utils/marketAssetPayload';

// ── Alert capture ─────────────────────────────────────────────────────────

interface AlertButton {
  text: string;
  style?: string;
  onPress?: () => void;
}
type ShowAlertArgs = [string, string, AlertButton[]?, Record<string, unknown>?];
let mockAlerts: ShowAlertArgs[] = [];
const mockShowAlert = jest.fn((...args: ShowAlertArgs) => {
  mockAlerts.push(args);
});

jest.mock('../../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: mockShowAlert }),
}));

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        background: { base: '#0f0f1a', surface: '#151d30' },
        accent: { primary: '#7c3aed' },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        status: { success: '#22c55e', warning: '#f59e0b', error: '#ef4444', info: '#3b82f6' },
      },
    },
    importTheme: jest.fn(async () => undefined),
  }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('../../../utils/colorUtils', () => ({ hexToRgba: (hex: string) => hex }));

jest.mock('../../../components/themed/ThemedButton', () => {
  const React2 = require('react');
  const { Text, Pressable } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({ label, onPress, disabled }: any) =>
      React2.createElement(
        Pressable,
        {
          testID: `btn:${label}`,
          onPress: () => onPress?.(),
          accessibilityState: { disabled: !!disabled },
        },
        React2.createElement(Text, null, label),
      ),
  };
});
jest.mock('../../../components/themed/ThemedText', () => {
  const React2 = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, ...p }: any) => React2.createElement(Text, p, children),
  };
});
jest.mock('../../../components/themed/ThemedGradient', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedGradient: ({ style }: any) => React2.createElement(View, { style }),
  };
});

// ── Repository / engine doubles ───────────────────────────────────────────

const mockGetUserCharacterProfiles = jest.fn();
const mockGetCharacterProfile = jest.fn();
const mockUpdateCharacterProfile = jest.fn(async (p: unknown) => p);
const mockCreateCharacterProfile = jest.fn();
const mockCreateCharacterImage = jest.fn();

jest.mock('../../../database/repositories', () => ({
  getUserCharacterProfiles: (includeDeleted?: boolean) =>
    mockGetUserCharacterProfiles(includeDeleted),
  getCharacterProfile: (id: string) => mockGetCharacterProfile(id),
  updateCharacterProfile: (p: unknown) => mockUpdateCharacterProfile(p),
  createCharacterProfile: (p: unknown) => mockCreateCharacterProfile(p),
  createCharacterImage: (i: unknown) => mockCreateCharacterImage(i),
  deleteCharacterImage: jest.fn(),
}));

jest.mock('../../../services/engine/EngineApiClient', () => ({
  engineApiClient: {
    listVoiceConfigs: jest.fn(async () => ({ voices: [] })),
    listPresets: jest.fn(async () => ({ presets: [] })),
    createVoiceConfig: jest.fn(async () => ({})),
    updateVoiceConfig: jest.fn(async () => ({})),
    savePreset: jest.fn(async () => ({})),
  },
}));

jest.mock('../../../components/character-card/lorebook', () => ({
  parseLorebook: jest.fn(),
}));
import { parseLorebook } from '../../../components/character-card/lorebook';
const mockedParseLorebook = parseLorebook as unknown as jest.Mock;

// ── Fixtures ──────────────────────────────────────────────────────────────

const character = {
  id: 'char-1',
  name: 'Hero',
  description: 'Original description — MUST NOT CHANGE',
  personality: 'brave',
  base_prompt: '',
  scenario: '',
  character_book: '',
  mes_example: '',
  voice_characteristics: '',
  typing_speed_wpm: 0,
  audio_response_chance_percent: 0,
  vision_config_id: null,
  lifecycle_config: '{}',
  created_at: new Date(),
  updated_at: new Date(),
  deleted_at: null,
};

/** A decoded text pack with one entry. */
const textPack = (): DecodedAsset => ({
  kind: 'text_pack',
  payload: {
    kind: 'text_pack',
    name: 'Lore',
    entries: [{ keys: ['dragon'], content: 'Dragons hoard gold.', enabled: true }],
  },
  rawText: '{}',
});

const baseProps = {
  visible: true,
  kind: 'text_pack' as const,
  title: 'Lore Pack',
  decoded: textPack(),
  onClose: jest.fn(),
  onApplied: jest.fn(),
};

/** Mount, wait for targets, select the character. */
async function mountAndSelectTarget(overrides: Partial<typeof baseProps> = {}) {
  const view = await render(<ApplyImportSheet {...baseProps} {...overrides} />);
  const target = await view.findByText('Hero');
  await act(async () => {
    fireEvent.press(target);
  });
  return view;
}

afterEach(cleanup);
beforeEach(() => {
  jest.clearAllMocks();
  mockAlerts = [];
  mockGetUserCharacterProfiles.mockResolvedValue([character]);
  mockGetCharacterProfile.mockResolvedValue(character);
  // Default: an EMPTY lorebook.
  mockedParseLorebook.mockReturnValue(undefined);
});

// ── Overwrite confirm fires only when the target is non-empty ────────────

describe('ApplyImportSheet — the confirm fires ONLY on a non-empty target', () => {
  it('an EMPTY lorebook applies with NO confirmation dialog', async () => {
    mockedParseLorebook.mockReturnValue(undefined); // empty
    const view = await mountAndSelectTarget();

    await act(async () => {
      fireEvent.press(view.getByTestId('btn:applyConfirm'));
    });

    await waitFor(() => expect(baseProps.onApplied).toHaveBeenCalled());
    // Nothing was there to lose → no prompt was needed.
    expect(mockShowAlert).not.toHaveBeenCalled();
  });

  it('a NON-EMPTY lorebook asks first, and the copy says it ADDS (append), not replaces', async () => {
    // Existing entries → `hasExistingContent` is true.
    mockedParseLorebook.mockReturnValue({ entries: [{ keys: ['old'], content: 'old' }] });
    const view = await mountAndSelectTarget();

    await act(async () => {
      fireEvent.press(view.getByTestId('btn:applyConfirm'));
    });

    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledTimes(1));

    const [title, body, , options] = mockAlerts[0];
    // APPEND wording — the 09.1-10 fix. It must NOT claim a replacement.
    expect(title).toContain('appendConfirmTitle');
    expect(title).not.toContain('overwriteConfirmTitle');
    expect(body).toBe('appendConfirmBody');
    expect(body).not.toBe('overwriteConfirmBody');
    expect((options as { icon?: string })?.icon).toBe('alert-outline');
  });

  it('the PROMPT destination with an empty base_prompt applies without a dialog', async () => {
    const view = await mountAndSelectTarget();
    // Switch destination to the prompt target.
    await act(async () => {
      fireEvent.press(view.getByText('applyTargetFieldPrompt'));
    });
    await act(async () => {
      fireEvent.press(view.getByTestId('btn:applyConfirm'));
    });

    await waitFor(() => expect(baseProps.onApplied).toHaveBeenCalled());
    expect(mockShowAlert).not.toHaveBeenCalled();
  });

  it('the PROMPT destination with existing text asks first, in APPEND wording', async () => {
    mockGetCharacterProfile.mockResolvedValue({ ...character, base_prompt: 'Existing prompt' });
    mockGetUserCharacterProfiles.mockResolvedValue([character]);
    const view = await mountAndSelectTarget();

    await act(async () => {
      fireEvent.press(view.getByText('applyTargetFieldPrompt'));
    });
    await act(async () => {
      fireEvent.press(view.getByTestId('btn:applyConfirm'));
    });

    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledTimes(1));
    const [title] = mockAlerts[0];
    expect(title).toContain('appendConfirmTitle');
    expect(title).not.toContain('overwriteConfirmTitle');
  });
});

// ── Cancel is SILENT ─────────────────────────────────────────────────────

describe('ApplyImportSheet — a cancelled confirm is silent', () => {
  it('cancelling writes nothing, reports nothing, and KEEPS the sheet open', async () => {
    mockedParseLorebook.mockReturnValue({ entries: [{ keys: ['old'], content: 'old' }] });
    const view = await mountAndSelectTarget();

    await act(async () => {
      fireEvent.press(view.getByTestId('btn:applyConfirm'));
    });
    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledTimes(1));

    // Press the CANCEL button of the confirm.
    const buttons = mockAlerts[0][2] as AlertButton[];
    const cancel = buttons.find(b => b.style === 'cancel');
    expect(cancel).toBeDefined();
    await act(async () => {
      cancel!.onPress?.();
    });

    // Success was never reported…
    expect(baseProps.onApplied).not.toHaveBeenCalled();
    // …no target was written…
    expect(mockUpdateCharacterProfile).not.toHaveBeenCalled();
    // …and NO failure message is shown (the sentinel swallows the "cancel").
    await waitFor(() => expect(view.queryByText('applyPartialFailure')).toBeNull());
    expect(view.queryByText('applyFailed')).toBeNull();
  });
});

// ── text_pack never writes the character description ─────────────────────

describe('ApplyImportSheet — text_pack never writes the description', () => {
  it('writes the lorebook and leaves the description byte-for-byte', async () => {
    mockedParseLorebook.mockReturnValue(undefined);
    const view = await mountAndSelectTarget();

    await act(async () => {
      fireEvent.press(view.getByTestId('btn:applyConfirm'));
    });

    await waitFor(() => expect(mockUpdateCharacterProfile).toHaveBeenCalledTimes(1));
    const written = mockUpdateCharacterProfile.mock.calls[0][0] as Record<string, unknown>;

    expect(String(written.character_book)).toContain('Dragons hoard gold.');
    expect(written.description).toBe(character.description);
    expect(String(written.description)).not.toContain('Dragons hoard gold.');
    // No junk character was created for a text pack.
    expect(mockCreateCharacterProfile).not.toHaveBeenCalled();
  });

  it('the PROMPT destination appends to base_prompt, still never the description', async () => {
    const view = await mountAndSelectTarget();
    await act(async () => {
      fireEvent.press(view.getByText('applyTargetFieldPrompt'));
    });
    await act(async () => {
      fireEvent.press(view.getByTestId('btn:applyConfirm'));
    });

    await waitFor(() => expect(mockUpdateCharacterProfile).toHaveBeenCalledTimes(1));
    const written = mockUpdateCharacterProfile.mock.calls[0][0] as Record<string, unknown>;

    expect(String(written.base_prompt)).toContain('Dragons hoard gold.');
    expect(written.description).toBe(character.description);
  });
});
