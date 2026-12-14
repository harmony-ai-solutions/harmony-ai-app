/**
 * descriptionFormat — shared pure formatting core for long character/user
 * descriptions (Dossier / Collectible redesign, Direction B).
 *
 * The real cure for the "wall of text" lives here:
 *   - normaliseText       CRLF → LF, trim, collapse 3+ newlines, strip trailing spaces
 *   - splitParagraphs     blank-line split + sentence-safe re-splitting of walls
 *                         (single-newline blocks or blocks > 420 chars) grouped
 *                         into 2–4 sentence / 280–420 char paragraphs
 *   - restoreParagraphs   alias of splitParagraphs for a no-break wall
 *   - firstSentence       first sentence of a block
 *   - deriveTagline       first sentence with a leading "{Name} is " stripped
 *   - descriptionStats    { paragraphs, words, minutes } (230 wpm)
 *   - deriveCardCopy      { name, tagline, chips, moreCount, creatorLine }
 *   - initials            up-to-2-letter monogram for a no-portrait placeholder
 *
 * Everything is pure and unit-tested (src/utils/__tests__/descriptionFormat.test.ts).
 */

/** Short description threshold (~5 lines / ≤ 240 chars in the design spec). */
export const SHORT_DESCRIPTION_MAX = 240;

/** A block longer than this is re-split into sentences even without a newline. */
export const PARAGRAPH_MAX_CHARS = 420;

/** Soft lower bound for grouping sentences into a paragraph. */
export const PARAGRAPH_MIN_CHARS = 280;

/** Reading speed used for the "N min read" meta. */
export const WORDS_PER_MINUTE = 230;

/** Common abbreviations whose trailing period is never a sentence boundary. */
const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'miss', 'dr', 'st', 'prof', 'sr', 'jr', 'vs', 'etc',
  'e.g', 'i.e', 'no', 'vol', 'fig', 'inc', 'ltd', 'co', 'gen', 'col', 'lt',
  'sgt', 'capt', 'rev', 'hon', 'ave', 'blvd', 'rd', 'mt', 'ft', 'approx',
  'dept', 'est', 'min', 'max', 'mrs', 'messrs', 'mmes',
]);

/** Sentence starts that make a natural paragraph break. */
const PRONOUN_START =
  /^(?:she|he|they|it|we|i|you|her|his|their|its|our|my|your|this|that|these|those|there|when|while|after|before|but|and|yet)\b/i;

/** Capital-letter test that tolerates common Latin-1 accented capitals. */
const STARTS_WITH_CAPITAL =
  /^[A-ZÀ-ÖØ-ÞĀĂĄĆČĎĐĒĖĘĚĞĪĮİŁŃŇŐŒŔŘŚŞŠŢŤŪŮŰŲŹŻŽ]/;

/**
 * Normalise raw description text: CRLF/CR → LF, strip trailing whitespace per
 * line, collapse 3+ consecutive newlines to a paragraph break (2), trim.
 */
export function normaliseText(raw: string | null | undefined): string {
  if (!raw) return '';
  return String(raw)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** True when there is a likely closing double quote later in the text. */
function hasClosingDoubleQuote(text: string, from: number): boolean {
  return text.indexOf('"', from) !== -1;
}

/**
 * Track whether an index sits inside a paired quote (double quotes, curly
 * quotes, or single quotes used as dialogue delimiters). Contractions such as
 * "Malfoy's" never open a quote because an opening single quote must follow a
 * boundary, be followed by a word character, and have a matching closer.
 */
function isInsideQuote(text: string, endIndex: number): boolean {
  let inDouble = false;
  let inSingle = false;
  const limit = Math.min(endIndex, text.length - 1);
  for (let i = 0; i <= limit; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (!inDouble) {
        if (hasClosingDoubleQuote(text, i + 1)) inDouble = true;
      } else {
        inDouble = false;
      }
    } else if (ch === '“') {
      inDouble = true;
    } else if (ch === '”') {
      inDouble = false;
    } else if (ch === '‘') {
      inSingle = true;
    } else if (ch === '’') {
      if (inSingle) inSingle = false;
    } else if (ch === "'") {
      if (!inSingle) {
        const prev = i > 0 ? text[i - 1] : '';
        const next = text[i + 1] ?? '';
        const openingBoundary =
          i === 0 || /[\s([{\-–—"'“]/.test(prev);
        if (
          openingBoundary &&
          /[A-Za-z0-9"'“‘]/.test(next) &&
          text.indexOf("'", i + 1) !== -1
        ) {
          inSingle = true;
        }
      } else {
        const prev = text[i - 1] ?? '';
        const next = text[i + 1] ?? '';
        if (
          /[A-Za-z0-9.!?…"’”)]/.test(prev) &&
          (i + 1 === text.length || /[\s.,;:!?…"’”)\]]/.test(next))
        ) {
          inSingle = false;
        }
      }
    }
  }
  return inDouble || inSingle;
}

/** True when the period at `dotIndex` closes an abbreviation or an initial. */
function isAbbreviationBefore(text: string, dotIndex: number): boolean {
  const before = text.slice(0, dotIndex);
  const match = before.match(/([A-Za-z](?:[A-Za-z.]*[A-Za-z])?|[A-Za-z])$/);
  if (!match) return false;
  const token = match[1].replace(/\.+$/, '');
  if (!token) return false;
  // Single initial ("J.") or dotted initials ("J.R.", "U.S.", "e.g", "i.e").
  if (/^[A-Za-z]$/.test(token)) return true;
  if (/^(?:[A-Za-z]\.)+[A-Za-z]$/.test(token)) return true;
  return ABBREVIATIONS.has(token.toLowerCase());
}

/**
 * Split a contiguous block (no blank lines) into sentences.
 *
 * Breaks after `.` / `!` / `?` / `…` (plus optional closing quotes/brackets)
 * when whitespace and a capital letter follow. Never breaks inside a sentence,
 * inside a quote, after a common abbreviation ("Mr.", "Dr.", "e.g.", …) or
 * after an initial ("J.").
 */
export function splitSentences(block: string): string[] {
  const text = String(block ?? '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return [];

  const sentences: string[] = [];
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') continue;

    // Part of an ellipsis / repeated punctuation — handle the run at its end.
    if (ch === '.' && text[i + 1] === '.') continue;
    if (ch === '.' && isAbbreviationBefore(text, i)) continue;

    let j = i + 1;
    while (j < text.length && /[.!?…]/.test(text[j])) j++;

    // Closing quotes/brackets belonging to the sentence.
    let k = j;
    while (k < text.length && /["'”’»)\]}»]/.test(text[k])) k++;

    if (k >= text.length) break; // trailing terminator → handled by tail
    if (!/\s/.test(text[k])) continue;

    let m = k;
    while (m < text.length && /\s/.test(text[m])) m++;
    if (m >= text.length) break;

    const next = text[m];
    const startsSentence =
      STARTS_WITH_CAPITAL.test(next) ||
      ((next === '"' ||
        next === '“' ||
        next === "'" ||
        next === '‘' ||
        next === '(' ||
        next === '[') &&
        m + 1 < text.length &&
        STARTS_WITH_CAPITAL.test(text[m + 1]));
    if (!startsSentence) continue;

    // Do not split inside a paired quote (dialogue may contain periods).
    if (isInsideQuote(text, k - 1)) continue;

    const sentence = text.slice(start, k).trim();
    if (sentence) sentences.push(sentence);
    start = m;
    i = m - 1;
  }

  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

/** Greedy sentence grouping into paragraphs of 2–4 sentences / 280–420 chars. */
function groupSentences(sentences: string[], referenceName?: string): string[] {
  if (sentences.length <= 1) return sentences;

  const ref = referenceName?.trim().toLowerCase() ?? '';
  const startsPreferred = (sentence: string): boolean => {
    if (PRONOUN_START.test(sentence)) return true;
    if (ref && sentence.toLowerCase().startsWith(ref)) return true;
    return false;
  };

  const groups: string[][] = [];
  let current: string[] = [];
  let currentChars = 0;

  for (const sentence of sentences) {
    const len = sentence.length;
    if (current.length > 0) {
      const wouldBeCount = current.length + 1;
      const wouldBeChars = currentChars + 1 + len;
      const mustBreak = wouldBeCount > 4 || wouldBeChars > PARAGRAPH_MAX_CHARS;
      const softBreak =
        current.length >= 2 &&
        currentChars >= PARAGRAPH_MIN_CHARS &&
        startsPreferred(sentence);
      const hardSoftBreak =
        current.length >= 3 && currentChars >= PARAGRAPH_MIN_CHARS;
      if (mustBreak || softBreak || hardSoftBreak) {
        groups.push(current);
        current = [];
        currentChars = 0;
      }
    }
    current.push(sentence);
    currentChars += (current.length > 1 ? 1 : 0) + len;
  }
  if (current.length > 0) groups.push(current);

  // Avoid a lonely one-sentence final paragraph when the previous has room.
  if (groups.length >= 2 && groups[groups.length - 1].length === 1) {
    const prev = groups[groups.length - 2];
    if (prev.length >= 3) {
      const moved = prev.pop() as string;
      groups[groups.length - 1] = [moved, ...groups[groups.length - 1]];
    }
  }

  return groups.map(group => group.join(' '));
}

function collapseInlineWhitespace(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').replace(/[ \t]+/g, ' ').trim();
}

function isListLikeBlock(lines: string[]): boolean {
  if (lines.length <= 1) return false;
  const listLines = lines.filter(line => /^([-*•–]|\d+[.)])\s+/.test(line));
  return listLines.length >= Math.ceil(lines.length / 2);
}

/**
 * Split raw description text into display paragraphs.
 *
 * 1. Normalise text and split on blank lines (`/\n\s*\n/`).
 * 2. Multi-paragraph descriptions keep the author's paragraph breaks — both
 *    blank lines and single newlines between paragraphs (Draconia's stored
 *    description mixes both and stays 10 paragraphs even though several
 *    exceed 420 chars). A wall with no blank lines (a single block) is
 *    re-split when it contains a single newline or exceeds ~420 chars, on
 *    sentence boundaries, then grouped into 2–4 sentence / 280–420 char
 *    paragraphs. Never splits inside a sentence or inside quotes;
 *    abbreviations and initials are ignored.
 * 3. List-like lines keep their author line breaks.
 */
export function splitParagraphs(
  raw: string | null | undefined,
  referenceName?: string,
): string[] {
  const text = normaliseText(raw);
  if (!text) return [];

  const blocks = text
    .split(/\n\s*\n/)
    .map(block => block.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const block of blocks) {
    const hasSingleNewline = /\n/.test(block);
    const lines = block
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);

    if (hasSingleNewline && isListLikeBlock(lines)) {
      out.push(...lines);
      continue;
    }

    // Multi-paragraph descriptions: the author already separated paragraphs
    // (blank line or single newline — Draconia uses both) → preserve them.
    if (blocks.length > 1) {
      if (hasSingleNewline) {
        out.push(...lines.map(line => collapseInlineWhitespace(line)));
      } else {
        out.push(collapseInlineWhitespace(block));
      }
      continue;
    }

    // A single block (no blank lines) is either short prose or a wall.
    if (!hasSingleNewline && block.length <= PARAGRAPH_MAX_CHARS) {
      out.push(collapseInlineWhitespace(block));
      continue;
    }

    const sentences = splitSentences(block);
    if (sentences.length <= 1) {
      out.push(collapseInlineWhitespace(block));
      continue;
    }
    out.push(...groupSentences(sentences, referenceName));
  }
  return out;
}

/** Alias of `splitParagraphs` for a no-break wall of text. */
export function restoreParagraphs(
  raw: string | null | undefined,
  referenceName?: string,
): string[] {
  return splitParagraphs(raw, referenceName);
}

/** First sentence of a block/text (returns the trimmed text when none). */
export function firstSentence(text: string | null | undefined): string {
  const normalised = normaliseText(text);
  if (!normalised) return '';
  const sentences = splitSentences(normalised);
  return sentences.length > 0 ? sentences[0] : normalised;
}

/** Escape a string for literal use inside a RegExp. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Derive a one-line tagline from a description: the first sentence with a
 * leading "{Name} is " / "{firstName} is " stripped (case-insensitive).
 */
export function deriveTagline(
  description: string | null | undefined,
  name?: string | null,
): string {
  const first = firstSentence(description);
  if (!first) return '';

  const fullName = (name ?? '').trim();
  if (!fullName) return first;

  const firstName = fullName.split(/\s+/)[0] ?? '';
  const candidates = [fullName, firstName].filter(Boolean);
  for (const candidate of candidates) {
    const pattern = new RegExp(
      `^\\s*${escapeRegExp(candidate)}\\s+is\\s+`,
      'i',
    );
    if (pattern.test(first)) {
      const stripped = first.replace(pattern, '').trim();
      return stripped || first;
    }
  }
  return first;
}

export interface DescriptionStats {
  paragraphs: number;
  words: number;
  minutes: number;
}

/**
 * Description stats: paragraph count, word count, reading time in minutes
 * (230 wpm, minimum 1 minute for any non-empty text, 0 for empty).
 */
export function descriptionStats(
  input: string | string[] | null | undefined,
): DescriptionStats {
  const paragraphs = Array.isArray(input)
    ? input.filter(p => p && p.trim().length > 0)
    : splitParagraphs(input);

  let words = 0;
  for (const paragraph of paragraphs) {
    const tokens = paragraph.trim().split(/\s+/);
    if (tokens.length === 1 && tokens[0] === '') continue;
    words += tokens.filter(Boolean).length;
  }

  const minutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
  return { paragraphs: paragraphs.length, words, minutes };
}

/** Parse a `tags` column that may be a JSON array string or already a list. */
export function parseTags(raw: unknown): string[] {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'null') return [];
    try {
      value = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const tag = entry.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

export interface CardCopySource {
  name?: string | null;
  description?: string | null;
  tags?: unknown;
  creator?: string | null;
  character_version?: string | null;
}

export interface CardCopy {
  name: string;
  tagline: string;
  chips: string[];
  moreCount: number;
  creatorLine: string;
}

/**
 * Derive the copy shared by the grid card and the list row:
 * name, one-line tagline (first sentence, "{Name} is " stripped), the first
 * two chips, the overflow count and the creator line.
 */
export function deriveCardCopy(profile: CardCopySource): CardCopy {
  const name = (profile?.name ?? '').trim();
  const tagline = deriveTagline(profile?.description ?? '', name);
  const tags = parseTags(profile?.tags);
  const chips = tags.slice(0, 2);
  const moreCount = Math.max(0, tags.length - chips.length);
  const creator = (profile?.creator ?? '').trim();
  const version = (profile?.character_version ?? '').trim();
  const creatorLine = creator
    ? `by ${creator}${version ? ` · v${version}` : ''}`
    : '';
  return { name, tagline, chips, moreCount, creatorLine };
}

/**
 * Up to two initials for the no-portrait monogram: first + last word initials
 * ("Draconia Malfoy" → "DM"), or the first two characters of a single word
 * ("Claire" → "CL").
 */
export function initials(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return '?';
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const first = Array.from(words[0])[0] ?? '';
    const last = Array.from(words[words.length - 1])[0] ?? '';
    return `${first}${last}`.toUpperCase();
  }
  const chars = Array.from(words[0]);
  return chars.slice(0, 2).join('').toUpperCase();
}

/** True for the short-description case (no clamp, fade, Read more or meta). */
export function isShortDescription(raw: string | null | undefined): boolean {
  return normaliseText(raw).length <= SHORT_DESCRIPTION_MAX;
}
