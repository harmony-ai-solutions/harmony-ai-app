/**
 * Engine-event ↔ avatar stage wiring helpers (avatar feature 5-1; desktop 4-1
 * parity).
 *
 * Pins the rules the session forwards on:
 *   - `AI_EXPRESSION_UPDATE` validation (an expression-less payload is refused);
 *   - `APPEARANCE_UPDATE` (both identity fields required; preview preserved);
 *   - `EXPRESSION_SET` shape guard;
 *   - the register handshake: payload shape, the two real wire types
 *     (`AVATAR_V1_REGISTER_EXPRESSIONS` / `..._STANCES`, no bare
 *     `AVATAR_V1_REGISTER`), the app plugin id, and the **silent** rule for
 *     `expression_keys_json === "null"`;
 *   - `AVATAR_V1_PRESENCE_REJECTED` parsing;
 *   - `fromEngineEvent` pass-through (unknown types ⇒ null, so the caller's
 *     default logging still runs).
 */

import {
  createInitialState,
  reduce,
  type AvatarStateSnapshot,
} from '@soulbitsai/avatar-stage';

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

import {
  APP_AVATAR_PLUGIN_ID,
  AVATAR_REGISTER_EVENT_TYPES,
  AVATAR_STAGE_ENGINE_EVENTS,
  buildRegisterPayloads,
  expressionChipView,
  keyListOf,
  normalizeAppearanceUpdatePayload,
  normalizeExpressionPayload,
  parseAvatarEngineEvent,
  poseProbeStagePayload,
  toStageEvent,
} from '../avatarStageEvents';

const appearance = (overrides: Record<string, unknown> = {}) => ({
  id: 'avap-1',
  character_profile_id: 'prof-1',
  library_item_id: 'avli-1',
  label: 'Default',
  gating_text: '',
  visibility: 'public',
  expression_keys_json: '["neutral","joy"]',
  stance_keys_json: '["idle"]',
  is_active: 1,
  sort_order: 0,
  created_at: '2026-11-22T10:00:00Z',
  updated_at: '2026-11-22T10:00:00Z',
  deleted_at: null,
  ...overrides,
});

const snapshot = (overrides: Partial<AvatarStateSnapshot> = {}): AvatarStateSnapshot => ({
  entity_id: 'ent-1',
  current_expression: null,
  active_appearance: appearance() as never,
  available_appearances: [appearance() as never],
  expression_set_ref: { set: 'character', registry: true, presences: [] },
  ...overrides,
});

describe('plugin identity', () => {
  it('the app registers as soulbits.app.ui (never the desktop id)', () => {
    expect(APP_AVATAR_PLUGIN_ID).toBe('soulbits.app.ui');
    expect(APP_AVATAR_PLUGIN_ID).not.toBe('soulbits.desktop.ui');
  });

  it('uses the real wire event types (there is no bare AVATAR_V1_REGISTER)', () => {
    expect(AVATAR_REGISTER_EVENT_TYPES.EXPRESSIONS).toBe('AVATAR_V1_REGISTER_EXPRESSIONS');
    expect(AVATAR_REGISTER_EVENT_TYPES.STANCES).toBe('AVATAR_V1_REGISTER_STANCES');
  });

  it('mirrors the desktop host event map plus RECORDING_INDICATOR (fifteen forwarded types)', () => {
    const expected = [
      'AI_EXPRESSION_UPDATE',
      'APPEARANCE_UPDATE',
      'EXPRESSION_SET',
      'AVATAR_V1_REQUEST_CAPABILITIES',
      'AVATAR_V1_PRESENCE_REJECTED',
      'ENTITY_UTTERANCE',
      'ENTITY_UTTERANCE_EDIT',
      'STT_SPEECH_STARTED',
      'STT_SPEECH_STOPPED',
      'STT_START_LISTEN',
      'STT_STOP_LISTEN',
      'TYPING_INDICATOR',
      'RECORDING_INDICATOR',
      'host/viseme',
      'host/playback',
    ].sort();
    expect(Object.values(AVATAR_STAGE_ENGINE_EVENTS).sort()).toEqual(expected);
  });
});

describe('RECORDING_INDICATOR (audio mode thinking, 7-4e C2)', () => {
  it.each([true, false])(
    'maps is_recording=%s onto the stage thinking event and the reducer state',
    isRecording => {
      const plan = parseAvatarEngineEvent(
        'RECORDING_INDICATOR',
        { entity_id: 'ent-1', is_recording: isRecording },
        1234,
      );
      expect(plan).toEqual({
        kind: 'stage-event',
        stageEvent: {
          type: 'TYPING_INDICATOR',
          payload: { entity_id: 'ent-1', is_typing: isRecording },
          t: 1234,
        },
      });
      const state = reduce(
        createInitialState(),
        (plan as Extract<typeof plan, { kind: 'stage-event' }>).stageEvent,
      );
      expect(state.thinking).toBe(isRecording);
    },
  );

  it('refuses a recording indicator without a boolean is_recording', () => {
    expect(parseAvatarEngineEvent('RECORDING_INDICATOR', null)).toBeNull();
    expect(parseAvatarEngineEvent('RECORDING_INDICATOR', { entity_id: 'ent-1' })).toBeNull();
    expect(
      parseAvatarEngineEvent('RECORDING_INDICATOR', {
        entity_id: 'ent-1',
        is_recording: 'yes',
      }),
    ).toBeNull();
  });
});

describe('payload normalization', () => {
  it('accepts a CharacterExpression and refuses an expression-less object', () => {
    expect(
      normalizeExpressionPayload({
        emotional_state: 'calm',
        facial_expression: 'soft_smile',
        expression_key: 'neutral',
        entity_id: 'ent-1',
      }),
    ).toMatchObject({ expression_key: 'neutral' });
    expect(normalizeExpressionPayload({ foo: 'bar' })).toBeNull();
    expect(normalizeExpressionPayload(null)).toBeNull();
    expect(normalizeExpressionPayload([])).toBeNull();
  });

  it('keeps a valid pose_probe and drops non-object probes without touching the rest', () => {
    expect(
      normalizeExpressionPayload({
        emotional_state: 'calm',
        facial_expression: 'smile',
        expression_key: 'neutral',
        pose_probe: { head_yaw: 35, hips_yaw: -20 },
      })?.pose_probe,
    ).toEqual({ head_yaw: 35, hips_yaw: -20 });

    expect(
      normalizeExpressionPayload({
        emotional_state: 'calm',
        facial_expression: 'smile',
        pose_probe: {},
      })?.pose_probe,
    ).toEqual({});

    for (const bad of ['nope', null, [], 7]) {
      const payload = normalizeExpressionPayload({
        emotional_state: 'calm',
        facial_expression: 'smile',
        expression_key: 'neutral',
        pose_probe: bad,
      });
      expect(payload).not.toBeNull();
      expect(payload).not.toHaveProperty('pose_probe');
      expect(payload?.expression_key).toBe('neutral');
    }
  });

  it('drops a non-number pose_probe axis and keeps its valid siblings', () => {
    expect(
      normalizeExpressionPayload({
        emotional_state: 'calm',
        facial_expression: 'smile',
        pose_probe: {
          head_yaw: '35',
          head_pitch: 12,
          head_roll: Number.NaN,
          hips_yaw: Number.POSITIVE_INFINITY,
        },
      })?.pose_probe,
    ).toEqual({ head_pitch: 12 });
  });

  it('maps the probe to the stage camelCase axes with absent axes as 0', () => {
    expect(poseProbeStagePayload({ head_yaw: 35, hips_yaw: -20 })).toEqual({
      headYaw: 35,
      headPitch: 0,
      headRoll: 0,
      hipsYaw: -20,
    });
    expect(poseProbeStagePayload({})).toEqual({
      headYaw: 0,
      headPitch: 0,
      headRoll: 0,
      hipsYaw: 0,
    });
  });

  it('requires both appearance identity fields and keeps a preview', () => {
    expect(
      normalizeAppearanceUpdatePayload({
        entity_id: 'ent-1',
        appearance_id: 'avap-2',
        binding_id: 'avap-2',
        reason: 'reveal',
        preview: { poster_url: '/p.png', generated_image_ref: 'img-1', junk: 1 },
      }),
    ).toEqual({
      entity_id: 'ent-1',
      appearance_id: 'avap-2',
      binding_id: 'avap-2',
      reason: 'reveal',
      preview: { poster_url: '/p.png', generated_image_ref: 'img-1' },
    });
    expect(normalizeAppearanceUpdatePayload({ entity_id: 'ent-1' })).toBeNull();
    expect(normalizeAppearanceUpdatePayload({ appearance_id: 'a' })).toBeNull();
  });

  it('keeps the reveal note and preview.kind, dropping malformed extras', () => {
    const withNote = normalizeAppearanceUpdatePayload({
      entity_id: 'ent-1',
      appearance_id: 'avap-2',
      reason: 'reveal',
      preview: { kind: 'generated', generated_image_ref: 'img-1' },
      note: {
        key: ' reveal.changed_outfit ',
        text: ' *Mira switches to their Gown* ',
        params: { name: 'Mira', design: 'Moon Gown', possessive: 'their', junk: 4 },
      },
    });
    expect(withNote).toEqual({
      entity_id: 'ent-1',
      appearance_id: 'avap-2',
      reason: 'reveal',
      preview: { kind: 'generated', generated_image_ref: 'img-1' },
      note: {
        key: 'reveal.changed_outfit',
        text: '*Mira switches to their Gown*',
        params: { name: 'Mira', design: 'Moon Gown', possessive: 'their' },
      },
    });

    // A poster preview kind is preserved too.
    expect(
      normalizeAppearanceUpdatePayload({
        entity_id: 'ent-1',
        appearance_id: 'avap-2',
        preview: { kind: 'poster', poster_url: '/p.png' },
      })?.preview,
    ).toEqual({ kind: 'poster', poster_url: '/p.png' });

    // An unknown preview kind is dropped while the rest of the preview stays.
    expect(
      normalizeAppearanceUpdatePayload({
        entity_id: 'ent-1',
        appearance_id: 'avap-2',
        preview: { kind: 'bogus', poster_url: '/p.png' },
      })?.preview,
    ).toEqual({ poster_url: '/p.png' });

    // A malformed/blank note is dropped — the appearance flip still passes.
    const noNote = normalizeAppearanceUpdatePayload({
      entity_id: 'ent-1',
      appearance_id: 'avap-2',
      note: { key: '  ', text: '', params: {} },
    });
    expect(noNote).toEqual({ entity_id: 'ent-1', appearance_id: 'avap-2' });
    expect(noNote?.note).toBeUndefined();
    expect(
      normalizeAppearanceUpdatePayload({
        entity_id: 'ent-1',
        appearance_id: 'avap-2',
        note: 'not-an-object',
      }),
    ).toEqual({ entity_id: 'ent-1', appearance_id: 'avap-2' });
  });

  it('drops a non-string possessive param while keeping the note', () => {
    const withNote = normalizeAppearanceUpdatePayload({
      entity_id: 'ent-1',
      appearance_id: 'avap-2',
      note: {
        key: 'reveal.changed_outfit',
        text: '*Mira switches to their Moon Gown*',
        params: { name: 'Mira', design: 'Moon Gown', possessive: 3 },
      },
    });
    expect(withNote?.note?.params).toEqual({ name: 'Mira', design: 'Moon Gown' });
  });

  it('parses key lists, tolerating the literal "null" and raw arrays', () => {
    expect(keyListOf('[" joy ", "joy", "", 3, "anger"]')).toEqual(['joy', 'anger']);
    expect(keyListOf('null')).toEqual([]);
    expect(keyListOf(null)).toEqual([]);
    expect(keyListOf(['a', 'a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('register handshake', () => {
  it('declares the bound appearance keys with the app plugin id', () => {
    const plan = buildRegisterPayloads(snapshot());
    expect(plan.reason).toBe('declared');
    expect(plan.pluginId).toBe('soulbits.app.ui');
    expect(plan.expressionSet).toBe('character');
    expect(plan.messages).toEqual([
      {
        eventType: 'AVATAR_V1_REGISTER_EXPRESSIONS',
        payload: {
          plugin_id: 'soulbits.app.ui',
          entries: [{ key: 'neutral' }, { key: 'joy' }],
        },
      },
      {
        eventType: 'AVATAR_V1_REGISTER_STANCES',
        payload: { plugin_id: 'soulbits.app.ui', entries: [{ key: 'idle' }] },
      },
    ]);
  });

  it('stays SILENT when the appearance declares the literal "null" key list', () => {
    const plan = buildRegisterPayloads(
      snapshot({
        active_appearance: appearance({
          expression_keys_json: 'null',
          stance_keys_json: 'null',
        }) as never,
      }),
    );
    expect(plan.reason).toBe('no-declared-expression-set');
    expect(plan.messages).toEqual([]);
  });

  it('stays silent with no appearance at all', () => {
    const plan = buildRegisterPayloads(
      snapshot({ active_appearance: null, available_appearances: [] }),
    );
    expect(plan.reason).toBe('no-appearance');
    expect(plan.messages).toEqual([]);
  });

  it('sends expressions only when no stances are declared', () => {
    const plan = buildRegisterPayloads(
      snapshot({
        active_appearance: appearance({ stance_keys_json: 'null' }) as never,
      }),
    );
    expect(plan.messages).toHaveLength(1);
    expect(plan.messages[0].eventType).toBe('AVATAR_V1_REGISTER_EXPRESSIONS');
  });

  it('honours a custom plugin id but falls back to the app id when blank', () => {
    expect(buildRegisterPayloads(snapshot(), 'other.plugin').pluginId).toBe('other.plugin');
    expect(buildRegisterPayloads(snapshot(), '   ').pluginId).toBe(APP_AVATAR_PLUGIN_ID);
  });

  it('reads the ACTIVE appearance, falling back to the first available one', () => {
    const plan = buildRegisterPayloads(
      snapshot({
        active_appearance: null,
        available_appearances: [
          appearance({ id: 'avap-9', expression_keys_json: '["calm"]' }) as never,
        ],
      }),
    );
    expect(plan.messages[0].payload.entries).toEqual([{ key: 'calm' }]);
  });
});

describe('parseAvatarEngineEvent', () => {
  it('wraps AI_EXPRESSION_UPDATE into a stage event stamped with the host clock', () => {
    const plan = parseAvatarEngineEvent(
      'AI_EXPRESSION_UPDATE',
      { emotional_state: 'calm', facial_expression: 'smile', expression_key: 'joy' },
      1234,
    );
    expect(plan?.kind).toBe('expression');
    if (plan?.kind !== 'expression') throw new Error('wrong kind');
    expect(plan.stageEvent).toMatchObject({ type: 'AI_EXPRESSION_UPDATE', t: 1234 });
  });

  it('forwards dominant_intensity on AI_EXPRESSION_UPDATE to the stage event', () => {
    const plan = parseAvatarEngineEvent(
      'AI_EXPRESSION_UPDATE',
      {
        entity_id: 'ent-1',
        emotional_state: 'happy',
        facial_expression: 'joy',
        dominant_emotion: 'joy',
        dominant_intensity: 7.5,
        expression_key: 'joy',
      },
      55,
    );
    expect(plan?.kind).toBe('expression');
    if (plan?.kind !== 'expression') throw new Error('wrong kind');
    expect(plan.stageEvent).toMatchObject({
      type: 'AI_EXPRESSION_UPDATE',
      t: 55,
      payload: { dominant_intensity: 7.5 },
    });
  });

  it('wraps APPEARANCE_UPDATE', () => {
    const plan = parseAvatarEngineEvent(
      'APPEARANCE_UPDATE',
      { entity_id: 'ent-1', appearance_id: 'avap-2' },
      10,
    );
    expect(plan?.kind).toBe('appearance');
  });

  it('accepts EXPRESSION_SET only with an effective set or plugin id', () => {
    expect(
      parseAvatarEngineEvent('EXPRESSION_SET', { plugin_id: 'p', effective_set: {}, merge_note: [] })
        ?.kind,
    ).toBe('expression-set');
    expect(parseAvatarEngineEvent('EXPRESSION_SET', {})).toBeNull();
  });

  it('parses the request-capabilities and presence-rejected payloads', () => {
    expect(
      parseAvatarEngineEvent('AVATAR_V1_REQUEST_CAPABILITIES', { entity_id: 'ent-1' }),
    ).toEqual({ kind: 'request-capabilities', entityId: 'ent-1' });
    expect(
      parseAvatarEngineEvent('AVATAR_V1_PRESENCE_REJECTED', {
        entity_id: 'ent-1',
        plugin_id: 'soulbits.app.ui',
        reason: 'claimed by a newer session',
      }),
    ).toEqual({
      kind: 'presence-rejected',
      entityId: 'ent-1',
      pluginId: 'soulbits.app.ui',
      reason: 'claimed by a newer session',
    });
  });

  it('returns null for malformed or non-avatar payloads (caller keeps logging)', () => {
    expect(parseAvatarEngineEvent('AI_EXPRESSION_UPDATE', {})).toBeNull();
    expect(parseAvatarEngineEvent('APPEARANCE_UPDATE', { entity_id: 'ent-1' })).toBeNull();
    expect(parseAvatarEngineEvent('ENTITY_UTTERANCE', 'not-an-object')).toBeNull();
    expect(parseAvatarEngineEvent('ENTITY_UTTERANCE', [])).toBeNull();
    expect(parseAvatarEngineEvent('TYPING_INDICATOR', {})).toBeNull();
    expect(parseAvatarEngineEvent('host/playback', {})).toBeNull();
    expect(parseAvatarEngineEvent('', {})).toBeNull();
    expect(parseAvatarEngineEvent('SOMETHING_ELSE', { entity_id: 'ent-1' })).toBeNull();
  });

  it.each<[string, Record<string, unknown>]>([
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
  ])('wraps %s into a stage event via the shared helper', (type, payload) => {
    const plan = parseAvatarEngineEvent(type, payload, 4242);
    expect(plan?.kind).toBe('stage-event');
    if (plan?.kind !== 'stage-event') throw new Error('wrong kind');
    expect(plan.stageEvent.type).toBe(type);
    expect(plan.stageEvent.t).toBe(4242);
    expect(plan.stageEvent.payload).toEqual(payload);
  });

  it('toStageEvent mirrors the shared fromEngineEvent (unknown types ⇒ null)', () => {
    expect(toStageEvent('NOPE', {}, 1)).toBeNull();
    expect(toStageEvent('TYPING_INDICATOR', { entity_id: 'e', is_typing: true }, 1)).toMatchObject({
      type: 'TYPING_INDICATOR',
      t: 1,
    });
    expect(Object.values(AVATAR_STAGE_ENGINE_EVENTS)).toContain('AI_EXPRESSION_UPDATE');
  });
});

describe('expressionChipView', () => {
  it('prefers expression_key and falls back to facial_expression', () => {
    expect(
      expressionChipView({
        expression_key: 'joy',
        expression_set: 'character',
        source: 'turn',
        emotional_state: 'happy',
        dominant_emotion: 'joy',
        dominant_intensity: 6.2,
      }),
    ).toEqual({
      key: 'joy',
      set: 'character',
      source: 'turn',
      emotionalState: 'happy',
      dominantEmotion: 'joy',
      intensity: 6.2,
    });
    expect(expressionChipView({ facial_expression: 'smile' })?.key).toBe('smile');
    expect(expressionChipView({})).toBeNull();
  });
});
