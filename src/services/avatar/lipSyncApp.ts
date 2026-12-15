/**
 * App lip-sync runtime (avatar feature 5-3): analyzer frames → visemes → stage.
 *
 * This mirrors the desktop runtime
 * (`frontend/src/services/avatar/lipSync.js`) event for event; only the audio
 * SOURCE differs (the app's host RMS tap, `nativeRms.ts`, instead of desktop's
 * `AnalyserNode`). Both hosts run the SAME classifier and the SAME stage-local
 * events from `@soulbitsai/avatar-stage`, which is what keeps the mouths in
 * agreement:
 *
 *   - `host/viseme` (`{viseme, amplitude}`) — TRANSITIONS ONLY. The package's
 *     classifier already applies 2-frame hysteresis, so a duplicate event
 *     would only cost the stage a reducer pass per adapter tick. Dispatched
 *     through `avatarStageStore.dispatchStageEvent` → the live `StageHandle` →
 *     `stageBridge.sendEvent`, i.e. the shared ≤60 Hz batcher (pose channels
 *     latest-wins, viseme coalesced by window peak, state/lifecycle FIFO). No
 *     second codec, no second queue.
 *   - `host/playback` (`{active, duration_ms?}`) — the speaking window.
 *   - the host store feed (`speakingByEntity`) — written EVERY frame with the
 *     smoothed amplitude envelope. Rive (6-1) / VRM (7-1) adapters scale mouth
 *     openness from it; the sheet adapter ignores it.
 *
 * ── STUCK MOUTHS ──────────────────────────────────────────────────────────
 *
 * `end()` is the single exit: pause, `ended`, player `error`, an aborted load
 * (another note started, the queue was reset), background teardown and the
 * iOS/Android audio-session interruption that RNTP reports as `paused` all
 * converge here. It stops the tap, resets the classifier (a pending candidate
 * can never resurface) and dispatches `{viseme:'sil', amplitude:0}` plus
 * `{active:false}`; the reducer's `host/playback false` clears the whole
 * speaking window. It is idempotent, so the 4 Hz transport notify cannot spam
 * events.
 *
 * ── USER RECORDINGS NEVER MOVE THE MOUTH ──────────────────────────────────
 *
 * The app plays the entity's TTS and the user's own voice notes through the
 * same `AudioPlayer`. The playback event carries the desktop `drivesAvatar`
 * role (set by `ChatBubble` from `!isOwn && sender === entity`), and
 * `applyPlaybackEvent` refuses to open a speaking window for anything else.
 * That is the exact mirror of desktop's `currentDrivesAvatar`.
 */

import {
  createVisemeClassifier,
  envelopeStep,
  STAGE_LOCAL_EVENT_TYPE,
  type StageEvent,
} from '@soulbitsai/avatar-stage';

import AudioPlayer, {
  type AudioPlaybackEvent,
  type AudioPlaybackSource,
} from '../AudioPlayer';
import { avatarStageActions } from '../../store/avatarStageStore';
import { createNativeRmsTap, type RmsFrame } from './nativeRms';
import { createLogger } from '../../utils/logger';

const log = createLogger('[lipSyncApp]');

/**
 * The stage-local event names actually dispatched, read from the vendored
 * package so the host can never drift from the reducer it feeds
 * (`host/viseme`, `host/playback` — NOT the plan's shorthand `stage/viseme`).
 */
export const LIP_SYNC_EVENTS = Object.freeze({
  VISEME: STAGE_LOCAL_EVENT_TYPE.HOST_VISEME,
  PLAYBACK: STAGE_LOCAL_EVENT_TYPE.HOST_PLAYBACK,
});

/**
 * Amplitude / envelope defaults, identical to desktop. `gain` maps a typical
 * speech RMS (~0.05–0.25) onto the reducer's 0..1 mouth-opening range; the
 * envelope keeps it from chattering frame to frame.
 */
export const LIP_SYNC_DEFAULTS = Object.freeze({
  /** RMS at or below this is no audio at all. */
  noiseFloor: 0.01,
  /** Linear gain applied to (rms − noiseFloor). */
  gain: 5,
  /** Envelope attack (ms to ~95 % of a rising target). */
  attackMs: 40,
  /** Envelope release (a mouth closes slower than it opens). */
  releaseMs: 120,
  /** Never leave a speaking mouth fully shut. */
  floor: 0,
  /** Assumed frame interval for the first frame (no previous timestamp yet). */
  frameIntervalMs: 16,
});

/** The tap surface the runtime needs (defaults to {@link createNativeRmsTap}). */
export interface LipSyncTap {
  prepare?(base64Audio: string, mimeType?: string): boolean;
  start(listener: (frame: RmsFrame) => void): boolean;
  stop(): void;
  release?(): void;
}

/** What a stage event sink receives: the event plus its entity (or `null`). */
export type LipSyncDispatch = (event: StageEvent, entityId: string | null) => void;

/** One per-frame store observation. */
export interface LipSyncSpeaking {
  active: boolean;
  viseme: string;
  amplitude: number;
  t: number;
}

export interface LipSyncRuntimeOptions {
  /** Analyzer source. Defaults to a fresh {@link createNativeRmsTap}. */
  tap?: LipSyncTap;
  /** Classifier. Defaults to the shared package's stateful classifier. */
  classifier?: LipSyncClassifier;
  /** Stage event sink (runtime → `host/viseme` / `host/playback`). */
  dispatch?: LipSyncDispatch;
  /** Per-frame store feed. */
  observe?: (speaking: LipSyncSpeaking, entityId: string | null) => void;
  /** Host clock. */
  now?: () => number;
  /** Partial override of {@link LIP_SYNC_DEFAULTS}. */
  tuning?: Partial<typeof LIP_SYNC_DEFAULTS>;
}

/** The classifier shape from `@soulbitsai/avatar-stage` (structurally typed). */
export interface LipSyncClassifier {
  classify(
    rms: number,
    bands?: { low?: number; midMid?: number; midHigh?: number; high?: number } | null,
  ): { viseme: string; changed: boolean };
  reset(viseme?: string): void;
}

export interface BeginOptions {
  at?: number;
  durationMs?: number;
  /** The entity whose stage/model reads the mouth. */
  entityId?: string | null;
}

export interface LipSyncRuntime {
  /** Load one utterance's bytes into the tap (attach). */
  prepare(base64Audio: string, mimeType?: string): boolean;
  /** Drop the loaded PCM (detach). */
  release(): void;
  /** Open the speaking window and start the tap. Idempotent. */
  begin(options?: BeginOptions): boolean;
  /** Close the speaking window (every stuck-mouth path funnels here). */
  end(options?: { at?: number; reason?: string }): boolean;
  /** Playback lifecycle → speaking window, gated on `drivesAvatar`. */
  setPlayback(
    playing: boolean,
    options?: BeginOptions & { drivesAvatar?: boolean; reason?: string },
  ): boolean;
  /** Remember whether the loaded note may drive the mouth. */
  setRole(drivesAvatar: boolean): void;
  /** Consume one analyzer frame. */
  handleFrame(frame: RmsFrame | null | undefined): LipSyncSpeaking | null;
  /** The entity whose stage is currently being driven (or `null`). */
  activeEntityId(): string | null;
  getState(): { active: boolean; viseme: string; amplitude: number };
  isActive(): boolean;
}

/** Empty band vector used when a frame cannot carry one. */
const ZERO_BANDS = Object.freeze({ low: 0, midMid: 0, midHigh: 0, high: 0 });

/**
 * Build one `host/viseme` event (the stage's own `setSpeaking()` shape).
 */
export function visemeEvent(
  viseme: string | null,
  amplitude: number,
  t: number,
): StageEvent {
  return {
    type: LIP_SYNC_EVENTS.VISEME,
    payload: { viseme: viseme ?? null, amplitude: clamp01(amplitude) },
    t,
  } as StageEvent;
}

/**
 * Build one `host/playback` event. `durationMs` is only carried when known
 * (the reducer keeps its previous `speaking.until` for 0).
 */
export function playbackEvent(
  active: boolean,
  durationMs = 0,
  t = Date.now(),
): StageEvent {
  const payload: { active: boolean; duration_ms?: number } = { active: active === true };
  if (Number.isFinite(durationMs) && durationMs > 0) {
    payload.duration_ms = Math.round(durationMs);
  }
  return { type: LIP_SYNC_EVENTS.PLAYBACK, payload, t } as StageEvent;
}

/** Clamp into 0..1. */
function clamp01(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * The default classifier: the shared package's stateful implementation. Never
 * forked — desktop and the app must classify the same features identically.
 */
function defaultClassifier(): LipSyncClassifier {
  return createVisemeClassifier();
}

/**
 * Create a lip-sync runtime. Everything ambient is injected, so the whole
 * transition/speaking-state machine is testable in Node with no audio device.
 */
export function createLipSyncRuntime(options: LipSyncRuntimeOptions = {}): LipSyncRuntime {
  const config = { ...LIP_SYNC_DEFAULTS, ...(options.tuning ?? {}) };
  const tap: LipSyncTap = options.tap ?? createNativeRmsTap();
  const classifier = options.classifier ?? defaultClassifier();
  const dispatch: LipSyncDispatch =
    typeof options.dispatch === 'function' ? options.dispatch : () => {};
  const observe =
    typeof options.observe === 'function' ? options.observe : () => {};
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const envelopeOptions = {
    attackMs: config.attackMs,
    releaseMs: config.releaseMs,
    floor: config.floor,
  };

  let active = false;
  let viseme = 'sil';
  let amplitude = 0;
  let lastFrameAt: number | null = null;
  let targetEntityId: string | null = null;
  /** Desktop `drivesAvatar`: only the entity's own TTS may move the mouth. */
  let drivesAvatar = false;

  /** Map a frame's RMS onto the reducer's 0..1 amplitude. */
  const amplitudeFor = (rms: unknown): number => {
    const level = typeof rms === 'number' && Number.isFinite(rms) ? rms : 0;
    if (level <= config.noiseFloor) return 0;
    return clamp01((level - config.noiseFloor) * config.gain);
  };

  /**
   * Consume one analyzer frame. Only the CONFIRMED viseme is dispatched, and
   * only when it changed; the envelope goes out on every frame.
   */
  const handleFrame = (frame: RmsFrame | null | undefined): LipSyncSpeaking | null => {
    if (!active) return null;
    const t = frame && Number.isFinite(frame.t) ? frame.t : now();
    const dtMs =
      lastFrameAt === null
        ? config.frameIntervalMs
        : Math.max(0, Math.min(200, t - lastFrameAt));
    lastFrameAt = t;

    amplitude = envelopeStep(amplitude, amplitudeFor(frame?.rms), dtMs, envelopeOptions);
    const result = classifier.classify(
      typeof frame?.rms === 'number' ? frame.rms : 0,
      frame?.bands ?? ZERO_BANDS,
    );
    viseme = result.viseme;
    if (result.changed) dispatch(visemeEvent(viseme, amplitude, t), targetEntityId);
    const speaking: LipSyncSpeaking = { active: true, viseme, amplitude, t };
    observe(speaking, targetEntityId);
    return speaking;
  };

  const begin = ({ at, durationMs = 0, entityId = null }: BeginOptions = {}): boolean => {
    if (active) return false;
    // Own recordings (and any non-entity source) never open a mouth, even if a
    // caller forgets the role: `drivesAvatar` defaults to false.
    if (!drivesAvatar) return false;
    const t = Number.isFinite(at) ? (at as number) : now();
    active = true;
    viseme = 'sil';
    amplitude = 0;
    lastFrameAt = null;
    targetEntityId = typeof entityId === 'string' && entityId !== '' ? entityId : null;
    classifier.reset('sil');
    dispatch(playbackEvent(true, durationMs, t), targetEntityId);
    observe({ active: true, viseme: 'sil', amplitude: 0, t }, targetEntityId);
    tap.start(handleFrame);
    return true;
  };

  const end = ({ at }: { at?: number; reason?: string } = {}): boolean => {
    const wasActive = active;
    active = false;
    tap.stop();
    classifier.reset('sil');
    const previous = viseme;
    viseme = 'sil';
    amplitude = 0;
    lastFrameAt = null;
    const entityId = targetEntityId;
    targetEntityId = null;
    if (!wasActive) return false;

    const t = Number.isFinite(at) ? (at as number) : now();
    // `host/playback false` already clears the reducer's window; the extra
    // `sil` event keeps the transition log honest for viseme-only consumers.
    if (previous !== 'sil') dispatch(visemeEvent('sil', 0, t), entityId);
    dispatch(playbackEvent(false, 0, t), entityId);
    observe({ active: false, viseme: 'sil', amplitude: 0, t }, entityId);
    return true;
  };

  return {
    prepare(base64Audio, mimeType) {
      if (!tap.prepare) return false;
      try {
        return tap.prepare(base64Audio, mimeType) === true;
      } catch (error) {
        log.warn('audio tap prepare failed:', error);
        return false;
      }
    },

    release() {
      try {
        tap.release?.();
      } catch (error) {
        log.debug('audio tap release failed:', error);
      }
    },

    begin,
    end,

    setPlayback(playing, playbackOptions = {}) {
      if (playbackOptions && typeof playbackOptions.drivesAvatar === 'boolean') {
        drivesAvatar = playbackOptions.drivesAvatar;
      }
      if (playing) {
        if (!drivesAvatar) {
          // A user recording (or a preview) must close any stale window and
          // must never open a new one.
          end({ at: playbackOptions.at, reason: playbackOptions.reason ?? 'not-driving' });
          return false;
        }
        return begin(playbackOptions);
      }
      return end({ at: playbackOptions.at, reason: playbackOptions.reason });
    },

    setRole(next) {
      drivesAvatar = next === true;
    },

    handleFrame,

    activeEntityId: () => targetEntityId,

    getState: () => ({ active, viseme, amplitude }),

    isActive: () => active,
  };
}

// ---------------------------------------------------------------------------
// Shared instance wiring (AudioPlayer and the stage host use this)
// ---------------------------------------------------------------------------

/** Entity ids whose stage is live. Events only go to mounted stages. */
const stageEntities = new Set<string>();

/** @type {LipSyncRuntime | null} */
let sharedRuntime: LipSyncRuntime | null = null;

/** Unsubscribe handle for the AudioPlayer binding. */
let playerSubscription: (() => void) | null = null;

/** True once the shared runtime has bound to the app player. */
let playerBound = false;

/** Target entity ids for one dispatch: the playing entity, else every stage. */
function targetsFor(entityId: string | null): string[] {
  if (typeof entityId === 'string' && entityId !== '') return [entityId];
  return [...stageEntities];
}

/** Deliver one stage-local event to the live stage(s). */
function dispatchToStages(event: StageEvent, entityId: string | null): void {
  if (stageEntities.size === 0) return;
  for (const id of targetsFor(entityId)) {
    if (!stageEntities.has(id)) continue;
    try {
      avatarStageActions.dispatchStageEvent(id, event);
    } catch (error) {
      log.debug('stage dispatch failed:', error);
    }
  }
}

/** Write the per-frame envelope to the store feed (only for live stages). */
function observeSpeaking(speaking: LipSyncSpeaking, entityId: string | null): void {
  if (stageEntities.size === 0) return;
  for (const id of targetsFor(entityId)) {
    if (!stageEntities.has(id)) continue;
    try {
      avatarStageActions.setEntitySpeaking(id, speaking);
    } catch (error) {
      log.debug('speaking feed failed:', error);
    }
  }
}

/** The process-wide runtime (one player ⇒ one stream). */
export function getLipSyncRuntime(): LipSyncRuntime {
  if (sharedRuntime) return sharedRuntime;
  sharedRuntime = createLipSyncRuntime({
    tap: createNativeRmsTap({
      readPositionMs: async () => {
        try {
          const position = await AudioPlayer.getPosition();
          return Number.isFinite(position) ? Math.max(0, position * 1000) : null;
        } catch {
          return null;
        }
      },
    }),
    dispatch: dispatchToStages,
    observe: observeSpeaking,
  });
  return sharedRuntime;
}

/**
 * Route one `AudioPlayer` event into the runtime. Exported (and pure) so the
 * own-recording / stuck-mouth rules are testable without the singleton player.
 */
export function applyPlaybackEvent(
  runtime: LipSyncRuntime,
  event: AudioPlaybackEvent,
  at?: number,
): boolean {
  if (!event || typeof event !== 'object') return false;
  if (event.kind === 'loaded') {
    // A new source replaces the queue: an aborted load is a stuck-mouth exit
    // even when RNTP's `none` event has not arrived yet (desktop's
    // `unloadCurrent` behaves the same way).
    runtime.end({ at: event.at, reason: 'aborted' });
    runtime.setRole(event.drivesAvatar === true);
    if (event.drivesAvatar === true && typeof event.base64 === 'string' && event.base64 !== '') {
      return runtime.prepare(event.base64, event.mimeType);
    }
    // Not the entity's voice: release any previously decoded bytes so a later
    // `playing` event can never animate over a user's own recording.
    runtime.release();
    return false;
  }

  const when = Number.isFinite(at) ? (at as number) : event.at;
  const playing = event.playing === true;
  const drivesAvatar = event.drivesAvatar === true;
  const durationMs =
    Number.isFinite(event.durationSeconds) && event.durationSeconds > 0
      ? Math.round(event.durationSeconds * 1000)
      : 0;
  // Every event carries the current role; a transport event that arrives
  // before a `loaded` (late binding) must still honor it.
  runtime.setRole(drivesAvatar);

  if (playing) {
    if (!drivesAvatar) {
      runtime.end({ at: when, reason: event.reason });
      return false;
    }
    return runtime.begin({ at: when, durationMs, entityId: event.entityId });
  }
  // ended / paused (interruption) / error / stopped all close the mouth.
  return runtime.end({ at: when, reason: event.reason });
}

/**
 * Is lip sync currently writing this entity's `speakingByEntity` feed?
 *
 * The stage's `stage/state` telemetry also mirrors `speaking`, but its
 * amplitude is only the value at the last VISEME TRANSITION. While lip sync
 * owns the feed it writes the smoothed per-frame envelope, so the host must
 * not let a telemetry frame overwrite it with a transition sample.
 */
export function isLipSyncDriving(entityId: string): boolean {
  const runtime = sharedRuntime;
  if (!runtime?.isActive()) return false;
  const target = runtime.activeEntityId();
  return target === null || target === entityId;
}

/** Is the shared runtime already bound to the app player? */
export function isPlayerBound(): boolean {
  return playerBound;
}

/**
 * Bind the app's single playback choke point. Called once, lazily, from the
 * first stage registration (and from tests). Never throws.
 */
export function bindAudioPlayer(source: AudioPlaybackSource = AudioPlayer): LipSyncRuntime | null {
  try {
    const runtime = getLipSyncRuntime();
    if (playerBound) return runtime;

    // A stage can mount mid-utterance: prime from the bytes already loaded so
    // replay and the first frames have a source.
    try {
      const loaded = source.getLoadedAudio?.();
      if (loaded && loaded.drivesAvatar && loaded.base64) {
        runtime.setRole(true);
        runtime.prepare(loaded.base64, loaded.mimeType);
      }
    } catch (error) {
      log.debug('priming from the loaded track failed:', error);
    }

    playerSubscription = source.subscribePlayback(event => {
      try {
        applyPlaybackEvent(runtime, event);
      } catch (error) {
        log.debug('playback event routing failed:', error);
      }
    });
    playerBound = true;
    return runtime;
  } catch (error) {
    log.warn('could not bind lip sync to the audio player:', error);
    return null;
  }
}

/**
 * Mark an entity's stage as a lip-sync consumer. Call after the stage handle is
 * registered (not while hydrating: 30 Hz frames would crowd the bounded
 * pending-event queue). A stage mounted mid-utterance is seeded from the live
 * window so its adapters do not read a stale `sil`.
 */
export function registerLipSyncStage(entityId: string): () => void {
  if (typeof entityId !== 'string' || entityId === '') return () => {};
  stageEntities.add(entityId);
  bindAudioPlayer();
  seedSpeaking(entityId);
  return () => unregisterLipSyncStage(entityId);
}

/** Write the currently open window to one entity's feed (mount mid-utterance). */
function seedSpeaking(entityId: string): void {
  const runtime = sharedRuntime;
  if (!runtime?.isActive()) return;
  const state = runtime.getState();
  try {
    avatarStageActions.setEntitySpeaking(entityId, {
      active: state.active,
      viseme: state.viseme,
      amplitude: state.amplitude,
      t: Date.now(),
    });
  } catch {
    /* the store is a best-effort mirror */
  }
}

/** Drop an entity's membership; clear its mirror so it cannot stay "speaking". */
export function unregisterLipSyncStage(entityId: string): void {
  stageEntities.delete(entityId);
  try {
    avatarStageActions.clearEntitySpeaking(entityId);
  } catch {
    /* the store is a best-effort mirror */
  }
}

/** Tear everything down (app teardown, tests). Idempotent. */
export function resetLipSync(): void {
  try {
    sharedRuntime?.end({});
  } catch {
    /* teardown is best-effort */
  }
  try {
    sharedRuntime?.release();
  } catch {
    /* teardown is best-effort */
  }
  try {
    playerSubscription?.();
  } catch {
    /* ignore */
  }
  playerSubscription = null;
  playerBound = false;
  sharedRuntime = null;
  stageEntities.clear();
}
