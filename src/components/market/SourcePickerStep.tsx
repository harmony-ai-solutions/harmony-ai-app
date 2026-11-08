/**
 * SourcePickerStep — the wizard's per-kind SOURCE picker (Phase 09.1, UI-SPEC E8).
 *
 * Renders a picker over LOCAL content for the four structured kinds:
 *
 *   text_pack          → the character's existing text fields (lorebook / prompt
 *                        style entry sources), single-select
 *   image_pack         → the character's gallery, MULTI-select with a thumbnail
 *                        strip and a live selected count
 *   voice_design       → the engine's named voice configs (`GET /api/voices`)
 *   inference_preset   → the engine's sampling presets (`GET /api/presets`)
 *
 * Harmony Link is the CREATION surface for voices/presets (CONTEXT deferred
 * list) — the app delivers and applies only, so these lists are read-only
 * selections, never authoring UIs.
 *
 * State matrix (E8), identical to the Market screen's established language:
 *   empty     → ThemedEmptyState "Nothing to publish yet" (Continue disabled)
 *   loading   → ActivityIndicator in the accent color
 *   error     → honest inline error + Retry (Continue disabled)
 *   populated → charRow rows (icon + name + check-circle), pinned count when
 *               the list is long
 *
 * All copy is i18n-keyed in the `market` namespace; colors come from
 * `useAppTheme()` and the spacing reuses the wizard's existing metrics.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { hexToRgba } from '../../utils/colorUtils';
import { ThemedEmptyState } from '../themed/ThemedEmptyState';
import { ThemedButton } from '../themed/ThemedButton';
import { engineApiClient } from '../../services/engine/EngineApiClient';
import {
  getCharacterImagesMetadata,
  getCharacterProfile,
  getUserCharacterProfiles,
} from '../../database/repositories';
import {
  KIND_CAPS,
  listingKindIcon,
  type MarketplaceListingKind,
} from '../../utils/marketTypes';

/** One selectable candidate in the picker. */
export interface SourceCandidate {
  /** Stable id used for selection. */
  id: string;
  /** Primary label (character field name / image description / voice / preset). */
  label: string;
  /** Optional secondary line (already-truncated by CSS, not by string surgery). */
  detail?: string;
  /** Optional thumbnail for image_pack's strip. */
  thumbnailData?: string;
  /** Images only: MIME, needed to build the payload. */
  mimeType?: string;
  /** Images only: display order from the engine. */
  displayOrder?: number;
}

/** The picker's loaded state — a discriminated union so no screen guesses. */
type PickerState =
  | { phase: 'loading' }
  | { phase: 'error' }
  | { phase: 'ready'; candidates: SourceCandidate[] };

interface SourcePickerStepProps {
  /** Which structured kind we are picking a source FOR. */
  kind: MarketplaceListingKind;
  /** Local character profile whose content is being published (may be null). */
  profileId: string | null;
  /** Selected candidate ids (multi-select for image_pack, single otherwise). */
  selectedIds: string[];
  /** Fired with the next selection (already de-duplicated / single-select aware). */
  onSelectionChange: (ids: string[], candidates: SourceCandidate[]) => void;
}

/** True for kinds that allow more than one selection. */
function isMultiSelect(kind: MarketplaceListingKind): boolean {
  return kind === 'image_pack';
}

/** The i18n noun for the selected count on the apply-scope/selection line. */
function unitKeyFor(kind: MarketplaceListingKind): string {
  switch (kind) {
    case 'image_pack':
      return 'unitImages';
    case 'text_pack':
      return 'unitEntries';
    case 'voice_design':
      return 'unitVoices';
    case 'inference_preset':
      return 'unitPresets';
    default:
      return 'unitItems';
  }
}

export const SourcePickerStep: React.FC<SourcePickerStepProps> = ({
  kind,
  profileId,
  selectedIds,
  onSelectionChange,
}) => {
  const { t } = useTranslation('market');
  const { theme } = useAppTheme();
  const [state, setState] = useState<PickerState>({ phase: 'loading' });
  const [reloadToken, setReloadToken] = useState(0);

  const load = useCallback(async (): Promise<SourceCandidate[]> => {
    switch (kind) {
      case 'text_pack': {
        // The character's existing text fields are the local entry sources.
        if (!profileId) return [];
        const profile = await getCharacterProfile(profileId);
        if (!profile) return [];
        const fields: { key: string; labelKey: string; value: string | null | undefined }[] = [
          { key: 'description', labelKey: 'fieldDescription', value: profile.description },
          { key: 'personality', labelKey: 'fieldPersonality', value: profile.personality },
          { key: 'base_prompt', labelKey: 'fieldPrompt', value: profile.base_prompt },
          { key: 'scenario', labelKey: 'fieldScenario', value: profile.scenario },
          { key: 'mes_example', labelKey: 'fieldDialogue', value: profile.mes_example },
        ];
        return fields
          .filter(f => (f.value ?? '').trim().length > 0)
          .map(f => ({
            id: f.key,
            label: t(f.labelKey),
            detail: (f.value ?? '').trim().slice(0, 80),
          }));
      }
      case 'image_pack': {
        if (!profileId) return [];
        // Metadata-only read: image_data is empty, so the strip uses the
        // metadata endpoint rather than pulling every full-size blob.
        const images = await getCharacterImagesMetadata(profileId);
        return (images ?? [])
          .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
          .map(img => ({
            id: img.id,
            label: img.description?.trim() || t('imageFallbackLabel'),
            detail: img.is_primary ? t('imagePrimaryBadge') : undefined,
            thumbnailData: img.image_data || undefined,
            mimeType: img.mime_type,
            displayOrder: img.display_order,
          }));
      }
      case 'voice_design': {
        // Engine named voice configs — Harmony Link owns creation.
        const res = await engineApiClient.listVoiceConfigs();
        return (res?.voices ?? []).map(voice => ({
          id: voice.name,
          label: voice.name,
          detail: voice.description,
        }));
      }
      case 'inference_preset': {
        // Engine sampling presets — Harmony Link owns creation.
        const res = await engineApiClient.listPresets();
        return (res?.presets ?? []).map(preset => ({
          id: preset.name,
          label: preset.name,
          detail:
            preset.description ??
            t('presetParamCount', { count: preset.param_count ?? 0 }),
        }));
      }
      default:
        return [];
    }
  }, [kind, profileId, t]);

  useEffect(() => {
    let cancelled = false;
    setState({ phase: 'loading' });
    (async () => {
      try {
        const candidates = await load();
        if (cancelled) return;
        setState({ phase: 'ready', candidates });
      } catch {
        if (cancelled) return;
        // Honest failure: no fabricated candidates, Continue stays disabled.
        setState({ phase: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load, reloadToken]);

  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;

  const renderHeader = () => (
    <Text style={[styles.stepTitle, { color: theme.colors.text.primary }]}>
      {t('sellStepSource')}
    </Text>
  );

  if (state.phase === 'loading') {
    return (
      <View style={styles.centered}>
        {renderHeader()}
        <ActivityIndicator size="large" color={accent} />
      </View>
    );
  }

  if (state.phase === 'error') {
    return (
      <ScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
        {renderHeader()}
        <View style={[styles.errorCard, { borderColor: hexToRgba(accent, 0.3) }]}>
          <Icon name="cloud-off-outline" size={22} color={accent} />
          <Text style={[styles.errorText, { color: theme.colors.text.muted }]}>
            {t('sourcePickerErrorBody')}
          </Text>
          <ThemedButton
            label={t('retryAction')}
            variant="secondary"
            icon="refresh"
            onPress={() => setReloadToken(n => n + 1)}
          />
        </View>
      </ScrollView>
    );
  }

  const { candidates } = state;

  if (candidates.length === 0) {
    return (
      <ScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
        {renderHeader()}
        <ThemedEmptyState
          icon={listingKindIcon(kind)}
          title={t('sourcePickerEmptyTitle')}
          subtitle={t('sourcePickerEmptyBody')}
        />
      </ScrollView>
    );
  }

  const multi = isMultiSelect(kind);
  const maxSelectable = multi ? KIND_CAPS.imagePackMaxImages : 1;

  const toggle = (candidate: SourceCandidate) => {
    if (multi) {
      const already = selectedIds.includes(candidate.id);
      const next = already
        ? selectedIds.filter(id => id !== candidate.id)
        : [...selectedIds, candidate.id].slice(0, maxSelectable);
      onSelectionChange(
        next,
        candidates.filter(c => next.includes(c.id)),
      );
      return;
    }
    onSelectionChange([candidate.id], [candidate]);
  };

  const selectedCandidates = candidates.filter(c => selectedIds.includes(c.id));

  return (
    <View style={styles.flex}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
        {renderHeader()}

        {/* image_pack: a thumbnail strip of what is currently selected. */}
        {multi && selectedCandidates.length > 0 ? (
          <View style={styles.strip}>
            {selectedCandidates.map(c =>
              c.thumbnailData ? (
                <Image
                  key={c.id}
                  source={{ uri: `data:${c.mimeType ?? 'image/jpeg'};base64,${c.thumbnailData}` }}
                  style={[styles.stripThumb, { borderColor: hexToRgba(accent, 0.4) }]}
                  resizeMode="cover"
                />
              ) : (
                <View
                  key={c.id}
                  style={[styles.stripThumb, styles.stripFallback, { borderColor: hexToRgba(accent, 0.4) }]}
                >
                  <Icon name="image-outline" size={16} color={accent} />
                </View>
              ),
            )}
          </View>
        ) : null}

        {candidates.map(candidate => {
          const selected = selectedIds.includes(candidate.id);
          return (
            <Pressable
              key={candidate.id}
              onPress={() => toggle(candidate)}
              style={[
                styles.charRow,
                {
                  backgroundColor: hexToRgba(baseHex, 0.4),
                  borderColor: hexToRgba(accent, selected ? 0.8 : 0.2),
                },
              ]}
            >
              <Icon name={listingKindIcon(kind)} size={18} color={accent} />
              <View style={styles.rowText}>
                <Text
                  style={[styles.charName, { color: theme.colors.text.primary }]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {candidate.label}
                </Text>
                {candidate.detail ? (
                  <Text
                    style={[styles.rowDetail, { color: theme.colors.text.muted }]}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    {candidate.detail}
                  </Text>
                ) : null}
              </View>
              {selected ? <Icon name="check-circle" size={18} color="#2ea043" /> : null}
            </Pressable>
          );
        })}
      </ScrollView>

      {/* Pinned selection count — always visible for long lists, and the only
          feedback for a multi-select picker scrolled away from its rows. */}
      {selectedIds.length > 0 ? (
        <View style={[styles.pinnedCount, { borderTopColor: hexToRgba(accent, 0.2) }]}>
          <Text style={[styles.pinnedCountText, { color: theme.colors.text.muted }]}>
            {t('sourceSelectedCount', {
              count: selectedIds.length,
              unit: t(unitKeyFor(kind)),
            })}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', paddingTop: 32, gap: 24 },
  // Existing wizard metrics (stepContent padding 20) — reused, not rounded.
  stepContent: { padding: 20 },
  stepTitle: { fontSize: 17, fontWeight: '700', marginBottom: 16 },
  charRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
  },
  rowText: { flex: 1 },
  charName: { fontSize: 14, fontWeight: '500' },
  rowDetail: { fontSize: 12, marginTop: 2 },
  errorCard: {
    alignItems: 'center',
    gap: 14,
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
  },
  errorText: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  strip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  stripThumb: { width: 56, height: 56, borderRadius: 12, borderWidth: 1 },
  stripFallback: { alignItems: 'center', justifyContent: 'center' },
  pinnedCount: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderTopWidth: 1,
  },
  pinnedCountText: { fontSize: 12, fontWeight: '500' },
});
