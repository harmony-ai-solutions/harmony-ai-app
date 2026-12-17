/**
 * Character gender option (OD-2 / decision D136).
 *
 * Mirrors the engine's `config/gender.go`: four states (female / male /
 * non-binary / unspecified). The value is optional and backward compatible;
 * anything absent or unrecognised folds to unspecified ('') and the engine
 * resolves the pronoun to they/them/their. It is stored in the profile's
 * `gender` column and carried in character card extensions under the
 * `soulbits` namespace (never as a top-level card field).
 */

export type CharacterGender = 'female' | 'male' | 'non-binary' | '';

export const CHARACTER_GENDERS: ReadonlyArray<{
  value: CharacterGender;
  labelKey: string;
}> = [
  { value: 'female', labelKey: 'genderFemale' },
  { value: 'male', labelKey: 'genderMale' },
  { value: 'non-binary', labelKey: 'genderNonBinary' },
  { value: '', labelKey: 'genderUnspecified' },
];

/** Fold any raw value onto the four gender states; unknown → unspecified. */
export function normalizeGender(raw: unknown): CharacterGender {
  if (typeof raw !== 'string') return '';
  switch (raw.trim().toLowerCase()) {
    case 'female':
      return 'female';
    case 'male':
      return 'male';
    case 'non-binary':
    case 'nonbinary':
    case 'non binary':
      return 'non-binary';
    default:
      return '';
  }
}

/** Possessive determiner for the gender option (her / his / their). */
export function possessivePronoun(raw: unknown): 'her' | 'his' | 'their' {
  switch (normalizeGender(raw)) {
    case 'female':
      return 'her';
    case 'male':
      return 'his';
    default:
      return 'their';
  }
}
