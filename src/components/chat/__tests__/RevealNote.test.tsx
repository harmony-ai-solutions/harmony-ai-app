/**
 * RevealNote — inline reveal line (phases 8-3 / 8-6).
 *
 * The engine sends `APPEARANCE_UPDATE.note` only when the reply did not mention
 * the new outfit. Pins: localization by `reveal.changed_outfit`, fallback to
 * the engine text with `{{param}}` interpolation, empty/null renders nothing,
 * and the line wraps (no `numberOfLines`).
 */

import React from 'react';
import { render } from '@testing-library/react-native';
import { RevealNote, revealNoteText } from '../RevealNote';
import { normalizeAppearanceUpdatePayload } from '../../../services/avatar/avatarStageEvents';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'reveal.changed_outfit' && options) {
        return `${String(options.name)} switches to ${String(options.possessive)} ${String(options.design)}`;
      }
      return key;
    },
  }),
}));

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        border: { default: '#333333' },
        text: { muted: '#aaaaaa' },
      },
    },
  }),
}));

jest.mock('../../themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, style, ...props }: Record<string, unknown>) =>
      React.createElement(Text, { style, ...props }, children as never),
  };
});

const translate = (key: string, options?: Record<string, unknown>): string => {
  if (key === 'reveal.changed_outfit') {
    return `${String(options?.name ?? '')} switches to ${String(options?.possessive ?? '')} ${String(options?.design ?? '')}`;
  }
  return key;
};

describe('revealNoteText', () => {
  it('localizes the known reveal.changed_outfit key with the possessive param', () => {
    expect(
      revealNoteText(
        {
          key: 'reveal.changed_outfit',
          text: '*Mira switches to her Moon gown*',
          params: { name: 'Mira', design: 'Moon gown', possessive: 'her' },
        },
        translate,
      ),
    ).toBe('Mira switches to her Moon gown');
  });

  it('uses the engine text (asterisks stripped) when an older engine omits possessive', () => {
    expect(
      revealNoteText(
        {
          key: 'reveal.changed_outfit',
          text: '*{{name}} switches to her {{design}}*',
          params: { name: 'Mira', design: 'Moon gown' },
        },
        translate,
      ),
    ).toBe('Mira switches to her Moon gown');
  });

  it('falls back to the engine text when possessive is empty', () => {
    expect(
      revealNoteText(
        {
          key: 'reveal.changed_outfit',
          text: '*Mira switches to his Moon gown*',
          params: { name: 'Mira', design: 'Moon gown', possessive: '' },
        },
        translate,
      ),
    ).toBe('Mira switches to his Moon gown');
  });

  it('renders the localized line without the pronoun when possessive and text are absent', () => {
    expect(
      revealNoteText(
        {
          key: 'reveal.changed_outfit',
          text: '',
          params: { name: 'Mira', design: 'Moon gown' },
        },
        translate,
      ),
    ).toBe('Mira switches to Moon gown');
  });

  it('falls back to the engine action text without the asterisks', () => {
    expect(
      revealNoteText(
        {
          key: 'something.new',
          text: '*{{name}} switches to her {{design}}*',
          params: { name: 'Mira', design: 'Moon gown' },
        },
        translate,
      ),
    ).toBe('Mira switches to her Moon gown');
  });

  it('falls back to the engine text and interpolates {{params}}', () => {
    expect(
      revealNoteText(
        {
          key: 'something.new',
          text: '{{name}} switched to {{design}}.',
          params: { name: 'Mira', design: 'Moon gown' },
        },
        translate,
      ),
    ).toBe('Mira switched to Moon gown.');
  });

  it('strips the action asterisks from a plain engine fallback', () => {
    expect(
      revealNoteText(
        { key: '', text: '*The character switches to their Moon gown*' },
        translate,
      ),
    ).toBe('The character switches to their Moon gown');
  });

  it('returns the engine text verbatim when it has no placeholders', () => {
    expect(
      revealNoteText({ key: '', text: 'The character switches outfits.' }, translate),
    ).toBe('The character switches outfits.');
  });

  it('returns empty for a missing or blank note (no second line)', () => {
    expect(revealNoteText(null, translate)).toBe('');
    expect(revealNoteText(undefined, translate)).toBe('');
    expect(revealNoteText({ key: '', text: '   ' }, translate)).toBe('');
  });

  it('renders the line from a normalized APPEARANCE_UPDATE note (possessive survives)', () => {
    const payload = normalizeAppearanceUpdatePayload({
      entity_id: 'ent-1',
      appearance_id: 'avap-2',
      reason: 'reveal',
      note: {
        key: 'reveal.changed_outfit',
        text: '*Mira switches to their Moon Gown*',
        params: { name: 'Mira', design: 'Moon Gown', possessive: 'their', junk: 4 },
      },
    });
    expect(payload?.note?.params).toEqual({
      name: 'Mira',
      design: 'Moon Gown',
      possessive: 'their',
    });
    expect(revealNoteText(payload?.note, translate)).toBe('Mira switches to their Moon Gown');
  });
});

describe('RevealNote component', () => {
  it('renders the localized line with wrapping (no numberOfLines)', async () => {
    const screen = await render(
      <RevealNote
        note={{
          key: 'reveal.changed_outfit',
          text: '*Mira switches to her Moon gown*',
          params: { name: 'Mira', design: 'Moon gown', possessive: 'her' },
        }}
      />,
    );
    expect(screen.getByTestId('chat-reveal-note')).toBeTruthy();
    const text = screen.getByTestId('chat-reveal-note-text');
    expect(text.props.children).toBe('Mira switches to her Moon gown');
    expect(text.props.numberOfLines).toBeUndefined();
  });

  it('renders nothing when there is no note (no second line)', async () => {
    const screen = await render(<RevealNote note={null} />);
    expect(screen.queryByTestId('chat-reveal-note')).toBeNull();
  });

  it('renders nothing for a blank note', async () => {
    const screen = await render(
      <RevealNote note={{ key: '', text: '  ' }} />,
    );
    expect(screen.queryByTestId('chat-reveal-note')).toBeNull();
  });
});
