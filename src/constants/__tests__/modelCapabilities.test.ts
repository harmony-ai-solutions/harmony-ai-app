/**
 * modelCapabilities — pure helpers over the engine's ModelInfo (provider-registry
 * 6-3): offline catalog module filtering + the R12 param-support warnings.
 */

import {
  MODULE_CAPABILITY_TAGS,
  catalogModelsForModule,
  liveModelsForModule,
  getAudioTagCapabilities,
  getAudioTagCapabilitiesForModel,
  getLegacyTagList,
  getSpeechOptions,
  isSamplingParamKey,
  isParamSupported,
  partitionFieldsBySupport,
  resolveEffectiveSpeechOptions,
  supportedParams,
  findModel,
} from '../modelCapabilities';
import type { ModelInfoDto } from '../../services/engine/EngineApiClient';
import {
  audioTagCapabilitiesChatterboxTurboFixture,
  audioTagCapabilitiesElevenV3Fixture,
} from '../../services/engine/__fixtures__/managementContract.fixtures';

const chat: ModelInfoDto = { id: 'chat-1', capabilities: ['chat'] };
const embed: ModelInfoDto = { id: 'embed-1', capabilities: ['embedding'] };
const unknown: ModelInfoDto = { id: 'unknown-1' };
const noTemp: ModelInfoDto = { id: 'notemp-1', capabilities: ['chat'], param_support: ['top_p'] };
// The R12 regression: capabilities DECLARED, param_support absent. Modality tags
// must never be treated as a param set.
const visionOnly: ModelInfoDto = { id: 'vision-1', capabilities: ['vision'] };

// Catalog-vocabulary rows (the engine emits semantic tags, not module names).
const allCapsLlm: ModelInfoDto = {
  id: 'llm-1',
  capabilities: ['tools', 'vision'],
  modalities: ['text', 'image'],
};
const ttsModel: ModelInfoDto = {
  id: 'tts-1',
  capabilities: ['text_to_speech'],
  modalities: ['text', 'audio'],
};
const sttModel: ModelInfoDto = {
  id: 'stt-1',
  capabilities: ['speech_to_text'],
  modalities: ['audio'],
};
const embeddingsModel: ModelInfoDto = {
  id: 'embed-2',
  modalities: ['text'],
  capabilities: [],
};

describe('catalogModelsForModule', () => {
  const models = [chat, embed, unknown];

  it('keeps models carrying the module tag and models with no declared tags', () => {
    const ids = catalogModelsForModule(models, 'backend').map((m) => m.id);
    expect(ids).toContain('chat-1');
    expect(ids).toContain('unknown-1');
    expect(ids).not.toContain('embed-1');
  });

  it('maps rag → embedding', () => {
    expect(MODULE_CAPABILITY_TAGS.rag).toEqual(['embedding']);
    expect(catalogModelsForModule(models, 'rag').map((m) => m.id)).toContain('embed-1');
  });

  it('returns [] for an unknown module (the STT VAD slot is live-only)', () => {
    expect(catalogModelsForModule(models, 'vad')).toEqual([]);
  });

  it('handles a null/undefined list', () => {
    expect(catalogModelsForModule(null, 'backend')).toEqual([]);
    expect(catalogModelsForModule(undefined, 'backend')).toEqual([]);
  });

  it('accepts the semantic text_to_speech tag for the tts module', () => {
    const ids = catalogModelsForModule([ttsModel, chat], 'tts').map((m) => m.id);
    expect(ids).toEqual(['tts-1']);
  });

  it('accepts the semantic speech_to_text tag for the stt module', () => {
    const ids = catalogModelsForModule([sttModel, ttsModel], 'stt').map((m) => m.id);
    expect(ids).toEqual(['stt-1']);
  });

  it('treats a tools/vision chat row as an LLM and as a vision model', () => {
    expect(catalogModelsForModule([allCapsLlm], 'backend').map((m) => m.id)).toEqual(['llm-1']);
    expect(catalogModelsForModule([allCapsLlm], 'cognition').map((m) => m.id)).toEqual(['llm-1']);
    expect(catalogModelsForModule([allCapsLlm], 'vision').map((m) => m.id)).toEqual(['llm-1']);
  });

  it('does not treat an embeddings row (no semantic chat tag) as an LLM', () => {
    expect(embeddingsModel.capabilities).toEqual([]);
    expect(catalogModelsForModule([embeddingsModel], 'backend')).toEqual([]);
    expect(catalogModelsForModule([embeddingsModel], 'rag')).toEqual([]);
  });

  it('keeps a model with no capability/modality metadata (unknown ⇒ don\'t hide)', () => {
    expect(catalogModelsForModule([unknown], 'backend').map((m) => m.id)).toEqual(['unknown-1']);
    expect(catalogModelsForModule([unknown], 'tts').map((m) => m.id)).toEqual(['unknown-1']);
  });

  it('separates decision models from chat pickers (DM-2)', () => {
    const decisionRow: ModelInfoDto = {
      id: 'jev-1.14',
      capabilities: ['decision'],
    };
    expect(MODULE_CAPABILITY_TAGS.decision).toEqual(['decision']);
    // Decision rows appear only in the decision slot.
    expect(catalogModelsForModule([decisionRow, chat], 'decision').map((m) => m.id)).toEqual([
      'jev-1.14',
    ]);
    // Chat-bearing rows are not offered as decision models.
    expect(catalogModelsForModule([decisionRow, chat], 'decision').map((m) => m.id)).not.toContain(
      'chat-1',
    );
    // Decision rows never leak into cognition's chat slot (or any LLM picker).
    expect(catalogModelsForModule([decisionRow, chat], 'cognition').map((m) => m.id)).toEqual([
      'chat-1',
    ]);
    expect(catalogModelsForModule([decisionRow, chat], 'backend').map((m) => m.id)).toEqual([
      'chat-1',
    ]);
  });

  it('is strict for the decision slot: only declared decision capability rows are offered (DM-2c)', () => {
    const decisionRow: ModelInfoDto = { id: 'gemini-decision-2', capabilities: ['decision'] };
    // A row with no capability metadata is NOT offered as a decision model …
    expect(catalogModelsForModule([unknown], 'decision')).toEqual([]);
    expect(
      catalogModelsForModule([decisionRow, chat, unknown, embeddingsModel], 'decision').map(
        (m) => m.id,
      ),
    ).toEqual(['gemini-decision-2']);
    // … while the general unknown ⇒ don't hide rule stays in force elsewhere.
    expect(catalogModelsForModule([unknown], 'backend').map((m) => m.id)).toEqual(['unknown-1']);
    expect(catalogModelsForModule([unknown], 'tts').map((m) => m.id)).toEqual(['unknown-1']);
  });
});

describe('liveModelsForModule — decision-only guard and fallback (DM-2c)', () => {
  const decisionLive: ModelInfoDto = {
    id: 'jev-1.14',
    label: 'Jev 1.14 (live)',
    capabilities: ['decision', 'reasoning'],
  };
  const decisionLive2: ModelInfoDto = {
    id: 'gemini-decision-1',
    label: 'Gemini Decision 1',
    capabilities: ['decision'],
  };
  const chatLive: ModelInfoDto = { id: 'deepseek-v4.1-flash', label: 'DeepSeek', capabilities: ['chat'] };
  const embedLive: ModelInfoDto = { id: 'text-embedding-3-small', label: 'Embeddings', capabilities: ['embedding'] };
  const untypedLive: ModelInfoDto = { id: 'untyped-live', label: 'Untyped' };

  it('keeps only decision-capability entries from a mixed live list', () => {
    expect(
      liveModelsForModule([decisionLive, chatLive, embedLive, untypedLive], 'decision')?.map(
        (m) => m.id,
      ),
    ).toEqual(['jev-1.14']);
    expect(
      liveModelsForModule([decisionLive2, decisionLive, chatLive], 'decision')?.map((m) => m.id),
    ).toEqual(['gemini-decision-1', 'jev-1.14']);
  });

  it('returns null when the live list has no decision entry (engine before discovery change)', () => {
    // An old engine returns the provider's whole untyped list for module=decision.
    expect(liveModelsForModule([chatLive, embedLive, untypedLive], 'decision')).toBeNull();
    expect(liveModelsForModule([], 'decision')).toBeNull();
    expect(liveModelsForModule(null, 'decision')).toBeNull();
  });

  it('returns null on a failed/errored/timed-out fetch for the decision slot', () => {
    expect(liveModelsForModule([decisionLive], 'decision', 'Provider unreachable')).toBeNull();
    expect(liveModelsForModule([decisionLive], 'decision', 'Request timed out')).toBeNull();
  });

  it('leaves the live list unchanged for other modules', () => {
    expect(liveModelsForModule([chatLive, decisionLive], 'backend')).toEqual([
      chatLive,
      decisionLive,
    ]);
    // A fetch error does not discard an existing live list on other slots.
    expect(liveModelsForModule([decisionLive], 'cognition', 'err')).toEqual([decisionLive]);
    expect(liveModelsForModule([], 'backend')).toEqual([]);
    expect(liveModelsForModule(null, 'backend')).toBeNull();
  });
});

describe('liveModelsForModule — embedding guard for RAG (DM-2d)', () => {
  const embedLive: ModelInfoDto = { id: 'text-embedding-3-small', capabilities: ['embedding'] };
  const embedAndChat: ModelInfoDto = { id: 'embed-chat', capabilities: ['embedding', 'chat'] };
  const chatLive: ModelInfoDto = { id: 'gpt-chat', capabilities: ['chat'] };
  const ttsLive: ModelInfoDto = { id: 'tts-live', capabilities: ['text_to_speech'] };
  const visionLive: ModelInfoDto = { id: 'vision-live', capabilities: ['vision'] };
  const untypedA: ModelInfoDto = { id: 'untyped-a' };
  const untypedB: ModelInfoDto = { id: 'untyped-b', capabilities: [] };

  it('offers embedding and untyped entries from a mixed live list, never chat or other typed ones', () => {
    expect(
      liveModelsForModule([embedLive, chatLive, untypedA], 'rag')?.map((m) => m.id),
    ).toEqual(['text-embedding-3-small', 'untyped-a']);
    expect(
      liveModelsForModule([embedAndChat, chatLive, ttsLive, visionLive], 'rag')?.map((m) => m.id),
    ).toEqual(['embed-chat']);
  });

  it('passes a live list of untyped entries through unchanged', () => {
    const untyped = [untypedA, untypedB];
    expect(liveModelsForModule(untyped, 'rag')).toEqual(untyped);
  });

  it('falls back to the offline catalogue when no live entry is embedding/untyped or the fetch errored', () => {
    expect(liveModelsForModule([chatLive, ttsLive, visionLive], 'rag')).toBeNull();
    expect(liveModelsForModule([], 'rag')).toBeNull();
    expect(liveModelsForModule(null, 'rag')).toBeNull();
    expect(liveModelsForModule([embedLive], 'rag', 'Request timed out')).toBeNull();
  });

  it('leaves the decision guard and the other modules’ passthrough unchanged', () => {
    const decisionLive: ModelInfoDto = { id: 'jev-1.14', capabilities: ['decision'] };
    expect(
      liveModelsForModule([decisionLive, chatLive, embedLive, untypedA], 'decision')?.map(
        (m) => m.id,
      ),
    ).toEqual(['jev-1.14']);
    expect(liveModelsForModule([chatLive, embedLive, untypedA], 'backend')).toEqual([
      chatLive,
      embedLive,
      untypedA,
    ]);
    expect(liveModelsForModule([chatLive, embedLive], 'cognition')).toEqual([chatLive, embedLive]);
    expect(liveModelsForModule([chatLive, embedLive], 'tts')).toEqual([chatLive, embedLive]);
  });
});

describe('param support (R12 warnings)', () => {
  it('classifies the sampling-param keys', () => {
    expect(isSamplingParamKey('temperature')).toBe(true);
    expect(isSamplingParamKey('top_p')).toBe(true);
    expect(isSamplingParamKey('model')).toBe(false);
    expect(isSamplingParamKey('voice_id')).toBe(false);
  });

  it('returns null (no warning) when the model declares no param set', () => {
    expect(supportedParams(unknown)).toBeNull();
    expect(isParamSupported(unknown, 'temperature')).toBeNull();
    expect(isParamSupported(undefined, 'temperature')).toBeNull();
  });

  it('ignores capabilities (modality tags are not a param set) — R12 regression', () => {
    expect(supportedParams(visionOnly)).toBeNull();
    expect(isParamSupported(visionOnly, 'temperature')).toBeNull();
    expect(isParamSupported(visionOnly, 'vision')).toBeNull();
  });

  it('warns only when a declared set omits the param', () => {
    expect(isParamSupported(noTemp, 'top_p')).toBe(true);
    expect(isParamSupported(noTemp, 'temperature')).toBe(false);
  });

  it('treats the completion-token aliases as ONE logical param', () => {
    const legacyTokens: ModelInfoDto = {
      id: 'tokens-1',
      capabilities: ['chat'],
      param_support: ['max_tokens'],
    };
    expect(isParamSupported(legacyTokens, 'max_completion_tokens')).toBe(true);
    expect(isParamSupported(legacyTokens, 'max_tokens')).toBe(true);
    expect(isParamSupported(legacyTokens, 'temperature')).toBe(false);

    const canonicalTokens: ModelInfoDto = {
      id: 'tokens-2',
      capabilities: ['chat'],
      param_support: ['max_completion_tokens'],
    };
    expect(isParamSupported(canonicalTokens, 'num_predict')).toBe(true);
  });
});

describe('partitionFieldsBySupport', () => {
  const fields = [{ key: 'temperature' }, { key: 'top_p' }, { key: 'model' }];

  it('keeps every field supported when the model declares no param set', () => {
    expect(partitionFieldsBySupport(fields, unknown)).toEqual({
      supportedFields: fields,
      unsupportedFields: [],
    });
    expect(partitionFieldsBySupport(fields, visionOnly).unsupportedFields).toEqual([]);
    expect(partitionFieldsBySupport(fields, undefined).unsupportedFields).toEqual([]);
  });

  it('splits a declared set into supported and unsupported fields', () => {
    const { supportedFields, unsupportedFields } = partitionFieldsBySupport(fields, noTemp);
    expect(supportedFields.map((f) => f.key)).toEqual(['top_p']);
    expect(unsupportedFields.map((f) => f.key)).toEqual(['temperature', 'model']);
  });

  it('keeps the canonical completion-token field supported when the model declares an alias', () => {
    const tokenFields = [{ key: 'max_completion_tokens' }, { key: 'temperature' }];
    const legacyTokens: ModelInfoDto = {
      id: 'tokens-1',
      capabilities: ['chat'],
      param_support: ['max_tokens'],
    };
    const { supportedFields, unsupportedFields } = partitionFieldsBySupport(
      tokenFields,
      legacyTokens,
    );
    expect(supportedFields.map((f) => f.key)).toEqual(['max_completion_tokens']);
    expect(unsupportedFields.map((f) => f.key)).toEqual(['temperature']);
  });
});

describe('getSpeechOptions', () => {
  it('reads meta.speech_options', () => {
    const model: ModelInfoDto = {
      id: 'tts-1',
      capabilities: ['tts'],
      meta: { speech_options: { operation_modes: ['voice_design'], languages: ['en'] } },
    };
    expect(getSpeechOptions(model)).toEqual({
      operation_modes: ['voice_design'],
      languages: ['en'],
    });
  });

  it('returns null when absent', () => {
    expect(getSpeechOptions(unknown)).toBeNull();
    expect(getSpeechOptions(undefined)).toBeNull();
    expect(getSpeechOptions({ id: 'x', meta: { speech_options: 'nope' } })).toBeNull();
  });
});

describe('resolveEffectiveSpeechOptions', () => {
  it('only advertises voice_cloning for families that can actually clone', () => {
    // Offline catalog (no declared metadata): the slug decides the family.
    const kitten = resolveEffectiveSpeechOptions(undefined, 'kitten-tts-mini', 'soulbitscloud');
    expect(kitten?.supports_voice_cloning).toBe(false);
    expect(kitten?.operation_modes).toEqual(['single_speaker_tts']);
    expect(kitten?.supported_generation_params).toEqual(['speed']);

    // An unknown model must not get a cloning CTA either (the TTS voice
    // picker shows a "use Voice Cloning" hint based on these flags).
    const unknownTts = resolveEffectiveSpeechOptions(undefined, 'ghost-tts', 'soulbitscloud');
    expect(unknownTts?.supports_voice_cloning).toBe(false);
    expect(unknownTts?.operation_modes).toEqual(['single_speaker_tts']);

    // Chatterbox + HarmonySpeech do clone via embeddings.
    for (const id of ['chatterbox', 'harmonyspeech']) {
      const options = resolveEffectiveSpeechOptions(undefined, id, 'soulbitscloud');
      expect(options?.supports_voice_cloning).toBe(true);
      expect(options?.operation_modes).toContain('voice_cloning');
    }
  });
});

describe('findModel', () => {
  it('finds by id and tolerates a null id', () => {
    expect(findModel([chat, embed], 'embed-1')?.id).toBe('embed-1');
    expect(findModel([chat], null)).toBeUndefined();
    expect(findModel(null, 'chat-1')).toBeUndefined();
  });
});

describe('kinded audio-tag capabilities (tts-voice-ux Phase 1)', () => {
  // Fixture-driven catalog: the engine's seeded Eleven v3 row (open 12/48/3),
  // the tag-free v2 row, and Chatterbox Turbo (closed 9/10, no breaks).
  const catalog: Record<string, ModelInfoDto[]> = {
    elevenlabs: [
      { id: 'eleven_v3', meta: { audio_tags: audioTagCapabilitiesElevenV3Fixture } },
      { id: 'eleven_multilingual_v2', meta: { speech_options: { paralinguistic_tags: [] } } },
    ],
    soulbitscloud: [
      { id: 'chatterbox_turbo', meta: { audio_tags: audioTagCapabilitiesChatterboxTurboFixture } },
    ],
  };

  it('resolves kinds by (provider, modelId) with the engine seed counts', () => {
    const el = getAudioTagCapabilities(catalog, 'elevenlabs', 'eleven_v3');
    expect(el.syntax).toBe('[{}]');
    expect(el.cues.mode).toBe('open');
    expect(el.tones.mode).toBe('open');
    expect(el.breaks.mode).toBe('open');
    expect(el.cues.vocabulary).toHaveLength(12);
    expect(el.tones.vocabulary).toHaveLength(48);
    expect(el.breaks.vocabulary).toHaveLength(3);

    const turbo = getAudioTagCapabilities(catalog, 'soulbitscloud', 'chatterbox_turbo');
    expect(turbo.cues.mode).toBe('closed');
    expect(turbo.tones.mode).toBe('closed');
    expect(turbo.cues.vocabulary).toHaveLength(9);
    expect(turbo.tones.vocabulary).toHaveLength(10);
  });

  it('folds a MISSING kind to none with an empty vocabulary (turbo has no breaks)', () => {
    const turbo = getAudioTagCapabilities(catalog, 'soulbitscloud', 'chatterbox_turbo');
    expect(turbo.breaks).toEqual({ mode: 'none', vocabulary: [] });
  });

  it('folds an unknown mode to none and drops malformed vocabulary entries', () => {
    const model: ModelInfoDto = {
      id: 'weird',
      meta: {
        audio_tags: {
          cues: { mode: 'ARCHIVED', vocabulary: ['laughs', '', 3, '  sighs  ', null] },
          tones: { mode: ' Open ', vocabulary: ['whispers'] },
        },
      },
    };
    const caps = getAudioTagCapabilitiesForModel(model);
    expect(caps.cues.mode).toBe('none');
    expect(caps.cues.vocabulary).toEqual(['laughs', 'sighs']);
    // A known mode is case/space tolerant.
    expect(caps.tones).toEqual({ mode: 'open', vocabulary: ['whispers'] });
    // No `syntax` on the wire ⇒ none is invented.
    expect(caps.syntax).toBeUndefined();
  });

  it('never fabricates: absent block / unknown model / unknown provider ⇒ all none', () => {
    const none = {
      cues: { mode: 'none', vocabulary: [] },
      tones: { mode: 'none', vocabulary: [] },
      breaks: { mode: 'none', vocabulary: [] },
    };
    expect(getAudioTagCapabilities(catalog, 'elevenlabs', 'eleven_multilingual_v2')).toEqual(none);
    expect(getAudioTagCapabilities(catalog, 'elevenlabs', 'ghost')).toEqual(none);
    expect(getAudioTagCapabilities(catalog, 'ghost', 'eleven_v3')).toEqual(none);
    expect(getAudioTagCapabilities({}, 'elevenlabs', 'eleven_v3')).toEqual(none);
    expect(getAudioTagCapabilities(null, 'elevenlabs', 'eleven_v3')).toEqual(none);
    expect(getAudioTagCapabilities(catalog, null, 'eleven_v3')).toEqual(none);
    expect(getAudioTagCapabilities(catalog, 'elevenlabs', null)).toEqual(none);
    expect(getAudioTagCapabilitiesForModel(undefined)).toEqual(none);
    expect(getAudioTagCapabilitiesForModel({ id: 'x', meta: { audio_tags: 'nope' } })).toEqual(none);
  });

  it('returns a fresh object per call (no shared mutable state)', () => {
    const first = getAudioTagCapabilities(catalog, 'elevenlabs', 'ghost');
    first.cues.vocabulary.push('injected');
    expect(getAudioTagCapabilities(catalog, 'elevenlabs', 'ghost').cues.vocabulary).toEqual([]);
  });

  it('getLegacyTagList is the declared flat list only (never fabricated)', () => {
    const withLegacy: ModelInfoDto = {
      id: 'old-engine-tts',
      meta: { speech_options: { paralinguistic_tags: ['[laugh]', ' ', '[sigh]'] } },
    };
    expect(getLegacyTagList(withLegacy)).toEqual(['[laugh]', '[sigh]']);
    expect(getLegacyTagList({ id: 'untagged', meta: {} })).toEqual([]);
    expect(getLegacyTagList(unknown)).toEqual([]);
    expect(getLegacyTagList(undefined)).toEqual([]);
    expect(
      getLegacyTagList({ id: 'bad', meta: { speech_options: { paralinguistic_tags: 'nope' } } }),
    ).toEqual([]);
  });

  it('resolveEffectiveSpeechOptions no longer injects the stale 5-tag Chatterbox list', () => {
    for (const id of ['chatterbox', 'chatterbox_turbo', 'chatterbox-multilingual']) {
      const options = resolveEffectiveSpeechOptions(undefined, id, 'soulbitscloud');
      expect(options?.paralinguistic_tags).toBeUndefined();
      // The family generation-param fallbacks are still correct.
      expect(Array.isArray(options?.supported_generation_params)).toBe(true);
    }
    const turbo = resolveEffectiveSpeechOptions(undefined, 'chatterbox_turbo', 'soulbitscloud');
    expect(turbo?.supported_generation_params).toEqual([
      'temperature',
      'repetition_penalty',
      'top_p',
      'norm_loudness',
    ]);
    const plain = resolveEffectiveSpeechOptions(undefined, 'chatterbox', 'soulbitscloud');
    expect(plain?.supported_generation_params).toContain('exaggeration');
  });

  it('keeps a DECLARED flat tag list untouched for an untagged model', () => {
    const model: ModelInfoDto = {
      id: 'chatterbox',
      meta: {
        speech_options: {
          paralinguistic_tags: ['[laugh]', '[sigh]'],
          supported_generation_params: ['temperature'],
        },
      },
    };
    const options = resolveEffectiveSpeechOptions(model, 'chatterbox', 'soulbitscloud');
    expect(options?.paralinguistic_tags).toEqual(['[laugh]', '[sigh]']);
  });
});
