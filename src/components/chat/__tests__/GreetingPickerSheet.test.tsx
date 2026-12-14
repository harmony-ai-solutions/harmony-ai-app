/**
 * GreetingPickerSheet — structure/render tests.
 *
 * Owner device finding: on the 1080×2400 screen the sheet filled the viewport,
 * the 9 opening rows + scenario block pushed the footer ("Keep the default
 * opening" / "Cancel") behind the gesture bar. The option list must scroll
 * inside the sheet's maxHeight while the footer stays pinned inside the safe
 * area (bottom inset), on normal and compact screens alike.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import { GreetingPickerSheet } from '../GreetingPickerSheet';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
}));

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#7c3aed', secondary: '#a78bfa', primaryHover: '#6d28d9' },
        background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e' },
        border: { default: '#333333' },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa' },
      },
    },
  }),
}));

jest.mock('react-native-linear-gradient', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, style, ...props }: any) =>
    React.createElement(View, { style, ...props }, children);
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

jest.mock('react-native-paper', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    Provider: ({ children }: any) => children,
    Portal: ({ children }: any) => React.createElement(View, null, children),
    Modal: ({ children, ...props }: any) =>
      props.visible
        ? React.createElement(
            View,
            {
              visible: props.visible,
              style: props.style,
              contentContainerStyle: props.contentContainerStyle,
              testID: props.testID,
            },
            children,
          )
        : null,
  };
});

const OPTIONS = [
  { index: 0, kind: 'default', text: 'First opening', position: null, tag: null },
  ...[1, 2, 3, 4, 5, 6, 7].map(n => ({
    index: n,
    kind: 'alternate',
    text: `Alternate ${n}`,
    position: n,
    tag: n === 7 ? 'After the Battle' : null,
  })),
  { index: -1, kind: 'none', text: '', position: null, tag: null },
] as any[];

const baseProps = {
  open: true,
  mode: 'restart' as const,
  characterName: 'Draconia Malfoy',
  scenario: 'The story takes place during the Hogwarts years.',
  options: OPTIONS,
  selectedIndex: 0,
  busy: false,
  used: false,
  userName: 'Alex',
  onSelect: jest.fn(),
  onDismiss: jest.fn(),
};

describe('GreetingPickerSheet — scrollable list + pinned footer', () => {
  beforeEach(() => jest.clearAllMocks());

  it('renders nothing while closed', async () => {
    const { queryByTestId } = await render(
      <GreetingPickerSheet {...baseProps} open={false} />,
    );
    expect(queryByTestId('opening-picker-sheet')).toBeNull();
  });

  it('keeps all 9 rows + scenario inside the scroll region and the footer OUTSIDE it', async () => {
    const { getByTestId } = await render(<GreetingPickerSheet {...baseProps} />);

    const scroll = getByTestId('opening-picker-scroll');
    // Every option row and the scenario block live in the scrollable list.
    for (const index of [0, 1, 2, 3, 4, 5, 6, 7, -1]) {
      expect(within(scroll).getByTestId(`opening-option-${index}`)).toBeTruthy();
    }
    expect(within(scroll).getByTestId('opening-picker-scenario')).toBeTruthy();

    // The footer (Keep/Cancel) is a SIBLING of the ScrollView so it can never
    // scroll out of the viewport or be clipped by the list content.
    const footer = getByTestId('opening-picker-footer');
    expect(within(scroll).queryByTestId('opening-picker-dismiss')).toBeNull();
    expect(within(footer).getByTestId('opening-picker-dismiss')).toBeTruthy();
    expect(
      within(footer).getByTestId('opening-picker-dismiss-label').props.children,
    ).toBe('common:cancel');
  });

  it('lets the option list shrink inside the sheet maxHeight (flexShrink: 1)', async () => {
    const { getByTestId } = await render(<GreetingPickerSheet {...baseProps} />);

    const scrollStyle = StyleSheet.flatten(getByTestId('opening-picker-scroll').props.style);
    expect(scrollStyle.flexShrink).toBe(1);
    expect(scrollStyle.flexGrow).toBe(0);

    // The bounded max height lives on OUR shell (not only the Modal container):
    // a numeric maxHeight gives the ScrollView a definite parent to shrink
    // against. RN's default test window is 750×1334 → 86% = 1147.
    const shellStyle = StyleSheet.flatten(getByTestId('opening-picker-shell').props.style);
    expect(typeof shellStyle.maxHeight).toBe('number');
    expect(shellStyle.maxHeight).toBe(Math.round(1334 * 0.86));

    // Footer reserves the bottom safe-area inset (24) + 12 px of padding so the
    // Cancel/Keep button sits above the gesture bar.
    const footerStyle = StyleSheet.flatten(getByTestId('opening-picker-footer').props.style);
    expect(footerStyle.paddingBottom).toBe(36);
    expect(footerStyle.flexShrink).toBe(0);
  });

  it('keeps the footer visible on a compact window (short viewport)', async () => {
    // Compact 720×1280 emulator window: the sheet's maxHeight (88% ≈ 1126 px)
    // is smaller than header + 9 rows + scenario + footer (~1500 px). The
    // ScrollView is the only shrinkable child (flexShrink 1) and the footer is
    // not shrinkable (flexShrink 0), so the footer stays inside the sheet.
    const { getByTestId } = await render(
            <GreetingPickerSheet
        {...baseProps}
        mode="first"
        options={OPTIONS}
      />,
    );

    const footer = getByTestId('opening-picker-footer');
    expect(
      within(footer).getByTestId('opening-picker-dismiss-label').props.children,
    ).toBe('openingPickerKeepDefault');
    const scrollStyle = StyleSheet.flatten(getByTestId('opening-picker-scroll').props.style);
    expect(scrollStyle.flexShrink).toBe(1);
  });

  it('row tap previews (no dispatch yet), confirm dispatches, dismiss forwards', async () => {
    const { getByTestId, rerender } = await render(<GreetingPickerSheet {...baseProps} />);
    await fireEvent.press(getByTestId('opening-option-7'));
    expect(baseProps.onSelect).not.toHaveBeenCalled();
    expect(getByTestId('opening-picker-preview')).toBeTruthy();
    await fireEvent.press(getByTestId('opening-picker-confirm'));
    expect(baseProps.onSelect).toHaveBeenCalledWith(7);

    await rerender(<GreetingPickerSheet {...baseProps} selectedIndex={0} />);
    const fresh = await render(<GreetingPickerSheet {...baseProps} />);
    await fireEvent.press(fresh.getByTestId('opening-picker-dismiss'));
    expect(baseProps.onDismiss).toHaveBeenCalledTimes(1);

    await fresh.rerender(<GreetingPickerSheet {...baseProps} busy />);
    expect(
      fresh.getByTestId('opening-picker-dismiss').props.accessibilityState.disabled,
    ).toBe(true);
    expect(fresh.getByTestId('opening-picker-busy')).toBeTruthy();
  });
});

describe('GreetingPickerSheet — D25 preview panel (replaces native confirm)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('tapping a row switches to the preview panel with label, tag and full text', async () => {
    const { getByTestId, queryByTestId } = await render(
      <GreetingPickerSheet {...baseProps} mode="first" />,
    );
    await fireEvent.press(getByTestId('opening-option-7'));

    expect(getByTestId('opening-picker-preview')).toBeTruthy();
    expect(queryByTestId('opening-picker-scroll')).toBeNull();
    expect(getByTestId('opening-picker-preview-label').props.children).toBe(
      'openingIndexed',
    );
    expect(getByTestId('opening-picker-preview-tag').props.children).toBe(
      'After the Battle',
    );
    expect(getByTestId('opening-picker-preview-text').props.children).toBe(
      'Alternate 7',
    );
    expect(baseProps.onSelect).not.toHaveBeenCalled();
  });

  it('Back returns to the list with the selection preserved', async () => {
    const { getByTestId, queryByTestId } = await render(
      <GreetingPickerSheet {...baseProps} />,
    );
    await fireEvent.press(getByTestId('opening-option-7'));
    await fireEvent.press(getByTestId('opening-picker-preview-back'));

    expect(queryByTestId('opening-picker-preview')).toBeNull();
    expect(getByTestId('opening-picker-scroll')).toBeTruthy();
    // The previewed row stays selected in the list.
    expect(getByTestId('opening-option-7').props.accessibilityState.selected).toBe(true);
    expect(getByTestId('opening-option-7-selected')).toBeTruthy();
    expect(baseProps.onSelect).not.toHaveBeenCalled();
  });

  it('unused chat: opening → "Replace opening" + replace explanation (D19)', async () => {
    const { getByTestId } = await render(
      <GreetingPickerSheet {...baseProps} used={false} />,
    );
    await fireEvent.press(getByTestId('opening-option-7'));

    expect(getByTestId('opening-picker-preview-title').props.children).toBe(
      'openingConfirmReplaceTitle',
    );
    expect(getByTestId('opening-picker-preview-explanation').props.children).toBe(
      'openingConfirmReplaceBody',
    );
    expect(getByTestId('opening-picker-confirm-label').props.children).toBe(
      'openingConfirmReplaceAction',
    );
  });

  it('unused chat + no opening → "Start without an opening" + remove explanation (D19)', async () => {
    const { getByTestId, queryByTestId } = await render(
      <GreetingPickerSheet {...baseProps} used={false} />,
    );
    await fireEvent.press(getByTestId('opening-option--1'));

    expect(getByTestId('opening-picker-preview-label').props.children).toBe(
      'openingNone',
    );
    expect(queryByTestId('opening-picker-preview-text')).toBeNull();
    expect(getByTestId('opening-picker-preview-title').props.children).toBe(
      'openingConfirmRemoveTitle',
    );
    expect(getByTestId('opening-picker-preview-explanation').props.children).toBe(
      'openingConfirmRemoveBody',
    );
    expect(getByTestId('opening-picker-confirm-label').props.children).toBe(
      'openingConfirmStartNoOpeningAction',
    );
  });

  it('used chat: opening → "Start from this opening" + restart explanation (D19)', async () => {
    const { getByTestId } = await render(
      <GreetingPickerSheet {...baseProps} used />,
    );
    await fireEvent.press(getByTestId('opening-option-7'));

    expect(getByTestId('opening-picker-preview-title').props.children).toBe(
      'openingConfirmRestartTitle',
    );
    expect(getByTestId('opening-picker-preview-explanation').props.children).toBe(
      'openingConfirmRestartBody',
    );
    expect(getByTestId('opening-picker-confirm-label').props.children).toBe(
      'openingConfirmStartAction',
    );
  });

  it('used chat + no opening → "Start without an opening" + no-opening restart explanation (D19)', async () => {
    const { getByTestId } = await render(
      <GreetingPickerSheet {...baseProps} used />,
    );
    await fireEvent.press(getByTestId('opening-option--1'));

    expect(getByTestId('opening-picker-preview-explanation').props.children).toBe(
      'openingConfirmRestartNoOpeningBody',
    );
    expect(getByTestId('opening-picker-confirm-label').props.children).toBe(
      'openingConfirmStartNoOpeningAction',
    );
  });

  it('chat-start picker (first mode): "Start with this opening?" copy', async () => {
    const { getByTestId } = await render(
      <GreetingPickerSheet {...baseProps} mode="first" used={false} />,
    );
    await fireEvent.press(getByTestId('opening-option-1'));
    expect(getByTestId('opening-picker-preview-label').props.children).toBe(
      'openingIndexed',
    );
    expect(getByTestId('opening-picker-preview-title').props.children).toBe(
      'openingConfirmFirstTitle',
    );
    expect(getByTestId('opening-picker-preview-explanation').props.children).toBe(
      'openingConfirmFirstBody',
    );
    expect(getByTestId('opening-picker-confirm-label').props.children).toBe(
      'openingConfirmFirstAction',
    );
    await fireEvent.press(getByTestId('opening-picker-confirm'));
    expect(baseProps.onSelect).toHaveBeenCalledWith(1);
  });

  it('chat-start picker (first mode) + no opening keeps "Start without an opening"', async () => {
    const { getByTestId } = await render(
      <GreetingPickerSheet {...baseProps} mode="first" used={false} />,
    );
    await fireEvent.press(getByTestId('opening-option--1'));
    expect(getByTestId('opening-picker-preview-title').props.children).toBe(
      'openingConfirmRemoveTitle',
    );
    expect(getByTestId('opening-picker-preview-explanation').props.children).toBe(
      'openingConfirmRemoveBody',
    );
    expect(getByTestId('opening-picker-confirm-label').props.children).toBe(
      'openingConfirmStartNoOpeningAction',
    );
  });

  it('preview Back is a ≥48 dp touch target with the accessibility label "Back"', async () => {
    const { getByTestId } = await render(
      <GreetingPickerSheet {...baseProps} mode="first" />,
    );
    await fireEvent.press(getByTestId('opening-option-2'));
    const back = getByTestId('opening-picker-preview-back');
    expect(back.props.accessibilityLabel).toBe('common:back');
    const style = StyleSheet.flatten(back.props.style);
    expect(style.minHeight).toBeGreaterThanOrEqual(48);
    expect(style.minWidth).toBeGreaterThanOrEqual(48);
    expect(style.alignSelf).toBe('flex-start');
  });
});



