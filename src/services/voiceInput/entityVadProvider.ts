/**
 * entityVadProvider — resolves which VAD provider an entity's STT slot uses.
 *
 * The engine session for an entity reads its STT config through
 * `entity_module_mappings.stt_config_id` (the same link CreateAI persists and
 * the speech configuration screens display as "VAD: ..."). Call mode uses this
 * read-only helper before opening the open-microphone stream so it can gate on
 * the local Silero model when the entity's VAD slot is `local`.
 *
 * Read-only and best-effort: a missing mapping/config is simply not-local (the
 * engine still answers for it), and a data-layer error is `unknown` so the
 * caller does not invent a gate where it cannot tell.
 */

import type { EntityModuleMapping, STTConfig } from '../../database/models';
import {
  getEntityModuleMapping,
  getSTTConfig,
} from '../../database/repositories';
import { createLogger } from '../../utils/logger';

const log = createLogger('[EntityVadProvider]');

export type EntityVadProvider = 'local' | 'other' | 'unknown';

/** True for the engine's local Silero VAD provider id. */
export function isLocalVadProvider(
  config: Pick<STTConfig, 'vad_provider'> | null | undefined,
): boolean {
  return String(config?.vad_provider ?? '').trim().toLowerCase() === 'local';
}

/**
 * Read the entity's STT slot and report whether its VAD provider is `local`.
 *
 * - `local`   — linked STT config's `vad_provider === 'local'`; gate on the
 *               local speech model before opening the stream.
 * - `other`   — a linked config with another VAD provider, no STT slot, or a
 *               dangling link: no gate; open the stream as before and let the
 *               engine answer.
 * - `unknown` — the read failed; the caller treats it like `other` (no local
 *               gate) and lets the engine decide.
 */
export async function resolveEntityVadProvider(
  entityId: string,
): Promise<EntityVadProvider> {
  if (!entityId) return 'unknown';
  try {
    const mapping: EntityModuleMapping | null = await getEntityModuleMapping(entityId);
    const configId = mapping?.stt_config_id;
    if (!configId) return 'other';
    const config: STTConfig | null = await getSTTConfig(configId);
    if (!config) return 'other';
    return isLocalVadProvider(config) ? 'local' : 'other';
  } catch (error) {
    log.warn(`Failed to resolve VAD provider for entity ${entityId}:`, error);
    return 'unknown';
  }
}
