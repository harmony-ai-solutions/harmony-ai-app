import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  StyleSheet,
  View,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
  RefreshControl,
  Modal,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import { useTranslation } from 'react-i18next';
import { useRoute, useNavigation, RouteProp, useFocusEffect } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createLogger } from '../../utils/logger';

const log = createLogger('[ModuleConfigEditScreen]');

/** Persisted user preference for the Simple vs Advanced view toggle. */
const MODE_TOGGLE_KEY = 'module_config_show_advanced';

import { ScreenHeader } from '../../components/themed/ScreenHeader';
import { KeyboardAwareScrollView } from '../../components/themed/KeyboardAwareScrollView';
import { ThemedCard } from '../../components/themed/ThemedCard';
import { SectionHeader } from '../../components/themed/SectionHeader';
import { ThemedView } from '../../components/themed/ThemedView';
import { ThemedText } from '../../components/themed/ThemedText';
import { hapticLightPress } from '../../utils/haptics';
import { useAppAlert } from '../../contexts/AppAlertContext';
import { AccountForm } from '../../components/providers/AccountForm';
import {
  ProviderSlotSection,
  groupFieldsIntoRows,
} from '../../components/config/ProviderSlotSection';
import type { SlotState } from '../../components/config/ProviderSlotSection';
import { FormField } from '../../components/config/FormField';
import { useProviderCapabilityCatalog } from '../../hooks/useProviderCapabilityCatalog';
import {
  catalogModelsForModule,
  findModel,
  getAudioTagCapabilities,
  getLegacyTagList,
  getSpeechOptions,
} from '../../constants/modelCapabilities';
import type { FieldDefinition } from '../../constants/providerFieldSchemas';
import {
  getProviderFieldsForModule,
  getProviderModelFieldKey,
  withCanonicalCompletionTokens,
} from '../../constants/providerFieldSchemas';
import {
  nextSoulbitsCapability,
  SOULBITS_MODULE_DEFAULT_MODEL,
} from '../../constants/soulbitsModelDefaults';
import {
  sanitizeNumericValues,
  validateNumericFields,
} from '../../utils/numericField';
import {
  COGNITION_DECISION_PROVIDER_OPTIONS,
  MODULE_TYPES,
  ModuleTypeConfig,
  ProviderOption,
  STT_SLOT_PROVIDER_OPTIONS,
  DecisionCallKey,
  decisionCostNoticeKey,
  effectiveDecisionCalls,
  parseDecisionCallsJson,
  serializeDecisionCallsJson,
} from '../../constants/moduleConfiguration';
import { MODULE_DEFAULTS, PROVIDER_DEFAULTS } from '../../constants/moduleDefaults';
import {
  filterAvailableProviders,
  getAvailableProviders,
  STORE_PROVIDER_ID,
} from '../../services/variant/providerAvailability';
import { invalidateEntityAccessCache } from '../../services/variant/entityAccess';
import { isStoreVariant } from '../../config/appVariant';
import { capabilityDefaultsOf } from '../../constants/accountFieldSchemas';
import { useAppTheme } from '../../contexts/ThemeContext';
import { SttTestPanel } from '../../components/config/SttTestPanel';
import { TtsTestPanel } from '../../components/config/TtsTestPanel';
import { disablePersonaVoice } from '../../services/voiceInput/personaVoice';
import {
  createBackendConfig, updateBackendConfig, getBackendConfig, deleteBackendConfig,
  createCognitionConfig, updateCognitionConfig, getCognitionConfig, deleteCognitionConfig,
  createMovementConfig, updateMovementConfig, getMovementConfig, deleteMovementConfig,
  createRAGConfig, updateRAGConfig, getRAGConfig, deleteRAGConfig,
  createSTTConfig, updateSTTConfig, getSTTConfig, deleteSTTConfig,
  createTTSConfig, updateTTSConfig, getTTSConfig, deleteTTSConfig,
  createVisionConfig, updateVisionConfig, getVisionConfig, deleteVisionConfig,
  createImaginationConfig, updateImaginationConfig, getImaginationConfig, deleteImaginationConfig,
  listAccounts, createAccount,
} from '../../database/repositories';
import type { ProviderAccount } from '../../database/models';
import type { ProviderAccountWriteDto } from '../../services/engine/EngineApiClient';

type RootStackParamList = {
  ModuleConfigEdit: {
    moduleType: string;
    configId?: string;
    /** The AI entity this config is wired to (edit-mode CreateAI). Enables
     *  entity-bound test panels (TTS) — absent in create mode. */
    entityId?: string;
  };
};

type ModuleConfigEditRouteProp = RouteProp<RootStackParamList, 'ModuleConfigEdit'>;
type ModuleConfigEditNavigationProp = NativeStackNavigationProp<RootStackParamList, 'ModuleConfigEdit'>;

/**
 * Seed the per-slot "explicit field" set from a loaded capability overlay: a
 * persisted value that differs from the provider's default was set explicitly
 * by the user (used by the preset preview chips to label overrides — plan §11
 * A3 "explicit local values override the preset").
 */
function explicitKeysFromPersisted(
  providerType: string,
  persisted: Record<string, any> | null | undefined,
): Record<string, boolean> {
  if (!persisted) return {};
  const defaults = PROVIDER_DEFAULTS[providerType] || {};
  const out: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(persisted)) {
    if (value === undefined || value === null || value === '') continue;
    if (String(value) !== String(defaults[key])) out[key] = true;
  }
  return out;
}

/** Parse a capability overlay (JSON string or object) into a plain object. */
function parseCapability(value: unknown): Record<string, any> {
  if (value && typeof value === 'object') return { ...(value as Record<string, any>) };
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Clamp-on-load repair for a persisted capability overlay: finite numbers are
 * pulled into the provider's declared field bounds (legacy configs saved by
 * the pre-validation inputs could hold temperature 5, threshold 99, NaN…),
 * NaN becomes unset. Returns the repaired overlay plus the keys that changed
 * so the caller can mark them user-explicit (a visible override, not a silent
 * rewrite).
 */
function sanitizeLoadedCapability(
  providerType: string,
  modelModuleType: string,
  capability: Record<string, any>,
): { capability: Record<string, any>; changed: string[] } {
  if (!providerType) return { capability, changed: [] };
  const fields = getProviderFieldsForModule(providerType, modelModuleType);
  // Legacy overlays stored the completion limit under an alias (`max_tokens`);
  // the single "Max Completion Tokens" input prefers canonical-else-legacy.
  const migrated = withCanonicalCompletionTokens(providerType, modelModuleType, capability);
  const { values, changed } = sanitizeNumericValues(fields, migrated);
  return { capability: values as Record<string, any>, changed };
}

/** Serialize a capability overlay, dropping undefined values (stable '{}'). */
function serializeCapability(values: Record<string, any>): string {
  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(values ?? {})) {
    if (value === undefined) continue;
    cleaned[key] = value;
  }
  return JSON.stringify(cleaned);
}

/** One provider slot definition (STT has two; every other module one). */
interface SlotDef {
  slot: string;
  label: string;
  providerField: string;
  accountField: string;
  capabilityField: string;
  modelModuleType: string;
  /** Optional slot: an empty provider is valid and skipped on save. */
  optional?: boolean;
}

const MODULE_REPOSITORIES: Record<string, {
  create: (config: any) => Promise<string>;
  update: (config: any) => Promise<void>;
  get: (id: string) => Promise<any | null>;
  delete: (id: string) => Promise<void>;
}> = {
  backend: { create: createBackendConfig, update: updateBackendConfig, get: getBackendConfig, delete: deleteBackendConfig },
  cognition: { create: createCognitionConfig, update: updateCognitionConfig, get: getCognitionConfig, delete: deleteCognitionConfig },
  movement: { create: createMovementConfig, update: updateMovementConfig, get: getMovementConfig, delete: deleteMovementConfig },
  rag: { create: createRAGConfig, update: updateRAGConfig, get: getRAGConfig, delete: deleteRAGConfig },
  stt: { create: createSTTConfig, update: updateSTTConfig, get: getSTTConfig, delete: deleteSTTConfig },
  tts: { create: createTTSConfig, update: updateTTSConfig, get: getTTSConfig, delete: deleteTTSConfig },
  vision: { create: createVisionConfig, update: updateVisionConfig, get: getVisionConfig, delete: deleteVisionConfig },
  imagination: { create: createImaginationConfig, update: updateImaginationConfig, get: getImaginationConfig, delete: deleteImaginationConfig },
};

const EMPTY_SLOT: SlotState = { providerType: '', accountId: null, capability: {} };

/**
 * Cognition decision slot call switches (DM-2d), in display order: expression
 * then the three further calls (feelings = `emotion`, recon, outreach). Labels
 * are the short switch names; hints carry the full sentences from DM-3. The
 * three further switches default off (`effectiveDecisionCalls`); expression
 * keeps its existing default on when the slot is configured.
 */
const DECISION_CALL_SWITCHES: ReadonlyArray<{
  key: DecisionCallKey;
  labelKey: string;
  hintKey?: string;
  testID: string;
}> = [
  {
    key: 'expression',
    labelKey: 'decisionCallExpression',
    testID: 'decision-call-expression',
  },
  {
    key: 'emotion',
    labelKey: 'decisionCallEmotion',
    hintKey: 'decisionCallEmotionHint',
    testID: 'decision-call-emotion',
  },
  {
    key: 'recon',
    labelKey: 'decisionCallRecon',
    hintKey: 'decisionCallReconHint',
    testID: 'decision-call-recon',
  },
  {
    key: 'outreach',
    labelKey: 'decisionCallOutreach',
    hintKey: 'decisionCallOutreachHint',
    testID: 'decision-call-outreach',
  },
];

/** STT's Realtime Stream Buffer fields (Advanced-only; validated on save). */
const STT_BUFFER_FIELDS: FieldDefinition[] = [
  {
    key: 'main_stream_time_millis',
    label: 'Chunk Window (ms)',
    type: 'number',
    width: 'half',
    placeholder: '2000',
  },
  {
    key: 'transition_stream_time_millis',
    label: 'Transition Overlap (ms)',
    type: 'number',
    width: 'half',
    placeholder: '1000',
  },
  {
    key: 'max_buffer_count',
    label: 'Max Speech Chunks',
    type: 'number',
    placeholder: '5',
  },
];

export const ModuleConfigEditScreen: React.FC = () => {
  const route = useRoute<ModuleConfigEditRouteProp>();
  const navigation = useNavigation<ModuleConfigEditNavigationProp>();
  const { theme } = useAppTheme();
  const { showAlert } = useAppAlert();
  const { t } = useTranslation('moduleConfig');
  const { bottom: safeBottom } = useSafeAreaInsets();

  const { moduleType, configId, entityId } = route.params;
  const isCreate = !configId;
  const isSTT = moduleType === 'stt';
  const isCognition = moduleType === 'cognition';

  // Module config fields (name + module-specific scalars).
  const [formValues, setFormValues] = useState<Record<string, any>>({
    name: '',
  });

  // Cognition decision slot per-call flags (persisted as decision_calls_json).
  const [decisionCalls, setDecisionCalls] = useState<Record<string, boolean>>({});

  // Per-slot provider state (provider type + account FK + capability overlay).
  const [slots, setSlots] = useState<Record<string, SlotState>>({});

  // Per-slot set of capability keys the user has explicitly set (session edits +
  // persisted values that differ from the provider defaults). Drives the preset
  // preview chips' "your explicit value wins" annotation (plan §11 A3).
  const [explicitFields, setExplicitFields] = useState<
    Record<string, Record<string, boolean>>
  >({});

  // Shared provider accounts (all types; filtered per slot by the chosen type).
  const [accounts, setAccounts] = useState<ProviderAccount[]>([]);
  // The "Add account…" modal target (slot) — null when closed.
  const [editorSlot, setEditorSlot] = useState<string | null>(null);
  const [savingAccount, setSavingAccount] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Simple vs Advanced mode toggle — Simple hides the deep technical fields.
  const [showAdvanced, setShowAdvanced] = useState(false);
  // STT presents one interactive 2-stage pipeline instead of two slot walls.
  const [activeSttStage, setActiveSttStage] = useState<'vad' | 'transcription'>('transcription');
  const { catalog } = useProviderCapabilityCatalog();

  const slotDefs: SlotDef[] = useMemo(
    () =>
      isSTT
        ? [
            {
              slot: 'transcription',
              label: 'Transcription',
              providerField: 'transcription_provider',
              accountField: 'transcription_provider_account_id',
              capabilityField: 'transcription_capability_json',
              modelModuleType: 'stt',
            },
            {
              slot: 'vad',
              label: 'VAD',
              providerField: 'vad_provider',
              accountField: 'vad_provider_account_id',
              capabilityField: 'vad_capability_json',
              modelModuleType: 'vad',
            },
          ]
        : isCognition
          ? [
              {
                slot: 'provider',
                label: '',
                providerField: 'provider',
                accountField: 'provider_account_id',
                capabilityField: 'capability_json',
                modelModuleType: moduleType,
              },
              {
                slot: 'decision',
                label: '',
                providerField: 'decision_provider',
                accountField: 'decision_provider_account_id',
                capabilityField: 'decision_capability_json',
                modelModuleType: 'decision',
                optional: true,
              },
            ]
          : [
              {
                slot: 'provider',
                label: '',
                providerField: 'provider',
                accountField: 'provider_account_id',
                capabilityField: 'capability_json',
                modelModuleType: moduleType,
              },
            ],
    [isSTT, isCognition, moduleType],
  );

  const providerOptions = useMemo(() => getAvailableProviders(moduleType), [moduleType]);
  const decisionProviderOptions = useMemo(
    () => (isCognition ? filterAvailableProviders(COGNITION_DECISION_PROVIDER_OPTIONS) : []),
    [isCognition],
  );

  // Per-slot provider lists (provider-registry 6-5 step 2): STT's transcription
  // and VAD slots each carry their own option list (scoped to the engine clients
  // that implement the capability); cognition's optional decision slot offers
  // only decision-capable providers; every other slot uses the module list.
  const providerOptionsForSlot = useCallback(
    (slot: string): ProviderOption[] => {
      if (isSTT && (slot === 'transcription' || slot === 'vad')) {
        return filterAvailableProviders(STT_SLOT_PROVIDER_OPTIONS[slot]);
      }
      if (isCognition && slot === 'decision') {
        return decisionProviderOptions;
      }
      return providerOptions;
    },
    [isSTT, isCognition, providerOptions, decisionProviderOptions],
  );

  // Restore the persisted Simple/Advanced preference.
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(MODE_TOGGLE_KEY)
      .then((val) => {
        if (alive && val === 'true') {
          setShowAdvanced(true);
        }
      })
      .catch(() => {
        // Best-effort — default to Simple view.
      });
    return () => {
      alive = false;
    };
  }, []);

  // Persist the preference whenever it changes.
  useEffect(() => {
    AsyncStorage.setItem(MODE_TOGGLE_KEY, String(showAdvanced)).catch(() => {
      // Best-effort — non-critical persistence failure.
    });
  }, [showAdvanced]);

  useFocusEffect(
    useCallback(() => {
      loadConfig();
    }, [configId, moduleType])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadConfig();
    setRefreshing(false);
  }, [configId, moduleType]);

  if (!theme) return null;

  const emptySlotFor = (providerType: string, modelModuleType: string): SlotState => {
    let capability = capabilityDefaultsOf(
      providerType,
      PROVIDER_DEFAULTS[providerType] ?? {},
      modelModuleType,
    );
    // Soulbits Cloud: seed the module's default MODEL and its researched
    // per-model defaults (a TTS slot must not carry the chat default
    // `qwen-35-9b`; kitten-tts needs language="default", silero-vad its
    // thresholds, …). Research: soulbits-model-defaults.md §6.
    if (providerType === 'soulbitscloud') {
      const defaultModel = SOULBITS_MODULE_DEFAULT_MODEL[modelModuleType];
      if (defaultModel) {
        capability = nextSoulbitsCapability(capability, defaultModel, modelModuleType);
      }
    }
    return { providerType, accountId: null, capability };
  };

  const loadConfig = async () => {
    // Accounts are shared across slots — load once (variant-filtered).
    try {
      const all = await listAccounts();
      setAccounts(all);
    } catch (err) {
      log.error('Failed to load provider accounts:', err);
      setAccounts([]);
    }

    if (!configId) {
      // Create mode — seed module defaults + an empty provider slot per slot.
      const defaults = MODULE_DEFAULTS[moduleType] || {};
      const storeVariant = isStoreVariant();
      const storeProvider = storeVariant ? STORE_PROVIDER_ID : '';
      const nextSlots: Record<string, SlotState> = {};
      const nextExplicit: Record<string, Record<string, boolean>> = {};
      for (const def of slotDefs) {
        // The optional decision slot always starts off/empty (store builds offer
        // no decision provider at all).
        const seedProvider = def.slot === 'decision' ? '' : storeProvider;
        nextSlots[def.slot] = emptySlotFor(seedProvider, def.modelModuleType);
        nextExplicit[def.slot] = {};
      }
      setFormValues({ ...defaults, name: '' });
      setSlots(nextSlots);
      setExplicitFields(nextExplicit);
      setDecisionCalls({});
      setLoading(false);
      return;
    }

    try {
      const repo = MODULE_REPOSITORIES[moduleType];
      if (!repo) {
        setLoading(false);
        return;
      }

      const config = await repo.get(configId);
      if (!config) {
        setLoading(false);
        return;
      }

      if (isSTT) {
        setFormValues({
          name: config.name,
          main_stream_time_millis: config.main_stream_time_millis,
          transition_stream_time_millis: config.transition_stream_time_millis,
          max_buffer_count: config.max_buffer_count,
        });
        const nextSlots: Record<string, SlotState> = {};
        const nextExplicit: Record<string, Record<string, boolean>> = {};
        for (const def of slotDefs) {
          const providerType: string = config[def.providerField] ?? '';
          const accountId: string | null = config[def.accountField] ?? null;
          const loaded = parseCapability(config[def.capabilityField]);
          const { capability, changed } = sanitizeLoadedCapability(
            providerType,
            def.modelModuleType,
            loaded,
          );
          nextSlots[def.slot] = { providerType, accountId, capability };
          nextExplicit[def.slot] = {
            ...explicitKeysFromPersisted(providerType, capability),
            ...Object.fromEntries(changed.map((k) => [k, true])),
          };
        }
        setSlots(nextSlots);
        setExplicitFields(nextExplicit);
        // Clamp legacy out-of-range STT buffer values (e.g. from old inputs).
        const bufferRepair = sanitizeNumericValues(STT_BUFFER_FIELDS, {
          main_stream_time_millis: config.main_stream_time_millis,
          transition_stream_time_millis: config.transition_stream_time_millis,
          max_buffer_count: config.max_buffer_count,
        });
        setFormValues({
          name: config.name,
          ...bufferRepair.values,
        });
      } else {
        const def = slotDefs[0];
        const providerType: string = config.provider ?? '';
        const accountId: string | null = config.provider_account_id ?? null;
        const loaded = parseCapability(config.capability_json);
        const { capability, changed } = sanitizeLoadedCapability(
          providerType,
          def.modelModuleType,
          loaded,
        );

        const moduleFields = Object.fromEntries(
          Object.entries(config).filter(
            ([k]) =>
              ![
                'id',
                'name',
                'provider',
                'provider_account_id',
                'capability_json',
                'decision_provider',
                'decision_provider_account_id',
                'decision_capability_json',
                'decision_calls_json',
                'deleted_at',
              ].includes(k)
          )
        );
        // Clamp legacy out-of-range module scalars (movement threshold etc.).
        const moduleFieldDefs = (
          MODULE_TYPES.find((m) => m.id === moduleType)?.moduleSpecificFields || []
        );
        const moduleRepair = sanitizeNumericValues(moduleFieldDefs, moduleFields);
        setFormValues({ name: config.name, ...moduleRepair.values });
        const nextSlots: Record<string, SlotState> = {
          [def.slot]: { providerType, accountId, capability },
        };
        const nextExplicit: Record<string, Record<string, boolean>> = {
          [def.slot]: {
            ...explicitKeysFromPersisted(providerType, capability),
            ...Object.fromEntries(changed.map((k) => [k, true])),
          },
        };
        if (isCognition) {
          const decisionDef = slotDefs.find((d) => d.slot === 'decision');
          if (decisionDef) {
            const rawDecisionProvider = String(config.decision_provider ?? '');
            const decisionProvider =
              rawDecisionProvider === 'disabled' ? '' : rawDecisionProvider;
            if (decisionProvider) {
              const decisionAccountId = config.decision_provider_account_id ?? null;
              const loadedDecision = parseCapability(config.decision_capability_json);
              const { capability: decisionCap, changed: decisionChanged } =
                sanitizeLoadedCapability(decisionProvider, 'decision', loadedDecision);
              nextSlots.decision = {
                providerType: decisionProvider,
                accountId: decisionAccountId,
                capability: decisionCap,
              };
              nextExplicit.decision = {
                ...explicitKeysFromPersisted(decisionProvider, decisionCap),
                ...Object.fromEntries(decisionChanged.map((k) => [k, true])),
              };
            } else {
              // Empty / legacy "disabled" → off/empty decision slot.
              nextSlots.decision = { ...EMPTY_SLOT };
              nextExplicit.decision = {};
            }
          }
          setDecisionCalls(parseDecisionCallsJson(config.decision_calls_json));
        }
        setSlots(nextSlots);
        setExplicitFields(nextExplicit);
      }
    } catch (error) {
      log.error('Failed to load config:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleModuleFieldChange = (key: string, value: any) => {
    setFormValues((prev) => ({ ...prev, [key]: value }));
  };

  /** Provider type switch: reset the account + reseed the module-scoped defaults. */
  const handleProviderSwitch = (slot: string, providerType: string) => {
    const def = slotDefs.find((d) => d.slot === slot);
    setSlots((prev) => ({
      ...prev,
      [slot]: emptySlotFor(providerType, def?.modelModuleType ?? moduleType),
    }));
    setExplicitFields((prev) => ({ ...prev, [slot]: {} }));
  };

  const handleAccountChange = (slot: string, accountId: string | null) => {
    setSlots((prev) => ({
      ...prev,
      [slot]: { ...(prev[slot] ?? EMPTY_SLOT), accountId },
    }));
  };

  /** "Disabled (Manual Push-to-Talk only)" / decision "Off" — clears the slot. */
  const handleDisableSlot = (slot: string) => {
    setSlots((prev) => ({
      ...prev,
      [slot]: { ...EMPTY_SLOT },
    }));
    setExplicitFields((prev) => ({ ...prev, [slot]: {} }));
    if (slot === 'decision') setDecisionCalls({});
  };

  /**
   * "Disabled (voice input off)" on the STT transcription stage — a DELIBERATE
   * user write of the engine 'disabled' sentinel through the persona-voice
   * helper (the same LWW-safe OFF write the retired VoiceInputSettingsScreen
   * performed). The linked mapping is left intact so the user can switch a
   * provider back on later. Only offered in edit mode (a config id exists).
   */
  const handleDisableVoiceInput = async () => {
    if (!configId) return;
    try {
      await disablePersonaVoice(configId);
      navigation.goBack();
    } catch (error) {
      log.error('Failed to disable voice input:', error);
      showAlert(t('common:error'), t('saveFailed'));
    }
  };

  const handleCapabilityChange = (slot: string, key: string, value: any) => {
    const def = slotDefs.find((d) => d.slot === slot);
    const modelModuleType = def?.modelModuleType ?? moduleType;
    const prevSlot = slots[slot];
    // Soulbits Cloud model switch: reseed the overlay from the new model's
    // researched defaults. This also prunes keys HSE would REJECT (switching
    // to chatterbox_turbo must drop exaggeration/cfg_weight — the worker
    // raises on them, it does not ignore them) and module-foreign keys.
    // Re-picking the SAME model keeps the user's edits untouched.
    const isModelReseed =
      prevSlot?.providerType === 'soulbitscloud' &&
      key === 'model' &&
      typeof value === 'string' &&
      value !== '' &&
      prevSlot.capability?.model !== value;

    setSlots((prev) => {
      const cur = prev[slot] ?? EMPTY_SLOT;
      let capability: Record<string, any> = { ...(cur.capability ?? {}), [key]: value };
      if (isModelReseed) {
        capability = nextSoulbitsCapability(cur.capability ?? {}, value, modelModuleType);
      }
      return {
        ...prev,
        [slot]: { ...cur, capability },
      };
    });
    if (isModelReseed) {
      // The overlay was reseeded from the new model's defaults — a value
      // tuned for the previous model must not masquerade as an explicit
      // override of the new model's recommendation.
      setExplicitFields((prev) => ({ ...prev, [slot]: {} }));
      return;
    }
    // A user edit is an explicit local value (overrides a preset — §11 A3).
    setExplicitFields((prev) => ({
      ...prev,
      [slot]: { ...(prev[slot] ?? {}), [key]: true },
    }));
  };

  /** "Add account…" submit: create the shared account, then select it. */
  const handleSubmitAccount = async (dto: ProviderAccountWriteDto) => {
    if (!editorSlot) return;
    const providerType = slots[editorSlot]?.providerType;
    if (!providerType) return;
    setSavingAccount(true);
    try {
      const id = await createAccount(providerType, dto);
      const all = await listAccounts();
      setAccounts(all);
      handleAccountChange(editorSlot, id);
      setEditorSlot(null);
    } catch (error) {
      log.error('Failed to create provider account:', error);
      showAlert(t('common:error'), t('accountSaveFailed'));
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSave = async () => {
    if (!formValues.name) {
      showAlert(t('common:error'), t('configNameRequired'));
      return;
    }

    const repo = MODULE_REPOSITORIES[moduleType];
    if (!repo) {
      showAlert(t('common:error'), t('unknownModuleType'));
      return;
    }

    // Provider required per slot. STT's VAD stage may be disabled entirely
    // (manual push-to-talk) and cognition's optional decision slot may be left
    // off — the engine treats both as off.
    for (const def of slotDefs) {
      if (isSTT && def.slot === 'vad' && !slots[def.slot]?.providerType) continue;
      if (def.optional && !slots[def.slot]?.providerType) continue;
      if (!slots[def.slot]?.providerType) {
        const key = isSTT
          ? def.slot === 'transcription'
            ? 'transcriptionProviderRequired'
            : 'vadProviderRequired'
          : 'providerRequired';
        showAlert(t('common:error'), t(key));
        return;
      }
    }

    // Decision model requirement (engine config/decision.go): OpenCode Go and
    // OpenRouter require a non-empty model; the local OpenAI-compatible server
    // ignores the model id, so an empty model is valid there. Skip when the
    // variant hides the slot (no decision options → saved off).
    if (isCognition && decisionProviderOptions.length > 0) {
      const decisionSlotState = slots.decision;
      const decisionProvider =
        decisionSlotState?.providerType && decisionSlotState.providerType !== 'disabled'
          ? decisionSlotState.providerType
          : '';
      if (decisionProvider && decisionProvider !== 'openaicompatible') {
        const modelKey = getProviderModelFieldKey(decisionProvider, 'decision');
        const modelValue = decisionSlotState?.capability?.[modelKey];
        if (modelValue == null || String(modelValue).trim() === '') {
          showAlert(t('common:error'), t('decisionModelRequired'));
          return;
        }
      }
    }

    // Numeric range sweep (floating-point validators): every declared number
    // field must hold a finite value inside its min/max before we persist —
    // the gateway passes values through opaquely, so out-of-range numbers
    // only fail worker-side at runtime.
    const numericProblems: string[] = [];
    const pushIssues = (issues: ReturnType<typeof validateNumericFields>) => {
      for (const issue of issues) {
        if (issue.problem === 'nan') {
          numericProblems.push(t('validationNumericNaN', { label: issue.label }));
        } else if (issue.min !== undefined && issue.max !== undefined) {
          numericProblems.push(
            t('validationNumericRange', { label: issue.label, min: issue.min, max: issue.max }),
          );
        } else if (issue.min !== undefined) {
          numericProblems.push(t('validationNumericMin', { label: issue.label, min: issue.min }));
        } else if (issue.max !== undefined) {
          numericProblems.push(t('validationNumericMax', { label: issue.label, max: issue.max }));
        }
      }
    };
    for (const def of slotDefs) {
      const slotState = slots[def.slot];
      if (!slotState?.providerType) continue;
      pushIssues(
        validateNumericFields(
          getProviderFieldsForModule(slotState.providerType, def.modelModuleType),
          slotState.capability ?? {},
        ),
      );
    }
    if (isSTT) {
      pushIssues(validateNumericFields(STT_BUFFER_FIELDS, formValues));
    } else {
      pushIssues(
        validateNumericFields(
          MODULE_TYPES.find((m) => m.id === moduleType)?.moduleSpecificFields || [],
          formValues,
        ),
      );
    }
    if (numericProblems.length > 0) {
      const shown = numericProblems.slice(0, 3);
      const more = numericProblems.length - shown.length;
      showAlert(
        t('common:error'),
        shown.join('\n') + (more > 0 ? `\n+${more} more` : ''),
      );
      return;
    }

    setSaving(true);
    try {
      let moduleConfig: Record<string, any>;
      if (isSTT) {
        const tx = slots.transcription;
        const vad = slots.vad;
        moduleConfig = {
          name: formValues.name,
          transcription_provider: tx.providerType,
          transcription_provider_account_id: tx.accountId,
          transcription_capability_json: serializeCapability(tx.capability),
          vad_provider: vad.providerType,
          vad_provider_account_id: vad.accountId,
          vad_capability_json: serializeCapability(vad.capability),
          main_stream_time_millis: formValues.main_stream_time_millis,
          transition_stream_time_millis: formValues.transition_stream_time_millis,
          max_buffer_count: formValues.max_buffer_count,
        };
      } else {
        const providerSlot = slots.provider;
        const moduleSpecificKeys = (
          MODULE_TYPES.find((m) => m.id === moduleType)?.moduleSpecificFields || []
        ).map((f) => f.key);
        const moduleFields: Record<string, any> = {};
        for (const key of moduleSpecificKeys) {
          if (formValues[key] !== undefined) moduleFields[key] = formValues[key];
        }
        if (isCognition) {
          const decisionSlot = slots.decision;
          const rawDecisionProvider =
            decisionSlot?.providerType && decisionSlot.providerType !== 'disabled'
              ? decisionSlot.providerType
              : '';
          // Store builds hide the slot (no decision provider options) → save it
          // off/empty rather than persisting an unavailable provider.
          const decisionActive =
            !!rawDecisionProvider && decisionProviderOptions.length > 0;
          moduleFields.decision_provider = decisionActive ? rawDecisionProvider : '';
          moduleFields.decision_provider_account_id = decisionActive
            ? decisionSlot?.accountId ?? null
            : null;
          moduleFields.decision_capability_json = decisionActive
            ? serializeCapability(decisionSlot?.capability ?? {})
            : '{}';
          // Every active slot writes all four call flags: expression keeps its
          // default on (explicit false preserved), the three further calls
          // default off.
          moduleFields.decision_calls_json = decisionActive
            ? serializeDecisionCallsJson(effectiveDecisionCalls(decisionCalls))
            : '{}';
        }
        moduleConfig = {
          name: formValues.name,
          provider: providerSlot.providerType,
          provider_account_id: providerSlot.accountId,
          capability_json: serializeCapability(providerSlot.capability),
          ...moduleFields,
        };
      }

      if (isCreate) {
        await repo.create(moduleConfig);
      } else {
        await repo.update({ ...moduleConfig, id: configId });
      }

      // Provider/module wiring changed → the computed lock set is stale (7-14).
      invalidateEntityAccessCache();
      navigation.goBack();
    } catch (error) {
      log.error('Failed to save:', error);
      showAlert(t('common:error'), t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const repo = MODULE_REPOSITORIES[moduleType];
    if (!repo || !configId) return;

    showAlert(
      t('deleteTitle'),
      t('deleteConfirm'),
      [
        { text: t('common:cancel'), style: 'cancel' },
        {
          text: t('common:delete'),
          style: 'destructive',
          onPress: async () => {
            await repo.delete(configId);
            invalidateEntityAccessCache();
            navigation.goBack();
          },
        },
      ]
    );
  };

  const getModuleConfig = (): ModuleTypeConfig | undefined =>
    MODULE_TYPES.find((m) => m.id === moduleType);

  const moduleConfig = getModuleConfig();

  /**
   * The selected model id of a slot, read under the provider's own capability
   * key (`model` for most, ElevenLabs `model_id`/`stt_model_id`, xAI
   * `image_model`).
   */
  const selectedModelValueOf = (slot: string, mmType: string): string => {
    const slotState = slots[slot];
    if (!slotState?.providerType) return '';
    const key = getProviderModelFieldKey(slotState.providerType, mmType);
    const value = slotState.capability?.[key];
    return value == null ? '' : String(value);
  };

  // ── Selected TTS model (for the test panel's tag vocabulary) ──
  const ttsSlot = slots.provider;
  const selectedTtsModel = useMemo(() => {
    if (moduleType !== 'tts' || !ttsSlot?.providerType) return null;
    const key = getProviderModelFieldKey(ttsSlot.providerType, 'tts');
    const entries = catalogModelsForModule(catalog[ttsSlot.providerType], 'tts');
    return findModel(entries, ttsSlot.capability?.[key]) ?? null;
  }, [moduleType, ttsSlot, catalog]);

  /**
   * The test studio's kinded tag capabilities, resolved from the TIER-2 catalog
   * by (provider type, model id) — live descriptors carry only the legacy flat
   * `paralinguistic_tags`. The flat list stays as the old-engine fallback.
   *
   * Plain derivations (not `useMemo`): they are small normalized lookups and
   * the component already returns early for a missing theme, so a hook here
   * would only add a conditional-hook ordering hazard.
   */
  const ttsModelId = ttsSlot?.providerType
    ? ttsSlot.capability?.[getProviderModelFieldKey(ttsSlot.providerType, 'tts')]
    : undefined;
  const ttsAudioTags =
    moduleType === 'tts' && ttsSlot?.providerType
      ? getAudioTagCapabilities(catalog, ttsSlot.providerType, ttsModelId)
      : undefined;
  const ttsLegacyTags = (() => {
    if (moduleType !== 'tts') return [];
    const fromCatalog = getLegacyTagList(selectedTtsModel);
    if (fromCatalog.length > 0) return fromCatalog;
    const declared = getSpeechOptions(selectedTtsModel)?.paralinguistic_tags;
    return Array.isArray(declared)
      ? declared.filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '')
      : [];
  })();


  // ── Loading state ──
  if (loading) {
    return (
      <ThemedView style={styles.container}>
        <ScreenHeader
          title={`${moduleConfig?.name || moduleType} Config`}
          onBack={() => navigation.goBack()}
        />
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={theme.colors.accent.primary} />
        </View>
      </ThemedView>
    );
  }

  /** RAG's Embedding Concurrency footer (Advanced only, inside Capability). */
  const renderRagFooter = () => {
    const fields = getModuleConfig()?.moduleSpecificFields ?? [];
    if (fields.length === 0) return null;
    return (
      <>
        {groupFieldsIntoRows(fields).map((row) => (
          <View
            key={row.map((f) => f.key).join('-')}
            style={row.length > 1 ? styles.twoColRow : undefined}
          >
            {row.map((field) => (
              <View key={field.key} style={row.length > 1 ? styles.halfCol : undefined}>
                <FormField
                  field={field}
                  value={formValues[field.key]}
                  onChange={handleModuleFieldChange}
                  testID={`module-field-${field.key}`}
                />
              </View>
            ))}
          </View>
        ))}
      </>
    );
  };

  /** Cognition decision slot: four call switches + fallback/privacy/cost copy. */
  const renderDecisionSupplement = () => {
    const decisionSlot = slots.decision;
    const decisionActive =
      !!decisionSlot?.providerType && decisionSlot.providerType !== 'disabled';
    const calls = effectiveDecisionCalls(decisionCalls);
    return (
      <View style={styles.decisionSupplement}>
        {decisionActive ? (
          <>
            <ThemedText size={12} variant="secondary" weight="medium">
              {t('decisionCallsTitle')}
            </ThemedText>
            {DECISION_CALL_SWITCHES.map((sw) => (
              <FormField
                key={sw.key}
                field={{
                  key: `decision_call_${sw.key}`,
                  label: t(sw.labelKey),
                  tooltip: sw.hintKey ? t(sw.hintKey) : undefined,
                  type: 'toggle',
                  toggleValueType: 'boolean',
                }}
                value={calls[sw.key]}
                onChange={(_key, value) =>
                  setDecisionCalls((prev) => ({ ...prev, [sw.key]: !!value }))
                }
                testID={sw.testID}
              />
            ))}
          </>
        ) : null}
        <ThemedText size={12} variant="muted" testID="decision-copy-fallback">
          {t('decisionFallbackHint')}
        </ThemedText>
        <ThemedText size={12} variant="muted" testID="decision-copy-privacy">
          {t('decisionPrivacyNotice')}
        </ThemedText>
        <ThemedText size={12} variant="muted" testID="decision-copy-cost">
          {t(decisionCostNoticeKey(decisionActive ? decisionSlot?.providerType : ''))}
        </ThemedText>
      </View>
    );
  };

  const renderSlots = () => {
    // STT shows exactly ONE stage at a time (Stage 1 VAD / Stage 2
    // Transcription) as a single Provider + Capability card (Phase 3-6).
    // Cognition's optional decision slot is hidden when the variant offers no
    // decision provider (store builds: soulbitscloud has no decision client).
    const defs = (
      isSTT ? slotDefs.filter((def) => def.slot === activeSttStage) : slotDefs
    ).filter(
      (def) => !(def.slot === 'decision' && decisionProviderOptions.length === 0),
    );

    return defs.map((def) => {
      const slotState = slots[def.slot] ?? EMPTY_SLOT;
      const typeAccounts = accounts.filter((a) => a.type === slotState.providerType);
      const isVadStage = isSTT && def.slot === 'vad';
      const isDecisionSlot = isCognition && def.slot === 'decision';
      // Voice input OFF is a deliberate sentinel write, offered only when an
      // existing STT config is being edited (a create has nothing to disable).
      const isVoiceInputStage =
        isSTT && def.slot === 'transcription' && !isCreate;
      const isPrimarySlot = !isSTT && !isDecisionSlot;
      return (
        <ProviderSlotSection
          key={def.slot}
          slot={def.slot}
          slotLabel={def.label}
          modelModuleType={def.modelModuleType}
          providerOptions={providerOptionsForSlot(def.slot)}
          state={slotState}
          accounts={typeAccounts}
          showAdvanced={showAdvanced}
          explicitFields={explicitFields[def.slot] ?? {}}
          configName={isPrimarySlot ? formValues.name : undefined}
          onConfigNameChange={
            isPrimarySlot ? (val) => handleModuleFieldChange('name', val) : undefined
          }
          onToggleAdvanced={isPrimarySlot ? setShowAdvanced : undefined}
          onProviderChange={(type) => handleProviderSwitch(def.slot, type)}
          onAccountChange={(id) => handleAccountChange(def.slot, id)}
          onCapabilityChange={(key, value) => handleCapabilityChange(def.slot, key, value)}
          onAddAccount={() => {
            hapticLightPress();
            setEditorSlot(def.slot);
          }}
          footerContent={
            isPrimarySlot && moduleType === 'rag' && showAdvanced
              ? renderRagFooter()
              : undefined
          }
          singleCard={isSTT || isDecisionSlot}
          cardTitle={
            isSTT
              ? isVadStage
                ? t('stage1CardTitle')
                : t('stage2CardTitle')
              : isDecisionSlot
                ? t('decisionSlotTitle')
                : undefined
          }
          cardBadge={
            isSTT
              ? isVadStage
                ? t('stage1Badge')
                : t('stage2Badge')
              : undefined
          }
          cardHint={isDecisionSlot ? t('decisionSlotHint') : undefined}
          supplementContent={
            isDecisionSlot ? renderDecisionSupplement() : undefined
          }
          allowDisable={isVadStage || isVoiceInputStage || isDecisionSlot}
          disableLabel={
            isVoiceInputStage
              ? t('disabledVoiceInput')
              : isDecisionSlot
                ? t('decisionSlotOff')
                : undefined
          }
          onDisableSlot={
            isVadStage || isDecisionSlot
              ? () => handleDisableSlot(def.slot)
              : isVoiceInputStage
                ? () => {
                    void handleDisableVoiceInput();
                  }
                : undefined
          }
        />
      );
    });
  };

  /** Compact `Simple | Advanced` switch for the STT pipeline header (2-3). */
  const renderSttModeSwitch = () => (
    <View style={[styles.modeSegmented, { backgroundColor: theme.colors.background.base }]}>
      <TouchableOpacity
        testID="mode-simple-button"
        onPress={() => {
          hapticLightPress();
          setShowAdvanced(false);
        }}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityState={{ selected: !showAdvanced }}
        style={[
          styles.modeSegment,
          !showAdvanced && [
            styles.modeSegmentActive,
            { backgroundColor: theme.colors.accent.primary },
          ],
        ]}
      >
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
          setShowAdvanced(true);
        }}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityState={{ selected: showAdvanced }}
        style={[
          styles.modeSegment,
          showAdvanced && [
            styles.modeSegmentActive,
            { backgroundColor: theme.colors.accent.primary },
          ],
        ]}
      >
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

  /** Realtime Audio Pipeline banner (Stage 1 VAD ➔ Stage 2 Transcription). */
  const renderSttPipeline = () => {
    const vad = slots.vad;
    const tx = slots.transcription;
    const providerLabelFor = (slot: string, id?: string): string => {
      if (!id) return slot === 'vad' ? 'Manual Push-to-Talk' : 'Select provider';
      const found = providerOptionsForSlot(slot).find((p) => p.id === id);
      return found?.name ?? id;
    };
    const vadModel = selectedModelValueOf('vad', 'vad');
    const txModel = selectedModelValueOf('transcription', 'stt');
    const vadModelLabel = vadModel
      ? vadModel === 'silero-vad'
        ? 'Silero VAD'
        : vadModel
      : vad?.providerType
        ? 'Silero VAD'
        : 'Disabled';
    const txModelLabel = txModel
      ? txModel.includes('whisper')
        ? 'FasterWhisper'
        : txModel
      : 'FasterWhisper';

    return (
      <ThemedCard elevated style={styles.section}>
        <SectionHeader title={t('sttPipelineTitle')} right={renderSttModeSwitch()} />
        <View style={styles.sectionContent}>
          <FormField
            field={{
              key: 'name',
              label: t('configName'),
              type: 'text',
              required: true,
              placeholder: t('configNamePlaceholder'),
            }}
            value={formValues.name ?? ''}
            onChange={(_key, value) => handleModuleFieldChange('name', value)}
            testID="config-name-stt"
          />

          <View style={styles.pipelineLabelRow}>
            <ThemedText size={12} variant="secondary">
              {t('pipelineStages')}
            </ThemedText>
            {Boolean(vad?.providerType) && (
              <View
                style={[
                  styles.autoVadBadge,
                  {
                    borderColor: theme.colors.status.success + '66',
                    backgroundColor: theme.colors.status.success + '1A',
                  },
                ]}
              >
                <ThemedText
                  size={10}
                  weight="medium"
                  style={{ color: theme.colors.status.success }}
                >
                  {t('autoVadActive')}
                </ThemedText>
              </View>
            )}
          </View>

          <View
            style={[
              styles.pipelineFlow,
              {
                backgroundColor: 'rgba(7, 11, 20, 0.75)',
                borderColor: theme.colors.border.default,
              },
            ]}
          >
            <TouchableOpacity
              testID="stt-stage-vad"
              onPress={() => {
                hapticLightPress();
                setActiveSttStage('vad');
              }}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityState={{ selected: activeSttStage === 'vad' }}
              style={[
                styles.pipelineNode,
                {
                  borderColor:
                    activeSttStage === 'vad'
                      ? theme.colors.accent.primary
                      : theme.colors.border.default,
                  backgroundColor:
                    activeSttStage === 'vad'
                      ? theme.colors.accent.primary + '24'
                      : theme.colors.background.surface,
                },
              ]}
            >
              <ThemedText size={10} weight="bold" numberOfLines={1} style={styles.pipelineStageLabel}>
                {t('stage1Label')}
              </ThemedText>
              <ThemedText size={12} weight="bold" numberOfLines={1} style={styles.pipelineStageValue}>
                {`${vad?.providerType ? '🟢' : '⚪'} ${vadModelLabel}`}
              </ThemedText>
              <ThemedText size={10.5} numberOfLines={1} style={styles.pipelineStageVadCaption}>
                {`${providerLabelFor('vad', vad?.providerType)} · ${
                  vad?.capability?.threshold ?? 0.5
                } thr`}
              </ThemedText>
            </TouchableOpacity>

            <ThemedText size={14} weight="bold" style={styles.pipelineArrow}>
              ➔
            </ThemedText>

            <TouchableOpacity
              testID="stt-stage-transcription"
              onPress={() => {
                hapticLightPress();
                setActiveSttStage('transcription');
              }}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityState={{ selected: activeSttStage === 'transcription' }}
              style={[
                styles.pipelineNode,
                {
                  borderColor:
                    activeSttStage === 'transcription'
                      ? theme.colors.accent.primary
                      : theme.colors.border.default,
                  backgroundColor:
                    activeSttStage === 'transcription'
                      ? theme.colors.accent.primary + '24'
                      : theme.colors.background.surface,
                },
              ]}
            >
              <ThemedText size={10} weight="bold" numberOfLines={1} style={styles.pipelineStageLabel}>
                {t('stage2Label')}
              </ThemedText>
              <ThemedText size={12} weight="bold" numberOfLines={1} style={styles.pipelineStageValue}>
                {`📝 ${txModelLabel}`}
              </ThemedText>
              <ThemedText size={10.5} numberOfLines={1} style={styles.pipelineStageTxCaption}>
                {tx?.providerType
                  ? `${providerLabelFor('transcription', tx.providerType)} · ${
                      txModel || 'v3-turbo'
                    }`
                  : 'Select provider'}
              </ThemedText>
            </TouchableOpacity>
          </View>

          <ThemedText size={11} variant="muted">
            {t('sttPipelineHint')}
          </ThemedText>
        </View>
      </ThemedCard>
    );
  };

  const renderModuleSection = () => {
    if (isSTT) {
      // Realtime Stream Buffer & Overlap is an Advanced-only concern (Phase 3-6).
      if (!showAdvanced) return null;
      const bufferFields: FieldDefinition[] = STT_BUFFER_FIELDS.map((f) => ({
        ...f,
        label:
          f.key === 'main_stream_time_millis'
            ? t('chunkWindow')
            : f.key === 'transition_stream_time_millis'
              ? t('transitionOverlap')
              : t('maxSpeechChunks'),
        tooltip: f.key === 'max_buffer_count' ? t('sttMaxSpeechChunksHint') : undefined,
      }));

      return (
        <ThemedCard elevated style={styles.section}>
          <SectionHeader
            title={t('sttBufferTitle')}
            right={
              <View style={styles.cyanBadge}>
                <ThemedText size={10} weight="medium" style={{ color: '#38BDF8' }}>
                  AutoVAD Window
                </ThemedText>
              </View>
            }
          />
          <View style={styles.sectionContent}>
            {groupFieldsIntoRows(bufferFields).map((row) => (
              <View
                key={row.map((f) => f.key).join('-')}
                style={row.length > 1 ? styles.twoColRow : undefined}
              >
                {row.map((field) => (
                  <View key={field.key} style={row.length > 1 ? styles.halfCol : undefined}>
                    <FormField
                      field={field}
                      value={formValues[field.key]}
                      onChange={handleModuleFieldChange}
                      testID={`module-field-${field.key}`}
                    />
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ThemedCard>
      );
    }

    // RAG's Embedding Concurrency renders inside the capability card footer.
    if (moduleType === 'rag') return null;

    const allFields = moduleConfig?.moduleSpecificFields ?? [];
    // `output_type` is a legacy persisted scalar, intentionally hidden from the
    // TTS behavior card (it still round-trips through save).
    const fields =
      moduleType === 'tts'
        ? allFields.filter((field) => field.key !== 'output_type')
        : allFields;
    if (fields.length === 0) return null;

    const title =
      moduleType === 'movement'
        ? t('movementExecution')
        : moduleType === 'vision'
        ? t('imagePreprocessing')
        : moduleType === 'cognition'
        ? t('cognitionSettings')
        : moduleType === 'tts'
        ? t('moduleBehaviorTts')
        : `${moduleConfig?.name ?? moduleType} Settings`;

    return (
      <ThemedCard elevated style={styles.section}>
        <SectionHeader title={title} />
        <View style={styles.sectionContent}>
          {groupFieldsIntoRows(fields).map((row) => (
            <View
              key={row.map((f) => f.key).join('-')}
              style={row.length > 1 ? styles.twoColRow : undefined}
            >
              {row.map((field) => (
                <View key={field.key} style={row.length > 1 ? styles.halfCol : undefined}>
                  <FormField
                    field={field}
                    value={formValues[field.key]}
                    onChange={handleModuleFieldChange}
                    testID={`module-field-${field.key}`}
                  />
                </View>
              ))}
            </View>
          ))}
        </View>
      </ThemedCard>
    );
  };

  const editorProviderType = editorSlot ? slots[editorSlot]?.providerType ?? '' : '';

  return (
    <ThemedView style={styles.container}>
      {/* ── Header ── */}
      <ScreenHeader
        title={isCreate ? `New ${moduleConfig?.name || moduleType} Config` : `Edit ${moduleConfig?.name || moduleType} Config`}
        onBack={() => navigation.goBack()}
        right={
          saving ? (
            <ActivityIndicator
              size="small"
              color={theme.colors.accent.primary}
            />
          ) : (
            <TouchableOpacity
              onPress={() => {
                hapticLightPress();
                handleSave();
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityLabel="Save configuration"
              accessibilityRole="button"
              testID="header-save-button"
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                backgroundColor: 'rgba(236, 72, 153, 0.14)',
                borderWidth: 1,
                borderColor: 'rgba(236, 72, 153, 0.4)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="check" size={18} color={theme.colors.accent.primary} />
            </TouchableOpacity>
          )
        }
      />

      <KeyboardAvoidingView
        style={styles.keyboardAvoid}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <KeyboardAwareScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: 48 + safeBottom }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[theme.colors.accent.primary]}
              tintColor={theme.colors.accent.primary}
              progressBackgroundColor={theme.colors.background.surface}
            />
          }
        >
          {/* ── STT: Realtime Audio Pipeline (Config Name + stage flow) ── */}
          {isSTT && renderSttPipeline()}

          {/* ── Provider → Account → Capability, per slot ── */}
          {renderSlots()}

          {/* ── Section 4 — Module ── */}
          {renderModuleSection()}

          {/* ── STT/VAD recorder test block (2-2) ── */}
          {isSTT && (
            <ThemedCard elevated style={styles.section}>
              <SectionHeader title={t('realtimeVadSttTestStudio')} />
              <View style={styles.sectionContent}>
                <SttTestPanel
                  enabled={!!slots.transcription?.providerType}
                  entityId={entityId}
                  vadProvider={slots.vad?.providerType}
                />
              </View>
            </ThemedCard>
          )}

          {/* ── TTS playback test block (2-3 / 3-5) ── */}
          {moduleType === 'tts' && (
            <ThemedCard elevated style={styles.section}>
              <SectionHeader
                title={t('voiceTestStudio')}
                right={
                  <View
                    style={[
                      styles.greenBadge,
                      {
                        borderColor: theme.colors.status.success + '66',
                        backgroundColor: theme.colors.status.success + '1A',
                      },
                    ]}
                  >
                    <ThemedText
                      size={10}
                      weight="medium"
                      style={{ color: theme.colors.status.success }}
                    >
                      {t('directEngineSynthesis')}
                    </ThemedText>
                  </View>
                }
              />
              <View style={styles.sectionContent}>
                <TtsTestPanel
                  providerType={slots.provider?.providerType}
                  accountId={slots.provider?.accountId}
                  capability={slots.provider?.capability}
                  audioTags={ttsAudioTags}
                  legacyTags={ttsLegacyTags}
                />
              </View>
            </ThemedCard>
          )}

          {/* ── Danger Zone ── */}
          {!isCreate && (
            <ThemedCard
              elevated
              style={styles.section}
            >
              <SectionHeader
                title="Danger Zone"
                accentPip={false}
              />
              <View style={styles.sectionContent}>
                <TouchableOpacity
                  style={[
                    styles.deleteButton,
                    { borderColor: theme.colors.status.error + '88' },
                  ]}
                  onPress={handleDelete}
                  activeOpacity={0.75}
                >
                  <LinearGradient
                    colors={[
                      theme.colors.status.error + '33',
                      theme.colors.status.error + '11',
                    ]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={StyleSheet.absoluteFill}
                  />
                  <View style={styles.deleteIconBadge}>
                    <Icon
                      name="delete-outline"
                      size={16}
                      color={theme.colors.status.error}
                    />
                  </View>
                  <ThemedText
                    size={14}
                    weight="medium"
                    style={{ color: theme.colors.status.error }}
                  >
                    Delete This Config
                  </ThemedText>
                </TouchableOpacity>
              </View>
            </ThemedCard>
          )}
        </KeyboardAwareScrollView>
      </KeyboardAvoidingView>

      {/* ── "Add account…" modal (shared AccountForm, 6-2) ── */}
      <Modal
        visible={editorSlot !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setEditorSlot(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalShell, { backgroundColor: theme.colors.background.surface }]}>
            {editorSlot && (
              <>
                <ThemedText size={16} weight="bold" style={styles.modalTitle}>
                  {t('accountAddTitle')}
                </ThemedText>
                {/* Edge-to-edge Android: keep the key/base-URL fields above
                    the soft keyboard inside the bottom sheet. */}
                <KeyboardAwareScrollView
                  style={styles.modalScroll}
                  contentContainerStyle={styles.modalScrollContent}
                  showsVerticalScrollIndicator={false}
                >
                  <AccountForm
                    key={editorProviderType}
                    type={editorProviderType}
                    submitting={savingAccount}
                    onSubmit={handleSubmitAccount}
                    onCancel={() => setEditorSlot(null)}
                  />
                </KeyboardAwareScrollView>
              </>
            )}
          </View>
        </View>
      </Modal>
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  keyboardAvoid: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 48 },

  // ── Sections ──
  section: {
    padding: 0,
    overflow: 'hidden',
    marginBottom: 12,
  },
  sectionContent: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    paddingTop: 2,
    gap: 10,
  },
  twoColRow: { flexDirection: 'row', gap: 10 },
  halfCol: { flex: 1 },
  decisionSupplement: { gap: 8 },
  cyanBadge: {
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pipelineLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  autoVadBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  greenBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pipelineFlow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    padding: 8,
  },
  pipelineNode: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 2,
  },
  pipelineStageLabel: { fontSize: 10, color: '#64748B' },
  pipelineStageValue: { fontSize: 12 },
  pipelineStageVadCaption: { fontSize: 10.5, color: '#E879F9' },
  pipelineStageTxCaption: { fontSize: 10.5, color: '#38BDF8' },
  pipelineArrow: { color: '#E879F9', fontSize: 14 },
  dangerSection: {
    borderWidth: 1.5,
  },

  // ── Fields ──
  fieldLabel: { marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 44,
  },

  // ── Danger zone ──
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 11,
    alignSelf: 'flex-start',
    gap: 10,
    overflow: 'hidden',
  },
  deleteIconBadge: {
    width: 28,
    height: 28,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.06)',
    justifyContent: 'center',
    alignItems: 'center',
  },

  // ── Simple / Advanced mode toggle ──
  modeToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 16,
  },
  modeToggleCopy: {
    flex: 1,
    marginRight: 8,
  },
  modeToggleHint: {
    marginTop: 2,
  },
  modeSegmented: {
    flexDirection: 'row',
    borderRadius: 10,
    padding: 3,
    gap: 3,
  },
  modeSegment: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  modeSegmentActive: {
    elevation: 1,
  },
  modeSegmentActiveText: {
    color: '#FFFFFF',
  },

  // ── Add-account modal ──
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  modalShell: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    maxHeight: '85%',
  },
  modalScroll: { flexShrink: 1 },
  modalScrollContent: { paddingBottom: 8 },
  modalTitle: { marginBottom: 12 },
});
