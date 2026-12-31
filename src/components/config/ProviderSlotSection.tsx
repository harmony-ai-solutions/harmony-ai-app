/**
 * ProviderSlotSection — one provider slot of the module-config form
 * (provider-registry 6-3, plan §7; reworked config-and-partner-ux 1-3 / 2-2 /
 * 2-3 / 3-1..3-8).
 *
 * Renders the final flow for a single slot:
 *
 *   General & Provider (optional Config Name + provider type chips + inline
 *   account picker) → Capability (engine-registry-backed model picker,
 *   module-scoped capability fields, sampling preset, model-gated TTS
 *   controls, supported-params 2-column grid + collapsed unsupported drawer).
 *
 * The parent (ModuleConfigEditScreen) owns the slot STATE (provider type,
 * `provider_account_id`, capability overlay) and the module-level sections; this
 * component owns the transient live-discovery state and the account-switch
 * revalidation (plan §3.2): when the account changes it debounces a live fetch
 * and marks an overlay model/voice ref stale when the new account's list lacks
 * it — never dropping the value.
 *
 * `singleCard` collapses General & Provider + Capability into ONE card (used by
 * the STT stage editor), while `footerContent` appends a module-owned section
 * (RAG's Embedding Concurrency) to the bottom of the capability card.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, TouchableOpacity, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ThemedCard } from '../themed/ThemedCard';
import { SectionHeader } from '../themed/SectionHeader';
import { ThemedText } from '../themed/ThemedText';
import { FormField } from './FormField';
import { AccountPicker } from './AccountPicker';
import { CatalogModelSelect } from './CatalogModelSelect';
import {
  ContextSizeSelect,
  isContextSizeModuleType,
  type ContextSizeModuleType,
} from './ContextSizeSelect';
import { VoicePicker } from './VoicePicker';
import { SelectPicker } from './SelectPicker';
import { SoulbitsModelSelect } from './SoulbitsModelSelect';
import { SamplingPresetSelect } from './SamplingPresetSelect';
import { AdvancedSamplingParams } from './AdvancedSamplingParams';
import { VoiceProfileBar } from './VoiceProfileBar';
import { VoiceCloneAndDesignSection } from './VoiceCloneAndDesignSection';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useProviderModels } from '../../hooks/useProviderModels';
import { useProviderCapabilityCatalog } from '../../hooks/useProviderCapabilityCatalog';
import {
  AUDIO_TAG_KINDS,
  catalogModelsForModule,
  findModel,
  liveModelsForModule,
  resolveEffectiveSpeechOptions,
  getAudioTagCapabilities,
  getLegacyTagList,
  getSpeechOptions,
  isSamplingParamKey,
  isParamSupported,
  partitionFieldsBySupport,
  type AudioTagCapabilities,
  type AudioTagKind,
  type AudioTagMode,
  type SpeechOptionsMeta,
} from '../../constants/modelCapabilities';
import {
  getProviderFieldsForModule,
  getProviderModelFieldKey,
  LLM_CHAT_MODULES,
  supportsLiveModelFetch,
} from '../../constants/providerFieldSchemas';
import type { FieldDefinition } from '../../constants/providerFieldSchemas';
import { isSimpleFieldKey } from '../../constants/moduleConfigVisibility';
import { hapticLightPress } from '../../utils/haptics';
import {
  CONTEXT_SIZE_DEFAULT,
  CONTEXT_WINDOW_CAPABILITY_KEY,
} from '../../utils/contextSize';
import type { ProviderOption } from '../../constants/moduleConfiguration';
import { isAccountLessProvider } from '../../constants/accountFieldSchemas';
import type { ProviderAccount } from '../../database/models';

/** The OpenAI-family providers whose extra sampling params render in Advanced. */
const OPENAI_FAMILY = ['openai', 'openaicompatible', 'openrouter', 'google', 'xai', 'anthropic'];

/** TTS providers whose named voice profiles live under `/api/voices`. */
const VOICE_PROFILE_PROVIDERS = ['soulvoice', 'soulbitscloud'];

/** TTS providers with a voice cloning / voice design workflow. */
const VOICE_CLONE_PROVIDERS = ['soulbitscloud', 'soulvoice', 'elevenlabs'];

/** TTS providers that get the model-gated Language + Base Voice dropdowns. */
const SOUL_TTS_PROVIDERS = ['soulbitscloud', 'soulvoice'];

/**
 * ElevenLabs models that are officially TAG-FREE: they have no audio-tag
 * capabilities and SPEAK any bracket tag aloud. They must never be offered an
 * accent (an accent is injected at the TTS boundary as a tag). The kinded
 * capability check already excludes them; this deny-list is the explicit belt
 * (owner-locked: never offer accents on these two).
 */
const TAG_FREE_ELEVEN_MODELS = ['eleven_multilingual_v2', 'eleven_turbo_v2_5'];

/** ElevenLabs model families whose delivery guides are READ ALOUD (v2 line). */
const ELEVEN_V2_FAMILY = /v2(_|$)|turbo_v2/;

/*
 * TTS Language / Base Voice options are ONLY ever derived from the selected
 * model's `meta.speech_options` (via `resolveEffectiveSpeechOptions`).
 *
 * There is deliberately NO static fallback list. The old generic values
 * ("Claire", "Nova", "Alloy", "Echo", "Auto", …) were rendered for models that
 * declare no voices at all — for chatterbox `voice` is silently ignored, and
 * KittenTTS/OpenVoice reject an unknown id with `Voice 'X' not available`
 * (research soulbits-model-defaults.md §0/§3/§7). A model that declares no
 * voices now gets a cloning hint (or no row) instead of a fabricated list.
 */

/** Engine sentinel written when a slot is deliberately turned off. */
const DISABLED_PROVIDER = 'disabled';

/** Module → capability-card title key (matches the HTML design previews). */
const CAPABILITY_TITLE_KEYS: Record<string, string> = {
  backend: 'capabilityChat',
  cognition: 'capabilityCognitionLlm',
  movement: 'capabilityMovementLlm',
  rag: 'capabilityEmbeddings',
  tts: 'voiceDesignCapability',
  vision: 'capabilityMultimodalVision',
  imagination: 'capabilityImageGeneration',
  decision: 'decisionSlotTitle',
};

/**
 * TTS fields that stay visible in Simple mode even though they are not in the
 * global SIMPLE_FIELD_KEYS list (the ElevenLabs 2×2 slider grid + boost row).
 */
const TTS_SIMPLE_EXTRA_KEYS: ReadonlySet<string> = new Set([
  'stability',
  'similarity_boost',
  'style',
  'speaker_boost',
]);

/**
 * Acoustic / prosody (and extended generation) keys that are gated by a TTS
 * model's `meta.speech_options.supported_generation_params` (Phase 3-5).
 */
const TTS_MODEL_GATED_KEYS: ReadonlySet<string> = new Set([
  'pitch',
  'energy',
  'style',
  'seed',
  'speed',
  'exaggeration',
  'cfg_weight',
  'norm_loudness',
  'temperature',
  'repetition_penalty',
  'top_p',
  'top_k',
  'min_p',
]);

export interface SlotState {
  providerType: string;
  accountId: string | null;
  capability: Record<string, any>;
}

export interface ProviderSlotSectionProps {
  slot: string;
  slotLabel: string;
  /** The module whose models are offered ('stt' / 'vad' / the module id). */
  modelModuleType: string;
  providerOptions: ProviderOption[];
  state: SlotState;
  /** Accounts of `state.providerType`. */
  accounts: ProviderAccount[];
  showAdvanced: boolean;
  explicitFields: Record<string, boolean>;
  /** Unified `General & Provider` card: current module config name. */
  configName?: string;
  onConfigNameChange?: (name: string) => void;
  /** Renders the compact `Simple | Advanced` switch in the Capability header. */
  onToggleAdvanced?: (next: boolean) => void;
  onProviderChange: (type: string) => void;
  onAccountChange: (accountId: string | null) => void;
  onCapabilityChange: (key: string, value: any) => void;
  onAddAccount: () => void;
  /** Module-owned content appended to the bottom of the capability card. */
  footerContent?: React.ReactNode;
  /** Collapse General & Provider + Capability into one card (STT stages). */
  singleCard?: boolean;
  /** Single-card mode: SectionHeader title (e.g. "STAGE 1: VAD…"). */
  cardTitle?: string;
  /** Single-card mode: right-hand badge text. */
  cardBadge?: string;
  /** Single-card mode: optional explanatory hint below the header. */
  cardHint?: string;
  /** Single-card mode: content rendered at the bottom of the card body even
   *  when no provider is selected (e.g. the decision slot's copy + checklist). */
  supplementContent?: React.ReactNode;
  /** Adds a `Disabled` provider chip. */
  allowDisable?: boolean;
  /** Chip label override (default: `disabledPushToTalk`). */
  disableLabel?: string;
  /** Clears (or disables) the slot's provider (used by the Disabled chip). */
  onDisableSlot?: () => void;
}

/**
 * Pair adjacent `width: 'half'` fields into a single 2-column row while
 * full-width fields occupy their own 1-element row (Phase 2-2 / 3-1).
 *
 * Pure and exported so the module-settings renderers (Cognition, Movement,
 * RAG, Vision, STT buffer) share the exact same layout pass.
 */
export function groupFieldsIntoRows(fields: FieldDefinition[]): FieldDefinition[][] {
  const rows: FieldDefinition[][] = [];
  let pendingHalf: FieldDefinition | null = null;

  for (const field of fields) {
    if (field.width === 'half') {
      if (pendingHalf) {
        rows.push([pendingHalf, field]);
        pendingHalf = null;
      } else {
        pendingHalf = field;
      }
    } else {
      if (pendingHalf) {
        rows.push([pendingHalf]);
        pendingHalf = null;
      }
      rows.push([field]);
    }
  }

  if (pendingHalf) rows.push([pendingHalf]);
  return rows;
}

/**
 * One gateway-style language descriptor (`soulbitscloud` speech_options):
 * `{code, name, voices}` — voices scoped to that language. Soulvoice's plain
 * language-name strings never become these.
 */
interface TtsLanguageScope {
  code?: string;
  name?: string;
  language?: string;
  id?: string;
  voices?: unknown;
}

/** One voice entry after normalization. */
interface TtsVoiceOption {
  id: string;
  name: string;
}

/**
 * Normalize one voice list: strings or descriptor objects keyed
 * `id`/`name`/`voice`. When a language is selected, descriptors that carry a
 * DIFFERENT `language` are dropped — soulvoice flattens HSE's nested
 * `languages[].voices[]` into `{voice, language, styles}` descriptors, so the
 * descriptor's own language is the per-language scope. Strings and
 * language-agnostic descriptors always stay (they cannot be scoped).
 */
function collectVoiceOptions(list: unknown, selectedLanguage = ''): TtsVoiceOption[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((raw): TtsVoiceOption | null => {
      if (typeof raw === 'string') {
        return raw === '' ? null : { id: raw, name: raw };
      }
      const entry = (raw ?? {}) as {
        id?: unknown;
        name?: unknown;
        voice?: unknown;
        language?: unknown;
      };
      const id = String(entry.id ?? entry.name ?? entry.voice ?? '').trim();
      if (id === '') return null;
      if (selectedLanguage) {
        const language = String(entry.language ?? '').trim().toLowerCase();
        if (language !== '' && language !== selectedLanguage) return null;
      }
      return { id, name: String(entry.name ?? id) };
    })
    .filter((voice): voice is TtsVoiceOption => voice !== null);
}

/** The descriptor id of a language entry (gateway `code`, soulvoice name, …). */
function languageScopeId(entry: TtsLanguageScope): string {
  return String(entry.code ?? entry.language ?? entry.id ?? entry.name ?? '').trim();
}

/**
 * Normalize a model's `speech_options.languages` into `{id, name}` picker
 * options. Declared shapes (research soulvoice §3.2, gateway `SpeechOptions`):
 *  - soulvoice live: plain names — `["default", "en", …]`
 *  - soulbitscloud gateway: descriptors — `[{code, name, voices}, …]`
 * `String(code)` over the gateway's objects produced the "[object Object]"
 * rows (owner report, 2026-10-22) — the id is now read from the fields.
 *
 * Returns `[]` when the model declares no languages: the caller HIDES the
 * picker rather than offering a fabricated language list (a wrong language
 * hard-fails the worker on KittenTTS and mislabels every other family).
 */
export function normalizeTtsLanguageOptions(
  languages: SpeechOptionsMeta['languages'],
): Array<{ id: string; name: string }> {
  const list = Array.isArray(languages) ? languages : [];
  return list
    .map((entry) => {
      if (typeof entry === 'string') {
        return { id: entry, name: entry };
      }
      const id = languageScopeId(entry as TtsLanguageScope);
      const name = String((entry as TtsLanguageScope).name ?? id);
      return { id, name };
    })
    .filter((option) => option.id !== '');
}

/**
 * Normalize a model's `speech_options.accents` — the ENGINE-SEEDED display
 * words an ElevenLabs v3/v4 voice can carry (e.g. `"British accent"`).
 *
 * The wire value is the tag WORD without provider brackets, because the engine
 * injects it as a start tag at the TTS boundary (brackets are boundary syntax
 * only). A stray `[British accent]` / `*British accent*` wrapper from an older
 * engine is unwrapped so the picker never shows — let alone teaches — bracket
 * syntax. Absent/empty ⇒ `[]`; the caller then shows NO picker (never
 * fabricate a list).
 */
export function normalizeTtsAccentOptions(
  accents: unknown,
): Array<{ id: string; name: string }> {
  if (!Array.isArray(accents)) return [];
  const seen = new Set<string>();
  const options: Array<{ id: string; name: string }> = [];
  for (const entry of accents) {
    if (typeof entry !== 'string') continue;
    const word = entry
      .trim()
      .replace(/^[[\]*]+/, '')
      .replace(/[[\]*]+$/, '')
      .trim();
    if (word === '' || seen.has(word)) continue;
    seen.add(word);
    options.push({ id: word, name: word });
  }
  return options;
}

/**
 * Normalize a model's selectable voices into `{id, name}` picker options,
 * tolerant of every declared shape:
 *  - flat strings (`soulbitscloud` gateway — present only when the model
 *    accepts `voice` WITHOUT a language scope, e.g. KittenTTS)
 *  - descriptor objects keyed `voice` (`{voice, language?, styles?}` —
 *    soulvoice live; the old normalizer only read `id`/`name`, so every
 *    soulvoice entry came out empty, got filtered, and the picker fell back
 *    to the generic list — the "voices never change with the model" report,
 *    owner 2026-10-22)
 *  - per-language voice scopes: when the model declares NO flat voices, the
 *    languages' own `voices` arrays are the source. A selected language that
 *    declares its own set SCOPES the picker to that set (Chatterbox
 *    Multilingual / OpenVoice); with no language selected the union of every
 *    language's voices is shown.
 *
 * An EMPTY result is meaningful: the model declares no voices (chatterbox /
 * harmonyspeech single-speaker mode), and the caller must not invent any.
 */
export function normalizeTtsVoiceOptions(
  speechOptions: SpeechOptionsMeta | null | undefined,
  languageValue?: string | null,
): TtsVoiceOption[] {
  const selected = String(languageValue ?? '').trim().toLowerCase();
  const languageEntries = (speechOptions?.languages ?? []).flatMap((entry) =>
    typeof entry === 'object' && entry !== null ? [entry as TtsLanguageScope] : [],
  );

  const scoped = languageEntries.find((entry) => {
    const id = languageScopeId(entry);
    return id !== '' && id.toLowerCase() === selected;
  });

  if (selected) {
    // A selected language that declares its own voice set scopes the picker.
    if (scoped && Array.isArray(scoped.voices) && (scoped.voices as unknown[]).length > 0) {
      return collectVoiceOptions(scoped.voices, selected);
    }

    // Flat (language-agnostic) voices — KittenTTS / soulvoice descriptors.
    const flat = collectVoiceOptions(speechOptions?.voices, selected);
    if (flat.length > 0) return flat;

    // A matched language that declares an EMPTY set is authoritative — never
    // borrow another language's voices for it (the worker would reject them).
    if (scoped) return [];
  }

  // No language selected (or the stored value is not in the descriptor): the
  // union of flat + every language's voices gives the picker something to show.
  const union = [
    ...collectVoiceOptions(speechOptions?.voices, selected),
    ...languageEntries.flatMap((entry) => collectVoiceOptions(entry.voices, selected)),
  ];
  const seen = new Set<string>();
  return union.filter((voice) => {
    if (seen.has(voice.id)) return false;
    seen.add(voice.id);
    return true;
  });
}

// ── Sibling components (Wave 2, same interfaces) ─────────────────────────────

export const ProviderSlotSection: React.FC<ProviderSlotSectionProps> = ({
  slot,
  slotLabel,
  modelModuleType,
  providerOptions,
  state,
  accounts,
  showAdvanced,
  explicitFields,
  configName,
  onConfigNameChange,
  onToggleAdvanced,
  onProviderChange,
  onAccountChange,
  onCapabilityChange,
  onAddAccount,
  footerContent,
  singleCard = false,
  cardTitle,
  cardBadge,
  cardHint,
  supplementContent,
  allowDisable = false,
  disableLabel,
  onDisableSlot,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('moduleConfig');
  const { catalog } = useProviderCapabilityCatalog();
  const [unsupportedOpen, setUnsupportedOpen] = useState(false);

  const account = useMemo(
    () => accounts.find((a) => a.id === state.accountId) ?? null,
    [accounts, state.accountId],
  );

  const { models: liveModels, voices, fetching, error: fetchError, fetchNow, scheduleFetch } =
    useProviderModels({ type: state.providerType, account, module: modelModuleType });

  // Auto-select the sole account of the type (plan §7 auto-collapse).
  const singleId = accounts.length === 1 ? accounts[0].id : null;
  useEffect(() => {
    if (singleId && state.accountId !== singleId) {
      onAccountChange(singleId);
    }
  }, [singleId, state.accountId, onAccountChange]);

  // Live discovery runs per provider AND module: the decision slot fetches for
  // opencodego / openrouter only (openaicompatible stays catalogue + Custom).
  const liveFetchAllowed = supportsLiveModelFetch(state.providerType, modelModuleType);

  // Account-switch revalidation (§3.2): debounced live fetch on every change
  // of provider type/module/account (incl. the initial load, so a persisted
  // ref is revalidated). A provider/account without live discovery sends
  // nothing — the hook has already cleared the previous provider's rows/error.
  const fetchIdentity = JSON.stringify([
    state.providerType,
    modelModuleType,
    state.accountId ?? '',
    account?.api_key ?? '',
    account?.base_url ?? '',
    account?.extra ?? '',
  ]);
  const prevFetchIdentity = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (liveFetchAllowed && state.accountId && prevFetchIdentity.current !== fetchIdentity) {
      scheduleFetch();
    }
    prevFetchIdentity.current = fetchIdentity;
  }, [liveFetchAllowed, fetchIdentity, state.accountId, scheduleFetch]);

  if (!theme) return null;

  // Decision slot: decision-only live guard + catalogue fallback on empty/error.
  const effectiveLiveModels = liveModelsForModule(liveModels, modelModuleType, fetchError);
  const entries =
    effectiveLiveModels ?? catalogModelsForModule(catalog[state.providerType], modelModuleType);
  // The model key is provider-specific (ElevenLabs uses `model_id` /
  // `stt_model_id`, xAI imagination uses `image_model`), so resolve it from the
  // schema rather than assuming `model`.
  const capabilityModelKey = getProviderModelFieldKey(state.providerType, modelModuleType);
  const currentModelId = state.capability[capabilityModelKey] ?? '';
  const selectedModel = findModel(entries, currentModelId);
  const modelStale =
    effectiveLiveModels != null &&
    !!currentModelId &&
    !effectiveLiveModels.some((m) => m.id === currentModelId);
  const voiceStale =
    voices != null &&
    !!state.capability.voice_id &&
    !voices.some((v) => v.voice_id === state.capability.voice_id);

  const speechOptions =
    modelModuleType === 'tts'
      ? resolveEffectiveSpeechOptions(selectedModel, currentModelId, state.providerType)
      : null;

  // ── Kinded audio-tag capabilities (tts-voice-ux Phase 2) ──
  // Resolved from the TIER-2 catalog by (providerType, modelId): live discovery
  // descriptors carry only the derived flat `paralinguistic_tags`, never
  // `audio_tags`. Everything here is normalizing-only — a model with no block
  // (or a tag-free one) yields all-`none` kinds, never a fabricated list.
  const catalogModelRow = findModel(catalog[state.providerType], currentModelId);
  const audioTagCapabilities: AudioTagCapabilities = getAudioTagCapabilities(
    catalog,
    state.providerType,
    currentModelId,
  );
  const activeTagKinds = AUDIO_TAG_KINDS.filter(
    (kind) => audioTagCapabilities[kind].mode !== 'none',
  );
  const hasAudioTagKinds = activeTagKinds.length > 0;
  /**
   * The LEGACY flat tag list (`speech_options.paralinguistic_tags`) — display
   * fallback only, for an older engine that has no kinded block yet. The
   * catalog row is authoritative; the live descriptor is the fallback source
   * when the catalog is sparse.
   */
  const legacyTagList = (() => {
    const fromCatalog = getLegacyTagList(catalogModelRow);
    if (fromCatalog.length > 0) return fromCatalog;
    const fromDescriptor = speechOptions?.paralinguistic_tags;
    return Array.isArray(fromDescriptor)
      ? fromDescriptor.filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '')
      : [];
  })();

  const isTts = modelModuleType === 'tts';
  const isSoulTts = isTts && SOUL_TTS_PROVIDERS.includes(state.providerType);
  const isElevenLabsTts = isTts && state.providerType === 'elevenlabs';
  const isOpenAiTts = isTts && state.providerType === 'openai';

  const sectionTitle = (section: string) => (slotLabel ? `${slotLabel} ${section}` : section);

  const capabilityTitleKey = CAPABILITY_TITLE_KEYS[modelModuleType];
  const capabilityTitle = capabilityTitleKey
    ? t(capabilityTitleKey)
    : sectionTitle(t('capability'));

  // ── Provider type chips (Phase 1-3: no redundant gradient pip) ──
  const isDisabledSelection =
    !state.providerType || state.providerType === DISABLED_PROVIDER;

  const renderProviderChips = () => (
    <View style={styles.providerChips}>
      {providerOptions.map((option) => {
        const isSelected = state.providerType === option.id;
        return (
          <TouchableOpacity
            key={`${slot}-${option.id}`}
            testID={`provider-option-${slot}-${option.id}`}
            style={[
              styles.providerChip,
              {
                borderColor: isSelected
                  ? theme.colors.accent.primary
                  : theme.colors.border.default,
                backgroundColor: isSelected
                  ? theme.colors.accent.primary + '1A'
                  : theme.colors.background.base,
              },
            ]}
            onPress={() => onProviderChange(option.id)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
          >
            <ThemedText
              size={13}
              variant={isSelected ? 'accent' : 'primary'}
              weight={isSelected ? 'medium' : 'normal'}
            >
              {option.name}
            </ThemedText>
            {isSelected && (
              <Icon name="check" size={14} color={theme.colors.accent.primary} style={{ marginLeft: 4 }} />
            )}
          </TouchableOpacity>
        );
      })}

      {allowDisable && (
        <TouchableOpacity
          testID={`provider-disabled-${slot}`}
          style={[
            styles.providerChip,
            {
              borderColor: isDisabledSelection
                ? theme.colors.accent.primary
                : theme.colors.border.default,
              backgroundColor: isDisabledSelection
                ? theme.colors.accent.primary + '1A'
                : theme.colors.background.base,
            },
          ]}
          onPress={() => {
            hapticLightPress();
            onDisableSlot?.();
          }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityState={{ selected: isDisabledSelection }}
        >
          <ThemedText
            size={13}
            variant={isDisabledSelection ? 'accent' : 'primary'}
            weight={isDisabledSelection ? 'medium' : 'normal'}
          >
            {disableLabel ?? t('disabledPushToTalk')}
          </ThemedText>
          {isDisabledSelection && (
            <Icon name="check" size={14} color={theme.colors.accent.primary} style={{ marginLeft: 4 }} />
          )}
        </TouchableOpacity>
      )}
    </View>
  );

  const renderProviderBlock = () => (
    <>
      <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
        {t('providerType')}
      </ThemedText>
      {renderProviderChips()}

      {state.providerType ? (
        isAccountLessProvider(state.providerType) ? (
          <View style={styles.accountInline} testID={`provider-model-note-${slot}`}>
            <ThemedText size={12} variant="muted">
              {t('localVadRequiresModel')}
            </ThemedText>
          </View>
        ) : (
          <View style={styles.accountInline}>
            <AccountPicker
              slot={slot}
              providerType={state.providerType}
              accounts={accounts}
              selectedId={state.accountId}
              onSelect={onAccountChange}
              onAddAccount={onAddAccount}
            />
          </View>
        )
      ) : null}
    </>
  );

  // ── Model metadata badge text (design parity across every module) ──
  const modelMetaBadge = (() => {
    if (modelModuleType === 'rag') {
      const dims = (selectedModel?.meta as Record<string, any> | undefined)?.embedding_dimensions;
      return dims !== undefined && dims !== null ? t('embeddingDimensions', { dims }) : null;
    }
    if (modelModuleType === 'tts') {
      return speechOptions?.supports_voice_cloning
        ? t('badgeTtsCloning')
        : t('badgeTtsMultiVoice');
    }
    if (modelModuleType === 'vision') return t('badgeVision');
    if (modelModuleType === 'imagination') {
      return state.providerType === 'comfyui' ? t('badgeComfyFetched') : t('badgeImage');
    }
    if (modelModuleType === 'stt') return t('badgeStt');
    if (modelModuleType === 'vad') return t('badgeVad');
    if (LLM_CHAT_MODULES.includes(modelModuleType as (typeof LLM_CHAT_MODULES)[number])) {
      return selectedModel?.capabilities?.includes('vision')
        ? t('badgeChatVision')
        : t('badgeChat');
    }
    return null;
  })();

  const modelLabelFor = (field: FieldDefinition): string => {
    if (modelModuleType === 'rag') return t('embeddingModel');
    if (modelModuleType === 'tts') return t('ttsModel');
    if (modelModuleType === 'decision') return t('decisionSlotModel');
    if (modelModuleType === 'imagination' && state.providerType === 'comfyui') {
      return t('checkpointModel');
    }
    return field.label;
  };

  // ── Model picker (catalog-backed; Soulbits Cloud keeps its own catalog) ──
  const renderModelField = (field: FieldDefinition) => {
    const label = modelLabelFor(field);

    return (
      <View key={field.key} style={styles.fieldWrap}>
        <View style={styles.modelLabelRow}>
          <ThemedText size={13} variant="secondary" style={styles.fieldLabelInline}>
            {label}
          </ThemedText>
          {modelMetaBadge ? (
            <View
              testID={
                modelModuleType === 'rag'
                  ? `embedding-dims-${slot}`
                  : `model-meta-${slot}`
              }
              style={[
                styles.metaBadge,
                {
                  borderColor: theme.colors.accent.secondary + '55',
                  backgroundColor: theme.colors.accent.secondary + '1A',
                },
              ]}
            >
              <ThemedText
                size={10}
                weight="medium"
                style={{ color: theme.colors.accent.secondary }}
              >
                {modelMetaBadge}
              </ThemedText>
            </View>
          ) : null}
        </View>

        {state.providerType === 'soulbitscloud' ? (
          <SoulbitsModelSelect
            moduleType={modelModuleType}
            value={state.capability[field.key] ?? ''}
            onChange={(m) => onCapabilityChange(field.key, m)}
          />
        ) : (
          <CatalogModelSelect
            providerType={state.providerType}
            moduleType={modelModuleType}
            value={state.capability[field.key] ?? ''}
            onChange={(m) => onCapabilityChange(field.key, m)}
            label={label}
            liveModels={liveModels}
            canFetch={account != null}
            fetching={fetching}
            fetchError={fetchError}
            // Decision-slot providers without a live listing get no Fetch
            // button (catalog + Custom… only).
            onFetch={liveFetchAllowed ? fetchNow : undefined}
            stale={modelStale}
          />
        )}

        {modelModuleType === 'rag' && (
          <ThemedText variant="muted" size={11} style={styles.hint}>
            {t('embeddingModelHint')}
          </ThemedText>
        )}
      </View>
    );
  };

  // ── One capability field ──
  const renderCapabilityField = (field: FieldDefinition, inUnsupportedDrawer = false) => {
    const isCatalogField =
      field.catalog === true ||
      (state.providerType === 'soulbitscloud' &&
        (field.key === 'model' || field.key === 'image_model'));

    if (isCatalogField) {
      return renderModelField(field);
    }

    if (field.key === 'voice_id' && state.providerType === 'elevenlabs') {
      return (
        <View key={field.key} style={styles.fieldWrap}>
          <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
            {t('voiceLiveCatalog')}
          </ThemedText>
          <VoicePicker
            label={t('voiceLiveCatalog')}
            value={state.capability.voice_id ?? ''}
            onChange={(id) => onCapabilityChange('voice_id', id)}
            voices={voices}
            stale={voiceStale}
          />
        </View>
      );
    }

    if (field.key === 'sampling_preset_name') {
      // SamplingPresetSelect renders its own header row inside `preset-box`,
      // so no extra label is emitted here (design parity, File 2).
      return (
        <View key={field.key} style={styles.fieldWrap}>
          <SamplingPresetSelect
            value={state.capability.sampling_preset_name ?? ''}
            onChange={(name) => onCapabilityChange('sampling_preset_name', name)}
            localValues={state.capability}
            explicitKeys={explicitFields}
            label={field.label}
          />
        </View>
      );
    }

    // R12 param warning (never a hard block). Fields in the collapsed drawer
    // get a single subtle subtitle instead of one orange pill each (Phase 2-2).
    const unsupported =
      !inUnsupportedDrawer &&
      isSamplingParamKey(field.key) &&
      isParamSupported(selectedModel, field.key) === false;

    return (
      <View key={field.key}>
        <FormField
          field={field}
          value={state.capability[field.key]}
          onChange={onCapabilityChange}
        />
        {unsupported && (
          <View
            testID={`param-warning-${slot}-${field.key}`}
            style={[styles.warnChip, { borderColor: theme.colors.status.warning }]}
          >
            <Icon name="alert-outline" size={12} color={theme.colors.status.warning} />
            <ThemedText size={11} style={{ color: theme.colors.status.warning }}>
              {t('paramUnsupported', { model: currentModelId })}
            </ThemedText>
          </View>
        )}
      </View>
    );
  };

  // ── Module-scoped capability fields (Phase 1-2 / 3-1..3-8) ──
  const gatedParams = speechOptions?.supported_generation_params;
  const declaredGatedParams =
    Array.isArray(gatedParams) && gatedParams.length > 0 ? new Set(gatedParams) : null;

  const moduleFields = getProviderFieldsForModule(state.providerType, modelModuleType).filter((f) => {
    if (f.key === 'name') return false;
    // TTS model-family gating: only show the acoustic/prosody params the
    // selected model declares (pitch/energy/style vs exaggeration/cfg_weight).
    if (
      modelModuleType === 'tts' &&
      declaredGatedParams &&
      TTS_MODEL_GATED_KEYS.has(f.key) &&
      !declaredGatedParams.has(f.key)
    ) {
      return false;
    }
    // Soulbits / Soulvoice TTS keeps Audio Format + Sample Rate in Advanced
    // mode (File 3 Tab 1), while OpenAI TTS shows Speed | Response Format in Simple.
    if (!showAdvanced && isSoulTts && (f.key === 'format' || f.key === 'sample_rate')) {
      return false;
    }
    if (
      !showAdvanced &&
      !isSimpleFieldKey(f.key) &&
      !(isTts && TTS_SIMPLE_EXTRA_KEYS.has(f.key))
    ) {
      return false;
    }
    // Unsupported sampling params are hidden in Simple mode (plan 6-3 step 3).
    if (
      !showAdvanced &&
      isSamplingParamKey(f.key) &&
      isParamSupported(selectedModel, f.key) === false
    ) {
      return false;
    }
    return true;
  });

  // Advanced: split model-supported fields from the truly unsupported ones.
  // Structural fields (model/voice/chips) are never "unsupported" — only
  // sampling params are partitioned.
  const structuralFields = moduleFields.filter((f) => !isSamplingParamKey(f.key));
  const samplingFields = moduleFields.filter((f) => isSamplingParamKey(f.key));
  const { supportedFields, unsupportedFields } = showAdvanced
    ? (() => {
        const { supportedFields: supportedSampling, unsupportedFields: unsupported } =
          partitionFieldsBySupport(samplingFields, selectedModel);
        return {
          supportedFields: [...structuralFields, ...supportedSampling],
          unsupportedFields: unsupported,
        };
      })()
    : { supportedFields: [...structuralFields, ...samplingFields], unsupportedFields: [] };

  const isLLMChatModule = LLM_CHAT_MODULES.includes(
    modelModuleType as (typeof LLM_CHAT_MODULES)[number],
  );
  const showAdvancedSampling =
    showAdvanced &&
    isLLMChatModule &&
    (OPENAI_FAMILY.includes(state.providerType) || state.providerType === 'soulbitscloud');

  const renderFieldRows = (fields: FieldDefinition[], prefix: string, inDrawer = false) =>
    groupFieldsIntoRows(fields).map((row) => (
      <View
        key={`${prefix}-${row.map((f) => f.key).join('-')}`}
        style={row.length > 1 ? styles.twoColRow : undefined}
      >
        {row.map((field) => (
          <View key={field.key} style={row.length > 1 ? styles.halfCol : undefined}>
            {renderCapabilityField(field, inDrawer)}
          </View>
        ))}
      </View>
    ));

  const renderUnsupportedDrawer = () => {
    if (!showAdvanced || unsupportedFields.length === 0) return null;
    const modelName = selectedModel?.label || selectedModel?.id || currentModelId;
    return (
      <View style={styles.unsupportedDrawerWrap}>
        <TouchableOpacity
          testID={`unsupported-params-drawer-${slot}`}
          onPress={() => {
            hapticLightPress();
            setUnsupportedOpen((open) => !open);
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded: unsupportedOpen }}
          style={[styles.unsupportedDrawer, { borderColor: theme.colors.status.warning }]}
        >
          <Icon name="alert-outline" size={13} color={theme.colors.status.warning} />
          <ThemedText size={12} style={{ color: theme.colors.status.warning, flex: 1 }}>
            {unsupportedOpen
              ? t('unsupportedParamsHide', { count: unsupportedFields.length })
              : t('unsupportedParams', {
                  count: unsupportedFields.length,
                  model: modelName,
                })}
          </ThemedText>
          <Icon
            name={unsupportedOpen ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={theme.colors.status.warning}
          />
        </TouchableOpacity>
        {unsupportedOpen && (
          <View style={styles.unsupportedBody}>
            <ThemedText variant="muted" size={11} style={styles.hint}>
              {t('unsupportedParamsHint')}
            </ThemedText>
            {renderFieldRows(unsupportedFields, `${slot}-unsupported`, true)}
          </View>
        )}
      </View>
    );
  };

  const renderModeSwitch = () => {
    if (!onToggleAdvanced) return null;
    return (
      <View style={[styles.modeSegmented, { backgroundColor: theme.colors.background.base }]}>
        <TouchableOpacity
          testID="mode-simple-button"
          onPress={() => {
            hapticLightPress();
            onToggleAdvanced(false);
          }}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityState={{ selected: !showAdvanced }}
          style={[styles.modeSegment, !showAdvanced && styles.modeSegmentActive]}
        >
          {!showAdvanced && (
            <LinearGradient
              colors={[theme.colors.accent.primary, theme.colors.accent.secondary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          )}
          <ThemedText
            size={11}
            weight="medium"
            variant={showAdvanced ? 'secondary' : 'primary'}
            style={!showAdvanced ? styles.modeSegmentActiveText : undefined}
          >
            {t('modeSimple')}
          </ThemedText>
        </TouchableOpacity>
        <TouchableOpacity
          testID="mode-advanced-button"
          onPress={() => {
            hapticLightPress();
            onToggleAdvanced(true);
          }}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityState={{ selected: showAdvanced }}
          style={[styles.modeSegment, showAdvanced && styles.modeSegmentActive]}
        >
          {showAdvanced && (
            <LinearGradient
              colors={[theme.colors.accent.primary, theme.colors.accent.secondary]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            />
          )}
          <ThemedText
            size={11}
            weight="medium"
            variant={showAdvanced ? 'primary' : 'secondary'}
            style={showAdvanced ? styles.modeSegmentActiveText : undefined}
          >
            {t('modeAdvanced')}
          </ThemedText>
        </TouchableOpacity>
      </View>
    );
  };

  const renderCardBadge = () => {
    if (!cardBadge) return null;
    const color = allowDisable ? theme.colors.status.success : theme.colors.accent.primary;
    return (
      <View
        style={[
          styles.cardBadge,
          { borderColor: color + '66', backgroundColor: color + '1A' },
        ]}
      >
        <ThemedText size={10} weight="medium" style={{ color }}>
          {cardBadge}
        </ThemedText>
      </View>
    );
  };

  const showVoiceProfileBar =
    modelModuleType === 'tts' && VOICE_PROFILE_PROVIDERS.includes(state.providerType);
  const showVoiceClone =
    modelModuleType === 'tts' && VOICE_CLONE_PROVIDERS.includes(state.providerType);
  const selectedVoiceName =
    state.capability.voice_name ??
    state.capability.voice ??
    state.capability.voice_id ??
    '';

  // ── TTS: Language + Base Voice + Accent (tts-voice-ux Phase 4) ──
  //
  // Every row is gated on DECLARED metadata (research §0/§3/§7):
  //  - Language renders only when the model declares `speech_options.languages`.
  //    A single declared language is the only one the worker accepts
  //    (KittenTTS: `default`) → a read-only locked row instead of a control
  //    that can hard-fail synthesis. Chatterbox Multilingual keeps this picker.
  //  - Base Voice renders only when the model declares voices (flat `voices[]`
  //    or `languages[].voices` scoped by the selected language). Models with
  //    no voice ids but a cloning pipeline (chatterbox / harmonyspeech) get a
  //    muted hint instead; models with neither get no row at all.
  //  - Accent is ELEVENLABS v3/v4 ONLY, sourced from `speech_options.accents`
  //    (engine-seeded display words) and bound to `capability.accent`, which
  //    the engine injects ONCE per utterance as a start tag. A tag-free model
  //    (v2 family) would SPEAK the tag aloud, so it never gets the picker.
  const renderLanguageAndAccent = () => {
    // A value saved while the descriptor bug was live can be the literal
    // "[object Object]" string (the old picker's option ids were
    // `String(languageObject)`); render that as unset instead of keeping it
    // as a phantom option row.
    const cleanPickerValue = (raw: string): string =>
      raw.includes('[object Object]') ? '' : raw;
    const languageValue = cleanPickerValue(String(state.capability.language ?? ''));
    const voiceValue = cleanPickerValue(String(state.capability.voice ?? ''));

    const declaredLanguageOptions = normalizeTtsLanguageOptions(speechOptions?.languages);
    const declaredVoiceOptions = normalizeTtsVoiceOptions(speechOptions, languageValue);

    const hasLanguages = declaredLanguageOptions.length > 0;
    const hasVoices = declaredVoiceOptions.length > 0;
    const languageLocked = declaredLanguageOptions.length === 1;

    const supportsCloning =
      speechOptions?.supports_voice_cloning === true ||
      (speechOptions?.operation_modes ?? []).includes('voice_cloning');

    // A seeded/saved value the descriptor omits is displayed as-is — never
    // silently cleared (case-sensitive match: 'Bella' ≠ 'bella' for the worker).
    const languageOptions = [...declaredLanguageOptions];
    if (languageValue && !languageOptions.some((o) => o.id === languageValue)) {
      languageOptions.push({ id: languageValue, name: languageValue });
    }
    const voiceOptions = [...declaredVoiceOptions];
    if (voiceValue && !voiceOptions.some((o) => o.id === voiceValue)) {
      voiceOptions.push({ id: voiceValue, name: voiceValue });
    }

    const languageBlock = !hasLanguages ? null : languageLocked ? (
      <View style={styles.halfCol}>
        <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
          {t('language')}
        </ThemedText>
        <View
          testID={`tts-language-locked-${slot}`}
          accessibilityLabel={`${t('language')}: ${languageValue || declaredLanguageOptions[0].id}`}
          accessibilityState={{ disabled: true }}
          style={[
            styles.lockedRow,
            {
              borderColor: theme.colors.border.default,
              backgroundColor: theme.colors.background.base,
            },
          ]}
        >
          <ThemedText size={13.5} numberOfLines={1} style={styles.lockedRowText}>
            {languageValue || declaredLanguageOptions[0].name}
          </ThemedText>
          <Icon name="lock-outline" size={14} color={theme.colors.text.muted} />
        </View>
        <ThemedText variant="muted" size={11} style={styles.hint}>
          {t('ttsLanguageLocked', { language: declaredLanguageOptions[0].name })}
        </ThemedText>
      </View>
    ) : (
      <View style={styles.halfCol}>
        <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
          {t('language')}
        </ThemedText>
        <SelectPicker
          label={t('language')}
          value={languageValue}
          options={languageOptions}
          onChange={(value) => onCapabilityChange('language', value)}
          placeholder={t('language')}
        />
      </View>
    );

    const voiceBlock = hasVoices ? (
      <View style={styles.halfCol}>
        <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
          {t('baseVoice')}
        </ThemedText>
        <SelectPicker
          label={t('baseVoice')}
          value={voiceValue}
          options={voiceOptions}
          onChange={(value) => onCapabilityChange('voice', value)}
          placeholder={t('baseVoice')}
        />
      </View>
    ) : supportsCloning ? (
      // No voice ids in single-speaker mode (chatterbox / harmonyspeech): the
      // speaker comes from the cloning workflow, so say so instead of showing
      // a picker whose value the worker ignores or rejects.
      <View style={styles.halfCol}>
        <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
          {t('baseVoice')}
        </ThemedText>
        <ThemedText
          testID={`tts-default-speaker-hint-${slot}`}
          variant="muted"
          size={12}
          style={styles.hint}
        >
          {t('ttsDefaultSpeakerHint')}
        </ThemedText>
      </View>
    ) : null;

    // ── Accent (ElevenLabs v3/v4 only) ──────────────────────────────────
    // The value is the tag WORD ("British accent") — never a bracketed tag:
    // brackets exist only at the TTS boundary, and the display deliberately
    // shows the plain human-readable word (no `[British accent]` teaching).
    const accentValue = cleanPickerValue(String(state.capability.accent ?? ''));
    const accentCapable =
      isElevenLabsTts &&
      hasAudioTagKinds &&
      !TAG_FREE_ELEVEN_MODELS.includes(String(currentModelId).toLowerCase());
    const declaredAccents = normalizeTtsAccentOptions(speechOptions?.accents);
    const accentOptions =
      declaredAccents.length > 0
        ? // The live descriptor is authoritative when it declares a list…
          declaredAccents
        : // …otherwise fall back to the tier-2 catalog row for this model.
          normalizeTtsAccentOptions(getSpeechOptions(catalogModelRow)?.accents);
    // A saved value the list omits stays visible as-is (same rule as
    // languages/voices) — never silently cleared.
    const accentList = [...accentOptions];
    if (accentValue && !accentList.some((option) => option.id === accentValue)) {
      accentList.push({ id: accentValue, name: accentValue });
    }

    let accentBlock: React.ReactNode = null;
    if (isElevenLabsTts) {
      if (!accentCapable) {
        // A stored accent on a tag-free model would be SPOKEN ALOUD: show the
        // stored value read-only with the reason, and no picker.
        accentBlock = accentValue ? (
          <View testID={`tts-accent-locked-${slot}`} style={styles.halfCol}>
            <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
              {t('accent')}
            </ThemedText>
            <View
              accessibilityLabel={`${t('accent')}: ${accentValue}`}
              accessibilityState={{ disabled: true }}
              style={[
                styles.lockedRow,
                {
                  borderColor: theme.colors.border.default,
                  backgroundColor: theme.colors.background.base,
                },
              ]}
            >
              <ThemedText size={13.5} numberOfLines={1} style={styles.lockedRowText}>
                {accentValue}
              </ThemedText>
              <Icon name="lock-outline" size={14} color={theme.colors.text.muted} />
            </View>
            <ThemedText variant="muted" size={11} style={styles.hint}>
              {t('accentLocked')}
            </ThemedText>
          </View>
        ) : null;
      } else if (accentOptions.length === 0) {
        // Declared-metadata-only rule: no seeded list ⇒ no picker, just the
        // honest reason (never fabricate an accent vocabulary).
        accentBlock = (
          <View testID={`tts-accent-none-${slot}`} style={styles.halfCol}>
            <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
              {t('accent')}
            </ThemedText>
            <ThemedText variant="muted" size={12} style={styles.hint}>
              {t('accentNoneHint')}
            </ThemedText>
          </View>
        );
      } else {
        accentBlock = (
          <View testID={`tts-accent-picker-${slot}`} style={styles.halfCol}>
            <ThemedText size={13} variant="secondary" style={styles.fieldLabel}>
              {t('accent')}
            </ThemedText>
            <SelectPicker
              label={t('accent')}
              value={accentValue}
              options={accentList}
              onChange={(value) => onCapabilityChange('accent', value)}
              placeholder={t('accent')}
            />
            <ThemedText variant="muted" size={11} style={styles.hint}>
              {t('accentBoundaryHint')}
            </ThemedText>
          </View>
        );
      }
    }

    const rows: React.ReactNode[] = [];
    if (languageBlock && voiceBlock) {
      rows.push(
        <View key="language-voice" style={styles.twoColRow}>
          {languageBlock}
          {voiceBlock}
        </View>,
      );
    } else if (languageBlock || voiceBlock) {
      // A lone row keeps full width instead of sitting in a half-empty column.
      rows.push(
        <View key="language-voice" style={styles.fieldWrap}>
          {languageBlock ?? voiceBlock}
        </View>,
      );
    }
    if (accentBlock) {
      rows.push(
        <View key="accent" style={styles.fieldWrap}>
          {accentBlock}
        </View>,
      );
    }
    if (rows.length === 0) return null;
    return <>{rows}</>;
  };

  /**
   * HarmonySpeech cannot synthesize without a speaker embedding — the worker
   * fails single-speaker requests outright (research §3/§7). Surface that
   * before the cloning UI so the user knows why there is no speaker picker.
   */
  const isHarmonySpeechModel =
    isSoulTts && String(currentModelId).toLowerCase().includes('harmonyspeech');

  const renderEmbeddingRequiredNotice = () => {
    if (!isHarmonySpeechModel) return null;
    return (
      <View
        testID={`tts-embedding-notice-${slot}`}
        style={[
          styles.noticeRow,
          {
            borderColor: theme.colors.status.warning + '66',
            backgroundColor: theme.colors.status.warning + '14',
          },
        ]}
      >
        <Icon name="account-voice" size={16} color={theme.colors.status.warning} />
        <ThemedText size={12} style={[styles.noticeText, { color: theme.colors.status.warning }]}>
          {t('ttsEmbeddingRequiredNotice')}
        </ThemedText>
      </View>
    );
  };

  // ── Voice expression: what the selected voice can actually DO (Phase 2) ──
  //
  // Three kind cards (cues / tones / breaks), each with its mode and its
  // vocabulary size, resolved from the tier-2 catalog. This replaces the old
  // Chatterbox-only flat tag pills, which advertised a stale 5-tag list on
  // models the engine has de-tagged (base/multilingual chatterbox have NO tag
  // tokens). The Chatterbox prosody SLIDERS are untouched (4b below).
  //
  // States:
  //  - kinds enabled → kind cards + the asterisk-boundary hint
  //  - no kinds, legacy flat list → ONE legacy "Supported tags · N" row
  //  - no kinds, no list → the none-state (stripped, never read aloud) plus the
  //    v2-family warning (EL v2 models officially SPEAK delivery guides)
  // Only providers/families where audio tags are meaningful render the block.
  const showVoiceExpression = () => {
    if (!isTts || !currentModelId) return false;
    if (hasAudioTagKinds || legacyTagList.length > 0) return true;
    if (isElevenLabsTts || isSoulTts) return true;
    // Another provider whose catalog row explicitly declares the block (even
    // if every kind currently resolves to `none`) — the syntax field is the
    // only trace a normalizer keeps of a present-but-empty block.
    return audioTagCapabilities.syntax !== undefined;
  };

  const renderVoiceExpression = () => {
    if (!showVoiceExpression()) return null;

    const kindLabel = (kind: AudioTagKind): string =>
      t(kind === 'cues' ? 'tagKindCues' : kind === 'tones' ? 'tagKindTones' : 'tagKindBreaks');
    const modeLabel = (mode: AudioTagMode): string =>
      t(mode === 'open' ? 'tagModeOpen' : mode === 'closed' ? 'tagModeClosed' : 'tagModeNone');
    const modeColor = (mode: AudioTagMode): string =>
      mode === 'open'
        ? '#38BDF8' // cyan — accepts arbitrary nonverbal spans
        : mode === 'closed'
          ? theme.colors.accent.primary // purple — fixed whitelist
          : theme.colors.text.muted;

    const tagCount = (kind: AudioTagKind): number =>
      audioTagCapabilities[kind].vocabulary.length;

    return (
      <View style={styles.prosodyBlock} testID={`tts-voice-expression-${slot}`}>
        <View style={styles.modelLabelRow}>
          <ThemedText size={12} variant="secondary" weight="medium">
            {t('voiceExpressionTitle')}
          </ThemedText>
        </View>

        {hasAudioTagKinds ? (
          <>
            <View style={styles.kindGrid}>
              {activeTagKinds.map((kind) => {
                const mode = audioTagCapabilities[kind].mode;
                const label = kindLabel(kind);
                const count = tagCount(kind);
                return (
                  <View
                    key={kind}
                    testID={`tts-tag-kind-${slot}-${kind}`}
                    accessibilityRole="text"
                    accessibilityLabel={`${label}, ${modeLabel(mode)}, ${count}`}
                    style={[
                      styles.kindCard,
                      {
                        borderColor: theme.colors.border.default,
                        backgroundColor: theme.colors.background.base,
                      },
                    ]}
                  >
                    <ThemedText size={11.5} weight="medium" numberOfLines={1}>
                      {`${label} · ${count}`}
                    </ThemedText>
                    <View
                      style={[
                        styles.metaBadge,
                        {
                          borderColor: modeColor(mode) + '66',
                          backgroundColor: modeColor(mode) + '1A',
                          alignSelf: 'flex-start',
                        },
                      ]}
                    >
                      <ThemedText size={9.5} weight="medium" style={{ color: modeColor(mode) }}>
                        {modeLabel(mode)}
                      </ThemedText>
                    </View>
                  </View>
                );
              })}
            </View>
            <ThemedText variant="muted" size={11}>
              {t('audioTagsBoundaryHint')}
            </ThemedText>
          </>
        ) : legacyTagList.length > 0 ? (
          // Old engine: a FLAT list only. Show its size, never invented kinds.
          <View
            testID={`tts-legacy-audio-tags-${slot}`}
            accessibilityRole="text"
            accessibilityLabel={`${t('audioTagsLegacyTitle', {
              count: legacyTagList.length,
            })}. ${t('audioTagsLegacyHint')}`}
            style={[
              styles.noticeRow,
              {
                borderColor: theme.colors.border.default,
                backgroundColor: theme.colors.background.base,
              },
            ]}
          >
            <Icon name="tag-multiple-outline" size={15} color={theme.colors.text.muted} />
            <View style={{ flex: 1 }}>
              <ThemedText size={12} weight="medium">
                {t('audioTagsLegacyTitle', { count: legacyTagList.length })}
              </ThemedText>
              <ThemedText variant="muted" size={11}>
                {t('audioTagsLegacyHint')}
              </ThemedText>
            </View>
          </View>
        ) : (
          <View
            testID="tts-no-audio-tags"
            accessibilityRole="text"
            accessibilityLabel={t('audioTagsNoneHint')}
            style={[
              styles.noticeRow,
              {
                borderColor: theme.colors.border.default,
                backgroundColor: theme.colors.background.base,
              },
            ]}
          >
            <Icon
              name="information-outline"
              size={15}
              color={theme.colors.text.muted}
            />
            <View style={{ flex: 1 }}>
              <ThemedText variant="muted" size={11.5}>
                {t('audioTagsNoneHint')}
              </ThemedText>
              {isElevenLabsTts && ELEVEN_V2_FAMILY.test(String(currentModelId).toLowerCase()) ? (
                <ThemedText
                  size={11}
                  style={[styles.hint, { color: theme.colors.status.warning }]}
                  testID={`tts-audio-tags-v2-warning-${slot}`}
                >
                  {t('audioTagsV2Warning')}
                </ThemedText>
              ) : null}
            </View>
          </View>
        )}
      </View>
    );
  };

  // ── Context window (LLM chat slots only) ──────────────────────────────
  // Backend / Cognition / Movement capability cards get the ContextSizeSelect
  // control directly under the model picker + its chips — in Simple AND
  // Advanced mode (it is an essential choice, not a deep technical knob).
  const isContextSizeSlot = isContextSizeModuleType(modelModuleType);
  const contextModelField = isContextSizeSlot
    ? supportedFields.find((field) => field.key === capabilityModelKey)
    : undefined;
  const contextRemainingFields = contextModelField
    ? supportedFields.filter((field) => field !== contextModelField)
    : supportedFields;

  // ── Capability body: TTS gets the design's exact top-to-bottom order ──
  const renderCapabilityContent = () => {
    if (modelModuleType === 'tts') {
      const modelField = supportedFields.find((f) => f.key === capabilityModelKey);
      const handled = new Set<string>();
      if (modelField) handled.add(modelField.key);
      if (isSoulTts) {
        handled.add('voice');
        handled.add('language');
        handled.add('voice_config_file');
      }
      if (isElevenLabsTts) {
        handled.add('voice_id');
      }
      if (isOpenAiTts) {
        handled.add('voice');
        handled.add('instructions');
      }

      const remaining = supportedFields.filter((f) => !handled.has(f.key));

      const voiceField = isOpenAiTts
        ? supportedFields.find((f) => f.key === 'voice')
        : undefined;
      const instructionsField = isOpenAiTts
        ? supportedFields.find((f) => f.key === 'instructions')
        : undefined;

      // Detect 3-column OpenVoice / HarmonySpeech trio (speed, pitch, energy)
      // vs Chatterbox duo (exaggeration, cfg_weight) vs ElevenLabs voice settings.
      const openVoiceTrioKeys = ['speed', 'pitch', 'energy'];
      const hasOpenVoiceTrio =
        isSoulTts &&
        openVoiceTrioKeys.every((k) => remaining.some((f) => f.key === k)) &&
        !remaining.some((f) => f.key === 'exaggeration');
      const openVoiceTrioFields = hasOpenVoiceTrio
        ? openVoiceTrioKeys
            .map((k) => remaining.find((f) => f.key === k)!)
            .filter(Boolean)
        : [];
      const hasChatterbox =
        isSoulTts && remaining.some((f) => f.key === 'exaggeration' || f.key === 'cfg_weight');
      const chatterboxPairFields = hasChatterbox
        ? remaining.filter((f) => f.key === 'exaggeration' || f.key === 'cfg_weight')
        : [];

      const afterProsodyRemaining = remaining.filter((f) => {
        if (hasOpenVoiceTrio && openVoiceTrioKeys.includes(f.key)) return false;
        if (hasChatterbox && (f.key === 'exaggeration' || f.key === 'cfg_weight')) return false;
        return true;
      });

      return (
        <>
          {showVoiceProfileBar && (
            <VoiceProfileBar
              selectedVoiceName={selectedVoiceName}
              capability={state.capability}
              onSelectProfile={(voiceName, loadedConfig) => {
                onCapabilityChange('voice_config_file', voiceName);
                if (loadedConfig) {
                  for (const [key, value] of Object.entries(loadedConfig)) {
                    onCapabilityChange(key, value);
                  }
                }
              }}
            />
          )}

          {/* 1 — Model, always first */}
          {modelField ? renderModelField(modelField) : null}

          {/* 1b — HarmonySpeech needs an embedding: explain before the workflow */}
          {renderEmbeddingRequiredNotice()}

          {/* 2b — Voice expression: cues / tones / breaks the voice supports */}
          {renderVoiceExpression()}

          {/* 2 — Voice cloning / design workflows, immediately below the model */}
          {showVoiceClone && (
            <VoiceCloneAndDesignSection
              providerType={state.providerType}
              accountId={state.accountId}
              selectedModel={selectedModel ?? null}
              capability={state.capability}
              onCapabilityChange={onCapabilityChange}
              onVoiceCloned={(voiceId) => onCapabilityChange('voice_id', voiceId)}
            />
          )}

          {/* 3 — Voice + language + accent pickers */}
          {(isSoulTts || isElevenLabsTts) && renderLanguageAndAccent()}
          {isElevenLabsTts &&
            supportedFields
              .filter((f) => f.key === 'voice_id')
              .map((field) => renderCapabilityField(field))}
          {isOpenAiTts && voiceField && renderCapabilityField(voiceField)}
          {isOpenAiTts && instructionsField && renderCapabilityField(instructionsField)}

          {/* 4a — OpenVoice V2 3-column Voice Modulation & Prosody */}
          {hasOpenVoiceTrio && (
            <View style={styles.prosodyBlock}>
              <View style={styles.modelLabelRow}>
                <ThemedText size={12} variant="secondary" weight="medium">
                  Voice Modulation &amp; Prosody (generation_options)
                </ThemedText>
                <View
                  style={[
                    styles.metaBadge,
                    {
                      borderColor: 'rgba(56, 189, 248, 0.35)',
                      backgroundColor: 'rgba(56, 189, 248, 0.14)',
                    },
                  ]}
                >
                  <ThemedText size={10} weight="medium" style={{ color: '#38BDF8' }}>
                    {selectedModel?.label || currentModelId || 'OpenVoice V2'}
                  </ThemedText>
                </View>
              </View>
              <View style={styles.threeColRow}>
                {openVoiceTrioFields.map((field) => (
                  <View key={field.key} style={styles.thirdCol}>
                    {renderCapabilityField(field)}
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* 4b — Chatterbox Expressivity & Prosody (sliders only: the flat tag
              pills are replaced by the kinded "Voice expression" block above) */}
          {hasChatterbox && (
            <View style={styles.prosodyBlock}>
              <View style={styles.modelLabelRow}>
                <ThemedText size={12} variant="secondary" weight="medium">
                  Chatterbox Expressivity &amp; Prosody
                </ThemedText>
                <View
                  style={[
                    styles.metaBadge,
                    {
                      borderColor: theme.colors.accent.primary + '55',
                      backgroundColor: theme.colors.accent.primary + '1A',
                    },
                  ]}
                >
                  <ThemedText
                    size={10}
                    weight="medium"
                    style={{ color: theme.colors.accent.primary }}
                  >
                    Chatterbox
                  </ThemedText>
                </View>
              </View>
              {renderFieldRows(chatterboxPairFields, `${slot}-cb`)}
            </View>
          )}

          {/* 4c — ElevenLabs Voice Settings header */}
          {isElevenLabsTts && afterProsodyRemaining.length > 0 && (
            <View style={styles.modelLabelRow}>
              <ThemedText size={12} variant="secondary" weight="medium">
                Voice Settings (Gated by /v1/models flags)
              </ThemedText>
              <View
                style={[
                  styles.metaBadge,
                  {
                    borderColor: 'rgba(56, 189, 248, 0.35)',
                    backgroundColor: 'rgba(56, 189, 248, 0.14)',
                  },
                ]}
              >
                <ThemedText size={10} weight="medium" style={{ color: '#38BDF8' }}>
                  can_use_style ✓
                </ThemedText>
              </View>
            </View>
          )}

          {/* 4d — Remaining acoustic / prosody grid + structural fields */}
          {renderFieldRows(afterProsodyRemaining, slot)}

          {showAdvancedSampling && (
            <AdvancedSamplingParams
              extraParamsJson={state.capability.extra_params || '{}'}
              onChange={(json) => onCapabilityChange('extra_params', json)}
            />
          )}

          {renderUnsupportedDrawer()}

          {footerContent ? (
            <View
              style={[styles.footerDivider, { borderTopColor: theme.colors.border.default }]}
            >
              {footerContent}
            </View>
          ) : null}
        </>
      );
    }

    return (
      <>
        {showVoiceProfileBar && (
          <VoiceProfileBar
            selectedVoiceName={selectedVoiceName}
            capability={state.capability}
            onSelectProfile={(voiceName, loadedConfig) => {
              onCapabilityChange('voice_config_file', voiceName);
              if (loadedConfig) {
                for (const [key, value] of Object.entries(loadedConfig)) {
                  onCapabilityChange(key, value);
                }
              }
            }}
          />
        )}

        {modelModuleType === 'vad' && showAdvanced && supportedFields.length > 1 ? (
          <>
            {renderFieldRows(
              supportedFields.filter((f) => f.key === 'model'),
              `${slot}-model`,
            )}
            <View style={styles.modelLabelRow}>
              <ThemedText size={12} variant="secondary" weight="medium">
                Silero VAD Sensitivity &amp; Timing
              </ThemedText>
              <View
                style={[
                  styles.metaBadge,
                  {
                    borderColor: theme.colors.accent.primary + '55',
                    backgroundColor: theme.colors.accent.primary + '1A',
                  },
                ]}
              >
                <ThemedText
                  size={10}
                  weight="medium"
                  style={{ color: theme.colors.accent.primary }}
                >
                  {state.providerType === 'local' ? t('localVadBadge') : 'POST /v1/audio/vad'}
                </ThemedText>
              </View>
            </View>
            {renderFieldRows(
              supportedFields.filter((f) => f.key !== 'model'),
              slot,
            )}
          </>
        ) : isContextSizeSlot ? (
          <>
            {contextModelField
              ? renderFieldRows([contextModelField], `${slot}-model`)
              : null}
            <ContextSizeSelect
              moduleType={modelModuleType as ContextSizeModuleType}
              value={
                typeof state.capability[CONTEXT_WINDOW_CAPABILITY_KEY] === 'number'
                  ? state.capability[CONTEXT_WINDOW_CAPABILITY_KEY]
                  : undefined
              }
              onChange={(tokens) =>
                // The default preset is the documented "unset" state — omit
                // the key so an untouched slot persists no overlay value.
                onCapabilityChange(
                  CONTEXT_WINDOW_CAPABILITY_KEY,
                  tokens === CONTEXT_SIZE_DEFAULT ? undefined : tokens,
                )
              }
              modelMax={selectedModel?.context}
              modelLabel={selectedModel?.label ?? (currentModelId || undefined)}
            />
            {renderFieldRows(contextRemainingFields, slot)}
          </>
        ) : (
          renderFieldRows(supportedFields, slot)
        )}

        {showAdvancedSampling && (
          <AdvancedSamplingParams
            extraParamsJson={state.capability.extra_params || '{}'}
            onChange={(json) => onCapabilityChange('extra_params', json)}
          />
        )}

        {renderUnsupportedDrawer()}

        {footerContent ? (
          <View
            style={[styles.footerDivider, { borderTopColor: theme.colors.border.default }]}
          >
            {footerContent}
          </View>
        ) : null}
      </>
    );
  };

  // ── Single-card mode (STT stage editor): Provider + Capability together ──
  if (singleCard) {
    return (
      <ThemedCard elevated style={styles.section}>
        <SectionHeader title={cardTitle ?? capabilityTitle} right={renderCardBadge()} />
        <View style={styles.sectionContent}>
          {cardHint ? (
            <ThemedText size={12} variant="muted" testID={`slot-hint-${slot}`}>
              {cardHint}
            </ThemedText>
          ) : null}
          {renderProviderBlock()}
          {state.providerType ? renderCapabilityContent() : null}
          {supplementContent ? (
            <View style={styles.supplementContent} testID={`slot-supplement-${slot}`}>
              {supplementContent}
            </View>
          ) : null}
        </View>
      </ThemedCard>
    );
  }

  return (
    <>
      {/* 1 — General & Provider (Config Name + Provider Type + inline Account) */}
      <ThemedCard elevated style={styles.section}>
        <SectionHeader
          title={onConfigNameChange ? t('generalAndProvider') : sectionTitle('Provider')}
        />
        <View style={styles.sectionContent}>
          {onConfigNameChange && (
            <FormField
              field={{
                key: 'name',
                label: t('configName'),
                type: 'text',
                required: true,
                placeholder: t('configNamePlaceholder'),
              }}
              value={configName ?? ''}
              onChange={(_key, value) => onConfigNameChange(value)}
              testID={`config-name-${slot}`}
            />
          )}

          {renderProviderBlock()}
        </View>
      </ThemedCard>

      {/* 2 — Capability */}
      {state.providerType ? (
        <ThemedCard elevated style={styles.section}>
          <SectionHeader title={capabilityTitle} right={renderModeSwitch()} />
          <View style={styles.sectionContent}>{renderCapabilityContent()}</View>
        </ThemedCard>
      ) : null}
    </>
  );
};

const styles = StyleSheet.create({
  section: { padding: 0, overflow: 'hidden', marginBottom: 12 },
  sectionContent: { paddingHorizontal: 14, paddingBottom: 14, paddingTop: 2, gap: 10 },
  supplementContent: { gap: 8, marginTop: 4 },
  fieldWrap: { marginBottom: 2 },
  fieldLabel: { marginBottom: 4 },
  fieldLabelInline: { marginBottom: 0, flexShrink: 1 },
  lockedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 8,
    minHeight: 38,
    gap: 6,
  },
  lockedRowText: { flex: 1 },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  noticeText: { flex: 1, lineHeight: 16 },
  modelLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  metaBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  cardBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  hint: { marginTop: 4 },
  accountInline: { marginTop: 4 },
  providerChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: -2 },
  providerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  twoColRow: { flexDirection: 'row', gap: 10 },
  halfCol: { flex: 1 },
  threeColRow: { flexDirection: 'row', gap: 8 },
  thirdCol: { flex: 1 },
  prosodyBlock: { gap: 8, marginTop: 2 },
  // Voice expression kind cards (cues / tones / breaks): an auto-fitting row,
  // matching the threeColRow conventions above without a fixed column count.
  kindGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kindCard: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 92,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 5,
  },
  footerDivider: {
    borderTopWidth: 1,
    marginTop: 10,
    paddingTop: 12,
  },
  warnChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: -12,
    marginBottom: 16,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    alignSelf: 'flex-start',
  },
  unsupportedDrawerWrap: { marginTop: 4 },
  unsupportedDrawer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  unsupportedBody: {
    marginTop: 8,
    paddingLeft: 4,
    paddingRight: 4,
  },
  modeSegmented: {
    flexDirection: 'row',
    borderRadius: 8,
    padding: 2,
    gap: 2,
  },
  modeSegment: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    overflow: 'hidden',
  },
  modeSegmentActive: {
    elevation: 1,
  },
  modeSegmentActiveText: {
    color: '#FFFFFF',
  },
});
