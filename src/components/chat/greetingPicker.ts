/**
 * greetingPicker — pure helpers for the AUTHORED-OPENING picker (contract
 * 1.15.0, `SELECT_GREETING`).
 *
 * The engine addresses an opening by **position**, never by text:
 *   `-1` = no opening · `0` = `first_mes` · `n ≥ 1` = `alternate_greetings[n-1]`
 * and `alternate_greetings` is positional — the array is never compacted, so a
 * blank entry keeps its slot. The helpers below therefore build rows that
 * CARRY their engine index; blank authored entries are not offered (the engine
 * rejects them) but they do not shift the indices of the rows after them.
 *
 * Kept free of React Native imports so the list/label/index logic is unit
 * testable in the node jest project.
 */
import { resolveMacros } from '../../utils/macros';

/** `greeting_index` meaning "start this conversation without an opening". */
export const NO_OPENING_INDEX = -1;

/** The subset of the character profile the picker reads. */
export interface AuthoredGreetingSource {
  first_mes?: string | null;
  /** The JSON TEXT column as stored by the engine (`string[]` inside a string). */
  alternate_greetings?: string | null;
  scenario?: string | null;
}

export type OpeningKind = 'default' | 'alternate' | 'none';

export interface OpeningOption {
  /** Engine `greeting_index` (never the display position). */
  index: number;
  kind: OpeningKind;
  /** Alternate position, 1-based (`index` for `alternate` rows) — for labels. */
  position?: number;
  /** Short scene/year tag derived from the authored text ("Fifth Year"). */
  tag: string | null;
  /** First line of the opening, trimmed + truncated — the row preview. */
  firstLine: string;
  /** Full authored text (unresolved macros; resolve at render). */
  text: string;
}

/**
 * Parse `alternate_greetings` into a POSITIONAL string[].
 *
 * Unlike `AlternateGreetingSwiper.parseAlternateGreetings` (which filters blank
 * entries for the preview carousel), this keeps every slot — index `n` must map
 * to the card's `n`th alternate. Malformed JSON / non-array degrade to `[]`
 * (the engine stores `''` for "none"); non-string entries become `''`.
 */
export function parseAlternateGreetingsPositional(
  json: string | null | undefined,
): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.map(entry => (typeof entry === 'string' ? entry : ''));
    }
  } catch {
    // Malformed JSON column — treat as no alternates.
  }
  return [];
}

const isBlank = (text: string | null | undefined): boolean =>
  (text ?? '').trim().length === 0;

/**
 * First line of an authored opening, trimmed and (when long) ellipsised. The
 * cards put the scene on line 1, so this is the best one-glance preview.
 */
export function openingFirstLine(text: string | null | undefined, maxChars = 90): string {
  const first = (text ?? '')
    .split('\n')
    .map(line => line.trim())
    .find(line => line.length > 0) ?? '';
  if (first.length <= maxChars) return first;
  return `${first.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

/**
 * Scene/year tag derived from the opening's first line.
 *
 * The Draconia-style cards open with `September 1995 — Fifth Year, Hogwarts
 * Express`: everything after the em dash up to the first comma is the scene
 * ("Fifth Year"). When there is no em dash, a 4-digit year is used, else null.
 * Purely presentational — never used to address an opening.
 */
export function openingTag(text: string | null | undefined): string | null {
  const firstLine =
    (text ?? '')
      .split('\n')
      .map(line => line.trim())
      .find(line => line.length > 0) ?? '';
  if (!firstLine) return null;

  const dash = firstLine.indexOf('—');
  if (dash >= 0) {
    const tail = firstLine.slice(dash + 1).split(',')[0]?.trim() ?? '';
    if (tail.length > 0 && tail.length <= 40) return tail;
  }

  const year = /\b(1[89]\d{2}|20\d{2})\b/.exec(firstLine);
  return year ? year[1] : null;
}

/**
 * Build the picker rows for a profile, in engine-index order.
 *
 * `default` (0) is offered only when `first_mes` is non-blank; alternates keep
 * their true `index` and skip blank entries; `none` (-1) is appended last so
 * "start without an opening" is always reachable (owner D9).
 */
export function buildOpeningOptions(
  profile: AuthoredGreetingSource | null | undefined,
): OpeningOption[] {
  const options: OpeningOption[] = [];

  if (profile && !isBlank(profile.first_mes)) {
    const text = profile.first_mes as string;
    options.push({
      index: 0,
      kind: 'default',
      tag: openingTag(text),
      firstLine: openingFirstLine(text),
      text,
    });
  }

  const alternates = parseAlternateGreetingsPositional(profile?.alternate_greetings);
  alternates.forEach((text, i) => {
    if (isBlank(text)) return; // positional slot kept; row not offered
    options.push({
      index: i + 1,
      kind: 'alternate',
      position: i + 1,
      tag: openingTag(text),
      firstLine: openingFirstLine(text),
      text,
    });
  });

  options.push({
    index: NO_OPENING_INDEX,
    kind: 'none',
    tag: null,
    firstLine: '',
    text: '',
  });

  return options;
}

/** Does this profile carry at least one authored opening besides "none"? */
export function hasAuthoredOpenings(
  profile: AuthoredGreetingSource | null | undefined,
): boolean {
  return buildOpeningOptions(profile).some(option => option.kind !== 'none');
}

/**
 * Is `index` an opening the engine will accept for this profile? (`-1` is
 * always valid; `0` needs a `first_mes`; `n` needs a non-blank alternate at
 * `n-1`.) Guards the dispatch so the client never sends an index the picker
 * did not present.
 */
export function isSelectableGreetingIndex(
  options: OpeningOption[],
  index: number,
): boolean {
  return options.some(option => option.index === index);
}

/** The i18n key (+ params) for an option's row title / transcript marker. */
export function openingLabelParts(option: OpeningOption): {
  key: 'openingDefault' | 'openingIndexed' | 'openingNone';
  params?: Record<string, unknown>;
} {
  switch (option.kind) {
    case 'default':
      return { key: 'openingDefault' };
    case 'alternate':
      return {
        key: 'openingIndexed',
        params: { n: option.position ?? option.index },
      };
    default:
      return { key: 'openingNone' };
  }
}

const normalizeText = (text: string): string =>
  text.replace(/\s+/g, ' ').trim();

/**
 * Which AUTHORED opening is the greeting bubble currently showing?
 *
 * The engine delivers the seeded text verbatim (macros resolved), so identity
 * is by TEXT: `first_mes` → index 0, `alternate_greetings[n-1]` → index n.
 * `null` when the text matches no authored opening (e.g. an LLM-generated
 * greeting from GENERATE_GREETING / START_NEW_SCENARIO) — the caller then shows
 * no marker rather than a wrong one.
 *
 * Macro-bearing authored text is ALSO compared after `resolveMacros`, so a card
 * that uses `{{char}}` still matches the delivered (resolved) row.
 */
export function resolveActiveOpening(params: {
  greetingText: string | null | undefined;
  profile: AuthoredGreetingSource | null | undefined;
  charName?: string;
  userName?: string;
}): OpeningOption | null {
  const target = normalizeText(params.greetingText ?? '');
  if (!target) return null;

  const candidates = buildOpeningOptions(params.profile).filter(
    option => option.kind !== 'none',
  );

  for (const option of candidates) {
    if (normalizeText(option.text) === target) return option;
  }
  for (const option of candidates) {
    if (!/\{\{\s*(char|user|original)\s*\}\}/i.test(option.text)) continue;
    const resolved = normalizeText(
      resolveMacros(option.text, params.charName ?? '', params.userName ?? ''),
    );
    if (resolved && resolved === target) return option;
  }
  return null;
}
