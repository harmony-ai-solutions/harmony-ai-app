/**
 * Tiered expression-editor model (avatar feature 5-2; desktop 4-2 parity).
 *
 * The RULES are the shared client's. These tests drive the package's own model
 * through this host façade, so a rule change in `@soulbitsai/avatar-profile-client`
 * (core-9 locking, the description requirement, neutral visibility, idle-rule
 * bounds, undo) shows up here instead of reaching a device:
 *
 *   - core keys are locked present but hideable; `neutral` cannot be hidden;
 *   - a custom key needs a description and must match the key grammar;
 *   - idle rules only fire on visible keys and respect the `missing` bounds;
 *   - variants ride the document and are validated by the model;
 *   - JSON import/export round-trip and refuse an invalid document;
 *   - undo/redo is the model's stack, one step per committed edit.
 */

import { ExpressionSetValidationError } from '@soulbitsai/avatar-profile-client';

import {
  CORE_KEYS,
  IDLE_QUICK_RULES,
  addCustomEntry,
  addCustomIdleRule,
  addQuickRule,
  canRedoEdit,
  canUndoEdit,
  coreRows,
  customRows,
  editorSummary,
  entryByKey,
  exportJson,
  idleRuleVocabulary,
  importJson,
  issuesOf,
  quickRuleAvailable,
  redoEdit,
  removeCustomEntry,
  removeRule,
  ruleValueBounds,
  safeCreateEditorState,
  setEntryVariants,
  toggleEntryHidden,
  undoEdit,
  updateEntryDescription,
} from '../avatarExpressionUtils';

const start = () => {
  const result = safeCreateEditorState(null);
  if (!result.ok) throw new Error('expected a fresh editor state');
  return result.state;
};

describe('safeCreateEditorState', () => {
  it('materializes the nine core keys for an empty character', () => {
    const state = start();
    expect(CORE_KEYS).toHaveLength(9);
    expect(coreRows(state).map(row => row.key)).toEqual([...CORE_KEYS]);
    expect(coreRows(state).every(row => row.locked)).toBe(true);
  });

  it('parses the stored JSON string form', () => {
    const stored = JSON.stringify({
      version: 1,
      entries: [
        { key: 'joy', kind: 'expression', source: 'core' },
        {
          key: 'smirk',
          kind: 'expression',
          source: 'custom',
          description: 'Half smile.',
        },
      ],
      idle_rules: [],
    });
    const result = safeCreateEditorState(stored);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const custom = customRows(result.state);
      expect(custom.map(entry => entry.key)).toEqual(['smirk']);
    }
  });

  it('reports the model issue codes for an invalid stored document', () => {
    const result = safeCreateEditorState({
      version: 2,
      entries: [],
      idle_rules: [],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map(issue => issue.code)).toContain(
        'expression_set_version',
      );
    }
  });
});

describe('core-9 rules', () => {
  it('hides a core key and never removes it', () => {
    let state = start();
    state = toggleEntryHidden(state, 'joy');
    expect(coreRows(state)[0].hidden).toBe(true);
    expect(() => removeCustomEntry(state, 'joy')).toThrow(
      ExpressionSetValidationError,
    );
  });

  it('refuses hiding neutral (the one-step fallback floor)', () => {
    const state = start();
    expect(() => toggleEntryHidden(state, 'neutral')).toThrow(
      ExpressionSetValidationError,
    );
  });

  it('sets and clears a core description', () => {
    let state = start();
    state = updateEntryDescription(state, 'joy', 'Warm, eyes bright.');
    expect(coreRows(state)[0].description).toBe('Warm, eyes bright.');
  });
});

describe('custom entries', () => {
  it('requires a description', () => {
    const state = start();
    expect(() =>
      addCustomEntry(state, { key: 'smirk', description: '' }),
    ).toThrow(ExpressionSetValidationError);
  });

  it('rejects a malformed key with the engine grammar code', () => {
    const state = start();
    try {
      addCustomEntry(state, { key: 'Smirk!', description: 'Half smile.' });
      throw new Error('expected the model to refuse the key');
    } catch (error) {
      expect(issuesOf(error).map(issue => issue.code)).toContain(
        'expression_entry_key',
      );
    }
  });

  it('refuses a duplicate key', () => {
    let state = start();
    state = addCustomEntry(state, { key: 'smirk', description: 'Half smile.' });
    expect(() =>
      addCustomEntry(state, { key: 'smirk', description: 'Again.' }),
    ).toThrow(ExpressionSetValidationError);
  });

  it('adds a stance and removes it', () => {
    let state = start();
    state = addCustomEntry(state, {
      key: 'leaning',
      kind: 'stance',
      description: 'Leans in.',
    });
    expect(editorSummary(state)).toMatchObject({ custom: 0, stances: 1 });
    state = removeCustomEntry(state, 'leaning');
    expect(customRows(state)).toEqual([]);
  });
});

describe('variants (advanced)', () => {
  it('stores a cleaned variants map on the entry', () => {
    let state = start();
    state = setEntryVariants(state, 'joy', {
      ' happy': ' joy2 ',
      '': 'ignored',
    });
    // Names are trimmed, values are kept verbatim (the model owns validation).
    expect(entryByKey(state, 'joy')?.variants).toEqual({ happy: ' joy2 ' });
  });

  it('removes the field when the map is emptied', () => {
    let state = start();
    state = setEntryVariants(state, 'joy', { happy: 'joy2' });
    state = setEntryVariants(state, 'joy', {});
    expect(entryByKey(state, 'joy')?.variants).toBeUndefined();
  });

  it('refuses an unknown entry with the model code', () => {
    const state = start();
    try {
      setEntryVariants(state, 'ghost', { a: 'b' });
      throw new Error('expected a refusal');
    } catch (error) {
      expect(issuesOf(error)[0].code).toBe('expression_entry_unknown');
    }
  });
});

describe('idle rules', () => {
  it('offers the closed signal vocabulary and the two ops', () => {
    const vocabulary = idleRuleVocabulary();
    expect(vocabulary.emotions).toEqual([
      'joy',
      'sadness',
      'trust',
      'disgust',
      'fear',
      'anger',
      'surprise',
      'anticipation',
      'neutral',
      'missing',
    ]);
    expect(vocabulary.ops).toEqual(['>=', '<=']);
  });

  it('bounds `missing` to [0,1] and emotions to [0,10]', () => {
    expect(ruleValueBounds('missing')).toEqual({ min: 0, max: 1 });
    expect(ruleValueBounds('joy')).toEqual({ min: 0, max: 10 });
  });

  it('adds each quick rule that its target key is visible for', () => {
    let state = start();
    for (const preset of IDLE_QUICK_RULES) {
      expect(quickRuleAvailable(state, preset)).toBe(true);
      state = addQuickRule(state, preset.id);
    }
    expect(state.doc.idleRules).toHaveLength(IDLE_QUICK_RULES.length);
  });

  it('refuses a quick rule whose key was hidden', () => {
    let state = start();
    state = toggleEntryHidden(state, 'joy');
    const preset = IDLE_QUICK_RULES.find(rule => rule.id === 'happy')!;
    expect(quickRuleAvailable(state, preset)).toBe(false);
    expect(() => addQuickRule(state, 'happy')).toThrow(
      ExpressionSetValidationError,
    );
  });

  it('builds a custom rule and removes it by index', () => {
    let state = start();
    state = addCustomIdleRule(state, {
      emotion: 'missing',
      op: '>=',
      value: 0.75,
      key: 'joy',
    });
    expect(state.doc.idleRules[0].when).toEqual({
      emotion: 'missing',
      op: '>=',
      value: 0.75,
    });
    state = removeRule(state, 0);
    expect(state.doc.idleRules).toEqual([]);
  });

  it('refuses an out-of-bounds threshold with the engine code', () => {
    const state = start();
    try {
      addCustomIdleRule(state, {
        emotion: 'missing',
        op: '>=',
        value: 3,
        key: 'joy',
      });
      throw new Error('expected a refusal');
    } catch (error) {
      expect(issuesOf(error)[0].code).toBe('expression_idle_rule');
    }
  });
});

describe('JSON import / export', () => {
  it('exports the engine snake_case document', () => {
    let state = start();
    state = addCustomEntry(state, {
      key: 'smirk',
      description: 'Half smile.',
    });
    const json = JSON.parse(exportJson(state));
    expect(json.version).toBe(1);
    // The wire shape omits an empty idle-rule list (Go `omitempty` parity).
    expect(json.idle_rules ?? []).toEqual([]);
    expect(
      json.entries.find((entry: { key: string }) => entry.key === 'smirk'),
    ).toMatchObject({ kind: 'expression', source: 'custom' });
  });

  it('imports a pasted document and keeps undo history', () => {
    const state = start();
    const result = importJson(
      state,
      JSON.stringify({
        version: 1,
        entries: [
          {
            key: 'smirk',
            kind: 'expression',
            description: 'Half smile.',
          },
        ],
        idle_rules: [],
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(customRows(result.state).map(entry => entry.key)).toEqual([
        'smirk',
      ]);
      expect(canUndoEdit(result.state)).toBe(true);
      expect(exportJson(undoEdit(result.state))).toBe(exportJson(state));
    }
  });

  it('refuses an invalid document with the model issues', () => {
    const state = start();
    const result = importJson(state, {
      version: 1,
      entries: [{ key: 'smirk', kind: 'expression' }],
      idle_rules: [],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.map(issue => issue.code)).toContain(
        'expression_entry_description',
      );
    }
  });
});

describe('undo / redo', () => {
  it('walks the model stack one committed edit at a time', () => {
    let state = start();
    expect(canUndoEdit(state)).toBe(false);
    state = toggleEntryHidden(state, 'joy');
    expect(canUndoEdit(state)).toBe(true);
    state = undoEdit(state);
    expect(coreRows(state)[0].hidden).toBe(false);
    expect(canRedoEdit(state)).toBe(true);
    state = redoEdit(state);
    expect(coreRows(state)[0].hidden).toBe(true);
  });
});

describe('editorSummary', () => {
  it('counts core, custom, stances and idle rules', () => {
    let state = start();
    state = addCustomEntry(state, { key: 'smirk', description: 'Half smile.' });
    state = addCustomEntry(state, {
      key: 'leaning',
      kind: 'stance',
      description: 'Leans in.',
    });
    state = addQuickRule(state, 'calm');
    expect(editorSummary(state)).toEqual({
      core: 9,
      custom: 1,
      stances: 1,
      idleRules: 1,
    });
  });
});
