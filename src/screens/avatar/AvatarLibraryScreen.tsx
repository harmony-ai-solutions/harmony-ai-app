/**
 * AvatarLibraryScreen — the GLOBAL avatar library (avatar feature 5-2; desktop
 * 4-2 parity).
 *
 * Every avatar lives here once; a character's appearances are a filtered view
 * over these rows (decision #1), which is why this screen owns importing and
 * deleting while the character editor only binds existing items.
 *
 * Phone ergonomics:
 *   - a two-column thumb grid with variant + provenance badges;
 *   - tap = detail sheet (manifest + assets + delete), never a mis-click delete;
 *   - import lives in a bottom sheet with a per-file kind selector, because the
 *     engine reads `kind_<field>` beside every multipart part;
 *   - a typed reject (422) prints the engine's codes VERBATIM next to their
 *     human strings, and says the file was kept — the engine stores rejected
 *     assets, it never silently drops them.
 *
 * Thumbnails render as `data:` URLs fetched through the loopback client
 * (`AvatarThumb`): RN's Fabric image loader drops `source.headers`, so a plain
 * authenticated URL would paint blank.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { pick } from '@react-native-documents/picker';

import { useAppTheme } from '../../contexts/ThemeContext';
import type { Theme } from '../../theme/types';
import { useAppAlert } from '../../contexts/AppAlertContext';
import { useToast } from '../../contexts/AppToastContext';
import { useBiometricLock } from '../../contexts/BiometricLockContext';
import { ScreenHeader } from '../../components/themed/ScreenHeader';
import { ThemedText } from '../../components/themed/ThemedText';
import { ThemedButton } from '../../components/themed/ThemedButton';
import { ThemedEmptyState } from '../../components/themed/ThemedEmptyState';
import { SheetModal } from '../../components/character-card/SheetModal';
import { AvatarThumb } from '../../components/avatar/AvatarThumb';
import { AvatarChip as Chip } from '../../components/avatar/AvatarChip';
import { WatermarkBadge } from '../../components/avatar/WatermarkBadge';
import { RiveManifestEditor } from '../../components/avatar/RiveManifestEditor';
import {
  avatarErrorMessage,
  failureReasonCodes,
  normalizeImportFailure,
  rejectCodeMessageKey,
} from '../../utils/avatarRejectCodes';
import type { ImportFailure } from '../../utils/avatarRejectCodes';
import {
  descriptionErrorKey,
  validateLibraryItemDescription,
} from '../../utils/avatarDescription';
import {
  assetIsWatermarked,
  importProvenance,
  isRiveFilename,
  isWatermarkedItem,
  resolveWatermarkGate,
  watermarkMarkersOf,
} from '../../utils/avatarRiveWatermark';
import { reconcileWatermarkProvenance, scanRiveWatermarkUris } from '../../services/avatar/riveImport';
import {
  AVATAR_VARIANTS,
  PROVENANCE_SOURCES,
  assetStateBadge,
  filterLibraryItems,
  libraryItemPreviewAssetId,
  manifestAssetCounts,
  provenanceRightsLine,
  provenanceRightsUrl,
  provenanceSourceOf,
} from '../../utils/avatarLibraryUtils';
import {
  applySetCardAction,
  avatarBundleErrorKey,
  bindSet,
  createLibraryItem,
  deleteLibraryItem,
  getLibraryManifest,
  getSet,
  importLibraryAssets,
  inspectBundle,
  installLibraryBundle,
  listLibrary,
  listSets,
  updateLibraryItem,
} from '../../services/avatar/avatarClient';
import type {
  AvatarLibraryItem,
  AvatarOutfit,
  AvatarSet,
  AvatarSetCardAction,
  AvatarSetDetail,
  AvatarUploadFile,
  AvatarVariant,
  BundleInspectResult,
  BundleInstallResult,
  BindSetResult,
  ResolvedManifest,
} from '../../services/avatar/avatarClient';
import { getAllCharacterProfiles } from '../../services/engine/repositories/characters';
import type { CharacterProfile } from '../../database/models';
import { hapticLightPress } from '../../utils/haptics';
import { createLogger } from '../../utils/logger';

const log = createLogger('[AvatarLibraryScreen]');

/** Asset kinds the import endpoint accepts (field `kind_<part>`). */
export const IMPORT_KIND_OPTIONS = [
  '',
  'still',
  'clip',
  'poster',
  'thumb',
  'model',
  'rive',
  'manifest',
] as const;

/** One picked file plus the per-file kind the user chose. */
interface PickedFile extends AvatarUploadFile {
  uri: string;
  type: string;
  kind: string;
}

/**
 * A doc-picker result narrowed to what the upload needs. A picked `.riv` is
 * auto-kinded `rive` (the engine only accepts `kind: rive` on a rive item,
 * anything else is `invalid_container`).
 */
function toPickedFile(doc: {
  uri: string;
  name?: string | null;
  type?: string | null;
}): PickedFile {
  const name = doc.name ?? doc.uri.split('/').pop() ?? 'file';
  return {
    uri: doc.uri,
    name,
    type: doc.type ?? '',
    kind: isRiveFilename(name) ? 'rive' : '',
  };
}

// ── Library grouping ──────────────────────────────────────────────────────

/** One set with the library looks shown inside it. */
export interface LibrarySetGroup {
  set: AvatarSet;
  detail: AvatarSetDetail | null;
  looks: AvatarLibraryItem[];
  outfits: AvatarOutfit[];
}

/**
 * Group library items by set: a set is listed once and the outfit designs that
 * belong to it are shown inside the set, never as separate top-level entries.
 * Stance looks, a body and garments are not entries of their own (items carry
 * `set_row_id` and `role`; the set's outfits name their stance looks).
 */
export function groupLibraryBySet(
  items: AvatarLibraryItem[],
  sets: AvatarSet[],
  details: AvatarSetDetail[] = [],
): { sets: LibrarySetGroup[]; loose: AvatarLibraryItem[] } {
  const detailById = new Map(details.map(detail => [detail.id, detail]));
  const setIds = new Set(sets.map(set => set.id));
  const groups: LibrarySetGroup[] = sets.map(set => {
    const detail = detailById.get(set.id) ?? null;
    const setItems = items.filter(item => item.setRowId === set.id);
    const outfits = detail?.outfits ?? [];
    const stanceOnly = new Set<string>();
    const defaultIds = new Set<string>();
    for (const outfit of outfits) {
      if (outfit.form === 'b') {
        if (outfit.bodyItemId && !outfit.garmentItemIds?.length) {
          defaultIds.add(outfit.bodyItemId);
        }
      } else if (outfit.lookItemId) {
        defaultIds.add(outfit.lookItemId);
      }
      for (const target of Object.values(outfit.stanceLooks ?? {})) {
        if (target && !defaultIds.has(target)) stanceOnly.add(target);
      }
    }
    const looks = setItems.filter(item => {
      const role = item.role ?? 'look';
      if (role !== 'look') return false;
      if (stanceOnly.has(item.id) && !defaultIds.has(item.id)) return false;
      return true;
    });
    return { set, detail, looks, outfits };
  });
  const loose = items.filter(
    item => !item.setRowId || !setIds.has(item.setRowId),
  );
  return { sets: groups, loose };
}

// ── Bundle summary / result sheets ────────────────────────────────────────

/** Human line for one warning/reject code (verbatim typed strings first). */
function bundleCodeText(
  code: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const messageKey = rejectCodeMessageKey(code);
  if (messageKey) return t(messageKey);
  return t('reject.generic', { code });
}

export interface BundleSummarySheetProps {
  summary: BundleInspectResult;
  busy?: boolean;
  onCancel: () => void;
  onInstall: () => void;
}

/**
 * Summary sheet shown BEFORE install (§11): set name, author, licence, card yes
 * or no, outfits with look counts, NSFW and disabled counts, worn first.
 */
export const BundleSummarySheet: React.FC<BundleSummarySheetProps> = ({
  summary,
  busy = false,
  onCancel,
  onInstall,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const wornFirst = summary.outfits.find(
    outfit => outfit.id === summary.wornFirst,
  );

  return (
    <View style={styles.sheetContent} testID="avatar-bundle-summary">
      <ThemedText size={16} weight="bold">
        {t('bundle.summary.title')}
      </ThemedText>

      <ThemedText size={15} weight="bold" testID="avatar-summary-name">
        {summary.set.name}
      </ThemedText>
      <View style={styles.summaryRow}>
        <ThemedText size={11} variant="muted">
          {t('bundle.summary.authorLabel')}
        </ThemedText>
        <ThemedText size={12} testID="avatar-summary-author">
          {summary.set.author || '—'}
        </ThemedText>
      </View>
      <View style={styles.summaryRow}>
        <ThemedText size={11} variant="muted">
          {t('bundle.summary.licenceLabel')}
        </ThemedText>
        <ThemedText size={12} testID="avatar-summary-licence">
          {summary.set.licence || '—'}
        </ThemedText>
      </View>
      <View style={styles.summaryRow}>
        <ThemedText size={11} variant="muted">
          {t('bundle.summary.cardLabel')}
        </ThemedText>
        <ThemedText size={12} testID="avatar-summary-card">
          {summary.characterCard
            ? t('bundle.summary.cardYes')
            : t('bundle.summary.cardNo')}
        </ThemedText>
      </View>

      <ThemedText size={11} variant="muted" weight="medium">
        {t('bundle.summary.outfits')}
      </ThemedText>
      {summary.outfits.map(outfit => (
        <View
          key={outfit.id}
          style={styles.outfitRow}
          testID={`avatar-summary-outfit-${outfit.id}`}
        >
          <ThemedText size={12} weight="medium">
            {outfit.label}
          </ThemedText>
          <ThemedText size={10} variant="muted">
            {t('bundle.summary.lookCount', { count: outfit.lookCount })}
            {' · '}
            {t('bundle.summary.stanceCount', { count: outfit.stanceCount })}
          </ThemedText>
          {outfit.nsfw ? (
            <ThemedText
              size={10}
              style={{ color: theme?.colors.status.warning }}
            >
              {t('bundle.summary.nsfw')}
            </ThemedText>
          ) : null}
          {outfit.disabled ? (
            <ThemedText size={10} variant="muted">
              {t('bundle.summary.disabled')}
            </ThemedText>
          ) : null}
        </View>
      ))}

      <ThemedText size={11} variant="muted" testID="avatar-summary-counts">
        {t('bundle.summary.counts', {
          looks: summary.counts.looks,
          outfits: summary.counts.outfits,
          nsfw: summary.counts.nsfw,
          disabled: summary.counts.disabled,
        })}
      </ThemedText>
      <ThemedText size={11} variant="muted" testID="avatar-summary-worn-first">
        {t('bundle.summary.wornFirst', {
          outfit: wornFirst?.label ?? summary.wornFirst ?? '—',
        })}
      </ThemedText>

      <View style={styles.sheetActions}>
        <ThemedButton
          label={t('import.cancel')}
          variant="ghost"
          onPress={onCancel}
          disabled={busy}
          testID="avatar-bundle-summary-cancel"
        />
        <ThemedButton
          label={busy ? t('import.submitting') : t('bundle.summary.install')}
          onPress={onInstall}
          disabled={busy}
          testID="avatar-bundle-summary-install"
        />
      </View>
    </View>
  );
};

export interface BundleResultSheetProps {
  result: BundleInstallResult;
  onClose: () => void;
  /** Called after bind-set succeeds so a parent can refresh its list. */
  onBound?: (bindResult: BindSetResult, profileId: string) => void;
}

/**
 * Result sheet AFTER install (§11): bound or unbound, the worn outfit, the
 * warnings; the changed-card options; and binding for a set without a card.
 */
export const BundleResultSheet: React.FC<BundleResultSheetProps> = ({
  result: initialResult,
  onClose,
  onBound,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const [result, setResult] = React.useState(initialResult);
  const [cardBusy, setCardBusy] = React.useState(false);
  const [cardDone, setCardDone] = React.useState<AvatarSetCardAction | null>(
    null,
  );
  const [cardError, setCardError] = React.useState('');
  const [bindOpen, setBindOpen] = React.useState(false);
  const [profiles, setProfiles] = React.useState<CharacterProfile[]>([]);
  const [profilesLoading, setProfilesLoading] = React.useState(false);
  const [bindBusy, setBindBusy] = React.useState(false);
  const [bindError, setBindError] = React.useState('');

  React.useEffect(() => {
    setResult(initialResult);
    setCardDone(null);
    setCardError('');
    setBindError('');
  }, [initialResult]);

  const bound =
    result.outfits.length > 0 && result.outfits.every(outfit => outfit.bound);
  const wornOutfit = result.outfits.find(outfit => outfit.worn) ?? null;
  const changedCard = result.characterCard.status === 'changed';
  const warningColor = theme?.colors.status.warning ?? '#f59e0b';
  const errorColor = theme?.colors.status.error ?? '#ef4444';

  const chooseCardAction = useCallback(
    async (action: AvatarSetCardAction) => {
      if (cardBusy) return;
      if (typeof applySetCardAction !== 'function') {
        setCardError(t('bundle.errors.card_action_failed'));
        return;
      }
      setCardBusy(true);
      setCardError('');
      try {
        await applySetCardAction(result.set.rowId, action);
        setCardDone(action);
      } catch (error) {
        setCardError(
          avatarBundleErrorKey(error)
            ? t(avatarBundleErrorKey(error) as string)
            : avatarErrorMessage(error),
        );
      } finally {
        setCardBusy(false);
      }
    },
    [cardBusy, result.set.rowId, t],
  );

  const openBind = useCallback(async () => {
    setBindOpen(true);
    setBindError('');
    setProfilesLoading(true);
    try {
      const loaded =
        typeof getAllCharacterProfiles === 'function'
          ? await getAllCharacterProfiles()
          : [];
      setProfiles(Array.isArray(loaded) ? loaded : []);
    } catch (error) {
      setBindError(avatarErrorMessage(error));
    } finally {
      setProfilesLoading(false);
    }
  }, []);

  const bindToProfile = useCallback(
    async (profile: CharacterProfile) => {
      if (bindBusy) return;
      if (typeof bindSet !== 'function') {
        setBindError(t('bundle.errors.nsfw_gate_missing'));
        return;
      }
      setBindBusy(true);
      setBindError('');
      try {
        const boundResult = await bindSet(profile.id, result.set.rowId);
        const byRow = new Map(
          boundResult.outfits.map(outfit => [outfit.rowId, outfit]),
        );
        setResult(current => ({
          ...current,
          characterCard: {
            ...current.characterCard,
            status:
              current.characterCard.status === 'none'
                ? 'none'
                : current.characterCard.status,
          },
          outfits: current.outfits.map(outfit => {
            const match = byRow.get(outfit.rowId);
            return match
              ? {
                  ...outfit,
                  appearanceId: match.appearanceId,
                  bound: true,
                  worn: match.worn,
                }
              : outfit;
          }),
        }));
        setBindOpen(false);
        onBound?.(boundResult, profile.id);
      } catch (error) {
        const key = avatarBundleErrorKey(error);
        setBindError(key ? t(key) : avatarErrorMessage(error));
      } finally {
        setBindBusy(false);
      }
    },
    [bindBusy, onBound, result.set.rowId, t],
  );

  return (
    <View style={styles.sheetContent} testID="avatar-bundle-result">
      <ThemedText size={16} weight="bold">
        {t('bundle.result.title')}
      </ThemedText>
      <ThemedText size={15} weight="bold">
        {result.set.name}
      </ThemedText>

      <ThemedText
        size={12}
        weight="medium"
        testID="avatar-result-bound"
        style={{
          color: bound
            ? theme?.colors.status.success ?? '#22c55e'
            : warningColor,
        }}
      >
        {bound ? t('bundle.result.bound') : t('bundle.result.unbound')}
      </ThemedText>

      <ThemedText size={11} variant="muted" testID="avatar-result-worn">
        {t('bundle.result.worn', {
          outfit: wornOutfit?.label ?? '—',
        })}
      </ThemedText>

      {result.warnings.map(code => (
        <View
          key={code}
          style={[
            styles.banner,
            { borderColor: warningColor + '66', backgroundColor: warningColor + '14' },
          ]}
          testID={`avatar-result-warning-${code}`}
        >
          <ThemedText size={11} weight="medium" style={{ color: warningColor }}>
            {bundleCodeText(code, t)}
          </ThemedText>
        </View>
      ))}

      {changedCard ? (
        <View
          style={[
            styles.banner,
            { borderColor: warningColor + '66', backgroundColor: warningColor + '14' },
          ]}
          testID="avatar-card-options"
        >
          <ThemedText size={12} weight="medium" style={{ color: warningColor }}>
            {t('bundle.cardChanged.title')}
          </ThemedText>
          <ThemedText size={11} variant="muted">
            {t('bundle.cardChanged.body')}
          </ThemedText>
          <ThemedButton
            label={t('bundle.cardChanged.overwrite')}
            variant="outline"
            onPress={() => {
              void chooseCardAction('overwrite');
            }}
            disabled={cardBusy || cardDone !== null}
            testID="avatar-card-option-overwrite"
          />
          <ThemedButton
            label={t('bundle.cardChanged.copy')}
            variant="outline"
            onPress={() => {
              void chooseCardAction('copy');
            }}
            disabled={cardBusy || cardDone !== null}
            testID="avatar-card-option-copy"
          />
          {cardDone ? (
            <ThemedText
              size={11}
              style={{ color: theme?.colors.status.success ?? '#22c55e' }}
              testID="avatar-card-action-done"
            >
              {cardDone === 'overwrite'
                ? t('bundle.cardChanged.overwriteDone')
                : t('bundle.cardChanged.copyDone')}
            </ThemedText>
          ) : null}
          {cardError ? (
            <ThemedText size={11} style={{ color: errorColor }}>
              {cardError}
            </ThemedText>
          ) : null}
        </View>
      ) : null}

      {!bound ? (
        <View style={styles.banner} testID="avatar-bundle-bind">
          <ThemedButton
            label={t('bundle.result.bindChoose')}
            variant="secondary"
            onPress={() => {
              void openBind();
            }}
            disabled={bindBusy}
            testID="avatar-bundle-bind-choose"
          />
          {bindError ? (
            <ThemedText
              size={11}
              style={{ color: errorColor }}
              testID="avatar-bundle-bind-error"
            >
              {bindError}
            </ThemedText>
          ) : null}
          {bindOpen ? (
            <View testID="avatar-bundle-bind-profiles">
              {profilesLoading ? (
                <ActivityIndicator size="small" />
              ) : profiles.length === 0 ? (
                <ThemedText size={11} variant="muted">
                  {t('bundle.result.noCharacters')}
                </ThemedText>
              ) : (
                profiles.map(profile => (
                  <TouchableOpacity
                    key={profile.id}
                    onPress={() => {
                      void bindToProfile(profile);
                    }}
                    disabled={bindBusy}
                    accessibilityRole="button"
                    style={styles.outfitRow}
                    testID={`avatar-bundle-bind-profile-${profile.id}`}
                  >
                    <ThemedText size={12} weight="medium">
                      {profile.name}
                    </ThemedText>
                  </TouchableOpacity>
                ))
              )}
            </View>
          ) : null}
        </View>
      ) : null}

      <ThemedText size={11} variant="muted" testID="avatar-result-already">
        {result.alreadyInstalled
          ? t('import.alreadyInstalled')
          : t('bundle.result.installed')}
      </ThemedText>

      <View style={styles.sheetActions}>
        <ThemedButton
          label={t('library.detail.close')}
          onPress={onClose}
          testID="avatar-bundle-result-close"
        />
      </View>
    </View>
  );
};

// ── Reject banner (exported for tests) ────────────────────────────────────

export interface ImportFailureBannerProps {
  failure: ImportFailure;
  /** The engine created the item before rejecting a file (offer "open item"). */
  itemId: string | null;
  onOpenItem?: (itemId: string) => void;
}

/**
 * The typed-reject banner. Codes are printed verbatim (the contract), each with
 * its human string from `avatar:reject.codes.*`; per-file outcomes stay visible
 * and a mixed import says so.
 */
export const ImportFailureBanner: React.FC<ImportFailureBannerProps> = ({
  failure,
  itemId,
  onOpenItem,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const codes = failureReasonCodes(failure);
  const errorColor = theme?.colors.status.error ?? '#ef4444';

  return (
    <View
      style={[
        styles.banner,
        { borderColor: errorColor + '66', backgroundColor: errorColor + '14' },
      ]}
      testID="avatar-import-failure"
    >
      <ThemedText size={13} weight="medium" style={{ color: errorColor }}>
        {failure.typed ? t('import.failedTitle') : t('import.failedGeneric')}
      </ThemedText>
      {failure.reason ? (
        <ThemedText size={11} variant="muted">
          {failure.reason}
        </ThemedText>
      ) : null}

      {codes.length > 0 ? (
        <View style={styles.bannerCodes} testID="avatar-import-codes">
          {codes.map(code => (
            <View key={code} style={styles.bannerCodeRow}>
              <ThemedText size={11} weight="medium" style={styles.codeText}>
                {code}
              </ThemedText>
              {rejectCodeMessageKey(code) ? (
                <ThemedText
                  size={11}
                  variant="muted"
                  style={styles.bannerCodeText}
                >
                  {t(rejectCodeMessageKey(code) as string)}
                </ThemedText>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {failure.results.length > 0 ? (
        <View style={styles.bannerFiles}>
          {failure.results.map((result, index) => (
            <View
              key={`${result.filename}-${index}`}
              style={styles.bannerFileRow}
            >
              <ThemedText
                size={11}
                numberOfLines={1}
                style={styles.bannerFileName}
              >
                {result.filename || `#${index + 1}`}
              </ThemedText>
              {result.reasons.map(code => (
                <ThemedText key={code} size={11} style={styles.codeText}>
                  {code}
                </ThemedText>
              ))}
              {result.usable ? (
                <ThemedText size={11} variant="muted">
                  {t('library.detail.usable')}
                </ThemedText>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {failure.fileKept ? (
        <ThemedText size={11} variant="muted">
          {t('import.keptFile')}
        </ThemedText>
      ) : null}
      {itemId ? (
        <ThemedText size={11} variant="muted">
          {t('import.itemCreated')}
        </ThemedText>
      ) : null}
      {itemId && onOpenItem ? (
        <ThemedButton
          label={t('import.openItem')}
          variant="outline"
          onPress={() => onOpenItem(itemId)}
          testID="avatar-import-open-item"
        />
      ) : null}
    </View>
  );
};

// ── Chips ─────────────────────────────────────────────────────────────────
// (shared AvatarChip — imported above as `Chip`)

// ── Library tile ──────────────────────────────────────────────────────────

interface LibraryCardProps {
  item: AvatarLibraryItem;
  onOpen: (itemId: string) => void;
}

const LibraryCard: React.FC<LibraryCardProps> = ({ item, onOpen }) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const source = provenanceSourceOf(item);
  const rights = provenanceRightsLine(item);
  const accent = theme?.colors.accent.primary ?? '#b84fd0';
  const watermarked = isWatermarkedItem(item);

  return (
    <TouchableOpacity
      style={[
        styles.card,
        { borderColor: theme?.colors.border.default + '55' },
      ]}
      onPress={() => {
        hapticLightPress();
        onOpen(item.id);
      }}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={item.name}
      testID={`avatar-library-item-${item.id}`}
    >
      <AvatarThumb
        assetId={libraryItemPreviewAssetId(item)}
        size={132}
        radius={12}
        style={styles.cardArt}
        testID={`avatar-library-art-${item.id}`}
      />
      <View style={styles.cardBadges}>
        <View style={[styles.badge, { backgroundColor: 'rgba(0,0,0,0.55)' }]}>
          <ThemedText size={9} weight="medium">
            {t(`library.variant.${item.variant}`, {
              defaultValue: item.variant,
            })}
          </ThemedText>
        </View>
        <View
          style={[
            styles.badge,
            {
              backgroundColor:
                source === 'marketplace' ? accent + 'CC' : 'rgba(0,0,0,0.55)',
            },
          ]}
        >
          <ThemedText size={9} weight="medium">
            {t(`library.source.${source}`)}
          </ThemedText>
        </View>
        {watermarked ? (
          <WatermarkBadge
            variant="inline"
            testID={`avatar-library-watermark-${item.id}`}
          />
        ) : null}
      </View>
      <ThemedText
        size={12}
        weight="medium"
        numberOfLines={1}
        style={styles.cardName}
      >
        {item.name}
      </ThemedText>
      <ThemedText size={10} variant="muted" numberOfLines={1}>
        {rights ||
          t(`library.variant.${item.variant}`, { defaultValue: item.variant })}
      </ThemedText>
    </TouchableOpacity>
  );
};

// ── Import sheet ──────────────────────────────────────────────────────────

interface AvatarImportSheetProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
  onOpenItem: (itemId: string) => void;
}

/**
 * Import sheet: files (create item → multipart each file) or a `.sba` bundle.
 * A rejected file is never dropped — the engine stores it unusable and the
 * banner says so.
 */
export const AvatarImportSheet: React.FC<AvatarImportSheetProps> = ({
  open,
  onClose,
  onImported,
  onOpenItem,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const { withExternalFlow } = useBiometricLock();

  const [mode, setMode] = useState<'files' | 'bundle'>('files');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [variant, setVariant] = useState<string>('sheet');
  const [author, setAuthor] = useState('');
  const [licence, setLicence] = useState('');
  const [rightsUrl, setRightsUrl] = useState('');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [bundle, setBundle] = useState<PickedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const [failure, setFailure] = useState<ImportFailure | null>(null);
  const [createdItemId, setCreatedItemId] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [summary, setSummary] = useState<BundleInspectResult | null>(null);
  const [result, setResult] = useState<BundleInstallResult | null>(null);
  const [, setBundleBusy] = useState(false);
  /** Pre-submit `.riv` watermark scan (phase 6-2). */
  const [scan, setScan] = useState<{
    status: 'idle' | 'scanning' | 'done' | 'unreadable';
    markers: string[];
  }>({ status: 'idle', markers: [] });
  const [watermarkOverride, setWatermarkOverride] = useState(false);

  const reset = useCallback(() => {
    setName('');
    setDescription('');
    setVariant('sheet');
    setAuthor('');
    setLicence('');
    setRightsUrl('');
    setFiles([]);
    setBundle(null);
    setBusy(false);
    setLocalError('');
    setFailure(null);
    setCreatedItemId(null);
    setDone(null);
    setSummary(null);
    setResult(null);
    setBundleBusy(false);
    setScan({ status: 'idle', markers: [] });
    setWatermarkOverride(false);
  }, []);

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const pickFiles = async () => {
    setLocalError('');
    try {
      // The system picker backgrounds the app: run it as an external flow so
      // the app-lock is suspended for the round-trip (CharactersScreen parity).
      const docs = await withExternalFlow(() =>
        pick({ allowMultiSelection: true }),
      );
      const picked = docs.map(toPickedFile);
      // The engine only accepts `kind: rive` on a rive item (anything else is
      // `invalid_container`), so a picked `.riv` switches the variant for the
      // user instead of letting them import into a sheet item by mistake.
      if (picked.some(file => isRiveFilename(file.name))) setVariant('rive');
      if (picked.length > 0) setFiles(current => [...current, ...picked]);
    } catch {
      // User cancelled — silent.
    }
  };

  const pickBundle = async () => {
    setLocalError('');
    try {
      const docs = await withExternalFlow(() =>
        pick({ allowMultiSelection: false }),
      );
      const picked = docs.map(toPickedFile)[0];
      if (!picked) return;
      if (!/\.sba$/i.test(picked.name)) {
        setLocalError(t('import.needBundle'));
        return;
      }
      setBundle(picked);
    } catch {
      // User cancelled — silent.
    }
  };

  const riveEntries = useMemo(
    () =>
      files.filter(
        entry => isRiveFilename(entry.name) || entry.kind === 'rive',
      ),
    [files],
  );

  /**
   * Scan every selected `.riv` before submit. A new file list invalidates the
   * previous override on purpose: consent is per selection, never sticky.
   */
  useEffect(() => {
    let active = true;
    setWatermarkOverride(false);
    if (mode !== 'files' || riveEntries.length === 0) {
      setScan({ status: 'idle', markers: [] });
      return () => {
        active = false;
      };
    }
    setScan({ status: 'scanning', markers: [] });
    (async () => {
      const scanResult = await scanRiveWatermarkUris(
        riveEntries.map(entry => ({ uri: entry.uri, name: entry.name })),
      );
      if (!active) return;
      setScan({ status: scanResult.status, markers: scanResult.markers });
    })();
    return () => {
      active = false;
    };
  }, [mode, riveEntries]);

  const watermarkGate = useMemo(
    () =>
      resolveWatermarkGate({
        hasRiveFile: riveEntries.length > 0,
        watermarked: scan.markers.length > 0,
        scanning: scan.status === 'scanning',
        scanFailed: scan.status === 'unreadable',
        override: watermarkOverride,
      }),
    [riveEntries.length, scan.markers.length, scan.status, watermarkOverride],
  );

  const submitFiles = async () => {
    if (name.trim() === '') {
      setLocalError(t('import.needName'));
      return;
    }
    const descriptionCheck = validateLibraryItemDescription(description);
    if (!descriptionCheck.ok) {
      setLocalError(
        t(descriptionErrorKey(descriptionCheck.error) ?? 'description.errorInvalidUtf8'),
      );
      return;
    }
    if (files.length === 0) {
      setLocalError(t('import.needFiles'));
      return;
    }
    if (!watermarkGate.canSubmit) {
      setLocalError(
        watermarkGate.reason === 'unreadable'
          ? t('import.watermark.unreadableBlocked')
          : t('import.watermark.blocked'),
      );
      return;
    }
    setBusy(true);
    setLocalError('');
    setFailure(null);
    let created: AvatarLibraryItem | null = null;
    try {
      // Only reachable through the explicit override (the gate blocks
      // otherwise); persisting the flag is what makes the badge survive every
      // later list read.
      const provenance = importProvenance(
        { author, licence, rightsUrl },
        scan.markers.length > 0,
      );
      created = await createLibraryItem({
        name: name.trim(),
        description: descriptionCheck.normalized,
        variant: variant as AvatarVariant,
        provenance,
      });
      setCreatedItemId(created.id);
      await importLibraryAssets(created.id, files);
      // The engine is authoritative: if its gate flagged the rig, the badge
      // must show even when the local pre-scan missed it (best effort).
      await reconcileWatermarkProvenance(
        created.id,
        created.provenance ?? provenance,
        { getManifest: getLibraryManifest, updateItem: updateLibraryItem },
      );
      setDone(
        scan.markers.length > 0
          ? t('import.done', { name: name.trim() }) +
              ` · ${t('import.watermark.imported')}`
          : t('import.done', { name: name.trim() }),
      );
      onImported();
    } catch (error) {
      log.warn('avatar import failed:', String(error));
      setFailure(normalizeImportFailure(error));
      if (created) {
        setCreatedItemId(created.id);
        onImported();
      }
    } finally {
      setBusy(false);
    }
  };

  const inspectSelectedBundle = async () => {
    if (!bundle) {
      setLocalError(t('import.needBundle'));
      return;
    }
    if (typeof inspectBundle !== 'function') {
      await submitBundle();
      return;
    }
    setBusy(true);
    setLocalError('');
    setFailure(null);
    try {
      const inspected = await inspectBundle(bundle);
      setSummary(inspected);
    } catch (error) {
      log.warn('avatar bundle inspect failed:', String(error));
      setFailure(normalizeImportFailure(error));
    } finally {
      setBusy(false);
    }
  };

  const submitBundle = async () => {
    if (!bundle) {
      setLocalError(t('import.needBundle'));
      return;
    }
    setBusy(true);
    setBundleBusy(true);
    setLocalError('');
    setFailure(null);
    try {
      const installed = await installLibraryBundle(bundle, { source: 'import' });
      // A `.sba` can carry a watermarked rig too; mirror the engine's asset
      // flag into provenance so the badge survives every list read.
      for (const look of installed.looks) {
        if (!look.libraryItemId) continue;
        try {
          await reconcileWatermarkProvenance(
            look.libraryItemId,
            undefined,
            { getManifest: getLibraryManifest, updateItem: updateLibraryItem },
          );
        } catch {
          // best effort; the badge is derived from the engine manifest too
        }
      }
      setSummary(null);
      setResult(installed);
      setDone(
        installed.alreadyInstalled
          ? t('import.alreadyInstalled')
          : t('import.bundleDone'),
      );
      onImported();
    } catch (error) {
      log.warn('avatar bundle install failed:', String(error));
      setFailure(normalizeImportFailure(error));
    } finally {
      setBusy(false);
      setBundleBusy(false);
    }
  };

  const submit = () => {
    if (busy) return;
    if (mode === 'files') void submitFiles();
    else if (summary || result) return;
    else void inspectSelectedBundle();
  };

  const updateKind = (uri: string, kind: string) => {
    setFiles(current =>
      current.map(item => (item.uri === uri ? { ...item, kind } : item)),
    );
  };

  return (
    <SheetModal open={open} onClose={onClose} testID="avatar-import-sheet">
      {summary ? (
        <BundleSummarySheet
          summary={summary}
          busy={busy}
          onCancel={() => setSummary(null)}
          onInstall={() => {
            void submitBundle();
          }}
        />
      ) : result ? (
        <BundleResultSheet
          result={result}
          onClose={() => {
            setResult(null);
            onClose();
          }}
        />
      ) : (
      <ScrollView
        contentContainerStyle={styles.sheetContent}
        keyboardShouldPersistTaps="handled"
      >
        <ThemedText size={16} weight="bold">
          {t('import.title')}
        </ThemedText>

        <View style={styles.chipRow}>
          <Chip
            label={t('import.tabFiles')}
            selected={mode === 'files'}
            disabled={busy}
            onPress={() => {
              setMode('files');
              setFailure(null);
              setDone(null);
            }}
            testID="avatar-import-mode-files"
          />
          <Chip
            label={t('import.tabBundle')}
            selected={mode === 'bundle'}
            disabled={busy}
            onPress={() => {
              setMode('bundle');
              setFailure(null);
              setDone(null);
            }}
            testID="avatar-import-mode-bundle"
          />
        </View>

        {mode === 'files' ? (
          <>
            <FieldLabel label={t('import.name')} />
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder={t('import.namePlaceholder')}
              placeholderTextColor={theme?.colors.text.muted}
              editable={!busy}
              style={[styles.input, inputStyle(theme)]}
              testID="avatar-import-name"
            />

            <FieldLabel label={t('description.label')} />
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder={t('description.placeholder')}
              placeholderTextColor={theme?.colors.text.muted}
              editable={!busy}
              style={[styles.input, inputStyle(theme)]}
              testID="avatar-import-description"
            />
            <ThemedText
              size={10}
              variant="muted"
              testID="avatar-import-description-hint"
            >
              {t('description.hint')}
            </ThemedText>

            <FieldLabel label={t('import.variant')} />
            <View style={styles.chipRow}>
              {AVATAR_VARIANTS.map(id => (
                <Chip
                  key={id}
                  label={t(`library.variant.${id}`)}
                  selected={variant === id}
                  disabled={busy}
                  onPress={() => setVariant(id)}
                  testID={`avatar-import-variant-${id}`}
                />
              ))}
            </View>

            <FieldLabel label={t('import.author')} />
            <TextInput
              value={author}
              onChangeText={setAuthor}
              editable={!busy}
              style={[styles.input, inputStyle(theme)]}
              placeholderTextColor={theme?.colors.text.muted}
            />
            <FieldLabel label={t('import.licence')} />
            <TextInput
              value={licence}
              onChangeText={setLicence}
              editable={!busy}
              style={[styles.input, inputStyle(theme)]}
              placeholderTextColor={theme?.colors.text.muted}
            />
            <FieldLabel label={t('import.rightsUrl')} />
            <TextInput
              value={rightsUrl}
              onChangeText={setRightsUrl}
              editable={!busy}
              autoCapitalize="none"
              style={[styles.input, inputStyle(theme)]}
              placeholderTextColor={theme?.colors.text.muted}
            />

            <ThemedButton
              label={t('import.addFiles')}
              variant="secondary"
              icon="paperclip"
              onPress={() => {
                void pickFiles();
              }}
              disabled={busy}
              testID="avatar-import-pick-files"
            />
            <ThemedText size={10} variant="muted">
              {t('import.filesHint')}
            </ThemedText>

            {files.map((file, index) => (
              <View
                key={`${file.uri}-${index}`}
                style={[
                  styles.fileRow,
                  { borderColor: theme?.colors.border.default + '55' },
                ]}
              >
                <View style={styles.fileRowHead}>
                  <ThemedText
                    size={11}
                    numberOfLines={1}
                    style={styles.fileName}
                  >
                    {file.name}
                  </ThemedText>
                  <TouchableOpacity
                    onPress={() =>
                      setFiles(current =>
                        current.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={t('import.removeFile', {
                      name: file.name,
                    })}
                    testID={`avatar-import-remove-${index}`}
                  >
                    <Icon
                      name="close"
                      size={16}
                      color={theme?.colors.text.muted}
                    />
                  </TouchableOpacity>
                </View>
                <View style={styles.chipRow}>
                  <ThemedText size={10} variant="muted">
                    {t('import.kind')}
                  </ThemedText>
                  {IMPORT_KIND_OPTIONS.map(kind => (
                    <Chip
                      key={kind || 'auto'}
                      label={
                        kind
                          ? t(`import.kindOptions.${kind}`)
                          : t('import.kindAuto')
                      }
                      selected={file.kind === kind}
                      disabled={busy}
                      onPress={() => updateKind(file.uri, kind)}
                      testID={`avatar-import-kind-${index}-${kind || 'auto'}`}
                    />
                  ))}
                </View>
              </View>
            ))}

            {scan.status === 'scanning' ? (
              <ThemedText
                size={10}
                variant="muted"
                testID="avatar-import-watermark-scanning"
              >
                {t('import.watermark.scanning')}
              </ThemedText>
            ) : null}

            {watermarkGate.showPanel && done === null ? (
              <View
                style={[
                  styles.banner,
                  {
                    borderColor:
                      (theme?.colors.status.error ?? '#ef4444') + '66',
                    backgroundColor:
                      (theme?.colors.status.error ?? '#ef4444') + '14',
                  },
                ]}
                testID="avatar-import-watermark-panel"
              >
                <ThemedText
                  size={12}
                  weight="medium"
                  style={{ color: theme?.colors.status.error }}
                >
                  {scan.status === 'unreadable'
                    ? t('import.watermark.unreadableTitle')
                    : t('import.watermark.title')}
                </ThemedText>
                <ThemedText size={10} variant="muted">
                  {scan.status === 'unreadable'
                    ? t('import.watermark.unreadableBody')
                    : t('import.watermark.body')}
                </ThemedText>
                {scan.status !== 'unreadable' ? (
                  <>
                    <ThemedText size={10} style={styles.codeText}>
                      watermark_detected
                    </ThemedText>
                    <ThemedText size={10} variant="muted">
                      {t('reject.codes.watermark_detected')}
                    </ThemedText>
                    {scan.markers.length > 0 ? (
                      <ThemedText size={10} variant="muted">
                        {t('import.watermark.markers', {
                          markers: scan.markers.join(', '),
                        })}
                      </ThemedText>
                    ) : null}
                    <TouchableOpacity
                      onPress={() =>
                        setWatermarkOverride(current => !current)
                      }
                      disabled={busy}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: watermarkOverride }}
                      style={styles.overrideRow}
                      testID="avatar-import-watermark-override"
                    >
                      <Icon
                        name={
                          watermarkOverride
                            ? 'checkbox-marked'
                            : 'checkbox-blank-outline'
                        }
                        size={18}
                        color={
                          watermarkOverride
                            ? theme?.colors.status.error
                            : theme?.colors.text.muted
                        }
                      />
                      <ThemedText size={11} style={styles.flex}>
                        {t('import.watermark.override')}
                      </ThemedText>
                    </TouchableOpacity>
                    {watermarkOverride ? (
                      <ThemedText size={9} variant="muted">
                        {t('import.watermark.overrideHint')}
                      </ThemedText>
                    ) : null}
                  </>
                ) : null}
              </View>
            ) : null}
          </>
        ) : (
          <>
            <ThemedButton
              label={bundle ? bundle.name : t('import.bundleFile')}
              variant="secondary"
              icon="package-variant-closed"
              onPress={() => {
                void pickBundle();
              }}
              disabled={busy}
              testID="avatar-import-pick-bundle"
            />
            <ThemedText size={10} variant="muted">
              {t('import.bundleHint')}
            </ThemedText>
          </>
        )}

        {localError ? (
          <ThemedText size={11} style={{ color: theme?.colors.status.error }}>
            {localError}
          </ThemedText>
        ) : null}

        {failure ? (
          <ImportFailureBanner
            failure={failure}
            itemId={createdItemId}
            onOpenItem={onOpenItem}
          />
        ) : null}

        {done ? (
          <View
            style={[
              styles.banner,
              {
                borderColor: (theme?.colors.status.success ?? '#22c55e') + '66',
                backgroundColor:
                  (theme?.colors.status.success ?? '#22c55e') + '14',
              },
            ]}
            testID="avatar-import-success"
          >
            <ThemedText size={12} weight="medium">
              {done}
            </ThemedText>
          </View>
        ) : null}

        <View style={styles.sheetActions}>
          <ThemedButton
            label={t('import.cancel')}
            variant="ghost"
            onPress={onClose}
            disabled={busy}
            testID="avatar-import-cancel"
          />
          <ThemedButton
            label={busy ? t('import.submitting') : t('import.submit')}
            onPress={submit}
            disabled={
              busy ||
              done !== null ||
              (mode === 'files' && !watermarkGate.canSubmit)
            }
            testID="avatar-import-submit"
          />
        </View>
      </ScrollView>
      )}
    </SheetModal>
  );
};

// ── Detail sheet ──────────────────────────────────────────────────────────

interface AvatarDetailSheetProps {
  item: AvatarLibraryItem | null;
  onClose: () => void;
  onDelete: (item: AvatarLibraryItem) => void;
  /** Called after a description edit saves so the parent list stays in sync. */
  onUpdated?: (item: AvatarLibraryItem) => void;
}

export const AvatarDetailSheet: React.FC<AvatarDetailSheetProps> = ({
  item,
  onClose,
  onDelete,
  onUpdated,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const [manifest, setManifest] = useState<ResolvedManifest | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [editingDescription, setEditingDescription] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [descriptionError, setDescriptionError] = useState('');
  const [savingDescription, setSavingDescription] = useState(false);
  const [descriptionSaved, setDescriptionSaved] = useState(false);

  const itemId = item?.id ?? null;

  useEffect(() => {
    setEditingDescription(false);
    setDescriptionDraft(item?.description ?? '');
    setDescriptionError('');
    setDescriptionSaved(false);
    setSavingDescription(false);
  }, [itemId, item?.description]);

  const saveDescription = useCallback(async () => {
    if (!itemId || savingDescription) return;
    const check = validateLibraryItemDescription(descriptionDraft);
    if (!check.ok) {
      setDescriptionError(
        t(descriptionErrorKey(check.error) ?? 'description.errorInvalidUtf8'),
      );
      return;
    }
    setSavingDescription(true);
    setDescriptionError('');
    try {
      const updated = await updateLibraryItem(itemId, {
        description: check.normalized,
      });
      setEditingDescription(false);
      setDescriptionSaved(true);
      onUpdated?.(updated);
    } catch (err) {
      setDescriptionError(
        t('library.detail.descriptionSaveFailed', {
          message: avatarErrorMessage(err),
        }),
      );
    } finally {
      setSavingDescription(false);
    }
  }, [itemId, descriptionDraft, savingDescription, t, onUpdated]);

  const loadManifest = useCallback(async () => {
    if (!itemId) {
      setManifest(null);
      setError('');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      setManifest(await getLibraryManifest(itemId));
    } catch (err) {
      setError(avatarErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [itemId]);

  useEffect(() => {
    void loadManifest();
  }, [loadManifest]);

  const counts = useMemo(() => manifestAssetCounts(manifest), [manifest]);
  const manifestJson = useMemo(() => {
    if (!manifest) return '';
    try {
      return JSON.stringify(manifest.manifest ?? manifest, null, 2);
    } catch {
      return '';
    }
  }, [manifest]);
  const watermarked = useMemo(
    () => isWatermarkedItem(item) || isWatermarkedItem(manifest),
    [item, manifest],
  );
  const watermarkMarkers = useMemo(
    () => watermarkMarkersOf(manifest as { assets?: unknown[] } | null),
    [manifest],
  );

  if (!item) return null;

  const source = provenanceSourceOf(item);
  const rights = provenanceRightsLine(item);
  const rightsUrl = provenanceRightsUrl(item);

  return (
    <SheetModal
      open={item !== null}
      onClose={onClose}
      testID="avatar-detail-sheet"
    >
      <ScrollView contentContainerStyle={styles.sheetContent}>
        <ThemedText size={16} weight="bold" numberOfLines={1}>
          {item.name}
        </ThemedText>
        <ThemedText size={11} variant="muted">
          {t(`library.variant.${item.variant}`, { defaultValue: item.variant })}
          {' · '}
          {t(`library.source.${source}`)}
          {' · '}
          {t('library.count', { total: counts.total })}
        </ThemedText>

        <FieldLabel label={t('library.detail.provenance')} />
        <ThemedText size={11} variant="muted">
          {rights || '—'}
        </ThemedText>
        {rightsUrl ? (
          <ThemedText size={11} variant="accent" numberOfLines={1}>
            {rightsUrl}
          </ThemedText>
        ) : null}

        <FieldLabel label={t('library.detail.description')} />
        <ThemedText
          size={12}
          variant={item.description ? 'primary' : 'muted'}
          testID="avatar-detail-description"
        >
          {item.description || t('library.detail.noDescription')}
        </ThemedText>
        {editingDescription ? (
          <>
            <TextInput
              value={descriptionDraft}
              onChangeText={setDescriptionDraft}
              placeholder={t('description.placeholder')}
              placeholderTextColor={theme?.colors.text.muted}
              editable={!savingDescription}
              style={[styles.input, inputStyle(theme)]}
              testID="avatar-detail-description-input"
            />
            <ThemedText
              size={10}
              variant="muted"
              testID="avatar-detail-description-hint"
            >
              {t('description.hint')}
            </ThemedText>
            {descriptionError ? (
              <ThemedText
                size={11}
                style={{ color: theme?.colors.status.error }}
                testID="avatar-detail-description-error"
              >
                {descriptionError}
              </ThemedText>
            ) : null}
            <View style={styles.sheetActions}>
              <ThemedButton
                label={t('library.detail.cancelDescription')}
                variant="ghost"
                onPress={() => {
                  setEditingDescription(false);
                  setDescriptionDraft(item.description ?? '');
                  setDescriptionError('');
                }}
                disabled={savingDescription}
                testID="avatar-detail-description-cancel"
              />
              <ThemedButton
                label={
                  savingDescription
                    ? t('library.detail.savingDescription')
                    : t('library.detail.saveDescription')
                }
                onPress={() => {
                  void saveDescription();
                }}
                disabled={savingDescription}
                testID="avatar-detail-description-save"
              />
            </View>
          </>
        ) : (
          <ThemedButton
            label={t('library.detail.editDescription')}
            variant="outline"
            onPress={() => {
              setDescriptionDraft(item.description ?? '');
              setDescriptionError('');
              setDescriptionSaved(false);
              setEditingDescription(true);
            }}
            testID="avatar-detail-edit-description"
          />
        )}
        {descriptionSaved ? (
          <ThemedText
            size={11}
            style={{ color: theme?.colors.status.success }}
            testID="avatar-detail-description-saved"
          >
            {t('library.detail.descriptionSaved')}
          </ThemedText>
        ) : null}

        {watermarked ? (
          <View
            style={[
              styles.banner,
              {
                borderColor: (theme?.colors.status.warning ?? '#f59e0b') + '66',
                backgroundColor:
                  (theme?.colors.status.warning ?? '#f59e0b') + '14',
              },
            ]}
            testID="avatar-detail-watermark"
          >
            <ThemedText
              size={12}
              weight="medium"
              style={{ color: theme?.colors.status.warning ?? '#f59e0b' }}
            >
              {t('watermark.badge')}
            </ThemedText>
            <ThemedText size={10} variant="muted">
              {t('watermark.detailBody')}
            </ThemedText>
            {watermarkMarkers.length > 0 ? (
              <ThemedText size={10} variant="muted">
                {t('import.watermark.markers', {
                  markers: watermarkMarkers.join(', '),
                })}
              </ThemedText>
            ) : null}
          </View>
        ) : null}

        <FieldLabel label={t('library.detail.assets')} />
        {loading ? (
          <ActivityIndicator
            size="small"
            color={theme?.colors.accent.primary}
          />
        ) : null}
        {error ? (
          <ThemedText size={11} style={{ color: theme?.colors.status.error }}>
            {t('library.detail.loadFailed', { message: error })}
          </ThemedText>
        ) : null}
        {!loading && !error && counts.total === 0 ? (
          <ThemedText size={11} variant="muted">
            {t('library.detail.noAssets')}
          </ThemedText>
        ) : null}
        {(manifest?.assets ?? []).map(asset => {
          const badge = assetStateBadge(asset);
          return (
            <View key={asset.id} style={styles.assetRow}>
              <ThemedText size={11} weight="medium" style={styles.assetKind}>
                {asset.kind}
              </ThemedText>
              <ThemedText size={10} variant="muted" style={styles.assetMeta}>
                {asset.width ?? '?'}×{asset.height ?? '?'}
                {asset.durationMs
                  ? ` · ${Math.round(asset.durationMs / 1000)}s`
                  : ''}
              </ThemedText>
              <ThemedText
                size={10}
                style={{
                  color:
                    badge.tone === 'ok'
                      ? theme?.colors.status.success ?? '#22c55e'
                      : theme?.colors.status.warning ?? '#f59e0b',
                }}
              >
                {badge.tone === 'ok'
                  ? t('library.detail.usable')
                  : t('library.detail.unusable')}
              </ThemedText>
              {badge.code ? (
                <ThemedText size={10} style={styles.codeText} numberOfLines={1}>
                  {rejectCodeMessageKey(badge.code)
                    ? `${badge.code} — ${t(rejectCodeMessageKey(badge.code) as string)}`
                    : badge.code}
                </ThemedText>
              ) : null}
              {assetIsWatermarked(
                asset as { flags?: Record<string, unknown>; warnings?: unknown[] },
              ) ? (
                <ThemedText
                  size={10}
                  style={{ color: theme?.colors.status.warning ?? '#f59e0b' }}
                  numberOfLines={1}
                >
                  {t('watermark.badge')}
                </ThemedText>
              ) : null}
            </View>
          );
        })}

        <FieldLabel label={t('library.detail.manifest')} />
        <ScrollView
          horizontal
          style={[
            styles.jsonBox,
            { borderColor: theme?.colors.border.default + '55' },
          ]}
        >
          <ThemedText size={10} style={styles.jsonText}>
            {manifestJson || '—'}
          </ThemedText>
        </ScrollView>

        {item.variant === 'rive' ? (
          <RiveManifestEditor
            item={item}
            resolved={manifest}
            onSaved={() => {
              void loadManifest();
            }}
          />
        ) : null}

        <View style={styles.sheetActions}>
          <ThemedButton
            label={t('library.delete')}
            variant="ghost"
            icon="trash-can-outline"
            onPress={() => onDelete(item)}
            testID="avatar-detail-delete"
          />
          <ThemedButton
            label={t('library.detail.close')}
            onPress={onClose}
            testID="avatar-detail-close"
          />
        </View>
      </ScrollView>
    </SheetModal>
  );
};

// ── Small helpers ─────────────────────────────────────────────────────────

const FieldLabel: React.FC<{ label: string }> = ({ label }) => (
  <ThemedText size={11} variant="muted" weight="medium">
    {label}
  </ThemedText>
);

function inputStyle(theme: Theme | null | undefined) {
  return {
    color: theme?.colors.text.primary ?? '#ffffff',
    borderColor: theme?.colors.border.default ?? '#333333',
    backgroundColor: theme?.colors.background.surface ?? '#151d30',
  };
}

// ── Screen ────────────────────────────────────────────────────────────────

export const AvatarLibraryScreen: React.FC = () => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { showAlert } = useAppAlert();
  const { showToast } = useToast();

  const [items, setItems] = useState<AvatarLibraryItem[]>([]);
  const [sets, setSets] = useState<AvatarSet[]>([]);
  const [setDetails, setSetDetails] = useState<AvatarSetDetail[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [variant, setVariant] = useState('all');
  const [source, setSource] = useState('all');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [loadedItems, loadedSets] = await Promise.all([
        listLibrary(),
        typeof listSets === 'function' ? listSets() : Promise.resolve([]),
      ]);
      setItems(Array.isArray(loadedItems) ? loadedItems : []);
      const safeSets = Array.isArray(loadedSets) ? loadedSets : [];
      setSets(safeSets);
      if (typeof getSet === 'function' && safeSets.length > 0) {
        const details = await Promise.all(
          safeSets.map(async set => {
            try {
              return await getSet(set.id);
            } catch (detailError) {
              log.warn(
                `failed to load set ${set.id}:`,
                String(detailError),
              );
              return null;
            }
          }),
        );
        setSetDetails(
          details.filter((detail): detail is AvatarSetDetail => detail !== null),
        );
      } else {
        setSetDetails([]);
      }
    } catch (err) {
      log.warn('failed to load the avatar library:', String(err));
      setError(avatarErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const filtered = useMemo(
    () => filterLibraryItems(items, { query, variant, source }),
    [items, query, variant, source],
  );

  const grouped = useMemo(
    () => groupLibraryBySet(filtered, sets, setDetails),
    [filtered, sets, setDetails],
  );

  const variantCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of items) {
      counts[item.variant] = (counts[item.variant] ?? 0) + 1;
    }
    return counts;
  }, [items]);

  const detailItem = useMemo(
    () => items.find(item => item.id === detailId) ?? null,
    [items, detailId],
  );

  const confirmDelete = useCallback(
    (item: AvatarLibraryItem) => {
      showAlert(
        t('library.deleteTitle'),
        t('library.deleteMessage', { name: item.name }),
        [
          { text: t('import.cancel'), style: 'cancel' },
          {
            text: t('library.delete'),
            style: 'destructive',
            onPress: () => {
              void (async () => {
                try {
                  await deleteLibraryItem(item.id);
                  setItems(current =>
                    current.filter(row => row.id !== item.id),
                  );
                  setDetailId(current =>
                    current === item.id ? null : current,
                  );
                  showToast(t('library.deleted'));
                } catch (err) {
                  showToast(
                    t('library.deleteFailed', {
                      message: avatarErrorMessage(err),
                    }),
                  );
                }
              })();
            },
          },
        ],
      );
    },
    [showAlert, showToast, t],
  );

  const accent = theme?.colors.accent.primary ?? '#b84fd0';

  const header = (
    <View style={styles.headerBlock}>
      <View style={styles.searchRow}>
        <Icon name="magnify" size={16} color={theme?.colors.text.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('library.search')}
          placeholderTextColor={theme?.colors.text.muted}
          style={[styles.searchInput, { color: theme?.colors.text.primary }]}
          testID="avatar-library-search"
        />
      </View>
      <ThemedText size={10} variant="muted">
        {t('library.count', { total: filtered.length })}
      </ThemedText>

      <View style={styles.chipRow}>
        <Chip
          label={`${t('library.allVariants')} (${items.length})`}
          selected={variant === 'all'}
          onPress={() => setVariant('all')}
          testID="avatar-library-variant-all"
        />
        {AVATAR_VARIANTS.map(id => (
          <Chip
            key={id}
            label={`${t(`library.variant.${id}`)} (${variantCounts[id] ?? 0})`}
            selected={variant === id}
            onPress={() => setVariant(id)}
            testID={`avatar-library-variant-${id}`}
          />
        ))}
      </View>
      <View style={styles.chipRow}>
        <Chip
          label={t('library.allSources')}
          selected={source === 'all'}
          onPress={() => setSource('all')}
          testID="avatar-library-source-all"
        />
        {PROVENANCE_SOURCES.map(id => (
          <Chip
            key={id}
            label={t(`library.source.${id}`)}
            selected={source === id}
            onPress={() => setSource(id)}
            testID={`avatar-library-source-${id}`}
          />
        ))}
      </View>

      {error ? (
        <View
          style={[
            styles.banner,
            {
              borderColor: (theme?.colors.status.error ?? '#ef4444') + '66',
              backgroundColor: (theme?.colors.status.error ?? '#ef4444') + '14',
            },
          ]}
          testID="avatar-library-error"
        >
          <ThemedText size={11}>
            {t('library.error', { message: error })}
          </ThemedText>
          <ThemedButton
            label={t('library.retry')}
            variant="outline"
            onPress={() => {
              void load();
            }}
          />
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScreenHeader
        title={t('library.title')}
        subtitle={t('library.subtitle')}
        onBack={() => navigation.goBack()}
        right={
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={() => {
                void load();
              }}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={t('library.refresh')}
              testID="avatar-library-refresh"
            >
              <Icon name="refresh" size={18} color={theme?.colors.text.muted} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                hapticLightPress();
                setImportOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={t('library.import')}
              testID="avatar-library-import"
              style={[styles.importButton, { backgroundColor: accent + '22' }]}
            >
              <Icon name="plus" size={16} color={accent} />
              <ThemedText size={11} weight="medium" style={{ color: accent }}>
                {t('library.import')}
              </ThemedText>
            </TouchableOpacity>
          </View>
        }
      />

      <ScrollView
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: insets.bottom + 32 },
        ]}
      >
        {header}

        {loading ? (
          <ActivityIndicator
            size="small"
            color={accent}
            style={styles.loading}
          />
        ) : items.length === 0 && sets.length === 0 && !error ? (
          <ThemedEmptyState
            icon="robot-outline"
            title={t('library.emptyTitle')}
            subtitle={t('library.emptyDescription')}
            action={
              <ThemedButton
                label={t('library.import')}
                onPress={() => setImportOpen(true)}
                testID="avatar-library-empty-import"
              />
            }
            testID="avatar-library-empty"
          />
        ) : filtered.length === 0 && !error && sets.length === 0 ? (
          <ThemedText size={12} variant="muted" style={styles.loading}>
            {t('library.noMatches')}
          </ThemedText>
        ) : null}

        {grouped.sets.map(group => (
          <View
            key={group.set.id}
            style={[
              styles.setCard,
              { borderColor: (theme?.colors.border.default ?? '#333333') + '55' },
            ]}
            testID={`avatar-library-set-${group.set.id}`}
          >
            <ThemedText size={14} weight="bold" numberOfLines={1}>
              {group.set.name || group.set.setId}
            </ThemedText>
            <ThemedText size={10} variant="muted" numberOfLines={1}>
              {[group.set.author, group.set.licence]
                .filter(Boolean)
                .join(' · ') || t('library.set.unknownAuthor')}
            </ThemedText>
            <ThemedText size={10} variant="muted">
              {t('library.set.summary', {
                looks: group.looks.length,
                outfits: group.outfits.length,
              })}
            </ThemedText>
            {group.looks.map(look => (
              <TouchableOpacity
                key={look.id}
                onPress={() => setDetailId(look.id)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={look.name}
                style={styles.setLookRow}
                testID={`avatar-library-set-look-${look.id}`}
              >
                <AvatarThumb
                  assetId={libraryItemPreviewAssetId(look)}
                  size={44}
                  radius={8}
                />
                <View style={styles.flex}>
                  <ThemedText size={12} weight="medium" numberOfLines={1}>
                    {look.name}
                  </ThemedText>
                  <ThemedText size={10} variant="muted" numberOfLines={1}>
                    {t(`library.variant.${look.variant}`, {
                      defaultValue: look.variant,
                    })}
                    {look.lookId ? ` · ${look.lookId}` : ''}
                  </ThemedText>
                </View>
              </TouchableOpacity>
            ))}
            {group.looks.length === 0 && group.outfits.length > 0
              ? group.outfits.map(outfit => (
                  <ThemedText
                    key={outfit.id}
                    size={11}
                    variant="muted"
                    numberOfLines={1}
                  >
                    {outfit.label}
                  </ThemedText>
                ))
              : null}
          </View>
        ))}

        {grouped.loose.length > 0 ? (
          <View style={styles.grid}>
            {grouped.loose.map(item => (
              <View key={item.id} style={styles.gridCell}>
                <LibraryCard item={item} onOpen={setDetailId} />
              </View>
            ))}
          </View>
        ) : null}

        {filtered.length > 0 &&
        grouped.sets.length === 0 &&
        grouped.loose.length === 0 ? (
          <ThemedText size={12} variant="muted" style={styles.loading}>
            {t('library.noMatches')}
          </ThemedText>
        ) : null}
      </ScrollView>

      <AvatarImportSheet
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          void load();
        }}
        onOpenItem={itemId => {
          setImportOpen(false);
          setDetailId(itemId);
        }}
      />

      <AvatarDetailSheet
        item={detailItem}
        onClose={() => setDetailId(null)}
        onDelete={item => confirmDelete(item)}
        onUpdated={updated => {
          setItems(current =>
            current.map(row => (row.id === updated.id ? updated : row)),
          );
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerBlock: { paddingHorizontal: 14, paddingTop: 4, gap: 8 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  importButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(148,163,184,0.35)',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 38,
  },
  searchInput: { flex: 1, padding: 0, fontSize: 13 },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
  listContent: { paddingHorizontal: 14, paddingTop: 8, gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gridCell: { width: '48%', flexGrow: 1 },
  setCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 10,
    gap: 6,
  },
  setLookRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  outfitRow: { gap: 2, paddingVertical: 2 },
  summaryRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 8,
    gap: 4,
  },
  cardArt: { width: '100%' },
  cardBadges: {
    position: 'absolute',
    top: 12,
    left: 12,
    right: 12,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  badge: { borderRadius: 6, paddingHorizontal: 5, paddingVertical: 2 },
  cardName: { marginTop: 2 },
  loading: { paddingVertical: 24, textAlign: 'center', alignSelf: 'center' },
  banner: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 10,
    gap: 6,
  },
  bannerCodes: { gap: 4 },
  bannerCodeRow: { gap: 2 },
  bannerCodeText: { flex: 1 },
  bannerFiles: { gap: 4 },
  bannerFileRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  bannerFileName: { maxWidth: '60%' },
  codeText: {
    fontFamily: 'monospace',
  },
  sheetContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 32,
    gap: 8,
  },
  fileRow: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 8,
    gap: 6,
  },
  fileRowHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fileName: { flex: 1 },
  overrideRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 40,
    fontSize: 13,
  },
  sheetActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
  },
  assetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  assetKind: { minWidth: 60 },
  assetMeta: { minWidth: 70 },
  jsonBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    maxHeight: 180,
  },
  jsonText: { fontFamily: 'monospace', padding: 8 },
});

export default AvatarLibraryScreen;
