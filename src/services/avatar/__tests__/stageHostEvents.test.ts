/**
 * Stage 0.8.0 host-event/error frames carried from `stage-web/stage.js` to
 * `AvatarStageWebView` outside the shared bridge codec.
 */

import {
  isStageHostFrame,
  parseStageHostFrame,
  STAGE_HOST_ERROR_FRAME_TYPE,
  STAGE_HOST_EVENT_FRAME_TYPE,
  TEXTURE_MEMORY_EXHAUSTED_CODE,
} from '../stageHostEvents';

const textureEvent = {
  type: 'texture_quality' as const,
  payload: {
    quality: 'auto' as const,
    cap: 1024,
    shrunk: 25,
    estimated_bytes: 186297030,
    reason: 'auto' as const,
  },
};

describe('stage host event frames', () => {
  it('parses a texture_quality host-event frame', () => {
    const raw = JSON.stringify({
      type: STAGE_HOST_EVENT_FRAME_TYPE,
      entityId: 'ent-1',
      event: textureEvent,
    });
    expect(isStageHostFrame(raw)).toBe(true);
    expect(parseStageHostFrame(raw)).toEqual({
      kind: 'event',
      entityId: 'ent-1',
      event: textureEvent,
    });
  });

  it('parses an error frame carrying texture_memory_exhausted', () => {
    const raw = JSON.stringify({
      type: STAGE_HOST_ERROR_FRAME_TYPE,
      entityId: null,
      code: TEXTURE_MEMORY_EXHAUSTED_CODE,
      message: 'texture memory exhausted at the 256px floor',
    });
    expect(isStageHostFrame(raw)).toBe(true);
    expect(parseStageHostFrame(raw)).toEqual({
      kind: 'error',
      entityId: null,
      code: TEXTURE_MEMORY_EXHAUSTED_CODE,
      message: 'texture memory exhausted at the 256px floor',
    });
  });

  it('ignores malformed payloads and unrelated frames', () => {
    expect(isStageHostFrame(null)).toBe(false);
    expect(isStageHostFrame('{not json')).toBe(false);
    expect(isStageHostFrame(JSON.stringify({ v: 1, type: 'stage/ready' }))).toBe(false);
    expect(parseStageHostFrame(JSON.stringify({ v: 1, type: 'stage/ready' }))).toBeNull();

    expect(
      parseStageHostFrame(
        JSON.stringify({
          type: STAGE_HOST_EVENT_FRAME_TYPE,
          entityId: 'ent-1',
          event: { type: 'texture_quality', payload: { shrunk: 'many' } },
        }),
      ),
    ).toBeNull();
    expect(
      parseStageHostFrame(
        JSON.stringify({
          type: STAGE_HOST_ERROR_FRAME_TYPE,
          entityId: 'ent-1',
          code: '',
          message: 'no code',
        }),
      ),
    ).toBeNull();
  });
});
