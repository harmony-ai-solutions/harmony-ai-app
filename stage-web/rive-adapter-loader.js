/* eslint-env browser, es2020 */
/**
 * Lazy loader for the Rive adapter (kept in its own module so the bootstrap's
 * re-seed path can be exercised with the loader mocked in unit tests, while the
 * browser bundle keeps the import lazy).
 *
 * Importing `@soulbitsai/avatar-stage/adapters/rive` registers the `rive`
 * variant as a side effect.
 */
export function loadRiveAdapterModule() {
  return import('@soulbitsai/avatar-stage/adapters/rive');
}
