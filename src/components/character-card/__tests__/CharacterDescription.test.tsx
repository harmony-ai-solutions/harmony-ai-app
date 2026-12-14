import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { CharacterDescription, useCollapsedLines } from '../CharacterDescription';

const THEME = {
  colors: {
    accent: {
      primary: '#b84fd0',
      secondary: '#4a5fcf',
      primaryHover: '#cf6be5',
      secondaryHover: '#6b7de8',
    },
    background: { base: '#0b0f19', surface: '#0f1525', elevated: '#151d30', hover: '#1e2842' },
    border: { default: '#2e2355', focus: '#b84fd0', hover: '#3e2a6b', accent: '#b84fd0' },
    text: { primary: '#f0edf6', secondary: '#d2cde3', muted: '#9692b0', disabled: '#6b6780' },
    status: { error: '#ef5350', success: '#4caf82', warning: '#f0a23b', info: '#4d9bf0' },
    gradients: { primary: '', secondary: '', surface: '' },
    glass: {
      cardOpacity: 0.48,
      glowOpacity: 0.25,
      glowRadius: 24,
      borderGradientStart: 'rgba(255,255,255,0.45)',
      borderGradientEnd: 'rgba(184,79,208,0.30)',
    },
    typography: { headerOpacity: 1, subtextOpacity: 0.7, captionOpacity: 0.5 },
  },
} as any;

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({ theme: THEME }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: any) => {
      switch (key) {
        case 'paragraphsMeta':
          return `${opts.count} paragraphs · ${opts.minutes} min read`;
        case 'paragraphCount':
          return `${opts.count} paragraphs`;
        case 'readMoreAbout':
          return `Read more about ${opts.name}`;
        case 'showLessAbout':
          return `Show less about ${opts.name}`;
        case 'bioTitle':
          return 'Bio';
        case 'aboutTitle':
          return 'About';
        default:
          return key;
      }
    },
  }),
}));

const LONG_TEXT = [
  'Iris is a lighthouse keeper who counts the ships that never arrive. She keeps a ledger of storms and a lamp that burns without oil.',
  'She speaks in tides and warnings. Her hair is salt-white and tangled with rope. She never sleeps when the fog is thick, and she never forgets a face.',
  'Some say she is a ghost; others say the lighthouse is. Either way the ships keep coming, and the light keeps turning over the black water.',
].join('\n\n');

function flatten(style: any): Record<string, any> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce((acc, item) => ({ ...acc, ...flatten(item) }), {});
  }
  return typeof style === 'object' ? { ...style } : {};
}

async function layoutParagraphs(
  utils: Awaited<ReturnType<typeof render>>,
  linesPerParagraph = 5,
  lineHeight = 24,
  count = 3,
) {
  for (let i = 0; i < count; i++) {
    await fireEvent(utils.getByTestId(`character-description-paragraph-${i}`), 'textLayout', {
      nativeEvent: {
        lines: Array.from({ length: linesPerParagraph }, () => ({ height: lineHeight })),
      },
    });
  }
}

describe('CharacterDescription', () => {
  it('renders one Text per restored paragraph and a Read more control for long text', async () => {
    const utils = await render(
      <CharacterDescription
        text={LONG_TEXT}
        variant="panel"
        leadEmphasis
        showMeta
        name="Iris"
        testIDPrefix="character-description"
      />,
    );

    expect(utils.getByTestId('character-description-paragraph-0')).toBeTruthy();
    expect(utils.getByTestId('character-description-paragraph-1')).toBeTruthy();
    expect(utils.getByTestId('character-description-paragraph-2')).toBeTruthy();

    const toggle = utils.getByTestId('character-description-toggle');
    expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
    expect(toggle.props.accessibilityLabel).toBe('Read more about Iris');
    expect(utils.getByText('readMore')).toBeTruthy();
    expect(utils.getByTestId('character-description-fade')).toBeTruthy();
    expect(utils.getByTestId('character-description-meta').props.children).toBe(
      '3 paragraphs · 1 min read',
    );
  });

  it('expands and collapses with Show less, hiding the fade', async () => {
    const onExpandedChange = jest.fn();
    const utils = await render(
      <CharacterDescription
        text={LONG_TEXT}
        variant="panel"
        name="Iris"
        onExpandedChange={onExpandedChange}
      />,
    );
    await layoutParagraphs(utils);

    await fireEvent.press(utils.getByTestId('character-description-toggle'));

    expect(
      utils.getByTestId('character-description-toggle').props.accessibilityState,
    ).toEqual(expect.objectContaining({ expanded: true }));
    expect(
      utils.getByTestId('character-description-toggle').props.accessibilityLabel,
    ).toBe('Show less about Iris');
    expect(utils.getByText('showLess')).toBeTruthy();
    expect(utils.queryByTestId('character-description-fade')).toBeNull();
    expect(
      flatten(utils.getByTestId('character-description-body').props.style).maxHeight,
    ).toBeUndefined();
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);

    await fireEvent.press(utils.getByTestId('character-description-toggle'));
    expect(
      utils.getByTestId('character-description-toggle').props.accessibilityState,
    ).toEqual(expect.objectContaining({ expanded: false }));
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
  });

  it('derives the clamp height from the measured line height (Dynamic Type safe)', async () => {
    const utils = await render(
      <CharacterDescription
        text={LONG_TEXT}
        variant="panel"
        collapsedLines={6}
        name="Iris"
      />,
    );
    await layoutParagraphs(utils, 5, 30);
    const flat = flatten(
      utils.getByTestId('character-description-body').props.style,
    );
    expect(flat.maxHeight).toBe(180); // measured 30 × 6 lines
    expect(flat.overflow).toBe('hidden');
  });

  it('hides the control for text that fits once measured', async () => {
    const utils = await render(
      <CharacterDescription
        text={'A medium description that wraps into a short bio. '.repeat(6)}
        variant="about"
        name="Iris"
      />,
    );
    // One paragraph, one line — fits inside the clamp.
    const paragraph = utils.getByTestId('character-description-paragraph-0');
    await fireEvent(paragraph, 'textLayout', {
      nativeEvent: { lines: [{ height: 24 }] },
    });
    expect(utils.queryByTestId('character-description-toggle')).toBeNull();
    expect(utils.queryByTestId('character-description-fade')).toBeNull();
    expect(flatten(utils.getByTestId('character-description-body').props.style).maxHeight).toBeUndefined();
  });

  it('renders short text in full: no control, no fade, no meta, no clamp', async () => {
    const utils = await render(
      <CharacterDescription
        text="A soft-spoken archivist who remembers every book he has ever touched."
        variant="panel"
        leadEmphasis
        showMeta
        name="Archivist"
      />,
    );

    expect(utils.queryByTestId('character-description-toggle')).toBeNull();
    expect(utils.queryByTestId('character-description-fade')).toBeNull();
    expect(utils.queryByTestId('character-description-meta')).toBeNull();
    expect(utils.queryByTestId('character-description-lead')).toBeNull();
    expect(
      flatten(utils.getByTestId('character-description-body').props.style).maxHeight,
    ).toBeUndefined();
  });

  it('extends the read-more control target to at least 44 dp', async () => {
    const utils = await render(
      <CharacterDescription text={LONG_TEXT} variant="panel" name="Iris" />,
    );
    const flat = flatten(
      utils.getByTestId('character-description-toggle').props.style,
    );
    expect(flat.minHeight).toBeGreaterThanOrEqual(44);
  });

  it('emphasises the lead sentence of paragraph 1 and restores paragraphs', async () => {
    const utils = await render(
      <CharacterDescription
        text={LONG_TEXT}
        variant="panel"
        leadEmphasis
        name="Iris"
      />,
    );
    expect(utils.getByTestId('character-description-lead').props.children).toBe(
      'Iris is a lighthouse keeper who counts the ships that never arrive.',
    );
    expect(utils.getByTestId('character-description-paragraph-0')).toBeTruthy();
  });
});

describe('useCollapsedLines', () => {
  it('uses the fallback line height before measurement', async () => {
    let captured: ReturnType<typeof useCollapsedLines> | null = null;
    const Probe = ({ lines, fallback }: { lines: number; fallback: number }) => {
      captured = useCollapsedLines(lines, fallback);
      return null;
    };
    await render(<Probe lines={6} fallback={24} />);
    expect(captured!.lineHeight).toBe(24);
    expect(captured!.clampHeight).toBe(144);
  });

  it('recomputes the clamp from the measured line height', async () => {
    let captured: ReturnType<typeof useCollapsedLines> | null = null;
    const Probe = ({ lines, fallback }: { lines: number; fallback: number }) => {
      captured = useCollapsedLines(lines, fallback);
      return null;
    };
    const utils = await render(<Probe lines={5} fallback={24} />);
    await act(async () => { captured!.measureLineHeight(48); });
    await utils.rerender(<Probe lines={5} fallback={24} />);
    expect(captured!.lineHeight).toBe(48);
    expect(captured!.clampHeight).toBe(240);
  });
});


