/**
 * localVadModelService — cached local speech model status + download driver
 * (local Silero VAD, engine contract 1.23.0).
 *
 * ## Why this service exists
 *
 * Realtime speech features that use the local VAD provider require the Silero
 * speech model (about 1.25 MB) on the engine host. The engine owns the download,
 * verification and storage (`GET /api/models/vad`, `POST /api/models/vad/download`);
 * the app asks the status on start and after any download, caches the answer and
 * exposes it to the features that gate on it (the speech test panel's live test
 * today; call mode's open microphone in the realtime-stage plan).
 *
 * Nothing is downloaded without the user's choice. An engine older than 1.23.0
 * answers 404: that is remembered as `unknown`, never prompted and allowed to
 * fall through to the engine (no prompt loop).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  engineApiClient,
  type VadModelStatusDto,
} from '../engine/EngineApiClient';
import {
  getEngineConnection,
  onEngineConnectionChange,
} from '../engine/EngineService';
import { createLogger } from '../../utils/logger';

const log = createLogger('[LocalVadModelService]');

export type LocalVadModelStatus =
  | 'unknown'
  | 'absent'
  | 'downloading'
  | 'ready'
  | 'failed';

export interface LocalVadModelState {
  status: LocalVadModelStatus;
  version: string | null;
  size: number | null;
  sha256: string | null;
  error: string | null;
}

export type LocalVadPromptChoice = 'accepted' | 'dismissed';

export const LOCAL_VAD_MODEL_PROMPT_CHOICE_KEY =
  '@soulbits/local_vad_model_prompt_choice';

const EMPTY_STATE: LocalVadModelState = {
  status: 'unknown',
  version: null,
  size: null,
  sha256: null,
  error: null,
};

const DEFAULT_POLL_INTERVAL_MS = 500;
const MAX_POLL_ATTEMPTS = 240;

type VadModelClient = Pick<
  typeof engineApiClient,
  'getVadModelStatus' | 'downloadVadModel'
>;

let client: VadModelClient = engineApiClient;
let pollIntervalMs = DEFAULT_POLL_INTERVAL_MS;
let state: LocalVadModelState = { ...EMPTY_STATE };
const listeners = new Set<(next: LocalVadModelState) => void>();

let refreshInFlight: Promise<LocalVadModelState> | null = null;
let downloadInFlight: Promise<LocalVadModelState> | null = null;
let serviceStarted = false;
let offConnection: (() => void) | null = null;

// `undefined` = not loaded from AsyncStorage yet; `null` = no choice recorded.
let promptChoiceCache: LocalVadPromptChoice | null | undefined = undefined;

function emit(next: LocalVadModelState): void {
  state = next;
  for (const listener of listeners) {
    try {
      listener(next);
    } catch (e) {
      log.warn('Local speech model listener failed:', e);
    }
  }
}

function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { isNotFound?: unknown; status?: unknown };
  return candidate.isNotFound === true || candidate.status === 404;
}

function applyDto(dto: VadModelStatusDto): LocalVadModelState {
  const rawStatus = String(dto?.status ?? '');
  const status: LocalVadModelStatus =
    rawStatus === 'absent' ||
    rawStatus === 'downloading' ||
    rawStatus === 'ready' ||
    rawStatus === 'failed'
      ? rawStatus
      : 'unknown';
  return {
    status,
    version: typeof dto?.version === 'string' ? dto.version : null,
    size: typeof dto?.size === 'number' && Number.isFinite(dto.size) ? dto.size : null,
    sha256: typeof dto?.sha256 === 'string' ? dto.sha256 : null,
    error:
      typeof dto?.error === 'string' && dto.error.trim() !== ''
        ? dto.error.trim()
        : null,
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The cached status snapshot. Never triggers a request. */
export function getLocalVadModelState(): LocalVadModelState {
  return state;
}

/** Subscribe to cached status changes; returns an unsubscribe function. */
export function subscribeLocalVadModel(
  listener: (next: LocalVadModelState) => void,
): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Ask the engine for the model status and update the cache.
 *
 * In-flight calls are shared so the start probe, a screen mount and a download
 * poll cannot stampede the engine. A 404 (older engine) becomes `unknown`.
 */
export function refreshLocalVadModelStatus(): Promise<LocalVadModelState> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const dto = await client.getVadModelStatus();
      const next = applyDto(dto);
      emit(next);
      return next;
    } catch (e) {
      if (isNotFoundError(e)) {
        const next: LocalVadModelState = { ...state, status: 'unknown', error: null };
        emit(next);
        return next;
      }
      log.warn('Failed to read local speech model status:', e);
      // A transient read failure must not keep a stale "absent" that could
      // prompt the user over and over; an already-ready model stays ready.
      const next: LocalVadModelState =
        state.status === 'ready'
          ? state
          : { ...state, status: 'unknown', error: null };
      emit(next);
      return next;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/**
 * Start the service: ask the status once when the engine is connected and
 * again on every later engine connection. Idempotent.
 */
export function startLocalVadModelService(): void {
  if (serviceStarted) return;
  serviceStarted = true;
  offConnection = onEngineConnectionChange((connection) => {
    if (connection) {
      void refreshLocalVadModelStatus();
    } else {
      emit({ ...EMPTY_STATE });
    }
  });
  if (getEngineConnection() !== null) {
    void refreshLocalVadModelStatus();
  }
}

/**
 * Start the download and follow its progress through the status route until it
 * is ready or failed. Resolves with the final cached state; failures are
 * captured in `state.error` and never reject.
 */
export function downloadLocalVadModel(): Promise<LocalVadModelState> {
  if (downloadInFlight) return downloadInFlight;
  downloadInFlight = (async () => {
    emit({ ...state, status: 'downloading', error: null });
    try {
      let next = applyDto(await client.downloadVadModel());
      emit(next);

      if (next.status === 'downloading') {
        let attempts = 0;
        while (next.status === 'downloading' && attempts < MAX_POLL_ATTEMPTS) {
          await delay(pollIntervalMs);
          attempts += 1;
          const polled = applyDto(await client.getVadModelStatus());
          next = polled;
          emit(next);
        }
        if (next.status === 'downloading') {
          next = {
            ...next,
            status: 'failed',
            error: 'The download is taking too long.',
          };
          emit(next);
        }
        return next;
      }

      // Always ask the status once after a download response, even when the
      // POST already reported ready/failed, so the cache reflects the engine.
      try {
        const refreshed = applyDto(await client.getVadModelStatus());
        next = refreshed;
      } catch (e) {
        if (isNotFoundError(e)) {
          next = { ...EMPTY_STATE };
        } else {
          log.warn('Failed to refresh local speech model status after download:', e);
        }
      }
      emit(next);
      return next;
    } catch (e) {
      if (isNotFoundError(e)) {
        const next: LocalVadModelState = { ...EMPTY_STATE };
        emit(next);
        return next;
      }
      const message = e instanceof Error ? e.message : String(e);
      const next: LocalVadModelState = {
        ...state,
        status: 'failed',
        error: message || 'Download failed',
      };
      emit(next);
      return next;
    } finally {
      downloadInFlight = null;
    }
  })();
  return downloadInFlight;
}

/**
 * The user's remembered answer to the speech model prompt. Stored across
 * launches so the prompt appears once and not again after the choice.
 */
export async function getLocalVadPromptChoice(): Promise<LocalVadPromptChoice | null> {
  if (promptChoiceCache !== undefined) return promptChoiceCache;
  try {
    const raw = await AsyncStorage.getItem(LOCAL_VAD_MODEL_PROMPT_CHOICE_KEY);
    promptChoiceCache =
      raw === 'accepted' || raw === 'dismissed' ? raw : null;
  } catch (e) {
    log.warn('Failed to read local speech model prompt choice:', e);
    promptChoiceCache = null;
  }
  return promptChoiceCache;
}

export async function setLocalVadPromptChoice(
  choice: LocalVadPromptChoice | null,
): Promise<void> {
  promptChoiceCache = choice;
  try {
    if (choice === null) {
      await AsyncStorage.removeItem(LOCAL_VAD_MODEL_PROMPT_CHOICE_KEY);
    } else {
      await AsyncStorage.setItem(LOCAL_VAD_MODEL_PROMPT_CHOICE_KEY, choice);
    }
  } catch (e) {
    log.warn('Failed to persist local speech model prompt choice:', e);
  }
}

/** Whether the automatic prompt should open for this cached state + choice. */
export function shouldShowLocalVadModelPrompt(
  current: LocalVadModelState,
  choice: LocalVadPromptChoice | null,
): boolean {
  if (current.status === 'absent') return choice === null;
  // A failure is explained with a retry unless the user already declined.
  if (current.status === 'failed') return choice !== 'dismissed';
  return false;
}

/** True when the local speech model blocks a realtime speech feature. */
export function isLocalVadModelUnavailable(current: LocalVadModelState): boolean {
  return (
    current.status === 'absent' ||
    current.status === 'downloading' ||
    current.status === 'failed'
  );
}

/** Human-readable approximate model size for the prompt copy. */
export function formatLocalVadModelSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '1.3 MB';
  }
  // Decimal MB matches the owner-facing "about 1.3 MB" (1,250,932 B ≈ 1.3 MB).
  const mb = bytes / 1_000_000;
  return `${mb.toFixed(1)} MB`;
}

/** Test seam: swap the engine client used by the service. */
export function setLocalVadModelClientForTests(next: VadModelClient | null): void {
  client = next ?? engineApiClient;
}

/** Test seam: poll interval for download progress. */
export function setLocalVadModelPollIntervalForTests(ms: number): void {
  pollIntervalMs = Math.max(0, ms);
}

/** Test seam: forget module state, listeners and in-flight work. */
export function resetLocalVadModelServiceForTests(): void {
  if (offConnection) {
    offConnection();
    offConnection = null;
  }
  serviceStarted = false;
  client = engineApiClient;
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS;
  refreshInFlight = null;
  downloadInFlight = null;
  promptChoiceCache = undefined;
  listeners.clear();
  state = { ...EMPTY_STATE };
}
