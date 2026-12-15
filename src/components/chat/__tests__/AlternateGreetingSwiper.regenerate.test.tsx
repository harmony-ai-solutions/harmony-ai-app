/**
 * AlternateGreetingSwiper — regenerate-slot tests (§2-4).
 *
 * The regenerate slot (enabled in P2) appears AFTER the last authored greeting
 * when `onRegenerateSwipe` is provided: swiping past the last page (or tapping
 * ⟳) shows a shimmer slot + dispatches GENERATE_GREETING via the callback.
 * No slot when `onRegenerateSwipe` is absent (P1 authored-only behaviour).
 */

import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { AlternateGreetingSwiper } from '../AlternateGreetingSwiper';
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
      React.createElement(
        View,
        {
          onPress: () => onPress(),
          accessibilityState: { disabled: !!disabled },
          testID,
          accessibilityRole: 'button',
          ...props,
        },
        React.createElement(Text, { testID: `${testID}-label` }, label),
      ),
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

describe('AlternateGreetingSwiper — regenerate slot (§2-4)', () => {
  beforeEach(() => {
    mockUseReducedMotion.mockReset();
    mockUseReducedMotion.mockReturnValue(false);
  });

  it('renders the regenerate action OUTSIDE the pager when onRegenerateSwipe is provided', async () => {
    const onRegenerate = jest.fn();
    const { getByTestId, getAllByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
        onRegenerateSwipe={onRegenerate}
      />,
    );
    // The regenerate affordance exists but is not an out-of-range pager page.
    expect(getByTestId('greeting-swiper-regenerate')).toBeTruthy();
    expect(getByTestId('greeting-swiper-regenerate-button')).toBeTruthy();
    expect(getAllByTestId(/^greeting-swiper-page-\d+$/)).toHaveLength(3);
    expect(getByTestId('greeting-swiper-regenerate').props.testID).not.toBe(
      'greeting-swiper-page-3',
    );
  });

  it('chevron at the last authored greeting is a no-op and never dispatches', async () => {
    const onRegenerate = jest.fn();
    const { getByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
        onRegenerateSwipe={onRegenerate}
      />,
    );
    // 1/3 → 2/3 → 3/3 (last authored) — next stays at 3/3, disabled.
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
    expect(
      getByTestId('greeting-swiper-next').props.accessibilityState.disabled,
    ).toBe(true);
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
    expect(onRegenerate).not.toHaveBeenCalled();
  });

  it('animated pager: an out-of-range swipe offset clamps to the last authored page and never dispatches', async () => {
    const onRegenerate = jest.fn();
    const { getByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
        onRegenerateSwipe={onRegenerate}
      />,
    );
    const pager = getByTestId('greeting-swiper-pager');
    await act(async () => {
      fireEvent(pager, 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 336, height: 200 } },
      });
    });
    await act(async () => {
      fireEvent(pager, 'momentumScrollEnd', {
        nativeEvent: { contentOffset: { x: 336 * 3, y: 0 } },
      });
    });
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
    expect(onRegenerate).not.toHaveBeenCalled();
  });

  it('tapping the ⟳ Generate-another button dispatches', async () => {
    const onRegenerate = jest.fn();
    const { getByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
        onRegenerateSwipe={onRegenerate}
      />,
    );
    await fireEvent.press(getByTestId('greeting-swiper-regenerate-button'));
    expect(onRegenerate).toHaveBeenCalledTimes(1);
    expect(getByTestId('greeting-swiper-regenerate-button-label').props.children).toBe(
      'generateAnother',
    );
  });

  it('no regenerate slot when onRegenerateSwipe is absent (authored-only)', async () => {
    const { queryByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    expect(queryByTestId('greeting-swiper-regenerate')).toBeNull();
  });

  it('reduced-motion: chevrons clamp at the last authored page and never dispatch', async () => {
    mockUseReducedMotion.mockReturnValue(true);
    const onRegenerate = jest.fn();
    const { getByTestId, getByText, queryByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        charName="Aria"
        userName="Alex"
        theme={theme}
        onRegenerateSwipe={onRegenerate}
      />,
    );
    // Static single page: step through 1/3 → 2/3 → 3/3, then stays clamped.
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    expect(getByText('Third hello')).toBeTruthy();
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
    expect(
      getByTestId('greeting-swiper-next').props.accessibilityState.disabled,
    ).toBe(true);
    await act(async () => {
      getByTestId('greeting-swiper-next').props.onPress();
    });
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
    expect(getByText('Third hello')).toBeTruthy();
    expect(queryByTestId('greeting-swiper-pager')).toBeNull();
    expect(onRegenerate).not.toHaveBeenCalled();
  });

  it('an out-of-range liveIndex is clamped (never treated as "no live opening")', async () => {
    const { getByTestId, getAllByTestId } = await render(
      <AlternateGreetingSwiper
        greetings={GREETINGS}
        liveIndex={99}
        charName="Aria"
        userName="Alex"
        theme={theme}
      />,
    );
    // Clamped to the last authored page and still highlighted as live.
    expect(getByTestId('greeting-swiper-indicator').props.children).toBe('3/3');
    expect(
      getAllByTestId('greeting-bubble-text').map(node => node.props.variant),
    ).toEqual(['secondary', 'secondary', 'primary']);
  });
});
