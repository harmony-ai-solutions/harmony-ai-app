/**
 * Stage → app host-event/error frames (stage 0.8.0).
 *
 * The shared bridge codec (`@soulbitsai/avatar-stage`) only knows the
 * `stage/event`, `stage/state`, `stage/ready` and `host/clock` envelopes. Stage
 * 0.8.0 exposes host-directed callbacks instead: `CreateStageOptions.onEvent`
 * (`{ type: "texture_quality", payload: { quality, cap, shrunk,
 * estimated_bytes, reason } }`) and `CreateStageOptions.onError` (a typed error
 * whose `code` can be `"texture_memory_exhausted"`). The app-authored
 * `stage-web/stage.js` forwards those callbacks over `postMessage` as two
 * private, marker-typed frames:
 *
 *   `{ type: "avatar-stage/host-event", entityId, event }`
 *   `{ type: "avatar-stage/error", entityId, code, message }`
 *
 * They are intentionally outside the shared envelope codec (like the existing
 * `avatar-stage/reseed-*` frames) so the app carries the 0.8.0 callbacks without
 * changing the wire contract the desktop host shares. `AvatarStageWebView`
 * intercepts them in `onMessage` BEFORE `stageBridge.handleMessage`.
 */

import {
  STAGE_HOST_EVENT_TYPE,
  type TextureQualityEvent,
} from '@soulbitsai/avatar-stage';

export const STAGE_HOST_EVENT_FRAME_TYPE = 'avatar-stage/host-event';
export const STAGE_HOST_ERROR_FRAME_TYPE = 'avatar-stage/error';
export const TEXTURE_MEMORY_EXHAUSTED_CODE = 'texture_memory_exhausted';

export interface StageHostEventFrame {
  kind: 'event';
  entityId: string | null;
  event: TextureQualityEvent;
}

export interface StageHostErrorFrame {
  kind: 'error';
  entityId: string | null;
  code: string;
  message: string;
}

export type StageHostFrame = StageHostEventFrame | StageHostErrorFrame;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function entityIdOf(record: Record<string, unknown>): string | null {
  return typeof record.entityId === 'string' && record.entityId.trim() !== ''
    ? record.entityId.trim()
    : null;
}

/**
 * True when a raw WebView message claims to be one of the stage host frames
 * (even if malformed, so the caller does not hand it to the shared bridge).
 */
export function isStageHostFrame(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = JSON.parse(raw) as { type?: unknown } | null;
    return (
      isRecord(parsed) &&
      (parsed.type === STAGE_HOST_EVENT_FRAME_TYPE ||
        parsed.type === STAGE_HOST_ERROR_FRAME_TYPE)
    );
  } catch {
    return false;
  }
}

/**
 * Parse one raw host-event or error frame emitted by `stage-web/stage.js`.
 * Returns `null` for other frames and for malformed payloads; tolerant of
 * unknown fields (forward compatibility) and never throws.
 */
export function parseStageHostFrame(raw: unknown): StageHostFrame | null {
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;

  if (parsed.type === STAGE_HOST_EVENT_FRAME_TYPE) {
    const event = parsed.event;
    if (!isRecord(event) || event.type !== STAGE_HOST_EVENT_TYPE.TEXTURE_QUALITY) {
      return null;
    }
    const payload = event.payload;
    if (!isRecord(payload) || typeof payload.shrunk !== 'number' || !Number.isFinite(payload.shrunk)) {
      return null;
    }
    return {
      kind: 'event',
      entityId: entityIdOf(parsed),
      event: event as unknown as TextureQualityEvent,
    };
  }

  if (parsed.type === STAGE_HOST_ERROR_FRAME_TYPE) {
    const code = typeof parsed.code === 'string' ? parsed.code.trim() : '';
    if (code === '') return null;
    const message =
      typeof parsed.message === 'string' ? parsed.message : String(parsed.message ?? '');
    return {
      kind: 'error',
      entityId: entityIdOf(parsed),
      code,
      message,
    };
  }

  return null;
}
