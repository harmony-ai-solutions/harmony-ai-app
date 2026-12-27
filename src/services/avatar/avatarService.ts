/**
 * Avatar management REST reads for the app host (avatar feature 5-1).
 *
 * All reads go through the engine's loopback management client
 * (`engineApiClient`, `X-Loopback-Token` auth) — the app's single data layer
 * after phase 3-4. Nothing here writes view-mode state: the mode is
 * presentation and stays host-owned (contract §3).
 *
 * The stage seed is `GET /api/avatar/entities/:id/state` plus the bound
 * appearance's resolved manifest, both fetched BEFORE the WebView paints so a
 * mount is snapshot-replay, never warm state (contract §5.2).
 */

import {
  normalizeAvatarStateSnapshot,
  pickStageAppearance,
  posterUrlFromManifest,
  riveManifestWarnings,
  type AvatarStageSnapshot,
  type AvatarStageSnapshotAppearance,
  type ResolvedAvatarManifest,
} from '../../store/avatarStageUtils';
import { engineApiClient } from '../engine/EngineApiClient';
import { getEngineConnection } from '../engine/EngineService';
import { createLogger } from '../../utils/logger';
import {
  normalizeAvatarRelationship,
  type AvatarRelationship,
} from './avatarRelationship';
import {
  documentLookId,
  type AppearanceDocument,
  type AvatarStateSnapshot,
  type ResolvedLook,
  type SetGarmentsPayload,
  type StageEvent,
} from '@soulbitsai/avatar-stage';
import { fetchAppearanceDocument } from './avatarClient';

const log = createLogger('[avatarService]');

/** Where the WebView should fetch assets from (loopback management server). */
export interface AvatarAssetConnection {
  /** e.g. `http://127.0.0.1:28081`; empty when the engine is not connected. */
  baseUrl: string;
  /** Per-process loopback token (empty → the stage cannot authenticate). */
  token: string;
}

/** Everything a stage mount needs, fetched before the first paint. */
export interface AvatarStageSeed {
  entityId: string;
  /** Normalised `GET ?/state` snapshot (the replay seed). */
  snapshot: AvatarStateSnapshot;
  /** The appearance-level document for the snapshot's stance (null = nothing to render). */
  document: AppearanceDocument | null;
  /** Library item id of the mounted look (compared on stance events). */
  mountedLookId: string | null;
  /** Profile id the active appearance belongs to (null when none). */
  profileId: string | null;
  /** Active appearance binding id (null when none). */
  appearanceId: string | null;
  /** Poster URL for the placeholder (absolute when the engine is reachable). */
  posterUrl: string | null;
  /** Absolute base + token for the WebView's asset fetch shim. */
  connection: AvatarAssetConnection;
}

export type { AvatarStageSnapshotAppearance };

/** The current loopback connection, or empty values when the engine is down. */
export function getAvatarAssetConnection(): AvatarAssetConnection {
  const connection = getEngineConnection();
  return {
    baseUrl: connection?.adminBaseUrl ?? '',
    token: connection?.token ?? '',
  };
}

/** `GET /api/avatar/entities/:id/state` — raw DTO (caller normalises/caches). */
export async function getEntityAvatarState(entityId: string): Promise<unknown> {
  return engineApiClient.getAvatarState(entityId);
}

/** `GET /api/avatar/library/:id/manifest` — raw resolved manifest. */
export async function getAvatarLibraryManifest(
  libraryItemId: string,
): Promise<ResolvedAvatarManifest> {
  return engineApiClient.getAvatarManifest(libraryItemId) as Promise<ResolvedAvatarManifest>;
}

/** `GET /api/avatar/entities/:id/expression-set?presence=…` — preload fallback. */
export async function getEntityAvatarExpressionSet(
  entityId: string,
  presence: string,
): Promise<unknown> {
  return engineApiClient.getAvatarExpressionSet(entityId, presence);
}

/**
 * `GET /api/avatar/entities/:id/relationships/:partnerId` — the engine's
 * relationship level + unlock ledger for one partner (phases 8-5/8-6),
 * normalized to the app model.
 */
export async function getEntityRelationship(
  entityId: string,
  partnerId: string,
): Promise<AvatarRelationship> {
  const raw = await engineApiClient.getAvatarRelationship(entityId, partnerId);
  return normalizeAvatarRelationship(raw, entityId, partnerId);
}

/** The stance key the snapshot's current expression carries ('' when none). */
export function snapshotStanceKey(snapshot: AvatarStateSnapshot | null | undefined): string {
  const current = snapshot?.current_expression as unknown;
  if (!current || typeof current !== 'object' || Array.isArray(current)) return '';
  const stance = (current as Record<string, unknown>).stance_key;
  return typeof stance === 'string' ? stance.trim() : '';
}

/** Best-effort poster URL for one appearance document (look, else body). */
export function posterUrlFromDocument(
  document: AppearanceDocument | null | undefined,
): string | null {
  if (!document) return null;
  return (
    posterUrlFromManifest(document.look as ResolvedAvatarManifest | null) ??
    posterUrlFromManifest(document.body as ResolvedAvatarManifest | null) ??
    null
  );
}

function logDocumentRiveWarnings(document: AppearanceDocument): void {
  const looks: Array<ResolvedLook | null> = [
    document.look,
    document.body,
    ...(Array.isArray(document.garments) ? document.garments : []),
  ];
  for (const look of looks) {
    if (!look) continue;
    for (const warning of riveManifestWarnings(look as unknown as ResolvedAvatarManifest)) {
      log.warn(`rive manifest ${warning.code}: ${warning.message}`);
    }
  }
}

/**
 * Load the complete stage seed for one entity.
 *
 * Takes the active appearance, reads the stance from the snapshot's current
 * expression, fetches the appearance-level document with that stance and mounts
 * it. Resolves with `document: null` when the entity has no appearance to render
 * — a valid answer (chat-only / + Add appearance), not an error. Every
 * transport failure rejects so the caller can fail open with a poster
 * placeholder while chat keeps working.
 */
export async function loadAvatarStageSeed(entityId: string): Promise<AvatarStageSeed> {
  if (typeof entityId !== 'string' || entityId === '') {
    throw new Error('avatar stage seed needs an entity id');
  }
  const connection = getAvatarAssetConnection();
  const rawState = await getEntityAvatarState(entityId);
  const snapshot = normalizeAvatarStateSnapshot(rawState, entityId);

  const appearance = pickStageAppearance(snapshot) as
    | AvatarStageSnapshotAppearance
    | null;
  const profileId =
    appearance && typeof appearance.character_profile_id === 'string'
      ? appearance.character_profile_id.trim()
      : '';
  const appearanceId =
    appearance && typeof appearance.id === 'string' ? appearance.id.trim() : '';
  if (!appearance || profileId === '' || appearanceId === '') {
    return {
      entityId,
      snapshot,
      document: null,
      mountedLookId: null,
      profileId: profileId || null,
      appearanceId: appearanceId || null,
      posterUrl: null,
      connection,
    };
  }

  const stance = snapshotStanceKey(snapshot);
  const document = await fetchAppearanceDocument(profileId, appearanceId, stance);
  logDocumentRiveWarnings(document);
  return {
    entityId,
    snapshot,
    document,
    mountedLookId: documentLookId(document),
    profileId,
    appearanceId,
    posterUrl: posterUrlFromDocument(document),
    connection,
  };
}

// ── Stance re-seed ────────────────────────────────────────────────────────

/** Fetch seam for the WebView's stance re-seed (tests mock this export). */
export function fetchStageStanceDocument(
  profileId: string,
  appearanceId: string,
  stance: string,
): Promise<AppearanceDocument> {
  return fetchAppearanceDocument(profileId, appearanceId, stance);
}

/** Context needed to decide whether a stance update re-seeds the stage. */
export interface StageStanceReseedContext {
  /** Active appearance's profile id (null when no appearance is mounted). */
  profileId: string | null;
  /** Active appearance id (null when no appearance is mounted). */
  appearanceId: string | null;
  /** Library item id of the currently mounted look (body id in form B). */
  mountedLookId: string | null;
  /** The stance the mounted look was resolved for (default ''). */
  currentStance?: string;
  /** Entity whose stage is mounted (for the garment event snapshot refresh). */
  entityId?: string | null;
  /** Test seam; defaults to the avatar client's document fetch. */
  fetchDocument?: (
    profileId: string,
    appearanceId: string,
    stance: string,
  ) => Promise<AppearanceDocument>;
  /** Test seam; defaults to `getEntityAvatarState`. */
  fetchSnapshot?: (entityId: string) => Promise<unknown>;
  /** Called after a garment event refreshed the snapshot (store cache update). */
  onSnapshotRefreshed?: (snapshot: AvatarStageSnapshot) => void;
}

/** What one AI_EXPRESSION_UPDATE stance resolution found. */
export interface StageStanceReseedPlan {
  stance: string;
  document: AppearanceDocument;
  lookId: string | null;
  /** True when the resolved document names a different look than mounted. */
  reseed: boolean;
}

/** What one APPEARANCE_UPDATE binding resolution found. */
export interface StageAppearanceReseedPlan {
  appearanceId: string;
  document: AppearanceDocument;
  lookId: string | null;
}

/**
 * The stance key an `AI_EXPRESSION_UPDATE` event carries: `null` for any other
 * event type, otherwise the trimmed `payload.stance_key` (`''` when absent).
 */
export function stageEventStanceKey(event: StageEvent | null | undefined): string | null {
  if (!event || typeof event !== 'object' || event.type !== 'AI_EXPRESSION_UPDATE') {
    return null;
  }
  const payload = (event as unknown as { payload?: unknown }).payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const stance = (payload as Record<string, unknown>).stance_key;
  return typeof stance === 'string' ? stance.trim() : '';
}

/**
 * The appearance binding id an `APPEARANCE_UPDATE` event carries: `null` for
 * any other event type, otherwise the trimmed `payload.binding_id` (`''` when
 * absent).
 */
export function stageEventAppearanceBindingId(
  event: StageEvent | null | undefined,
): string | null {
  if (!event || typeof event !== 'object' || event.type !== 'APPEARANCE_UPDATE') {
    return null;
  }
  const payload = (event as unknown as { payload?: unknown }).payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const bindingId = (payload as Record<string, unknown>).binding_id;
  return typeof bindingId === 'string' ? bindingId.trim() : '';
}

/** The design id an `APPEARANCE_UPDATE` carries (`appearance_id`), or `''`. */
export function stageEventAppearanceDesignId(
  event: StageEvent | null | undefined,
): string | null {
  if (!event || typeof event !== 'object' || event.type !== 'APPEARANCE_UPDATE') {
    return null;
  }
  const payload = (event as unknown as { payload?: unknown }).payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const designId = (payload as Record<string, unknown>).appearance_id;
  return typeof designId === 'string' ? designId.trim() : '';
}

/** The reason an `APPEARANCE_UPDATE` carries (`activated`, `garments`, …). */
export function stageEventAppearanceReason(
  event: StageEvent | null | undefined,
): string | null {
  if (!event || typeof event !== 'object' || event.type !== 'APPEARANCE_UPDATE') {
    return null;
  }
  const payload = (event as unknown as { payload?: unknown }).payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const reason = (payload as Record<string, unknown>).reason;
  return typeof reason === 'string' ? reason.trim() : '';
}

/** The entity id an `APPEARANCE_UPDATE` carries, or `''`. */
function stageEventAppearanceEntityId(
  event: StageEvent | null | undefined,
): string {
  if (!event || typeof event !== 'object' || event.type !== 'APPEARANCE_UPDATE') {
    return '';
  }
  const payload = (event as unknown as { payload?: unknown }).payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const entityId = (payload as Record<string, unknown>).entity_id;
  return typeof entityId === 'string' ? entityId.trim() : '';
}

/**
 * Resolve the document for a stance event and compare its look with the mounted
 * one. Returns `null` for non-stance events (or when no appearance is mounted);
 * ordinary expression updates with no stance key at a no-stance state do not
 * fetch. A fetch failure rejects — the caller decides (fail-open) whether to
 * dispatch the event unchanged.
 */
export async function planStageStanceReseed(
  event: StageEvent,
  context: StageStanceReseedContext,
): Promise<StageStanceReseedPlan | null> {
  if (!event || event.type !== 'AI_EXPRESSION_UPDATE') return null;
  if (!context.profileId || !context.appearanceId) return null;
  const payload = (event as unknown as { payload?: unknown }).payload;
  const record =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  const hasStanceField = Object.prototype.hasOwnProperty.call(record, 'stance_key');
  const stance = typeof record.stance_key === 'string' ? record.stance_key.trim() : '';
  const currentStance = (context.currentStance ?? '').trim();
  // An expression-only update (no stance key) at a no-stance state cannot change
  // the look; skip the round trip. A cleared stance from a stanced look resolves
  // the default look and must be fetched.
  if (!hasStanceField && stance === '' && currentStance === '') return null;

  const fetchDocument = context.fetchDocument ?? fetchAppearanceDocument;
  const document = await fetchDocument(context.profileId, context.appearanceId, stance);
  const lookId = documentLookId(document);
  return {
    stance,
    document,
    lookId,
    reseed: lookId !== null && lookId !== context.mountedLookId,
  };
}

/**
 * Resolve the document for an `APPEARANCE_UPDATE` naming another binding.
 * Returns `null` for other event types, the same binding, a missing binding id
 * or when no profile is mounted. A fetch failure rejects — the caller decides
 * (fail-open) whether to dispatch the event unchanged.
 */
export async function planStageAppearanceReseed(
  event: StageEvent,
  context: StageStanceReseedContext,
): Promise<StageAppearanceReseedPlan | null> {
  const bindingId = stageEventAppearanceBindingId(event);
  if (!bindingId) return null;
  if (!context.profileId) return null;
  if (bindingId === context.appearanceId) return null;
  const fetchDocument = context.fetchDocument ?? fetchAppearanceDocument;
  const document = await fetchDocument(
    context.profileId,
    bindingId,
    context.currentStance ?? '',
  );
  return {
    appearanceId: bindingId,
    document,
    lookId: documentLookId(document),
  };
}

/** What one `APPEARANCE_UPDATE` reason `garments` resolved to. */
export type StageGarmentEventPlan =
  | { mode: 'setGarments'; action: SetGarmentsPayload }
  | (StageAppearanceReseedPlan & { mode: 'reseed' });

function splitSnapshotGarments(appearance: AvatarStageSnapshotAppearance): {
  on: string[];
  off: string[];
} {
  const all: string[] = [];
  for (const garment of Array.isArray(appearance.garments)
    ? appearance.garments
    : []) {
    const id =
      garment && typeof garment.library_item_id === 'string'
        ? garment.library_item_id.trim()
        : '';
    if (id !== '' && !all.includes(id)) all.push(id);
  }
  const offSet = new Set(
    (Array.isArray(appearance.garments_off)
      ? appearance.garments_off
      : []
    )
      .map(id => (typeof id === 'string' ? id.trim() : ''))
      .filter(id => id !== ''),
  );
  return {
    on: all.filter(id => !offSet.has(id)),
    off: all.filter(id => offSet.has(id)),
  };
}

/**
 * Resolve one `APPEARANCE_UPDATE` with reason `garments` (phase 8-1/8-3).
 *
 * The snapshot is refreshed first. When the event names the mounted appearance
 * and the refreshed body id still equals the mounted one, the host sends a
 * `setGarments` action without reloading the body; otherwise it re-seeds from
 * the resolved document. A snapshot fetch failure rejects so the caller can
 * fail open.
 */
export async function planStageGarmentsEvent(
  event: StageEvent,
  context: StageStanceReseedContext,
): Promise<StageGarmentEventPlan | null> {
  if (!event || event.type !== 'APPEARANCE_UPDATE') return null;
  if (stageEventAppearanceReason(event) !== 'garments') return null;
  const mountedAppearanceId = (context.appearanceId ?? '').trim();
  if (mountedAppearanceId === '') return null;
  const entityId =
    (typeof context.entityId === 'string' && context.entityId.trim() !== ''
      ? context.entityId.trim()
      : stageEventAppearanceEntityId(event));
  if (entityId === '') return null;

  const fetchSnapshot = context.fetchSnapshot ?? getEntityAvatarState;
  const rawSnapshot = await fetchSnapshot(entityId);
  const snapshot = normalizeAvatarStateSnapshot(rawSnapshot, entityId);
  context.onSnapshotRefreshed?.(snapshot);
  const active = snapshot.active_appearance;
  const bindingId = stageEventAppearanceBindingId(event) ?? '';
  const designId = stageEventAppearanceDesignId(event) ?? '';
  const mountedBodyId = (context.mountedLookId ?? '').trim();
  const activeBindingId = active?.id?.trim() ?? '';
  const activeBodyId = active?.library_item_id?.trim() ?? '';
  const activeOutfitRowId =
    typeof active?.outfit_row_id === 'string'
      ? active.outfit_row_id.trim()
      : '';
  const activeDesignId =
    activeOutfitRowId !== ''
      ? activeOutfitRowId
      : active?.library_item_id?.trim() ?? '';
  const designMatches =
    designId === '' ||
    designId === activeDesignId ||
    designId === activeBindingId ||
    designId === mountedAppearanceId ||
    designId === activeBodyId;
  const eventMatchesMountedBinding =
    bindingId !== ''
      ? bindingId === mountedAppearanceId
      : designMatches;
  const snapshotActiveMatches =
    active !== null && activeBindingId === mountedAppearanceId;
  const bodyMatches =
    mountedBodyId === '' ? activeBodyId === '' : activeBodyId === mountedBodyId;
  if (
    active &&
    eventMatchesMountedBinding &&
    snapshotActiveMatches &&
    designMatches &&
    bodyMatches
  ) {
    const { on, off } = splitSnapshotGarments(active);
    return {
      mode: 'setGarments',
      action: {
        appearance_id: mountedAppearanceId,
        garments: on,
        garments_off: off,
      },
    };
  }

  if (!context.profileId) return null;
  const targetAppearanceId =
    bindingId !== '' && bindingId !== mountedAppearanceId
      ? bindingId
      : activeBindingId !== '' && activeBindingId !== mountedAppearanceId
        ? activeBindingId
        : mountedAppearanceId || bindingId || activeBindingId;
  if (targetAppearanceId === '') return null;
  const fetchDocument = context.fetchDocument ?? fetchAppearanceDocument;
  const document = await fetchDocument(
    context.profileId,
    targetAppearanceId,
    context.currentStance ?? '',
  );
  return {
    mode: 'reseed',
    appearanceId: targetAppearanceId,
    document,
    lookId: documentLookId(document),
  };
}

/** Side-effect seams for {@link dispatchStageEventWithStanceReseed}. */
export interface StageStanceReseedDispatchOptions extends StageStanceReseedContext {
  /** Queue the engine event into the stage bridge. */
  sendEvent: (event: StageEvent) => void;
  /** Inject `stage.loadAppearance(document)` into the WebView. */
  loadAppearance: (document: AppearanceDocument) => void;
  /** Called whenever a stance document resolved (whether or not it re-seeded). */
  onResolved?: (plan: StageStanceReseedPlan) => void;
  /** Called when an APPEARANCE_UPDATE resolved to another binding's document. */
  onAppearanceResolved?: (plan: StageAppearanceReseedPlan) => void;
}

/**
 * Dispatch one stage event, re-seeding the stage from the stance's document
 * BEFORE the event is dispatched when the document names another look (§11).
 * An `APPEARANCE_UPDATE` naming another binding re-seeds from that binding's
 * document BEFORE dispatch (D277). The fetches are fail-open: a transport error
 * logs and dispatches unchanged. Returns whether a re-seed was injected.
 */
export async function dispatchStageEventWithStanceReseed(
  event: StageEvent,
  options: StageStanceReseedDispatchOptions,
): Promise<boolean> {
  if (stageEventAppearanceReason(event) === 'garments') {
    let garmentPlan: StageGarmentEventPlan | null = null;
    try {
      garmentPlan = await planStageGarmentsEvent(event, options);
    } catch (error) {
      log.warn(
        `garments event snapshot refresh failed; dispatching without switch: ${String(error)}`,
      );
    }
    if (garmentPlan?.mode === 'setGarments') {
      options.sendEvent(event);
      options.sendEvent({ type: 'setGarments', payload: garmentPlan.action });
      return false;
    }
    if (garmentPlan?.mode === 'reseed') {
      try {
        options.loadAppearance(garmentPlan.document);
      } catch (error) {
        log.warn(`stage re-seed injection failed: ${String(error)}`);
      }
      options.sendEvent(event);
      options.onAppearanceResolved?.({
        appearanceId: garmentPlan.appearanceId,
        document: garmentPlan.document,
        lookId: garmentPlan.lookId,
      });
      return true;
    }
  }
  let plan: StageStanceReseedPlan | null = null;
  try {
    plan = await planStageStanceReseed(event, options);
  } catch (error) {
    log.warn(`stance document fetch failed; dispatching without re-seed: ${String(error)}`);
  }
  let appearancePlan: StageAppearanceReseedPlan | null = null;
  if (!plan) {
    try {
      appearancePlan = await planStageAppearanceReseed(event, options);
    } catch (error) {
      log.warn(
        `appearance document fetch failed; dispatching without re-seed: ${String(error)}`,
      );
    }
  }
  if (plan?.reseed) {
    try {
      options.loadAppearance(plan.document);
    } catch (error) {
      log.warn(`stage re-seed injection failed: ${String(error)}`);
    }
  }
  if (appearancePlan) {
    try {
      options.loadAppearance(appearancePlan.document);
    } catch (error) {
      log.warn(`stage re-seed injection failed: ${String(error)}`);
    }
  }
  options.sendEvent(event);
  if (plan) options.onResolved?.(plan);
  else if (appearancePlan) options.onAppearanceResolved?.(appearancePlan);
  return Boolean(plan?.reseed || appearancePlan);
}
