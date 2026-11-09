/**
 * Moderation reason-code resolution (D-MKT-08, T-09.1-10-03).
 *
 * The reason surface in `ListingManageRow` renders a label ONLY for a code in
 * the closed vocabulary. An unknown code must resolve to `null` so the row falls
 * back to its neutral "Reason unavailable" line rather than echoing internal
 * jargon at the creator.
 */
import {
  MODERATION_REASON_CODES,
  moderationReasonLabelKey,
} from '../marketTypes';

describe('moderationReasonLabelKey', () => {
  it('resolves every code in the closed vocabulary to a reason-prefixed key', () => {
    for (const code of MODERATION_REASON_CODES) {
      const key = moderationReasonLabelKey(code);
      expect(key).not.toBeNull();
      expect(key).toMatch(/^reason[A-Z]/);
    }
  });

  it('maps the snake_case codes to the PascalCase key the locale file uses', () => {
    expect(moderationReasonLabelKey('sexual_content')).toBe('reasonSexualContent');
    expect(moderationReasonLabelKey('hate_speech')).toBe('reasonHateSpeech');
    expect(moderationReasonLabelKey('not_correctly_tagged')).toBe(
      'reasonNotCorrectlyTagged',
    );
    expect(moderationReasonLabelKey('account_deleted')).toBe('reasonAccountDeleted');
  });

  it('is case- and whitespace-insensitive', () => {
    expect(moderationReasonLabelKey('  COPYRIGHT ')).toBe('reasonCopyright');
  });

  it('returns null for an unknown code, an empty value, and a missing value', () => {
    expect(moderationReasonLabelKey('some_new_code_the_app_does_not_know')).toBeNull();
    expect(moderationReasonLabelKey('')).toBeNull();
    expect(moderationReasonLabelKey('   ')).toBeNull();
    expect(moderationReasonLabelKey(null)).toBeNull();
    expect(moderationReasonLabelKey(undefined)).toBeNull();
  });
});
