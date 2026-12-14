import {
  descriptionStats,
  deriveCardCopy,
  deriveTagline,
  firstSentence,
  initials,
  isShortDescription,
  normaliseText,
  parseTags,
  restoreParagraphs,
  SHORT_DESCRIPTION_MAX,
  splitParagraphs,
  splitSentences,
} from '../descriptionFormat';

const AURELIA_WALL = [
  'Aurelia Vance is a wandering cartographer who charts the storm-wracked islands of the north.',
  'She keeps a brass compass that no longer points to true north and a journal filled with names of places that no longer exist.',
  'She speaks little, watches everything, and charges by the story rather than by the mile.',
  'She distrusts maps drawn by anyone else.',
  'When she laughs it surprises her as much as it does you.',
  'She is looking for a harbour she visited once as a child, though she cannot remember its name.',
].join(' ');

const DRACONIA_OPENING =
  "Draconia Malfoy is Lucius and Narcissa Malfoy's only child, born 5 June 1980 and raised at Malfoy Manor in Wiltshire. She grew up with money, servants, old names, and the quiet assumption that a Malfoy should enter any room already knowing where she belongs in it.";

describe('descriptionFormat — normaliseText', () => {
  it('converts CRLF/CR to LF, trims and strips trailing spaces', () => {
    expect(normaliseText('  Hello  \r\nWorld \r\n\r\n\r\nNext\t  \r  ')).toBe(
      'Hello\nWorld\n\nNext',
    );
  });

  it('collapses 3+ newlines to a blank-line break', () => {
    expect(normaliseText('A\n\n\n\nB')).toBe('A\n\nB');
  });

  it('handles empty / null input', () => {
    expect(normaliseText('')).toBe('');
    expect(normaliseText(null)).toBe('');
    expect(normaliseText(undefined)).toBe('');
  });
});

describe('descriptionFormat — splitSentences', () => {
  it('splits on . ! ? … followed by whitespace and a capital', () => {
    expect(
      splitSentences('First sentence! Second sentence? Third one. Fourth…'),
    ).toEqual(['First sentence!', 'Second sentence?', 'Third one.', 'Fourth…']);
  });

  it('ignores common abbreviations and initials', () => {
    expect(
      splitSentences(
        'Mr. Smith met Dr. Jones at 3 p.m. e.g. today. J. R. Tolkien wrote it. Next sentence.',
      ),
    ).toEqual([
      'Mr. Smith met Dr. Jones at 3 p.m. e.g. today.',
      'J. R. Tolkien wrote it.',
      'Next sentence.',
    ]);
  });

  it('does not split decimals or lowercase continuations', () => {
    expect(splitSentences('Version 2.5 was released. It worked great.')).toEqual(
      ['Version 2.5 was released.', 'It worked great.'],
    );
  });

  it('never splits inside double quotes', () => {
    expect(
      splitSentences('She said, "Hello. How are you?" Then she left. The end.'),
    ).toEqual([
      'She said, "Hello. How are you?"',
      'Then she left.',
      'The end.',
    ]);
  });

  it('never splits inside single-quoted dialogue but ignores contractions', () => {
    expect(
      splitSentences(
        "'Stay with me' is difficult. Malfoy's pride is not. 'You may accompany me' is easy.",
      ),
    ).toEqual([
      "'Stay with me' is difficult.",
      "Malfoy's pride is not.",
      "'You may accompany me' is easy.",
    ]);
  });

  it('handles ellipsis runs and closing brackets', () => {
    expect(
      splitSentences('She paused... Then she spoke. (It was quiet.) Done.'),
    ).toEqual(['She paused...', 'Then she spoke.', '(It was quiet.)', 'Done.']);
  });

  it('never splits a sentence without terminal punctuation', () => {
    expect(splitSentences('A single sentence without any terminator')).toEqual([
      'A single sentence without any terminator',
    ]);
  });
});

describe('descriptionFormat — splitParagraphs / restoreParagraphs', () => {
  it('splits on blank lines and keeps short blocks whole', () => {
    const text = 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.';
    expect(splitParagraphs(text)).toEqual([
      'First paragraph.',
      'Second paragraph.',
      'Third paragraph.',
    ]);
  });

  it('restores a no-blank-line >420-char wall into grouped paragraphs', () => {
    const restored = restoreParagraphs(AURELIA_WALL);
    expect(restored.length).toBeGreaterThanOrEqual(2);
    for (const paragraph of restored) {
      expect(paragraph.length).toBeLessThanOrEqual(420);
    }
    // No words lost and every sentence boundary intact.
    expect(restored.join(' ')).toBe(AURELIA_WALL);
    expect(restored[0].startsWith('Aurelia Vance is a wandering')).toBe(true);
  });

  it('preserves long author paragraphs separated by blank lines (Draconia stays 10 paragraphs)', () => {
    const longParagraph =
      'Draconia Malfoy is Lucius and Narcissa Malfoy\'s only child. ' +
      'She grew up with money, servants, old names, and the quiet assumption that a Malfoy should enter any room already knowing where she belongs in it. '.repeat(
        3,
      );
    expect(longParagraph.length).toBeGreaterThan(420);
    const second =
      'She is pale and sharp-featured, with green eyes and platinum-blonde hair that is carefully kept and grows long through adolescence.';
    const result = splitParagraphs(`${longParagraph}\n\n${second}`);
    expect(result).toEqual([longParagraph.trim(), second]);
  });

  it('re-splits a single-block wall containing a single newline', () => {
    const text =
      'First sentence here.\nSecond sentence here. Third sentence here. Fourth sentence here.';
    const result = splitParagraphs(text);
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result.join(' ')).toBe(
      'First sentence here. Second sentence here. Third sentence here. Fourth sentence here.',
    );
    // The single newline is not preserved as a raw line break.
    expect(result.every(p => !p.includes('\n'))).toBe(true);
  });

  it('preserves single-newline paragraph breaks when blank lines exist too', () => {
    const text =
      'Paragraph one sentence one. Paragraph one sentence two.\nParagraph two sentence one.\n\nParagraph three sentence one.';
    expect(splitParagraphs(text)).toEqual([
      'Paragraph one sentence one. Paragraph one sentence two.',
      'Paragraph two sentence one.',
      'Paragraph three sentence one.',
    ]);
  });

  it('keeps abbreviations and quotes intact while re-splitting', () => {
    const text =
      'Mr. Smith met Dr. Jones. They talked. "Hello. How are you?" she asked. He nodded. '.repeat(
        3,
      );
    const paragraphs = splitParagraphs(text);
    expect(paragraphs.join(' ')).not.toMatch(/Mr\.$/);
    // No split inside the quoted dialogue.
    expect(paragraphs.some(p => p.includes('"Hello. How are you?"'))).toBe(true);
  });

  it('preserves list-like blocks with author line breaks', () => {
    const list = '- First item\n- Second item\n- Third item';
    expect(splitParagraphs(list)).toEqual([
      '- First item',
      '- Second item',
      '- Third item',
    ]);
  });

  it('returns [] for empty input', () => {
    expect(splitParagraphs('')).toEqual([]);
    expect(splitParagraphs('   \n\n  ')).toEqual([]);
  });
});

describe('descriptionFormat — firstSentence & deriveTagline', () => {
  it('returns the first sentence of a text', () => {
    expect(
      firstSentence(DRACONIA_OPENING),
    ).toBe(
      "Draconia Malfoy is Lucius and Narcissa Malfoy's only child, born 5 June 1980 and raised at Malfoy Manor in Wiltshire.",
    );
  });

  it('strips a leading "{Name} is " from the first sentence', () => {
    expect(deriveTagline(DRACONIA_OPENING, 'Draconia Malfoy')).toBe(
      "Lucius and Narcissa Malfoy's only child, born 5 June 1980 and raised at Malfoy Manor in Wiltshire.",
    );
  });

  it('strips a leading first-name "is " too (case-insensitive)', () => {
    expect(
      deriveTagline('Draconia is a girl who tolerates losing badly. More.', 'Draconia Malfoy'),
    ).toBe('a girl who tolerates losing badly.');
  });

  it('keeps the first sentence when no name prefix matches', () => {
    expect(
      deriveTagline(
        'An AI assistant designed for empathetic, supportive, and helpful conversations. More.',
        'Claire',
      ),
    ).toBe(
      'An AI assistant designed for empathetic, supportive, and helpful conversations.',
    );
  });

  it('returns empty for an empty description', () => {
    expect(deriveTagline('', 'Claire')).toBe('');
    expect(deriveTagline('   ', 'Claire')).toBe('');
  });
});

describe('descriptionFormat — descriptionStats', () => {
  it('counts paragraphs, words and reading minutes (230 wpm)', () => {
    const words230 = Array.from({ length: 230 }, () => 'word').join(' ');
    expect(descriptionStats([words230])).toEqual({
      paragraphs: 1,
      words: 230,
      minutes: 1,
    });
    const words460 = Array.from({ length: 460 }, () => 'word').join(' ');
    expect(descriptionStats([words460]).minutes).toBe(2);
    const words231 = Array.from({ length: 231 }, () => 'word').join(' ');
    expect(descriptionStats([words231]).minutes).toBe(2);
  });

  it('accepts raw text and counts restored paragraphs', () => {
    const stats = descriptionStats(
      'One two three.\n\nFour five six.\n\nSeven eight nine.',
    );
    expect(stats.paragraphs).toBe(3);
    expect(stats.words).toBe(9);
    expect(stats.minutes).toBe(1);
  });

  it('returns zeroes for empty input', () => {
    expect(descriptionStats('')).toEqual({
      paragraphs: 0,
      words: 0,
      minutes: 0,
    });
  });
});

describe('descriptionFormat — deriveCardCopy, parseTags, initials', () => {
  const profile = {
    name: 'Draconia Malfoy',
    description: DRACONIA_OPENING,
    tags: JSON.stringify([
      'Enemies to Lovers',
      'Female Draco',
      'Harry Potter',
      'Hogwarts',
      'Rivalry',
      'Slytherin',
    ]),
    creator: 'Aria',
    character_version: '1',
  };

  it('derives name, tagline, first two chips, overflow count and creator line', () => {
    const copy = deriveCardCopy(profile);
    expect(copy.name).toBe('Draconia Malfoy');
    expect(copy.tagline.startsWith('Lucius and Narcissa')).toBe(true);
    expect(copy.chips).toEqual(['Enemies to Lovers', 'Female Draco']);
    expect(copy.moreCount).toBe(4);
    expect(copy.creatorLine).toBe('by Aria · v1');
  });

  it('handles empty description / missing tags / missing creator', () => {
    const copy = deriveCardCopy({
      name: 'Claire',
      description: '',
      tags: '',
      creator: '',
      character_version: '',
    });
    expect(copy).toEqual({
      name: 'Claire',
      tagline: '',
      chips: [],
      moreCount: 0,
      creatorLine: '',
    });
  });

  it('parseTags tolerates malformed JSON and dedupes case-insensitively', () => {
    expect(parseTags('not json')).toEqual([]);
    expect(parseTags(null)).toEqual([]);
    expect(parseTags(['Tag', ' tag ', 'Other', 12])).toEqual(['Tag', 'Other']);
  });

  it('initials: first + last word, or first two letters of one word', () => {
    expect(initials('Draconia Malfoy')).toBe('DM');
    expect(initials('Aurelia Vance')).toBe('AV');
    expect(initials('Claire')).toBe('CL');
    expect(initials('  ')).toBe('?');
  });

  it('isShortDescription uses the 240-char threshold', () => {
    expect(isShortDescription('x'.repeat(SHORT_DESCRIPTION_MAX))).toBe(true);
    expect(isShortDescription('x'.repeat(SHORT_DESCRIPTION_MAX + 1))).toBe(false);
  });
});
