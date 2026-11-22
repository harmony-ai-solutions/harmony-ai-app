/**
 * Appearance-binding rules (avatar feature 5-2; desktop 4-2 parity).
 *
 * The DSL/RULES are the shared client's (gating lint, visible keys). The two
 * host-side rules this file pins are the ones the engine enforces but the client
 * model cannot see: the declared key subset must be inside the character's
 * vocabulary, and exactly one binding may be active.
 */

import { createEditorState, addEntry } from '@soulbitsai/avatar-profile-client';

import {
  AVATAR_VISIBILITIES,
  appearanceToDraft,
  createAppearanceDraft,
  expressionKeyOptions,
  gatingLintFor,
  keySubsetLabel,
  moveAppearance,
  nextSortOrder,
  sortAppearances,
  stanceKeyOptions,
  subsetViolations,
  validateAppearanceDraft,
  withSingleActive,
} from '../avatarBindingUtils';

/** A doc with one custom expression and one custom stance. */
const docWith = (): ReturnType<typeof createEditorState>['doc'] => {
  let state = createEditorState();
  state = addEntry(state, {
    key: 'smirk',
    kind: 'expression',
    description: 'One corner of the mouth up.',
  });
  state = addEntry(state, {
    key: 'leaning',
    kind: 'stance',
    description: 'Leans toward the partner.',
  });
  return state.doc;
};

const binding = (overrides: Record<string, unknown> = {}) => ({
  id: 'avap-1',
  libraryItemId: 'avli-1',
  label: 'Default',
  gatingText: '',
  visibility: '',
  expressionKeys: null,
  stanceKeys: null,
  isActive: false,
  sortOrder: 0,
  ...overrides,
});

describe('visibility vocabulary', () => {
  it('accepts the empty "no coarse gate" value plus the three CHECK values', () => {
    expect([...AVATAR_VISIBILITIES]).toEqual([
      '',
      'hidden',
      'private',
      'public',
    ]);
  });
});

describe('key vocabulary', () => {
  it('derives the visible expression and stance keys from the document', () => {
    const doc = docWith();
    expect(expressionKeyOptions(doc)).toContain('smirk');
    expect(expressionKeyOptions(doc)).toContain('neutral');
    expect(stanceKeyOptions(doc)).toEqual(['leaning']);
    expect(expressionKeyOptions(null)).toEqual([]);
  });

  it('reports only keys the character does not offer', () => {
    expect(subsetViolations(null, ['joy'])).toEqual([]);
    expect(subsetViolations(['joy'], ['joy', 'neutral'])).toEqual([]);
    expect(subsetViolations(['joy', 'rage'], ['joy'])).toEqual(['rage']);
    expect(subsetViolations([], ['joy'])).toEqual([]);
  });
});

describe('drafts', () => {
  it('defaults an unsaved draft to "every key" and inactive', () => {
    const draft = createAppearanceDraft({ libraryItemId: 'avli-1' });
    expect(draft.expressionKeys).toBeNull();
    expect(draft.stanceKeys).toBeNull();
    expect(draft.visibility).toBe('');
    expect(draft.isActive).toBe(false);
  });

  it('round-trips a stored binding into an editable draft', () => {
    const draft = appearanceToDraft({
      id: 'avap-9',
      libraryItemId: 'avli-9',
      label: 'Storm',
      gatingText: 'Only after the storm.',
      visibility: 'private',
      expressionKeys: ['joy'],
      stanceKeys: null,
      isActive: true,
      sortOrder: 3,
    });
    expect(draft).toMatchObject({
      id: 'avap-9',
      libraryItemId: 'avli-9',
      visibility: 'private',
      expressionKeys: ['joy'],
      stanceKeys: null,
      isActive: true,
      sortOrder: 3,
    });
  });
});

describe('gating lint', () => {
  it('counts code points and flags a pasted essay', () => {
    const view = gatingLintFor('a'.repeat(300));
    expect(view.maxLength).toBe(280);
    expect(view.length).toBe(300);
    expect(view.ok).toBe(false);
    expect(view.errors.map(issue => issue.code)).toEqual([
      'gating_text_too_long',
    ]);
  });

  it('warns (without blocking) when the text names another partner', () => {
    const view = gatingLintFor('Only when Robin is around.', {
      partners: ['Robin'],
    });
    expect(view.ok).toBe(true);
    expect(view.warnings.map(issue => issue.code)).toEqual([
      'gating_text_mentions_another_partner',
    ]);
  });
});

describe('validateAppearanceDraft', () => {
  it('accepts a complete draft', () => {
    const result = validateAppearanceDraft(binding({ visibility: 'public' }), {
      doc: docWith(),
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('requires a library item', () => {
    const result = validateAppearanceDraft(binding({ libraryItemId: '  ' }));
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatchObject({
      field: 'libraryItemId',
      code: 'library_item_required',
    });
  });

  it('refuses a visibility outside the engine CHECK values', () => {
    const result = validateAppearanceDraft(binding({ visibility: 'secret' }));
    expect(result.errors.map(issue => issue.code)).toContain(
      'visibility_invalid',
    );
  });

  it('refuses an expression key the character does not offer', () => {
    const result = validateAppearanceDraft(
      binding({ expressionKeys: ['joy', 'rage'] }),
      { doc: docWith() },
    );
    expect(result.ok).toBe(false);
    const issue = result.errors.find(
      entry => entry.code === 'expression_keys_not_in_set',
    );
    expect(issue?.keys).toEqual(['rage']);
  });

  it('refuses a stance key the character does not offer', () => {
    const result = validateAppearanceDraft(
      binding({ stanceKeys: ['leaning', 'dancing'] }),
      { doc: docWith() },
    );
    const issue = result.errors.find(
      entry => entry.code === 'stance_keys_not_in_set',
    );
    expect(issue?.keys).toEqual(['dancing']);
  });

  it('allows narrowing to a subset the document does offer', () => {
    const result = validateAppearanceDraft(
      binding({ expressionKeys: ['smirk'], stanceKeys: ['leaning'] }),
      { doc: docWith() },
    );
    expect(result.ok).toBe(true);
  });

  it('surfaces a gating error and a mention warning together', () => {
    const result = validateAppearanceDraft(
      {
        ...binding({ gatingText: 'Robin is here. ' + 'x'.repeat(280) }),
      },
      { doc: docWith(), partnerNames: ['Robin'] },
    );
    expect(result.errors.map(issue => issue.code)).toContain(
      'gating_text_too_long',
    );
    expect(result.warnings.map(issue => issue.code)).toContain(
      'gating_text_mentions_another_partner',
    );
  });
});

describe('one-active mirror', () => {
  const list = [
    binding({ id: 'a', isActive: true }),
    binding({ id: 'b', isActive: false }),
    binding({ id: 'c', isActive: false }),
  ];

  it('leaves exactly the chosen id active', () => {
    const next = withSingleActive(list, 'c');
    expect(next.filter(item => item.isActive).map(item => item.id)).toEqual([
      'c',
    ]);
    expect(list[0].isActive).toBe(true); // input untouched
  });

  it('deactivates everything for a null id', () => {
    expect(withSingleActive(list, null).some(item => item.isActive)).toBe(
      false,
    );
  });
});

describe('ordering', () => {
  const list = [
    binding({ id: 'b', sortOrder: 1 }),
    binding({ id: 'a', sortOrder: 0 }),
    binding({ id: 'c', sortOrder: 2 }),
  ];

  it('sorts by sort_order then id', () => {
    expect(sortAppearances(list).map(item => item.id)).toEqual(['a', 'b', 'c']);
    expect(
      sortAppearances([
        binding({ id: 'z', sortOrder: 1 }),
        binding({ id: 'y', sortOrder: 1 }),
      ]).map(item => item.id),
    ).toEqual(['y', 'z']);
  });

  it('computes the next append position', () => {
    expect(nextSortOrder(list)).toBe(3);
    expect(nextSortOrder([])).toBe(0);
  });

  it('moves one binding and reports a no-op at the edges', () => {
    const ordered = sortAppearances(list);
    expect(moveAppearance(ordered, 'c', -1)).toEqual({
      ids: ['a', 'c', 'b'],
      changed: true,
    });
    expect(moveAppearance(ordered, 'a', -1)).toEqual({
      ids: ['a', 'b', 'c'],
      changed: false,
    });
    expect(moveAppearance(ordered, 'c', 1).changed).toBe(false);
    expect(moveAppearance(ordered, 'missing', 1).changed).toBe(false);
  });
});

describe('keySubsetLabel', () => {
  const t = (key: string) => `t:${key}`;

  it('labels the all-keys sentinel, an empty list and an explicit subset', () => {
    expect(keySubsetLabel(null, t)).toBe('t:bindings.keys.all');
    expect(keySubsetLabel(undefined, t)).toBe('t:bindings.keys.all');
    expect(keySubsetLabel([], t)).toBe('t:bindings.keys.none');
    expect(keySubsetLabel(['joy', 'smirk'], t)).toBe('joy, smirk');
  });
});
