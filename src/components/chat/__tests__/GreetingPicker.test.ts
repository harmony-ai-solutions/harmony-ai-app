/**
 * greetingPicker — pure helpers for the authored-opening picker (contract
 * 1.15.0, SELECT_GREETING).
 *
 * The critical invariant: rows carry their ENGINE index (0 = first_mes,
 * n = alternate_greetings[n-1], -1 = no opening). A blank alternate keeps its
 * positional slot, so the rows after it must NOT shift.
 */
import {
  NO_OPENING_INDEX,
  buildOpeningCarousel,
  buildOpeningOptions,
  hasAuthoredOpenings,
  isSelectableGreetingIndex,
  openingFirstLine,
  openingLabelParts,
  openingTag,
  parseAlternateGreetingsPositional,
  resolveActiveOpening,
} from '../greetingPicker';

const FIRST_MES =
  'September 1991 — First Year, Hogwarts Express\nDraconia Malfoy stops in the compartment doorway with Crabbe and Goyle behind her.';
const ALT_FOURTH =
  'December 1994 — Fourth Year, Yule Ball\nDraconia has spent the evening insisting she does not care.';
const ALT_FIFTH =
  'September 1995 — Fifth Year, Hogwarts Express\nDraconia taps the new prefect badge on her chest.';

function profile(alts: string[], firstMes: string | null = FIRST_MES) {
  return {
    first_mes: firstMes,
    alternate_greetings: JSON.stringify(alts),
  };
}

describe('parseAlternateGreetingsPositional', () => {
  it('keeps every slot, including blanks and non-strings', () => {
    expect(parseAlternateGreetingsPositional(JSON.stringify(['a', '', 'c']))).toEqual([
      'a',
      '',
      'c',
    ]);
    expect(
      parseAlternateGreetingsPositional(JSON.stringify(['a', 42, null, 'd'])),
    ).toEqual(['a', '', '', 'd']);
  });

  it('degrades malformed / empty / null columns to []', () => {
    expect(parseAlternateGreetingsPositional('')).toEqual([]);
    expect(parseAlternateGreetingsPositional(null)).toEqual([]);
    expect(parseAlternateGreetingsPositional(undefined)).toEqual([]);
    expect(parseAlternateGreetingsPositional('not json')).toEqual([]);
    expect(parseAlternateGreetingsPositional('{"a":1}')).toEqual([]);
  });
});

describe('openingFirstLine', () => {
  it('takes the first non-empty line, trimmed', () => {
    expect(openingFirstLine('\n  September 1992 — Second Year  \nbody')).toBe(
      'September 1992 — Second Year',
    );
  });

  it('truncates long lines with an ellipsis', () => {
    const line = openingFirstLine('x'.repeat(200), 20);
    expect(line.length).toBe(20);
    expect(line.endsWith('…')).toBe(true);
  });

  it('returns an empty string for blank text', () => {
    expect(openingFirstLine('')).toBe('');
    expect(openingFirstLine(null)).toBe('');
  });
});

describe('openingTag', () => {
  it('derives the scene after the em dash, before the first comma', () => {
    expect(openingTag(ALT_FOURTH)).toBe('Fourth Year');
    expect(openingTag('May 1998 — After the Battle, a Ward She Does Not Know')).toBe(
      'After the Battle',
    );
  });

  it('falls back to the year when there is no em dash', () => {
    expect(openingTag('The summer of 1997, at the Manor')).toBe('1997');
  });

  it('returns null when nothing is derivable', () => {
    expect(openingTag('')).toBeNull();
    expect(openingTag('A quiet room with no date')).toBeNull();
  });
});

describe('buildOpeningOptions', () => {
  it('lists default, alternates (engine index n) and "no opening" last', () => {
    const options = buildOpeningOptions(profile([ALT_FOURTH, ALT_FIFTH]));
    expect(options.map(o => o.index)).toEqual([0, 1, 2, NO_OPENING_INDEX]);
    expect(options[0]).toMatchObject({
      kind: 'default',
      tag: 'First Year',
      firstLine: 'September 1991 — First Year, Hogwarts Express',
    });
    expect(options[1]).toMatchObject({ kind: 'alternate', position: 1, index: 1 });
    expect(options[2]).toMatchObject({ kind: 'alternate', position: 2, index: 2 });
    expect(options[3]).toMatchObject({ index: -1, kind: 'none' });
    expect(options[3].text).toBe('');
  });

  it('does NOT shift indices around a blank alternate (positional array)', () => {
    // alt[1] is blank → no row for index 2, but alt[2] stays "Opening 3".
    const options = buildOpeningOptions(profile([ALT_FOURTH, '', ALT_FIFTH]));
    expect(options.map(o => o.index)).toEqual([0, 1, 3, -1]);
    const third = options.find(o => o.index === 3);
    expect(third?.kind).toBe('alternate');
    expect(openingFirstLine(third?.text)).toBe(
      'September 1995 — Fifth Year, Hogwarts Express',
    );
  });

  it('offers no "Default opening" row when first_mes is blank', () => {
    const options = buildOpeningOptions(profile([ALT_FOURTH], null));
    expect(options.map(o => o.index)).toEqual([1, -1]);
    expect(hasAuthoredOpenings(profile([ALT_FOURTH], null))).toBe(true);
  });

  it('a profile without authored openings yields only "no opening"', () => {
    const empty = { first_mes: '', alternate_greetings: '[]' };
    expect(buildOpeningOptions(empty).map(o => o.index)).toEqual([-1]);
    expect(hasAuthoredOpenings(empty)).toBe(false);
    expect(buildOpeningOptions(null).map(o => o.index)).toEqual([-1]);
  });
});

describe('isSelectableGreetingIndex', () => {
  const options = buildOpeningOptions(profile([ALT_FOURTH, '', ALT_FIFTH]));

  it('accepts the rows the picker presents (including -1)', () => {
    for (const index of [0, 1, 3, -1]) {
      expect(isSelectableGreetingIndex(options, index)).toBe(true);
    }
  });

  it('rejects a blank slot, an out-of-range index and a non-integer', () => {
    expect(isSelectableGreetingIndex(options, 2)).toBe(false);
    expect(isSelectableGreetingIndex(options, 99)).toBe(false);
    expect(isSelectableGreetingIndex(options, -2)).toBe(false);
    expect(isSelectableGreetingIndex(options, 1.5)).toBe(false);
  });
});

describe('openingLabelParts', () => {
  it('names the default, an alternate by its position, and the none row', () => {
    const options = buildOpeningOptions(profile([ALT_FOURTH, ALT_FIFTH]));
    expect(openingLabelParts(options[0])).toEqual({ key: 'openingDefault' });
    expect(openingLabelParts(options[2])).toEqual({
      key: 'openingIndexed',
      params: { n: 2 },
    });
    expect(openingLabelParts(options[3])).toEqual({ key: 'openingNone' });
  });
});

describe('buildOpeningCarousel (every authored opening once, live at its natural position)', () => {
  const ALT_SIXTH =
    'February 1997 — Sixth Year, Outside the Room of Requirement\nSnow in the corridor.';
  const prof = profile([ALT_FOURTH, ALT_FIFTH, ALT_SIXTH]);

  it('lists default + alternates in card order with the default live at page 0', () => {
    const carousel = buildOpeningCarousel({ greetingText: FIRST_MES, profile: prof });
    expect(carousel.greetings).toEqual([FIRST_MES, ALT_FOURTH, ALT_FIFTH, ALT_SIXTH]);
    expect(carousel.liveIndex).toBe(0);
  });

  it('after a swap to Opening 2 keeps the default and shows Opening 2 ONCE at its natural position (index 2)', () => {
    const carousel = buildOpeningCarousel({ greetingText: ALT_FIFTH, profile: prof });
    // The old model was [delivered, ...alternates] → duplicated Opening 2 and
    // dropped the default. Now: 4 authored openings, Opening 2 → 3/4.
    expect(carousel.greetings).toEqual([FIRST_MES, ALT_FOURTH, ALT_FIFTH, ALT_SIXTH]);
    expect(carousel.greetings.filter(g => g === ALT_FIFTH)).toHaveLength(1);
    expect(carousel.greetings).toContain(FIRST_MES);
    expect(carousel.liveIndex).toBe(2);
    expect(carousel.greetings[carousel.liveIndex as number]).toBe(ALT_FIFTH);
  });

  it('matches a macro-resolved authored opening at its natural position', () => {
    const macroProfile = profile(['{{char}} waits by the lake.']);
    const carousel = buildOpeningCarousel({
      greetingText: 'Draconia waits by the lake.',
      profile: macroProfile,
      charName: 'Draconia',
    });
    expect(carousel.greetings).toEqual([FIRST_MES, '{{char}} waits by the lake.']);
    expect(carousel.liveIndex).toBe(1);
  });

  it('no live greeting (start without an opening, D21): authored pages in order, liveIndex null', () => {
    const carousel = buildOpeningCarousel({ greetingText: null, profile: prof });
    expect(carousel.greetings).toEqual([FIRST_MES, ALT_FOURTH, ALT_FIFTH, ALT_SIXTH]);
    expect(carousel.liveIndex).toBeNull();
    expect(buildOpeningCarousel({ greetingText: '   ', profile: prof }).liveIndex).toBeNull();
  });

  it('skips blank alternates (same truth as the picker) without duplicates', () => {
    const carousel = buildOpeningCarousel({
      greetingText: ALT_FIFTH,
      profile: profile([ALT_FOURTH, '', ALT_FIFTH]),
    });
    expect(carousel.greetings).toEqual([FIRST_MES, ALT_FOURTH, ALT_FIFTH]);
    expect(carousel.liveIndex).toBe(2);
  });

  it('a generated greeting matching no authored opening stays live as its own first page', () => {
    const carousel = buildOpeningCarousel({
      greetingText: 'A brand-new LLM opening',
      profile: prof,
    });
    expect(carousel.greetings).toEqual([
      'A brand-new LLM opening',
      FIRST_MES,
      ALT_FOURTH,
      ALT_FIFTH,
      ALT_SIXTH,
    ]);
    expect(carousel.liveIndex).toBe(0);
  });

  it('degrades to the delivered greeting when the profile is missing/empty', () => {
    expect(buildOpeningCarousel({ greetingText: 'Hello!', profile: null })).toEqual({
      greetings: ['Hello!'],
      liveIndex: 0,
    });
    expect(buildOpeningCarousel({ greetingText: 'Hello!', profile: {} })).toEqual({
      greetings: ['Hello!'],
      liveIndex: 0,
    });
    expect(buildOpeningCarousel({ greetingText: '', profile: null })).toEqual({
      greetings: [],
      liveIndex: null,
    });
  });

  it('degrades to the delivered greeting for malformed JSON columns', () => {
    expect(
      buildOpeningCarousel({
        greetingText: 'Hello!',
        profile: { alternate_greetings: '{not json' },
      }),
    ).toEqual({ greetings: ['Hello!'], liveIndex: 0 });
    expect(
      buildOpeningCarousel({
        greetingText: 'Hello!',
        profile: { alternate_greetings: '"just a string"' },
      }),
    ).toEqual({ greetings: ['Hello!'], liveIndex: 0 });
  });
});

describe('resolveActiveOpening', () => {
  const prof = profile([ALT_FOURTH, ALT_FIFTH]);

  it('matches the delivered default opening by text', () => {
    const active = resolveActiveOpening({ greetingText: FIRST_MES, profile: prof });
    expect(active?.index).toBe(0);
    expect(active?.kind).toBe('default');
  });

  it('matches a delivered alternate by text (index = position)', () => {
    const active = resolveActiveOpening({ greetingText: ALT_FIFTH, profile: prof });
    expect(active?.index).toBe(2);
    expect(active?.tag).toBe('Fifth Year');
  });

  it('tolerates whitespace/newline differences', () => {
    const active = resolveActiveOpening({
      greetingText: `  ${ALT_FOURTH.replace(/\n/g, ' \r\n ')}  `,
      profile: prof,
    });
    expect(active?.index).toBe(1);
  });

  it('matches macro-bearing authored text after resolution', () => {
    const macroProfile = profile(['{{char}} waits by the lake.']);
    const active = resolveActiveOpening({
      greetingText: 'Draconia waits by the lake.',
      profile: macroProfile,
      charName: 'Draconia',
      userName: 'You',
    });
    expect(active?.index).toBe(1);
  });

  it('returns null for a generated greeting (no authored match)', () => {
    expect(
      resolveActiveOpening({ greetingText: 'A brand-new LLM opening', profile: prof }),
    ).toBeNull();
    expect(resolveActiveOpening({ greetingText: '', profile: prof })).toBeNull();
    expect(resolveActiveOpening({ greetingText: null, profile: prof })).toBeNull();
    expect(
      resolveActiveOpening({ greetingText: FIRST_MES, profile: null }),
    ).toBeNull();
  });
});
