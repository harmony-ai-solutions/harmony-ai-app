import EventEmitter from 'eventemitter3';
import DeviceInfo from 'react-native-device-info';
import { Platform } from 'react-native';
import { AppLifecycle } from 'react-native-applifecycle';
import ConnectionManager from './connection/ConnectionManager';
import { resolveEngineEventEndpoint } from './connection/engineEventEndpoint';
import { createLogger } from '../utils/logger';
import { CLOUD_HOSTS } from '../config/cloud';
import { updateConversationMessage } from '../database/repositories';
import {
  deriveScopeFromParticipants,
  deriveParticipantKey,
} from '../database/repositories';
import { getEntity } from '../database/repositories';
import { getReplyMode as getSyncedReplyMode } from '../database/repositories';
import { Interaction } from '../database/models';
import AudioPlayer from './AudioPlayer';
import { v7 as uuidv7 } from 'uuid';
import { pushTokenStore } from './notifications/PushTokenStore';
import { ChatroomPolicy } from './participantBroadcastPolicy';
import type {
  BroadcastParticipant,
  ParticipantBroadcastPolicy,
  RoutedUtterance,
} from './participantBroadcastPolicy';
import { STAGE_STATUS, avatarStageActions } from '../store/avatarStageStore';
import {
  APP_AVATAR_PLUGIN_ID,
  buildRegisterPayloads,
  parseAvatarEngineEvent,
  poseProbeStagePayload,
} from './avatar/avatarStageEvents';
import {
  buildPlaybackInterruptedSignal,
  type PlaybackInterruptionCause,
  type PlaybackInterruptionState,
} from './playbackSignals';
import type { CallInterruptionCause } from './callAudioSession';
import {
  markMessageTracked,
  markPlaybackReported,
  markPlaybackStarted,
} from './playbackTrackingStore';
import { getEntityAvatarState } from './avatar/avatarService';
import type { AvatarStateSnapshot, StageEvent } from '@soulbitsai/avatar-stage';

const log = createLogger('[EntitySessionService]');

/**
 * Track E — INIT_ENTITY ingestion-error recovery bounds. The engine rejects
 * INIT_ENTITY with an "entity not defined"-class error when the chat is opened
 * before the fire-and-forget entity sync (CreateAIScreen) has been ingested.
 * Recovery re-syncs (SyncService.syncAndWait) and re-sends INIT_ENTITY at most
 * MAX_INIT_ENTITY_RETRIES times before failing the session normally.
 */
const MAX_INIT_ENTITY_RETRIES = 2;

/**
 * 7-4e C3 — app-owned thinking wait. The engine sends nothing while it works
 * (its indicator only follows the reply), so at the send the app sets the
 * stage's `thinking` and clears it on the first of: an engine indicator, the
 * reply's utterance, a failure, or this timeout (never left stuck).
 */
const THINKING_WAIT_TIMEOUT_MS = 60_000;

interface LocalThinkingWait {
  timer: ReturnType<typeof setTimeout>;
  entityIds: string[];
}

/**
 * D-35 reconciliation timing window: a pending row is only reconciled against
 * an engine row authored at/after (pending.created_at - this skew). Absorbs
 * client/engine clock differences without matching stale identical texts.
 */
const RECONCILE_SKEW_MS = 10_000;

/**
 * Participant broadcast (design §A): loop-safety bounds.
 *
 * RELAY_ORIGIN_LRU_MAX — origin message ids already observed/relayed on this
 *   device. One entry per incoming utterance; the ring keeps a re-delivered
 *   fan-out or a duplicate relay from being forwarded twice.
 * RELAY_QUEUE_MAX — per-destination queue for utterances that arrived before
 *   that participant session finished INIT (a greeting can land ~500 ms after
 *   the character's INIT while the user's INIT is still in flight). Bounded so
 *   a permanently un-started session cannot grow memory; oldest is dropped.
 * RELAY_ACK_WAITER_MAX — relays awaiting their engine ack (SUCCESS = the POV
 *   row is persisted) to fire the post-persist UI nudge. Acks land within
 *   milliseconds of the write; the cap only guards a pathological case.
 */
const RELAY_ORIGIN_LRU_MAX = 512;
const RELAY_QUEUE_MAX = 100;
const RELAY_ACK_WAITER_MAX = 256;

/** Engine ingestion-rejection code for an entity the engine hasn't ingested yet. */
const INIT_ENTITY_INGESTION_ERROR = 'entity_not_defined';
/**
 * Engine rejection code for a DISABLED AI entity (Q8). The engine refuses to
 * INIT_ENTITY for `is_disabled && entity_type='ai'` entities (A3 — user
 * entities are valid INIT targets). App-side this is a TERMINAL state — no
 * recovery retries (an entity_disabled rejection will not resolve by
 * re-syncing), so the session fails immediately and the UI shows the honest
 * disabled-partner toast + enables navigation to the AI profile.
 */
const INIT_ENTITY_DISABLED_ERROR = 'entity_disabled';

/**
 * 4-3 (D35) — structured INIT_ENTITY ERROR `error_code` classification
 * (the field itself is added engine-side in phase 1-3; until that ships, old
 * engines send only the free-text `error` and we fall back to string equality
 * with the constants above).
 *
 * Ingestion class: the engine doesn't have the entity (yet) — recoverable by
 * re-syncing + re-sending INIT_ENTITY.
 *
 * Terminal class: `entity_disabled` (Q8, above) and `entity_exists_deleted` —
 * the engine holds a tombstone for the id. Deletion is final (no restore
 * exists), so re-syncing CANNOT resolve it; it must NOT enter the recovery
 * loop. It is grouped with the disabled class (immediate fail, generic error
 * surface) rather than getting the "may need to sync" hint, which would be
 * dishonest for a deleted entity.
 */
const INIT_ENTITY_INGESTION_ERROR_CODES: readonly string[] = ['entity_not_defined'];
const INIT_ENTITY_DISABLED_ERROR_CODES: readonly string[] = ['entity_disabled', 'entity_exists_deleted'];

/** Classification result for an INIT_ENTITY ERROR payload (4-3 / D35). */
export interface InitEntityErrorClassification {
  /** Ingestion-rejection class — recoverable via re-sync + re-send. */
  isIngestionError: boolean;
  /** Terminal class (disabled / deleted) — no recovery retries. */
  isDisabledError: boolean;
}

/**
 * Classify an INIT_ENTITY ERROR. D35: the structured `error_code` field is the
 * canonical classifier WHEN PRESENT (brittle free-text matching is the
 * fallback for old engines). Pure + exported for unit testing.
 */
export function classifyInitEntityError(
  payload: any,
  errorMessage: string,
): InitEntityErrorClassification {
  const errorCode =
    typeof payload?.error_code === 'string' && payload.error_code.length > 0
      ? payload.error_code
      : null;
  if (errorCode) {
    return {
      isIngestionError: INIT_ENTITY_INGESTION_ERROR_CODES.includes(errorCode),
      isDisabledError: INIT_ENTITY_DISABLED_ERROR_CODES.includes(errorCode),
    };
  }
  return {
    isIngestionError: errorMessage === INIT_ENTITY_INGESTION_ERROR,
    isDisabledError: errorMessage === INIT_ENTITY_DISABLED_ERROR,
  };
}

/**
 * 4-3 (D35): true when a surfaced `session:error` string denotes the
 * engine ingestion-rejection class ("the AI couldn't be found on Soulbits
 * Engine"). Consumers (ChatDetailScreen) use this to offer the sync-now hint.
 * The service surfaces the structured code as the error string when available
 * (see handleInitEntityResponse), so no free-text matching happens downstream.
 */
export function isIngestionSessionError(error: string): boolean {
  return error === INIT_ENTITY_INGESTION_ERROR;
}

/**
 * 7-12 (§5) — true when a session's WS targets a DIRECT engine (the embedded
 * loopback engine or a LAN-paired engine), as opposed to the cloud conduct
 * proxy. Only these sessions may carry `push_token` in INIT_ENTITY: the token
 * goes ONLY to the engine the app holds a direct session with (fence).
 *
 * The discriminator is the connection's `mode` (`'cloud'` for the conduct-proxy
 * path, set by this file) with a URL-prefix belt against
 * `CLOUD_HOSTS.conductProxyWs` for defence in depth.
 */
export function isEngineTargetedSession(
  connection: { mode?: string | null; url?: string | null } | null | undefined,
): boolean {
  if (!connection) return false;
  if (connection.mode === 'cloud') return false;
  const url = connection.url ?? '';
  if (url) {
    const proxy = CLOUD_HOSTS.conductProxyWs.replace(/\/+$/, '');
    if (url.startsWith(proxy)) return false;
  }
  return true;
}

// ============================================================================
// InteractionSession — replaces DualEntitySession
// ============================================================================

export interface InteractionSession {
  interactionId: string;           // Impersonated entity's interaction ID (per D-35)
  interaction: Interaction | null; // null for temp UUIDv7 until INIT_ENTITY response arrives
  participantIds: string[];        // ALL participants including ownEntityId
  ownEntityId: string;             // The impersonated entity — all messages stored from this perspective
  connections: Map<string, {       // entityId -> connection info
    connectionId: string;           // 'entity-{entityId}[-{participantKey}]'
    status: 'connecting' | 'active' | 'disconnected';
    /**
     * Engine-advertised capabilities from INIT_ENTITY SUCCESS. `'cognition'`
     * marks an AI participant that authors its own POV copy; the user persona
     * has none, so an utterance relayed onto its session is recorded by the
     * engine's Session Utterance Recorder. Empty until that response arrives.
     */
    capabilities?: string[];
  }>;
  pendingTranscriptions: Map<string, {
    messageId: string;
    interactionId: string;
    timeout: ReturnType<typeof setTimeout>;
  }>;
  // Guards a single session:started emission per InteractionSession. Without it,
  // the two participants' INIT_ENTITY SUCCESS responses race through the
  // own-entity's `await createInteraction(...)` window and BOTH re-enter the
  // all-active check after both connections are already 'active' — emitting
  // session:started twice (and double-triggering the on-start sync).
  started?: boolean;
  /**
   * Render-only greeting support (§1-10): true when the character's card has an
   * authored `first_mes` (read from the INIT_ENTITY SUCCESS payload). The
   * greeting itself is NOT fabricated here — it arrives as a normal
   * `message_type="greeting"` ConversationMessage via the message-load/sync
   * path. `undefined` until the first INIT_ENTITY SUCCESS has been processed;
   * on SUCCESS the value is ALWAYS boolean — the engine serializes the field
   * with omitempty, so a payload WITHOUT `has_first_mes` means false (no
   * authored greeting will be delivered for this chat).
   */
  hasFirstMes?: boolean;
  /**
   * O-3: per-entity copy of the INIT_ENTITY `has_first_mes` signal. INIT is
   * sent for EVERY participant (including the user persona, whose response
   * never carries the field), so the chat-level `hasFirstMes` above is only
   * ever derived from the AI partner's response — this map keeps what each
   * entity actually reported (for diagnostics/tests).
   */
  hasFirstMesByEntity?: Record<string, boolean>;
  /**
   * Reply pacing preference ('instant' | 'realistic') captured from
   * ChatPreferencesService at session start (A6). Sent in every INIT_ENTITY —
   * including partner reconnects (sendInitEntityForEntity) so a reconnect
   * never silently flips pacing.
   */
  replyMode: string;
  /**
   * Track E — INIT_ENTITY recovery bookkeeping. Number of engine-rejection
   * recoveries already performed for this session (each = re-sync + fresh
   * connection + re-sent INIT_ENTITY). Bounded by MAX_INIT_ENTITY_RETRIES;
   * once reached, the session fails with session:error like any other
   * initialization failure.
   */
  initRetryCount: number;
  /**
   * 4-3 (D36) — terminal failure marker. A failed session is RETAINED in
   * `sessions` (flagged, not deleted) so the context retry/timer machinery
   * and the UI can observe the terminal state; Retry replaces the entry
   * (startInteractionSession purges flagged entries for the same participant
   * set). `failed` is one source of truth shared by the service map and the
   * context's activeSessions (same object / clone with the marker set).
   */
  failed?: {
    /** Surfaced error (engine error string/code, transport or timeout message). */
    error: string;
    /** Epoch ms when the failure was flagged (diagnostics). */
    at: number;
  };
}

/**
 * Guided scenario inputs (§2-4) — maps 1:1 to the engine `guided` payload
 * shape for GENERATE_GREETING / START_NEW_SCENARIO. Structurally identical to
 * `ScenarioGeneratorSheet`'s `ScenarioGuidedInputs` (the screen passes it
 * through untouched).
 */
export interface GuidedScenarioInput {
  mood: string[];
  setting: string;
  relationship: string;
  timeOfDay: string;
  whoFirst: 'character' | 'user';
  premise: string;
}

/** Success result of a scenario generation dispatch. */
export interface ScenarioGenerationResult {
  greeting: string;
  interactionId: string;
}

/**
 * Success result of a `SELECT_GREETING` dispatch (contract 1.15.0 — authored
 * opening selection). Mirrors the engine's response payload (pilot record 2-2b
 * §2):
 *
 *  - `replacedInPlace: true`  → Behaviour A: the engine replaced the greeting
 *    row INSIDE the current interaction (`greetingIndex` echoes the request;
 *    `greeting === ''` for `-1`, "no opening").
 *  - `replacedInPlace: false` → Behaviour B: the engine forced a NEW
 *    interaction and seeded it; the caller must swap to `interactionId` (the
 *    service already re-keys the session) and blocking-sync.
 */
export interface SelectGreetingResult {
  /** Macro-resolved text the engine seeded (`''` for `-1`). */
  greeting: string;
  /** The interaction that now holds the opening. */
  interactionId: string;
  /** Echo of the requested index (`-1` none · `0` first_mes · `n` alternate[n-1]). */
  greetingIndex: number;
  /** `true` = same interaction · `false` = restart (new interaction). */
  replacedInPlace: boolean;
}

/**
 * Individual entity session (tracked per-connection)
 * Used for low-level connection state during initialization
 */
export interface EntitySession {
  sessionId: string;              // From backend after INIT_ENTITY response
  connectionId: string;           // 'entity-{entityId}'
  entityId: string;
  deviceType: string;
  deviceId: string;
  capabilities: string[];
  replyMode: string;              // "instant" or "realistic"
  connectedAt: number;
  lastActivity: number;
  status: 'connecting' | 'active' | 'disconnected';
  resumed?: boolean;              // true if this session was resumed from a suspended state on Soulbits Engine
}

// ============================================================================
// EntitySessionEvents — keyed by interactionId ONLY (no partnerEntityId)
// ============================================================================

/**
 * D-35 — an OPTIMISTIC, IN-MEMORY outgoing message row.
 *
 * The engine authors `conversation_messages` (there is no app-facing create
 * route); the app no longer mirrors messages into SQLite. When the user sends,
 * the app (a) fires the WS ENTITY_UTTERANCE and (b) registers one of these in
 * memory so the bubble renders immediately. The engine does NOT echo the user's
 * own utterance back over the WS (verified against the engine's cognition
 * handler: it persists the message under the interaction and only emits the
 * AI's response). The authoritative row therefore arrives on the next engine
 * read (`getRecentConversationMessages`); {@link EntitySessionService.reconcilePendingMessages}
 * drops a pending row once its engine-authored counterpart appears (matched by
 * message type + content + sender + a timing window, since the engine mints its
 * own id and ignores the app's).
 *
 * `id` is an app-local `pending-…` key — NEVER an engine-shaped id and never
 * persisted (the "no app-authored ids" ruling).
 */
export interface PendingMessage {
  /** App-local optimistic key (`pending-…`); not an engine id. */
  id: string;
  interactionId: string;
  /** Own-entity perspective (matches the engine row's entity_id). */
  entity_id: string;
  /** Who sent it — ownEntityId (the app is single-perspective). */
  sender_entity_id: string;
  content: string;
  message_type: 'text' | 'audio' | 'image' | 'combined';
  audio_data: string | null;
  audio_mime_type: string | null;
  audio_duration: number | null;
  image_data: string | null;
  image_mime_type: string | null;
  reply_to_message_id: string | null;
  created_at: Date;
  /** STT state for audio rows (the app drives the STT round-trip). */
  transcriptionState?: 'pending' | 'failed';
}

interface EntitySessionEvents {
  'session:started': (interactionId: string, session: InteractionSession) => void;
  'session:stopped': (interactionId: string) => void;
  'session:error': (interactionId: string, error: string) => void;
  'message:received': (interactionId: string, message: any) => void;
  /**
   * D-35 — the in-memory pending set for an interaction changed (a row was
   * added, patched, reconciled away, or cleared). Carries the FULL current set
   * so consumers can replace their merged view wholesale.
   */
  'message:pending': (interactionId: string, pending: PendingMessage[]) => void;
  'message:edited': (interactionId: string, payload: { message_id: string; content: string; is_edited: boolean; edit_of_message_id?: string }) => void;
  'typing:indicator': (interactionId: string, entityId: string, isTyping: boolean) => void;
  'recording:indicator': (interactionId: string, entityId: string, isRecording: boolean) => void;
  'transcription:completed': (interactionId: string, messageId: string, text: string) => void;
  'transcription:failed': (interactionId: string, messageId: string) => void;
  /** Engine `TTS_PLAY_HELD`: play the named held reply in full. */
  'playback:play-held': (interactionId: string, messageId: string, entityId: string) => void;
}

// ============================================================================
// EntitySessionService — manages InteractionSessions (participant-agnostic)
// ============================================================================

export interface SetReplyModeOptions {
  /**
   * Sent only when supplied. Absent/true keeps the engine's persisted chat
   * settings update; false asks for a live-presence-only switch.
   */
  persist?: boolean;
}

export class EntitySessionService extends EventEmitter<EntitySessionEvents> {
  private static instance: EntitySessionService;
  private connectionManager: typeof ConnectionManager;
  private sessions: Map<string, InteractionSession> = new Map(); // keyed by interactionId
  private pendingSessions: Map<string, EntitySession> = new Map(); // Track individual sessions during initialization (keyed by entityId)
  private transcriptionStates: Map<string, 'pending' | 'failed'> = new Map(); // Track transcription state (keyed by messageId)
  private reconnectTimers: Map<string, { interactionId: string; entityId: string; attempts: number; timer: ReturnType<typeof setTimeout> | null }> = new Map();
  /**
   * Pending GENERATE_GREETING / START_NEW_SCENARIO dispatches awaiting their
   * engine response, keyed by event_id (§2-4). The engine replies on the same
   * WebSocket asynchronously, so each dispatch registers a waiter that the
   * matching response handler resolves/rejects.
   */
  private pendingGenerations: Map<string, {
    resolve: (result: ScenarioGenerationResult) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = new Map();
  /**
   * Pending `SELECT_GREETING` dispatches (contract 1.15.0) awaiting their engine
   * response, keyed by event_id. Kept separate from `pendingGenerations` because
   * the result shape differs (index echo + replace-vs-restart flag).
   */
  private pendingGreetingSelections: Map<string, {
    resolve: (result: SelectGreetingResult) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = new Map();
  private appStateSubscription: any;
  // Participant keys of conversations currently open on screen — incoming
  // messages for these do NOT bump the unread counter.
  private openConversationKeys: Set<string> = new Set();
  /**
   * Partner entities whose chat is currently in call mode (fullscreen). In
   * call mode an open microphone is listening, not thinking: the engine's
   * RECORDING_INDICATOR is not forwarded as the stage's thinking channel and
   * the app-owned thinking wait is not started for the user's phrases.
   */
  private callModeEntityIds: Set<string> = new Set();

  /**
   * D-35 — OPTIMISTIC in-memory outgoing rows, keyed by interactionId. The
   * engine authors conversation_messages; these fill the latency gap between a
   * send and the next engine read and are reconciled away by
   * {@link reconcilePendingMessages}. Never persisted.
   */
  private pendingMessages: Map<string, PendingMessage[]> = new Map();
  private pendingCounter = 0;

  /**
   * 7-4e C3 — the app-owned thinking wait per interaction. Active from a send
   * (to the partner entities' chat stages only) until an engine indicator, the
   * reply's utterance, a failure or the timeout ends it.
   */
  private localThinkingWaits: Map<string, LocalThinkingWait> = new Map();

  /**
   * Participant broadcast (design §A). The routing seam is replaceable; the
   * phone ships the ChatroomPolicy (every participant sees every utterance).
   */
  private participantPolicy: ParticipantBroadcastPolicy = new ChatroomPolicy();
  /**
   * Origin message ids already OBSERVED/relayed on this device (bounded FIFO).
   * Relaying is directional, but a duplicate delivery (sync fan-out, engine
   * retry) must never forward the same origin twice.
   */
  private relayedOrigins: Set<string> = new Set();
  private relayedOriginOrder: string[] = [];
  /**
   * Relay payloads waiting for their destination session to finish INIT, keyed
   * by connection id. Connection ids are stable across the temp→canonical
   * interaction-id swap, so a queue survives the re-key.
   */
  private relayQueues: Map<string, any[]> = new Map();

  /**
   * Relayed utterances awaiting their engine ack, keyed by the event_id the
   * relay sent (participant-broadcast §A). The engine acks SUCCESS only after
   * the Session Utterance Recorder committed the POV row; on that ack the UI
   * gets a post-persist `message:received` nudge — the one emitted when the
   * utterance first arrived races the persist (HTTP re-read vs WS write +
   * engine insert). The session reference is read at ACK time: its
   * interactionId may have been swapped to the engine's canonical id between
   * relay and ack (the flush path relays before the swap lands).
   */
  private relayAckWaiters: Map<string, { session: InteractionSession; payload: any }> = new Map();
  private relayAckWaiterOrder: string[] = [];
  /**
   * Engine-provided audio-file paths carried by file-output utterances, keyed
   * by message id. Binary-output utterances have none. Used by the plugin
   * protocol's `TTS_PLAYBACK_DONE` at the end of chat playback (bounded).
   */
  private messageAudioFiles: Map<string, string> = new Map();

  private constructor() {
    super();
    this.connectionManager = ConnectionManager;
    this.setupConnectionListeners();
    this.setupAppStateListener();
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  /** Returns participant IDs excluding the own entity — the "chat partners" */
  private getOtherParticipantIds(session: InteractionSession): string[] {
    return session.participantIds.filter(id => id !== session.ownEntityId);
  }

  /**
   * Resolve the WS endpoint for a session.
   *
   * Thin wrapper over the SHARED {@link resolveEngineEventEndpoint}: cloud
   * proxy, live embedded engine (loopback WS + token, else WSS + insecure-ssl),
   * or the persisted self-hosted pairing URL — in that order. Chat sessions and
   * the module-test panel MUST resolve through the same implementation so the
   * embedded path cannot drift again.
   */
  private async resolveLocalWs(): Promise<{ url: string; mode: string }> {
    return resolveEngineEventEndpoint();
  }

  /** Returns connection IDs for all OTHER participants with 'active' status (excluding own entity) */
  private getPartnerConnectionIds(session: InteractionSession): string[] {
    const result: string[] = [];
    for (const id of this.getOtherParticipantIds(session)) {
      const conn = session.connections.get(id);
      if (conn && conn.status === 'active') {
        result.push(conn.connectionId);
      }
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // Participant broadcast — policy seam, relay queue, origin dedupe (§A)
  // ---------------------------------------------------------------------------

  /** Project the interaction's sessions into the policy's participant shape. */
  private broadcastParticipants(
    session: InteractionSession,
  ): BroadcastParticipant[] {
    const participants: BroadcastParticipant[] = [];
    for (const entityId of session.participantIds) {
      const conn = session.connections.get(entityId);
      if (!conn) continue;
      participants.push({
        entityId,
        connectionId: conn.connectionId,
        status: conn.status,
        capabilities: conn.capabilities ?? [],
        isOwn: entityId === session.ownEntityId,
      });
    }
    return participants;
  }

  /** The utterance facts the routing policy may inspect. */
  private routedUtterance(utterance: any): RoutedUtterance {
    return {
      messageId: typeof utterance?.message_id === 'string' ? utterance.message_id : '',
      senderEntityId: typeof utterance?.entity_id === 'string' ? utterance.entity_id : '',
      messageType:
        typeof utterance?.message_type === 'string' ? utterance.message_type : undefined,
    };
  }

  /**
   * Record an origin message id and report whether it is NEW. Every incoming
   * ENTITY_UTTERANCE is recorded (observed), so an event that first lands on
   * one participant session is never relayed again if a duplicate delivery
   * reaches the device (sync fan-out, engine retry).
   */
  private rememberRelayOrigin(messageId: string): boolean {
    if (!messageId) return false;
    if (this.relayedOrigins.has(messageId)) return false;
    this.relayedOrigins.add(messageId);
    this.relayedOriginOrder.push(messageId);
    if (this.relayedOriginOrder.length > RELAY_ORIGIN_LRU_MAX) {
      const oldest = this.relayedOriginOrder.shift();
      if (oldest) this.relayedOrigins.delete(oldest);
    }
    return true;
  }

  /**
   * Remember a relayed utterance until its engine ack arrives (bounded FIFO —
   * see relayAckWaiters). Registered when the relay is WRITTEN; consumed when
   * the ack arrives to emit the post-persist UI nudge.
   */
  private registerRelayAckWaiter(eventId: string, session: InteractionSession, payload: any): void {
    if (!eventId) return;
    this.relayAckWaiters.set(eventId, { session, payload });
    this.relayAckWaiterOrder.push(eventId);
    if (this.relayAckWaiterOrder.length > RELAY_ACK_WAITER_MAX) {
      const oldest = this.relayAckWaiterOrder.shift();
      if (oldest) this.relayAckWaiters.delete(oldest);
    }
  }

  /** Queue a relay payload until its destination session reports ready. */
  private enqueueRelay(connectionId: string, payload: any): void {
    const queue = this.relayQueues.get(connectionId) ?? [];
    queue.push(payload);
    if (queue.length > RELAY_QUEUE_MAX) {
      const dropped = queue.shift();
      log.warn(
        `Relay queue for ${connectionId} exceeded ${RELAY_QUEUE_MAX}; dropped oldest utterance ${dropped?.message_id ?? '?'}`,
      );
    }
    this.relayQueues.set(connectionId, queue);
    log.info(
      `Queued relayed utterance ${payload?.message_id ?? '?'} for ${connectionId} until its session is ready`,
    );
  }

  /**
   * Flush relays queued for a destination session that just became active.
   * Returns the last payload actually written to the socket (null when there
   * was nothing to flush), so the caller can re-emit a UI refresh now that the
   * POV row can be authored.
   */
  private async flushRelayQueue(
    connectionId: string,
    session: InteractionSession,
  ): Promise<any | null> {
    const queue = this.relayQueues.get(connectionId);
    if (!queue || queue.length === 0) return null;
    this.relayQueues.delete(connectionId);
    log.info(`Flushing ${queue.length} queued relayed utterance(s) for ${connectionId}`);
    let lastDelivered: any = null;
    for (const payload of queue) {
      try {
        const eventId = await this.sendUtterance(connectionId, payload);
        // Post-persist nudge: the ack fires once the engine committed the row.
        this.registerRelayAckWaiter(eventId, session, payload);
        lastDelivered = payload;
      } catch (error) {
        log.warn(
          `Failed to flush relayed utterance ${payload?.message_id ?? '?'} to ${connectionId}:`,
          error,
        );
      }
    }
    return lastDelivered;
  }

  /** Drop pending relays for a session that is going away. */
  private clearRelayQueues(session: InteractionSession): void {
    for (const [, conn] of session.connections) {
      this.relayQueues.delete(conn.connectionId);
    }
  }

  /**
   * Relay an incoming utterance VERBATIM to the OTHER local participant
   * sessions selected by the policy (notably the user session, where the engine
   * recorder persists the user-POV copy). The payload object is passed through
   * untouched — same MessageID (the recorder's idempotency key), MessageType,
   * sender EntityId, content and audio.
   *
   * Destinations whose socket has not finished INIT are queued; the queue is
   * flushed when that connection reports active.
   */
  private async relayIncomingUtterance(
    session: InteractionSession,
    receivingEntityId: string,
    event: any,
  ): Promise<void> {
    const payload = event?.payload;
    if (!payload) return;

    const participants = this.broadcastParticipants(session);
    const origin = participants.find(
      participant => participant.entityId === receivingEntityId,
    );
    if (!origin) return;

    const destinations = this.participantPolicy.routeIncoming(
      this.routedUtterance(payload),
      origin,
      participants,
    );
    if (destinations.length === 0) return;

    log.info(
      `Relaying utterance ${payload.message_id ?? '?'} from ${receivingEntityId} to ${destinations.length} local session(s)`,
    );

    for (const connectionId of destinations) {
      const destination = participants.find(
        participant => participant.connectionId === connectionId,
      );
      if (!destination) continue;
      if (destination.status === 'active') {
        try {
          const eventId = await this.sendUtterance(connectionId, payload);
          // The engine acks SUCCESS only after the recorder committed the POV
          // row — register the ack so the UI refresh can re-fire post-persist.
          this.registerRelayAckWaiter(eventId, session, payload);
        } catch (error) {
          // Best-effort, like every other relay path: the POV copy backs the UI,
          // not correctness of the conversation itself.
          log.warn(
            `Failed to relay utterance ${payload.message_id ?? '?'} to ${connectionId}:`,
            error,
          );
        }
      } else {
        this.enqueueRelay(connectionId, payload);
      }
    }
  }

  /** Clean up all pending transcriptions for a given interaction. */
  private cleanupTranscriptionsForInteraction(interactionId: string): void {
    const transcriptionsToCleanup: string[] = [];
    for (const [interactionIdKey, sessions] of this.sessions.entries()) {
      if (interactionIdKey !== interactionId) continue;
      for (const [messageId, request] of sessions.pendingTranscriptions.entries()) {
        clearTimeout(request.timeout);
        transcriptionsToCleanup.push(messageId);
        this.transcriptionStates.set(messageId, 'failed');
      }
      transcriptionsToCleanup.forEach(messageId => {
        sessions.pendingTranscriptions.delete(messageId);
      });
    }
    if (transcriptionsToCleanup.length > 0) {
      log.info(`Marked ${transcriptionsToCleanup.length} pending transcriptions as failed for interaction ${interactionId}`);
    }
  }

  static getInstance(): EntitySessionService {
    if (!EntitySessionService.instance) {
      EntitySessionService.instance = new EntitySessionService();
    }
    return EntitySessionService.instance;
  }

  private setupAppStateListener() {
    // Close entity sessions when the app goes to background (battery-friendly
    // teardown of the per-entity WebSockets). The CLOUD session is deliberately
    // NOT disconnected here: the floating chat overlay (ChatBubbleService) is a
    // second React root sharing this same singleton and keeps running as a
    // foreground service while the main activity is backgrounded. Tearing down
    // the cloud session then makes the overlay report "offline / disconnected
    // from cloud" and forces a slow broker re-provision on resume. Leaving the
    // cloud session ready lets the sync WS reconnect instantly on foreground.
    //
    // D1-5 background-WS policy (her 20c985a removed background disconnect):
    // keep the always-connected behavior, BUT yield to an in-flight cloud data
    // purge. SyncConnectionContext.connect() already skips auto-connect while
    // `cloudSessionService.isPurging()` is true (and the connect catch already
    // handles PurgeInProgressError for another device's purge). The background
    // disconnect/reconnect dance must NOT run during that window either: the
    // purge owns the cloud/entity WS lifecycle until it settles, and re-dialing
    // entity sockets mid-purge would race the purge's own teardown / broker 409
    // (PurgeInProgressError path). Entity sessions simply stay connected while
    // the purge completes; the existing foreground re-evaluate path restores
    // normal state afterwards.
    //
    // Source = AppLifecycle, NOT RN AppState: on Android RN emits `background`
    // on ANY Activity onPause, including system overlays that pause but leave
    // the app VISIBLE (the volume HUD while audio plays). That spurious
    // `background` tore down entity sessions ~1.5s into every playback.
    // AppLifecycle forwards androidx ProcessLifecycleOwner ON_STOP, so
    // `background` only fires when the whole app is really not visible. On iOS
    // it falls back to RN AppState, so behavior there is unchanged.
    this.appStateSubscription = AppLifecycle.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'background') {
        log.info('App going to background, closing entity sessions');
        this.closeAllSessions();
      }
    });
  }

  /**
   * Register the entity connection listeners.
   *
   * IMPORTANT — idempotency across Metro hot reloads: this module default-
   * exports a singleton and is re-executed on every Fast Refresh, which would
   * normally create a NEW EntitySessionService instance that registers ANOTHER
   * listener set on the RETAINED ConnectionManager singleton. Old instances
   * are orphaned but their listeners persist, so every entity event would be
   * delivered once per instance. The ConnectionManager singleton holds the
   * CURRENT instance in `entitySessionEventTarget` and the actual listeners
   * are installed only once per ConnectionManager lifetime.
   */
  private setupConnectionListeners() {
    const cm = this.connectionManager as typeof ConnectionManager & {
      entitySessionEventTarget?: EntitySessionService | null;
      entitySessionListenersInstalled?: boolean;
    };

    // Make THIS instance the current event target (survives hot reloads).
    cm.entitySessionEventTarget = this;

    // Install the listeners exactly once per ConnectionManager lifetime.
    if (cm.entitySessionListenersInstalled) {
      return;
    }
    cm.entitySessionListenersInstalled = true;

    cm.on('event:entity', (entityId: string, event: any, connectionId?: string) => {
      cm.entitySessionEventTarget?.handleEntityEvent(entityId, event, connectionId);
    });
    cm.on('disconnected:entity', (entityId: string) => {
      cm.entitySessionEventTarget?.handleEntityDisconnected(entityId);
    });
    // Transport-error path. BaseWebSocketConnection emits BOTH 'event' and
    // 'error' for an ERROR-status message; handleEntityConnectionError defers
    // to the event-path recovery when the error carries an INIT_ENTITY event
    // (genuine transport errors stay fatal).
    cm.on('error:entity', (entityId: string, error: any) => {
      cm.entitySessionEventTarget?.handleEntityConnectionError(entityId, error);
    });
  }

  // ---------------------------------------------------------------------------
  // Partner auto-reconnect logic
  // ---------------------------------------------------------------------------

  private schedulePartnerReconnect(interactionId: string, entityId: string): void {
    const key = `${interactionId}:${entityId}`;
    const existing = this.reconnectTimers.get(key);
    if (existing?.timer) clearTimeout(existing.timer);

    const attempts = (existing?.attempts ?? 0) + 1;
    // Exponential backoff capped at 30s: 1s, 2s, 4s, 8s, 16s, 30s, 30s, ...
    const delay = Math.min(1000 * Math.pow(2, attempts - 1), 30000);

    const timer = setTimeout(() => {
      this.reconnectPartner(interactionId, entityId);
    }, delay);

    this.reconnectTimers.set(key, { interactionId, entityId, attempts, timer });
  }

  private async reconnectPartner(interactionId: string, entityId: string): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) return; // interaction already terminated

    const connection = session.connections.get(entityId);
    if (!connection || connection.status !== 'disconnected') return; // already reconnected or removed

    log.info(`Reconnecting partner ${entityId} for interaction ${interactionId} (attempt ${this.reconnectTimers.get(`${interactionId}:${entityId}`)?.attempts ?? '?'})`);
    connection.status = 'connecting';

    try {
      const { url: wsUrl, mode } = await this.resolveLocalWs();

      if (!wsUrl) {
        throw new Error('No connection URL available');
      }

      await this.connectionManager.createConnection(
        connection.connectionId,
        'entity',
        wsUrl,
        mode as any,
        entityId
      );

      // Send INIT_ENTITY — the server will detect the suspended session and resume it
      await this.sendInitEntityForEntity(entityId, session);

      log.info(`Partner ${entityId} reconnection initiated (server will resume suspended session)`);
    } catch (error) {
      log.error(`Failed to reconnect partner ${entityId}:`, error);
      connection.status = 'disconnected';
      this.schedulePartnerReconnect(interactionId, entityId); // retry with backoff
    }
  }

  /** Cancel all pending reconnect timers for an interaction (called from stopInteractionSession) */
  private cancelReconnectsForInteraction(interactionId: string): void {
    for (const [key, entry] of this.reconnectTimers.entries()) {
      if (entry.interactionId === interactionId) {
        if (entry.timer) clearTimeout(entry.timer);
        this.reconnectTimers.delete(key);
      }
    }
  }

  /** Send INIT_ENTITY for a specific entity within an InteractionSession */
  private async sendInitEntityForEntity(entityId: string, session: InteractionSession): Promise<void> {
    const connection = session.connections.get(entityId);
    if (!connection) {
      log.warn(`Cannot send INIT_ENTITY for ${entityId}: no connection found in session`);
      return;
    }

    const deviceId = await DeviceInfo.getUniqueId();
    // 7-12 (§5): the push token rides INIT_ENTITY for DIRECT engine sessions
    // only (the engine registers it in device_push_tokens). A cloud-proxy
    // session must never receive it.
    const pushToken = this.pushTokenForConnection(connection.connectionId);

    const event = {
      event_id: this.generateEventId(),
      event_type: 'INIT_ENTITY',
      status: 'NEW',
      payload: {
        entity_id: entityId,
        participant_ids: session.participantIds, // ALWAYS includes own entity per D-21
        device_type: 'phone',
        device_id: deviceId,
        device_platform: Platform.OS,
        capabilities: ['chat'],
        tts_output_type: 'binary',
        reply_mode: session.replyMode, // A6: honor the per-conversation preference on reconnect too (was hardcoded 'realistic')
        ...(pushToken ? { push_token: pushToken } : {}),
      }
    };

    await this.connectionManager.sendEvent(connection.connectionId, event);
  }

  /**
   * 7-12 (§5) — the push token to include in INIT_ENTITY for a connection, or
   * null when the connection targets the cloud conduct proxy (the token goes only
   * to a directly-connected engine). Reads the shared {@link pushTokenStore}.
   */
  private pushTokenForConnection(connectionId: string): string | null {
    const info = this.connectionManager.getConnection?.(connectionId) ?? null;
    if (!isEngineTargetedSession(info)) return null;
    return pushTokenStore.getPushToken();
  }

  // ---------------------------------------------------------------------------
  // handleEntityDisconnected — participant-agnostic
  // ---------------------------------------------------------------------------

  /**
   * Handles an entity WebSocket connection dropping.
   * Own-entity drop terminates the interaction; partner drop clears indicators
   * and schedules auto-reconnect with exponential backoff capped at 30s.
   */
  private handleEntityDisconnected(entityId: string): void {
    log.info(`Entity connection dropped for ${entityId}`);

    // If still in the pending-init map, just remove it
    if (this.pendingSessions.has(entityId)) {
      const pending = this.pendingSessions.get(entityId)!;
      pending.status = 'disconnected';
      this.pendingSessions.delete(entityId);
      log.info(`Removed pending session for ${entityId}`);
    }

    // Find the InteractionSession that contains this entity's connection
    for (const [interactionId, session] of this.sessions.entries()) {
      const connection = session.connections.get(entityId);
      if (!connection) continue;

      connection.status = 'disconnected';

      if (entityId === session.ownEntityId) {
        // OWN entity connection dropped. 4-3 (D65): this used to DELETE the
        // session with no marker and no session:error — ChatDetail does not
        // listen to session:stopped, so the screen stuck at the amber
        // "connecting" dot forever. Instead: flag + RETAIN the entry so the
        // context retry/timer machinery sees it, and surface session:error
        // (ChatDetail listens) so the error banner + retry affordance appear.
        log.info(`Own entity connection lost for interaction ${interactionId} — flagging session as failed (retryable)`);
        this.cleanupTranscriptionsForInteraction(interactionId);
        this.failInteractionSession(interactionId, session, 'Connection lost');
      } else {
        // PARTNER entity connection dropped — interaction continues
        log.info(`Partner ${entityId} disconnected from interaction ${interactionId} — scheduling reconnect`);

        // Clear any active indicators from the disconnected partner
        this.endLocalThinkingWait(session.interactionId, true);
        this.emit('typing:indicator', interactionId, entityId, false);
        this.emit('recording:indicator', interactionId, entityId, false);

        // Schedule auto-reconnect attempt
        this.schedulePartnerReconnect(interactionId, entityId);
      }
      return;
    }

    log.debug(`disconnected:entity for ${entityId} – no matching interaction session found`);
  }

  // ---------------------------------------------------------------------------
  // startInteractionSession — replaces startDualSession
  // ---------------------------------------------------------------------------

  /**
   * Initialize an interaction session for chat.
   * Creates WebSocket connections for ALL participants (N+1 per D-18).
   *
   * @param ownEntityId - The impersonated entity (all messages stored from this perspective)
   * @param participantIds - ALL participants including ownEntityId per D-21
   * @param replyMode - Reply mode ('realistic' or 'instant')
   */
  async startInteractionSession(
    ownEntityId: string,
    participantIds: string[],
    replyMode: string = 'realistic'
  ): Promise<InteractionSession> {
    // Check if sync connection is active
    if (!this.connectionManager.isConnected('sync')) {
      throw new Error('Sync connection required for entity sessions');
    }

    // Session dedup (recreation/effect-reentry guard): if a live session for
    // the SAME own entity + participant set already exists, reuse it instead
    // of stacking a parallel one. Re-entry happens when the chat screen's
    // init effect re-fires (route/participant/connection deps change — e.g.
    // an entity deleted + recreated while the screen is open) while the
    // previous session is still alive. Parallel sessions for one chat fought
    // over the same participant-set-scoped sockets ("already exists,
    // disconnecting first"), split INIT responses across two session
    // objects, and starved the all-active gate → 15s timeout → retry storm.
    // (The context retry path is unaffected: retryInitialization stops the
    // matching session BEFORE re-calling here, so nothing is found to reuse.)
    const requestedParticipantKey = [...participantIds].sort().join('+');
    for (const [, existing] of this.sessions.entries()) {
      if (
        existing.ownEntityId === ownEntityId &&
        [...existing.participantIds].sort().join('+') === requestedParticipantKey
      ) {
        // 4-3 (D36): a retained FAILED session must NOT be reused — it is
        // terminal. Fall through to the purge below + fresh session creation.
        if (!existing.failed) {
          log.info(
            `Reusing existing interaction session for [${participantIds.join(', ')}] (${existing.interactionId}) instead of starting a parallel one`,
          );
          return existing;
        }
      }
    }

    // 4-3 (D36): Retry REPLACES the entry. Purge flagged sessions for the same
    // participant set before creating the fresh one — both entries would share
    // participant-key-derived connection ids, and connection-exact event
    // routing could then land INIT responses on the stale failed session.
    // No session:stopped emission: the terminal failure was already surfaced
    // via session:error; the context drops the matching flagged entry on the
    // next session:started for the set (bounded retention).
    for (const [key, existing] of this.sessions.entries()) {
      if (
        existing.failed &&
        existing.ownEntityId === ownEntityId &&
        [...existing.participantIds].sort().join('+') === requestedParticipantKey
      ) {
        log.info(`Purging failed interaction session ${key} for [${participantIds.join(', ')}] (retry replaces the entry)`);
        this.cancelReconnectsForInteraction(key);
        this.endLocalThinkingWait(existing.interactionId, true);
        this.sessions.delete(key);
      }
    }

    // Generate a temp UUIDv7 for optimistic navigation
    const tempInteractionId = uuidv7();

    // Check if session with this temp ID already exists (shouldn't happen with UUIDv7)
    if (this.sessions.has(tempInteractionId)) {
      log.warn(`Session for interaction ${tempInteractionId} already exists, returning existing`);
      return this.sessions.get(tempInteractionId)!;
    }

    log.info(`Starting interaction session: ownEntity=${ownEntityId}, participants=[${participantIds.join(', ')}]`);

    const deviceId = await DeviceInfo.getUniqueId();
    const { url, mode } = await this.resolveLocalWs();

    if (!url) {
      throw new Error('No connection URL available');
    }

    // 7-12 (§5): the push token rides INIT_ENTITY for DIRECT engine sessions
    // only (the engine registers it in device_push_tokens). A cloud-proxy
    // session must never receive it — computed once for the whole session.
    const pushToken = isEngineTargetedSession({ mode, url }) ? pushTokenStore.getPushToken() : null;

    // Build connections map
    const connections = new Map<string, { connectionId: string; status: 'connecting' | 'active' | 'disconnected' }>();

    // Participant-set discriminator for the connection IDs. The engine keys
    // interaction sessions by participant set (one canonical interaction_id per
    // distinct participant set), so a Marcella+user chat and a claire+user chat
    // each need their OWN `entity-user` socket — they must NOT share the single
    // `entity-user` slot (ConnectionManager id + native per-URL socket key).
    // Without this, rapid chat switching raced the previous session's
    // `entity-user` teardown against the new session's `entity-user` setup →
    // native "Already Connected"/stale-socket failures → 15s init timeouts →
    // the "Scheduling retry 1/3…3/3" connection delay. ('+' from
    // deriveParticipantKey is URL-unsafe in `?connection_id=`, so sanitize it.)
    const scope = deriveScopeFromParticipants(participantIds);
    const participantKey = deriveParticipantKey(participantIds, ownEntityId, scope);
    const connKeySuffix = participantKey ? `-${participantKey.replace(/\+/g, '-')}` : '';

    // 4-4 (A6): read the SYNCED reply-pacing value from the settings column.
    // This supersedes the client-side ChatPreferencesService value passed by
    // callers — the engine sees the same mode the rest of the app does. The
    // passed replyMode stays as a fallback when the read fails (e.g. tests
    // without a DB, or a transient DB error). SET_REPLY_MODE broadcasts and the
    // InteractionSession.replyMode field STAY — live partner pacing still needs
    // the WS push (Q8).
    let effectiveReplyMode = replyMode;
    try {
      effectiveReplyMode = await getSyncedReplyMode(participantKey);
    } catch (error) {
      log.warn(`Failed to read synced reply mode for ${participantKey}, using passed value '${replyMode}':`, error);
    }

    try {
      // Create the InteractionSession with temp interactionId
      const session: InteractionSession = {
        interactionId: tempInteractionId,
        interaction: null,
        participantIds,
        replyMode: effectiveReplyMode,
        ownEntityId,
        connections,
        pendingTranscriptions: new Map(),
        initRetryCount: 0,
      };

      // Register the session BEFORE sending INIT_ENTITY. The engine can return
      // INIT_ENTITY SUCCESS before this Promise.all resolves (notably the partner
      // entity's response); if the session isn't in `this.sessions` yet,
      // handleEntityEvent → handleInitEntityResponse runs with interactionSession
      // === null and never marks the connection 'active', so the session can
      // never reach all-active and stalls until the 15s init retry (observed
      // on device: a chat stuck in "connecting" for ~15s). The connections map
      // is shared by reference, so entries added below stay visible. Removed on
      // error in the catch below.
      this.sessions.set(tempInteractionId, session);

      // Create WebSocket connections for ALL participants in PARALLEL (N+1 per D-18).
      // Previously this was a serial for-loop with await — each WS connection (TCP + TLS +
      // WS handshake) had to complete before the next one started.  For a 2-participant chat
      // that meant ~2-6 s of sequential network I/O.  Running all connections concurrently
      // collapses total wall-clock time to the single slowest handshake.
      await Promise.all(participantIds.map(async (entityId) => {
        const connectionId = `entity-${entityId}${connKeySuffix}`;
        connections.set(entityId, {
          connectionId,
          status: 'connecting',
        });

        // Create the EntitySession for pending tracking
        const entitySession: EntitySession = {
          sessionId: '',
          connectionId,
          entityId,
          deviceType: 'phone',
          deviceId,
          capabilities: ['chat'],
          replyMode: effectiveReplyMode,
          connectedAt: Date.now(),
          lastActivity: Date.now(),
          status: 'connecting',
        };

        this.pendingSessions.set(entityId, entitySession);

        // Create WebSocket connection (TCP + TLS + WS handshake)
        await this.connectionManager.createConnection(
          connectionId,
          'entity',
          url,
          mode as any,
          entityId
        );

        log.info(`WebSocket connection established for ${entityId}, sending INIT_ENTITY...`);

        // Send INIT_ENTITY with participant_ids per D-21
        const initEvent = {
          event_id: this.generateEventId(),
          event_type: 'INIT_ENTITY',
          status: 'NEW',
          payload: {
            entity_id: entityId,
            participant_ids: participantIds, // ALWAYS includes own entity per D-21
            device_type: 'phone',
            device_id: deviceId,
            device_platform: Platform.OS,
            capabilities: ['chat'],
            tts_output_type: 'binary', // Request binary audio output for mobile app
            reply_mode: effectiveReplyMode,
            ...(pushToken ? { push_token: pushToken } : {}),
          }
        };

        await this.connectionManager.sendEvent(connectionId, initEvent);

        log.info(`INIT_ENTITY sent for ${entityId}, waiting for backend response via events...`);
      }));

      log.info(`Interaction session created for participants [${participantIds.join(', ')}] with temp interactionId ${tempInteractionId}`);

      return session;
    } catch (error) {
      log.error(`Failed to start interaction session:`, error);

      // The session was registered before the parallel connect/send below;
      // remove it so a failed start doesn't leave a half-initialized entry
      // that later INIT_ENTITY responses (or the init timer) would act on.
      this.sessions.delete(tempInteractionId);

      // Clean up any connections that were created
      for (const [entityId, conn] of connections.entries()) {
        this.pendingSessions.delete(entityId);
        if (this.connectionManager.isConnected(conn.connectionId)) {
          this.connectionManager.disconnectConnection(conn.connectionId);
        }
      }

      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // sendInitEntity (legacy — used by initializeEntitySession during pending init)
  // ---------------------------------------------------------------------------

  private async sendInitEntity(session: EntitySession): Promise<void> {
    // 7-12 (§5): include the push token for DIRECT engine sessions only.
    const pushToken = this.pushTokenForConnection(session.connectionId);
    const event = {
      event_id: this.generateEventId(),
      event_type: 'INIT_ENTITY',
      status: 'NEW',
      payload: {
        entity_id: session.entityId,
        participant_ids: [session.entityId], // Minimal set — will be expanded by startInteractionSession
        device_type: session.deviceType,
        device_id: session.deviceId,
        device_platform: Platform.OS,
        capabilities: session.capabilities,
        tts_output_type: 'binary', // Request binary audio output for mobile app
        reply_mode: session.replyMode,
        ...(pushToken ? { push_token: pushToken } : {}),
      }
    };

    await this.connectionManager.sendEvent(session.connectionId, event);
  }

  /**
   * Mark a partner entity's chat as being in call mode. Used to keep the
   * engine's recording indicator (which normally maps to the stage's thinking
   * accent) out of the stage's thinking channel while the open microphone is
   * the active input.
   */
  setCallModeActive(entityId: string, active: boolean): void {
    if (!entityId) return;
    if (active) this.callModeEntityIds.add(entityId);
    else this.callModeEntityIds.delete(entityId);
  }

  /** True when the given partner entity (or any participant of a session) is in call mode. */
  isCallModeActive(entityId?: string): boolean {
    if (entityId) return this.callModeEntityIds.has(entityId);
    return this.callModeEntityIds.size > 0;
  }

  private isSessionInCallMode(session: InteractionSession): boolean {
    return this.getOtherParticipantIds(session).some(id =>
      this.callModeEntityIds.has(id),
    );
  }

  // ---------------------------------------------------------------------------
  // setReplyMode — participant-agnostic broadcast to ALL partner connections
  // ---------------------------------------------------------------------------

  async setReplyMode(
    interactionId: string,
    mode: string,
    options?: SetReplyModeOptions,
  ): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      log.warn(`No active session for interaction ${interactionId}, cannot set reply mode`);
      return;
    }
    // Keep the session's own copy in step so a reconnect (INIT_ENTITY) inside
    // this session sends the new mode, not the value it started with.
    session.replyMode = mode;

    const payload: { entity_id: string; reply_mode: string; persist?: boolean } = {
      entity_id: session.ownEntityId, // The entity whose reply mode is changing
      reply_mode: mode,
    };
    if (options?.persist !== undefined) {
      payload.persist = options.persist;
    }

    const event = {
      event_id: this.generateEventId(),
      event_type: 'SET_REPLY_MODE',
      status: 'NEW',
      payload,
    };

    // Send to ALL participant connections (excluding own entity's STT connection)
    const partnerConnectionIds = this.getPartnerConnectionIds(session);
    for (const connectionId of partnerConnectionIds) {
      await this.connectionManager.sendEvent(connectionId, event);
    }

    log.info(`Reply mode updated to '${mode}' for interaction ${interactionId} (sent to ${partnerConnectionIds.length} partners)`);
  }

  // ---------------------------------------------------------------------------
  // Playback signals — chat playback start/end to the speaker's engine connection
  // ---------------------------------------------------------------------------

  /** Engine-supplied audio file path for a file-output utterance, if any. */
  getMessageAudioFile(messageId: string): string | null {
    return this.messageAudioFiles.get(messageId) ?? null;
  }

  /**
   * Tell the engine that a partner utterance's playback started, finished, or
   * was interrupted.
   *
   * `TTS_PLAYBACK_DONE` is the plugin protocol's end signal; its payload is the
   * utterance's `audio_file` path (empty string when the engine returned binary
   * audio, where the engine today has no file to clean and ignores it).
   * `TTS_PLAYBACK_STARTED` is the app's start signal; the engine-side receiver
   * is reported as a required engine change (no such event exists yet).
   * `TTS_PLAYBACK_INTERRUPTED` carries `{message_id, entity_id, played_ms,
   * state, participant_id, cause?}` with state `held` (never played, 0 ms),
   * `cut` (stopped at the player's position) or `unheard` (never started
   * before the user's next turn). `participant_id` is the app's own entity id
   * for the user in this interaction (D358). `cause` is present on a cut only
   * (`hangup`, `left`, `replaced`, `other`); held and unheard omit it.
   *
   * Sent on the SPEAKER entity's connection (where that entity's TTS module is
   * initialized), never on the user's own STT connection. Best-effort caller.
   */
  async sendPlaybackSignal(
    interactionId: string,
    entityId: string,
    signal: 'started' | 'done' | 'interrupted',
    info: {
      messageId?: string | null;
      durationSeconds?: number | null;
      state?: PlaybackInterruptionState;
      playedMs?: number | null;
      participantId?: string | null;
      cause?: PlaybackInterruptionCause | null;
    } = {},
  ): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      log.warn(`No active session for interaction ${interactionId}, cannot send playback signal`);
      return;
    }
    const speakerId = entityId || session.participantIds.find(id => id !== session.ownEntityId) || '';
    const connection = speakerId ? session.connections.get(speakerId) : undefined;
    const connectionId = connection?.connectionId ?? this.getPartnerConnectionIds(session)[0];
    if (!connectionId) {
      log.warn(`No connection for playback signal (${signal}) in interaction ${interactionId}`);
      return;
    }

    const messageId = info.messageId ?? null;
    const audioFile = messageId ? this.messageAudioFiles.get(messageId) ?? '' : '';
    const eventType =
      signal === 'started'
        ? 'TTS_PLAYBACK_STARTED'
        : signal === 'interrupted'
          ? 'TTS_PLAYBACK_INTERRUPTED'
          : 'TTS_PLAYBACK_DONE';
    let payload: unknown;
    if (signal === 'done') {
      payload = audioFile;
    } else if (signal === 'started') {
      payload = {
        message_id: messageId,
        entity_id: speakerId,
        duration_seconds:
          typeof info.durationSeconds === 'number' ? info.durationSeconds : null,
      };
    } else {
      payload = buildPlaybackInterruptedSignal(
        messageId,
        speakerId,
        info.state ?? 'held',
        typeof info.playedMs === 'number' ? info.playedMs : 0,
        info.participantId ?? session.ownEntityId,
        info.cause ?? null,
      );
      if (!payload) {
        log.warn(
          `Cannot send interrupted playback signal without message_id/entity for interaction ${interactionId}`,
        );
        return;
      }
    }

    await this.connectionManager.sendEvent(connectionId, {
      event_id: this.generateEventId(),
      event_type: eventType,
      status: 'NEW',
      payload,
    });
    if (messageId && signal === 'started') {
      await markPlaybackStarted(messageId);
    } else if (messageId && signal === 'interrupted') {
      await markPlaybackReported(messageId);
    }
    log.info(
      `Playback signal ${signal} for message ${messageId ?? '?'} sent on ${connectionId}`,
    );
  }

  /**
   * Tell the engine that an external audio interruption of the call ended
   * (realtime-stage 2-6). Sent once on the speaker entity's connection, the
   * same connection selection as the playback signals, as
   * `CALL_INTERRUPTED {duration_ms, cause}`.
   */
  async sendCallInterrupted(
    interactionId: string,
    entityId: string,
    info: {
      durationMs?: number | null;
      cause?: CallInterruptionCause | null;
    } = {},
  ): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      log.warn(`No active session for interaction ${interactionId}, cannot send CALL_INTERRUPTED`);
      return;
    }
    const speakerId =
      entityId || session.participantIds.find(id => id !== session.ownEntityId) || '';
    const connection = speakerId ? session.connections.get(speakerId) : undefined;
    const connectionId = connection?.connectionId ?? this.getPartnerConnectionIds(session)[0];
    if (!connectionId) {
      log.warn(`No connection for CALL_INTERRUPTED in interaction ${interactionId}`);
      return;
    }
    const rawDuration = info.durationMs;
    const durationMs =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration)
        ? Math.max(0, Math.round(rawDuration))
        : 0;
    const cause: CallInterruptionCause =
      info.cause === 'phone_call' ||
      info.cause === 'another_app' ||
      info.cause === 'route_change' ||
      info.cause === 'other'
        ? info.cause
        : 'other';
    await this.connectionManager.sendEvent(connectionId, {
      event_id: this.generateEventId(),
      event_type: 'CALL_INTERRUPTED',
      status: 'NEW',
      payload: {
        duration_ms: durationMs,
        cause,
      },
    });
    log.info(
      `CALL_INTERRUPTED sent on ${connectionId} (duration_ms=${durationMs}, cause=${cause})`,
    );
  }

  // ---------------------------------------------------------------------------
  // generateGreeting / startNewScenario — scenario generation events (§2-4)
  // ---------------------------------------------------------------------------

  /**
   * Resolve the connection to send a scenario event on. The generating entity
   * is `entityId` (the character whose greeting is being authored), so prefer
   * its own connection; fall back to any active partner connection.
   */
  private getGenerationConnection(
    session: InteractionSession,
    entityId: string,
  ): { connectionId: string } | null {
    const own = session.connections.get(entityId);
    if (own && (own.status === 'active' || own.status === 'connecting')) {
      return { connectionId: own.connectionId };
    }
    const partnerIds = this.getPartnerConnectionIds(session);
    if (partnerIds.length > 0) {
      return { connectionId: partnerIds[0] };
    }
    for (const [, conn] of session.connections.entries()) {
      if (conn.status === 'active' || conn.status === 'connecting') {
        return { connectionId: conn.connectionId };
      }
    }
    return null;
  }

  private registerGenerationWaiter(
    eventId: string,
    timeoutMs: number,
  ): Promise<ScenarioGenerationResult> {
    return new Promise<ScenarioGenerationResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingGenerations.delete(eventId);
        reject(new Error('Scenario generation timed out'));
      }, timeoutMs);
      this.pendingGenerations.set(eventId, { resolve, reject, timer });
    });
  }

  /**
   * Dispatch GENERATE_GREETING — first custom greeting + regenerate. Valid only
   * while the greeting is the only message (the engine enforces this and
   * returns ERROR otherwise; the client should fall back to START_NEW_SCENARIO).
   *
   * Resolves with the generated greeting + interaction_id from the engine.
   */
  async generateGreeting(payload: {
    entityId: string;
    targetEntityId: string;
    interactionId: string;
    mode: 'random' | 'directed';
    guided?: GuidedScenarioInput;
  }): Promise<ScenarioGenerationResult> {
    const session = this.sessions.get(payload.interactionId);
    if (!session) {
      throw new Error(`No active session for interaction ${payload.interactionId}`);
    }
    const connection = this.getGenerationConnection(session, payload.entityId);
    if (!connection) {
      throw new Error('No active connection to generate a greeting on');
    }

    const eventId = this.generateEventId();
    const waiter = this.registerGenerationWaiter(eventId, 30_000);

    const event: any = {
      event_id: eventId,
      event_type: 'GENERATE_GREETING',
      status: 'NEW',
      payload: {
        entity_id: payload.entityId,
        target_entity_id: payload.targetEntityId,
        interaction_id: payload.interactionId,
        mode: payload.mode,
      },
    };
    if (payload.guided) {
      event.payload.guided = payload.guided;
    }

    log.info(`Sending GENERATE_GREETING (${payload.mode}) for interaction ${payload.interactionId}`);
    await this.connectionManager.sendEvent(connection.connectionId, event);
    return waiter;
  }

  /**
   * Dispatch START_NEW_SCENARIO — scenario restart mid-conversation. The engine
   * creates a BRAND-NEW interaction (fresh `interaction_id` in the SUCCESS
   * payload); the caller swaps the active interactionId + runs a blocking sync.
   *
   * No interactionId in the payload (per the engine contract): the session is
   * resolved from the entity's connection.
   */
  async startNewScenario(payload: {
    entityId: string;
    targetEntityId: string;
    mode: 'random' | 'directed';
    guided?: GuidedScenarioInput;
  }): Promise<ScenarioGenerationResult> {
    // The session map is keyed by interaction id; the caller may still be on
    // the OLD id when restarting, so find the session via the entity connection.
    let session: InteractionSession | null = null;
    for (const [, s] of this.sessions.entries()) {
      if (s.connections.has(payload.entityId)) {
        session = s;
        break;
      }
    }
    if (!session) {
      throw new Error(`No active session for entity ${payload.entityId}`);
    }
    const connection = this.getGenerationConnection(session, payload.entityId);
    if (!connection) {
      throw new Error('No active connection to start a scenario on');
    }

    const eventId = this.generateEventId();
    const waiter = this.registerGenerationWaiter(eventId, 30_000);

    const event: any = {
      event_id: eventId,
      event_type: 'START_NEW_SCENARIO',
      status: 'NEW',
      payload: {
        entity_id: payload.entityId,
        target_entity_id: payload.targetEntityId,
        mode: payload.mode,
      },
    };
    if (payload.guided) {
      event.payload.guided = payload.guided;
    }

    log.info(`Sending START_NEW_SCENARIO (${payload.mode}) on interaction ${session.interactionId}`);
    await this.connectionManager.sendEvent(connection.connectionId, event);
    return waiter;
  }

  /**
   * Dispatch `SELECT_GREETING` (contract 1.15.0) — seed an AUTHORED opening of
   * the character card (`first_mes`, `alternate_greetings[n-1]`, or none) with
   * no model call.
   *
   * Unlike `generateGreeting` the payload carries **no interaction_id**: the
   * engine inspects the session's current interaction and decides replace-vs-
   * restart itself (pilot record 2-2b §3):
   *  - fresh interaction → the greeting row is replaced IN PLACE;
   *  - started conversation → a new interaction is forced and seeded.
   * The SUCCESS payload's `replaced_in_place` tells the caller which happened;
   * on a restart this handler re-keys the session to the returned interaction
   * (the screen then swaps its ref + blocking-syncs, mirroring
   * `startNewScenario`).
   */
  async selectGreeting(payload: {
    entityId: string;
    targetEntityId: string;
    /** `-1` = no opening · `0` = first_mes · `n ≥ 1` = alternate[n-1]. */
    greetingIndex: number;
  }): Promise<SelectGreetingResult> {
    // Resolve the session through the entity connection (the caller may hold a
    // stale interaction id after a restart, exactly like startNewScenario).
    let session: InteractionSession | null = null;
    for (const [, s] of this.sessions.entries()) {
      if (s.connections.has(payload.entityId)) {
        session = s;
        break;
      }
    }
    if (!session) {
      throw new Error(`No active session for entity ${payload.entityId}`);
    }
    const connection = this.getGenerationConnection(session, payload.entityId);
    if (!connection) {
      throw new Error('No active connection to select an opening on');
    }

    const eventId = this.generateEventId();
    const waiter = new Promise<SelectGreetingResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingGreetingSelections.delete(eventId);
        reject(new Error('Opening selection timed out'));
      }, 30_000);
      this.pendingGreetingSelections.set(eventId, { resolve, reject, timer });
    });

    const event: any = {
      event_id: eventId,
      event_type: 'SELECT_GREETING',
      status: 'NEW',
      payload: {
        entity_id: payload.entityId,
        target_entity_id: payload.targetEntityId,
        greeting_index: payload.greetingIndex,
      },
    };

    log.info(
      `Sending SELECT_GREETING index ${payload.greetingIndex} on interaction ${session.interactionId}`,
    );
    await this.connectionManager.sendEvent(connection.connectionId, event);
    return waiter;
  }

  private handleGenerationResponse(
    entityId: string,
    event: any,
    interactionSession: InteractionSession | null,
    interactionId: string,
  ): void {
    const waiter = this.pendingGenerations.get(event.event_id);
    if (!waiter) {
      log.warn(`Scenario generation response for unknown event_id ${event.event_id} (${event.event_type})`);
      return;
    }
    clearTimeout(waiter.timer);
    this.pendingGenerations.delete(event.event_id);

    if (event.status !== 'SUCCESS') {
      const error =
        event.payload?.error || `${event.event_type} failed (${event.status || 'unknown'})`;
      waiter.reject(new Error(error));
      return;
    }

    const greeting: string = event.payload?.greeting ?? '';
    let resultInteractionId: string =
      event.payload?.interaction_id ?? interactionId ?? '';

    // START_NEW_SCENARIO returns a brand-new interaction — re-key the session
    // so subsequent events (message:received, sendTextMessage, ...) route to
    // the new interaction (mirrors the INIT_ENTITY canonical-id replacement).
    if (event.event_type === 'START_NEW_SCENARIO' && interactionSession && resultInteractionId) {
      if (resultInteractionId !== interactionSession.interactionId) {
        const oldId = interactionSession.interactionId;
        log.info(`START_NEW_SCENARIO: re-keying session ${oldId} → ${resultInteractionId}`);
        interactionSession.interactionId = resultInteractionId;
        this.sessions.delete(oldId);
        this.sessions.set(resultInteractionId, interactionSession);
        this.rekeyLocalThinkingWait(oldId, resultInteractionId);
      }
      // The engine owns the interaction record on this path (sync delivers it).
    } else if (event.event_type === 'START_NEW_SCENARIO' && !resultInteractionId) {
      // Defensive: keep the current id rather than dropping it to ''.
      resultInteractionId = interactionSession?.interactionId ?? '';
      log.warn(`START_NEW_SCENARIO SUCCESS without interaction_id — keeping ${resultInteractionId}`);
    }

    waiter.resolve({ greeting, interactionId: resultInteractionId });
  }

  /**
   * Resolve/reject a pending `SELECT_GREETING` waiter (contract 1.15.0).
   *
   * On a restart (`replaced_in_place: false`) the engine created a brand-new
   * interaction, so the session is re-keyed here exactly as
   * `START_NEW_SCENARIO` does — otherwise the next `message:received` /
   * `sendTextMessage` would keep using the closed interaction.
   */
  private handleSelectGreetingResponse(
    entityId: string,
    event: any,
    interactionSession: InteractionSession | null,
    interactionId: string,
  ): void {
    const waiter = this.pendingGreetingSelections.get(event.event_id);
    if (!waiter) {
      log.warn(
        `SELECT_GREETING response for unknown event_id ${event.event_id} (status ${event.status})`,
      );
      return;
    }
    clearTimeout(waiter.timer);
    this.pendingGreetingSelections.delete(event.event_id);

    if (event.status !== 'SUCCESS') {
      const error =
        event.payload?.error || `SELECT_GREETING failed (${event.status || 'unknown'})`;
      waiter.reject(new Error(error));
      return;
    }

    const greeting: string =
      typeof event.payload?.greeting === 'string' ? event.payload.greeting : '';
    const greetingIndex: number =
      typeof event.payload?.greeting_index === 'number' ? event.payload.greeting_index : -1;
    const replacedInPlace: boolean = event.payload?.replaced_in_place === true;
    let resultInteractionId: string =
      event.payload?.interaction_id ?? interactionSession?.interactionId ?? interactionId ?? '';

    if (
      !replacedInPlace &&
      interactionSession &&
      resultInteractionId &&
      resultInteractionId !== interactionSession.interactionId
    ) {
      const oldId = interactionSession.interactionId;
      log.info(`SELECT_GREETING: re-keying session ${oldId} → ${resultInteractionId}`);
      interactionSession.interactionId = resultInteractionId;
      this.sessions.delete(oldId);
      this.sessions.set(resultInteractionId, interactionSession);
      this.rekeyLocalThinkingWait(oldId, resultInteractionId);
    } else if (!resultInteractionId) {
      // Defensive: keep the current id rather than dropping it to ''.
      resultInteractionId = interactionSession?.interactionId ?? '';
      log.warn(
        `SELECT_GREETING SUCCESS without interaction_id — keeping ${resultInteractionId}`,
      );
    }

    log.info(
      `SELECT_GREETING applied index ${greetingIndex} ` +
        `(${replacedInPlace ? 'replaced in place' : 'new interaction'}) ` +
        `on ${resultInteractionId}`,
    );

    waiter.resolve({
      greeting,
      interactionId: resultInteractionId,
      greetingIndex,
      replacedInPlace,
    });
  }

  // ---------------------------------------------------------------------------
  // stopInteractionSession — replaces stopSession
  // ---------------------------------------------------------------------------

  async stopInteractionSession(interactionId: string): Promise<void> {
    const session = this.sessions.get(interactionId);
    // 7-4e C3: a stopped session must not leave the app-owned thinking wait
    // armed (or `thinking` stuck on a still-mounted stage).
    this.endLocalThinkingWait(interactionId, true);
    if (!session) {
      log.warn(`No session found for interaction ${interactionId}`);
      return;
    }

    log.info(`Stopping interaction session for ${interactionId}`);

    try {
      // Stop SESSION-owned audio only (a message's voice). Isolated on purpose:
      // the player can throw when TrackPlayer was never set up; letting that
      // bubble into the outer catch used to SKIP the connection teardown below
      // — leaking every entity WebSocket (live heartbeat, "already exists" on
      // the next session, orphaned engine-side sessions).
      //
      // Ownership-aware (owner device, 2026-10-21): this teardown also runs
      // when the whole app stops, which used to kill a config-screen TTS
      // preview playing on the same TrackPlayer singleton ~2 s in. A preview
      // loads without a message id, so a session stop leaves it running.
      try {
        await AudioPlayer.stopSessionAudio();
      } catch (audioError) {
        log.warn('AudioPlayer.stopSessionAudio() failed during session stop (ignored):', audioError);
      }

      // Clean up all pending transcriptions for this interaction
      this.cleanupTranscriptionsForInteraction(interactionId);

      // Cancel any pending reconnect timers
      this.cancelReconnectsForInteraction(interactionId);

      // Drop relays still waiting for this session's participants to start.
      this.clearRelayQueues(session);

      // Disconnect ALL connections — fault-isolated per connection so one
      // failing disconnect can't strand the remaining connections (same leak
      // class as the audio error above). Intentional: no end-of-session event
      // is sent — the engine has no receiver for it; the socket close itself
      // triggers the engine suspend path.
      for (const [entityId, conn] of session.connections.entries()) {
        try {
          if (this.connectionManager.isConnected(conn.connectionId)) {
            this.connectionManager.disconnectConnection(conn.connectionId);
          }

          // Clean up pending sessions
          this.pendingSessions.delete(entityId);
        } catch (connError) {
          log.warn(`Error tearing down connection ${conn.connectionId} during session stop:`, connError);
        }
      }
    } catch (error) {
      log.error('Error stopping session:', error);
    } finally {
      this.sessions.delete(interactionId);
      this.emit('session:stopped', interactionId);
    }
  }

  /**
   * Deliberate FULL teardown of every session (app background, sync loss).
   *
   * 4-3 (D36) evaluation — flagged (failed) sessions are NOT retained here,
   * on purpose: these triggers are deliberate battery/consistency teardowns,
   * not failures; on foreground/reconnect the screen re-inits (the init
   * effect re-runs on the sync connection), and full teardown is the
   * garbage-collection point for flagged entries of chats that are NOT on
   * screen (the bounded-retention cleaners — navigation-back and the next
   * session:started for the set — only run for open chats).
   */
  async closeAllSessions(): Promise<void> {
    const interactionIds = Array.from(this.sessions.keys());
    await Promise.all(interactionIds.map(id => this.stopInteractionSession(id)));
  }

  // ---------------------------------------------------------------------------
  // sendTextMessage — participant-agnostic broadcast
  // ---------------------------------------------------------------------------

  async sendTextMessage(
    interactionId: string,
    text: string,
    additionalEffects?: any | null,
    replyToMessageId?: string | null
  ): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      throw new Error(`No active session for interaction ${interactionId}`);
    }

    // Disabled conversations cannot send messages.
    await this.assertNotDisabled(session);

    const partnerConnectionIds = this.getPartnerConnectionIds(session);
    if (partnerConnectionIds.length === 0) {
      throw new Error(`No active partner connections for interaction ${interactionId}`);
    }

    // D-35: no SQLite mirror, no app-authored engine id. Mint an app-local
    // optimistic key, register the in-memory pending row so the bubble renders
    // immediately, then fire the WS utterance. The engine discards the id and
    // authors the authoritative row, which the next engine read returns and
    // reconcilePendingMessages drops the pending row against.
    const messageId = this.generatePendingId();

    this.addPendingMessage({
      id: messageId,
      interactionId: session.interactionId,
      entity_id: session.ownEntityId, // Own-entity perspective per D-02/D-35
      sender_entity_id: session.ownEntityId,
      content: text,
      message_type: 'text',
      audio_data: null,
      audio_mime_type: null,
      audio_duration: null,
      image_data: null,
      image_mime_type: null,
      reply_to_message_id: replyToMessageId ?? null,
      created_at: new Date(),
    });
    log.info(`Registered optimistic text message ${messageId} for interaction ${interactionId}`);

    // Participant broadcast (design §A) — see routeOutgoing below.
    const utterance: any = {
      message_id: messageId,
      entity_id: session.ownEntityId,
      content: text,
      type: 'UTTERANCE_COMBINED'
    };

    if (replyToMessageId) {
      utterance.reply_to_message_id = replyToMessageId;
    }

    // Attach additional effects if present
    if (additionalEffects && additionalEffects.emotionEffects && additionalEffects.emotionEffects.length > 0) {
      (utterance as any).additional_effects = additionalEffects;
      log.info(`Sending message ${messageId} with ${additionalEffects.emotionEffects.length} additional emotion effects`);
    }

    // Participant broadcast (design §A): route through the policy instead of
    // partner-connections-only. Sending the SAME payload to the app's OWN
    // (user) session is what makes the engine's Session Utterance Recorder
    // author the user-POV copy; the client-minted message_id is the idempotency
    // key on both sockets. Fire-and-forget as before — no ack is awaited.
    const recipients = this.participantPolicy.routeOutgoing(
      this.routedUtterance(utterance),
      this.broadcastParticipants(session),
    );
    if (recipients.length > 0) {
      this.startLocalThinkingWait(session.interactionId, session);
    }
    try {
      for (const connectionId of recipients) {
        await this.sendUtterance(connectionId, utterance);
      }
    } catch (error) {
      this.endLocalThinkingWait(session.interactionId, true);
      throw error;
    }

    log.info(`Sent message ${messageId} to ${recipients.length} participant(s) for interaction ${interactionId}`);
  }

  /**
   * Forward a text message to a DIFFERENT interaction (participant set)
   * without navigating the UI to that chat.
   *
   * The engine keys sessions by participant set, so multiple sessions can
   * coexist. This method either reuses an already-active session for the
   * target participant set, or starts one in the background and waits for
   * it to become active before sending the message.
   *
   * @param ownEntityId    - The impersonated entity
   * @param participantIds - ALL participants of the target chat (incl. ownEntityId)
   * @param text           - The message content to forward
   */
  async forwardTextMessage(
    ownEntityId: string,
    participantIds: string[],
    text: string
  ): Promise<void> {
    const scope = deriveScopeFromParticipants(participantIds);
    const targetKey = deriveParticipantKey(participantIds, ownEntityId, scope);

    // 1) Reuse an existing ACTIVE session for this participant set.
    for (const [id, session] of this.sessions.entries()) {
      if (session.ownEntityId !== ownEntityId) continue;
      const sessionScope = deriveScopeFromParticipants(session.participantIds);
      const sessionKey = deriveParticipantKey(
        session.participantIds,
        ownEntityId,
        sessionScope,
      );
      if (sessionKey !== targetKey) continue;

      const allActive = Array.from(session.connections.values()).every(
        c => c.status === 'active',
      );
      if (allActive) {
        log.info(`Reusing active session ${id} to forward message`);
        return this.sendTextMessage(id, text);
      }
    }

    // 2) No active session — start one in the background and wait for
    //    session:started (fires when all INIT_ENTITY round-trips complete).
    log.info(`Starting background session to forward message to ${targetKey}`);
    await this.startInteractionSession(ownEntityId, participantIds, 'realistic');

    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.off('session:started', onStarted);
        reject(new Error('Forward session initialization timed out'));
      }, 25000);

      const onStarted = (interactionId: string, session: InteractionSession) => {
        if (session.ownEntityId !== ownEntityId) return;
        const sessionScope = deriveScopeFromParticipants(session.participantIds);
        const sessionKey = deriveParticipantKey(
          session.participantIds,
          ownEntityId,
          sessionScope,
        );
        if (sessionKey !== targetKey) return;

        clearTimeout(timeout);
        this.off('session:started', onStarted);
        this.sendTextMessage(interactionId, text)
          .then(resolve)
          .catch(reject);
      };

      this.on('session:started', onStarted);
    });
  }

  // ---------------------------------------------------------------------------
  // newAudioMessage — creates audio message, requests transcription
  // ---------------------------------------------------------------------------

  async newAudioMessage(
    interactionId: string,
    audioData: string,
    mimeType: string,
    duration: number
  ): Promise<string> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      throw new Error(`No active session for interaction ${interactionId}`);
    }

    // Disabled conversations cannot send messages.
    await this.assertNotDisabled(session);

    log.info(`Starting audio message flow for interaction ${interactionId}`);

    const base64Audio = audioData;

    // D-35: optimistic in-memory audio row (no SQLite mirror). The engine
    // authors the authoritative row only once the combined utterance is sent
    // (handleConfirmAndSendMessage); until then this pending row carries the
    // recorded audio + transcription state.
    const messageId = this.generatePendingId();

    this.addPendingMessage({
      id: messageId,
      interactionId: session.interactionId,
      entity_id: session.ownEntityId, // Own-entity perspective per D-02/D-35
      sender_entity_id: session.ownEntityId,
      content: '',
      message_type: 'audio',
      audio_data: base64Audio,
      audio_mime_type: mimeType,
      audio_duration: duration,
      image_data: null,
      image_mime_type: null,
      reply_to_message_id: null,
      created_at: new Date(),
      transcriptionState: 'pending',
    });
    log.info(`Registered optimistic audio message ${messageId} (awaiting transcription)`);

    try {
      await this.requestTranscription(messageId, interactionId, base64Audio);
    } catch (error) {
      log.error(`Failed to request transcription for ${messageId}:`, error);
    }

    return messageId;
  }

  private async requestTranscription(
    messageId: string,
    interactionId: string,
    base64Audio: string
  ): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      throw new Error(`No session for interaction ${interactionId}`);
    }

    const eventId = this.generateEventId();

    const timeout = setTimeout(() => {
      log.warn(`Transcription timeout for message ${messageId}`);
      session.pendingTranscriptions.delete(messageId);
      this.transcriptionStates.set(messageId, 'failed');
      this.emit('transcription:failed', interactionId, messageId);
    }, 30000);

    session.pendingTranscriptions.set(messageId, {
      messageId,
      interactionId,
      timeout
    });

    this.transcriptionStates.set(messageId, 'pending');

    const event = {
      event_id: eventId,
      event_type: 'STT_INPUT_AUDIO',
      status: 'NEW',
      payload: {
        message_id: messageId,
        audio_data: {
          audio_bytes: base64Audio,
          channels: 1,
          bit_depth: 16,
          sample_rate: 16000
        },
        result_mode: 'return'
      }
    };

    // STT always sent on own entity's connection
    const ownConnection = session.connections.get(session.ownEntityId);
    if (!ownConnection) {
      throw new Error(`No own entity connection for interaction ${interactionId}`);
    }

    await this.connectionManager.sendEvent(
      ownConnection.connectionId,
      event
    );

    log.info(`Sent STT_INPUT_AUDIO for message ${messageId}, event ${eventId}`);
  }

  // ---------------------------------------------------------------------------
  // sendImageMessage — participant-agnostic broadcast
  // ---------------------------------------------------------------------------

  async sendImageMessage(
    interactionId: string,
    imageBase64: string,
    mimeType: string,
    caption?: string
  ): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      throw new Error(`No active session for interaction ${interactionId}`);
    }

    // Disabled conversations cannot send messages.
    await this.assertNotDisabled(session);

    const partnerConnectionIds = this.getPartnerConnectionIds(session);
    if (partnerConnectionIds.length === 0) {
      throw new Error(`No active partner connections for interaction ${interactionId}`);
    }

    // D-35: optimistic in-memory image row (no SQLite mirror).
    const messageId = this.generatePendingId();

    this.addPendingMessage({
      id: messageId,
      interactionId: session.interactionId,
      entity_id: session.ownEntityId,
      sender_entity_id: session.ownEntityId,
      content: caption || '',
      message_type: 'image',
      audio_data: null,
      audio_mime_type: null,
      audio_duration: null,
      image_data: imageBase64,
      image_mime_type: mimeType,
      reply_to_message_id: null,
      created_at: new Date(),
    });
    log.info(`Registered optimistic image message ${messageId} for interaction ${interactionId}`);

    const utterance = {
      message_id: messageId,
      entity_id: session.ownEntityId,
      content: caption || '',
      type: 'UTTERANCE_COMBINED',
      image_data: imageBase64,
      image_mime_type: mimeType
    };

    const recipients = this.participantPolicy.routeOutgoing(
      this.routedUtterance(utterance),
      this.broadcastParticipants(session),
    );
    if (recipients.length > 0) {
      this.startLocalThinkingWait(session.interactionId, session);
    }
    try {
      for (const connectionId of recipients) {
        await this.sendUtterance(connectionId, utterance);
      }
    } catch (error) {
      this.endLocalThinkingWait(session.interactionId, true);
      throw error;
    }

    log.info(`Sent image message ${messageId} to ${recipients.length} participant(s) for interaction ${interactionId}`);
  }

  /**
   * Send one already-transcribed voice message (audio + text) through the
   * chat's own voice-note send path: an optimistic combined pending row, then
   * the same UTTERANCE_COMBINED broadcast handleConfirmAndSendMessage uses.
   * Call-mode open-microphone phrases arrive via streaming STT, so no second
   * STT_INPUT_AUDIO round-trip is needed.
   */
  async sendAudioMessageWithTranscription(
    interactionId: string,
    audioData: string,
    mimeType: string,
    duration: number,
    text: string,
    additionalEffects?: any | null,
  ): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      throw new Error(`No active session for interaction ${interactionId}`);
    }
    await this.assertNotDisabled(session);
    const partnerConnectionIds = this.getPartnerConnectionIds(session);
    if (partnerConnectionIds.length === 0) {
      throw new Error(`No active partner connections for interaction ${interactionId}`);
    }

    const messageId = this.generatePendingId();
    this.addPendingMessage({
      id: messageId,
      interactionId: session.interactionId,
      entity_id: session.ownEntityId,
      sender_entity_id: session.ownEntityId,
      content: text,
      message_type: 'combined',
      audio_data: audioData,
      audio_mime_type: mimeType,
      audio_duration: duration,
      image_data: null,
      image_mime_type: null,
      reply_to_message_id: null,
      created_at: new Date(),
    });
    log.info(
      `Registered optimistic combined voice message ${messageId} for interaction ${interactionId}`,
    );

    const utterance: any = {
      message_id: messageId,
      entity_id: session.ownEntityId,
      content: text,
      type: 'UTTERANCE_COMBINED',
      audio: audioData,
      audio_type: mimeType,
      audio_duration: duration,
    };
    if (additionalEffects && additionalEffects.emotionEffects && additionalEffects.emotionEffects.length > 0) {
      utterance.additional_effects = additionalEffects;
    }

    await this.sendCombinedMessage(interactionId, utterance);
  }

  /**
   * Send a combined utterance (e.g., audio+text) to ALL participant sessions
   * (participant-agnostic broadcast; the own user session included, which lets
   * the engine record the user-POV copy). Used by ChatDetailScreen for the
   * audio confirmation flow (handleConfirmAndSendMessage).
   */
  async sendCombinedMessage(
    interactionId: string,
    utterance: any
  ): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      throw new Error(`No active session for interaction ${interactionId}`);
    }

    const partnerConnectionIds = this.getPartnerConnectionIds(session);
    if (partnerConnectionIds.length === 0) {
      throw new Error(`No active partner connections for interaction ${interactionId}`);
    }

    const recipients = this.participantPolicy.routeOutgoing(
      this.routedUtterance(utterance),
      this.broadcastParticipants(session),
    );
    if (recipients.length > 0) {
      this.startLocalThinkingWait(session.interactionId, session);
    }
    try {
      for (const connectionId of recipients) {
        await this.sendUtterance(connectionId, utterance);
      }
    } catch (error) {
      this.endLocalThinkingWait(session.interactionId, true);
      throw error;
    }

    log.info(`Sent combined message ${utterance.message_id} to ${recipients.length} participant(s) for interaction ${interactionId}`);
  }

  /**
   * Sends an ENTITY_UTTERANCE event over the given connection. Resolves with
   * the generated event_id once the frame is WRITTEN — NOT when the engine
   * processed it; callers that must act on completion (the relay's
   * post-persist UI nudge) consume the engine's ack instead
   * (see registerRelayAckWaiter).
   */
  public async sendUtterance(connectionId: string, utterance: any): Promise<string> {
    const event = {
      event_id: this.generateEventId(),
      event_type: 'ENTITY_UTTERANCE',
      status: 'NEW',
      payload: utterance
    };

    await this.connectionManager.sendEvent(connectionId, event);
    return event.event_id;
  }

  // ---------------------------------------------------------------------------
  // Session accessors
  // ---------------------------------------------------------------------------

  getInteractionSession(interactionId: string): InteractionSession | null {
    return this.sessions.get(interactionId) || null;
  }

  /**
   * Register a conversation as currently open on screen so incoming messages
   * do NOT bump the unread counter (ChatDetailScreen calls this on mount and
   * unregisters on unmount). Uses the participant key (stable identifier).
   */
  registerOpenConversation(participantKey: string): void {
    if (participantKey) this.openConversationKeys.add(participantKey);
  }

  unregisterOpenConversation(participantKey: string): void {
    if (participantKey) this.openConversationKeys.delete(participantKey);
  }

  isConversationOpen(participantKey: string): boolean {
    return this.openConversationKeys.has(participantKey);
  }

  // ---------------------------------------------------------------------------
  // D-35 — optimistic pending-message store
  // ---------------------------------------------------------------------------

  /** The current in-memory pending rows for an interaction (empty if none). */
  getPendingMessages(interactionId: string): PendingMessage[] {
    return this.pendingMessages.get(interactionId) ?? [];
  }

  /** Look up one pending row by its app-local id (across all interactions). */
  getPendingMessage(id: string): PendingMessage | null {
    for (const list of this.pendingMessages.values()) {
      const hit = list.find(m => m.id === id);
      if (hit) return hit;
    }
    return null;
  }

  /** Register an optimistic outgoing row and notify listeners. */
  private addPendingMessage(pending: PendingMessage): void {
    const list = this.pendingMessages.get(pending.interactionId) ?? [];
    list.push(pending);
    this.pendingMessages.set(pending.interactionId, list);
    this.emit('message:pending', pending.interactionId, [...list]);
  }

  /** Patch a pending row in place (content/type/transcription state). */
  private updatePendingMessage(id: string, patch: Partial<PendingMessage>): void {
    for (const [interactionId, list] of this.pendingMessages.entries()) {
      const idx = list.findIndex(m => m.id === id);
      if (idx === -1) continue;
      list[idx] = { ...list[idx], ...patch };
      this.emit('message:pending', interactionId, [...list]);
      return;
    }
  }

  /**
   * Public patch of a pending row — used by ChatDetailScreen's audio-confirm
   * flow to flip an optimistic audio row to the `combined` shape the engine
   * will author (so reconciliation matches it on the next read).
   */
  patchPendingMessage(id: string, patch: Partial<PendingMessage>): void {
    this.updatePendingMessage(id, patch);
  }

  /** Drop a pending row (after its engine-authored counterpart appears). */
  private dropPendingMessage(id: string): void {
    for (const [interactionId, list] of this.pendingMessages.entries()) {
      const next = list.filter(m => m.id !== id);
      if (next.length === list.length) continue;
      if (next.length === 0) this.pendingMessages.delete(interactionId);
      else this.pendingMessages.set(interactionId, next);
      this.emit('message:pending', interactionId, [...next]);
      return;
    }
  }

  /** Remove every pending row for an interaction (chat teardown / clear). */
  clearPendingMessages(interactionId: string): void {
    if (!this.pendingMessages.has(interactionId)) return;
    this.pendingMessages.delete(interactionId);
    this.emit('message:pending', interactionId, []);
  }

  /**
   * D-35 reconciliation. Given the engine-authoritative message list for an
   * interaction, drop every pending row that the engine has authored. Matching
   * is by message type + content + sender + a timing window, because the engine
   * mints its own id and discards the app's `message_id` (see the engine's
   * cognition ENTITY_UTTERANCE handler: `utterance.MessageID =
   * utils.GenerateMessageID()`), and it does NOT echo the user's own utterance
   * back over the WS — so the only authoritative signal is the read.
   *
   * Greedy: each engine row can consume at most one pending row, so two
   * identical pending texts reconcile against two engine rows, not one.
   *
   * @param engineMessages rows from `getRecentConversationMessages`
   */
  reconcilePendingMessages(
    interactionId: string,
    engineMessages: Array<{
      message_type?: string;
      content?: string | null;
      sender_entity_id?: string;
      created_at?: Date | string | null;
    }>,
  ): void {
    const list = this.pendingMessages.get(interactionId);
    if (!list || list.length === 0) return;

    const consumed = new Set<number>();
    const remaining: PendingMessage[] = [];

    for (const pending of list) {
      const matchIdx = engineMessages.findIndex((m, i) => {
        if (consumed.has(i)) return false;
        if ((m.message_type ?? '') !== pending.message_type) return false;
        if ((m.sender_entity_id ?? '') !== pending.sender_entity_id) return false;
        // Content match: exact for non-empty content; media rows compare ''.
        const engineContent = m.content ?? '';
        if (engineContent !== (pending.content ?? '')) return false;
        // Timing: the engine row must be authored at/after the send (allowing a
        // small clock-skew window). created_at may be a Date or ISO string.
        const engineAt = m.created_at ? new Date(m.created_at).getTime() : NaN;
        if (Number.isFinite(engineAt) && engineAt < pending.created_at.getTime() - RECONCILE_SKEW_MS) {
          return false;
        }
        return true;
      });
      if (matchIdx === -1) {
        remaining.push(pending);
      } else {
        consumed.add(matchIdx);
      }
    }

    if (remaining.length === list.length) return; // nothing reconciled
    if (remaining.length === 0) this.pendingMessages.delete(interactionId);
    else this.pendingMessages.set(interactionId, remaining);
    this.emit('message:pending', interactionId, [...remaining]);
  }

  /**
   * The partner entity ids in a session (everything that is NOT the POV /
   * own entity). For a 2-way phone chat this is exactly the one AI partner;
   * for groups it is every other participant. Used by the entity-flag guards
   * (Q8 — mute/disable live on the entity, not conversation settings).
   */
  private partnerEntityIds(session: InteractionSession): string[] {
    return session.participantIds.filter(id => id !== session.ownEntityId);
  }

  /**
   * Is there a live chat avatar stage for any of these entities? The preview
   * handle is deliberately not consulted: nothing here may drive it (7-4e).
   */
  private hasLiveAvatarStage(entityIds: string[]): boolean {
    if (avatarStageActions.getState().stageStatus === STAGE_STATUS.HYDRATING) return true;
    return entityIds.some(id => avatarStageActions.hasStageHandle(id, 'main'));
  }

  /** Dispatch the stage's thinking channel (`TYPING_INDICATOR`) to entity stages. */
  private dispatchStageThinking(
    entityIds: string[],
    thinking: boolean,
    at: number = Date.now(),
  ): void {
    for (const entityId of entityIds) {
      const event: StageEvent = {
        type: 'TYPING_INDICATOR',
        payload: { entity_id: entityId, is_typing: thinking },
        t: at,
      };
      avatarStageActions.dispatchStageEvent(entityId, event);
    }
  }

  /**
   * 7-4e C3 — start (or restart) the app-owned thinking wait at a send. Sets
   * the partner stages' `thinking` true at once and arms the 60s timeout. Only
   * the chat stage is driven (main handle or the bounded hydration queue).
   */
  private startLocalThinkingWait(interactionId: string, session: InteractionSession): void {
    const entityIds = this.getOtherParticipantIds(session);
    if (entityIds.length === 0) return;
    // In call mode the stage is listening / waiting for speech, not thinking.
    if (this.isSessionInCallMode(session)) return;
    if (!this.hasLiveAvatarStage(entityIds)) return;
    const existing = this.localThinkingWaits.get(interactionId);
    if (existing) clearTimeout(existing.timer);
    const timer = setTimeout(() => {
      const ended = this.endLocalThinkingWait(interactionId, true);
      if (ended) {
        log.debug(`Local thinking wait timed out for interaction ${interactionId} — thinking cleared`);
      }
    }, THINKING_WAIT_TIMEOUT_MS);
    this.localThinkingWaits.set(interactionId, { timer, entityIds });
    this.dispatchStageThinking(entityIds, true);
  }

  /**
   * End the app-owned thinking wait if one is active. `clearOnStage` dispatches
   * `thinking=false` to the partner stages; pass false when an engine indicator
   * ends the wait because the engine's own event carries the value and owns the
   * flag from then on.
   */
  private endLocalThinkingWait(interactionId: string, clearOnStage: boolean): boolean {
    const wait = this.localThinkingWaits.get(interactionId);
    if (!wait) return false;
    clearTimeout(wait.timer);
    this.localThinkingWaits.delete(interactionId);
    if (clearOnStage) this.dispatchStageThinking(wait.entityIds, false);
    return true;
  }

  /** Keep a pending thinking wait attached when the session changes its id. */
  private rekeyLocalThinkingWait(oldInteractionId: string, newInteractionId: string): void {
    if (oldInteractionId === newInteractionId) return;
    const wait = this.localThinkingWaits.get(oldInteractionId);
    if (!wait) return;
    this.localThinkingWaits.delete(oldInteractionId);
    this.localThinkingWaits.set(newInteractionId, wait);
  }

  /**
   * Disable guard for the outbound send paths. Throws a friendly error when
   * the partner entity is disabled (entities.is_disabled, Q8) so the UI can
   * surface it without sending. User entities can never be disable targets
   * (A3) — they are excluded by Nature since the partner is always the AI.
   */
  private async assertNotDisabled(session: InteractionSession): Promise<void> {
    for (const partnerId of this.partnerEntityIds(session)) {
      const partner = await getEntity(partnerId);
      if (partner?.is_disabled) {
        throw new Error('This AI is disabled. Enable it to chat again.');
      }
    }
  }

  // ---------------------------------------------------------------------------
  // handleEntityEvent — process incoming WebSocket events
  // ---------------------------------------------------------------------------

  private async handleEntityEvent(
    entityId: string,
    event: any,
    connectionId?: string
  ): Promise<void> {
    log.debug(`handleEntityEvent called for entity ${entityId}, event type: ${event.event_type}, status: ${event.status}`);

    // Relay ack (participant-broadcast §A): the engine acks a relayed
    // utterance SUCCESS only after the Session Utterance Recorder committed
    // the POV row the chat screens read. The `message:received` emitted when
    // the utterance first arrived races that persist (the screen's re-read
    // fetch vs the WS write + engine insert), so re-emit AFTER the ack — keyed
    // by the session's CURRENT interaction id (the canonical swap may have
    // landed between relay and ack). Ack events carry the handler's result
    // payload, not the utterance; the waiter holds the original.
    if (event.status === 'SUCCESS' || event.status === 'ERROR') {
      const waiter = this.relayAckWaiters.get(event.event_id);
      if (waiter) {
        this.relayAckWaiters.delete(event.event_id);
        if (event.status === 'SUCCESS') {
          const ackInteractionId = waiter.session.interactionId;
          if (ackInteractionId) {
            log.info(
              `Relayed utterance ${waiter.payload?.message_id ?? '?'} acked — POV row persisted; nudging UI refresh`,
            );
            this.emit('message:received', ackInteractionId, waiter.payload);
          }
        } else {
          log.warn(
            `Relayed utterance ${waiter.payload?.message_id ?? '?'} errored engine-side — POV row NOT persisted`,
          );
        }
        return;
      }
    }

    // First, try to find in pending sessions (for sessions still initializing)
    let targetSession = this.pendingSessions.get(entityId);
    let interactionSession: InteractionSession | null = null;
    let interactionId: string | null = null;

    // Connection-exact routing (recreation-hijack fix): when the transport
    // tells us WHICH socket delivered the event, resolve the
    // InteractionSession by that exact connection id. Connection ids embed
    // the participant-set key (`entity-<id>-<participantKey>`), so this
    // disambiguates concurrent sessions sharing an entity (every chat
    // contains the own entity, e.g. 'user'). The legacy first-match scan
    // let a STALE session for a deleted partner hijack the new chat's
    // INIT_ENTITY response — the canonical-id swap landed on the wrong
    // session while the live greeting was persisted under the new
    // session's abandoned temp id (observed on device: entity recreated
    // from the chat screen → chat stuck on the preparing bubble with the
    // greeting invisible and connectivity never turning active).
    if (connectionId) {
      for (const [iid, session] of this.sessions.entries()) {
        const conn = session.connections.get(entityId);
        if (conn && conn.connectionId === connectionId) {
          interactionSession = session;
          interactionId = iid;
          break;
        }
      }
      // pendingSessions is keyed by bare entityId — with concurrent
      // sessions the entry may belong to a DIFFERENT chat; only trust it
      // when its connection id matches the delivering socket.
      if (targetSession && targetSession.connectionId !== connectionId) {
        let pendingMatch: EntitySession | undefined;
        for (const ps of this.pendingSessions.values()) {
          if (ps.connectionId === connectionId) {
            pendingMatch = ps;
            break;
          }
        }
        targetSession = pendingMatch;
      }
      if (!interactionSession) {
        // The exact session is gone (torn down between emit and delivery) —
        // the event is stale. Routing it to an unrelated session that
        // happens to contain this entity would reintroduce the hijack.
        log.debug(`Event ${event.event_type} for ${entityId} arrived on unknown connection ${connectionId}, dropping`);
        return;
      }
    } else {
      // Legacy fallback (no connection id from the transport): first
      // session whose connections contain the entity.
      for (const [iid, session] of this.sessions.entries()) {
        if (session.connections.has(entityId)) {
          interactionSession = session;
          interactionId = iid;
          break;
        }
      }
    }

    if (!targetSession && !interactionSession) {
      log.warn(`Received event for unknown entity ${entityId}`);
      return;
    }

    // Handle INIT_ENTITY responses (SUCCESS or ERROR)
    if (event.event_type === 'INIT_ENTITY') {
      await this.handleInitEntityResponse(entityId, event, targetSession ?? null, interactionSession, interactionId ?? '');
      return;
    }

    // Handle scenario generation responses (§2-4) — GENERATE_GREETING and
    // START_NEW_SCENARIO resolve their waiter (the screen awaits the dispatch).
    if (event.event_type === 'GENERATE_GREETING' || event.event_type === 'START_NEW_SCENARIO') {
      this.handleGenerationResponse(entityId, event, interactionSession, interactionId ?? '');
      return;
    }

    // Authored-opening selection (contract 1.15.0) — resolves its own waiter and
    // re-keys the session when the engine forced a new interaction.
    if (event.event_type === 'SELECT_GREETING') {
      this.handleSelectGreetingResponse(entityId, event, interactionSession, interactionId ?? '');
      return;
    }

    // For remaining event types, we need an InteractionSession
    if (!interactionSession || !interactionId) {
      log.debug(`Event ${event.event_type} for ${entityId} - no interaction session yet, ignoring`);
      return;
    }

    // Update last activity on the pending session if found
    if (targetSession) {
      targetSession.lastActivity = Date.now();
    }

    // 7-4e C3: an ERROR-status event for this interaction is a failure of the
    // send/reply — end the app-owned thinking wait so the flag is not stuck.
    if (event.status === 'ERROR') {
      this.endLocalThinkingWait(interactionSession.interactionId, true);
    }

    switch (event.event_type) {
      case 'STT_OUTPUT_TEXT':
        if (event.status === 'NEW') {
          const msgId = event.payload?.message_id;
          if (!msgId) {
            log.warn(`Received STT_OUTPUT_TEXT without message_id, event_id: ${event.event_id}`);
            break;
          }

          const transcriptionRequest = interactionSession.pendingTranscriptions.get(msgId);
          if (transcriptionRequest) {
            clearTimeout(transcriptionRequest.timeout);
            interactionSession.pendingTranscriptions.delete(msgId);
            this.transcriptionStates.delete(msgId);

            const text = event.payload?.content || '';
            log.info(`Received STT transcription for message ${msgId}: "${text}"`);

            // D-35: patch the in-memory pending row. The engine authors the
            // authoritative row only when the combined utterance is sent.
            this.updatePendingMessage(msgId, { content: text, transcriptionState: undefined });

            this.emit('transcription:completed',
              transcriptionRequest.interactionId,
              msgId,
              text
            );
          } else {
            log.warn(`Received STT_OUTPUT_TEXT for unknown message_id: ${msgId}`);
          }
        }
        break;

      case 'ENTITY_UTTERANCE': {
        // The reply's utterance arriving is one of the four ends of the
        // app-owned thinking wait (7-4e C3). Ignore the user's own echo/acks.
        const utteranceEntityId =
          typeof event.payload?.entity_id === 'string' && event.payload.entity_id !== ''
            ? event.payload.entity_id
            : entityId;
        const isNewUtterance = !event.status || event.status === 'NEW';
        if (isNewUtterance && utteranceEntityId !== interactionSession.ownEntityId) {
          this.endLocalThinkingWait(interactionSession.interactionId, true);
        }
        // Handle incoming messages (pass the RECEIVING session's entity: the
        // relay direction is decided by which entity's session emitted this).
        await this.handleIncomingMessage(interactionSession, interactionId, event, entityId);
        // Phase 3-3 parity: the utterance opens the stage's speaking window.
        await this.handleAvatarEngineEvent(entityId, event, connectionId);
        break;
      }

      case 'ENTITY_UTTERANCE_EDIT':
        await this.handleIncomingMessageEdit(interactionSession, interactionId, event);
        await this.handleAvatarEngineEvent(entityId, event, connectionId);
        break;

      case 'TTS_PLAY_HELD': {
        // Backchannel gate: the engine names a held reply to play in full.
        if (event.status && event.status !== 'NEW') break;
        const messageId =
          typeof event.payload?.message_id === 'string' ? event.payload.message_id : '';
        if (!messageId) {
          log.warn(
            `Received TTS_PLAY_HELD without message_id in interaction ${interactionId}, event_id: ${event.event_id}`,
          );
          break;
        }
        const heldEntityId =
          typeof event.payload?.entity_id === 'string' && event.payload.entity_id !== ''
            ? event.payload.entity_id
            : entityId;
        this.emit('playback:play-held', interactionId, messageId, heldEntityId);
        break;
      }

      case 'TYPING_INDICATOR':
        // Handle typing indicator
        const isTyping = event.payload?.is_typing || false;
        this.emit('typing:indicator', interactionId, entityId, isTyping);
        // 7-4e C3: once an engine indicator arrives, the engine's events own the
        // thinking flag — end the app-owned wait without overriding its value.
        this.endLocalThinkingWait(interactionSession.interactionId, false);
        // Phase 3-3 parity: thinking accent on the live stage.
        await this.handleAvatarEngineEvent(entityId, event, connectionId);
        break;

      // ── Stage activity channels (phase 3-3 desktop parity) ─────────────
      // The engine emits these for real turns; the dev endpoint
      // (`POST /api/development/avatar/stage-input`) emits the same shapes,
      // which is how the pilot drives them without a provider.
      case 'STT_SPEECH_STARTED':
      case 'STT_SPEECH_STOPPED':
      case 'STT_START_LISTEN':
      case 'STT_STOP_LISTEN':
      case 'host/viseme':
      case 'host/playback':
        await this.handleAvatarEngineEvent(entityId, event, connectionId);
        break;

      case 'RECORDING_INDICATOR': {
        this.emit(
          'recording:indicator',
          interactionId,
          event.payload.entity_id,
          event.payload.is_recording
        );
        const recordingEntityId =
          typeof event.payload?.entity_id === 'string' && event.payload.entity_id !== ''
            ? event.payload.entity_id
            : entityId;
        if (
          this.callModeEntityIds.has(recordingEntityId) ||
          this.isSessionInCallMode(interactionSession)
        ) {
          // Call mode: an open microphone is listening, not thinking. The
          // indicator is still announced on the event bus for UI state, but it
          // is not forwarded as the stage's TYPING_INDICATOR / thinking channel.
          this.endLocalThinkingWait(interactionSession.interactionId, true);
          break;
        }
        // 7-4e C2/C3: audio mode's indicator drives the stage's thinking; it is
        // also an engine indicator, so it takes ownership of the flag.
        this.endLocalThinkingWait(interactionSession.interactionId, false);
        await this.handleAvatarEngineEvent(entityId, event, connectionId);
        break;
      }

      case 'SET_REPLY_MODE':
        // The server should never broadcast SET_REPLY_MODE to clients.
        // Log a warning in case this ever happens unexpectedly.
        log.warn(`Received unexpected SET_REPLY_MODE from server for entity ${entityId} in interaction ${interactionId} — dropping event (server should not broadcast SET_REPLY_MODE)`);
        break;

      // ── Avatar stage wiring (avatar feature 5-1) ───────────────────────
      // The face/appearance events feed the avatar stage. The parsing rules
      // live in `services/avatar/avatarStageEvents.ts` (pure, desktop-parity),
      // the side effects here: store cache + the dispatch-queue seam, and the
      // register handshake answer on the delivering socket.
      case 'AI_EXPRESSION_UPDATE':
      case 'APPEARANCE_UPDATE':
      case 'EXPRESSION_SET':
      case 'AVATAR_V1_REQUEST_CAPABILITIES':
      case 'AVATAR_V1_PRESENCE_REJECTED':
        await this.handleAvatarEngineEvent(entityId, event, connectionId);
        break;

      default:
        log.debug(`Unhandled entity event type: ${event.event_type}`);
    }
  }

  /**
   * Route one avatar engine event (avatar feature 5-1, desktop 4-1 parity).
   *
   * `AI_EXPRESSION_UPDATE` → store chip feed + stage event;
   * `APPEARANCE_UPDATE`    → stage event + forced snapshot refresh (the engine
   *                          just changed what `…/state` says);
   * `EXPRESSION_SET`       → stage vocabulary preload;
   * `AVATAR_V1_REQUEST_CAPABILITIES` → answer with the register payloads when
   *                          the bound appearance DECLARES its key list (the
   *                          literal `"null"` means "every profile key" — those
   *                          keys are not on the wire, so the presence stays
   *                          silent and the engine keeps owning the set);
   * `AVATAR_V1_PRESENCE_REJECTED` → diagnostic only (a newer session claimed
   *                          this plugin id);
   * `ENTITY_UTTERANCE[_EDIT]`, the four `STT_*` events, `TYPING_INDICATOR`,
   * `RECORDING_INDICATOR` (mapped to the stage's thinking channel), `host/viseme`
   * and `host/playback` → stage activity/mouth channels (phase 3-3 desktop
   *                          parity; dispatched to the session entity when the
   *                          payload omits `entity_id`).
   *
   * Never throws into the socket path: a malformed payload is logged and
   * dropped, exactly like the desktop host.
   */
  private async handleAvatarEngineEvent(
    entityId: string,
    event: any,
    connectionId?: string,
  ): Promise<void> {
    const type = typeof event?.event_type === 'string' ? event.event_type : '';
    const targetEntityId =
      typeof event?.payload?.entity_id === 'string' && event.payload.entity_id !== ''
        ? event.payload.entity_id
        : entityId;
    const plan = parseAvatarEngineEvent(type, event?.payload, Date.now());
    if (!plan) {
      log.warn(`Avatar event ${type} for ${entityId} had an unusable payload — dropped`);
      return;
    }

    switch (plan.kind) {
      case 'expression':
        avatarStageActions.setEntityExpression(targetEntityId, plan.payload);
        avatarStageActions.dispatchStageEvent(targetEntityId, plan.stageEvent);
        // The motion probe (engine dev route, stage 0.14.0) is a stage-local
        // action forwarded to the chat stage only (never the preview handle);
        // without the field the stage's probe is left untouched.
        if (plan.payload.pose_probe) {
          avatarStageActions.dispatchStageEvent(targetEntityId, {
            type: 'setPoseProbe',
            payload: poseProbeStagePayload(plan.payload.pose_probe),
          });
        }
        break;

      case 'appearance': {
        // Phase 8-3/8-6: a reveal note rides on the update only when the
        // character's reply did not mention the outfit; without one the chat
        // shows no second line (and an earlier note is cleared).
        avatarStageActions.setEntityRevealNote(
          targetEntityId,
          plan.payload.note ?? null,
          plan.payload.appearance_id,
        );
        avatarStageActions.dispatchStageEvent(targetEntityId, plan.stageEvent);
        // The engine repointed the binding: refresh the cached snapshot so the
        // mode pill's appearance count and the next mount agree with it.
        try {
          await avatarStageActions.ensureAvatarState(
            targetEntityId,
            getEntityAvatarState,
            { force: true },
          );
        } catch (error) {
          log.warn(`Avatar snapshot refresh after APPEARANCE_UPDATE failed: ${String(error)}`);
        }
        break;
      }

      case 'expression-set':
        avatarStageActions.setEntityExpressionSet(targetEntityId, event?.payload);
        avatarStageActions.dispatchStageEvent(targetEntityId, plan.stageEvent);
        break;

      case 'request-capabilities': {
        const requestEntityId = plan.entityId || targetEntityId;
        let snapshot: AvatarStateSnapshot | undefined =
          avatarStageActions.getState().snapshotCache[requestEntityId];
        if (!snapshot) {
          try {
            snapshot =
              (await avatarStageActions.ensureAvatarState(
                requestEntityId,
                getEntityAvatarState,
              )) ?? undefined;          } catch (error) {
            log.warn(`Avatar state fetch for register handshake failed: ${String(error)}`);
          }
        }
        const register = buildRegisterPayloads(snapshot ?? null, APP_AVATAR_PLUGIN_ID);
        if (register.messages.length === 0) {
          log.debug(
            `Avatar register skipped for ${requestEntityId} (${register.reason}) — staying silent`,
          );
          break;
        }
        if (!connectionId) {
          log.warn(`Avatar register for ${requestEntityId} has no delivering socket — dropped`);
          break;
        }
        for (const message of register.messages) {
          await this.connectionManager.sendEvent(connectionId, {
            event_id: this.generateEventId(),
            event_type: message.eventType,
            status: 'NEW',
            payload: message.payload,
          });
        }
        log.info(
          `Avatar register answered for ${requestEntityId} as ${register.pluginId} ` +
            `(${register.messages.length} message(s), set "${register.expressionSet}")`,
        );
        break;
      }

      case 'presence-rejected':
        log.warn(
          `Avatar presence ${plan.pluginId || '?'} rejected for ${plan.entityId || targetEntityId}: ` +
            `${plan.reason || 'no reason given'}`,
        );
        break;

      case 'stage-event':
        avatarStageActions.dispatchStageEvent(targetEntityId, plan.stageEvent);
        break;

      default:
        break;
    }
  }

  /**
   * Handle INIT_ENTITY response.
   * Per D-03/D-32/D-35: extracts interaction_id, creates local Interaction record,
   * replaces temp UUIDv7.
   */
  private async handleInitEntityResponse(
    entityId: string,
    event: any,
    targetSession: EntitySession | null,
    interactionSession: InteractionSession | null,
    interactionId: string
  ): Promise<void> {
    if (event.status === 'SUCCESS') {
      log.info(`INIT_ENTITY SUCCESS for ${entityId}`);

      // Update the pending/individual session
      if (targetSession) {
        targetSession.sessionId = event.payload.session_id;
        targetSession.status = 'active';
        log.info(`Session activated: ${entityId} -> session_id=${event.payload.session_id}`);

        // Update capabilities from backend response (if provided)
        if (event.payload.capabilities && Array.isArray(event.payload.capabilities)) {
          targetSession.capabilities = event.payload.capabilities;
          log.info(`Entity capabilities updated for ${entityId}: ${event.payload.capabilities.join(', ')}`);
        }

        // Log if session was resumed from a suspended state
        if (event.payload.resumed) {
          log.info(`Session ${entityId} was RESUMED from suspended state on Soulbits Engine`);
          targetSession.resumed = true;
        }
      }

      // Update the connection status in the InteractionSession
      if (interactionSession) {
        // 4-3 (D36): a late SUCCESS after a transient flag (e.g. a recovery
        // re-send racing the fail path) means the engine accepted the session
        // — the terminal marker must not outlive it.
        if (interactionSession.failed) {
          log.info(`INIT_ENTITY SUCCESS for previously flagged session (interaction ${interactionId}) — clearing failed marker`);
          interactionSession.failed = undefined;
        }

        // Render-only greeting support (§1-10): surface `has_first_mes` from
        // the INIT_ENTITY SUCCESS payload so ChatDetailScreen can branch
        // synchronously (GreetingBubble vs EmptyChatCTA). The greeting itself
        // is NOT fabricated here — the engine delivers it as a normal
        // message_type="greeting" message via the message-load/sync path.
        // Read BEFORE the all-active check so the value is on the session by
        // the time session:started emits (which carries the session object).
        //
        // The engine serializes the field with omitempty (pinned by its
        // TestInitEntityResponse_HasFirstMesJSONShape): a SUCCESS payload
        // WITHOUT `has_first_mes` means FALSE for the entity that has the card.
        // Mapping absence to false is what lets the empty-chat UI reveal for
        // cards with no authored first_mes — treating absence as "unknown" left
        // those chats on the splash forever (no message can ever arrive for
        // them).
        //
        // O-3: INIT_ENTITY is sent for EVERY participant, including the user
        // persona, whose response never carries `has_first_mes` (it has no
        // card). Recording every response used to let the persona's false
        // overwrite the AI partner's true. Only the AI partner's INIT may set
        // the chat-level value; each entity's answer is kept in the per-entity
        // map.
        //
        // The persona is the session's own entity (the app always impersonates
        // a user persona), so "the AI partner" is every NON-own participant.
        // Do NOT key this on the `cognition` capability: a card-only entity
        // created through `POST /api/entities` has provider-disabled modules,
        // advertises e.g. `["backend"]` without `cognition`, yet still has an
        // authored first_mes and the engine delivers it (2-7 §1.2 point 3).
        // Requiring `cognition` silently discarded that true signal and the
        // chat-start picker never opened on a fresh pilot chat.
        const entityHasFirstMes = event.payload?.has_first_mes === true;
        const responseCapabilities = Array.isArray(event.payload?.capabilities)
          ? (event.payload.capabilities as string[])
          : null;
        const isAiPartner = entityId !== interactionSession.ownEntityId;
        interactionSession.hasFirstMesByEntity = {
          ...(interactionSession.hasFirstMesByEntity ?? {}),
          [entityId]: entityHasFirstMes,
        };
        if (isAiPartner) {
          interactionSession.hasFirstMes = entityHasFirstMes;
          log.info(
            `Entity ${entityId} reports has_first_mes=${entityHasFirstMes} (interaction ${interactionId})`,
          );
        } else {
          log.info(
            `Ignoring has_first_mes from own (persona) INIT response for ${entityId} (interaction ${interactionId})`,
          );
        }

        const connection = interactionSession.connections.get(entityId);
        let flushedRelayPayload: any | null = null;
        if (connection) {
          // Participant broadcast: the engine advertises this session's modules
          // here ('cognition' present = it authors its own POV; a user persona
          // has none, so relayed utterances are recorded for it engine-side).
          connection.capabilities = responseCapabilities ? [...responseCapabilities] : [];
          connection.status = 'active';
          log.info(`Connection status updated to 'active' for ${entityId} in interaction ${interactionId}`);

          // Relay readiness: utterances (a greeting, a fast reply) may have
          // arrived before this participant finished INIT. Now that the engine
          // holds its session + resolved interaction, deliver them.
          flushedRelayPayload = await this.flushRelayQueue(connection.connectionId, interactionSession);
        }

        // If THIS is the own entity's response, swap the temp interactionId for
        // the engine's canonical one (D-03/D-35). The ENGINE authors the
        // interaction row — the app no longer creates a local Interaction.
        if (entityId === interactionSession.ownEntityId) {
          const canonicalInteractionId = event.payload.interaction_id;
          if (canonicalInteractionId && canonicalInteractionId !== interactionSession.interactionId) {
            log.info(`Replacing temp interactionId ${interactionSession.interactionId} with canonical ${canonicalInteractionId}`);

            const oldInteractionId = interactionSession.interactionId;

            interactionSession.interactionId = canonicalInteractionId;

            // Re-key the sessions map.
            this.sessions.delete(oldInteractionId);
            this.sessions.set(canonicalInteractionId, interactionSession);

            // D-35: carry over any optimistic pending rows registered under the
            // temp id so a message sent during the init window is not orphaned.
            const carriedPending = this.pendingMessages.get(oldInteractionId);
            if (carriedPending) {
              this.pendingMessages.delete(oldInteractionId);
              this.pendingMessages.set(canonicalInteractionId, carriedPending);
            }
            this.rekeyLocalThinkingWait(oldInteractionId, canonicalInteractionId);
          }
        }

        // Check if ALL connections are now active → emit 'session:started'
        let allActive = true;
        for (const [, conn] of interactionSession.connections) {
          if (conn.status !== 'active') {
            allActive = false;
            break;
          }
        }

        if (allActive && !interactionSession.started) {
          interactionSession.started = true;
          log.info(`All connections active for interaction ${interactionSession.interactionId} — emitting session:started`);

          // Remove from pending sessions now that all are fully active
          for (const pid of interactionSession.participantIds) {
            this.pendingSessions.delete(pid);
          }

          this.emit('session:started', interactionSession.interactionId, interactionSession);

          // Task 3-4: no sync trigger — the engine management API is the data
          // layer; ChatDetailScreen reads the engine directly on open.
        } else {
          const statuses = Array.from(interactionSession.connections.entries())
            .map(([eid, conn]) => `${eid}=${conn.status}`)
            .join(', ');
          log.info(`Interaction session partially active: ${statuses}`);
        }

        // Participant broadcast: a flushed relay means a POV row was just
        // handed to the engine AFTER the originating `message:received` already
        // asked the screen to re-read (the greeting/response raced this INIT).
        // Nudge the UI once more, now keyed by the canonical own interaction id,
        // so the newly recorded user-POV row is picked up without a remount.
        if (flushedRelayPayload) {
          this.emit(
            'message:received',
            interactionSession.interactionId,
            flushedRelayPayload,
          );
        }
      } else {
        log.info(`Session ${entityId} activated, waiting for InteractionSession to be created`);
      }
    } else if (event.status === 'ERROR') {
      log.error(`INIT_ENTITY ERROR for ${entityId}:`, event.payload);

      // Mark target session as failed
      if (targetSession) {
        targetSession.status = 'disconnected';
        this.pendingSessions.delete(entityId);
      }

      // If we have an interaction session, handle error
      if (interactionSession && interactionId) {
        const rawMessage = event.payload?.error || 'Session initialization failed';
        // 4-3 (D35): the structured `error_code` (engine phase 1-3) is the
        // canonical classifier — free-text `error` is brittle against engine
        // copy changes. When the code is present it ALSO becomes the surfaced
        // error string, so downstream consumers (ChatDetail banner hint)
        // classify without free-text matching. Old engines (no field) fall
        // back to string equality with today's constants.
        const errorCode =
          typeof event.payload?.error_code === 'string' && event.payload.error_code.length > 0
            ? event.payload.error_code
            : null;
        const errorMessage = errorCode ?? rawMessage;

        // Track E — INIT_ENTITY ingestion-error recovery. CreateAIScreen syncs
        // new entities fire-and-forget; when the chat is opened before the
        // engine ingested the entity, the engine rejects INIT_ENTITY with an
        // "entity not defined"-class error. Instead of tearing the session down
        // instantly (and letting context-level retries re-send INIT_ENTITY
        // WITHOUT syncing, failing identically every time), re-sync + re-send
        // INIT_ENTITY, bounded by MAX_INIT_ENTITY_RETRIES. Only after exhausting
        // the retries (or for non-ingestion errors) does the session fail.
        // D35: classification prefers the structured `error_code` (when
        // present) over string equality — see classifyInitEntityError.
        const { isIngestionError, isDisabledError } = classifyInitEntityError(event.payload, rawMessage);
        const retryCount = interactionSession.initRetryCount ?? 0;
        if (isDisabledError) {
          // Terminal (A3/Q8): a disabled AI entity is off — re-syncing will NOT
          // clear `is_disabled`, so NO recovery retries. Fail immediately with
          // the honest error; the UI (ChatDetailScreen) keys off the
          // 'entity_disabled' session:error to show the disabled-partner toast
          // + navigate to the AI profile (which offers the enable action).
          log.info(`INIT_ENTITY rejected for ${entityId}: entity disabled (${errorMessage}) — no recovery attempted (interaction ${interactionId})`);
          this.failInteractionSession(interactionId, interactionSession, errorMessage);
          return;
        }
        if (isIngestionError && retryCount < MAX_INIT_ENTITY_RETRIES) {
          interactionSession.initRetryCount = retryCount + 1;
          log.info(`INIT_ENTITY rejected by engine for ${entityId} (${errorMessage}) — recovery attempt ${interactionSession.initRetryCount}/${MAX_INIT_ENTITY_RETRIES} (interaction ${interactionId})`);

          // Fire-and-forget recovery (non-blocking): any throw inside recovery
          // is logged and falls through to the normal teardown path.
          this.recoverInitEntity(entityId, interactionSession, interactionId).catch((err) => {
            log.error(`INIT_ENTITY recovery failed for ${entityId} (interaction ${interactionId}):`, err);
            this.failInteractionSession(interactionId, interactionSession, errorMessage);
          });
          return;
        }

        // Normal failure path: retry cap reached, non-ingestion error, or the
        // recovery above threw — emit session:error + tear down.
        this.failInteractionSession(interactionId, interactionSession, errorMessage);
      }
    }
  }

  /**
   * Emit session:error and FLAG a terminal failure on the interaction session.
   * Shared by the INIT_ENTITY ERROR branch, the recovery-failure path, the
   * transport error path and the own-entity disconnect path.
   *
   * 4-3 (D36): this used to DELETE the session — the deletion site that left
   * ChatDetail stuck on the amber "Connecting…" dot forever (the context init
   * timer found no session and silently stopped retrying). Instead the session
   * is now flagged (`failed` marker) and RETAINED so the context retry/timer
   * machinery and the UI observe the terminal state; `isSessionActive` stays
   * false for a flagged session and Retry replaces the entry
   * (startInteractionSession purges flagged same-participant-set entries).
   * Sockets are still torn down — retention is a marker, not a live session.
   */
  private failInteractionSession(
    interactionId: string,
    interactionSession: InteractionSession,
    errorMessage: string
  ): void {
    // 7-4e C3: a failure of the reply/session ends the app-owned thinking wait.
    this.endLocalThinkingWait(interactionSession.interactionId, true);
    // Flag BEFORE the emission so listeners observe a consistent object.
    interactionSession.failed = { error: errorMessage, at: Date.now() };
    this.emit('session:error', interactionId, errorMessage);
    this.cancelReconnectsForInteraction(interactionId);
    this.clearRelayQueues(interactionSession);

    // Disconnect all connections for this interaction. The statuses are also
    // reset so a retained flagged session can never pass an all-active check
    // (belt-and-braces: the context's isSessionActive already gates on the
    // failed marker, and stale 'active' statuses would otherwise let
    // forwardTextMessage reuse a dead session).
    for (const [, conn] of interactionSession.connections) {
      conn.status = 'disconnected';
      if (this.connectionManager.isConnected(conn.connectionId)) {
        this.connectionManager.disconnectConnection(conn.connectionId);
      }
    }

    // Clean up pending sessions
    for (const pid of interactionSession.participantIds) {
      this.pendingSessions.delete(pid);
    }
  }

  /**
   * Track E — INIT_ENTITY engine-rejection recovery. Best-effort: create a
   * fresh entity connection for that entity → re-send INIT_ENTITY. Fire-and-
   * forget from the ERROR branch; any throw here is caught there and falls
   * through to the normal teardown.
   *
   * Task 3-4: the entity is authored directly on the engine at create time (the
   * management API is the data layer), so there is no sync re-push to perform —
   * only the connection re-dial + re-send remain.
   */
  private async recoverInitEntity(
    entityId: string,
    session: InteractionSession,
    interactionId: string
  ): Promise<void> {
    log.info(`INIT_ENTITY recovery for ${entityId} (interaction ${interactionId}): re-sending INIT_ENTITY (attempt ${session.initRetryCount}/${MAX_INIT_ENTITY_RETRIES})`);

    // Create a fresh entity connection for this entity.
    const connection = session.connections.get(entityId);
    if (!connection) {
      throw new Error(`No connection found for ${entityId} during INIT_ENTITY recovery`);
    }

    const { url: wsUrl, mode } = await this.resolveLocalWs();
    if (!wsUrl) {
      throw new Error('No connection URL available for INIT_ENTITY recovery');
    }

    await this.connectionManager.createConnection(
      connection.connectionId,
      'entity',
      wsUrl,
      mode as any,
      entityId,
    );

    // 3) Re-send INIT_ENTITY (honors session.replyMode + participant list).
    await this.sendInitEntityForEntity(entityId, session);

    log.info(`INIT_ENTITY re-sent for ${entityId} after recovery sync (attempt ${session.initRetryCount}/${MAX_INIT_ENTITY_RETRIES})`);
  }

  /**
   * Transport-error path (ConnectionManager 'error:entity'). Guard: when the
   * incoming error carries an app-level engine event (BaseWebSocketConnection
   * emits BOTH 'event' and 'error' for an ERROR-status message), defer to the
   * event-path recovery (handleEntityEvent → handleInitEntityResponse) instead
   * of tearing the session down — the bug that defeated recovery. Genuine
   * transport errors (no attached event) stay fatal.
   */
  private async handleEntityConnectionError(entityId: string, error: any): Promise<void> {
    // App-level ERROR events (INIT_ENTITY, scenario generation, greeting
    // selection) are emitted BOTH as a transport error and as a normal event by
    // BaseWebSocketConnection. The event path owns their recovery/waiter
    // rejection; tearing the ENTIRE interaction session down here turned a
    // failed GENERATE_GREETING into a "Couldn't connect" banner. Genuine
    // transport errors (no attached app event) stay fatal.
    const attachedEventType = error?.event?.event_type;
    if (
      attachedEventType === 'INIT_ENTITY' ||
      attachedEventType === 'GENERATE_GREETING' ||
      attachedEventType === 'START_NEW_SCENARIO' ||
      attachedEventType === 'SELECT_GREETING'
    ) {
      log.info(
        `Transport error for ${entityId} carries a ${attachedEventType} app event — deferring to the event path`,
      );
      return;
    }

    log.error(`Entity connection error for ${entityId}:`, error);

    // Find the InteractionSession that contains this entity's connection.
    for (const [interactionId, session] of this.sessions.entries()) {
      const connection = session.connections.get(entityId);
      if (!connection) continue;

      this.failInteractionSession(interactionId, session, error?.message || 'Entity connection error');
      return;
    }

    // No matching interaction session — drop any pending session for this entity.
    if (this.pendingSessions.has(entityId)) {
      const pending = this.pendingSessions.get(entityId)!;
      pending.status = 'disconnected';
      this.pendingSessions.delete(entityId);
    }
  }

  // ---------------------------------------------------------------------------
  // Incoming message handling
  // ---------------------------------------------------------------------------

  private async handleIncomingMessage(
    interactionSession: InteractionSession,
    interactionId: string,
    event: any,
    receivingEntityId: string,
  ): Promise<void> {
    try {
      log.info(`Incoming message from ${event.entity_id} in interaction ${interactionId}`);

      // Only NEW utterances drive the UI refresh + relay. SUCCESS/ERROR copies
      // are acks of events this app sent (relay acks are intercepted in
      // handleEntityEvent; acks of our own outgoing sends carry the handler's
      // result payload, not an utterance, and must not leak into the UI). A
      // missing status is tolerated as NEW (the wire always carries status;
      // historical callers omitted it).
      if (event.status && event.status !== 'NEW') {
        log.debug(`Ignoring non-NEW ENTITY_UTTERANCE (${event.status}) in interaction ${interactionId}`);
        return;
      }

      const incomingMessageId =
        typeof event.payload?.message_id === 'string' ? event.payload.message_id : '';
      const incomingAudioFile =
        typeof event.payload?.audio_file === 'string' ? event.payload.audio_file : '';
      if (incomingMessageId && incomingAudioFile) {
        this.messageAudioFiles.set(incomingMessageId, incomingAudioFile);
        if (this.messageAudioFiles.size > 200) {
          const oldest = this.messageAudioFiles.keys().next().value;
          if (oldest !== undefined) this.messageAudioFiles.delete(oldest);
        }
      }
      // Utterance ingestion path (2-2c): a live incoming utterance from the
      // partner arrived from this version on, so mark it tracked. Older rows
      // (never seen live) are never tracked by the sync observer.
      const incomingSenderId =
        typeof event.payload?.entity_id === 'string' && event.payload.entity_id !== ''
          ? event.payload.entity_id
          : event.entity_id;
      if (
        incomingMessageId &&
        incomingSenderId &&
        incomingSenderId !== interactionSession.ownEntityId
      ) {
        await markMessageTracked(incomingMessageId, { force: true });
      }

      // Disabled entities cannot RECEIVE messages either — drop before they
      // reach the database (defense-in-depth; primary enforcement is the
      // engine-side INIT_ENTITY rejection, 4-3). Q8: the disabled flag lives
      // on the partner entity.
      const partnerEntity = await getEntity(event.entity_id);
      if (partnerEntity?.is_disabled) {
        log.info(`Dropping incoming message from ${event.entity_id}: entity is disabled`);
        return;
      }

      // Unread is DERIVED from conversation_messages.is_read (A5/A2) — there is
      // no counter to increment here anymore. The ChatList badge recomputes from
      // the message rows, so a live increment is unnecessary AND would race the
      // derived count. The open-conversation guard lives at the badge seam in
      // ChatListScreen, not here.

      // D-35: the engine authors conversation_messages — the app no longer
      // mirrors incoming utterances into SQLite. The event simply drives a UI
      // refresh; ChatDetailScreen re-reads the authoritative rows from the
      // engine and reconciles any pending outgoing rows against them.
      //
      // Participant broadcast (design §A): the UI event is keyed by the OWN
      // session's interaction id — the user-POV id ChatDetailScreen's guard
      // compares against (its route id). The receiving socket may belong to a
      // different POV (the character's), whose engine interaction id must not
      // leak into the app's per-POV session key.
      this.emit(
        'message:received',
        interactionSession.interactionId || interactionId,
        event.payload,
      );

      // Relay the SAME utterance to the other local participant sessions
      // (notably the user session → engine Session Utterance Recorder). Only a
      // cognition-bearing origin relays (directional rule, see ChatroomPolicy);
      // a duplicate origin delivery is never relayed twice.
      const originMessageId =
        typeof event.payload?.message_id === 'string' ? event.payload.message_id : '';
      const isNewOrigin = this.rememberRelayOrigin(originMessageId);
      if (isNewOrigin && event.status === 'NEW') {
        await this.relayIncomingUtterance(
          interactionSession,
          receivingEntityId || event.entity_id,
          event,
        );
      }
    } catch (error) {
      log.error('Failed to handle incoming message:', error);
      // 7-4e C3: a reply that failed to process ends the app-owned wait too.
      this.endLocalThinkingWait(interactionSession.interactionId, true);
    }
  }

  private async handleIncomingMessageEdit(
    interactionSession: InteractionSession,
    interactionId: string,
    event: any
  ): Promise<void> {
    try {
      const messageId = event.payload?.message_id || event.payload?.edit_of_message_id;
      const newContent = event.payload?.content;

      if (!messageId || !newContent) {
        log.warn(`Received ENTITY_UTTERANCE_EDIT without message_id or content, event_id: ${event.event_id}`);
        return;
      }

      log.info(`Processing message edit for ${messageId}: new content length=${newContent.length}`);

      // Update the existing message in the database
      await updateConversationMessage(messageId, {
        content: newContent,
        is_edited: true,
      });

      // Emit event so UI can re-render if this chat is open
      this.emit('message:edited', interactionId, {
        message_id: messageId,
        content: newContent,
        is_edited: true,
        edit_of_message_id: event.payload?.edit_of_message_id,
      });

    } catch (error) {
      log.error('Failed to handle incoming message edit:', error);
    }
  }

  // ---------------------------------------------------------------------------
  // Retry transcription
  // ---------------------------------------------------------------------------

  async retryTranscription(messageId: string, interactionId: string): Promise<void> {
    const session = this.sessions.get(interactionId);
    if (!session) {
      throw new Error(`No active session for interaction ${interactionId}`);
    }

    const ownConnection = session.connections.get(session.ownEntityId);
    if (!ownConnection || ownConnection.status !== 'active') {
      throw new Error(`No active own entity connection for interaction ${interactionId}`);
    }

    log.info(`Retrying transcription for message ${messageId}`);

    // Clear failed state
    this.transcriptionStates.delete(messageId);

    // D-35: the audio lives on the in-memory pending row (the engine has no
    // app-facing message read, and the app no longer mirrors messages).
    const message = this.getPendingMessage(messageId);

    if (!message || !message.audio_data) {
      throw new Error('Message not found or has no audio data');
    }

    // Request transcription using existing logic
    await this.requestTranscription(messageId, interactionId, message.audio_data);
  }

  // ---------------------------------------------------------------------------
  // Public state queries
  // ---------------------------------------------------------------------------

  /**
   * Check if a message has a failed transcription
   */
  isTranscriptionFailed(messageId: string): boolean {
    return this.transcriptionStates.get(messageId) === 'failed';
  }

  // ---------------------------------------------------------------------------
  // Utility
  // ---------------------------------------------------------------------------

  private generateEventId(): string {
    return `evt_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /** App-local optimistic message key (never an engine-shaped id). */
  private generatePendingId(): string {
    this.pendingCounter += 1;
    return `pending-${Date.now()}-${this.pendingCounter}`;
  }

}

export default EntitySessionService.getInstance();
