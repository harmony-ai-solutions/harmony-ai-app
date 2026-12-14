/**
 * ImportReviewSheet — detection summary counts (O-4, draconia pilot 1-1/2-6).
 *
 * The sheet used to call every `constant` entry "always-on", but the engine's
 * lore ingest only injects the ENABLED constant entries. The draconia card is
 * the exact trap: 8 entries are flagged `constant` (one per Hogwarts year) and
 * exactly one is enabled — so "8 always-on" described neither what the engine
 * stores nor what it injects. The summary now reports both numbers.
 */

import {
  buildImportDetectionSummary,
  type ImportDetectionSummary,
} from '../ImportReviewSheet';
import type { CharacterBookEntry, TavernCardV2 } from '../../../../utils/charactercard/types';

function entry(over: Partial<CharacterBookEntry>): CharacterBookEntry {
  return {
    keys: [],
    content: 'state',
    extensions: {},
    enabled: true,
    insertion_order: 10,
    ...over,
  } as CharacterBookEntry;
}

function cardWith(entries: CharacterBookEntry[]): TavernCardV2 {
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'Draconia Malfoy',
      description: '',
      personality: '',
      scenario: '',
      first_mes: 'An opening',
      mes_example: '',
      creator_notes: '',
      system_prompt: '',
      post_history_instructions: '',
      alternate_greetings: ['one', 'two'],
      character_book: {
        name: 'Draconia Malfoy — Hogwarts Yearbook',
        extensions: {},
        entries,
      },
      tags: ['Rivalry'],
      creator: 'Anonymous',
      character_version: '1.1',
      extensions: {},
    },
  } as TavernCardV2;
}

function countOf(summary: ImportDetectionSummary) {
  return {
    entries: summary.lorebookEntryCount,
    constant: summary.constantEntryCount,
    enabled: summary.enabledConstantEntryCount,
  };
}

describe('buildImportDetectionSummary — constant vs enabled (O-4)', () => {
  it('separates the constant count from the enabled subset (draconia shape)', () => {
    // 7 year-state entries (one enabled) + the post-war state (disabled) + 16
    // keyword entries — the card's real shape, abbreviated.
    const entries = [
      entry({ constant: true, enabled: true, insertion_order: 11 }),
      ...Array.from({ length: 6 }, (_, i) =>
        entry({ constant: true, enabled: false, insertion_order: 12 + i }),
      ),
      entry({ constant: true, enabled: false, insertion_order: 18 }),
      entry({ keys: ['Dark Mark'], constant: false, enabled: true, insertion_order: 130 }),
    ];

    const summary = buildImportDetectionSummary(cardWith(entries));

    // 8 constant entries — the number the sheet printed and the engine stores
    // (the pilot's "7" note counted insertion orders 11–17 only and missed 18).
    expect(countOf(summary)).toEqual({ entries: 9, constant: 8, enabled: 1 });
    // not "8 always-on"
    expect(summary.enabledConstantEntryCount).toBeLessThan(summary.constantEntryCount);
  });

  it('counts an entry without an `enabled` flag as enabled (card-spec default)', () => {
    const noFlag = entry({ constant: true, insertion_order: 11 });
    delete (noFlag as { enabled?: boolean }).enabled;

    const summary = buildImportDetectionSummary(
      cardWith([noFlag, entry({ constant: true, enabled: true, insertion_order: 12 })]),
    );

    expect(countOf(summary)).toEqual({ entries: 2, constant: 2, enabled: 2 });
  });

  it('reports zero constant entries for a keyword-only book', () => {
    const summary = buildImportDetectionSummary(
      cardWith([entry({ keys: ['Hogsmeade'], constant: false })]),
    );

    expect(countOf(summary)).toEqual({ entries: 1, constant: 0, enabled: 0 });
  });

  it('reports no lorebook at all', () => {
    const card = cardWith([]);
    card.data.character_book = null;

    const summary = buildImportDetectionSummary(card);

    expect(countOf(summary)).toEqual({ entries: 0, constant: 0, enabled: 0 });
  });
});
