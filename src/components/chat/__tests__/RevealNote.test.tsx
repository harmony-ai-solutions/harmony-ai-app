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

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'reveal.changed_outfit' && options) {
        return `${String(options.name)} changed into a new look.`;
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
    return `${String(options?.name ?? '')} changed her outfit.`;
  }
  return key;
};

describe('revealNoteText', () => {
  it('localizes the known reveal.changed_outfit key with params', () => {
    expect(
      revealNoteText(
        {
          key: 'reveal.changed_outfit',
          text: 'ignored engine fallback',
          params: { name: 'Mira', design: 'Moon gown' },
        },
        translate,
      ),
    ).toBe('Mira changed her outfit.');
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

  it('returns the engine text verbatim when it has no placeholders', () => {
    expect(
      revealNoteText({ key: '', text: 'She changed her outfit.' }, translate),
    ).toBe('She changed her outfit.');
  });

  it('returns empty for a missing or blank note (no second line)', () => {
    expect(revealNoteText(null, translate)).toBe('');
    expect(revealNoteText(undefined, translate)).toBe('');
    expect(revealNoteText({ key: '', text: '   ' }, translate)).toBe('');
  });
});

describe('RevealNote component', () => {
  it('renders the localized line with wrapping (no numberOfLines)', async () => {
    const screen = await render(
      <RevealNote
        note={{
          key: 'reveal.changed_outfit',
          text: 'Mira changed her outfit.',
          params: { name: 'Mira', design: 'Moon gown' },
        }}
      />,
    );
    expect(screen.getByTestId('chat-reveal-note')).toBeTruthy();
    const text = screen.getByTestId('chat-reveal-note-text');
    expect(text.props.children).toBe('Mira changed into a new look.');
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
