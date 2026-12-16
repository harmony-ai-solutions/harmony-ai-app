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
  buildStageManifest,
  normalizeAvatarStateSnapshot,
  pickStageAppearance,
  posterUrlFromManifest,
  riveManifestWarnings,
  type ResolvedAvatarManifest,
} from '../../store/avatarStageUtils';
import { engineApiClient } from '../engine/EngineApiClient';
import { getEngineConnection } from '../engine/EngineService';
import { createLogger } from '../../utils/logger';
import {
  normalizeAvatarRelationship,
  type AvatarRelationship,
} from './avatarRelationship';
import type { AppearanceManifest, AvatarStateSnapshot } from '@soulbitsai/avatar-stage';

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
  /** Normalised `GET …/state` snapshot (the replay seed). */
  snapshot: AvatarStateSnapshot;
  /** The resolved manifest document (poster + asset URLs come from here). */
  resolved: ResolvedAvatarManifest | null;
  /** The stage-core manifest (`id` + `variant` + authored manifest + assets). */
  manifest: AppearanceManifest | null;
  /** Poster URL for the placeholder (absolute when the engine is reachable). */
  posterUrl: string | null;
  /** Absolute base + token for the WebView's asset fetch shim. */
  connection: AvatarAssetConnection;
}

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

/**
 * Load the complete stage seed for one entity.
 *
 * Resolves with `{snapshot, resolved:null, manifest:null}` when the entity has
 * no appearance to render — a valid answer (chat-only / + Add appearance), not
 * an error. Every transport failure rejects so the caller can fail open with a
 * poster placeholder while chat keeps working.
 */
export async function loadAvatarStageSeed(entityId: string): Promise<AvatarStageSeed> {
  if (typeof entityId !== 'string' || entityId === '') {
    throw new Error('avatar stage seed needs an entity id');
  }
  const connection = getAvatarAssetConnection();
  const rawState = await getEntityAvatarState(entityId);
  const snapshot = normalizeAvatarStateSnapshot(rawState, entityId);

  const appearance = pickStageAppearance(snapshot);
  const libraryItemId =
    appearance && typeof appearance.library_item_id === 'string' ? appearance.library_item_id : '';
  if (!appearance || libraryItemId === '') {
    return { entityId, snapshot, resolved: null, manifest: null, posterUrl: null, connection };
  }

  const resolved = await getAvatarLibraryManifest(libraryItemId);
  const manifest = buildStageManifest({ resolved, appearance });
  // Phase 6-2: a rive manifest's structured issues ride along as stage
  // warnings — they never block the mount (the runtime falls back).
  for (const warning of riveManifestWarnings(resolved)) {
    log.warn(`rive manifest ${warning.code}: ${warning.message}`);
  }
  return {
    entityId,
    snapshot,
    resolved,
    manifest,
    posterUrl: posterUrlFromManifest(resolved),
    connection,
  };
}
