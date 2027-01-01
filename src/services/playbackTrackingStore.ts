/**
 * Local playback tracking table (realtime-stage 2-2c / 2-5).
 *
 * The app is the source of what it played. This small table records, per
 * message id, whether the message arrived from this app version on
 * (`tracked`), whether the app sent `TTS_PLAYBACK_STARTED` (`started`) and
 * whether it already sent an interruption signal (`reported` — held, cut or
 * unheard).
 *
 * Durability: AsyncStorage (`@soulbits_playback_tracking_v1`), written through
 * a serialized in-memory mirror so concurrent callers cannot lose updates and
 * the store survives an app restart. A message that arrived before this
 * version is never marked `tracked` (rows older than the module/launch
 * baseline are ignored by `observeStoredMessages`) and therefore is never
 * reported as unheard.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createLogger } from '../utils/logger';

const log = createLogger('[PlaybackTrackingStore]');

export const PLAYBACK_TRACKING_STORAGE_KEY = '@soulbits_playback_tracking_v1';

/** Baseline for "arrived from this version on". The module loads with the JS
 * bundle before the first engine message can arrive after an upgrade. */
const MODULE_LOADED_AT_MS = Date.now();

export interface PlaybackTrackingEntry {
  /** The message arrived from this version on (eligible for unheard). */
  tracked?: boolean;
  /** The app sent TTS_PLAYBACK_STARTED for it. */
  started?: boolean;
  /** The app already sent an interruption signal (held / cut / unheard). */
  reported?: boolean;
}

export type PlaybackTrackingEntries = Record<string, PlaybackTrackingEntry>;

interface PlaybackTrackingState {
  version: 1;
  trackingSince: number;
  messages: PlaybackTrackingEntries;
}

interface StoredMessageLike {
  id: string;
  created_at?: Date | string | null;
  deleted_at?: Date | string | null;
}

export interface MarkTrackedOptions {
  /** Arrival time to compare with the persisted tracking baseline. */
  createdAt?: Date | string | number | null;
  /** Live utterance arrival — new by definition, bypasses the timestamp. */
  force?: boolean;
}

let cachedState: PlaybackTrackingState | null = null;
let loadPromise: Promise<PlaybackTrackingState> | null = null;
let operationChain: Promise<void> = Promise.resolve();

/**
 * Message ids whose playback started during THIS app launch (the local
 * `started` marker written when TTS_PLAYBACK_STARTED is sent). Kept separate
 * from the durable table: a held reply becomes visible from the moment its
 * playback starts in this launch, while after an app restart the engine's
 * cleared data (`playback_state`) is the authority.
 */
const startedThisLaunch = new Set<string>();
const startedListeners = new Set<() => void>();

/**
 * Replies the app itself is holding (or released from the hold but has not
 * started yet) during this launch. The data's `playback_state = held` arrives
 * only with the sync, so this launch-scoped set hides the reply in the window
 * before that sync. A started marker clears it; a restart drops it (the
 * engine data is then authoritative).
 */
const heldThisLaunch = new Set<string>();

function createInitialState(): PlaybackTrackingState {
  return {
    version: 1,
    trackingSince: MODULE_LOADED_AT_MS,
    messages: {},
  };
}

function parseTimestamp(value: Date | string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.length > 0) {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function parseStoredState(raw: string | null): PlaybackTrackingState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PlaybackTrackingState> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.version !== 1) return null;
    const trackingSince =
      typeof parsed.trackingSince === 'number' && Number.isFinite(parsed.trackingSince)
        ? parsed.trackingSince
        : MODULE_LOADED_AT_MS;
    const messages =
      parsed.messages && typeof parsed.messages === 'object' && !Array.isArray(parsed.messages)
        ? (parsed.messages as PlaybackTrackingEntries)
        : {};
    return { version: 1, trackingSince, messages };
  } catch {
    return null;
  }
}

function cloneEntries(entries: PlaybackTrackingEntries): PlaybackTrackingEntries {
  const clone: PlaybackTrackingEntries = {};
  for (const [id, entry] of Object.entries(entries)) {
    if (!id || !entry || typeof entry !== 'object') continue;
    clone[id] = {
      ...(entry.tracked === true ? { tracked: true } : {}),
      ...(entry.started === true ? { started: true } : {}),
      ...(entry.reported === true ? { reported: true } : {}),
    };
  }
  return clone;
}

async function loadStateUnlocked(): Promise<PlaybackTrackingState> {
  if (cachedState) return cachedState;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(PLAYBACK_TRACKING_STORAGE_KEY);
      cachedState = parseStoredState(raw) ?? createInitialState();
    } catch (error) {
      log.warn('Failed to read playback tracking table:', error);
      cachedState = createInitialState();
    } finally {
      loadPromise = null;
    }
    return cachedState!;
  })();
  return loadPromise;
}

function runSerialized<T>(
  operation: (state: PlaybackTrackingState) => Promise<T> | T,
): Promise<T> {
  const run = operationChain.then(async () => {
    const state = await loadStateUnlocked();
    return await operation(state);
  });
  operationChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function persistState(state: PlaybackTrackingState): Promise<void> {
  try {
    await AsyncStorage.setItem(PLAYBACK_TRACKING_STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    log.warn('Failed to persist playback tracking table:', error);
  }
}

/**
 * Persist the launch baseline once at app boot. Ordinary lazy reads do not
 * write; the baseline is persisted with the first marker mutation.
 */
export async function initializePlaybackTracking(): Promise<void> {
  await runSerialized(async state => {
    await persistState(state);
  });
}

/**
 * Mark a message as tracked (eligible for unheard reporting).
 *
 * Without `force`, the message's `created_at` must be at or after the stored
 * tracking baseline; older rows are never tracked and never reported.
 */
export function markMessageTracked(
  messageId: string | null | undefined,
  options: MarkTrackedOptions = {},
): Promise<boolean> {
  if (!messageId) return Promise.resolve(false);
  return runSerialized(async state => {
    const existing = state.messages[messageId];
    if (existing?.tracked === true) return true;
    if (options.force !== true) {
      const createdAt = parseTimestamp(options.createdAt);
      if (createdAt === null || createdAt < state.trackingSince) {
        return false;
      }
    }
    state.messages[messageId] = { ...(existing ?? {}), tracked: true };
    await persistState(state);
    return true;
  }).catch(error => {
    log.warn('Failed to mark message tracked:', error);
    return false;
  });
}

/**
 * Sync/read ingestion path: mark every row that arrived from this version on
 * as tracked. Older rows (timestamp before the baseline) are skipped.
 */
export function observeStoredMessages(
  messages: StoredMessageLike[],
): Promise<string[]> {
  if (!Array.isArray(messages) || messages.length === 0) return Promise.resolve([]);
  return runSerialized(async state => {
    const newlyTracked: string[] = [];
    for (const message of messages) {
      if (!message || !message.id) continue;
      if (message.deleted_at) continue;
      const existing = state.messages[message.id];
      if (existing?.tracked === true) continue;
      const createdAt = parseTimestamp(message.created_at);
      if (createdAt === null || createdAt < state.trackingSince) continue;
      state.messages[message.id] = { ...(existing ?? {}), tracked: true };
      newlyTracked.push(message.id);
    }
    if (newlyTracked.length > 0) {
      await persistState(state);
    }
    return newlyTracked;
  }).catch(error => {
    log.warn('Failed to observe stored messages for playback tracking:', error);
    return [];
  });
}

/** Record that TTS_PLAYBACK_STARTED was sent for this message. */
export async function markPlaybackStarted(
  messageId: string | null | undefined,
): Promise<void> {
  if (!messageId) return;
  heldThisLaunch.delete(messageId);
  // Surface the in-launch started marker synchronously so a held reply can
  // appear at the moment playback starts, before persistence/engine sync.
  if (!startedThisLaunch.has(messageId)) {
    startedThisLaunch.add(messageId);
    for (const listener of [...startedListeners]) {
      try {
        listener();
      } catch {
        // A render listener must never block the marker write.
      }
    }
  }
  try {
    await runSerialized(async state => {
      const existing = state.messages[messageId] ?? {};
      if (existing.started === true) return;
      state.messages[messageId] = { ...existing, started: true };
      await persistState(state);
    });
  } catch (error) {
    log.warn('Failed to record playback started marker:', error);
  }
}

/** The in-launch started marker for visibility (held replies, D359). */
export function hasPlaybackStartedThisLaunch(
  messageId: string | null | undefined,
): boolean {
  return !!messageId && startedThisLaunch.has(messageId);
}

/**
 * Remember replies the auto-player holds this launch. This is additive: an id
 * leaves only when playback starts (or the app restarts), so a reply released
 * from the hold but still waiting in the queue stays hidden until its turn.
 */
export function rememberHeldPlaybackIds(messageIds: Iterable<string> | null | undefined): void {
  if (!messageIds) return;
  for (const id of messageIds) {
    if (typeof id === 'string' && id.length > 0) {
      heldThisLaunch.add(id);
    }
  }
}

/** True while a launch-local hold has not been followed by playback start. */
export function hasPlaybackHeldThisLaunch(
  messageId: string | null | undefined,
): boolean {
  return !!messageId && heldThisLaunch.has(messageId);
}

/** Subscribe to in-launch started markers (e.g. to re-render a message list). */
export function subscribePlaybackStarted(listener: () => void): () => void {
  startedListeners.add(listener);
  return () => {
    startedListeners.delete(listener);
  };
}

/**
 * Record that an interruption signal was sent for a tracked message. Older
 * (untracked) rows are left untouched — they are never reported as unheard.
 */
export async function markPlaybackReported(
  messageId: string | null | undefined,
): Promise<boolean> {
  if (!messageId) return false;
  try {
    return await runSerialized(async state => {
      const existing = state.messages[messageId];
      if (!existing || existing.tracked !== true) return false;
      if (existing.reported === true) return true;
      state.messages[messageId] = { ...existing, reported: true };
      await persistState(state);
      return true;
    });
  } catch (error) {
    log.warn('Failed to record playback reported marker:', error);
    return false;
  }
}

export async function getPlaybackTrackingEntry(
  messageId: string | null | undefined,
): Promise<PlaybackTrackingEntry | null> {
  if (!messageId) return null;
  try {
    return await runSerialized(state => {
      const entry = state.messages[messageId];
      return entry ? { ...entry } : null;
    });
  } catch {
    return null;
  }
}

export async function getPlaybackTrackingEntries(): Promise<PlaybackTrackingEntries> {
  try {
    return await runSerialized(state => cloneEntries(state.messages));
  } catch {
    return {};
  }
}

export async function isMessageTracked(messageId: string | null | undefined): Promise<boolean> {
  const entry = await getPlaybackTrackingEntry(messageId);
  return entry?.tracked === true;
}

export async function hasPlaybackStarted(messageId: string | null | undefined): Promise<boolean> {
  const entry = await getPlaybackTrackingEntry(messageId);
  return entry?.started === true;
}

export async function wasPlaybackReported(messageId: string | null | undefined): Promise<boolean> {
  const entry = await getPlaybackTrackingEntry(messageId);
  return entry?.reported === true;
}

/** Test seam: drop the in-memory mirror so the next call reloads AsyncStorage. */
export function resetPlaybackTrackingForTests(): void {
  cachedState = null;
  loadPromise = null;
  operationChain = Promise.resolve();
  startedThisLaunch.clear();
  startedListeners.clear();
  heldThisLaunch.clear();
}
