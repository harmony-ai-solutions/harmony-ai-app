/**
 * Lorebook data helpers (3-4).
 *
 * The `CharacterProfile.character_book` column is a JSON **string** (§1-3).
 * Defensive parsing for parity with the engine, which may sync a profile whose
 * book is `""`, `'null'`, or invalid JSON:
 *
 *   parseLorebook(col): `!col || col === '' || col === 'null'` → null;
 *   else `JSON.parse(col)` (try/catch → null).
 *
 * All edits write back through `JSON.stringify` — the book round-trips
 * losslessly through the editor (the engine re-embeds on profile save).
 */

import type {
  CharacterBook,
  CharacterBookEntry,
} from '../../utils/charactercard/types';

/**
 * Parse a `character_book` column value into a `CharacterBook`, or `null` when
 * the column is empty / `'null'` / invalid JSON (defensive — engine parity).
 */
export function parseLorebook(
  col: string | null | undefined,
): CharacterBook | null {
  if (!col || col === '' || col === 'null') return null;
  try {
    const parsed = JSON.parse(col);
    return parsed && typeof parsed === 'object' ? (parsed as CharacterBook) : null;
  } catch {
    return null;
  }
}

/** Parse a generic JSON-string column (tags/extensions/assets/…). */
export function parseJsonColumn<T>(col: string | null | undefined): T | null {
  if (!col || col === '' || col === 'null') return null;
  try {
    return JSON.parse(col) as T;
  } catch {
    return null;
  }
}

/** An empty book scaffold for "add first entry". */
export function createEmptyLorebook(): CharacterBook {
  return { entries: [], extensions: {} };
}

/** Sensible defaults for newly created entries (3-4). */
export function createDefaultLorebookEntry(): CharacterBookEntry {
  return {
    keys: [],
    content: '',
    extensions: {},
    enabled: true,
    insertion_order: 10,
    position: 'before_char',
    case_sensitive: false,
    use_regex: false,
    constant: false,
    selective: false,
    secondary_keys: [],
  };
}

/** Count of constant entries (header badge). */
export function countConstantEntries(book: CharacterBook | null): number {
  return (book?.entries ?? []).filter(e => e.constant).length;
}

/**
 * Heading for a read-only lorebook card on the profile: explicit name /
 * comment first, then the entry's KEYS as the title, and only then the
 * content-derived fallback from `lorebookEntryTitle`.
 */
export function lorebookEntryHeading(
  entry: CharacterBookEntry | null | undefined,
  fallback: string,
): string {
  const name = (entry?.name ?? '').trim();
  if (name.length > 0) return name;
  const comment = (entry?.comment ?? '').trim();
  if (comment.length > 0) return comment;
  const keys = (entry?.keys ?? [])
    .map(key => (typeof key === 'string' ? key.trim() : ''))
    .filter(Boolean);
  if (keys.length > 0) return keys.join(' · ');
  return lorebookEntryTitle(entry, fallback);
}

/**
 * Display title for a lorebook entry row.
 *
 * `name ?? comment ?? fallback` is NOT enough: a card may carry entries with
 * `name: ""` AND `comment: ""` (the Draconia card's 8 `constant` state entries
 * do), and an empty string is not nullish — the rows rendered with no title at
 * all, so "Year 6" and "post-war" were indistinguishable. Falls back to the
 * first `maxWords` words of the entry content (ellipsised when truncated), and
 * only then to the caller's fallback label.
 */
export function lorebookEntryTitle(
  entry:
    | Pick<CharacterBookEntry, 'name' | 'comment' | 'content'>
    | null
    | undefined,
  fallback: string,
  maxWords = 6,
): string {
  const name = (entry?.name ?? '').trim();
  if (name.length > 0) return name;

  const comment = (entry?.comment ?? '').trim();
  if (comment.length > 0) return comment;

  const content = (entry?.content ?? '').trim();
  if (content.length === 0) return fallback;

  const words = content.split(/\s+/).filter(Boolean);
  const head = words.slice(0, Math.max(1, maxWords)).join(' ');
  return words.length > maxWords ? `${head}…` : head;
}
