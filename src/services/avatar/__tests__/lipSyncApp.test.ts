/**
 * lipSyncApp — the 5-3 runtime, wiring and cadence.
 *
 * Two layers are pinned here:
 *
 *   - `createLipSyncRuntime` with a stubbed tap: only CONFIRMED viseme CHANGES
 *     reach the stage (`host/viseme`), the envelope reaches the store feed on
 *     every frame, and every stuck-mouth exit (pause, ended, error, abort,
 *     teardown) converges on `sil` + `speaking.active = false`.
 *   - the shared wiring over `AudioPlayer` events and the real store/bridge:
 *     `drivesAvatar` (user recordings never animate), entity targeting, the
 *     mount-mid-utterance seed, and the shared ≤60 Hz batcher.
 *
 * The classifier VECTORS are a representative subset of the desktop table
 * (`frontend/src/services/avatar/visemeClassifier.test.js`). They run through
 * the VENDORED package classifier — the test pins the wiring, not the mapping.
 */

import {
  applyPlaybackEvent,
  bindAudioPlayer,
  createLipSyncRuntime,
  getLipSyncRuntime,
  isLipSyncDriving,
  LIP_SYNC_DEFAULTS,
  LIP_SYNC_EVENTS,
  playbackEvent,
  registerLipSyncStage,
  resetLipSync,
  visemeEvent,
  type LipSyncTap,
} from '../lipSyncApp';
import type { AudioPlaybackEvent, AudioPlaybackLoaded } from '../../AudioPlayer';
import { createStageBridge, type BridgeTimers } from '../stageBridge';
import {
  avatarStageActions,
  resetAvatarStageStore,
} from '../../../store/avatarStageStore';
import { STAGE_LOCAL_EVENT_TYPE, decodeEnvelope, type StageEvent } from '@soulbitsai/avatar-stage';

const AA = { low: 0.5, midMid: 0.2, midHigh: 0.15, high: 0.1 };
const O = { low: 0.2, midMid: 0.5, midHigh: 0.2, high: 0.1 };
const U = { low: 0.05, midMid: 0.1, midHigh: 0.6, high: 0.25 };
const E = { low: 0.3, midMid: 0.2, midHigh: 0.35, high: 0.15 };
const I = { low: 0.1, midMid: 0.15, midHigh: 0.3, high: 0.45 };
const LOUD = 0.2;

/** Stub tap: the runtime only needs start/stop/prepare/release. */
function createFakeTap(): LipSyncTap & {
  listener: ((frame: { rms: number; bands: typeof AA | null; t: number }) => void) | null;
  prepared: Array<{ base64: string; mimeType?: string }>;
  releases: number;
  starts: number;
  stops: number;
} {
  const tap = {
    listener: null as ((frame: { rms: number; bands: typeof AA | null; t: number }) => void) | null,
    prepared: [] as Array<{ base64: string; mimeType?: string }>,
    releases: 0,
    starts: 0,
    stops: 0,
    prepare(base64: string, mimeType?: string) {
      tap.prepared.push({ base64, mimeType });
      return true;
    },
    start(listener: (frame: { rms: number; bands: typeof AA | null; t: number }) => void) {
      tap.starts += 1;
      tap.listener = listener;
      return true;
    },
    stop() {
      tap.stops += 1;
      tap.listener = null;
    },
    release() {
      tap.releases += 1;
      tap.prepared = [];
    },
  };
  return tap;
}

function harness(overrides: Partial<Parameters<typeof createLipSyncRuntime>[0]> = {}) {
  const tap = createFakeTap();
  const events: Array<{ event: StageEvent; entityId: string | null }> = [];
  const observed: Array<{ active: boolean; viseme: string; amplitude: number; t: number }> = [];
  const runtime = createLipSyncRuntime({
    tap,
    dispatch: (event, entityId) => events.push({ event, entityId }),
    observe: speaking => observed.push(speaking),
    now: () => 1000,
    ...overrides,
  });
  return {
    runtime,
    tap,
    events,
    observed,
    emit: (frame: { rms: number; bands: typeof AA | null; t: number }) => tap.listener?.(frame),
    visemes: () => events.map(entry => entry.event).filter(event => event.type === LIP_SYNC_EVENTS.VISEME),
    playback: () => events.map(entry => entry.event).filter(event => event.type === LIP_SYNC_EVENTS.PLAYBACK),
  };
}

// ── event names + builders ─────────────────────────────────────────────────

describe('event contract', () => {
  it('dispatches the vendored stage-local names, not the plan shorthand', () => {
    expect(LIP_SYNC_EVENTS.VISEME).toBe('host/viseme');
    expect(LIP_SYNC_EVENTS.PLAYBACK).toBe('host/playback');
    expect(LIP_SYNC_EVENTS.VISEME).toBe(STAGE_LOCAL_EVENT_TYPE.HOST_VISEME);
    expect(LIP_SYNC_EVENTS.PLAYBACK).toBe(STAGE_LOCAL_EVENT_TYPE.HOST_PLAYBACK);
  });

  it('clamps amplitude and only carries a real duration', () => {
    expect(visemeEvent('aa', 2, 5)).toEqual({
      type: 'host/viseme',
      payload: { viseme: 'aa', amplitude: 1 },
      t: 5,
    });
    expect(visemeEvent(null, -1, 5).payload).toEqual({ viseme: null, amplitude: 0 });
    expect(playbackEvent(true, 0, 7)).toEqual({
      type: 'host/playback',
      payload: { active: true },
      t: 7,
    });
    expect(playbackEvent(true, 1500, 7).payload).toEqual({ active: true, duration_ms: 1500 });
  });

  it('keeps the desktop amplitude/envelope defaults', () => {
    expect(LIP_SYNC_DEFAULTS).toEqual({
      noiseFloor: 0.01,
      gain: 5,
      attackMs: 40,
      releaseMs: 120,
      floor: 0,
      frameIntervalMs: 16,
    });
    expect(Object.isFrozen(LIP_SYNC_DEFAULTS)).toBe(true);
  });
});

// ── transitions vs amplitude ───────────────────────────────────────────────

describe('runtime transitions', () => {
  it('only confirmed viseme CHANGES dispatch, and the envelope is fed every frame', () => {
    const { runtime, visemes, observed, emit } = harness();
    runtime.setRole(true);
    expect(runtime.begin({ at: 1000, durationMs: 2000 })).toBe(true);

    emit({ rms: LOUD, bands: AA, t: 1016 });
    expect(visemes().length).toBe(0); // hysteresis: first frame is a candidate
    emit({ rms: LOUD, bands: AA, t: 1032 });
    expect(visemes().length).toBe(1);
    expect(visemes()[0].payload.viseme).toBe('aa');

    for (let i = 0; i < 20; i += 1) emit({ rms: LOUD, bands: AA, t: 1048 + i * 16 });
    expect(visemes().length).toBe(1);

    emit({ rms: LOUD, bands: O, t: 1400 });
    emit({ rms: LOUD, bands: O, t: 1416 });
    expect(visemes().length).toBe(2);
    expect(visemes()[1].payload.viseme).toBe('O');

    const frames = observed.slice(1);
    expect(frames.every(entry => entry.active === true)).toBe(true);
    expect(frames.every(entry => entry.amplitude <= 1)).toBe(true);
    expect(frames[0].amplitude).toBeGreaterThan(0);
  });

  it('ignores frames while no speaking window is open', () => {
    const { runtime, events, observed, emit } = harness();
    expect(runtime.handleFrame({ rms: LOUD, bands: AA, t: 1016 })).toBeNull();
    expect(emit({ rms: LOUD, bands: AA, t: 1032 })).toBeUndefined();
    expect(events.length).toBe(0);
    expect(observed.length).toBe(0);
  });

  it('classifier vectors: the vendored table drives the dispatched visemes', () => {
    const { runtime, visemes, emit } = harness();
    runtime.setRole(true);
    runtime.begin({ at: 0, entityId: 'ent-1' });

    const vectors: Array<[string, number, typeof AA]> = [
      ['aa', LOUD, AA],
      ['O', LOUD, O],
      ['U', LOUD, U],
      ['E', LOUD, E],
      ['I', LOUD, I],
      // Quiet frames split on where the energy sits (consonants).
      ['MB', 0.05, { low: 0.1, midMid: 0.6, midHigh: 0.2, high: 0.1 }],
      ['FV', 0.05, { low: 0.05, midMid: 0.2, midHigh: 0.5, high: 0.25 }],
      ['sil', 0.001, { low: 1, midMid: 1, midHigh: 1, high: 1 }],
    ];

    let t = 0;
    for (const [expected, rms, bands] of vectors) {
      for (let i = 0; i < 3; i += 1) {
        t += 33;
        emit({ rms, bands, t });
      }
      const last = visemes().at(-1);
      expect(last?.payload.viseme).toBe(expected);
    }
  });
});

// ── speaking window / stuck mouths ─────────────────────────────────────────

describe('speaking window and stuck-mouth guards', () => {
  it('opening is idempotent and announces host/playback + an initial sil feed', () => {
    const { runtime, playback, observed } = harness();
    runtime.setRole(true);
    expect(runtime.begin({ at: 1000, durationMs: 2500, entityId: 'ent-1' })).toBe(true);
    expect(playback()).toEqual([
      { type: 'host/playback', payload: { active: true, duration_ms: 2500 }, t: 1000 },
    ]);
    expect(observed[0]).toEqual({ active: true, viseme: 'sil', amplitude: 0, t: 1000 });

    expect(runtime.begin({ at: 1250, durationMs: 2500 })).toBe(false);
    expect(playback().length).toBe(1);
  });

  it('never opens for a non-driving source (own recording / preview)', () => {
    const { runtime, playback } = harness();
    expect(runtime.begin({ at: 1000 })).toBe(false);
    expect(runtime.setPlayback(true, { at: 1000, drivesAvatar: false })).toBe(false);
    expect(runtime.setPlayback(true, { at: 1000, drivesAvatar: true, entityId: 'e1' })).toBe(true);
    expect(playback().length).toBe(1);

    // An own recording must also CLOSE an open window.
    expect(runtime.setPlayback(true, { at: 1100, drivesAvatar: false })).toBe(false);
    expect(playback().at(-1)?.payload).toEqual({ active: false });
  });

  it('every stuck-mouth exit closes the mouth and ignores late frames', () => {
    for (const reason of ['paused', 'ended', 'error', 'stopped'] as const) {
      const { runtime, visemes, playback, emit, observed } = harness();
      runtime.setRole(true);
      runtime.begin({ at: 1000 });
      emit({ rms: LOUD, bands: AA, t: 1016 });
      emit({ rms: LOUD, bands: AA, t: 1032 });
      expect(runtime.getState().viseme).toBe('aa');

      expect(runtime.setPlayback(false, { at: 1100, reason })).toBe(true);
      expect(runtime.getState()).toEqual({ active: false, viseme: 'sil', amplitude: 0 });
      expect(visemes().at(-1)?.payload.viseme).toBe('sil');
      expect(playback().at(-1)?.payload).toEqual({ active: false });
      expect(observed.at(-1)).toEqual({ active: false, viseme: 'sil', amplitude: 0, t: 1100 });

      // Idempotent, and a late frame cannot resurrect the mouth.
      expect(runtime.end({ at: 1200 })).toBe(false);
      expect(emit({ rms: LOUD, bands: AA, t: 1216 })).toBeUndefined();
    }
  });
});

// ── AudioPlayer event routing ──────────────────────────────────────────────

describe('applyPlaybackEvent — drivesAvatar role', () => {
  it('primes the tap only for entity TTS and releases for anything else', () => {
    const { runtime, tap } = harness();
    const loaded: AudioPlaybackEvent = {
      kind: 'loaded',
      playing: false,
      reason: 'loaded',
      messageId: 'm1',
      entityId: 'e1',
      drivesAvatar: true,
      durationSeconds: 2,
      at: 0,
      base64: 'QUJD',
      mimeType: 'audio/wav',
    };
    expect(applyPlaybackEvent(runtime, loaded)).toBe(true);
    expect(tap.prepared).toEqual([{ base64: 'QUJD', mimeType: 'audio/wav' }]);

    const userRecording: AudioPlaybackEvent = {
      ...loaded,
      drivesAvatar: false,
      messageId: 'm2',
    };
    expect(applyPlaybackEvent(runtime, userRecording)).toBe(false);
    expect(tap.releases).toBe(1);

    // A playing event cannot open the mouth after the role said no.
    expect(
      applyPlaybackEvent(runtime, {
        ...userRecording,
        kind: 'state',
        playing: true,
        reason: 'playing',
      }),
    ).toBe(false);
    expect(runtime.isActive()).toBe(false);
  });

  it('opens for the entity and closes on end/error/interruption', () => {
    const { runtime, events } = harness();
    const base: AudioPlaybackEvent = {
      kind: 'state',
      playing: true,
      reason: 'playing',
      messageId: 'm1',
      entityId: 'e1',
      drivesAvatar: true,
      durationSeconds: 3,
      at: 100,
    };
    expect(applyPlaybackEvent(runtime, base)).toBe(true);
    expect(events[0].entityId).toBe('e1');

    for (const event of [
      { ...base, playing: false, reason: 'paused' as const, at: 200 },
      { ...base, playing: false, reason: 'error' as const, at: 300 },
      { ...base, playing: false, reason: 'ended' as const, at: 400 },
      { ...base, playing: false, reason: 'stopped' as const, at: 500 },
    ]) {
      // Re-open for each exit so every path is exercised.
      applyPlaybackEvent(runtime, { ...base, at: event.at });
      expect(applyPlaybackEvent(runtime, event)).toBe(true);
      expect(runtime.isActive()).toBe(false);
    }
  });
});

// ── shared wiring: store dispatch, entity targeting, seeding ───────────────

function fakePlayerSource() {
  const listeners = new Set<(event: AudioPlaybackEvent) => void>();
  let loaded: AudioPlaybackLoaded | null = null;
  return {
    source: {
      subscribePlayback(listener: (event: AudioPlaybackEvent) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getLoadedAudio: () => loaded,
    },
    emit(event: AudioPlaybackEvent) {
      for (const listener of [...listeners]) listener(event);
    },
    setLoaded(next: AudioPlaybackLoaded | null) {
      loaded = next;
    },
    listenerCount: () => listeners.size,
  };
}

describe('shared wiring', () => {
  beforeEach(() => {
    resetLipSync();
    resetAvatarStageStore();
  });

  afterEach(() => {
    resetLipSync();
    resetAvatarStageStore();
  });

  it('binds once and routes only the driving entity\'s events to its stage', () => {
    const player = fakePlayerSource();
    bindAudioPlayer(player.source);
    bindAudioPlayer(player.source); // second bind is a no-op
    expect(player.listenerCount()).toBe(1);

    const dispatched: StageEvent[] = [];
    avatarStageActions.registerStageHandle('e1', {
      dispatch: (event: StageEvent) => dispatched.push(event),
      snapshot: () => ({}) as any,
      destroy: () => {},
    });
    avatarStageActions.registerStageHandle('e2', {
      dispatch: (event: StageEvent) => dispatched.push(event),
      snapshot: () => ({}) as any,
      destroy: () => {},
    });
    registerLipSyncStage('e1');
    registerLipSyncStage('e2');

    player.emit({
      kind: 'state',
      playing: true,
      reason: 'playing',
      messageId: 'm1',
      entityId: 'e1',
      drivesAvatar: true,
      durationSeconds: 2,
      at: 100,
    });
    expect(dispatched.map(event => event.type)).toEqual(['host/playback']);

    const speaking = avatarStageActions.getState().speakingByEntity;
    expect(speaking.e1.active).toBe(true);
    expect(speaking.e2).toBeUndefined();
    // The stage's telemetry must not overwrite the envelope while lip sync is
    // driving; another entity's stage is untouched.
    expect(isLipSyncDriving('e1')).toBe(true);
    expect(isLipSyncDriving('e2')).toBe(false);

    player.emit({
      kind: 'state',
      playing: false,
      reason: 'ended',
      messageId: 'm1',
      entityId: 'e1',
      drivesAvatar: true,
      durationSeconds: 2,
      at: 200,
    });
    expect(dispatched.map(event => event.type)).toEqual(['host/playback', 'host/playback']);
    expect(avatarStageActions.getState().speakingByEntity.e1.active).toBe(false);
  });

  it('does not fall back to another stage when the speaker has no mounted stage', () => {
    const player = fakePlayerSource();
    bindAudioPlayer(player.source);

    const dispatched: StageEvent[] = [];
    avatarStageActions.registerStageHandle('char-entity', {
      dispatch: (event: StageEvent) => dispatched.push(event),
      snapshot: () => ({}) as any,
      destroy: () => {},
    });
    registerLipSyncStage('char-entity');

    player.emit({
      kind: 'state',
      playing: true,
      reason: 'playing',
      messageId: 'm-unmounted',
      entityId: 'other-char-entity',
      drivesAvatar: true,
      durationSeconds: 2,
      at: 100,
    });
    expect(dispatched).toEqual([]);
    expect(avatarStageActions.getState().speakingByEntity).toEqual({});
    expect(isLipSyncDriving('char-entity')).toBe(false);

    player.emit({
      kind: 'state',
      playing: false,
      reason: 'ended',
      messageId: 'm-unmounted',
      entityId: 'other-char-entity',
      drivesAvatar: true,
      durationSeconds: 2,
      at: 200,
    });
    expect(dispatched).toEqual([]);
    expect(getLipSyncRuntime().isActive()).toBe(false);
  });

  it('primes a binding made mid-utterance from the player\'s loaded audio', () => {
    const player = fakePlayerSource();
    player.setLoaded({
      base64: 'QUJD',
      mimeType: 'audio/wav',
      entityId: 'e1',
      drivesAvatar: true,
    });
    const runtime = bindAudioPlayer(player.source);
    expect(runtime?.isActive()).toBe(false);
    // The loaded role is remembered: a late `playing` event starts the window.
    player.emit({
      kind: 'state',
      playing: true,
      reason: 'playing',
      messageId: 'm1',
      entityId: 'e1',
      drivesAvatar: true,
      durationSeconds: 2,
      at: 100,
    });
    expect(runtime?.isActive()).toBe(true);
  });

  it('seeds a stage that mounts mid-utterance and clears it on teardown', () => {
    const player = fakePlayerSource();
    bindAudioPlayer(player.source);
    getLipSyncRuntime().setRole(true);
    getLipSyncRuntime().begin({ at: 100, entityId: 'e1' });

    registerLipSyncStage('e1');
    expect(avatarStageActions.getState().speakingByEntity.e1.active).toBe(true);

    resetLipSync();
    // reset() clears the window through the store feed before unregistering.
    expect(avatarStageActions.getState().speakingByEntity.e1?.active).not.toBe(true);
  });
});

// ── bridge cadence (≤60 Hz, latest-wins) ───────────────────────────────────

describe('bridge cadence', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('batches transitions + playback into one envelope per channel per 60 Hz tick', () => {
    jest.useFakeTimers();
    let clock = 1000;
    const posted: string[] = [];
    const timers: BridgeTimers = {
      set: (callback, ms) => setTimeout(callback, ms),
      clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
    };
    const bridge = createStageBridge({
      post: encoded => posted.push(encoded),
      now: () => clock,
      timers,
    });
    const { runtime, emit } = harness({
      dispatch: event => bridge.sendEvent(event),
      now: () => clock,
    });
    runtime.setRole(true);
    runtime.begin({ at: clock, entityId: 'e1' });

    // Two real transitions inside one 16 ms window: latest-wins per channel.
    emit({ rms: LOUD, bands: AA, t: clock + 2 });
    emit({ rms: LOUD, bands: AA, t: clock + 4 }); // confirms aa
    emit({ rms: LOUD, bands: O, t: clock + 6 });
    emit({ rms: LOUD, bands: O, t: clock + 8 }); // confirms O in the same window

    expect(bridge.pendingCount()).toBe(2); // viseme + playback (control clock bypasses)
    expect(bridge.flush({ force: true })).toBe(2);
    expect(posted.length).toBe(2);

    const decoded = posted.map(raw => decodeEnvelope(raw));
    const viseme = decoded.find(
      entry => entry.ok && entry.envelope.type === 'stage/event'
        && (entry.envelope as any).event.type === 'host/viseme',
    );
    expect(viseme?.ok).toBe(true);
    const visemePayload = (viseme as any).envelope.event.payload;
    expect(visemePayload.viseme).toBe('O');
    expect(visemePayload.amplitude).toBeGreaterThan(0);

    // A second flush inside 16 ms is throttled (≤60 Hz).
    emit({ rms: LOUD, bands: U, t: clock + 10 });
    emit({ rms: LOUD, bands: U, t: clock + 12 });
    clock += 5;
    expect(bridge.flush()).toBe(0);
    expect(posted.length).toBe(2);

    clock += 20;
    expect(bridge.flush()).toBeGreaterThanOrEqual(1);
    const late = decodeEnvelope(posted[posted.length - 1]);
    expect(late.ok).toBe(true);
    expect((late as any).envelope.event.payload.viseme).toBe('U');

    bridge.dispose();
  });
});
