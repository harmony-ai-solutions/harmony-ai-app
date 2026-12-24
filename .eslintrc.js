module.exports = {
  root: true,
  extends: '@react-native',
  ignorePatterns: [
    // Vendored BUILT packages (avatar feature 5-1): committed `dist/` bytes that
    // are produced upstream, not authored here. Linting them would report the
    // publisher's style choices (and `globalThis`/`void` rules) as our errors.
    'vendor/**',
    // Generated stage WebView bundle + platform outputs (scripts/build-stage-assets.cjs).
    'ios/StageAssets/**',
    'android/app/src/main/assets/**',
    // Node-only build/sync tooling for the vendored avatar packages. The repo's
    // ESLint config parses `.cjs`/`.mjs` with the legacy app parser, which cannot
    // handle ESM/async script bodies (the pre-existing `scripts/*.cjs` fail the
    // same way); these files are run by Node, never bundled.
    'scripts/build-stage-assets.cjs',
    'scripts/sync-avatar-stage.mjs',
    'scripts/sync-avatar-profile-client.mjs',
  ],
  overrides: [
    {
      // Stage WebView source runs in a browser globals environment. Guard
      // against locals (e.g. `const document`) shadowing globals and causing
      // temporal-dead-zone boot crashes in the bundled script.
      files: ['stage-web/**/*.js'],
      rules: {
        'no-shadow': ['error', { builtinGlobals: true }],
        'no-use-before-define': [
          'error',
          { functions: false, classes: false, variables: true },
        ],
      },
    },
  ],
};
