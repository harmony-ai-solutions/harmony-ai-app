/**
 * Appearance-binding rules shared by the appearances screen, the filtered
 * library picker and their tests (avatar feature 5-2; desktop 4-2 parity).
 *
 * Everything here delegates to the shared `@soulbitsai/avatar-profile-client`
 * model where the model exists (gating lint, visible-key derivation). The only
 * host-side rules are the two the engine enforces but the model cannot see:
 *
 *   1. the declared expression/stance key subset must be a subset of the
 *      character's vocabulary (the engine compares them when it validates the
 *      appearance);
 *   2. exactly one binding per character may be active — the engine deactivates
 *      the others inside the same transaction, so the UI mirrors that ordering
 *      optimistically instead of waiting for a refetch.
 */

import {
  GATING_TEXT_MAX_LENGTH,
  lintGatingText,
  visibleExpressionKeys,
  visibleStanceKeys,
} from '@soulbitsai/avatar-profile-client';
import type {
  AvatarAppearance,
  ExpressionSetDoc,
} from '@soulbitsai/avatar-profile-client';

/** The engine's CHECK values; `''` means "no coarse gate was chosen". */
export const AVATAR_VISIBILITIES = Object.freeze([
  '',
  'hidden',
  'private',
  'public',
]);

/** Visibility values a user can pick in the editor (same list, labelled). */
export const AVATAR_VISIBILITY_CHOICES = Object.freeze([
  'hidden',
  'private',
  'public',
]);

/** The editable shape of one appearance binding. */
export interface AppearanceDraft {
  /** Present only while editing a stored binding. */
  id?: string | null;
  libraryItemId: string;
  label: string;
  gatingText: string;
  visibility: string;
  /**
   * `null` is the engine's "every key this character offers" sentinel; `[]` is
   * "none".
   */
  expressionKeys: string[] | null;
  stanceKeys: string[] | null;
  isActive: boolean;
  sortOrder: number;
}

/** One validation finding. `keys` is set for the two subset violations. */
export interface AppearanceIssue {
  field: string;
  code: string;
  message: string;
  keys?: string[];
  match?: string;
}

export interface AppearanceValidation {
  ok: boolean;
  errors: AppearanceIssue[];
  warnings: AppearanceIssue[];
}

/** Visible expression keys of a parsed character expression-set document. */
export function expressionKeyOptions(
  doc: ExpressionSetDoc | null | undefined,
): string[] {
  if (!doc) return [];
  return visibleExpressionKeys(doc);
}

/** Visible stance keys of a parsed character expression-set document. */
export function stanceKeyOptions(
  doc: ExpressionSetDoc | null | undefined,
): string[] {
  if (!doc) return [];
  return visibleStanceKeys(doc);
}

/** A new, unsaved binding draft. */
export function createAppearanceDraft(
  input: Partial<AppearanceDraft> = {},
): AppearanceDraft {
  return {
    libraryItemId: input.libraryItemId ?? '',
    label: input.label ?? '',
    gatingText: input.gatingText ?? '',
    visibility: input.visibility ?? '',
    expressionKeys:
      input.expressionKeys === undefined ? null : input.expressionKeys,
    stanceKeys: input.stanceKeys === undefined ? null : input.stanceKeys,
    isActive: input.isActive === true,
    sortOrder:
      typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
        ? input.sortOrder
        : 0,
  };
}

/**
 * Turn a stored appearance into an editable draft (identity fields included —
 * save splits them back out).
 */
export function appearanceToDraft(
  appearance: Partial<AvatarAppearance> | null | undefined,
): AppearanceDraft {
  return {
    id: appearance?.id ?? null,
    libraryItemId: appearance?.libraryItemId ?? '',
    label: appearance?.label ?? '',
    gatingText: appearance?.gatingText ?? '',
    visibility: appearance?.visibility ?? '',
    expressionKeys:
      appearance?.expressionKeys === undefined
        ? null
        : appearance.expressionKeys,
    stanceKeys:
      appearance?.stanceKeys === undefined ? null : appearance.stanceKeys,
    isActive: appearance?.isActive === true,
    sortOrder:
      typeof appearance?.sortOrder === 'number' &&
      Number.isFinite(appearance.sortOrder)
        ? appearance.sortOrder
        : 0,
  };
}

/**
 * Selected keys that the character's vocabulary does not offer.
 *
 * `null` means "all keys", which is always valid.
 */
export function subsetViolations(
  selected: string[] | null | undefined,
  allowed: readonly string[],
): string[] {
  if (selected === null || selected === undefined) return [];
  const allowedSet = new Set(Array.isArray(allowed) ? allowed : []);
  return (Array.isArray(selected) ? selected : []).filter(
    key => !allowedSet.has(key),
  );
}

/** Flattened gating lint output for rendering. */
export interface GatingLintView {
  ok: boolean;
  length: number;
  maxLength: number;
  errors: Array<{ code: string; message: string; match?: string }>;
  warnings: Array<{ code: string; message: string; match?: string }>;
}

/**
 * Lint one gating text and flatten the result for rendering.
 *
 * `errors` block saving; `warnings` (the "mentions another partner" heuristic)
 * are advisory, exactly as the shared model defines them.
 */
export function gatingLintFor(
  text: string,
  options: { partners?: readonly string[]; maxLength?: number } = {},
): GatingLintView {
  const result = lintGatingText(typeof text === 'string' ? text : '', options);
  const maxLength = options.maxLength ?? GATING_TEXT_MAX_LENGTH;
  return {
    ok: result.ok,
    length: result.length,
    maxLength,
    errors: result.issues
      .filter(issue => issue.severity === 'error')
      .map(issue => ({
        code: issue.code,
        message: issue.message,
        match: issue.match,
      })),
    warnings: result.issues
      .filter(issue => issue.severity === 'warning')
      .map(issue => ({
        code: issue.code,
        message: issue.message,
        match: issue.match,
      })),
  };
}

/** Validate one binding draft. */
export function validateAppearanceDraft(
  draft: Partial<AppearanceDraft> | null | undefined,
  {
    doc = null,
    partnerNames = [],
    requireLibraryItem = true,
  }: {
    doc?: ExpressionSetDoc | null;
    partnerNames?: readonly string[];
    requireLibraryItem?: boolean;
  } = {},
): AppearanceValidation {
  const errors: AppearanceIssue[] = [];
  const warnings: AppearanceIssue[] = [];

  if (
    requireLibraryItem &&
    (!draft?.libraryItemId || String(draft.libraryItemId).trim() === '')
  ) {
    errors.push({
      field: 'libraryItemId',
      code: 'library_item_required',
      message: 'a library item is required',
    });
  }

  if (!AVATAR_VISIBILITIES.includes(draft?.visibility ?? '')) {
    errors.push({
      field: 'visibility',
      code: 'visibility_invalid',
      message: `visibility must be one of ${AVATAR_VISIBILITIES.filter(
        Boolean,
      ).join(', ')}`,
    });
  }

  const lint = gatingLintFor(draft?.gatingText ?? '', {
    partners: partnerNames,
  });
  for (const issue of lint.errors) {
    errors.push({
      field: 'gatingText',
      code: issue.code,
      message: issue.message,
    });
  }
  for (const issue of lint.warnings) {
    warnings.push({
      field: 'gatingText',
      code: issue.code,
      message: issue.message,
      match: issue.match,
    });
  }

  const expressionViolations = subsetViolations(
    draft?.expressionKeys,
    expressionKeyOptions(doc),
  );
  if (expressionViolations.length > 0) {
    errors.push({
      field: 'expressionKeys',
      code: 'expression_keys_not_in_set',
      message: `expression key(s) are not in this character's set: ${expressionViolations.join(
        ', ',
      )}`,
      keys: expressionViolations,
    });
  }

  const stanceViolations = subsetViolations(
    draft?.stanceKeys,
    stanceKeyOptions(doc),
  );
  if (stanceViolations.length > 0) {
    errors.push({
      field: 'stanceKeys',
      code: 'stance_keys_not_in_set',
      message: `stance key(s) are not in this character's set: ${stanceViolations.join(
        ', ',
      )}`,
      keys: stanceViolations,
    });
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * Mirror the engine's one-active rule on the client list.
 *
 * The engine deactivates every other binding in the same transaction, so the UI
 * returns a list where exactly the chosen id is active. A `null` id deactivates
 * everything (the engine allows no active binding).
 */
export function withSingleActive<T extends { id: string; isActive: boolean }>(
  appearances: readonly T[] | null | undefined,
  activeId: string | null,
): T[] {
  const list = Array.isArray(appearances) ? appearances : [];
  return list.map(appearance => ({
    ...appearance,
    isActive: activeId !== null && appearance.id === activeId,
  }));
}

/** The active binding, if any. */
export function activeAppearance<T extends { isActive: boolean }>(
  appearances: readonly T[] | null | undefined,
): T | null {
  const list = Array.isArray(appearances) ? appearances : [];
  return list.find(appearance => appearance?.isActive) ?? null;
}

/** Bindings in the user's explicit sort order (`sort_order`, then id). */
export function sortAppearances<T extends { id: string; sortOrder: number }>(
  appearances: readonly T[] | null | undefined,
): T[] {
  const list = Array.isArray(appearances) ? appearances : [];
  return [...list].sort((a, b) => {
    const left = Number.isFinite(a?.sortOrder) ? a.sortOrder : 0;
    const right = Number.isFinite(b?.sortOrder) ? b.sortOrder : 0;
    if (left !== right) return left - right;
    return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
  });
}

/** The next free `sort_order` (append at the end). */
export function nextSortOrder(
  appearances: ReadonlyArray<{ sortOrder: number }> | null | undefined,
): number {
  const list = Array.isArray(appearances) ? appearances : [];
  const highest = list.reduce((max, appearance) => {
    const value = Number.isFinite(appearance?.sortOrder)
      ? appearance.sortOrder
      : 0;
    return value > max ? value : max;
  }, -1);
  return highest + 1;
}

/**
 * Move one binding one slot up/down in the mutation order the screen persists.
 *
 * Returns the complete ordered id list (the screen PUTs each changed
 * `sort_order` after an optimistic reorder), or the input order when the move
 * is a no-op.
 */
export function moveAppearance<T extends { id: string; sortOrder: number }>(
  appearances: readonly T[] | null | undefined,
  appearanceId: string,
  delta: -1 | 1,
): { ids: string[]; changed: boolean } {
  const ordered = sortAppearances(appearances);
  const ids = ordered.map(appearance => appearance.id);
  const index = ids.indexOf(appearanceId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= ids.length) {
    return { ids, changed: false };
  }
  const next = [...ids];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return { ids: next, changed: true };
}

/** Human label for a key list: "all keys" for the `null` sentinel. */
export function keySubsetLabel(
  keys: string[] | null | undefined,
  translate: (key: string) => string,
): string {
  if (keys === null || keys === undefined)
    return translate('bindings.keys.all');
  if (keys.length === 0) return translate('bindings.keys.none');
  return keys.join(', ');
}
