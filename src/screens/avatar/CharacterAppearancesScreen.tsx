/**
 * CharacterAppearancesScreen — per-character avatar appearances (avatar
 * feature 5-2; desktop 4-2 `CharacterAppearancesPanel` parity).
 *
 * A binding is a VIEW over the global library: this screen lists only bound
 * items and "add" opens the filtered library picker (no upload here — upload
 * lives on the Avatar Library screen). The expression/stance key pickers are fed
 * by the character's OWN expression set (the authored
 * `character.expressions` document the Expression Editor saves), and save
 * validation mirrors the engine's two host-side rules:
 *
 *   1. the declared key subset must be a subset of the character's vocabulary;
 *   2. exactly one binding may be active (the engine deactivates the rest in the
 *      same transaction; the UI mirrors it optimistically).
 *
 * Unlocked outfits only (owner ruling, card F-B3 rework): the list and picker
 * are filtered to the engine unlock ledger for this character entity and the
 * current own persona. Outfits that are not unlocked are not rendered at all —
 * no lock icon, no gate text, no hint. Selecting an unlocked outfit activates
 * it as the one worn through the existing is_active update route.
 *
 * Phone ergonomics: each binding is a card with the thumb, the active state and
 * a compact action row; the per-binding editor expands inline under its card
 * (label, visibility, key subset chips, one-active toggle), so the list keeps
 * its position while editing.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import * as RNFS from 'react-native-fs';
import {
  useFocusEffect,
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppTheme } from '../../contexts/ThemeContext';
import { useAppAlert } from '../../contexts/AppAlertContext';
import { useToast } from '../../contexts/AppToastContext';
import { ScreenHeader } from '../../components/themed/ScreenHeader';
import { ThemedText } from '../../components/themed/ThemedText';
import { ThemedButton } from '../../components/themed/ThemedButton';
import { ThemedCard } from '../../components/themed/ThemedCard';
import { ThemedEmptyState } from '../../components/themed/ThemedEmptyState';
import { AvatarThumb } from '../../components/avatar/AvatarThumb';
import { AvatarChip } from '../../components/avatar/AvatarChip';
import { AvatarRenderSheet } from '../../components/avatar/AvatarRenderSheet';
import { AvatarStageWebView } from '../../components/avatar/AvatarStageWebView';
import { WatermarkBadge } from '../../components/avatar/WatermarkBadge';
import {
  authoredRender,
  documentLook,
  type AppearanceDocument,
  type RenderSettings,
} from '@soulbitsai/avatar-stage';
import {
  renderAvatarKeyFromAppearance,
  renderAvatarKeyFromDocument,
} from '../../utils/avatarRenderUtils';
import type { Theme } from '../../theme/types';
import type { RootStackParamList } from '../../navigation/AppNavigator';
import {
  AVATAR_VISIBILITY_CHOICES,
  appearanceToDraft,
  createAppearanceDraft,
  expressionKeyOptions,
  keySubsetLabel,
  moveAppearance,
  nextSortOrder,
  sortAppearances,
  stanceKeyOptions,
  validateAppearanceDraft,
  withSingleActive,
} from '../../utils/avatarBindingUtils';
import type {
  AppearanceDraft,
  AppearanceIssue,
} from '../../utils/avatarBindingUtils';
import {
  libraryItemPreviewAssetId,
  provenanceSourceOf,
} from '../../utils/avatarLibraryUtils';
import { avatarErrorMessage } from '../../utils/avatarRejectCodes';
import { isWatermarkedItem } from '../../utils/avatarRiveWatermark';
import { safeCreateEditorState } from '../../utils/avatarExpressionUtils';
import {
  createAppearance,
  deleteAppearance,
  downloadCardBackup,
  fetchAppearanceDocument,
  getSet,
  listAppearances,
  listCardBackups,
  listLibrary,
  listSets,
  loadExpressionSetSource,
  restoreCardBackup,
  updateAppearance,
} from '../../services/avatar/avatarClient';
import type {
  AvatarAppearance,
  AvatarAppearanceGarment,
  AvatarLibraryItem,
  AvatarOutfit,
  AvatarSet,
  AvatarSetDetail,
  AvatarVisibility,
  CharacterCardBackup,
  ExpressionSetDoc,
} from '../../services/avatar/avatarClient';
import { getEntityByCharacterProfileId, resolvePersonaId } from '../../database/repositories';
import ChatPreferencesService from '../../services/ChatPreferencesService';
import {
  getEntityAvatarState,
  getEntityRelationship,
} from '../../services/avatar/avatarService';
import { normalizeAvatarStateSnapshot } from '../../store/avatarStageUtils';
import type { AvatarStageSnapshotAppearance } from '../../store/avatarStageUtils';
import {
  avatarStageActions,
  useAvatarStageStore,
} from '../../store/avatarStageStore';
import { hapticLightPress } from '../../utils/haptics';
import { createLogger } from '../../utils/logger';

const log = createLogger('[CharacterAppearancesScreen]');

type Nav = NativeStackNavigationProp<
  RootStackParamList,
  'CharacterAppearances'
>;
type Route = RouteProp<RootStackParamList, 'CharacterAppearances'>;

// ── Key subset picker ─────────────────────────────────────────────────────

interface KeySubsetPickerProps {
  title: string;
  hint?: string;
  allKeys: string[];
  selected: string[] | null;
  onChange: (next: string[] | null) => void;
  emptyText: string;
  disabled?: boolean;
  testID?: string;
}

/**
 * `null` means "use every key" (the engine's sentinel), an array is the explicit
 * subset. Turning "every key" off pre-selects every key, so narrowing never
 * silently drops a key the author did not see.
 */
export const KeySubsetPicker: React.FC<KeySubsetPickerProps> = ({
  title,
  hint,
  allKeys,
  selected,
  onChange,
  emptyText,
  disabled = false,
  testID,
}) => {
  const { t } = useTranslation('avatar');
  const all = selected === null || selected === undefined;
  const selectedSet = new Set(Array.isArray(selected) ? selected : []);

  const { theme } = useAppTheme();

  if (allKeys.length === 0) {
    return (
      <View style={styles.field} testID={testID}>
        <ThemedText size={14} weight="medium">
          {title}
        </ThemedText>
        <ThemedText size={13} style={{ color: theme?.colors.text.secondary }}>
          {emptyText}
        </ThemedText>
      </View>
    );
  }

  return (
    <View style={styles.field} testID={testID}>
      <ThemedText size={14} weight="medium">
        {title}
      </ThemedText>
      <AvatarChip
        label={t('bindings.keysAll')}
        selected={all}
        disabled={disabled}
        accessibilityRole="checkbox"
        onPress={() => onChange(all ? allKeys.slice() : null)}
        testID={testID ? `${testID}-all` : undefined}
      />
      {!all ? (
        <View style={styles.chipRow}>
          {allKeys.map(key => (
            <AvatarChip
              key={key}
              label={key}
              selected={selectedSet.has(key)}
              disabled={disabled}
              accessibilityRole="checkbox"
              onPress={() => {
                const next = new Set(selectedSet);
                if (next.has(key)) next.delete(key);
                else next.add(key);
                onChange(allKeys.filter(candidate => next.has(candidate)));
              }}
              testID={testID ? `${testID}-${key}` : undefined}
            />
          ))}
        </View>
      ) : null}
      {hint ? (
        <ThemedText size={13} style={{ color: theme?.colors.text.secondary }}>
          {hint}
        </ThemedText>
      ) : null}
      <ThemedText size={13} style={{ color: theme?.colors.text.secondary }}>
        {keySubsetLabel(selected, t)}
      </ThemedText>
    </View>
  );
};

// ── Binding editor ────────────────────────────────────────────────────────

interface BindingEditorProps {
  draft: AppearanceDraft;
  doc: ExpressionSetDoc | null;
  busy: boolean;
  extraErrors: AppearanceIssue[];
  onChange: (patch: Partial<AppearanceDraft>) => void;
  onSave: () => void;
  onCancel: () => void;
}

const BindingEditor: React.FC<BindingEditorProps> = ({
  draft,
  doc,
  busy,
  extraErrors,
  onChange,
  onSave,
  onCancel,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();

  const validation = useMemo(
    () => validateAppearanceDraft({ ...draft, gatingText: '' }, { doc }),
    [draft, doc],
  );

  const issues = useMemo(() => {
    const combined = [...validation.errors, ...extraErrors];
    const seen = new Set<string>();
    return combined.filter(issue => {
      const key = `${issue.field ?? ''}:${issue.code}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [validation.errors, extraErrors]);

  const expressionKeys = expressionKeyOptions(doc);
  const stanceKeys = stanceKeyOptions(doc);

  const issueText = (issue: AppearanceIssue): string => {
    return t(`bindings.errors.${issue.code}`, {
      keys: Array.isArray(issue.keys) ? issue.keys.join(', ') : '',
      defaultValue: issue.message,
    });
  };

  return (
    <View
      style={[
        styles.editor,
        {
          borderColor: theme?.colors.border.default
            ? theme.colors.border.default + '66'
            : undefined,
        },
      ]}
      testID="appearance-editor"
    >
      <ThemedText size={14} weight="medium">
        {t('bindings.label')}
      </ThemedText>
      <TextInput
        value={draft.label}
        onChangeText={label => onChange({ label })}
        placeholder={t('bindings.labelPlaceholder')}
        placeholderTextColor={theme?.colors.text.muted}
        editable={!busy}
        style={[styles.input, inputStyle(theme)]}
        testID="appearance-editor-label"
      />

      <ThemedText size={14} weight="medium">
        {t('bindings.visibility')}
      </ThemedText>
      <View style={styles.chipRow}>
        <AvatarChip
          label={t('bindings.visibilityOptions.unset')}
          selected={draft.visibility === ''}
          disabled={busy}
          accessibilityRole="radio"
          onPress={() => onChange({ visibility: '' })}
          testID="appearance-visibility-unset"
        />
        {AVATAR_VISIBILITY_CHOICES.map(value => (
          <AvatarChip
            key={value}
            label={t(`bindings.visibilityOptions.${value}`)}
            selected={draft.visibility === value}
            disabled={busy}
            accessibilityRole="radio"
            onPress={() => onChange({ visibility: value })}
            testID={`appearance-visibility-${value}`}
          />
        ))}
      </View>

      <KeySubsetPicker
        title={t('bindings.expressionKeys')}
        hint={t('bindings.expressionKeysHint')}
        allKeys={expressionKeys}
        selected={draft.expressionKeys}
        onChange={expressionKeysNext =>
          onChange({ expressionKeys: expressionKeysNext })
        }
        emptyText={t('bindings.noVocabulary')}
        disabled={busy}
        testID="appearance-expression-keys"
      />

      {stanceKeys.length > 0 ? (
        <KeySubsetPicker
          title={t('bindings.stanceKeys')}
          allKeys={stanceKeys}
          selected={draft.stanceKeys}
          onChange={stanceKeysNext => onChange({ stanceKeys: stanceKeysNext })}
          emptyText={t('bindings.noVocabulary')}
          disabled={busy}
          testID="appearance-stance-keys"
        />
      ) : null}

      <AvatarChip
        label={
          draft.isActive ? t('bindings.deactivate') : t('bindings.activate')
        }
        selected={draft.isActive}
        disabled={busy}
        accessibilityRole="checkbox"
        onPress={() => onChange({ isActive: !draft.isActive })}
        testID="appearance-editor-active"
      />

      {issues.map((issue, index) => (
          <ThemedText
            key={`${issue.code}-${index}`}
            size={13}
            style={{ color: theme?.colors.status.error }}
            testID={`appearance-error-${issue.code}`}
          >
            {issueText(issue)}
          </ThemedText>
        ))}

      <View style={styles.editorActions}>
        <ThemedButton
          label={t('bindings.cancel')}
          variant="ghost"
          onPress={onCancel}
          disabled={busy}
          testID="appearance-editor-cancel"
        />
        <ThemedButton
          label={busy ? t('bindings.saving') : t('bindings.save')}
          onPress={onSave}
          disabled={busy || !validation.ok}
          testID="appearance-editor-save"
        />
      </View>
    </View>
  );
};

// ── Outfit picker entry (one per outfit row) ──────────────────────────────

/** One selectable outfit: its row, set, default look and garment look items. */
export interface OutfitPickerEntry {
  outfit: AvatarOutfit;
  set: AvatarSet;
  lookItem: AvatarLibraryItem | null;
  garmentItems: AvatarLibraryItem[];
}

/** The preview asset for an outfit (a clothed outfit shows a garment, never the bare body). */
function outfitPreviewAssetId(entry: OutfitPickerEntry): string | null {
  const garment = entry.garmentItems[0];
  if (garment) return libraryItemPreviewAssetId(garment);
  return libraryItemPreviewAssetId(entry.lookItem);
}

/** Plain-words type chip for an outfit form. */
function outfitFormLabelKey(entry: OutfitPickerEntry): string {
  if (entry.outfit.form === 'b') {
    return 'bindings.form.vrmClothes';
  }
  const variant = entry.lookItem?.variant;
  if (variant === 'rive') return 'bindings.form.rive';
  if (variant === 'vrm') return 'bindings.form.vrm';
  if (variant === 'sheet') return 'bindings.form.sheet';
  if (entry.outfit.form === 'r') return 'bindings.form.rive';
  if (entry.outfit.form === 's') return 'bindings.form.vrm';
  return 'bindings.form.sheet';
}

/** Short garment name for the picker (`Draconia — top garment (VRM)` → `Top`). */
function shortGarmentName(name: string): string {
  let text = name;
  const dash = text.lastIndexOf('—');
  if (dash >= 0) text = text.slice(dash + 1);
  text = text
    .replace(/\s*\((?:vrm|rive|sheet)[^)]*\)\s*/gi, ' ')
    .replace(/\bgarments?\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text === '') return name.trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Merge the snapshot's garment split/18+ flag onto one list appearance. */
function mergeSnapshotAppearance(
  appearance: AvatarAppearance,
  snapshot: AvatarStageSnapshotAppearance | undefined,
): AvatarAppearance {
  if (!snapshot) return appearance;
  const garments = Array.isArray(snapshot.garments)
    ? snapshot.garments.map(garment => ({
        libraryItemId: garment.library_item_id,
        name: garment.name,
      }))
    : appearance.garments;
  const garmentsOff = Array.isArray(snapshot.garments_off)
    ? snapshot.garments_off
    : appearance.garmentsOff;
  return {
    ...appearance,
    garments,
    garmentsOff,
    nsfw:
      typeof snapshot.nsfw === 'boolean' ? snapshot.nsfw : appearance.nsfw,
  };
}

// ── Library / outfit picker sheet ─────────────────────────────────────────

interface AppearanceLibraryPickerProps {
  visible: boolean;
  items: AvatarLibraryItem[];
  /** Outfits from set details; when `useOutfits`, one entry per outfit row. */
  outfits?: OutfitPickerEntry[];
  useOutfits?: boolean;
  boundItemIds: string[];
  onSelect: (item: AvatarLibraryItem) => void;
  onSelectOutfit?: (entry: OutfitPickerEntry) => void;
  onClose: () => void;
}

/**
 * Filtered library/outfit picker. With set-backed outfits it shows ONE entry
 * per outfit row (its stance looks are not entries; garments show in the
 * clothes form); otherwise it falls back to the loose library items. Bound
 * items are disabled (not hidden) so the list does not jump while scanning.
 */
export const AppearanceLibraryPicker: React.FC<
  AppearanceLibraryPickerProps
> = ({
  visible,
  items,
  outfits = [],
  useOutfits = false,
  boundItemIds,
  onSelect,
  onSelectOutfit,
  onClose,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!visible) setQuery('');
  }, [visible]);

  const bound = useMemo(() => new Set(boundItemIds), [boundItemIds]);
  const needle = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      items.filter(item => {
        if (needle === '') return true;
        return (item.name ?? '').toLowerCase().includes(needle);
      }),
    [items, needle],
  );
  const filteredOutfits = useMemo(
    () =>
      outfits.filter(entry => {
        if (needle === '') return true;
        const haystack = [
          entry.outfit.label,
          entry.lookItem?.name ?? '',
          ...entry.garmentItems.map(garment => garment.name),
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(needle);
      }),
    [outfits, needle],
  );

  if (!visible) return null;

  return (
    <View
      style={[
        styles.pickerOverlay,
        {
          backgroundColor: theme
            ? theme.colors.background.base + 'CC'
            : undefined,
        },
      ]}
      testID="appearance-library-picker"
    >
      <View
        style={[
          styles.pickerPanel,
          { backgroundColor: theme?.colors.background.surface },
        ]}
      >
        <View style={styles.pickerHead}>
          <ThemedText size={18} weight="bold">
            {useOutfits
              ? t('bindings.outfitPickerTitle')
              : t('bindings.pickerTitle')}
          </ThemedText>
          <TouchableOpacity
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={t('bindings.cancel')}
            testID="appearance-picker-close"
            style={styles.closeButton}
          >
            <Icon name="close" size={22} color={theme?.colors.text.secondary} />
          </TouchableOpacity>
        </View>
        <ThemedText size={13} style={{ color: theme?.colors.text.secondary }}>
          {t('bindings.pickerHint')}
        </ThemedText>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('library.search')}
          placeholderTextColor={theme?.colors.text.muted}
          style={[styles.input, inputStyle(theme)]}
          testID="appearance-picker-search"
        />

        <ScrollView style={styles.pickerList}>
          {useOutfits ? (
            filteredOutfits.length === 0 ? (
              <ThemedText size={13} style={{ color: theme?.colors.text.secondary }}>
                {t('bindings.pickerEmpty')}
              </ThemedText>
            ) : (
              filteredOutfits.map(entry => {
                const disabled =
                  bound.has(entry.outfit.id) ||
                  (entry.lookItem ? bound.has(entry.lookItem.id) : false);
                const garmentNames = entry.garmentItems
                  .map(garment => shortGarmentName(garment.name))
                  .join(', ');
                return (
                  <TouchableOpacity
                    key={entry.outfit.id}
                    onPress={() => {
                      if (disabled) return;
                      hapticLightPress();
                      onSelectOutfit?.(entry);
                    }}
                    disabled={disabled}
                    activeOpacity={0.8}
                    style={[
                      styles.pickerRow,
                      {
                        borderColor: theme?.colors.border.default
                          ? theme.colors.border.default + '55'
                          : undefined,
                        opacity: disabled ? 0.45 : 1,
                      },
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ disabled }}
                    testID={`avatar-outfit-${entry.outfit.id}`}
                  >
                    <AvatarThumb
                      assetId={outfitPreviewAssetId(entry)}
                      size={56}
                      radius={10}
                    />
                    <View style={styles.pickerRowText}>
                      <View style={styles.pickerTitleRow}>
                        <ThemedText
                          size={15}
                          weight="medium"
                          numberOfLines={1}
                          style={styles.flex}
                        >
                          {entry.outfit.label ||
                            entry.lookItem?.name ||
                            entry.outfit.outfitId}
                        </ThemedText>
                        <View
                          style={[
                            styles.typeChip,
                            {
                              borderColor: theme?.colors.border.default,
                              backgroundColor: theme?.colors.background.elevated,
                            },
                          ]}
                        >
                          <ThemedText
                            size={12}
                            style={{ color: theme?.colors.text.secondary }}
                          >
                            {t(outfitFormLabelKey(entry))}
                          </ThemedText>
                        </View>
                      </View>
                      <ThemedText
                        size={13}
                        numberOfLines={1}
                        style={{ color: theme?.colors.text.secondary }}
                      >
                        {entry.set.name}
                      </ThemedText>
                      {garmentNames !== '' ? (
                        <ThemedText
                          size={13}
                          style={{ color: theme?.colors.text.secondary }}
                          testID={`avatar-outfit-garments-${entry.outfit.id}`}
                        >
                          {garmentNames}
                        </ThemedText>
                      ) : null}
                      {entry.lookItem?.description ? (
                        <ThemedText
                          size={13}
                          style={{ color: theme?.colors.text.secondary }}
                          testID={`appearance-picker-description-${entry.outfit.id}`}
                        >
                          {entry.lookItem.description}
                        </ThemedText>
                      ) : null}
                      {entry.lookItem && isWatermarkedItem(entry.lookItem) ? (
                        <WatermarkBadge
                          testID={`appearance-picker-watermark-${entry.outfit.id}`}
                        />
                      ) : null}
                    </View>
                  </TouchableOpacity>
                );
              })
            )
          ) : items.length === 0 ? (
            <ThemedText size={13} style={{ color: theme?.colors.text.secondary }}>
              {t('bindings.pickerEmpty')}
            </ThemedText>
          ) : filtered.length === 0 ? (
            <ThemedText size={13} style={{ color: theme?.colors.text.secondary }}>
              {t('bindings.pickerNoMatches')}
            </ThemedText>
          ) : (
            filtered.map(item => {
              const disabled = bound.has(item.id);
              return (
                <TouchableOpacity
                  key={item.id}
                  onPress={() => {
                    if (disabled) return;
                    hapticLightPress();
                    onSelect(item);
                  }}
                  disabled={disabled}
                  activeOpacity={0.8}
                  style={[
                    styles.pickerRow,
                    {
                      borderColor: theme?.colors.border.default
                        ? theme.colors.border.default + '55'
                        : undefined,
                      opacity: disabled ? 0.45 : 1,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ disabled }}
                  testID={`appearance-picker-item-${item.id}`}
                >
                  <AvatarThumb
                    assetId={libraryItemPreviewAssetId(item)}
                    size={56}
                    radius={10}
                  />
                  <View style={styles.pickerRowText}>
                    <ThemedText size={15} weight="medium" numberOfLines={1}>
                      {item.name}
                    </ThemedText>
                    <ThemedText
                      size={13}
                      style={{ color: theme?.colors.text.secondary }}
                    >
                      {t(`library.variant.${item.variant}`, {
                        defaultValue: item.variant,
                      })}
                      {' · '}
                      {t(`library.source.${provenanceSourceOf(item)}`)}
                    </ThemedText>
                    {item.description ? (
                      <ThemedText
                        size={13}
                        style={{ color: theme?.colors.text.secondary }}
                        testID={`appearance-picker-description-${item.id}`}
                      >
                        {item.description}
                      </ThemedText>
                    ) : null}
                    {isWatermarkedItem(item) ? (
                      <WatermarkBadge
                        testID={`appearance-picker-watermark-${item.id}`}
                      />
                    ) : null}
                  </View>
                </TouchableOpacity>
              );
            })
          )}
        </ScrollView>
      </View>
    </View>
  );
};

// ── Screen ────────────────────────────────────────────────────────────────

export const CharacterAppearancesScreen: React.FC = () => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const insets = useSafeAreaInsets();
  const { showAlert } = useAppAlert();
  const { showToast } = useToast();
  const { height: windowHeight } = useWindowDimensions();
  const renderByEntity = useAvatarStageStore(state => state.renderByEntity);

  const { profileId, profileName } = route.params;

  const [appearances, setAppearances] = useState<AvatarAppearance[]>([]);
  const [items, setItems] = useState<AvatarLibraryItem[]>([]);
  const [setDetails, setSetDetails] = useState<AvatarSetDetail[]>([]);
  const [cardBackups, setCardBackups] = useState<CharacterCardBackup[]>([]);
  const [backupsAvailable, setBackupsAvailable] = useState(false);
  const [backupBusyId, setBackupBusyId] = useState<string | null>(null);
  const [unlockedItemIds, setUnlockedItemIds] = useState<string[]>([]);
  const [doc, setDoc] = useState<ExpressionSetDoc | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<AppearanceDraft | null>(null);
  const [draftOutfitRowId, setDraftOutfitRowId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveErrors, setSaveErrors] = useState<AppearanceIssue[]>([]);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [entityId, setEntityId] = useState<string | null>(null);
  /**
   * The built-in style the preview stage reports for the current model (stage
   * 0.12.1, D309), read from the preview handle only — never the chat stage.
   * `null` keeps Soft as the sheet's fallback.
   */
  const previewBuiltInStyle = useAvatarStageStore(() =>
    entityId ? avatarStageActions.previewBuiltInStyleFor(entityId) : null,
  );
  const [renderSheetOpen, setRenderSheetOpen] = useState(false);
  const [previewView, setPreviewView] = useState<'face' | 'body'>('body');
  const [activeRenderDocument, setActiveRenderDocument] =
    useState<AppearanceDocument | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [loadedAppearances, loadedItems, source] = await Promise.all([
        listAppearances(profileId),
        listLibrary(),
        loadExpressionSetSource(profileId),
      ]);
      setItems(loadedItems);
      const editor = safeCreateEditorState(source.raw);
      setDoc(editor.ok ? editor.state.doc : null);

      // Outfits the user can wear come from the engine's unlock ledger for this
      // character entity + the current own persona. Anything not unlocked is
      // not shown anywhere on this screen.
      let resolvedEntityId: string | null = null;
      try {
        const entity = await getEntityByCharacterProfileId(profileId);
        resolvedEntityId = entity?.id ?? null;
      } catch (entityErr) {
        log.warn('failed to resolve entity for profile:', String(entityErr));
      }
      setEntityId(resolvedEntityId);
      let unlocks: string[] = [];
      if (resolvedEntityId) {
        try {
          const storedPersona = await ChatPreferencesService.getGlobalImpersonatedEntity();
          const partnerId = await resolvePersonaId(storedPersona);
          if (partnerId && partnerId !== resolvedEntityId) {
            const relationship = await getEntityRelationship(resolvedEntityId, partnerId);
            const availableDesigns = relationship.available_designs;
            unlocks =
              Array.isArray(availableDesigns) &&
              availableDesigns.every(entry => typeof entry === 'string')
                ? availableDesigns
                : relationship.unlocks;
          }
        } catch (relErr) {
          log.warn('failed to read unlocked outfits:', String(relErr));
        }
      }
      setUnlockedItemIds(unlocks);

      // The snapshot carries the garment names/order, the off list and the
      // derived 18+ flag for every bound appearance (phase 8-1).
      const snapshotById = new Map<string, AvatarStageSnapshotAppearance>();
      if (
        resolvedEntityId &&
        typeof getEntityAvatarState === 'function'
      ) {
        try {
          const rawSnapshot = await getEntityAvatarState(resolvedEntityId);
          const snapshot = normalizeAvatarStateSnapshot(
            rawSnapshot,
            resolvedEntityId,
          );
          for (const entry of [
            ...snapshot.available_appearances,
            ...(snapshot.active_appearance ? [snapshot.active_appearance] : []),
          ]) {
            if (entry && typeof entry.id === 'string' && entry.id !== '') {
              snapshotById.set(entry.id, entry);
            }
          }
        } catch (snapErr) {
          log.warn('failed to read appearance snapshot:', String(snapErr));
        }
      }
      setAppearances(
        sortAppearances(
          loadedAppearances.map(appearance =>
            mergeSnapshotAppearance(
              appearance,
              snapshotById.get(appearance.id),
            ),
          ),
        ),
      );

      // Set details carry the outfit rows (one picker entry per outfit) and
      // their garment looks. Optional for older mocks.
      if (typeof listSets === 'function') {
        try {
          const sets = await listSets();
          const details =
            typeof getSet === 'function' && Array.isArray(sets)
              ? await Promise.all(
                  sets.map(async set => {
                    try {
                      return await getSet(set.id);
                    } catch (setErr) {
                      log.warn(`failed to load set ${set.id}:`, String(setErr));
                      return null;
                    }
                  }),
                )
              : [];
          setSetDetails(
            details.filter((detail): detail is AvatarSetDetail => detail !== null),
          );
        } catch (setErr) {
          log.warn('failed to load avatar sets:', String(setErr));
          setSetDetails([]);
        }
      } else {
        setSetDetails([]);
      }

      // Character card backups (changed-card surface).
      if (typeof listCardBackups === 'function') {
        try {
          const backups = await listCardBackups(profileId);
          setBackupsAvailable(true);
          setCardBackups(Array.isArray(backups) ? backups : []);
        } catch (backupErr) {
          log.warn('failed to load card backups:', String(backupErr));
          setBackupsAvailable(false);
          setCardBackups([]);
        }
      } else {
        setBackupsAvailable(false);
        setCardBackups([]);
      }
    } catch (err) {
      log.warn('failed to load appearances:', String(err));
      setError(avatarErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [profileId]);

  // Re-reads on focus so returning from the Expression Editor refreshes the
  // key vocabulary the subset pickers offer.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    setDraft(null);
    setDraftOutfitRowId(null);
    setSaveErrors([]);
    setMenuId(null);
    setEntityId(null);
  }, [profileId]);

  const itemsById = useMemo(
    () => new Map(items.map(item => [item.id, item])),
    [items],
  );
  const unlockedIds = useMemo(() => new Set(unlockedItemIds), [unlockedItemIds]);

  /** One picker entry per outfit row; garments resolved from the set's looks. */
  const outfitEntries = useMemo<OutfitPickerEntry[]>(() => {
    const entries: OutfitPickerEntry[] = [];
    for (const detail of setDetails) {
      for (const outfit of detail.outfits) {
        const lookId =
          outfit.form === 'b'
            ? outfit.bodyItemId ?? outfit.lookItemId
            : outfit.lookItemId ?? outfit.bodyItemId;
        const lookItem = lookId ? itemsById.get(lookId) ?? null : null;
        const garmentItems = (outfit.garmentItemIds ?? [])
          .map(id => itemsById.get(id))
          .filter((item): item is AvatarLibraryItem => Boolean(item));
        entries.push({ outfit, set: detail, lookItem, garmentItems });
      }
    }
    return entries;
  }, [setDetails, itemsById]);

  const outfitByRowId = useMemo(
    () => new Map(outfitEntries.map(entry => [entry.outfit.id, entry])),
    [outfitEntries],
  );

  const outfitIsUnlocked = useCallback(
    (entry: OutfitPickerEntry): boolean => {
      if (unlockedIds.has(entry.outfit.id)) return true;
      if (entry.outfit.lookItemId && unlockedIds.has(entry.outfit.lookItemId)) {
        return true;
      }
      if (entry.outfit.bodyItemId && unlockedIds.has(entry.outfit.bodyItemId)) {
        return true;
      }
      return false;
    },
    [unlockedIds],
  );

  const visibleAppearances = useMemo(
    () =>
      appearances.filter(
        appearance =>
          unlockedIds.has(appearance.libraryItemId) ||
          (Boolean(appearance.outfitRowId) &&
            unlockedIds.has(appearance.outfitRowId as string)),
      ),
    [appearances, unlockedIds],
  );
  const visibleItems = useMemo(
    () => items.filter(item => unlockedIds.has(item.id)),
    [items, unlockedIds],
  );
  const visibleOutfits = useMemo(
    () => outfitEntries.filter(outfitIsUnlocked),
    [outfitEntries, outfitIsUnlocked],
  );
  const useOutfits = setDetails.length > 0;

  // ── Active avatar (for the preview and "Lighting & shading") ────────────
  const activeAppearance = useMemo(
    () => visibleAppearances.find(appearance => appearance.isActive) ?? null,
    [visibleAppearances],
  );
  const activeAppearanceId = activeAppearance?.id ?? null;
  const activeOutfitEntry = activeAppearance?.outfitRowId
    ? outfitByRowId.get(activeAppearance.outfitRowId) ?? null
    : null;
  const activeItem = useMemo(() => {
    if (!activeAppearance) return null;
    const outfitEntry = activeAppearance.outfitRowId
      ? outfitByRowId.get(activeAppearance.outfitRowId)
      : null;
    return (
      outfitEntry?.lookItem ??
      itemsById.get(activeAppearance.libraryItemId) ??
      null
    );
  }, [activeAppearance, outfitByRowId, itemsById]);

  useEffect(() => {
    setActiveRenderDocument(null);
    if (!activeAppearanceId) return undefined;
    let cancelled = false;
    const fetchDoc = fetchAppearanceDocument as unknown;
    if (typeof fetchDoc !== 'function') return undefined;
    try {
      Promise.resolve(
        (fetchDoc as (
          profile: string,
          appearance: string,
          stance?: string,
        ) => Promise<AppearanceDocument>)(profileId, activeAppearanceId, ''),
      )
        .then(document => {
          if (!cancelled) setActiveRenderDocument(document ?? null);
        })
        .catch(documentError => {
          log.debug(
            'failed to read the active appearance document:',
            String(documentError),
          );
          if (!cancelled) setActiveRenderDocument(null);
        });
    } catch {
      if (!cancelled) setActiveRenderDocument(null);
    }
    return () => {
      cancelled = true;
    };
  }, [profileId, activeAppearanceId]);

  useEffect(() => {
    setRenderSheetOpen(false);
    setPreviewView('body');
  }, [activeAppearanceId]);

  const activeVariant = useMemo(() => {
    const documentVariant = activeRenderDocument
      ? documentLook(activeRenderDocument)?.variant
      : '';
    const variant =
      documentVariant || activeItem?.variant || activeOutfitEntry?.lookItem?.variant || '';
    return typeof variant === 'string' ? variant.trim().toLowerCase() : '';
  }, [activeRenderDocument, activeItem, activeOutfitEntry]);
  const activeIs3D = activeVariant === 'vrm';

  const activeAvatarKey = useMemo(() => {
    const fromDocument = activeRenderDocument
      ? renderAvatarKeyFromDocument(activeRenderDocument)
      : '';
    if (fromDocument !== '') return fromDocument;
    return renderAvatarKeyFromAppearance(activeAppearance);
  }, [activeRenderDocument, activeAppearance]);

  const activeAuthoredRender = useMemo<RenderSettings>(
    () => (activeRenderDocument ? authoredRender(activeRenderDocument) : {}),
    [activeRenderDocument],
  );

  useEffect(() => {
    if (!entityId || !activeRenderDocument || activeAvatarKey === '') return;
    avatarStageActions.rememberAuthoredRender(
      entityId,
      activeAvatarKey,
      activeAuthoredRender,
    );
  }, [entityId, activeRenderDocument, activeAvatarKey, activeAuthoredRender]);

  const activeRenderOverrides: RenderSettings =
    entityId && activeAvatarKey
      ? renderByEntity[entityId]?.[activeAvatarKey] ?? {}
      : {};

  /**
   * Face / Body switch (phase 15-4, D295): sends `view_change` to the
   * appearances screen's preview handle only. The chat stage handle is never
   * touched.
   */
  const handlePreviewViewChange = useCallback(
    (view: 'face' | 'body') => {
      setPreviewView(view);
      if (!entityId) return;
      const handle = avatarStageActions.getStageHandle(entityId, 'preview');
      if (!handle) return;
      try {
        handle.dispatch({
          type: 'view_change',
          payload: { view: view === 'face' ? 'face' : null },
        });
      } catch {
        /* a destroyed preview handle must not throw into the UI */
      }
    },
    [entityId],
  );

  const previewHeight = Math.max(
    160,
    Math.min(300, Math.round(windowHeight * 0.3)),
  );

  const openAdd = () => {
    setSaveErrors([]);
    setMenuId(null);
    setPickerOpen(true);
  };

  const handlePick = (item: AvatarLibraryItem) => {
    const hasActive = visibleAppearances.some(appearance => appearance.isActive);
    setDraftOutfitRowId(null);
    setDraft({
      ...createAppearanceDraft({
        libraryItemId: item.id,
        label: item.name,
        sortOrder: nextSortOrder(visibleAppearances),
        isActive: !hasActive,
      }),
      id: null,
    });
    setPickerOpen(false);
  };

  const handlePickOutfit = (entry: OutfitPickerEntry) => {
    const hasActive = visibleAppearances.some(appearance => appearance.isActive);
    setDraftOutfitRowId(entry.outfit.id);
    setDraft({
      ...createAppearanceDraft({
        libraryItemId: entry.lookItem?.id ?? entry.outfit.bodyItemId ?? '',
        label: entry.outfit.label || entry.lookItem?.name || entry.outfit.outfitId,
        sortOrder: nextSortOrder(visibleAppearances),
        isActive: !hasActive,
      }),
      id: null,
    });
    setPickerOpen(false);
  };

  const patchDraft = useCallback((patch: Partial<AppearanceDraft>) => {
    setDraft(current => (current ? { ...current, ...patch } : current));
  }, []);

  const handleSave = async () => {
    if (!draft || busy) return;
    const result = validateAppearanceDraft({ ...draft, gatingText: '' }, { doc });
    if (!result.ok) {
      setSaveErrors(result.errors);
      return;
    }
    setBusy(true);
    setSaveErrors([]);
    const payload = {
      label: draft.label,
      visibility: draft.visibility as AvatarVisibility,
      expressionKeys: draft.expressionKeys,
      stanceKeys: draft.stanceKeys,
      isActive: draft.isActive,
      sortOrder: draft.sortOrder,
    };
    try {
      if (draft.id) {
        await updateAppearance(profileId, draft.id, payload);
      } else if (draftOutfitRowId) {
        await createAppearance(profileId, {
          outfitRowId: draftOutfitRowId,
          ...payload,
        });
      } else {
        await createAppearance(profileId, {
          libraryItemId: draft.libraryItemId,
          ...payload,
        });
      }
      showToast(t('bindings.saved'));
      setDraft(null);
      setDraftOutfitRowId(null);
      await load();
    } catch (err) {
      log.warn('failed to save appearance:', String(err));
      setSaveErrors([
        {
          field: 'save',
          code: 'save_failed',
          message: avatarErrorMessage(err),
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (
    appearance: AvatarAppearance,
    active: boolean,
  ) => {
    if (busy) return;
    setBusy(true);
    setAppearances(current =>
      withSingleActive(current, active ? appearance.id : null),
    );
    try {
      await updateAppearance(profileId, appearance.id, {
        isActive: active ? true : false,
      });
      await load();
    } catch (err) {
      showToast(
        t('bindings.activateFailed', { message: avatarErrorMessage(err) }),
      );
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleGarment = async (
    appearance: AvatarAppearance,
    garment: AvatarAppearanceGarment,
    garmentList: AvatarAppearanceGarment[],
  ) => {
    if (busy || !appearance.isActive) return;
    const previousAppearances = appearances;
    const previousOffSet = new Set(appearance.garmentsOff ?? []);
    const wasOn = !previousOffSet.has(garment.libraryItemId);
    const nextOffSet = new Set(previousOffSet);
    if (wasOn) nextOffSet.add(garment.libraryItemId);
    else nextOffSet.delete(garment.libraryItemId);
    const previousOn = garmentList
      .filter(entry => !previousOffSet.has(entry.libraryItemId))
      .map(entry => entry.libraryItemId);
    const previousOff = garmentList
      .filter(entry => previousOffSet.has(entry.libraryItemId))
      .map(entry => entry.libraryItemId);
    const nextOn = garmentList
      .filter(entry => !nextOffSet.has(entry.libraryItemId))
      .map(entry => entry.libraryItemId);
    const nextOff = garmentList
      .filter(entry => nextOffSet.has(entry.libraryItemId))
      .map(entry => entry.libraryItemId);

    setBusy(true);
    setAppearances(current =>
      current.map(entry =>
        entry.id === appearance.id
          ? { ...entry, garmentsOff: nextOff }
          : entry,
      ),
    );
    let stageSent = false;
    if (entityId) {
      stageSent = avatarStageActions.sendStageGarments(entityId, {
        appearance_id: appearance.id,
        garments: nextOn,
        garments_off: nextOff,
      });
    }
    try {
      await updateAppearance(profileId, appearance.id, {
        garmentsOff: nextOff,
      });
    } catch (err) {
      setAppearances(previousAppearances);
      if (stageSent && entityId) {
        avatarStageActions.sendStageGarments(entityId, {
          appearance_id: appearance.id,
          garments: previousOn,
          garments_off: previousOff,
        });
      }
      showToast(
        t('bindings.garmentToggleFailed', {
          message: avatarErrorMessage(err),
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = (appearance: AvatarAppearance) => {
    if (busy) return;
    showAlert(
      t('bindings.removeTitle'),
      t('bindings.removeMessage', { label: appearance.label }),
      [
        { text: t('bindings.cancel'), style: 'cancel' },
        {
          text: t('bindings.remove'),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy(true);
              try {
                await deleteAppearance(profileId, appearance.id);
                setDraft(current =>
                  current?.id === appearance.id ? null : current,
                );
                showToast(t('bindings.removed'));
                await load();
              } catch (err) {
                showToast(
                  t('bindings.removeFailed', {
                    message: avatarErrorMessage(err),
                  }),
                );
              } finally {
                setBusy(false);
              }
            })();
          },
        },
      ],
    );
  };

  const handleDownloadBackup = async (backup: CharacterCardBackup) => {
    if (backupBusyId) return;
    if (typeof downloadCardBackup !== 'function') return;
    setBackupBusyId(backup.id);
    try {
      const file = await downloadCardBackup(profileId, backup.id, backup.mime);
      const path = `${RNFS.CachesDirectoryPath}/${file.fileName}`;
      await RNFS.writeFile(path, file.data, 'base64');
      await Share.share(
        {
          url: `file://${path}`,
          ...(Platform.OS === 'android' ? { message: `file://${path}` } : {}),
          title: file.fileName,
        },
        { dialogTitle: t('bindings.cardBackups.download') },
      );
    } catch (err) {
      showToast(
        t('bindings.cardBackups.downloadFailed', {
          message: avatarErrorMessage(err),
        }),
      );
    } finally {
      setBackupBusyId(null);
    }
  };

  const handleRestoreBackup = async (backup: CharacterCardBackup) => {
    if (backupBusyId) return;
    if (typeof restoreCardBackup !== 'function') return;
    setBackupBusyId(backup.id);
    try {
      await restoreCardBackup(profileId, backup.id);
      showToast(t('bindings.cardBackups.restored'));
      await load();
    } catch (err) {
      showToast(
        t('bindings.cardBackups.restoreFailed', {
          message: avatarErrorMessage(err),
        }),
      );
    } finally {
      setBackupBusyId(null);
    }
  };

  const handleMove = async (appearance: AvatarAppearance, delta: -1 | 1) => {
    if (busy) return;
    const { ids, changed } = moveAppearance(visibleAppearances, appearance.id, delta);
    if (!changed) return;
    setBusy(true);
    const ordered = ids
      .map(id => visibleAppearances.find(entry => entry.id === id))
      .filter((entry): entry is AvatarAppearance => Boolean(entry))
      .map((entry, index) => ({ ...entry, sortOrder: index }));
    setAppearances(ordered);
    try {
      await Promise.all(
        ordered.map(entry =>
          updateAppearance(profileId, entry.id, { sortOrder: entry.sortOrder }),
        ),
      );
      await load();
    } catch (err) {
      showToast(t('bindings.sortFailed', { message: avatarErrorMessage(err) }));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const accent = theme ? theme.colors.accent.primary : '';
  const displayName = profileName ?? t('bindings.fallbackName');

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScreenHeader
        title={profileName ?? t('bindings.title')}
        subtitle={t('bindings.subtitle', { name: displayName })}
        onBack={() => navigation.goBack()}
        right={
          <TouchableOpacity
            onPress={() =>
              navigation.navigate('ExpressionEditor', {
                profileId,
                profileName,
              })
            }
            accessibilityRole="button"
            accessibilityLabel={t('expressionEditor.title')}
            testID="appearances-open-expressions"
            style={[
              styles.headerChip,
              {
                backgroundColor: accent ? accent + '22' : undefined,
              },
            ]}
          >
            <Icon
              name="emoticon-outline"
              size={18}
              color={accent || theme?.colors.text.primary}
            />
            <ThemedText
              size={13}
              weight="medium"
              style={{ color: accent || theme?.colors.text.primary }}
            >
              {t('expressionEditor.short')}
            </ThemedText>
          </TouchableOpacity>
        }
      />

      {activeIs3D && entityId && activeAppearance ? (
        <View
          style={[
            styles.previewStage,
            {
              height: previewHeight,
              backgroundColor: theme?.colors.background.base,
              borderColor: theme?.colors.border.default,
            },
          ]}
          testID="character-appearances-preview"
        >
          <AvatarStageWebView
            key={`${entityId}:${activeAppearance.id}`}
            entityId={entityId}
            mode="side-by-side"
            preview
            testID="character-appearances-stage"
          />
        </View>
      ) : null}

      <View style={styles.body}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: insets.bottom + 32 },
          ]}
        >
        {error ? (
          <View
            style={[
              styles.banner,
              {
                borderColor: theme?.colors.status.error
                  ? theme.colors.status.error + '66'
                  : undefined,
                backgroundColor: theme?.colors.status.error
                  ? theme.colors.status.error + '14'
                  : undefined,
              },
            ]}
            testID="appearances-error"
          >
            <ThemedText size={14}>{error}</ThemedText>
          </View>
        ) : null}

        <ThemedText size={16} weight="bold">
          {t('bindings.heading')}
        </ThemedText>
        <ThemedButton
          label={t('bindings.add')}
          icon="plus"
          onPress={openAdd}
          disabled={busy}
          testID="appearances-add"
        />

        {loading && visibleAppearances.length === 0 ? (
          <ActivityIndicator size="small" color={accent} />
        ) : null}

        {!loading && visibleAppearances.length === 0 && !error ? (
          <ThemedEmptyState
            icon="robot-outline"
            title={t('bindings.empty')}
            subtitle={t('bindings.emptyHint')}
            compact
            action={
              <ThemedButton
                label={t('bindings.addFromLibrary')}
                onPress={openAdd}
                testID="appearances-empty-add"
              />
            }
            testID="appearances-empty"
          />
        ) : null}

        {visibleAppearances.map((appearance, index) => {
          const item = itemsById.get(appearance.libraryItemId) ?? null;
          const outfitEntry = appearance.outfitRowId
            ? outfitByRowId.get(appearance.outfitRowId) ?? null
            : null;
          const shownItem = outfitEntry?.lookItem ?? item;
          const thumbAssetId = outfitEntry
            ? outfitPreviewAssetId(outfitEntry)
            : libraryItemPreviewAssetId(item);
          const fallbackGarments: AvatarAppearanceGarment[] = (
            outfitEntry?.garmentItems ?? []
          ).map(entry => ({ libraryItemId: entry.id, name: entry.name }));
          const garmentList = Array.isArray(appearance.garments)
            ? appearance.garments
            : fallbackGarments;
          const garmentCount = garmentList.length;
          const garmentOffSet = new Set(appearance.garmentsOff ?? []);
          const nsfw = appearance.nsfw;
          const showGarments =
            appearance.isActive && garmentList.length > 0;
          const editing = draft?.id === appearance.id;
          const menuOpen = menuId === appearance.id;
          const toggleLabel = appearance.isActive
            ? t('bindings.deactivate')
            : t('bindings.activate');
          return (
            <View key={appearance.id} testID={`appearance-${appearance.id}`}>
              <ThemedCard
                elevated={appearance.isActive}
                accentStripe={appearance.isActive}
                style={styles.card}
              >
                <View style={styles.bindingRow}>
                  <AvatarThumb
                    assetId={thumbAssetId}
                    size={64}
                    radius={12}
                    style={styles.thumb}
                    testID={`appearance-thumb-${appearance.id}`}
                  />
                  <View style={styles.bindingBody}>
                    <ThemedText
                      size={16}
                      weight="medium"
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={styles.bindingName}
                    >
                      {appearance.label || t('bindings.labelPlaceholder')}
                    </ThemedText>
                    <ThemedText
                      size={13}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      style={{ color: theme?.colors.text.secondary }}
                    >
                      {outfitEntry
                        ? outfitEntry.set.name
                        : shownItem
                          ? shownItem.name
                          : t('bindings.missingItem')}
                    </ThemedText>
                    <View style={styles.metaRow}>
                      <View style={styles.metaChips}>
                        {appearance.isActive ? (
                          <View
                            style={[
                              styles.activeBadge,
                              {
                                backgroundColor: accent
                                  ? accent + '22'
                                  : undefined,
                              },
                            ]}
                          >
                            <ThemedText
                              size={12}
                              weight="bold"
                              style={{
                                color: accent || theme?.colors.text.primary,
                              }}
                              testID={`appearance-active-${appearance.id}`}
                            >
                              {t('bindings.active')}
                            </ThemedText>
                          </View>
                        ) : null}
                        {garmentCount > 0 ? (
                          <View
                            style={[
                              styles.pieceChip,
                              {
                                borderColor: theme?.colors.border.default,
                                backgroundColor: theme?.colors.background.surface,
                              },
                            ]}
                            testID={`appearance-garments-${appearance.id}`}
                          >
                            <ThemedText
                              size={13}
                              style={{ color: theme?.colors.text.secondary }}
                            >
                              {garmentCount === 1
                                ? t('bindings.piecesOne', {
                                    count: garmentCount,
                                  })
                                : t('bindings.piecesMany', {
                                    count: garmentCount,
                                  })}
                            </ThemedText>
                          </View>
                        ) : null}
                        {nsfw ? (
                          <View
                            style={[
                              styles.nsfwBadge,
                              {
                                borderColor: theme?.colors.status.warning,
                                backgroundColor: theme?.colors.status.warning
                                  ? theme.colors.status.warning + '1A'
                                  : undefined,
                              },
                            ]}
                            testID={`appearance-nsfw-${appearance.id}`}
                          >
                            <ThemedText
                              size={12}
                              weight="bold"
                              style={{ color: theme?.colors.status.warning }}
                            >
                              {t('bindings.nsfwChip')}
                            </ThemedText>
                          </View>
                        ) : null}
                      </View>
                      <TouchableOpacity
                        onPress={() => {
                          void handleActivate(appearance, !appearance.isActive);
                        }}
                        disabled={busy}
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        accessibilityState={{
                          selected: appearance.isActive,
                          disabled: busy,
                        }}
                        accessibilityLabel={toggleLabel}
                        testID={`appearance-toggle-${appearance.id}`}
                        style={[
                          styles.toggleButton,
                          {
                            borderColor:
                              accent || theme?.colors.border.default,
                            backgroundColor: accent
                              ? accent + '14'
                              : theme?.colors.background.surface,
                          },
                        ]}
                      >
                        <ThemedText
                          size={13}
                          weight="medium"
                          numberOfLines={1}
                          style={{
                            color: accent || theme?.colors.text.primary,
                          }}
                        >
                          {toggleLabel}
                        </ThemedText>
                      </TouchableOpacity>
                    </View>
                    {shownItem?.description ? (
                      <ThemedText
                        size={13}
                        style={{ color: theme?.colors.text.secondary }}
                        testID={`appearance-description-${appearance.id}`}
                      >
                        {shownItem.description}
                      </ThemedText>
                    ) : null}
                    {shownItem && isWatermarkedItem(shownItem) ? (
                      <WatermarkBadge
                        testID={`appearance-watermark-${appearance.id}`}
                      />
                    ) : null}
                  </View>
                  <TouchableOpacity
                    onPress={() => setMenuId(menuOpen ? null : appearance.id)}
                    accessibilityRole="button"
                    accessibilityLabel={t('bindings.more')}
                    testID={`appearance-more-${appearance.id}`}
                    style={styles.moreButton}
                  >
                    <Icon
                      name="dots-vertical"
                      size={22}
                      color={theme?.colors.text.secondary}
                    />
                  </TouchableOpacity>
                </View>

                {menuOpen ? (
                  <View
                    style={[
                      styles.overflowMenu,
                      {
                        borderColor: theme?.colors.border.default,
                        backgroundColor: theme?.colors.background.surface,
                      },
                    ]}
                    testID={`appearance-menu-${appearance.id}`}
                  >
                    <TouchableOpacity
                      onPress={() => {
                        setMenuId(null);
                        void handleMove(appearance, -1);
                      }}
                      disabled={busy || index === 0}
                      accessibilityRole="button"
                      accessibilityLabel={t('bindings.moveUp')}
                      testID={`appearance-up-${appearance.id}`}
                      style={[
                        styles.menuRow,
                        { opacity: busy || index === 0 ? 0.4 : 1 },
                      ]}
                    >
                      <Icon
                        name="chevron-up"
                        size={20}
                        color={theme?.colors.text.secondary}
                      />
                      <ThemedText size={15}>{t('bindings.moveUp')}</ThemedText>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        setMenuId(null);
                        void handleMove(appearance, 1);
                      }}
                      disabled={
                        busy || index === visibleAppearances.length - 1
                      }
                      accessibilityRole="button"
                      accessibilityLabel={t('bindings.moveDown')}
                      testID={`appearance-down-${appearance.id}`}
                      style={[
                        styles.menuRow,
                        {
                          opacity:
                            busy || index === visibleAppearances.length - 1
                              ? 0.4
                              : 1,
                        },
                      ]}
                    >
                      <Icon
                        name="chevron-down"
                        size={20}
                        color={theme?.colors.text.secondary}
                      />
                      <ThemedText size={15}>{t('bindings.moveDown')}</ThemedText>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        setMenuId(null);
                        setSaveErrors([]);
                        setDraft(
                          editing
                            ? null
                            : { ...appearanceToDraft(appearance), gatingText: '' },
                        );
                      }}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={
                        editing ? t('bindings.collapse') : t('bindings.edit')
                      }
                      testID={`appearance-edit-${appearance.id}`}
                      style={styles.menuRow}
                    >
                      <Icon
                        name="pencil-outline"
                        size={20}
                        color={theme?.colors.text.secondary}
                      />
                      <ThemedText size={15}>
                        {editing ? t('bindings.collapse') : t('bindings.edit')}
                      </ThemedText>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        setMenuId(null);
                        handleRemove(appearance);
                      }}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={t('bindings.remove')}
                      testID={`appearance-remove-${appearance.id}`}
                      style={styles.menuRow}
                    >
                      <Icon
                        name="delete-outline"
                        size={20}
                        color={theme?.colors.status.error}
                      />
                      <ThemedText
                        size={15}
                        style={{ color: theme?.colors.status.error }}
                      >
                        {t('bindings.remove')}
                      </ThemedText>
                    </TouchableOpacity>
                  </View>
                ) : null}

                {editing && draft ? (
                  <BindingEditor
                    draft={draft}
                    doc={doc}
                    busy={busy}
                    extraErrors={saveErrors}
                    onChange={patchDraft}
                    onSave={() => {
                      void handleSave();
                    }}
                    onCancel={() => {
                      setDraft(null);
                      setSaveErrors([]);
                    }}
                  />
                ) : null}
              </ThemedCard>

              {showGarments ? (
                <View style={styles.garmentRow} testID="appearance-garments">
                  {garmentList.map(garment => {
                    const isOn = !garmentOffSet.has(garment.libraryItemId);
                    const label = shortGarmentName(
                      garment.name || garment.libraryItemId,
                    );
                    return (
                      <AvatarChip
                        key={garment.libraryItemId}
                        label={label}
                        selected={isOn}
                        showCheck={isOn}
                        checkTestID={
                          isOn
                            ? `appearance-garment-${garment.libraryItemId}-on`
                            : undefined
                        }
                        disabled={busy}
                        onPress={() => {
                          void handleToggleGarment(
                            appearance,
                            garment,
                            garmentList,
                          );
                        }}
                        accessibilityLabel={t(
                          isOn ? 'bindings.garmentOn' : 'bindings.garmentOff',
                          { name: label },
                        )}
                        testID={`appearance-garment-${garment.libraryItemId}`}
                      />
                    );
                  })}
                </View>
              ) : null}

              {appearance.isActive &&
              activeIs3D &&
              entityId &&
              activeAppearance?.id === appearance.id ? (
                <TouchableOpacity
                  onPress={() => {
                    hapticLightPress();
                    setRenderSheetOpen(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t('render.rowLabel')}
                  testID="character-appearances-open-render"
                  style={[
                    styles.renderRow,
                    {
                      borderColor: theme?.colors.border.default,
                      backgroundColor: theme?.colors.background.surface,
                    },
                  ]}
                >
                  <Icon
                    name="tune-variant"
                    size={20}
                    color={accent || theme?.colors.text.secondary}
                  />
                  <View style={styles.flex}>
                    <ThemedText size={15} weight="medium">
                      {t('render.rowLabel')}
                    </ThemedText>
                    <ThemedText
                      size={13}
                      style={{ color: theme?.colors.text.secondary }}
                    >
                      {t('render.rowHint')}
                    </ThemedText>
                  </View>
                  <Icon
                    name="chevron-right"
                    size={20}
                    color={theme?.colors.text.secondary}
                  />
                </TouchableOpacity>
              ) : null}
            </View>
          );
        })}

        {draft && draft.id === null ? (
          (() => {
            const draftOutfit = draftOutfitRowId
              ? outfitByRowId.get(draftOutfitRowId) ?? null
              : null;
            const draftItem = draftOutfit?.lookItem ??
              itemsById.get(draft.libraryItemId) ??
              null;
            const draftGarmentCount = draftOutfit?.garmentItems.length ?? 0;
            return (
          <ThemedCard elevated style={styles.card}>
            <View style={styles.bindingRow}>
              <AvatarThumb
                assetId={
                  draftOutfit
                    ? outfitPreviewAssetId(draftOutfit)
                    : libraryItemPreviewAssetId(draftItem)
                }
                size={64}
                radius={12}
              />
              <View style={styles.bindingBody}>
                <ThemedText size={16} weight="medium" numberOfLines={1}>
                  {draft.label || t('bindings.labelPlaceholder')}
                </ThemedText>
                <ThemedText
                  size={13}
                  numberOfLines={1}
                  style={{ color: theme?.colors.text.secondary }}
                >
                  {draftOutfit?.set.name ?? draftItem?.name ?? ''}
                </ThemedText>
                {draftGarmentCount > 0 ? (
                  <View
                    style={[
                      styles.pieceChip,
                      {
                        borderColor: theme?.colors.border.default,
                        backgroundColor: theme?.colors.background.surface,
                      },
                    ]}
                    testID="appearance-draft-garments"
                  >
                    <ThemedText
                      size={13}
                      style={{ color: theme?.colors.text.secondary }}
                    >
                      {draftGarmentCount === 1
                        ? t('bindings.piecesOne', { count: draftGarmentCount })
                        : t('bindings.piecesMany', { count: draftGarmentCount })}
                    </ThemedText>
                  </View>
                ) : null}
                {draftItem?.description ? (
                  <ThemedText
                    size={13}
                    style={{ color: theme?.colors.text.secondary }}
                    testID="appearance-draft-description"
                  >
                    {draftItem.description}
                  </ThemedText>
                ) : null}
              </View>
            </View>
            <BindingEditor
              draft={draft}
              doc={doc}
              busy={busy}
              extraErrors={saveErrors}
              onChange={patchDraft}
              onSave={() => {
                void handleSave();
              }}
              onCancel={() => {
                setDraft(null);
                setSaveErrors([]);
              }}
            />
          </ThemedCard>
            );
          })()
        ) : null}

        {backupsAvailable && cardBackups.length > 0 ? (
          <View
            style={[
              styles.backupSection,
              {
                borderColor: theme?.colors.border.default,
                backgroundColor: theme?.colors.background.surface,
              },
            ]}
            testID="avatar-card-backups"
          >
            <ThemedText size={16} weight="bold">
              {t('bindings.cardBackups.title')}
            </ThemedText>
            <ThemedText
              size={13}
              style={{ color: theme?.colors.text.secondary }}
            >
              {t('bindings.cardBackups.hint')}
            </ThemedText>
            {cardBackups.map(backup => (
              <View
                key={backup.id}
                style={styles.backupRow}
                testID={`avatar-card-backup-${backup.id}`}
              >
                <View style={styles.flex}>
                  <ThemedText size={15} weight="medium" numberOfLines={1}>
                    {backup.reason === 'set_update'
                      ? t('bindings.cardBackups.reasonSetUpdate')
                      : backup.reason === 'restore_point'
                        ? t('bindings.cardBackups.reasonRestorePoint')
                        : backup.reason || backup.id}
                  </ThemedText>
                  <ThemedText
                    size={13}
                    numberOfLines={1}
                    style={{ color: theme?.colors.text.secondary }}
                  >
                    {backup.createdAt}
                  </ThemedText>
                </View>
                <AvatarChip
                  label={t('bindings.cardBackups.download')}
                  disabled={backupBusyId !== null}
                  onPress={() => {
                    void handleDownloadBackup(backup);
                  }}
                  testID={`avatar-card-backup-download-${backup.id}`}
                />
                <AvatarChip
                  label={t('bindings.cardBackups.restore')}
                  disabled={backupBusyId !== null}
                  onPress={() => {
                    void handleRestoreBackup(backup);
                  }}
                  testID={`avatar-card-backup-restore-${backup.id}`}
                />
              </View>
            ))}
          </View>
        ) : null}
        </ScrollView>

        {activeIs3D && entityId && activeAppearance && activeAvatarKey !== '' ? (
          <AvatarRenderSheet
            visible={renderSheetOpen}
            authored={activeAuthoredRender}
            overrides={activeRenderOverrides}
            builtInStyle={previewBuiltInStyle}
            onChange={next => {
              avatarStageActions.setRenderOverrides(
                entityId,
                activeAvatarKey,
                next,
                activeAuthoredRender,
              );
            }}
            onReset={() => {
              avatarStageActions.setRenderOverrides(
                entityId,
                activeAvatarKey,
                null,
                activeAuthoredRender,
              );
            }}
            onDone={() => setRenderSheetOpen(false)}
            previewView={previewView}
            onPreviewViewChange={handlePreviewViewChange}
          />
        ) : null}
      </View>

      <AppearanceLibraryPicker
        visible={pickerOpen}
        items={visibleItems}
        outfits={visibleOutfits}
        useOutfits={useOutfits}
        boundItemIds={visibleAppearances.flatMap(appearance => [
          appearance.libraryItemId,
          ...(appearance.outfitRowId ? [appearance.outfitRowId] : []),
        ])}
        onSelect={handlePick}
        onSelectOutfit={handlePickOutfit}
        onClose={() => setPickerOpen(false)}
      />
    </View>
  );
};

function inputStyle(theme: Theme | null | undefined) {
  return {
    color: theme?.colors.text.primary,
    borderColor: theme?.colors.border.default,
    backgroundColor: theme?.colors.background.surface,
  };
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  body: { flex: 1 },
  previewStage: {
    marginHorizontal: 16,
    marginTop: 4,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  renderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  content: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
  headerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  card: { padding: 12, gap: 10 },
  bindingRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  thumb: { flexShrink: 0 },
  bindingBody: { flex: 1, minWidth: 0, gap: 4 },
  bindingName: { flexShrink: 1 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metaChips: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  activeBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pieceChip: {
    alignSelf: 'flex-start',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  nsfwBadge: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  toggleButton: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  moreButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  garmentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  overflowMenu: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingVertical: 4,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  editor: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 6,
  },
  editorActions: {
    gap: 8,
    marginTop: 4,
  },
  field: { gap: 4 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 48,
    fontSize: 15,
  },
  textArea: { height: 72, textAlignVertical: 'top', paddingTop: 8 },
  banner: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 10,
  },
  pickerOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
  },
  pickerPanel: {
    maxHeight: '78%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    gap: 8,
  },
  pickerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  closeButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerList: { maxHeight: 420 },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 72,
  },
  pickerRowText: { flex: 1, gap: 3 },
  pickerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  typeChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  backupSection: {
    marginTop: 8,
    padding: 12,
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
  },
  backupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    minHeight: 48,
  },
});

export default CharacterAppearancesScreen;
