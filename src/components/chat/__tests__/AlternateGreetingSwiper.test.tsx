/**
 * AlternateGreetingSwiper — RNTL render tests (§1-10).
 *
 * Verifies:
 *  - the authored greetings pager renders with the {{n}}/{{total}} indicator.
 *  - chevron navigation updates the indicator/page (P1 authored-only).
 *  - reduced-motion → chevrons only (single static page, no swipe pager).
 *  - parseAlternateGreetings degrades malformed/non-array JSON to [].
 */

import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import {
  AlternateGreetingSwiper,
  pageIndexFromOffset,
  pageOffsetForIndex,
  parseAlternateGreetings,
} from '../AlternateGreetingSwiper';
import { useReducedMotion } from '../../../hooks/useReducedMotion';

const mockUseReducedMotion = useReducedMotion as jest.Mock;

jest.mock('../../../hooks/useReducedMotion', () => ({
  useReducedMotion: jest.fn(() => false),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { n?: number; total?: number }) =>
      key === 'swipeIndicator' ? `${params?.n}/${params?.total}` : key,
  }),
}));

jest.mock('../../themed/ThemedCard', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedCard: ({ children, style, ...props }: any) =>
      React.createElement(View, { style, ...props }, children),
  };
});

jest.mock('../../themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, style, ...props }: any) =>
      React.createElement(Text, { style, ...props }, children),
  };
});

jest.mock('../../themed/ThemedButton', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({ label, onPress, disabled, testID, ...props }: any) =>
      // Plain View (not TouchableOpacity): keeps onPress on the HOST element so
      // tests can invoke it directly. Mirrors real ThemedButton by firing
      // onPress even when disabled; disabled surfaced via accessibilityState.
      React.createElement(
        View,
        { onPress: () => onPress(), accessibilityState: { disabled: !!disabled }, testID, accessibilityRole: 'button', ...props },
        React.createElement(Text, { testID: `${testID}-label` }, label),
      ),
  };
});

jest.mock('../GreetingShimmer', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    GreetingShimmer: () => React.createElement(View, { testID: 'greeting-shimmer-mock' }),
  };
});

jest.mock('../TypingIndicator', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    TypingIndicator: () => React.createElement(View, { testID: 'typing-indicator-mock' }),
  };
});

const theme = null;

const GREETINGS = ['First hello', 'Second hello', 'Third hello'];

describe('AlternateGreetingSwiper', () => {
  beforeEach(() => {
    mockUseReducedMotion.mockReset();
    mockUseReducedMotion.mockReturnValue(false);
  });

  it('renders the swipe pager with a {{n}}/{{total}} indicator', async () => {
    const { getByTestId, getByText } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    expect(getByTestId('greeting-swiper-pager')).toBeTruthy();
    // All pages render inside the pager (horizontal ScrollView).
    expect(getByText('First hello')).toBeTruthy();
    expect(getByText('Second hello')).toBeTruthy();
    expect(getByText('Third hello')).toBeTruthy();
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('1/3');
  });

  it('chevron navigation updates the indicator and clamps at the ends', async () => {
    const { getByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    // Start at 1/3 — prev disabled.
    expect(getByTestId('greeting-swiper-prev').props.accessibilityState.disabled).toBe(true);
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('2/3');
    expect(getByTestId('greeting-swiper-prev').props.accessibilityState.disabled).toBe(false);
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
    expect(getByTestId('greeting-swiper-next').props.accessibilityState.disabled).toBe(true);
    // Pressing next past the end stays clamped.
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
  });

  it('reduced-motion → chevrons only (single static page, no pager)', async () => {
    mockUseReducedMotion.mockReturnValue(true);
    const { getByTestId, queryByTestId, getByText } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    expect(queryByTestId('greeting-swiper-pager')).toBeNull();
    expect(getByTestId('greeting-swiper-page')).toBeTruthy();
    // Only the current page renders; chevrons still navigate.
    expect(getByText('First hello')).toBeTruthy();
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('1/3');
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    expect(getByText('Second hello')).toBeTruthy();
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('2/3');
  });

  it('renders nothing when there are no greetings', async () => {
    const { queryByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={[]}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    expect(queryByTestId('greeting-swiper-pager')).toBeNull();
    expect(queryByTestId('greeting-swiper-page')).toBeNull();
  });

  it('marks the delivered opening with the active-opening label (audit row 7)', async () => {
    const { getByTestId, getAllByTestId, getByText } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
        activeLabel="Opening 3 · Fourth Year"
      />,
    );
    // Only the delivered (first) page carries the marker.
    expect(getAllByTestId('greeting-bubble-label')).toHaveLength(1);
    expect(getByTestId('greeting-bubble-label').props.children).toBe(
      'Opening 3 · Fourth Year',
    );
    expect(getByText('First hello')).toBeTruthy();
  });

  it('renders ONE static, labelled bubble once the conversation has started (audit row 6)', async () => {
    const { getByTestId, queryByTestId, queryByText } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
        activeLabel="Opening 2 · Yule Ball"
        interactive={false}
      />,
    );
    // No pager, no chevrons, no regenerate slot — nothing that looks tappable.
    expect(queryByTestId('greeting-swiper-pager')).toBeNull();
    expect(queryByTestId('greeting-swiper-prev')).toBeNull();
    expect(queryByTestId('greeting-swiper-next')).toBeNull();
    expect(queryByTestId('greeting-swiper-regenerate')).toBeNull();
    // The live opening (page 0 = the delivered text) is still shown, marked.
    expect(getByTestId('greeting-swiper-static')).toBeTruthy();
    expect(getByTestId('greeting-bubble-label').props.children).toBe(
      'Opening 2 · Yule Ball',
    );
    expect(getByTestId('greeting-bubble-text').props.children).toBe('First hello');
    expect(queryByText('Second hello')).toBeNull();
  });
});

describe('chevron accessibility (icon-only controls)', () => {
  it('names both chevrons for screen readers and keeps a ≥48 dp touch box', async () => {
    const { getByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );

    // i18n is stubbed to the key, so the label IS the key.
    const prev = getByTestId('greeting-swiper-prev');
    const next = getByTestId('greeting-swiper-next');
    expect(prev.props.accessibilityLabel).toBe('previousOpening');
    expect(next.props.accessibilityLabel).toBe('nextOpening');
    expect(prev.props.accessibilityRole).toBe('button');
    expect(next.props.accessibilityRole).toBe('button');

    // Android asks for ≥48 dp: the styled box is the touchable.
    for (const chevron of [prev, next]) {
      const style = [].concat(chevron.props.style).filter(Boolean);
      const merged = Object.assign({}, ...style.map((s: any) => s));
      expect(merged.height).toBeGreaterThanOrEqual(48);
      expect(merged.width).toBeGreaterThanOrEqual(48);
    }
  });
});

describe('live opening at its natural position (carousel de-duplication)', () => {
  beforeEach(() => {
    mockUseReducedMotion.mockReset();
    mockUseReducedMotion.mockReturnValue(false);
  });

  it('opens on the live page (index 2 → 3/3) and highlights ONLY that page', async () => {
    const { getByTestId, getAllByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        liveIndex={2}
        charName="Aria"
        userName="Alex"
        theme={theme}
        activeLabel="Opening 2 · Third Year"
      />,
    );
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
    expect(getByTestId('greeting-swiper-prev').props.accessibilityState.disabled).toBe(false);
    expect(getByTestId('greeting-swiper-next').props.accessibilityState.disabled).toBe(true);
    expect(
      getAllByTestId('greeting-bubble-text').map(node => node.props.variant),
    ).toEqual(['secondary', 'secondary', 'primary']);
    // The marker appears once, on the live page.
    expect(getAllByTestId('greeting-bubble-label')).toHaveLength(1);
    expect(getAllByTestId('greeting-bubble-label')[0].props.children).toBe(
      'Opening 2 · Third Year',
    );
  });

  it('no live greeting (D21 start without an opening): starts at 1/3, none highlighted, no marker', async () => {
    const { getByTestId, getAllByTestId, queryAllByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        liveIndex={null}
        charName="Aria"
        userName="Alex"
        theme={theme}
        activeLabel="Opening 3 · Fourth Year"
      />,
    );
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('1/3');
    expect(
      getAllByTestId('greeting-bubble-text').map(node => node.props.variant),
    ).toEqual(['secondary', 'secondary', 'secondary']);
    expect(queryAllByTestId('greeting-bubble-label')).toHaveLength(0);
  });

  it('follows a changed liveIndex after layout (swap in place)', async () => {
    const { getByTestId, rerender } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        liveIndex={0}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    const pager = getByTestId('greeting-swiper-pager');
    await act(async () => {
      fireEvent(pager, 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 336, height: 200 } },
      });
    });
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('1/3');

    await rerender(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        liveIndex={2}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
  });

  it('reduced motion: follows a changed liveIndex (profile loads after greeting) without a pager', async () => {
    mockUseReducedMotion.mockReturnValue(true);
    const { getByTestId, rerender, getByText } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        liveIndex={0}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('1/3');
    expect(getByText('First hello')).toBeTruthy();

    await rerender(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        liveIndex={2}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
    expect(getByText('Third hello')).toBeTruthy();
  });

  it('static bubble shows the LIVE opening (not page 0) after a swap', async () => {
    const { getByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        liveIndex={2}
        charName="Aria"
        userName="Alex"
        theme={theme}
        activeLabel="Opening 3 · Fourth Year"
        interactive={false}
      />,
    );
    expect(getByTestId('greeting-swiper-static')).toBeTruthy();
    expect(getByTestId('greeting-bubble-text').props.children).toBe(
      'Third hello',
    );
    expect(getByTestId('greeting-bubble-label').props.children).toBe(
      'Opening 3 · Fourth Year',
    );
  });
});

describe('D24 — fixed chevron header above the greeting bubble', () => {
  it('renders the chevrons + indicator in a header row BEFORE the pager', async () => {
    const { getByTestId, getAllByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );

    const order = getAllByTestId(/^greeting-swiper-(header|pager)$/).map(
      node => node.props.testID,
    );
    expect(order).toEqual(['greeting-swiper-header', 'greeting-swiper-pager']);

    const header = getByTestId('greeting-swiper-header');
    expect(within(header).getByTestId('greeting-swiper-prev')).toBeTruthy();
    expect(within(header).getByTestId('greeting-swiper-indicator')).toBeTruthy();
    expect(within(header).getByTestId('greeting-swiper-next')).toBeTruthy();
  });

  it('lights the live opening (page 0) and keeps preview pages muted', async () => {
    const { getAllByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    expect(
      getAllByTestId('greeting-bubble-text').map(node => node.props.variant),
    ).toEqual(['primary', 'secondary', 'secondary']);
  });
});

describe('pager geometry (F5: measured width, not window width)', () => {  it('maps an index to a scroll offset at the measured page width', () => {
    // The chat renders the pager inside a 12 pt padded wrapper, so the page is
    // 24 px narrower than the window. Offsets must use the measured width.
    expect(pageOffsetForIndex(0, 336)).toBe(0);
    expect(pageOffsetForIndex(2, 336)).toBe(672);
    expect(pageOffsetForIndex(2, 0)).toBe(0);
  });

  it('derives the settled page from the offset at the measured width', () => {
    expect(pageIndexFromOffset(0, 336)).toBe(0);
    expect(pageIndexFromOffset(340, 336)).toBe(1);
    expect(pageIndexFromOffset(672, 336)).toBe(2);
    // Guard: an unmeasured pager never divides by zero.
    expect(pageIndexFromOffset(500, 0)).toBe(0);
  });

  it('sizes every page from the pager layout width', async () => {
    const { getByTestId, getAllByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );

    const pager = getByTestId('greeting-swiper-pager');
    // The chat's padded wrapper makes the pager 24 px narrower than the window.
    await act(async () => {
      fireEvent(pager, 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 336, height: 200 } },
      });
    });

    // Every page is exactly the pager's own width — so the last page can land
    // and `n/total` cannot drift (the old code used Dimensions window width).
    const pages = getAllByTestId(/^greeting-swiper-page-\d+$/);
    expect(pages).toHaveLength(GREETINGS.length);
    for (const page of pages) {
      expect(page.props.style).toEqual(
        expect.arrayContaining([expect.objectContaining({ width: 336 })]),
      );
    }
  });
});

describe('parseAlternateGreetings', () => {
  it('parses a valid JSON string array', () => {
    expect(
      parseAlternateGreetings('["One","Two","Three"]'),
    ).toEqual(['One', 'Two', 'Three']);
  });

  it('filters out non-strings and empty entries', () => {
    expect(
      parseAlternateGreetings('["One", 42, "", null, "Two"]'),
    ).toEqual(['One', 'Two']);
  });

  it('returns [] for null/undefined/empty', () => {
    expect(parseAlternateGreetings(null)).toEqual([]);
    expect(parseAlternateGreetings(undefined)).toEqual([]);
    expect(parseAlternateGreetings('')).toEqual([]);
  });

  it('returns [] for malformed JSON or non-array values', () => {
    expect(parseAlternateGreetings('{not json')).toEqual([]);
    expect(parseAlternateGreetings('{"a":1}')).toEqual([]);
    expect(parseAlternateGreetings('"just a string"')).toEqual([]);
  });
});
