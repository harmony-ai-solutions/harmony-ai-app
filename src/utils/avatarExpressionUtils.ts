/**
 * Host-side façade over the shared expression-set editor model (avatar feature
 * 5-2, Correction B; desktop 4-2 parity).
 *
 * The RULES live in `@soulbitsai/avatar-profile-client` (`expressionSet.ts`): the
 * schema decoder, the engine-mirroring validator, core-9 locking, the
 * description-required rule and the undo/redo stack. This module must never
 * re-implement any of that — it only:
 *
 *   - shapes the stored `character.expressions` value into an editor state;
 *   - groups entries for the Simple (core-9) and Advanced tiers;
 *   - offers the idle-rule quick list;
 *   - adds the ONE operation the model does not expose (editing an entry's
 *     `variants` map), by building a candidate document and committing it through
 *     the model's own validator, with the same undo-stack semantics.
 *
 * Every operation that can be refused throws (or returns) an
 * `ExpressionSetValidationError`, whose `issues[].code` is the engine-facing
 * vocabulary (e.g. `expression_entry_locked`, `expression_entry_description`).
 * The UI surfaces those codes; it never invents its own.
 */

import {
  CORE_EXPRESSION_KEYS,
  ENTRY_KIND_EXPRESSION,
  ENTRY_KIND_STANCE,
  ExpressionSetValidationError,
  IDLE_RULE_EMOTIONS,
  IDLE_SIGNAL_MISSING,
  RULE_OPS,
  addEntry,
  addIdleRule,
  canRedo,
  canUndo,
  createEditorState,
  editIdleRule,
  idleRule,
  idleRuleValueBounds,
  isCoreExpressionKey,
  parse,
  redo,
  removeEntry,
  removeIdleRule,
  serialize,
  setDescription,
  toWireShape,
  toggleHidden,
  tryParse,
  undo,
  visibleExpressionKeys,
  visibleStanceKeys,
} from '@soulbitsai/avatar-profile-client';
import type {
  ExpressionEntry,
  ExpressionSetDoc,
  ExpressionSetEditorState,
  ExpressionSetIssue,
  IdleRule,
  IdleRuleValueBounds,
} from '@soulbitsai/avatar-profile-client';

/** The engine's nine locked core keys, in canonical order. */
export const CORE_KEYS: readonly string[] = Object.freeze([
  ...CORE_EXPRESSION_KEYS,
]);

/** One Simple-tier core row. */
export interface CoreExpressionRow {
  key: string;
  hidden: boolean;
  description: string;
  locked: true;
}

/** A safe editor start: state XOR issues. */
export type SafeEditorState =
  | { ok: true; state: ExpressionSetEditorState; issues: [] }
  | { ok: false; state: null; issues: ExpressionSetIssue[] };

/**
 * Start an editor on a stored document, without throwing.
 *
 * `raw` may be the stored value (`character_profiles.extensions[
 * "character.expressions"]`: a JSON string, an object or `null`). An absent
 * document starts from the empty core-materialized set, like the model does.
 */
export function safeCreateEditorState(raw: unknown): SafeEditorState {
  const result = tryParse(raw);
  if (!result.ok) return { ok: false, state: null, issues: result.issues };
  try {
    return {
      ok: true,
      state: createEditorState(raw === null ? undefined : raw),
      issues: [],
    };
  } catch (error) {
    return { ok: false, state: null, issues: issuesOf(error) };
  }
}

/** Flatten any thrown editor/validation error into issue objects. */
export function issuesOf(error: unknown): ExpressionSetIssue[] {
  if (error instanceof ExpressionSetValidationError) {
    return [...error.issues];
  }
  const message = error instanceof Error ? error.message : String(error);
  return [{ code: 'expression_set_schema', message }];
}

/** The locked core-9 rows for the Simple tier, in canonical order. */
export function coreRows(state: ExpressionSetEditorState): CoreExpressionRow[] {
  const byKey = new Map(
    (state?.doc?.entries ?? []).map(entry => [entry.key, entry]),
  );
  return CORE_KEYS.map(key => {
    const entry = byKey.get(key);
    return {
      key,
      hidden: entry?.hidden === true,
      description:
        typeof entry?.description === 'string' ? entry.description : '',
      locked: true as const,
    };
  });
}

/** The author-added rows (custom expressions and every stance). */
export function customRows(state: ExpressionSetEditorState): ExpressionEntry[] {
  return (state?.doc?.entries ?? []).filter(
    entry => !isCoreExpressionKey(entry.key),
  );
}

/** One entry from the document, or `null`. */
export function entryByKey(
  state: ExpressionSetEditorState,
  key: string,
): ExpressionEntry | null {
  return (state?.doc?.entries ?? []).find(entry => entry.key === key) ?? null;
}

/**
 * Flip one core key's hidden flag. The model refuses hiding a visible `neutral`
 * (`expression_set_neutral`) and is the single source of that rule.
 */
export function toggleEntryHidden(
  state: ExpressionSetEditorState,
  key: string,
): ExpressionSetEditorState {
  return toggleHidden(state, key);
}

/** Set or clear an entry's description (required for non-core keys). */
export function updateEntryDescription(
  state: ExpressionSetEditorState,
  key: string,
  description: string,
): ExpressionSetEditorState {
  return setDescription(state, key, description);
}

/**
 * Add a custom expression/stance. A missing description is refused by the model
 * with `expression_entry_description`.
 */
export function addCustomEntry(
  state: ExpressionSetEditorState,
  input: { key: string; description: string; kind?: string },
): ExpressionSetEditorState {
  return addEntry(state, {
    key: input.key,
    kind:
      input.kind === ENTRY_KIND_STANCE
        ? ENTRY_KIND_STANCE
        : ENTRY_KIND_EXPRESSION,
    description: input.description,
  });
}

/**
 * Remove a custom entry. Core keys are locked present
 * (`expression_entry_locked`) — the model enforces it.
 */
export function removeCustomEntry(
  state: ExpressionSetEditorState,
  key: string,
): ExpressionSetEditorState {
  return removeEntry(state, key);
}

/**
 * Replace an entry's `variants` map (Advanced tier).
 *
 * The model has no variant setter, so this builds a candidate document, runs it
 * through the model's own validator (`tryParse(toWireShape(candidate))`) and
 * commits with the model's undo-stack semantics. An empty map removes the
 * field, matching the serializer.
 */
export function setEntryVariants(
  state: ExpressionSetEditorState,
  key: string,
  variants: Record<string, string>,
): ExpressionSetEditorState {
  const index = state.doc.entries.findIndex(entry => entry.key === key);
  if (index < 0) {
    throw new ExpressionSetValidationError([
      {
        code: 'expression_entry_unknown',
        message: `entry ${JSON.stringify(key)} does not exist`,
      },
    ]);
  }
  const entries = state.doc.entries.map(entry => {
    if (entry.key !== key) return { ...entry };
    const next: ExpressionEntry = { ...entry };
    const cleaned: Record<string, string> = {};
    for (const [name, value] of Object.entries(variants ?? {})) {
      const trimmedName = String(name).trim();
      if (trimmedName === '') continue;
      cleaned[trimmedName] = String(value ?? '');
    }
    if (Object.keys(cleaned).length > 0) next.variants = cleaned;
    else delete next.variants;
    return next;
  });
  const candidate: ExpressionSetDoc = {
    version: state.doc.version,
    entries,
    idleRules: state.doc.idleRules,
  };
  const result = tryParse(toWireShape(candidate));
  if (!result.ok) throw new ExpressionSetValidationError(result.issues);
  if (result.doc === null) throw new ExpressionSetValidationError([]);
  return { doc: result.doc, past: [...state.past, state.doc], future: [] };
}

/** True when an undo step is available. */
export function canUndoEdit(state: ExpressionSetEditorState): boolean {
  return canUndo(state);
}

/** True when a redo step is available. */
export function canRedoEdit(state: ExpressionSetEditorState): boolean {
  return canRedo(state);
}

/** Undo the last committed edit (a no-op at the bottom of the stack). */
export function undoEdit(
  state: ExpressionSetEditorState,
): ExpressionSetEditorState {
  return undo(state);
}

/** Redo the last undone edit (a no-op when nothing was undone). */
export function redoEdit(
  state: ExpressionSetEditorState,
): ExpressionSetEditorState {
  return redo(state);
}

/**
 * The canonical engine JSON for the current document (snake_case wire shape).
 * Refuses an invalid document with `ExpressionSetValidationError`.
 */
export function exportJson(state: ExpressionSetEditorState): string {
  return serialize(state.doc);
}

/** Result of an Advanced-tier JSON import. */
export type ImportJsonResult =
  | { ok: true; state: ExpressionSetEditorState; issues: [] }
  | { ok: false; state: null; issues: ExpressionSetIssue[] };

/**
 * Import a `character.expressions` JSON document (Advanced tier).
 *
 * Accepts the same shapes `parse` accepts. A `null` document means "clear the
 * registry" and is imported as the empty core-materialized set so the editor
 * always has something valid to show.
 */
export function importJson(
  state: ExpressionSetEditorState,
  raw: unknown,
): ImportJsonResult {
  const result = tryParse(raw);
  if (!result.ok) return { ok: false, state: null, issues: result.issues };
  const doc = result.doc ?? parse({ version: 1, entries: [] });
  if (doc === null) return { ok: false, state: null, issues: [] };
  return {
    ok: true,
    state: { doc, past: [...state.past, state.doc], future: [] },
    issues: [],
  };
}

/** One quick idle-rule preset (Simple tier). */
export interface IdleQuickRule {
  id: string;
  when: { emotion: string; op: '>=' | '<='; value: number };
  then: { key: string };
}

/**
 * Quick idle-rule presets for the Simple tier.
 *
 * Each is a complete `IdleRule` input; `addQuickRule` still validates visibility
 * and bounds through the shared model. `missing` is the derived "misses you"
 * strength in `[0,1]`; every emotion is `[0,10]`.
 */
export const IDLE_QUICK_RULES: readonly IdleQuickRule[] = Object.freeze([
  Object.freeze({
    id: 'missing_you',
    when: Object.freeze({
      emotion: IDLE_SIGNAL_MISSING,
      op: '>=' as const,
      value: 0.6,
    }),
    then: Object.freeze({ key: 'joy' }),
  }),
  Object.freeze({
    id: 'calm',
    when: Object.freeze({ emotion: 'anger', op: '<=' as const, value: 2 }),
    then: Object.freeze({ key: 'neutral' }),
  }),
  Object.freeze({
    id: 'happy',
    when: Object.freeze({ emotion: 'joy', op: '>=' as const, value: 7 }),
    then: Object.freeze({ key: 'joy' }),
  }),
  Object.freeze({
    id: 'uneasy',
    when: Object.freeze({ emotion: 'fear', op: '>=' as const, value: 6 }),
    then: Object.freeze({ key: 'fear' }),
  }),
]);

/**
 * Can this quick rule be added to the current document? (Its `then.key` must be
 * a visible expression key, and any emotion is always in the closed vocabulary.)
 */
export function quickRuleAvailable(
  state: ExpressionSetEditorState,
  preset: IdleQuickRule,
): boolean {
  if (!preset?.then?.key) return false;
  return visibleExpressionKeys(state.doc).includes(preset.then.key);
}

/**
 * Append one quick idle rule, validated by the shared model.
 */
export function addQuickRule(
  state: ExpressionSetEditorState,
  presetId: string,
): ExpressionSetEditorState {
  const preset = IDLE_QUICK_RULES.find(rule => rule.id === presetId);
  if (!preset) {
    throw new ExpressionSetValidationError([
      {
        code: 'expression_idle_rule',
        message: `unknown quick rule ${JSON.stringify(presetId)}`,
      },
    ]);
  }
  return addIdleRule(
    state,
    idleRule({
      emotion: preset.when.emotion,
      op: preset.when.op,
      value: preset.when.value,
      key: preset.then.key,
    }),
  );
}

/** Add a fully-authored idle rule (Advanced builder). */
export function addCustomIdleRule(
  state: ExpressionSetEditorState,
  input: {
    emotion: string;
    op: string;
    value: number;
    key: string;
    stance?: string;
  },
): ExpressionSetEditorState {
  return addIdleRule(state, idleRule(input));
}

/** Replace one idle rule by index. */
export function editRule(
  state: ExpressionSetEditorState,
  index: number,
  rule: IdleRule,
): ExpressionSetEditorState {
  return editIdleRule(state, index, rule);
}

/** Remove one idle rule by index. */
export function removeRule(
  state: ExpressionSetEditorState,
  index: number,
): ExpressionSetEditorState {
  return removeIdleRule(state, index);
}

/**
 * Value bounds for one idle-rule signal (`missing` is `[0,1]`, emotions `[0,10]`).
 */
export function ruleValueBounds(emotion: string): IdleRuleValueBounds {
  return idleRuleValueBounds(emotion);
}

/** The closed vocabularies the Advanced idle-rule builder offers. */
export function idleRuleVocabulary(): {
  emotions: string[];
  ops: string[];
} {
  return { emotions: [...IDLE_RULE_EMOTIONS], ops: [...RULE_OPS] };
}

/**
 * Visible keys for the two binding pickers: derived from the SAME document the
 * editor is saving, so the picker can never offer a key the character dropped.
 */
export function bindingVocabulary(doc: ExpressionSetDoc | null | undefined): {
  expressions: string[];
  stances: string[];
} {
  if (!doc) return { expressions: [], stances: [] };
  return {
    expressions: visibleExpressionKeys(doc),
    stances: visibleStanceKeys(doc),
  };
}

/** A short, read-only summary for the editor header. */
export function editorSummary(state: ExpressionSetEditorState): {
  core: number;
  custom: number;
  stances: number;
  idleRules: number;
} {
  const entries = state?.doc?.entries ?? [];
  return {
    core: entries.filter(entry => isCoreExpressionKey(entry.key)).length,
    custom: entries.filter(
      entry =>
        !isCoreExpressionKey(entry.key) && entry.kind === ENTRY_KIND_EXPRESSION,
    ).length,
    stances: entries.filter(entry => entry.kind === ENTRY_KIND_STANCE).length,
    idleRules: state?.doc?.idleRules?.length ?? 0,
  };
}

/** Re-exported so components do not import the package's internals directly. */
export {
  ENTRY_KIND_EXPRESSION,
  ENTRY_KIND_STANCE,
  IDLE_SIGNAL_MISSING,
  isCoreExpressionKey,
  visibleExpressionKeys,
  visibleStanceKeys,
};
