/**
 * Host side of the RN ↔ WebView stage bridge (avatar feature 5-1, protocol 2-1).
 *
 * The envelope codec, the ≤60 Hz batcher and the shared clock are the **shared
 * package's** (`@soulbitsai/avatar-stage`, pure TS/JS with no DOM dependency),
 * so the app never re-implements the wire format — this module only adds what a
 * React Native host must own:
 *
 *   - `injectJavaScript` delivery of encoded envelopes (the WebView receives
 *     them through `window.__avatarStageReceive(<json>)`);
 *   - a queued flush driven by a timer (≤60 Hz; pose channels keep one envelope
 *     latest-wins, visemes coalesce by window peak, and the state/lifecycle
 *     channel preserves every event in FIFO order);
 *   - `onMessage` decoding with the package's `decodeEnvelope` (never throws —
 *     malformed frames degrade to a warning);
 *   - the clock handshake on `stage/ready` (host reading `t` + `replyTo`).
 *
 * Envelope invariants (2-1): `v: 1`; engine payload tags stay snake_case;
 * envelope fields are camelCase; `t` is host-clock ms.
 *
 * The bridge is injectable (post/now/timers) so the jest suite drives it with
 * no WebView.
 */

import {
  BRIDGE_ENVELOPE_VERSION,
  BRIDGE_MESSAGE_TYPE,
  DEFAULT_BRIDGE_INTERVAL_MS,
  createBridgeBatcher,
  decodeEnvelope,
  encodeEnvelope,
  hostClockHandshake,
  type BridgeBatcher,
  type BridgeBatcherStats,
  type BridgeEnvelope,
  type DecodeResult,
  type HostClockEnvelope,
  type StageEvent,
  type StageEventEnvelope,
  type StageReadyEnvelope,
  type StageStateEnvelope,
  type WireStageState,
} from '@soulbitsai/avatar-stage';

/** Timer surface the bridge needs (injectable for deterministic tests). */
export interface BridgeTimers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

/** Default timers: `setTimeout` / `clearTimeout`. */
export const defaultBridgeTimers: BridgeTimers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface StageBridgeOptions {
  /** Deliver one encoded envelope to the WebView (host wraps in injectJavaScript). */
  post: (encoded: string) => void;
  /** Host clock (defaults to `Date.now`). */
  now?: () => number;
  /** Minimum gap between flushes. Default `1000/60` (≤60 Hz). */
  minIntervalMs?: number;
  /** Timer implementation (tests). */
  timers?: BridgeTimers;
  /** `stage/state` telemetry from the stage. */
  onState?: (state: WireStageState) => void;
  /** `stage/ready` — adapter mounted + first frame rendered. */
  onReady?: (envelope: StageReadyEnvelope) => void;
  /** `host/clock` traffic (handshake applied or query answered). */
  onClock?: (envelope: HostClockEnvelope) => void;
  /** Stage → host events (never expected today; kept for completeness). */
  onEvent?: (event: StageEvent) => void;
  /** Malformed / unknown frames (log-and-drop). */
  onWarning?: (message: string) => void;
}

/** The host bridge handle. */
export interface StageBridge {
  /** Decode + route one frame from `onMessage`. */
  handleMessage(raw: string | unknown): DecodeResult;
  /** Queue one stage event (latest-wins per channel, flushed ≤60 Hz). */
  sendEvent(event: StageEvent): boolean;
  /** Queue an already-built envelope (clock / control). */
  sendEnvelope(envelope: BridgeEnvelope): boolean;
  /** Send the shared-clock handshake (host reading). */
  sendClockHandshake(replyTo?: string): void;
  /** Flush the pending envelopes now. Returns how many were posted. */
  flush(options?: { force?: boolean }): number;
  /** Batcher statistics (`enqueued`/`flushed`/`coalesced`/`dropped`). */
  stats(): BridgeBatcherStats;
  /** Pending envelope count (all channels). */
  pendingCount(): number;
  /** Is a flush scheduled? */
  isScheduled(): boolean;
  /** Drop the pending queue, cancel the timer, ignore later sends. */
  dispose(): void;
}

/**
 * Create the host-side bridge. Nothing is sent until an event/envelope is
 * queued; the first queue schedules one timer at `minIntervalMs`, and every
 * flush posts the batcher's coalesced output in channel order.
 */
export function createStageBridge(options: StageBridgeOptions): StageBridge {
  const clock = options.now ?? (() => Date.now());
  const timers = options.timers ?? defaultBridgeTimers;
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_BRIDGE_INTERVAL_MS;
  const batcher: BridgeBatcher = createBridgeBatcher({
    minIntervalMs,
    now: clock,
    onDrop: () => options.onWarning?.('bridge flush budget exceeded; envelope dropped'),
  });

  let timer: unknown = null;
  let disposed = false;

  const post = (envelope: BridgeEnvelope): void => {
    if (disposed) return;
    try {
      options.post(encodeEnvelope(envelope));
    } catch (error) {
      options.onWarning?.(`bridge post failed: ${(error as Error)?.message ?? error}`);
    }
  };

  const schedule = (): void => {
    if (disposed || timer !== null) return;
    timer = timers.set(() => {
      timer = null;
      bridge.flush({ force: true });
    }, minIntervalMs);
  };

  const bridge: StageBridge = {
    handleMessage(raw) {
      const decoded = decodeEnvelope(raw);
      if (!decoded.ok) {
        options.onWarning?.(`bridge decode rejected: ${decoded.error}`);
        return decoded;
      }
      const envelope = decoded.envelope;
      switch (envelope.type) {
        case BRIDGE_MESSAGE_TYPE.STAGE_READY:
          options.onReady?.(envelope);
          // Shared clock: the host answers the readiness handshake with its
          // reading, so stage timestamps can be expressed in the host domain.
          bridge.sendClockHandshake();
          break;
        case BRIDGE_MESSAGE_TYPE.STAGE_STATE:
          options.onState?.((envelope as StageStateEnvelope).state);
          break;
        case BRIDGE_MESSAGE_TYPE.STAGE_EVENT:
          options.onEvent?.((envelope as StageEventEnvelope).event);
          break;
        case BRIDGE_MESSAGE_TYPE.HOST_CLOCK: {
          const clockEnvelope = envelope as HostClockEnvelope;
          if (typeof clockEnvelope.t === 'number') {
            // The stage answered our handshake. Keep the raw envelope so the
            // host can compute/debug offsets (`t - now()` is the round trip).
            options.onClock?.(clockEnvelope);
          } else {
            // Stage → host query: reply with the host reading, echoing requestId.
            const reply = hostClockHandshake(clock(), clockEnvelope.requestId);
            options.onClock?.(reply);
            post(reply);
          }
          break;
        }
        default:
          options.onWarning?.(`bridge envelope not routed: ${(envelope as BridgeEnvelope).type}`);
      }
      return decoded;
    },

    sendEvent(event) {
      if (disposed) return false;
      if (!event || typeof event !== 'object' || typeof event.type !== 'string') return false;
      const envelope: StageEventEnvelope = {
        v: BRIDGE_ENVELOPE_VERSION,
        type: BRIDGE_MESSAGE_TYPE.STAGE_EVENT,
        event,
        t: clock(),
      };
      batcher.enqueue(envelope);
      schedule();
      return true;
    },

    sendEnvelope(envelope) {
      if (disposed || !envelope || typeof envelope !== 'object') return false;
      batcher.enqueue(envelope);
      schedule();
      return true;
    },

    sendClockHandshake(replyTo) {
      if (disposed) return;
      const handshake = hostClockHandshake(clock(), replyTo);
      // Control channel: bypass the batcher so the handshake can never be
      // coalesced away by an expression update in the same window.
      post(handshake);
    },

    flush(flushOptions = {}) {
      const emitted = batcher.flush({ now: clock(), force: flushOptions.force === true });
      for (const envelope of emitted) post(envelope);
      // A throttled flush leaves the queue intact; keep the timer alive so a
      // manual `flush()` cannot starve the queued events.
      if (emitted.length === 0 && batcher.pendingCount() > 0 && flushOptions.force !== true) {
        schedule();
      }
      return emitted.length;
    },

    stats() {
      return batcher.stats();
    },

    pendingCount() {
      return batcher.pendingCount();
    },

    isScheduled() {
      return timer !== null;
    },

    dispose() {
      disposed = true;
      if (timer !== null) {
        timers.clear(timer);
        timer = null;
      }
      batcher.clear();
    },
  };

  return bridge;
}

/**
 * Wrap an encoded envelope into the `injectJavaScript` script that hands it to
 * the stage bootstrap. Kept here (not in the component) so the escaping rule is
 * testable: the JSON is embedded as a JS string literal, never interpolated raw.
 */
export function injectScriptForEnvelope(encoded: string): string {
  // Escaping `<` keeps the literal safe even if a host ever embeds the script
  // in an HTML document (`</script>` cannot terminate the tag early).
  const literal = JSON.stringify(encoded).replace(/</g, '\\u003c');
  return `window.__avatarStageReceive(${literal});true;`;
}
