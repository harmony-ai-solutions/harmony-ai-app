/**
 * avatarDescription — engine-parity validation for the optional library item
 * description (phase 8-6). Mirrors `NormalizeLibraryItemDescription`:
 * trim, valid UTF-8, at most 500 runes, no control characters (incl. \n / \t).
 */

import {
  MAX_LIBRARY_ITEM_DESCRIPTION_RUNES,
  descriptionErrorKey,
  validateLibraryItemDescription,
} from '../avatarDescription';

describe('validateLibraryItemDescription', () => {
  it('accepts and trims plain text', () => {
    const result = validateLibraryItemDescription('  Moonlit gown  ');
    expect(result).toEqual({
      ok: true,
      normalized: 'Moonlit gown',
      runes: 12,
      error: null,
    });
  });

  it('accepts the empty string and whitespace-only as "no description"', () => {
    expect(validateLibraryItemDescription('')).toEqual({
      ok: true,
      normalized: '',
      runes: 0,
      error: null,
    });
    expect(validateLibraryItemDescription('   \n\t  ').ok).toBe(true);
    expect(validateLibraryItemDescription(undefined).ok).toBe(true);
    expect(validateLibraryItemDescription(null).ok).toBe(true);
  });

  it('counts Unicode code points, not UTF-16 units', () => {
    const emoji = '😀'.repeat(MAX_LIBRARY_ITEM_DESCRIPTION_RUNES);
    // 500 astral runes = 1000 UTF-16 units but still valid.
    expect(validateLibraryItemDescription(emoji).ok).toBe(true);

    const tooLong = '😀'.repeat(MAX_LIBRARY_ITEM_DESCRIPTION_RUNES + 1);
    expect(validateLibraryItemDescription(tooLong)).toMatchObject({
      ok: false,
      error: 'too_long',
      runes: 501,
    });
  });

  it('rejects 501 characters and accepts exactly 500', () => {
    expect(validateLibraryItemDescription('a'.repeat(500)).ok).toBe(true);
    expect(validateLibraryItemDescription('a'.repeat(501))).toMatchObject({
      ok: false,
      error: 'too_long',
      runes: 501,
    });
  });

  it('rejects line breaks, tabs and other control characters', () => {
    for (const bad of [
      'line one\nline two',
      'tab\there',
      'carriage\rreturn',
      'null\u0000byte',
      'del\u007fchar',
      'c1\u0085char',
    ]) {
      expect(validateLibraryItemDescription(bad)).toMatchObject({
        ok: false,
        error: 'control_characters',
      });
    }
  });

  it('rejects lone surrogates and the replacement character', () => {
    expect(validateLibraryItemDescription('lone \uD800 high')).toMatchObject({
      ok: false,
      error: 'invalid_utf8',
    });
    expect(validateLibraryItemDescription('lone \uDC00 low')).toMatchObject({
      ok: false,
      error: 'invalid_utf8',
    });
    expect(validateLibraryItemDescription('bad \uFFFD char')).toMatchObject({
      ok: false,
      error: 'invalid_utf8',
    });
  });

  it('maps each error code to its avatar i18n key', () => {
    expect(descriptionErrorKey('too_long')).toBe('description.errorTooLong');
    expect(descriptionErrorKey('control_characters')).toBe(
      'description.errorControlCharacters',
    );
    expect(descriptionErrorKey('invalid_utf8')).toBe(
      'description.errorInvalidUtf8',
    );
    expect(descriptionErrorKey(null)).toBeNull();
  });
});
