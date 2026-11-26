/**
 * ApplyImportSheet — the WRITE side, per kind.
 *
 * ── Why this file exists ─────────────────────────────────────────────────
 *
 * `ApplyImportSheet.test.tsx` pins what the sheet RENDERS and when it asks for
 * confirmation. It never asserts what the engine calls RECEIVE, so a sheet that
 * silently wrote the wrong field, the wrong number of images, or a lossy preset
 * would still pass. This file pins the actual write per kind:
 *
 *   text_pack (lorebook) → `updateCharacterProfile({ character_book })`
 *   text_pack (prompt)   → `updateCharacterProfile({ base_prompt })`  (append)
 *   image_pack           → N × `createCharacterImage`, rollback on failure
 *   voice_design         → POST (`createVoiceConfig`) vs PUT (`updateVoiceConfig`)
 *   inference_preset     → `savePreset(name, yaml)` with the engine key subset
 *   character_card       → `createCharacterProfile` + its image, all-or-nothing
 *   theme                → `importTheme(rawText)` verbatim
 *
 * Plus the three cross-cutting invariants the component documents: all-or-
 * nothing, confirm-only-when-the-target-is-non-empty, and a SILENT cancel.
 */

import React, { type ComponentProps } from 'react';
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

// ── Theme context (palette + the `theme` writer) ──────────────────────────

const mockImportTheme = jest.fn(async (_themeJson: string): Promise<void> => undefined);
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
    importTheme: (json: string) => mockImportTheme(json),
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

const mockGetUserCharacterProfiles = jest.fn(
  async (_includeDeleted?: boolean): Promise<(typeof character)[]> => [character],
);
const mockGetCharacterProfile = jest.fn(
  async (_id: string): Promise<typeof character | null> => character,
);
const mockUpdateCharacterProfile = jest.fn(async (p: unknown) => p);
const mockCreateCharacterProfile = jest.fn(async (_p: unknown) => ({ ...character, id: 'created-1' }));
const mockCreateCharacterImage = jest.fn(async (_i: unknown): Promise<string> => 'img-1');
const mockDeleteCharacterImage = jest.fn(async (_id: string, _profileId?: string) => undefined);
const mockDeleteCharacterProfile = jest.fn(async (_id: string) => undefined);

jest.mock('../../../database/repositories', () => ({
  getUserCharacterProfiles: (includeDeleted?: boolean) =>
    mockGetUserCharacterProfiles(includeDeleted),
  getCharacterProfile: (id: string) => mockGetCharacterProfile(id),
  updateCharacterProfile: (p: unknown) => mockUpdateCharacterProfile(p),
  createCharacterProfile: (p: unknown) => mockCreateCharacterProfile(p),
  createCharacterImage: (i: unknown) => mockCreateCharacterImage(i),
  deleteCharacterImage: (id: string, profileId?: string) =>
    mockDeleteCharacterImage(id, profileId),
  deleteCharacterProfile: (id: string) => mockDeleteCharacterProfile(id),
}));

const mockListVoiceConfigs = jest.fn(
  async (): Promise<{ voices: { name: string }[] }> => ({ voices: [] }),
);
const mockListPresets = jest.fn(
  async (): Promise<{ presets: { name: string }[] }> => ({ presets: [] }),
);
const mockCreateVoiceConfig = jest.fn(
  async (_name: string, _config: Record<string, unknown>) => ({}),
);
const mockUpdateVoiceConfig = jest.fn(
  async (_name: string, _config: Record<string, unknown>) => ({}),
);
const mockSavePreset = jest.fn(async (_name: string, _content: string) => ({}));

jest.mock('../../../services/engine/EngineApiClient', () => ({
  engineApiClient: {
    listVoiceConfigs: () => mockListVoiceConfigs(),
    listPresets: () => mockListPresets(),
    createVoiceConfig: (name: string, config: Record<string, unknown>) =>
      mockCreateVoiceConfig(name, config),
    updateVoiceConfig: (name: string, config: Record<string, unknown>) =>
      mockUpdateVoiceConfig(name, config),
    savePreset: (name: string, content: string) => mockSavePreset(name, content),
  },
}));

jest.mock('../../../components/character-card/lorebook', () => ({
  parseLorebook: jest.fn(),
}));
import { parseLorebook } from '../../../components/character-card/lorebook';
const mockedParseLorebook = parseLorebook as unknown as jest.Mock;

// ── Fixtures ──────────────────────────────────────────────────────────────

/** The description that must survive every text-pack apply, byte for byte. */
const ORIGINAL_DESCRIPTION = 'Original description — MUST NOT CHANGE\n(second line, exact bytes)';

const character = {
  id: 'char-1',
  name: 'Hero',
  description: ORIGINAL_DESCRIPTION,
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

const textPackAsset = (): DecodedAsset => ({
  kind: 'text_pack',
  payload: {
    kind: 'text_pack',
    name: 'Lore',
    entries: [{ keys: ['dragon'], content: 'Dragons hoard gold.', enabled: true }],
  },
  rawText: '{}',
});

const imagePackAsset = (count: number): DecodedAsset => ({
  kind: 'image_pack',
  payload: {
    kind: 'image_pack',
    images: Array.from({ length: count }, (_, i) => ({
      image_data: `BASE64-${i}`,
      mime_type: 'image/png' as const,
      description: `image ${i}`,
      is_primary: i === 0,
      display_order: i,
    })),
  },
  rawText: '{}',
});

const voiceAsset = (): DecodedAsset => ({
  kind: 'voice_design',
  payload: {
    kind: 'voice_design',
    name: 'Narrator',
    // `seed` is explicitly absent-valued: the writer must forward only present
    // keys (pointer semantics), never materialise a default.
    config: { model: 'harmonyspeech', speed: 1.1, seed: undefined },
  },
  rawText: '{}',
});

const presetAsset = (): DecodedAsset => ({
  kind: 'inference_preset',
  payload: {
    kind: 'inference_preset',
    name: 'Precise',
    description: 'Low temperature',
    params: {
      temperature: 0.2,
      top_p: 0.9,
      // Outside the engine's SamplingPreset key set → must be dropped.
      bogus_sampler: 7,
      max_new_tokens: 512,
    },
  },
  rawText: '{}',
});

const cardAsset = (): DecodedAsset => ({
  kind: 'character_card',
  payload: {
    kind: 'character_card',
    snapshot: {
      name: 'Aria',
      description: 'A wandering bard',
      personality: 'witty',
      base_prompt: 'You are Aria.',
      scenario: 'A tavern',
      mes_example: 'Hello!',
      voice_characteristics: 'warm',
      typing_speed_wpm: 42,
      audio_response_chance_percent: 30,
      image_data: 'CARD-BYTES',
      image_mime: 'image/png',
    },
  },
  rawText: '{}',
});

const themeAsset = (): DecodedAsset => ({
  kind: 'theme',
  payload: { kind: 'theme', text: '{"id":"custom","name":"Mine"}' },
  rawText: '{"id":"custom","name":"Mine"}',
});

type SheetProps = ComponentProps<typeof ApplyImportSheet>;

const baseProps: SheetProps = {
  visible: true,
  kind: 'text_pack',
  title: 'Asset',
  decoded: textPackAsset(),
  onClose: jest.fn(),
  onApplied: jest.fn(),
};

/** The Apply button's label differs for the two "import" kinds. */
function applyTestId(kind: SheetProps['kind']): string {
  return kind === 'image_pack' || kind === 'character_card'
    ? 'btn:applyImportConfirm'
    : 'btn:applyConfirm';
}

/** Mount, wait for the character targets, and select the first one. */
async function mountAndSelectCharacter(overrides: Partial<SheetProps> = {}) {
  const view = await render(<ApplyImportSheet {...baseProps} {...overrides} />);
  const target = await view.findByText('Hero');
  await act(async () => {
    fireEvent.press(target);
  });
  return view;
}

/** Mount and wait until Apply is enabled (targets / engine rows resolved). */
async function mountAndWaitEnabled(overrides: Partial<SheetProps>) {
  const view = await render(<ApplyImportSheet {...baseProps} {...overrides} />);
  const id = applyTestId(overrides.kind ?? baseProps.kind);
  await waitFor(() =>
    expect(view.getByTestId(id).props.accessibilityState.disabled).toBe(false),
  );
  return view;
}

/** Press Apply and let the per-kind writer settle. */
async function pressApply(
  view: Awaited<ReturnType<typeof mountAndWaitEnabled>>,
  kind: SheetProps['kind'] = 'text_pack',
) {
  await act(async () => {
    fireEvent.press(view.getByTestId(applyTestId(kind)));
  });
}

/** Press the destructive (confirm) button of the captured alert. */
async function pressConfirmButton(index = 0) {
  const buttons = mockAlerts[index][2] as AlertButton[];
  const confirm = buttons.find(b => b.style === 'destructive');
  expect(confirm).toBeDefined();
  await act(async () => {
    confirm!.onPress?.();
  });
}

afterEach(cleanup);
beforeEach(() => {
  jest.clearAllMocks();
  mockAlerts = [];
  mockGetUserCharacterProfiles.mockResolvedValue([character]);
  mockGetCharacterProfile.mockResolvedValue(character);
  mockListVoiceConfigs.mockResolvedValue({ voices: [] });
  mockListPresets.mockResolvedValue({ presets: [] });
  mockCreateCharacterImage.mockResolvedValue('img-1');
  mockCreateCharacterProfile.mockResolvedValue({ ...character, id: 'created-1' });
  mockedParseLorebook.mockReturnValue(undefined);
});

// ══════════════════════════════════════════════════════════════════════════
// text_pack → character_book
// ══════════════════════════════════════════════════════════════════════════

describe('text_pack (lorebook) — writes character_book only', () => {
  it('lands the selected entries in character_book as engine CharacterBookEntry rows', async () => {
    const view = await mountAndSelectCharacter();
    await pressApply(view);

    await waitFor(() => expect(mockUpdateCharacterProfile).toHaveBeenCalledTimes(1));
    const written = mockUpdateCharacterProfile.mock.calls[0][0] as Record<string, unknown>;

    // The write is a serialised CharacterBook, not free text.
    const book = JSON.parse(String(written.character_book)) as {
      entries: { keys: string[]; content: string; insertion_order: number; position: string }[];
      extensions: Record<string, unknown>;
    };
    expect(book.entries).toHaveLength(1);
    expect(book.entries[0].content).toBe('Dragons hoard gold.');
    expect(book.entries[0].keys).toEqual(['dragon']);
    expect(book.entries[0].insertion_order).toBe(10);
    expect(book.entries[0].position).toBe('before_char');

    // …and the description is BYTE-IDENTICAL before and after.
    expect(written.description).toBe(ORIGINAL_DESCRIPTION);
    expect(String(written.description)).toHaveLength(ORIGINAL_DESCRIPTION.length);
    expect(String(written.character_book)).not.toContain(ORIGINAL_DESCRIPTION);

    expect(baseProps.onApplied).toHaveBeenCalled();
  });

  it('APPENDS to an existing book rather than replacing its entries', async () => {
    const existingEntry = { keys: ['old'], content: 'Existing lore', enabled: true };
    mockedParseLorebook.mockReturnValue({
      extensions: {},
      entries: [existingEntry],
    });
    const view = await mountAndSelectCharacter();

    await pressApply(view);
    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledTimes(1));
    await pressConfirmButton();

    await waitFor(() => expect(mockUpdateCharacterProfile).toHaveBeenCalledTimes(1));
    const written = mockUpdateCharacterProfile.mock.calls[0][0] as Record<string, unknown>;
    const book = JSON.parse(String(written.character_book)) as {
      entries: { content: string }[];
    };

    // No vanishing content: the old entry survives alongside the new one.
    expect(book.entries.map(e => e.content)).toEqual([
      'Existing lore',
      'Dragons hoard gold.',
    ]);
    expect(written.description).toBe(ORIGINAL_DESCRIPTION);
  });
});

// ══════════════════════════════════════════════════════════════════════════
// text_pack → base_prompt
// ══════════════════════════════════════════════════════════════════════════

describe('text_pack (prompt) — appends to base_prompt only', () => {
  it('appends a labelled block to base_prompt and leaves description untouched', async () => {
    const view = await mountAndSelectCharacter();
    await act(async () => {
      fireEvent.press(view.getByText('applyTargetFieldPrompt'));
    });
    await pressApply(view);

    await waitFor(() => expect(mockUpdateCharacterProfile).toHaveBeenCalledTimes(1));
    const written = mockUpdateCharacterProfile.mock.calls[0][0] as Record<string, unknown>;

    expect(String(written.base_prompt)).toBe('## dragon\nDragons hoard gold.');
    expect(written.description).toBe(ORIGINAL_DESCRIPTION);
    // The lorebook is NOT touched by the prompt destination.
    expect(written.character_book).toBe(character.character_book);
  });

  it('keeps the existing prompt and appends after it', async () => {
    mockGetCharacterProfile.mockResolvedValue({ ...character, base_prompt: 'Existing prompt' });
    const view = await mountAndSelectCharacter();
    await act(async () => {
      fireEvent.press(view.getByText('applyTargetFieldPrompt'));
    });

    await pressApply(view);
    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledTimes(1));
    await pressConfirmButton();

    await waitFor(() => expect(mockUpdateCharacterProfile).toHaveBeenCalledTimes(1));
    const written = mockUpdateCharacterProfile.mock.calls[0][0] as Record<string, unknown>;
    expect(String(written.base_prompt)).toBe(
      'Existing prompt\n\n## dragon\nDragons hoard gold.',
    );
    expect(written.description).toBe(ORIGINAL_DESCRIPTION);
  });
});

// ══════════════════════════════════════════════════════════════════════════
// image_pack → N uploads + rollback
// ══════════════════════════════════════════════════════════════════════════

describe('image_pack — one upload per image', () => {
  it('uploads N images for N selected images, in display order', async () => {
    mockCreateCharacterImage
      .mockResolvedValueOnce('img-a')
      .mockResolvedValueOnce('img-b')
      .mockResolvedValueOnce('img-c');

    const decoded = imagePackAsset(3);
    const view = await mountAndSelectCharacter({ kind: 'image_pack', decoded });
    await pressApply(view, 'image_pack');

    await waitFor(() => expect(mockCreateCharacterImage).toHaveBeenCalledTimes(3));
    const calls = mockCreateCharacterImage.mock.calls as unknown as [
      { character_profile_id: string; image_data: string; mime_type: string; display_order: number },
    ][];
    expect(calls.map(c => c[0].image_data)).toEqual(['BASE64-0', 'BASE64-1', 'BASE64-2']);
    expect(calls.map(c => c[0].display_order)).toEqual([0, 1, 2]);
    expect(calls.every(c => c[0].character_profile_id === 'char-1')).toBe(true);
    expect(baseProps.onApplied).toHaveBeenCalled();
  });

  it('a mid-sequence failure reports honestly and rolls back what it wrote', async () => {
    mockCreateCharacterImage
      .mockResolvedValueOnce('img-a')
      .mockRejectedValueOnce(new Error('upload failed'))
      .mockResolvedValueOnce('img-c');

    const decoded = imagePackAsset(3);
    const view = await mountAndSelectCharacter({ kind: 'image_pack', decoded });
    await pressApply(view, 'image_pack');

    // Only the first upload is rolled back — the third is never attempted.
    await waitFor(() => expect(mockDeleteCharacterImage).toHaveBeenCalledTimes(1));
    expect(mockDeleteCharacterImage).toHaveBeenCalledWith('img-a', 'char-1');
    expect(mockCreateCharacterImage).toHaveBeenCalledTimes(2);

    // Nothing is reported as applied, and the failure is surfaced.
    expect(baseProps.onApplied).not.toHaveBeenCalled();
    await waitFor(() => expect(view.getByText('applyPartialFailure')).toBeTruthy());

    // Images are appended, never replaced → no overwrite confirm fired.
    expect(mockShowAlert).not.toHaveBeenCalled();
  });
});

// ══════════════════════════════════════════════════════════════════════════
// voice_design → POST vs PUT
// ══════════════════════════════════════════════════════════════════════════

describe('voice_design — create-vs-update branch', () => {
  it('POSTs a new voice and forwards only present config keys', async () => {
    mockListVoiceConfigs.mockResolvedValue({ voices: [] });
    const view = await mountAndWaitEnabled({ kind: 'voice_design', decoded: voiceAsset() });
    await pressApply(view, 'voice_design');

    await waitFor(() => expect(mockCreateVoiceConfig).toHaveBeenCalledTimes(1));
    expect(mockUpdateVoiceConfig).not.toHaveBeenCalled();
    expect(mockShowAlert).not.toHaveBeenCalled();

    const [name, config] = mockCreateVoiceConfig.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(name).toBe('Narrator');
    expect(config).toEqual({ model: 'harmonyspeech', speed: 1.1 });
    // Absent stays absent — no materialised default.
    expect('seed' in config).toBe(false);
    expect(baseProps.onApplied).toHaveBeenCalled();
  });

  it('PUTs when a voice of the same name exists, after confirming', async () => {
    mockListVoiceConfigs.mockResolvedValue({ voices: [{ name: 'Narrator' }] });
    const view = await mountAndWaitEnabled({ kind: 'voice_design', decoded: voiceAsset() });

    await pressApply(view, 'voice_design');
    // Non-empty target → an overwrite confirm is required.
    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledTimes(1));
    expect(mockAlerts[0][0]).toContain('overwriteConfirmTitle');
    expect(mockUpdateVoiceConfig).not.toHaveBeenCalled();

    await pressConfirmButton();

    await waitFor(() => expect(mockUpdateVoiceConfig).toHaveBeenCalledTimes(1));
    expect(mockCreateVoiceConfig).not.toHaveBeenCalled();
    expect((mockUpdateVoiceConfig.mock.calls[0] as unknown[])[0]).toBe('Narrator');
    expect(baseProps.onApplied).toHaveBeenCalled();
  });

  it('a CANCELLED voice overwrite writes nothing and stays silent', async () => {
    mockListVoiceConfigs.mockResolvedValue({ voices: [{ name: 'Narrator' }] });
    const view = await mountAndWaitEnabled({ kind: 'voice_design', decoded: voiceAsset() });

    await pressApply(view, 'voice_design');
    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledTimes(1));

    const buttons = mockAlerts[0][2] as AlertButton[];
    const cancel = buttons.find(b => b.style === 'cancel');
    expect(cancel).toBeDefined();
    await act(async () => {
      cancel!.onPress?.();
    });

    expect(mockUpdateVoiceConfig).not.toHaveBeenCalled();
    expect(mockCreateVoiceConfig).not.toHaveBeenCalled();
    expect(baseProps.onApplied).not.toHaveBeenCalled();
    // No failure message for a deliberate cancel.
    expect(view.queryByText('applyPartialFailure')).toBeNull();
  });
});

// ══════════════════════════════════════════════════════════════════════════
// inference_preset → savePreset(name, YAML)
// ══════════════════════════════════════════════════════════════════════════

describe('inference_preset — YAML built from the capability', () => {
  it('posts YAML containing only the engine SamplingPreset keys', async () => {
    const view = await mountAndWaitEnabled({
      kind: 'inference_preset',
      decoded: presetAsset(),
    });
    await pressApply(view, 'inference_preset');

    await waitFor(() => expect(mockSavePreset).toHaveBeenCalledTimes(1));
    const [name, yaml] = mockSavePreset.mock.calls[0] as unknown as [string, string];

    expect(name).toBe('Precise');
    // Real sampling values are emitted…
    expect(yaml).toContain('temperature: 0.2');
    expect(yaml).toContain('top_p: 0.9');
    expect(yaml).toContain('description: "Low temperature"');
    // …and anything outside the engine's key set is DROPPED (documented
    // behaviour: the engine unmarshals a fixed SamplingPreset).
    expect(yaml).not.toContain('bogus_sampler');
    expect(yaml).not.toContain('max_new_tokens');
    // It really is YAML key: value lines, not JSON.
    expect(yaml.trim().split('\n').every(line => line.includes(':'))).toBe(true);
    expect(mockShowAlert).not.toHaveBeenCalled();
    expect(baseProps.onApplied).toHaveBeenCalled();
  });

  it('sends the same write when the preset already exists, after confirming', async () => {
    mockListPresets.mockResolvedValue({ presets: [{ name: 'Precise' }] });
    const view = await mountAndWaitEnabled({
      kind: 'inference_preset',
      decoded: presetAsset(),
    });

    await pressApply(view, 'inference_preset');
    // Same name already exists → confirm first.
    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledTimes(1));
    expect(mockAlerts[0][0]).toContain('overwriteConfirmTitle');
    expect(mockSavePreset).not.toHaveBeenCalled();

    await pressConfirmButton();

    await waitFor(() => expect(mockSavePreset).toHaveBeenCalledTimes(1));
    // `savePreset` is create-or-overwrite on the engine — exactly one POST.
    expect(mockListPresets).toHaveBeenCalled();
    expect(baseProps.onApplied).toHaveBeenCalled();
  });
});

// ══════════════════════════════════════════════════════════════════════════
// character_card → createCharacterProfile + image
// ══════════════════════════════════════════════════════════════════════════

describe('character_card — creates one character and its image', () => {
  it('calls createCharacterProfile ONCE with the frozen 11-field snapshot', async () => {
    const view = await mountAndWaitEnabled({ kind: 'character_card', decoded: cardAsset() });
    await pressApply(view, 'character_card');

    await waitFor(() => expect(mockCreateCharacterProfile).toHaveBeenCalledTimes(1));
    const created = mockCreateCharacterProfile.mock.calls[0][0] as Record<string, unknown>;

    // The frozen snapshot's nine profile fields, mapped 1:1.
    expect(created.name).toBe('Aria');
    expect(created.description).toBe('A wandering bard');
    expect(created.personality).toBe('witty');
    expect(created.base_prompt).toBe('You are Aria.');
    expect(created.scenario).toBe('A tavern');
    expect(created.mes_example).toBe('Hello!');
    expect(created.voice_characteristics).toBe('warm');
    expect(created.typing_speed_wpm).toBe(42);
    expect(created.audio_response_chance_percent).toBe(30);
    // The remaining two snapshot fields travel as the IMAGE, not the profile.
    expect(created.image_data).toBeUndefined();
    expect(created.image_mime).toBeUndefined();

    // …and exactly one image, attached to the profile the server minted.
    expect(mockCreateCharacterImage).toHaveBeenCalledTimes(1);
    const image = mockCreateCharacterImage.mock.calls[0][0] as Record<string, unknown>;
    expect(image.character_profile_id).toBe('created-1');
    expect(image.image_data).toBe('CARD-BYTES');
    expect(image.mime_type).toBe('image/png');
    expect(image.is_primary).toBe(true);
    expect(baseProps.onApplied).toHaveBeenCalled();
  });

  it('does not create an image when the card carries no image bytes', async () => {
    const noImage = cardAsset();
    if (noImage.payload?.kind === 'character_card') {
      noImage.payload.snapshot.image_data = null;
      noImage.payload.snapshot.image_mime = null;
    }
    const view = await mountAndWaitEnabled({ kind: 'character_card', decoded: noImage });
    await pressApply(view, 'character_card');

    await waitFor(() => expect(mockCreateCharacterProfile).toHaveBeenCalledTimes(1));
    expect(mockCreateCharacterImage).not.toHaveBeenCalled();
    expect(baseProps.onApplied).toHaveBeenCalled();
  });

  it('ALL-OR-NOTHING: an image failure deletes the character it just created', async () => {
    mockCreateCharacterImage.mockRejectedValueOnce(new Error('image upload failed'));
    const view = await mountAndWaitEnabled({ kind: 'character_card', decoded: cardAsset() });
    await pressApply(view, 'character_card');

    // The half-applied character must not be left behind.
    await waitFor(() => expect(mockDeleteCharacterProfile).toHaveBeenCalledWith('created-1'));
    expect(baseProps.onApplied).not.toHaveBeenCalled();
    await waitFor(() => expect(view.getByText('applyPartialFailure')).toBeTruthy());
  });
});

// ══════════════════════════════════════════════════════════════════════════
// theme → importTheme
// ══════════════════════════════════════════════════════════════════════════

describe('theme — forwards the raw theme body', () => {
  it('calls importTheme with the asset text VERBATIM', async () => {
    const asset = themeAsset();
    const view = await mountAndWaitEnabled({ kind: 'theme', decoded: asset });
    await pressApply(view, 'theme');

    await waitFor(() => expect(mockImportTheme).toHaveBeenCalledTimes(1));
    // The context — not this sheet — owns re-id on collision, so the exact
    // document must be handed over unmodified.
    expect(mockImportTheme).toHaveBeenCalledWith(asset.rawText);
    expect(baseProps.onApplied).toHaveBeenCalled();
  });

  it('a rejected import is reported, not swallowed', async () => {
    mockImportTheme.mockRejectedValueOnce(new Error('Invalid theme format'));
    const view = await mountAndWaitEnabled({ kind: 'theme', decoded: themeAsset() });
    await pressApply(view, 'theme');

    await waitFor(() => expect(view.getByText('applyPartialFailure')).toBeTruthy());
    expect(baseProps.onApplied).not.toHaveBeenCalled();
  });
});

// ══════════════════════════════════════════════════════════════════════════
// Cross-cutting: all-or-nothing on a single-write kind
// ══════════════════════════════════════════════════════════════════════════

describe('all-or-nothing on the text_pack write', () => {
  it('a rejected update reports the failure and never reports success', async () => {
    mockUpdateCharacterProfile.mockRejectedValueOnce(new Error('engine 500'));
    const view = await mountAndSelectCharacter();
    await pressApply(view);

    await waitFor(() => expect(view.getByText('applyPartialFailure')).toBeTruthy());
    expect(baseProps.onApplied).not.toHaveBeenCalled();
    expect(mockUpdateCharacterProfile).toHaveBeenCalledTimes(1);
  });
});
