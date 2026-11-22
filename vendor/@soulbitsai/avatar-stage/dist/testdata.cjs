'use strict';

// src/testdata.ts
var MODE_RESOLUTION_CASES = [
  // --- avatars off: the global override wins over appearances and prefs ----
  {
    id: "off-none-unset",
    appearanceCount: 0,
    avatarsOff: true,
    storedPreference: null,
    expected: "chat-only",
    reason: "avatars-off",
    note: "avatarsOff outranks the missing appearance too; the reason records which rule fired."
  },
  {
    id: "off-none-chat-only",
    appearanceCount: 0,
    avatarsOff: true,
    storedPreference: "chat-only",
    expected: "chat-only",
    reason: "avatars-off",
    note: "avatarsOff wins over every stored preference."
  },
  {
    id: "off-none-side-by-side",
    appearanceCount: 0,
    avatarsOff: true,
    storedPreference: "side-by-side",
    expected: "chat-only",
    reason: "avatars-off",
    note: "avatarsOff wins over every stored preference."
  },
  {
    id: "off-none-fullscreen",
    appearanceCount: 0,
    avatarsOff: true,
    storedPreference: "fullscreen",
    expected: "chat-only",
    reason: "avatars-off",
    note: "avatarsOff wins over every stored preference."
  },
  {
    id: "off-one-unset",
    appearanceCount: 1,
    avatarsOff: true,
    storedPreference: null,
    expected: "chat-only",
    reason: "avatars-off",
    note: "An appearance existing never overrides the user's global opt-out."
  },
  {
    id: "off-one-chat-only",
    appearanceCount: 1,
    avatarsOff: true,
    storedPreference: "chat-only",
    expected: "chat-only",
    reason: "avatars-off",
    note: "An appearance existing never overrides the user's global opt-out."
  },
  {
    id: "off-one-side-by-side",
    appearanceCount: 1,
    avatarsOff: true,
    storedPreference: "side-by-side",
    expected: "chat-only",
    reason: "avatars-off",
    note: "The stored stage preference is preserved but not applied while avatars are off."
  },
  {
    id: "off-one-fullscreen",
    appearanceCount: 1,
    avatarsOff: true,
    storedPreference: "fullscreen",
    expected: "chat-only",
    reason: "avatars-off",
    note: "The stored stage preference is preserved but not applied while avatars are off."
  },
  {
    id: "off-many-unset",
    appearanceCount: 3,
    avatarsOff: true,
    storedPreference: null,
    expected: "chat-only",
    reason: "avatars-off",
    note: "avatarsOff wins over every stored preference."
  },
  {
    id: "off-many-chat-only",
    appearanceCount: 3,
    avatarsOff: true,
    storedPreference: "chat-only",
    expected: "chat-only",
    reason: "avatars-off",
    note: "avatarsOff wins over every stored preference."
  },
  {
    id: "off-many-side-by-side",
    appearanceCount: 3,
    avatarsOff: true,
    storedPreference: "side-by-side",
    expected: "chat-only",
    reason: "avatars-off",
    note: "The stored stage preference is preserved but not applied while avatars are off."
  },
  {
    id: "off-many-fullscreen",
    appearanceCount: 3,
    avatarsOff: true,
    storedPreference: "fullscreen",
    expected: "chat-only",
    reason: "avatars-off",
    note: "The stored stage preference is preserved but not applied while avatars are off."
  },
  // --- avatars on, no appearance: chat-only, affordance only --------------
  {
    id: "on-none-unset",
    appearanceCount: 0,
    avatarsOff: false,
    storedPreference: null,
    expected: "chat-only",
    reason: "no-appearances",
    note: "Zero-rendering baseline: no stage is ever created without an appearance."
  },
  {
    id: "on-none-chat-only",
    appearanceCount: 0,
    avatarsOff: false,
    storedPreference: "chat-only",
    expected: "chat-only",
    reason: "no-appearances",
    note: "An empty entity shows the quiet + Add appearance affordance, never a stage."
  },
  {
    id: "on-none-side-by-side",
    appearanceCount: 0,
    avatarsOff: false,
    storedPreference: "side-by-side",
    expected: "chat-only",
    reason: "no-appearances",
    note: "A stale stored mode cannot resurrect a stage for an appearance-less entity."
  },
  {
    id: "on-none-fullscreen",
    appearanceCount: 0,
    avatarsOff: false,
    storedPreference: "fullscreen",
    expected: "chat-only",
    reason: "no-appearances",
    note: "A stale stored mode cannot resurrect a stage for an appearance-less entity."
  },
  // --- avatars on, one appearance: the stored preference applies ----------
  {
    id: "on-one-unset",
    appearanceCount: 1,
    avatarsOff: false,
    storedPreference: null,
    expected: "chat-only",
    reason: "never-auto-enter",
    note: "An appearance does not opt the entity into a stage; the default stays chat-only."
  },
  {
    id: "on-one-chat-only",
    appearanceCount: 1,
    avatarsOff: false,
    storedPreference: "chat-only",
    expected: "chat-only",
    reason: "stored-preference",
    note: "Explicit chat-only is a real choice and is preserved."
  },
  {
    id: "on-one-side-by-side",
    appearanceCount: 1,
    avatarsOff: false,
    storedPreference: "side-by-side",
    expected: "side-by-side",
    reason: "stored-preference"
  },
  {
    id: "on-one-fullscreen",
    appearanceCount: 1,
    avatarsOff: false,
    storedPreference: "fullscreen",
    expected: "fullscreen",
    reason: "stored-preference"
  },
  // --- avatars on, several appearances: identical rules -------------------
  {
    id: "on-many-unset",
    appearanceCount: 3,
    avatarsOff: false,
    storedPreference: null,
    expected: "chat-only",
    reason: "never-auto-enter",
    note: "Count changes what is allowed, never what is chosen."
  },
  {
    id: "on-many-chat-only",
    appearanceCount: 3,
    avatarsOff: false,
    storedPreference: "chat-only",
    expected: "chat-only",
    reason: "stored-preference"
  },
  {
    id: "on-many-side-by-side",
    appearanceCount: 3,
    avatarsOff: false,
    storedPreference: "side-by-side",
    expected: "side-by-side",
    reason: "stored-preference"
  },
  {
    id: "on-many-fullscreen",
    appearanceCount: 3,
    avatarsOff: false,
    storedPreference: "fullscreen",
    expected: "fullscreen",
    reason: "stored-preference"
  },
  // --- the pinned "never auto-enter" row (readable on its own) ------------
  {
    id: "never-auto-enter",
    appearanceCount: 3,
    avatarsOff: false,
    storedPreference: null,
    expected: "chat-only",
    reason: "never-auto-enter",
    note: "First visit with appearances available: the user must pick a stage mode. Nothing opts them in."
  }
];
var STAGE_TRANSITION_CASES = [
  {
    id: "chat-only-to-chat-only",
    from: "chat-only",
    to: "chat-only",
    expected: "none",
    note: "No stage ever existed; still nothing."
  },
  {
    id: "chat-only-to-side-by-side",
    from: "chat-only",
    to: "side-by-side",
    expected: "create",
    note: "First stage: mount, snapshot-replay, then frames."
  },
  {
    id: "chat-only-to-fullscreen",
    from: "chat-only",
    to: "fullscreen",
    expected: "create",
    note: "Entering call mode directly creates the same single stage instance."
  },
  {
    id: "side-by-side-to-chat-only",
    from: "side-by-side",
    to: "chat-only",
    expected: "teardown",
    note: "Zero-rendering baseline resumes: no WebGL/WASM/media element left alive."
  },
  {
    id: "side-by-side-to-side-by-side",
    from: "side-by-side",
    to: "side-by-side",
    expected: "none"
  },
  {
    id: "side-by-side-to-fullscreen",
    from: "side-by-side",
    to: "fullscreen",
    expected: "none",
    note: "Same instance; only layout/chrome changes. Resizing must not re-seed."
  },
  {
    id: "fullscreen-to-chat-only",
    from: "fullscreen",
    to: "chat-only",
    expected: "teardown",
    note: "Leaving call mode for chat-only releases the stage and its decoders."
  },
  {
    id: "fullscreen-to-side-by-side",
    from: "fullscreen",
    to: "side-by-side",
    expected: "none",
    note: "Downgrade of chrome, same live instance."
  },
  {
    id: "fullscreen-to-fullscreen",
    from: "fullscreen",
    to: "fullscreen",
    expected: "none"
  }
];
var MODE_SWITCHER_CASES = [
  {
    id: "chat-with-appearance",
    appearanceCount: 1,
    avatarsOff: false,
    context: "chat",
    expectedVisible: true,
    expectedEnabled: true
  },
  {
    id: "chat-without-appearance",
    appearanceCount: 0,
    avatarsOff: false,
    context: "chat",
    expectedVisible: true,
    expectedEnabled: false,
    note: "Shown disabled (the affordance advertises the feature); never silently hidden."
  },
  {
    id: "chat-avatars-off",
    appearanceCount: 3,
    avatarsOff: true,
    context: "chat",
    expectedVisible: false,
    expectedEnabled: false,
    note: "Chat-only-locked by the global toggle; the settings switch is the way back."
  },
  {
    id: "floating-chat-with-appearance",
    appearanceCount: 3,
    avatarsOff: false,
    context: "floating-chat",
    expectedVisible: false,
    expectedEnabled: false,
    note: "FloatingChat stays chat-only by default."
  },
  {
    id: "chat-only-locked-with-appearance",
    appearanceCount: 3,
    avatarsOff: false,
    context: "chat-only-locked",
    expectedVisible: false,
    expectedEnabled: false
  },
  {
    id: "floating-chat-without-appearance",
    appearanceCount: 0,
    avatarsOff: false,
    context: "floating-chat",
    expectedVisible: false,
    expectedEnabled: false
  }
];
var CAPABILITY_FLAG_SNAPSHOT = [
  {
    id: "camera",
    label: "Camera",
    phase: "10",
    modes: ["side-by-side", "fullscreen"],
    status: "reserved"
  },
  {
    id: "realtime-chat-in-fullscreen",
    label: "Realtime chat",
    phase: "later",
    modes: ["fullscreen"],
    status: "reserved"
  }
];

exports.CAPABILITY_FLAG_SNAPSHOT = CAPABILITY_FLAG_SNAPSHOT;
exports.MODE_RESOLUTION_CASES = MODE_RESOLUTION_CASES;
exports.MODE_SWITCHER_CASES = MODE_SWITCHER_CASES;
exports.STAGE_TRANSITION_CASES = STAGE_TRANSITION_CASES;
//# sourceMappingURL=testdata.cjs.map
//# sourceMappingURL=testdata.cjs.map