/**
 * RelationshipStateBlock — the State tab relationship block.
 *
 * Pins the three required parts: the "Relationship State:" label, the row of
 * six states with the current engine badge highlighted (each of the six badges
 * plus `love_intimate`, and none), and the localized explanatory sentence.
 * Also checks per-state colours, 4.5:1 active-pill contrast in every shipped
 * theme, dividers, non-interactivity and the Love shimmer overlay.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { cleanup, render, within } from '@testing-library/react-native';
import { defaultThemes } from '../../../theme/themes';
import {
  RELATIONSHIP_STATES,
  getRelationshipStateVisuals,
  normalizeRelationshipState,
  contrastRatio,
} from '../../../utils/relationshipStateVisuals';
import { RelationshipStateBlock } from '../RelationshipStateBlock';

let mockTheme = defaultThemes[0];

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({ theme: mockTheme }),
}));

jest.mock('../../../hooks/useReducedMotion', () => ({
  useReducedMotion: () => true,
}));

jest.mock('../../themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, style, variant, hierarchy, ...props }: any) =>
      React.createElement(
        Text,
        { style, variant, hierarchy, ...props },
        children,
      ),
  };
});

const TRANSLATIONS: Record<string, string> = {
  relationshipStateLabel: 'Relationship State:',
  relationshipStateCaption:
    'This shows how {{name}} sees your relationship. It changes with how you interact.',
  'relationshipLevel.familiar': 'Familiar',
  'relationshipLevel.close': 'Close',
  'relationshipLevel.trusted': 'Trusted',
  'relationshipLevel.devoted': 'Loyal',
  'relationshipLevel.intimate': 'Intimate',
  'relationshipLevel.love': 'Love',
};

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      let value = TRANSLATIONS[key] ?? key;
      if (options && typeof options === 'object' && 'name' in options) {
        value = value.replace('{{name}}', String(options.name));
      }
      return value;
    },
  }),
}));

afterEach(() => {
  cleanup();
  mockTheme = defaultThemes[0];
});

function renderBlock(level: string | null | undefined = 'close', name = 'Mira') {
  return render(
    <RelationshipStateBlock level={level} characterName={name} />,
  );
}

const sortedLabels = [
  'Familiar',
  'Close',
  'Trusted',
  'Loyal',
  'Intimate',
  'Love',
];

describe('RelationshipStateBlock', () => {
  it('renders the label, the six states in order with dividers, and the sentence', async () => {
    const screen = await renderBlock('close', 'Mira');

    const label = screen.getByTestId('character-state-relationship-label');
    expect(label.props.children).toBe('Relationship State:');
    expect(label.props.variant).toBe('muted');
    expect(label.props.hierarchy).toBe('caption');

    const row = screen.getByTestId('character-state-relationship-row');
    const labels = within(row)
      .getAllByTestId(/^relationship-state-text-/)
      .map(node => node.props.children);
    expect(labels).toEqual(sortedLabels);

    expect(
      within(row).getAllByTestId(/^relationship-state-divider-/),
    ).toHaveLength(5);

    const caption = screen.getByTestId('character-state-relationship-caption');
    expect(caption.props.children).toBe(
      'This shows how Mira sees your relationship. It changes with how you interact.',
    );
    expect(caption.props.variant).toBe('muted');

    // Informational only — no buttons/touchables inside the block.
    expect(
      within(screen.getByTestId('character-state-relationship')).queryAllByRole(
        'button',
      ),
    ).toHaveLength(0);
  });

  it.each<[string, (typeof RELATIONSHIP_STATES)[number]]>([
    ['familiar', 'familiar'],
    ['close', 'close'],
    ['trusted', 'trusted'],
    ['devoted', 'devoted'],
    ['intimate', 'intimate'],
    ['love', 'love'],
    ['love_intimate', 'love'],
  ])('highlights only %s → %s', async (badge, expected) => {
    const screen = await renderBlock(badge);
    const visuals = getRelationshipStateVisuals(mockTheme);

    for (const key of RELATIONSHIP_STATES) {
      const item = screen.getByTestId(`relationship-state-${key}`);
      expect(item.props.accessibilityState.selected).toBe(key === expected);

      const itemStyle = StyleSheet.flatten(item.props.style);
      const textStyle = StyleSheet.flatten(
        screen.getByTestId(`relationship-state-text-${key}`).props.style,
      );
      if (key === expected) {
        expect(itemStyle.backgroundColor).toBe(visuals[key].activeBackground);
        expect(itemStyle.shadowColor).toBe(visuals[key].glowColor);
        expect(itemStyle.elevation).toBeGreaterThan(0);
        expect(textStyle.color).toBe(visuals[key].activeText);
      } else {
        expect(itemStyle.backgroundColor).toBe('transparent');
        expect(itemStyle.shadowColor).toBeUndefined();
        expect(textStyle.color).toBe(visuals[key].inactiveText);
      }
    }

    if (expected === 'love') {
      expect(screen.getByTestId('relationship-state-love-shimmer')).toBeTruthy();
    } else {
      expect(screen.queryByTestId('relationship-state-love-shimmer')).toBeNull();
    }
  });

  it.each([null, '', 'none', 'unknown_level'])(
    'shows the label and row with nothing highlighted for empty/unknown badge %p',
    async badge => {
      const screen = await renderBlock(badge);
      for (const key of RELATIONSHIP_STATES) {
        expect(
          screen.getByTestId(`relationship-state-${key}`).props
            .accessibilityState.selected,
        ).toBe(false);
      }
      expect(screen.queryByTestId('relationship-state-love-shimmer')).toBeNull();
      expect(screen.getByTestId('character-state-relationship-label')).toBeTruthy();
      expect(screen.getByTestId('character-state-relationship-caption')).toBeTruthy();
    },
  );

  it('highlights nothing when the level is omitted entirely', async () => {
    const screen = await render(
      <RelationshipStateBlock characterName="Mira" />,
    );
    for (const key of RELATIONSHIP_STATES) {
      expect(
        screen.getByTestId(`relationship-state-${key}`).props
          .accessibilityState.selected,
      ).toBe(false);
    }
  });

  it('normalizes only the six states and love_intimate', () => {
    expect(normalizeRelationshipState('Familiar')).toBe('familiar');
    expect(normalizeRelationshipState('love_intimate')).toBe('love');
    expect(normalizeRelationshipState('close')).toBe('close');
    expect(normalizeRelationshipState('trusted')).toBe('trusted');
    // Display-only rename: the engine id stays `devoted`.
    expect(normalizeRelationshipState('devoted')).toBe('devoted');
    expect(normalizeRelationshipState('intimate')).toBe('intimate');
    expect(normalizeRelationshipState('love')).toBe('love');
    expect(normalizeRelationshipState('')).toBeNull();
    expect(normalizeRelationshipState(undefined)).toBeNull();
    expect(normalizeRelationshipState('something_else')).toBeNull();
  });

  it('displays Loyal for the engine devoted id (no screen says Devoted)', async () => {
    const screen = await renderBlock('devoted');
    const labels = within(screen.getByTestId('character-state-relationship-row'))
      .getAllByTestId(/^relationship-state-text-/)
      .map(node => node.props.children);
    expect(labels).toEqual([
      'Familiar',
      'Close',
      'Trusted',
      'Loyal',
      'Intimate',
      'Love',
    ]);
    expect(screen.getByTestId('relationship-state-devoted').props.accessibilityState.selected).toBe(true);
    expect(screen.queryByText('Devoted')).toBeNull();
  });

  it('gives every state its own colour and keeps active text contrast >= 4.5:1 in every shipped theme', () => {
    for (const theme of defaultThemes) {
      const visuals = getRelationshipStateVisuals(theme);
      const activeBackgrounds = new Set(
        RELATIONSHIP_STATES.map(key => visuals[key].activeBackground),
      );
      const inactiveTexts = new Set(
        RELATIONSHIP_STATES.map(key => visuals[key].inactiveText),
      );
      expect(activeBackgrounds.size).toBe(6);
      expect(inactiveTexts.size).toBe(6);

      for (const key of RELATIONSHIP_STATES) {
        expect(
          contrastRatio(
            visuals[key].activeText,
            visuals[key].activeBackground,
          ),
        ).toBeGreaterThanOrEqual(4.5);
        expect(visuals[key].glowColor).toBe(visuals[key].activeBackground);
      }
    }
  });

  it('uses a light/dark-aware inactive tint rather than the active fill', async () => {
    mockTheme = defaultThemes.find(t => t.id === 'soulbits-official-light')!;
    const screen = await renderBlock('trusted');
    const visuals = getRelationshipStateVisuals(mockTheme);

    const activeText = StyleSheet.flatten(
      screen.getByTestId('relationship-state-text-trusted').props.style,
    );
    const inactiveText = StyleSheet.flatten(
      screen.getByTestId('relationship-state-text-close').props.style,
    );

    expect(activeText.color).toBe(visuals.trusted.activeText);
    expect(inactiveText.color).toBe(visuals.close.inactiveText);
    expect(activeText.color).not.toBe(inactiveText.color);
  });

  it('keeps the row scrollable horizontally without truncation props', async () => {
    const screen = await renderBlock('devoted');
    const row = screen.getByTestId('character-state-relationship-row');
    expect(row).toBeTruthy();
    expect(row.props.horizontal).toBe(true);
    for (const key of RELATIONSHIP_STATES) {
      const text = screen.getByTestId(`relationship-state-text-${key}`);
      expect(text.props.numberOfLines).toBeUndefined();
      expect(text.props.ellipsizeMode).toBeUndefined();
    }
  });
});
