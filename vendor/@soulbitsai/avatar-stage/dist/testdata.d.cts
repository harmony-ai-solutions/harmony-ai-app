import { b as CapabilityFlag, d as CapabilityFlagPhase, l as StageMode, p as StageModeResolutionReason, e as ModeSwitcherContext, q as StageTransitionAction } from './modes-BgRGKuhO.cjs';
import './reducer-NZ80pHVJ.cjs';

/**
 * Shared conformance data for the mode contract (`docs/mode-contract.md`).
 *
 * Hosts (desktop + app) import these tables into their own test suites instead
 * of re-typing them, so "the hosts agree" is checkable rather than asserted:
 *
 * ```ts
 * import { MODE_RESOLUTION_CASES } from "@soulbitsai/avatar-stage/testdata";
 * ```
 *
 * This module is **dependency-free and side-effect-free**: it imports types
 * only, allocates plain arrays/objects, and never reads a clock, storage or any
 * host API. Safe to bundle into a WebView, a Wails SPA or a Node test runner.
 *
 * The expected values below are the normative contract; if a table and the docs
 * disagree, the docs win and both are corrected in one commit.
 */

/** One row of the resolution table. */
interface ModeResolutionCase {
    /** Stable row id (handy as a test name). */
    readonly id: string;
    /** Appearance bindings the entity has. */
    readonly appearanceCount: number;
    /** User-level "avatars off". */
    readonly avatarsOff: boolean;
    /** Per-entity stored preference; `null` = nothing stored. */
    readonly storedPreference: StageMode | null;
    /** The mode `resolveStageMode()` must return. */
    readonly expected: StageMode;
    /** Why — lets a host assert precedence, not just the outcome. */
    readonly reason: StageModeResolutionReason;
    /** Free-form rationale for readers. */
    readonly note?: string;
}
/**
 * The full matrix the plan pins: appearanceCount 0/1/3 × avatarsOff
 * true/false × stored preference unset/chat-only/side-by-side/fullscreen,
 * plus an explicit "never auto-enter" row.
 *
 * Read it as three rules:
 *   - rows with `avatarsOff: true` are chat-only no matter what;
 *   - rows with `appearanceCount: 0` are chat-only no matter what;
 *   - otherwise the stored preference is honoured verbatim — including
 *     `chat-only`, which is a real user choice, not "unset".
 */
declare const MODE_RESOLUTION_CASES: readonly ModeResolutionCase[];
/** One row of the from × to transition table. */
interface StageTransitionCase {
    readonly id: string;
    readonly from: StageMode;
    readonly to: StageMode;
    /** What the host does to the stage instance for this change. */
    readonly expected: StageTransitionAction;
    readonly note?: string;
}
/**
 * Every from × to pair. `create` = instantiate the stage and seed it from
 * `GET /api/avatar/entities/:id/state`; `teardown` = `destroy()` (adapter,
 * decoders, GL); `none` = keep the instance (a layout/chrome change only).
 */
declare const STAGE_TRANSITION_CASES: readonly StageTransitionCase[];
/** One row of the dock visibility/enabled table. */
interface ModeSwitcherCase {
    readonly id: string;
    readonly appearanceCount: number;
    readonly avatarsOff: boolean;
    readonly context: ModeSwitcherContext;
    readonly expectedVisible: boolean;
    readonly expectedEnabled: boolean;
    readonly note?: string;
}
/** Dock behaviour is pinned; its visual design is host-owned. */
declare const MODE_SWITCHER_CASES: readonly ModeSwitcherCase[];
/**
 * One row of the ⚑ registry snapshot. `summary` is intentionally not pinned:
 * hosts may re-word copy, but the id, phase, status and mode placement are
 * contract.
 */
interface CapabilityFlagSnapshotCase {
    readonly id: CapabilityFlag;
    readonly label: string;
    readonly phase: CapabilityFlagPhase;
    readonly modes: readonly StageMode[];
    readonly status: "reserved";
}
/**
 * The declared flags, in registry order. Exactly two: `camera` (Phase 10) and
 * `realtime-chat-in-fullscreen` (later). The former `stream variant` flag is
 * gone with the soulbits-cloud split and must not reappear here.
 */
declare const CAPABILITY_FLAG_SNAPSHOT: readonly CapabilityFlagSnapshotCase[];

export { CAPABILITY_FLAG_SNAPSHOT, type CapabilityFlagSnapshotCase, MODE_RESOLUTION_CASES, MODE_SWITCHER_CASES, type ModeResolutionCase, type ModeSwitcherCase, STAGE_TRANSITION_CASES, type StageTransitionCase };
