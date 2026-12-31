/**
 * providerFieldSchemas — capability schema additions owed by the engine phases
 * (provider-registry 6-5 step 3): full ollama option set, mistral param rules,
 * localai native-name superset, google thinking (4-3), xai image_model (4-4),
 * elevenlabs speed (4-6), soulvoice Silero VAD keys (4-11).
 */

import {
  DECISION_LIVE_FETCH_PROVIDERS,
  PROVIDER_SCHEMAS,
  getProviderFieldsForModule,
  getProviderModelFieldKey,
  supportsLiveModelFetch,
  withCanonicalCompletionTokens,
} from '../providerFieldSchemas';

const keys = (type: string): string[] =>
  (PROVIDER_SCHEMAS[type]?.fields ?? []).map(f => f.key);
const field = (type: string, key: string) =>
  (PROVIDER_SCHEMAS[type]?.fields ?? []).find(f => f.key === key);

describe('providerFieldSchemas — 6-5 capability additions', () => {
  it('ollama carries the full native option set (not the shortened list)', () => {
    expect(keys('ollama')).toEqual(
      expect.arrayContaining([
        'model',
        'top_k',
        'min_p',
        'repeat_penalty',
        'repeat_last_n',
        'num_ctx',
        'num_predict',
        'stop',
        'seed',
        'think',
        'format',
        'keep_alive',
      ]),
    );
  });

  it('ollama and localai flip hasModelFetch on (research §8.4/§8.5)', () => {
    expect(PROVIDER_SCHEMAS.ollama.hasModelFetch).toBe(true);
    expect(PROVIDER_SCHEMAS.localai.hasModelFetch).toBe(true);
  });

  it('mistral uses random_seed, drops max_completion_tokens, temperature max 1.5', () => {
    const mistralKeys = keys('mistral');
    expect(mistralKeys).toContain('random_seed');
    expect(mistralKeys).not.toContain('seed');
    expect(mistralKeys).not.toContain('max_completion_tokens');
    expect(field('mistral', 'temperature')?.max).toBe(1.5);
  });

  it('mistral exposes the reasoning_effort enum values', () => {
    const ids = (field('mistral', 'reasoning_effort')?.options ?? []).map(o => o.id);
    expect(ids).toEqual(
      expect.arrayContaining(['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh']),
    );
  });

  it('localai exposes the native sampling names accepted on /v1', () => {
    expect(keys('localai')).toEqual(
      expect.arrayContaining([
        'top_k',
        'min_p',
        'repeat_penalty',
        'repeat_last_n',
        'reasoning_effort',
      ]),
    );
  });

  it('google carries the thinking_level / thinking_budget fields (4-3)', () => {
    expect(keys('google')).toContain('thinking_level');
    expect(keys('google')).toContain('thinking_budget');
  });

  it('xai carries the dedicated image_model field (4-4)', () => {
    expect(keys('xai')).toContain('image_model');
  });

  it('elevenlabs carries the speed field (4-6)', () => {
    expect(keys('elevenlabs')).toContain('speed');
  });

  it('local carries the engine local VAD fields (contract 1.23.0)', () => {
    expect(PROVIDER_SCHEMAS.local.requiresSpeechModel).toBe(true);
    expect(PROVIDER_SCHEMAS.local.hasModelFetch).toBe(false);
    const vadKeys = getProviderFieldsForModule('local', 'vad').map(f => f.key);
    expect(vadKeys).toEqual([
      'threshold',
      'negative_threshold',
      'min_speech_duration_ms',
      'min_silence_duration_ms',
      'speech_pad_ms',
    ]);
    expect(vadKeys).not.toContain('model');
    expect(getProviderFieldsForModule('local', 'stt')).toEqual([]);
    expect(field('local', 'threshold')).toMatchObject({
      type: 'number',
      min: 0.01,
      max: 1,
      placeholder: '0.5',
    });
    expect(field('local', 'negative_threshold')).toMatchObject({
      min: 0,
      max: 1,
      placeholder: '0.35',
    });
    expect(field('local', 'min_speech_duration_ms')).toMatchObject({
      min: 0,
      max: 600000,
      placeholder: '250',
    });
    expect(field('local', 'min_silence_duration_ms')).toMatchObject({
      min: 0,
      max: 600000,
      placeholder: '100',
    });
    expect(field('local', 'speech_pad_ms')).toMatchObject({
      min: 0,
      max: 600000,
      placeholder: '30',
    });
  });

  it('soulvoice carries the Silero VAD params (4-11)', () => {
    expect(keys('soulvoice')).toEqual(
      expect.arrayContaining([
        'threshold',
        'min_speech_duration_ms',
        'min_silence_duration_ms',
        'speech_pad_ms',
        'return_seconds',
      ]),
    );
  });
});

describe('providerFieldSchemas — OpenCode Go', () => {
  it('carries the openaicompatible sampling surface (no auth/fingerprint fields)', () => {
    expect(keys('opencodego')).toEqual(
      expect.arrayContaining([
        'model',
        'sampling_preset_name',
        'temperature',
        'top_p',
        'top_k',
        'top_a',
        'min_p',
        'repetition_penalty',
        'frequency_penalty',
        'presence_penalty',
        'max_completion_tokens',
        'seed',
        'n',
        'response_format',
        'stop_tokens',
      ]),
    );
    const capabilityKeys = keys('opencodego');
    expect(capabilityKeys).not.toContain('auth');
    expect(capabilityKeys).not.toContain('fingerprint');
    expect(PROVIDER_SCHEMAS.opencodego.hasModelFetch).toBe(false);
  });

  it('scopes its sampling fields to the chat-family modules', () => {
    for (const moduleType of ['backend', 'cognition', 'movement', 'vision']) {
      const moduleKeys = getProviderFieldsForModule('opencodego', moduleType).map(f => f.key);
      expect(moduleKeys).toEqual(expect.arrayContaining(['temperature', 'max_completion_tokens']));
    }
    for (const moduleType of ['rag', 'tts', 'stt', 'vad', 'imagination']) {
      const moduleKeys = getProviderFieldsForModule('opencodego', moduleType).map(f => f.key);
      expect(moduleKeys).not.toContain('temperature');
      expect(moduleKeys).not.toContain('max_completion_tokens');
      expect(moduleKeys).not.toContain('sampling_preset_name');
    }
  });

  it('exposes only the model field for the RAG embedding capability', () => {
    const ragKeys = getProviderFieldsForModule('opencodego', 'rag').map(f => f.key);
    expect(ragKeys).toEqual(['model']);
    expect(field('opencodego', 'model')).toMatchObject({ catalog: true, label: 'Model' });
  });

  it('exposes only the model field for the decision capability (DM-2)', () => {
    const decisionKeys = getProviderFieldsForModule('opencodego', 'decision').map(f => f.key);
    expect(decisionKeys).toEqual(['model']);
    expect(getProviderModelFieldKey('opencodego', 'decision')).toBe('model');
    // Other decision-capable provider dialects keep model-only decision scope too.
    for (const type of ['openaicompatible', 'openrouter']) {
      expect(getProviderFieldsForModule(type, 'decision').map(f => f.key)).toEqual(['model']);
    }
  });

  it('leaves the local OpenAI-compatible decision model optional while chat keeps it required (DM-2b)', () => {
    const localDecisionModel = getProviderFieldsForModule('openaicompatible', 'decision').find(
      (f) => f.key === 'model',
    );
    expect(localDecisionModel).toMatchObject({
      key: 'model',
      catalog: true,
      required: false,
    });
    const localChatModel = getProviderFieldsForModule('openaicompatible', 'backend').find(
      (f) => f.key === 'model',
    );
    expect(localChatModel?.required).toBe(true);
    // OpenRouter still requires a model in the decision scope.
    expect(
      getProviderFieldsForModule('openrouter', 'decision').find((f) => f.key === 'model')
        ?.required,
    ).toBe(true);
  });
});

describe('providerFieldSchemas — decision live discovery (DM-2c)', () => {
  it('allows live discovery for the decision slot on opencodego and openrouter only', () => {
    expect(DECISION_LIVE_FETCH_PROVIDERS).toEqual(['opencodego', 'openrouter']);
    expect(supportsLiveModelFetch('opencodego', 'decision')).toBe(true);
    expect(supportsLiveModelFetch('openrouter', 'decision')).toBe(true);
    // The local server is a single-model server with no typed list.
    expect(supportsLiveModelFetch('openaicompatible', 'decision')).toBe(false);
    expect(supportsLiveModelFetch('openai', 'decision')).toBe(false);
  });

  it('keeps the provider-wide hasModelFetch marks and other slots unchanged', () => {
    expect(PROVIDER_SCHEMAS.opencodego.hasModelFetch).toBe(false);
    expect(PROVIDER_SCHEMAS.openrouter.hasModelFetch).toBe(false);
    expect(PROVIDER_SCHEMAS.openaicompatible.hasModelFetch).toBe(false);
    expect(supportsLiveModelFetch('opencodego', 'backend')).toBe(true);
    expect(supportsLiveModelFetch('openrouter', 'cognition')).toBe(true);
    expect(supportsLiveModelFetch('openaicompatible', 'backend')).toBe(true);
    expect(supportsLiveModelFetch('elevenlabs', 'tts')).toBe(true);
  });
});

describe('providerFieldSchemas — one logical completion-token limit', () => {
  const TOKEN_KEYS = ['max_tokens', 'max_completion_tokens', 'num_predict', 'max_output_tokens'];
  const tokenFields = (type: string) =>
    (PROVIDER_SCHEMAS[type]?.fields ?? []).filter((f) => TOKEN_KEYS.includes(f.key));

  it.each(['openai', 'openaicompatible', 'opencodego', 'openrouter', 'localai', 'xai', 'soulbitscloud'])(
    '%s exposes ONLY max_completion_tokens, labelled "Max Completion Tokens"',
    (type) => {
      const fields = tokenFields(type);
      expect(fields).toHaveLength(1);
      expect(fields[0]).toMatchObject({
        key: 'max_completion_tokens',
        label: 'Max Completion Tokens',
        disabledValue: 0,
      });
      expect(fields[0].tooltip).toContain('engine sends it');
    },
  );

  it.each([
    ['mistral', 'max_tokens'],
    ['ollama', 'num_predict'],
    ['google', 'max_output_tokens'],
    ['anthropic', 'max_tokens'],
  ])('%s keeps its native alias key %s, relabelled', (type, key) => {
    const fields = tokenFields(type);
    expect(fields).toHaveLength(1);
    expect(fields[0].key).toBe(key);
    expect(fields[0].label).toBe('Max Completion Tokens');
    expect(fields[0].tooltip).toBeTruthy();
  });

  it('no provider exposes "Max Tokens" / "Max Output Tokens" labels any more', () => {
    for (const schema of Object.values(PROVIDER_SCHEMAS)) {
      for (const schemaField of schema.fields) {
        expect(schemaField.label).not.toBe('Max Tokens');
        expect(schemaField.label).not.toBe('Max Output Tokens');
        expect(schemaField.label).not.toBe('Max Tokens (num_predict)');
      }
    }
  });
});

describe('withCanonicalCompletionTokens', () => {
  it('seeds max_completion_tokens from a legacy max_tokens value', () => {
    expect(withCanonicalCompletionTokens('openai', 'backend', { max_tokens: 2048 })).toMatchObject({
      max_tokens: 2048,
      max_completion_tokens: 2048,
    });
  });

  it('keeps the canonical value when both are stored', () => {
    const capability = { max_tokens: 2048, max_completion_tokens: 512 };
    expect(
      withCanonicalCompletionTokens('openai', 'backend', capability).max_completion_tokens,
    ).toBe(512);
  });

  it('ignores unset sentinels (-1 / 0)', () => {
    expect(
      withCanonicalCompletionTokens('openai', 'backend', {
        max_tokens: -1,
        max_completion_tokens: 0,
      }),
    ).toEqual({ max_tokens: -1, max_completion_tokens: 0 });
    expect(withCanonicalCompletionTokens('openai', 'backend', { max_tokens: 0 })).toEqual({
      max_tokens: 0,
    });
  });

  it('leaves single-field providers and non-chat modules untouched', () => {
    expect(withCanonicalCompletionTokens('mistral', 'backend', { max_tokens: 512 })).toEqual({
      max_tokens: 512,
    });
    expect(withCanonicalCompletionTokens('openai', 'tts', { max_tokens: 512 })).toEqual({
      max_tokens: 512,
    });
  });
});

describe('ElevenLabs model keys — the engine’s own capability keys', () => {
  it('TTS selects its model under `model_id` (no `model` alias)', () => {
    const ttsKeys = getProviderFieldsForModule('elevenlabs', 'tts').map((f) => f.key);
    expect(ttsKeys).toContain('model_id');
    expect(ttsKeys).not.toContain('model');
    expect(ttsKeys).not.toContain('stt_model_id');
    expect(field('elevenlabs', 'model_id')).toMatchObject({ catalog: true, label: 'Model' });
  });

  it('STT selects its model under `stt_model_id` (catalog-backed Scribe list)', () => {
    const sttKeys = getProviderFieldsForModule('elevenlabs', 'stt').map((f) => f.key);
    expect(sttKeys).toContain('stt_model_id');
    expect(sttKeys).not.toContain('model');
    expect(sttKeys).not.toContain('model_id');
    expect(field('elevenlabs', 'stt_model_id')).toMatchObject({ catalog: true, label: 'Model' });
  });

  it('voice settings stay TTS-only', () => {
    const sttKeys = getProviderFieldsForModule('elevenlabs', 'stt').map((f) => f.key);
    expect(sttKeys).not.toContain('voice_id');
    expect(sttKeys).not.toContain('stability');
    expect(sttKeys).not.toContain('similarity_boost');
  });
});

describe('getProviderModelFieldKey — the model key is not always `model`', () => {
  it('resolves the engine-specific keys', () => {
    expect(getProviderModelFieldKey('elevenlabs', 'tts')).toBe('model_id');
    expect(getProviderModelFieldKey('elevenlabs', 'stt')).toBe('stt_model_id');
    expect(getProviderModelFieldKey('xai', 'imagination')).toBe('image_model');
  });

  it('falls back to `model` for the providers that use it', () => {
    expect(getProviderModelFieldKey('openai', 'backend')).toBe('model');
    expect(getProviderModelFieldKey('anthropic', 'backend')).toBe('model');
    expect(getProviderModelFieldKey('xai', 'backend')).toBe('model');
  });
});
