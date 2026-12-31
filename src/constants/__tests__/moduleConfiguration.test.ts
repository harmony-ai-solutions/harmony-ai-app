import {
  COGNITION_DECISION_PROVIDER_OPTIONS,
  DECISION_PROVIDERS,
  MODULE_TYPES,
  STT_SLOT_PROVIDER_OPTIONS,
  decisionCostNoticeKey,
  effectiveDecisionCalls,
  parseDecisionCallsJson,
  serializeDecisionCallsJson,
} from '../moduleConfiguration';
import enModuleConfig from '../../i18n/locales/en/moduleConfig.json';
import { capabilityDefaultsOf } from '../accountFieldSchemas';
import { PROVIDER_DEFAULTS } from '../moduleDefaults';
import { SOULBITS_MODEL_QUERY } from '../soulbitsModels';

describe('moduleConfiguration — provider list consistency', () => {
  it('lists the Soulbits Cloud provider for every module that has a Soulbits model catalog', () => {
    // Every module type that has a Soulbits model query MUST also expose the
    // Soulbits Cloud provider chip. This keeps the provider list and the model
    // catalog in sync (regression guard for Dom's feedback that STT/VAD were
    // missing Soulbits even though it is supported).
    for (const module of MODULE_TYPES) {
      if (SOULBITS_MODEL_QUERY[module.id]) {
        const hasSoulbits = module.providerOptions.some(p => p.id === 'soulbitscloud');
        expect(
          hasSoulbits,
        ).toBe(true);
      }
    }
  });

  it('has unique provider ids per module', () => {
    for (const module of MODULE_TYPES) {
      const ids = module.providerOptions.map(p => p.id);
      const unique = new Set(ids);
      expect(unique.size).toBe(ids.length);
    }
  });

  it('every provider option has a name and icon', () => {
    for (const module of MODULE_TYPES) {
      for (const provider of module.providerOptions) {
        expect(typeof provider.name).toBe('string');
        expect(provider.name.length).toBeGreaterThan(0);
        expect(typeof provider.icon).toBe('string');
      }
    }
  });
});

/**
 * Provider → module-type expectation map for the reactivated providers
 * (provider-registry 6-5 step 4). Deliberately a NEW, explicit map — it does
 * NOT extend the SOULBITS_MODEL_QUERY-gated loop above (which is
 * soulbitscloud-specific), so the picker reach of mistral/ollama/localai is
 * pinned directly.
 */
const REACTIVATED_PROVIDER_MODULES: Record<string, string[]> = {
  // Mistral: chat + embeddings only — NO tts/stt (audit: 4-7 builds no STT
  // client; Voxtral is out of engine scope) and no imagination.
  mistral: ['backend', 'cognition', 'movement', 'vision', 'rag'],
  // Ollama: chat family + rag, plus the STT transcription slot only
  // (R-AUDIO: `/v1/audio/transcriptions` exists — no tts, no VAD).
  ollama: ['backend', 'cognition', 'movement', 'vision', 'rag', 'stt'],
  // LocalAI: same set as openaicompatible.
  localai: ['backend', 'cognition', 'movement', 'rag', 'stt', 'tts', 'vision'],
};

describe('moduleConfiguration — reactivated providers (6-5)', () => {
  it('lists each reactivated provider in exactly the expected modules', () => {
    for (const [providerId, expectedModules] of Object.entries(REACTIVATED_PROVIDER_MODULES)) {
      const actualModules = MODULE_TYPES.filter(m =>
        m.providerOptions.some(p => p.id === providerId),
      )
        .map(m => m.id)
        .sort();
      expect(actualModules).toEqual([...expectedModules].sort());
    }
  });

  it('does not offer mistral for tts or stt', () => {
    const withMistral = MODULE_TYPES.filter(m =>
      m.providerOptions.some(p => p.id === 'mistral'),
    ).map(m => m.id);
    expect(withMistral).not.toContain('tts');
    expect(withMistral).not.toContain('stt');
  });

  it('does not offer ollama for tts (R-AUDIO: no stock TTS endpoint)', () => {
    const withOllama = MODULE_TYPES.filter(m =>
      m.providerOptions.some(p => p.id === 'ollama'),
    ).map(m => m.id);
    expect(withOllama).not.toContain('tts');
    expect(withOllama).not.toContain('imagination');
  });
});

describe('moduleConfiguration — OpenCode Go (opencodego)', () => {
  // OpenCode Go serves chat models for the four chat-family modules plus RAG
  // embeddings (qwen3-embedding-8b) — still no speech, so it is never offered
  // by tts/stt/imagination.
  const OPENCODEGO_MODULES = ['backend', 'cognition', 'movement', 'rag', 'vision'];

  it('lists OpenCode Go in the chat-family modules plus RAG', () => {
    const actualModules = MODULE_TYPES.filter(m =>
      m.providerOptions.some(p => p.id === 'opencodego'),
    )
      .map(m => m.id)
      .sort();
    expect(actualModules).toEqual([...OPENCODEGO_MODULES].sort());
  });

  it('never offers OpenCode Go for tts, stt or imagination', () => {
    for (const moduleType of ['tts', 'stt', 'imagination']) {
      const module = MODULE_TYPES.find(m => m.id === moduleType);
      expect(module?.providerOptions.some(p => p.id === 'opencodego')).toBe(false);
    }
  });

  it('offers OpenCode Go for RAG embeddings', () => {
    const rag = MODULE_TYPES.find(m => m.id === 'rag');
    expect(rag?.providerOptions.some(p => p.id === 'opencodego')).toBe(true);
  });

  it('renders as "OpenCode Go" with a console icon', () => {
    const option = MODULE_TYPES.find(m => m.id === 'backend')?.providerOptions.find(
      p => p.id === 'opencodego',
    );
    expect(option).toMatchObject({ name: 'OpenCode Go', icon: 'console-line' });
  });
});

describe('moduleConfiguration — STT per-slot provider lists (6-5 step 2 / A11 / R-AUDIO)', () => {
  it('transcription offers the five existing clients + soulvoice + ollama + localai', () => {
    expect(STT_SLOT_PROVIDER_OPTIONS.transcription.map(p => p.id)).toEqual([
      'openai',
      'openaicompatible',
      'openrouter',
      'soulbitscloud',
      'elevenlabs',
      'soulvoice',
      'ollama',
      'localai',
    ]);
  });

  it('VAD offers ONLY the providers with real VAD client implementations', () => {
    expect(STT_SLOT_PROVIDER_OPTIONS.vad.map(p => p.id)).toEqual([
      'soulbitscloud',
      'soulvoice',
      'local',
    ]);
    const local = STT_SLOT_PROVIDER_OPTIONS.vad.find(p => p.id === 'local');
    expect(local).toMatchObject({ id: 'local', name: 'Local (Silero)', requiresSpeechModel: true });
  });

  it('seeds the local VAD capability defaults in the engine catalog shape', () => {
    const overlay = capabilityDefaultsOf(
      'local',
      PROVIDER_DEFAULTS.local ?? {},
      'vad',
    );
    expect(overlay).toEqual({
      threshold: 0.5,
      negative_threshold: 0.35,
      min_speech_duration_ms: 250,
      min_silence_duration_ms: 100,
      speech_pad_ms: 30,
    });
  });

  it('labels ollama as experimental in the transcription list (R-AUDIO)', () => {
    const ollama = STT_SLOT_PROVIDER_OPTIONS.transcription.find(p => p.id === 'ollama');
    expect(ollama?.name).toMatch(/experimental/i);
  });

  it('does not offer ollama or localai for VAD', () => {
    const vadIds = STT_SLOT_PROVIDER_OPTIONS.vad.map(p => p.id);
    expect(vadIds).not.toContain('ollama');
    expect(vadIds).not.toContain('localai');
    expect(vadIds).not.toContain('openai');
    expect(vadIds).not.toContain('elevenlabs');
  });

  it('the stt module base list mirrors the transcription slot', () => {
    const stt = MODULE_TYPES.find(m => m.id === 'stt');
    expect(stt?.providerOptions.map(p => p.id)).toEqual(
      STT_SLOT_PROVIDER_OPTIONS.transcription.map(p => p.id),
    );
  });
});

describe('moduleConfiguration — cognition decision slot list (DM-2, DM-2b)', () => {
  it('offers OpenCode Go, OpenRouter and local OpenAI Compatible in order', () => {
    expect(DECISION_PROVIDERS.map(p => p.id)).toEqual([
      'opencodego',
      'openrouter',
      'openaicompatible',
    ]);
    expect(COGNITION_DECISION_PROVIDER_OPTIONS.map(p => p.id)).toEqual([
      'opencodego',
      'openrouter',
      'openaicompatible',
    ]);
    expect(COGNITION_DECISION_PROVIDER_OPTIONS).toEqual([
      { id: 'opencodego', name: 'OpenCode Go', icon: 'console-line' },
      { id: 'openrouter', name: 'OpenRouter', icon: 'router-wireless' },
      { id: 'openaicompatible', name: 'OpenAI Compatible', icon: 'server' },
    ]);
  });

  it('seeds jev-1.14 as the default decision capability overlay', () => {
    const overlay = capabilityDefaultsOf(
      'opencodego',
      PROVIDER_DEFAULTS.opencodego ?? {},
      'decision',
    );
    expect(overlay).toEqual({ model: 'jev-1.14' });
  });

  it('seeds an empty model for OpenRouter and OpenAI Compatible decision defaults', () => {
    for (const providerType of ['openrouter', 'openaicompatible']) {
      const overlay = capabilityDefaultsOf(
        providerType,
        PROVIDER_DEFAULTS[providerType] ?? {},
        'decision',
      );
      expect(overlay).toEqual({ model: '' });
    }
  });

  it('maps each decision provider to its cost sentence key and en wording (DM-2b)', () => {
    const copy = enModuleConfig as Record<string, string>;
    expect(decisionCostNoticeKey('opencodego')).toBe('decisionCostNotice');
    expect(decisionCostNoticeKey('openrouter')).toBe('decisionCostNoticeOpenRouter');
    expect(decisionCostNoticeKey('openaicompatible')).toBe(
      'decisionCostNoticeOpenAICompatible',
    );
    // Off / unknown keeps the original default sentence.
    expect(decisionCostNoticeKey('')).toBe('decisionCostNotice');
    expect(decisionCostNoticeKey('disabled')).toBe('decisionCostNotice');
    expect(decisionCostNoticeKey(undefined)).toBe('decisionCostNotice');

    expect(copy.decisionCostNotice).toBe(
      'Decision models are billed per use on OpenCode Go, at list price.',
    );
    expect(copy.decisionCostNoticeOpenRouter).toBe(
      "Decision models are billed per use by OpenRouter, at each model's listed price.",
    );
    expect(copy.decisionCostNoticeOpenAICompatible).toBe(
      'These calls go to the server you configured; there is no per-use cost.',
    );
  });
});

describe('moduleConfiguration — decision call flag helpers (DM-2)', () => {
  it('defaults expression on and the other three calls off', () => {
    expect(effectiveDecisionCalls('{}')).toEqual({
      expression: true,
      emotion: false,
      recon: false,
      outreach: false,
    });
    expect(effectiveDecisionCalls(undefined)).toEqual({
      expression: true,
      emotion: false,
      recon: false,
      outreach: false,
    });
  });

  it('preserves explicit false and known future keys', () => {
    expect(parseDecisionCallsJson('{"expression":false,"emotion":true}')).toEqual({
      expression: false,
      emotion: true,
    });
    expect(effectiveDecisionCalls('{"expression":false}').expression).toBe(false);
    expect(effectiveDecisionCalls('{"emotion":true}')).toMatchObject({
      expression: true,
      emotion: true,
    });
  });

  it('filters unknown keys, non-booleans and malformed JSON', () => {
    expect(parseDecisionCallsJson('{"expression":true,"bogus":true,"emotion":"yes"}')).toEqual({
      expression: true,
    });
    expect(parseDecisionCallsJson('{not json')).toEqual({});
    expect(parseDecisionCallsJson(null)).toEqual({});
  });

  it('serializes known keys to canonical JSON (empty → "{}")', () => {
    expect(serializeDecisionCallsJson({ expression: true })).toBe('{"expression":true}');
    expect(serializeDecisionCallsJson({ expression: false })).toBe('{"expression":false}');
    expect(serializeDecisionCallsJson({})).toBe('{}');
    expect(serializeDecisionCallsJson({ bogus: true })).toBe('{}');
  });
});

describe('moduleConfiguration — decision switch copy and four-flag body (DM-2d)', () => {
  it('pins the feelings, recon and outreach labels and sentences (DM-3 wording)', () => {
    const copy = enModuleConfig as Record<string, string>;
    expect(copy.decisionCallEmotion).toBe('Feelings');
    expect(copy.decisionCallEmotionHint).toBe(
      'Let the decision model score how this turn changes each of the eight feelings; the chat model still writes the reply.',
    );
    expect(copy.decisionCallRecon).toBe('Recon / self-reflection');
    expect(copy.decisionCallReconHint).toBe(
      'Let the decision model decide whether the character corrects its reply or adds a follow-up; the chat model still writes any added text.',
    );
    expect(copy.decisionCallOutreach).toBe('Outreach');
    expect(copy.decisionCallOutreachHint).toBe(
      'Let the decision model decide whether the character wants to reach out and to whom; the chat model still writes the message and inner thoughts.',
    );
  });

  it('keeps the generic privacy/fallback sentences and the provider cost sentences unchanged', () => {
    const copy = enModuleConfig as Record<string, string>;
    expect(copy.decisionPrivacyNotice).toBe(
      "When you use a decision model, these calls send the conversation's context to the provider chosen here.",
    );
    expect(copy.decisionPrivacyNotice).not.toMatch(/expression/i);
    expect(copy.decisionFallbackHint).toBe(
      'If a decision call fails or times out, the chat model answers as usual.',
    );
    expect(copy.decisionCostNotice).toBe(
      'Decision models are billed per use on OpenCode Go, at list price.',
    );
    expect(copy.decisionCostNoticeOpenRouter).toBe(
      "Decision models are billed per use by OpenRouter, at each model's listed price.",
    );
    expect(copy.decisionCostNoticeOpenAICompatible).toBe(
      'These calls go to the server you configured; there is no per-use cost.',
    );
  });

  it('emits all four flags in order from the effective defaults (DM-2d)', () => {
    expect(
      serializeDecisionCallsJson(effectiveDecisionCalls('{"emotion":true,"outreach":true}')),
    ).toBe('{"expression":true,"emotion":true,"recon":false,"outreach":true}');
  });
});
