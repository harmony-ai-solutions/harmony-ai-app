/**
 * Library-item description rules (avatar feature phase 8-6; engine parity).
 *
 * Mirrors `avatar/library_item_description.go` (`NormalizeLibraryItemDescription`)
 * so the creators' editors reject exactly what the engine rejects:
 *
 *   - trimmed first;
 *   - valid UTF-8 (no lone UTF-16 surrogates and no replacement character);
 *   - at most 500 Unicode code points (runes);
 *   - no control characters (which includes line breaks and tabs).
 *
 * The empty string is valid and means "no description". Validation runs before
 * send so a creator sees the problem next to the field instead of a 400.
 */

export const MAX_LIBRARY_ITEM_DESCRIPTION_RUNES = 500;

export type AvatarDescriptionErrorCode =
  | 'too_long'
  | 'control_characters'
  | 'invalid_utf8';

export interface AvatarDescriptionValidation {
  ok: boolean;
  /** The trimmed value (valid only when `ok`). */
  normalized: string;
  /** Unicode code-point count of the trimmed value. */
  runes: number;
  error: AvatarDescriptionErrorCode | null;
}

/** True when `value` contains an unpaired surrogate or U+FFFD. */
function hasInvalidUtf8(value: string): boolean {
  if (value.includes('\uFFFD')) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function hasControlCharacter(value: string): boolean {
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return true;
  }
  return false;
}

/** Trim + validate one description exactly like the engine normalizer. */
export function validateLibraryItemDescription(
  input: unknown,
): AvatarDescriptionValidation {
  const trimmed = typeof input === 'string' ? input.trim() : '';
  const runes = Array.from(trimmed).length;
  if (hasInvalidUtf8(trimmed)) {
    return { ok: false, normalized: trimmed, runes, error: 'invalid_utf8' };
  }
  if (runes > MAX_LIBRARY_ITEM_DESCRIPTION_RUNES) {
    return { ok: false, normalized: trimmed, runes, error: 'too_long' };
  }
  if (hasControlCharacter(trimmed)) {
    return {
      ok: false,
      normalized: trimmed,
      runes,
      error: 'control_characters',
    };
  }
  return { ok: true, normalized: trimmed, runes, error: null };
}

/** i18n key (in the `avatar` namespace) for a validation error. */
export function descriptionErrorKey(
  error: AvatarDescriptionErrorCode | null | undefined,
): string | null {
  switch (error) {
    case 'too_long':
      return 'description.errorTooLong';
    case 'control_characters':
      return 'description.errorControlCharacters';
    case 'invalid_utf8':
      return 'description.errorInvalidUtf8';
    default:
      return null;
  }
}
