/**
 * TagFilterPanel — collapsible tag filter + virtualised "Show all" sheet.
 *
 * Pins the owner's scalability requirements:
 *   - collapsed by default; summary line "Filter" / "Filter · N tags";
 *   - persisted expanded state (AsyncStorage); auto-opens when a tag is active;
 *   - at most 12 suggestion chips for a 300-tag library (top by usage, ties
 *     alphabetical);
 *   - "Show all (300)" opens a searchable, VIRTUALISED FlatList (not 300 rows
 *     mounted), tapping adds a tag and an unknown typed tag can still be added.
 */
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  TagFilterPanel,
  rankTagSuggestions,
  TAG_FILTER_PANEL_STORAGE_KEY,
} from '../TagFilterPanel';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: any) => {
      if (key === 'filterPanelTitle') return 'Filter';
      if (key === 'filterPanelActiveCount') return `${opts.count} tags`;
      if (key === 'tagShowAll') return `Show all (${opts.count})`;
      if (key === 'tagSheetAddCustom') return `Add "${opts.tag}"`;
      return key;
    },
  }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-native-linear-gradient', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, style, ...props }: any) =>
    React.createElement(View, { style, ...props }, children);
});

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#7c3aed', secondary: '#a78bfa' },
        background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e' },
        border: { default: '#333333' },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        typography: { headerOpacity: 1, subtextOpacity: 0.7, captionOpacity: 0.5 },
      },
    },
  }),
}));

jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return (props: any) => React.createElement(Text, null, props.name);
});

describe('rankTagSuggestions', () => {
  it('ranks by usage count then alphabetically and caps at the limit', () => {
    const tags = ['zeta', 'alpha', 'Beta', 'gamma'];
    const counts = { alpha: 2, beta: 2, zeta: 5, gamma: 1 };
    expect(rankTagSuggestions(tags, counts, 3)).toEqual(['zeta', 'alpha', 'Beta']);
    expect(rankTagSuggestions(tags, counts, 12)).toEqual([
      'zeta',
      'alpha',
      'Beta',
      'gamma',
    ]);
  });
});

describe('TagFilterPanel', () => {
  const THREE_HUNDRED = Array.from({ length: 300 }, (_, i) => `tag-${String(i).padStart(3, '0')}`);
  const counts: Record<string, number> = {};
  THREE_HUNDRED.forEach((tag, i) => {
    counts[tag] = i === 250 ? 99 : i === 10 ? 42 : 1;
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    (AsyncStorage.setItem as jest.Mock).mockResolvedValue(undefined);
  });

  it('starts collapsed, persists expanded state and opens itself when a filter is active', async () => {
    const utils = await render(
      <TagFilterPanel
        tags={[]}
        onChange={jest.fn()}
        allTags={['fantasy', 'mage']}
        tagCounts={{ fantasy: 2, mage: 1 }}
      />,
    );
    expect(utils.getByText('Filter')).toBeTruthy();
    expect(utils.queryByTestId('filter-tag-chips')).toBeNull();

    await act(async () => {
      fireEvent.press(utils.getByTestId('tag-filter-toggle'));
    });
    expect(utils.getByTestId('filter-tag-chips')).toBeTruthy();
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      TAG_FILTER_PANEL_STORAGE_KEY,
      'true',
    );

    // Restored expanded state from a previous session.
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue('true');
    const restored = await render(
      <TagFilterPanel
        tags={[]}
        onChange={jest.fn()}
        allTags={['fantasy']}
        tagCounts={{ fantasy: 1 }}
      />,
    );
    await waitFor(() =>
      expect(restored.getByTestId('filter-tag-chips')).toBeTruthy(),
    );

    // Active filter opens the panel itself with the active summary line.
    const active = await render(
      <TagFilterPanel
        tags={['fantasy', 'mage']}
        onChange={jest.fn()}
        allTags={['fantasy', 'mage']}
        tagCounts={{ fantasy: 2, mage: 1 }}
      />,
    );
    expect(active.getByText('Filter · 2 tags')).toBeTruthy();
    expect(active.getByTestId('filter-tag-chips')).toBeTruthy();
  });

  it('renders at most 12 suggestion chips for a 300-tag library', async () => {
    const utils = await render(
      <TagFilterPanel
        tags={[]}
        onChange={jest.fn()}
        allTags={THREE_HUNDRED}
        tagCounts={counts}
      />,
    );
    await act(async () => {
      fireEvent.press(utils.getByTestId('tag-filter-toggle'));
    });
    const chips = utils.getAllByTestId(/^filter-tag-chips-suggestion-/);
    expect(chips.length).toBeLessThanOrEqual(12);
    expect(chips).toHaveLength(12);
    // Highest-usage tag is present in the suggestions.
    expect(utils.getByTestId('filter-tag-chips-suggestion-tag-250')).toBeTruthy();
    expect(utils.getByText('Show all (300)')).toBeTruthy();
  });

  it('Show all opens a searchable virtualised sheet; tapping adds; unknown typed tag can be added', async () => {
    const onChange = jest.fn();
    const utils = await render(
      <TagFilterPanel
        tags={[]}
        onChange={onChange}
        allTags={THREE_HUNDRED}
        tagCounts={counts}
      />,
    );
    await act(async () => {
      fireEvent.press(utils.getByTestId('tag-filter-toggle'));
    });
    await act(async () => {
      fireEvent.press(utils.getByTestId('tag-filter-show-all'));
    });

    expect(utils.getByTestId('tag-filter-sheet')).toBeTruthy();
    // Virtualised: 300 tags in the data, only the first window is mounted.
    const mountedRows = utils.getAllByTestId(/^tag-sheet-row-/);
    expect(mountedRows.length).toBeGreaterThan(0);
    expect(mountedRows.length).toBeLessThan(300);
    expect(mountedRows.length).toBeLessThanOrEqual(20);

    // Case-insensitive search narrows the list and shows usage counts.
    await act(async () => {
      fireEvent.changeText(utils.getByTestId('tag-sheet-search'), 'TAG-250');
    });
    expect(utils.getByTestId('tag-sheet-row-tag-250')).toBeTruthy();
    expect(utils.queryByTestId('tag-sheet-row-tag-001')).toBeNull();
    await act(async () => {
      fireEvent.press(utils.getByTestId('tag-sheet-row-tag-250'));
    });
    expect(onChange).toHaveBeenCalledWith(['tag-250']);

    // Unknown typed tag can still be added.
    await act(async () => {
      fireEvent.changeText(utils.getByTestId('tag-sheet-search'), 'brand-new-tag');
    });
    await act(async () => {
      fireEvent.press(utils.getByTestId('tag-sheet-add-custom'));
    });
    expect(onChange).toHaveBeenCalledWith(['brand-new-tag']);
  });
});
