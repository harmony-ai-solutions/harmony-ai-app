/**
 * Host-side stage bridge (avatar feature 5-1, protocol 2-1).
 *
 * What this suite pins:
 *
 *   1. **Codec symmetry** — the host encodes envelopes the shared package's
 *      `decodeEnvelope` accepts, and decodes the package's `encodeEnvelope`
 *      output. The app never re-implements the wire format, so these vectors
 *      ARE the package's behaviour.
 *   2. **Clock offset math** — `hostClockHandshake(t)` + the stage-side
 *      `createHostClock` gives `offset = hostNow - stageNow` (and answers a
 *      stage query with `replyTo`), which is the shared clock contract.
 *   3. **Batching** — ≤60 Hz flushes, latest-wins on pose channels, viseme
 *      coalescing by window peak, FIFO ordering on the state/lifecycle channel,
 *      and the handshake bypassing the queue.
 *   4. **Malformed frames** — never throw, always a warning.
 */

import {
  BRIDGE_ENVELOPE_VERSION,
  BRIDGE_MESSAGE_TYPE,
  createHostClock,
  decodeEnvelope,
  encodeEnvelope,
  hostClockHandshake,
  type BridgeEnvelope,
  type StageEvent,
} from '@soulbitsai/avatar-stage';

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import {
  createStageBridge,
  injectScriptForEnvelope,
  type BridgeTimers,
  type StageBridge,
} from '../stageBridge';
import { parseAvatarEngineEvent } from '../avatarStageEvents';

// ── Test harness ────────────────────────────────────────────────────────────

interface Harness {
  bridge: StageBridge;
  posted: string[];
  decoded: BridgeEnvelope[];
  timersRun: Array<{ callback: () => void; ms: number }>;
  clock: { now: number };
  warnings: string[];
  flushAll(): void;
}

function makeHarness(options: { minIntervalMs?: number; now?: number } = {}): Harness {
  const posted: string[] = [];
  const decoded: BridgeEnvelope[] = [];
  const warnings: string[] = [];
  const timersRun: Array<{ callback: () => void; ms: number }> = [];
  const clock = { now: options.now ?? 1_000_000 };
  const timers: BridgeTimers = {
    set: callback => {
      const handle = { callback };
      timersRun.push({ callback, ms: options.minIntervalMs ?? 1000 / 60 });
      return handle;
    },
    clear: () => {
      /* no-op: flushes only run when the test drains them */
    },
  };
  const bridge = createStageBridge({
    post: encoded => {
      posted.push(encoded);
      const result = decodeEnvelope(encoded);
      if (result.ok) decoded.push(result.envelope);
    },
    now: () => clock.now,
    minIntervalMs: options.minIntervalMs ?? 1000 / 60,
    timers,
    onWarning: message => warnings.push(message),
  });
  return {
    bridge,
    posted,
    decoded,
    timersRun,
    clock,
    warnings,
    flushAll: () => {
      // Drain every scheduled timer once (the timer is the ≤60 Hz rate limiter).
      while (timersRun.length > 0) {
        const next = timersRun.shift()!;
        clock.now += next.ms;
        next.callback();
      }
    },
  };
}

const expressionEvent: StageEvent = {
  type: 'AI_EXPRESSION_UPDATE',
  payload: { emotional_state: 'calm', facial_expression: 'soft_smile', expression_key: 'joy' },
};

const visemeEvent = (viseme: string, amplitude: number): StageEvent => ({
  type: 'host/viseme',
  payload: { viseme, amplitude },
});

// ── Codec symmetry ──────────────────────────────────────────────────────────

describe('bridge codec symmetry (vs the vendored package)', () => {
  it('the host encode is accepted by the package decoder and round-trips', () => {
    const harness = makeHarness();
    harness.bridge.sendEvent(expressionEvent);
    harness.flushAll();

    expect(harness.posted).toHaveLength(1);
    const decoded = decodeEnvelope(harness.posted[0]);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error(decoded.error);
    expect(decoded.envelope).toMatchObject({
      v: BRIDGE_ENVELOPE_VERSION,
      type: BRIDGE_MESSAGE_TYPE.STAGE_EVENT,
      event: expressionEvent,
    });
    // Envelope `t` is host-clock ms and the event payload keeps snake_case.
    expect(typeof decoded.envelope.t).toBe('number');
    const event = (decoded.envelope as { event: StageEvent }).event;
    expect(Object.keys(event.payload as object)).toContain('emotional_state');
  });

  it('the host decodes the package-encoded stage/ready handshake', () => {
    const onReady = jest.fn();
    const post = jest.fn();
    const bridge = createStageBridge({
      post,
      now: () => 42,
      timers: { set: () => ({}), clear: () => {} },
      onReady,
    });
    const raw = encodeEnvelope({
      v: BRIDGE_ENVELOPE_VERSION,
      type: BRIDGE_MESSAGE_TYPE.STAGE_READY,
      variant: 'sheet',
      manifestId: 'avap-1',
      transitionMs: 200,
    });
    const result = bridge.handleMessage(raw);
    expect(result.ok).toBe(true);
    expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ variant: 'sheet' }));
    // Ready also triggers the shared-clock handshake on the wire.
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('a stage/ready frame answers with the host clock handshake', () => {
    const decoded: BridgeEnvelope[] = [];
    const bridge = createStageBridge({
      post: encoded => {
        const result = decodeEnvelope(encoded);
        if (result.ok) decoded.push(result.envelope);
      },
      now: () => 5_000,
      timers: { set: () => ({}), clear: () => {} },
    });
    bridge.handleMessage(
      JSON.stringify({
        v: 1,
        type: BRIDGE_MESSAGE_TYPE.STAGE_READY,
        variant: 'sheet',
        manifestId: null,
        transitionMs: 200,
      }),
    );
    expect(decoded).toHaveLength(1);
    expect(decoded[0]).toMatchObject({ v: 1, type: BRIDGE_MESSAGE_TYPE.HOST_CLOCK, t: 5_000 });
  });
});

// ── Shared clock ────────────────────────────────────────────────────────────

describe('shared clock offset math', () => {
  it('offset = hostNow - stageNow (the plan formula)', () => {
    const stageClock = createHostClock({ now: () => 900 });
    const offset = stageClock.apply(hostClockHandshake(1_000));
    expect(offset).toBe(100);
    expect(stageClock.synced).toBe(true);
    expect(stageClock.toHostClock(1_000)).toBe(1_100);
    expect(stageClock.toStageClock(1_100)).toBe(1_000);
  });

  it('a measured round trip is compensated by half', () => {
    const stageClock = createHostClock({ now: () => 1_000 });
    const envelope = { ...hostClockHandshake(2_000), roundTripMs: 40 };
    expect(stageClock.apply(envelope)).toBe(1_020);
  });

  it('a stage query is answered with the host reading and the requestId echoed', () => {
    const decoded: BridgeEnvelope[] = [];
    const bridge = createStageBridge({
      post: encoded => {
        const result = decodeEnvelope(encoded);
        if (result.ok) decoded.push(result.envelope);
      },
      now: () => 7_777,
      timers: { set: () => ({}), clear: () => {} },
    });
    bridge.handleMessage(
      JSON.stringify({ v: 1, type: BRIDGE_MESSAGE_TYPE.HOST_CLOCK, requestId: 'boot' }),
    );
    expect(decoded).toEqual([
      { v: 1, type: BRIDGE_MESSAGE_TYPE.HOST_CLOCK, t: 7_777, replyTo: 'boot' },
    ]);
  });

  it('an applied stage→host clock reading is surfaced without a reply', () => {
    const onClock = jest.fn();
    const post = jest.fn();
    const bridge = createStageBridge({
      post,
      now: () => 10,
      timers: { set: () => ({}), clear: () => {} },
      onClock,
    });
    bridge.handleMessage(JSON.stringify({ v: 1, type: BRIDGE_MESSAGE_TYPE.HOST_CLOCK, t: 99 }));
    expect(onClock).toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
});

// ── Batching / coalescing ───────────────────────────────────────────────────

describe('batching (≤60 Hz, latest-wins, viseme coalescing)', () => {
  it('queues without posting until the timer fires', () => {
    const harness = makeHarness();
    harness.bridge.sendEvent(expressionEvent);
    expect(harness.posted).toHaveLength(0);
    expect(harness.bridge.pendingCount()).toBe(1);
    expect(harness.bridge.isScheduled()).toBe(true);
    harness.flushAll();
    expect(harness.posted).toHaveLength(1);
  });

  it('keeps one envelope per channel — latest wins', () => {
    const harness = makeHarness();
    harness.bridge.sendEvent(expressionEvent);
    harness.bridge.sendEvent({ ...expressionEvent, payload: { ...expressionEvent.payload, expression_key: 'anger' } });
    expect(harness.bridge.pendingCount()).toBe(1);
    harness.flushAll();
    expect(harness.posted).toHaveLength(1);
    const event = (harness.decoded[0] as { event: StageEvent }).event;
    expect((event.payload as { expression_key: string }).expression_key).toBe('anger');
    expect(harness.bridge.stats().coalesced).toBe(1);
  });

  it('coalesces visemes into one envelope carrying the window peak amplitude', () => {
    const harness = makeHarness();
    harness.bridge.sendEvent(visemeEvent('aa', 0.2));
    harness.bridge.sendEvent(visemeEvent('oh', 0.8));
    harness.bridge.sendEvent(visemeEvent('ee', 0.4));
    harness.flushAll();
    expect(harness.posted).toHaveLength(1);
    const event = (harness.decoded[0] as { event: StageEvent }).event;
    expect(event.payload).toEqual({ viseme: 'ee', amplitude: 0.8 });
  });

  it('separate channels flush in control-first order within one window', () => {
    const harness = makeHarness();
    harness.bridge.sendEvent(expressionEvent);
    harness.bridge.sendEvent({ type: 'APPEARANCE_UPDATE', payload: { entity_id: 'e', appearance_id: 'a' } });
    harness.bridge.sendEvent({ type: 'TYPING_INDICATOR', payload: { entity_id: 'e', is_typing: true } });
    expect(harness.bridge.pendingCount()).toBe(3);
    harness.flushAll();
    expect(harness.posted).toHaveLength(3);
    const eventTypes = harness.decoded.map(e => (e as { event: StageEvent }).event.type);
    // expression → appearance → state (CHANNEL_ORDER)
    expect(eventTypes).toEqual(['AI_EXPRESSION_UPDATE', 'APPEARANCE_UPDATE', 'TYPING_INDICATOR']);
  });

  it('the clock handshake bypasses the queue (never coalesced away)', () => {
    const harness = makeHarness();
    harness.bridge.sendEvent(expressionEvent);
    harness.bridge.sendClockHandshake();
    // Handshake is posted immediately, the expression stays queued.
    expect(harness.posted).toHaveLength(1);
    expect(harness.decoded[0].type).toBe(BRIDGE_MESSAGE_TYPE.HOST_CLOCK);
    expect(harness.bridge.pendingCount()).toBe(1);
  });

  it('dispose drops the queue and ignores later sends', () => {
    const harness = makeHarness();
    harness.bridge.sendEvent(expressionEvent);
    harness.bridge.dispose();
    expect(harness.bridge.pendingCount()).toBe(0);
    expect(harness.bridge.sendEvent(expressionEvent)).toBe(false);
    harness.flushAll();
    expect(harness.posted).toHaveLength(0);
  });
});

// ── Desktop-parity activity / mouth event channels ─────────────────────────

describe('activity and mouth channels (map → codec → batcher)', () => {
  const samples: Array<[string, Record<string, unknown>]> = [
    [
      'ENTITY_UTTERANCE',
      {
        entity_id: 'ent-1',
        message_id: 'm-1',
        type: 'UTTERANCE_VERBAL',
        content: 'hello',
        audio: '',
        audio_file: '',
        audio_type: '',
        audio_duration: 2.5,
      },
    ],
    [
      'ENTITY_UTTERANCE_EDIT',
      { entity_id: 'ent-1', message_id: 'm-1', type: 'UTTERANCE_VERBAL', content: 'edited' },
    ],
    ['STT_SPEECH_STARTED', {}],
    ['STT_SPEECH_STOPPED', {}],
    ['STT_START_LISTEN', {}],
    ['STT_STOP_LISTEN', {}],
    ['TYPING_INDICATOR', { entity_id: 'ent-1', is_typing: true }],
    ['host/viseme', { entity_id: 'ent-1', viseme: 'aa', amplitude: 0.8 }],
    ['host/playback', { active: false }],
  ];

  it.each(samples)('round-trips %s through the package codec and the batcher', (type, payload) => {
    const plan = parseAvatarEngineEvent(type, payload, 1000);
    expect(plan?.kind).toBe('stage-event');
    if (plan?.kind !== 'stage-event') throw new Error('not a stage event');

    const harness = makeHarness();
    expect(harness.bridge.sendEvent(plan.stageEvent)).toBe(true);
    // Queued, not posted: the batcher owns the ≤60 Hz flush.
    expect(harness.bridge.pendingCount()).toBe(1);
    expect(harness.posted).toHaveLength(0);
    harness.flushAll();
    expect(harness.posted).toHaveLength(1);
    expect(harness.decoded).toHaveLength(1);

    const envelope = harness.decoded[0] as {
      v: number;
      type: string;
      event: StageEvent;
      t: number;
    };
    expect(envelope.v).toBe(BRIDGE_ENVELOPE_VERSION);
    expect(envelope.type).toBe(BRIDGE_MESSAGE_TYPE.STAGE_EVENT);
    expect(typeof envelope.t).toBe('number');
    expect(envelope.event).toEqual(plan.stageEvent);
  });

  it('preserves repeated typing indicators in order on the state channel', () => {
    const harness = makeHarness();
    const on = parseAvatarEngineEvent('TYPING_INDICATOR', { entity_id: 'ent-1', is_typing: true }, 1);
    const off = parseAvatarEngineEvent('TYPING_INDICATOR', { entity_id: 'ent-1', is_typing: false }, 2);
    if (on?.kind !== 'stage-event' || off?.kind !== 'stage-event') throw new Error('bad map');
    harness.bridge.sendEvent(on.stageEvent);
    harness.bridge.sendEvent(off.stageEvent);
    expect(harness.bridge.pendingCount()).toBe(2);
    harness.flushAll();
    expect(harness.posted).toHaveLength(2);
    const events = harness.decoded.map(e => (e as { event: StageEvent }).event);
    expect(events).toMatchObject([
      { type: 'TYPING_INDICATOR', payload: { entity_id: 'ent-1', is_typing: true } },
      { type: 'TYPING_INDICATOR', payload: { entity_id: 'ent-1', is_typing: false } },
    ]);
  });

  it('does not drop host/playback stop when listen arrives in the same 60 Hz window', () => {
    const harness = makeHarness();
    const stop = parseAvatarEngineEvent('host/playback', { active: false }, 3000);
    const listen = parseAvatarEngineEvent('STT_SPEECH_STARTED', {}, 3000);
    if (stop?.kind !== 'stage-event' || listen?.kind !== 'stage-event') throw new Error('bad map');
    harness.bridge.sendEvent(stop.stageEvent);
    harness.bridge.sendEvent(listen.stageEvent);
    expect(harness.bridge.pendingCount()).toBe(2);
    harness.flushAll();
    const eventTypes = harness.decoded.map(e => (e as { event: StageEvent }).event.type);
    expect(eventTypes).toEqual(['host/playback', 'STT_SPEECH_STARTED']);
    expect(harness.bridge.stats().coalesced).toBe(0);
  });
});

// ── Malformed + routing ─────────────────────────────────────────────────────

describe('decode failures degrade to warnings', () => {
  it.each<[string, string]>([
    ['not json', 'malformed JSON'],
    ['{"v":2,"type":"stage/ready"}', 'unsupported envelope version'],
    ['{"v":1,"type":"nope"}', 'unknown envelope type'],
    ['{"v":1,"type":"stage/event","event":{"type":"NOPE"}}', 'no known event type'],
    ['[]', 'envelope must be an object'],
  ])('rejects %s', (raw, expected) => {
    const warnings: string[] = [];
    const bridge = createStageBridge({
      post: jest.fn(),
      timers: { set: () => ({}), clear: () => {} },
      onWarning: message => warnings.push(message),
    });
    const result = bridge.handleMessage(raw);
    expect(result.ok).toBe(false);
    expect(warnings.join(' ')).toContain(expected);
  });

  it('routes stage/state telemetry to onState', () => {
    const onState = jest.fn();
    const bridge = createStageBridge({
      post: jest.fn(),
      timers: { set: () => ({}), clear: () => {} },
      onState,
    });
    const state = {
      entity_id: 'e',
      expression_key: 'neutral',
      expression_set: null,
      expression_source: null,
      stance_key: null,
      appearance_binding_id: null,
      speaking: { active: true, amplitude: 0.5, viseme: 'aa' },
      listening: false,
      thinking: false,
      last_event_at: null,
      warnings: 0,
    };
    bridge.handleMessage(JSON.stringify({ v: 1, type: BRIDGE_MESSAGE_TYPE.STAGE_STATE, state }));
    expect(onState).toHaveBeenCalledWith(state);
  });

  it('injectScriptForEnvelope embeds the JSON as a string literal (no raw interpolation)', () => {
    const encoded = '{"v":1,"type":"stage/event","event":{"type":"AI_EXPRESSION_UPDATE"}}';
    const script = injectScriptForEnvelope(encoded);
    expect(script).toBe(`window.__avatarStageReceive(${JSON.stringify(encoded)});true;`);
    // The JSON is a quoted JS string, so injected `</script>`-style payloads
    // cannot break out of the script tag.
    const hostile = injectScriptForEnvelope('{"x":"</script><script>alert(1)</script>"}');
    expect(hostile).toContain('\\"');
    expect(hostile.indexOf('</script>')).toBe(-1);
  });
});
