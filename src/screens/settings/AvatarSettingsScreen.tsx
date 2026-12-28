/**
 * AvatarSettingsScreen — the app's avatar settings (avatar feature 3-3 step 7).
 *
 * Two host-owned preferences, both persisted through `avatarStageStore`
 * (AsyncStorage), never sent to the engine (contract §3):
 *
 *   1. the user-level **"avatars off"** switch — forces `chat-only` for every
 *      entity and HIDES the mode pill; the stored per-character modes are kept
 *      so turning avatars back on restores them;
 *   2. the **per-entity mode preference** — a three-state choice per character,
 *      only effective when the character actually has an appearance bound. With
 *      nothing stored a chat stays `chat-only` ("never auto-enter").
 *
 * The appearance count next to each character is read from the store's snapshot
 * cache (probed here, read-only) so the list is truthful without the engine
 * being asked to store presentation state.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { StageMode, TextureQuality } from '@soulbitsai/avatar-stage';

import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedView } from '../../components/themed/ThemedView';
import { ThemedText } from '../../components/themed/ThemedText';
import { ThemedCard } from '../../components/themed/ThemedCard';
import { SectionHeader } from '../../components/themed/SectionHeader';
import { ScreenHeader } from '../../components/themed/ScreenHeader';
import { SettingsLinkRow } from '../../components/settings/SettingsRows';
import type { RootStackParamList } from '../../navigation/AppNavigator';
import { avatarStageActions, useAvatarStageStore } from '../../store/avatarStageStore';
import { appearanceCountOf, resolveEntityStageMode } from '../../store/avatarStageUtils';
import { TEXTURE_QUALITY_CHOICES } from '../../utils/avatarRenderUtils';
import { getEntityAvatarState } from '../../services/avatar/avatarService';
import { getAllEntities } from '../../database/repositories';
import { hapticLightPress } from '../../utils/haptics';
import { createLogger } from '../../utils/logger';

const log = createLogger('[AvatarSettingsScreen]');

const MODE_ORDER: StageMode[] = ['chat-only', 'side-by-side', 'fullscreen'];

const MODE_LABEL_KEY: Record<StageMode, string> = {
  'chat-only': 'settings.modeChatOnly',
  'side-by-side': 'settings.modeSideBySide',
  fullscreen: 'settings.modeFullscreen',
};

const MODE_ICON: Record<StageMode, string> = {
  'chat-only': 'message-text-outline',
  'side-by-side': 'view-split-vertical',
  fullscreen: 'account-voice',
};

const TEXTURE_QUALITY_LABEL_KEY: Record<TextureQuality, string> = {
  auto: 'settings.textureQualityOptions.auto',
  high: 'settings.textureQualityOptions.high',
  medium: 'settings.textureQualityOptions.medium',
  low: 'settings.textureQualityOptions.low',
};

interface CharacterRow {
  entityId: string;
  profileId: string | null;
  name: string;
  appearanceCount: number;
}

export const AvatarSettingsScreen: React.FC = () => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('avatar');
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();

  const avatarsOff = useAvatarStageStore(state => state.avatarsOff);
  const blinkEnabled = useAvatarStageStore(state => state.blinkEnabled);
  const textureQuality = useAvatarStageStore(state => state.textureQuality);
  const modeByEntity = useAvatarStageStore(state => state.modeByEntity);
  const snapshotCache = useAvatarStageStore(state => state.snapshotCache);

  const [rows, setRows] = useState<CharacterRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const entities = await getAllEntities();
      const aiEntities = entities.filter(entity => entity.entity_type !== 'user');
      const next: CharacterRow[] = aiEntities.map(entity => ({
        entityId: entity.id,
        profileId: entity.character_profile_id ?? null,
        name: entity.character_profile_name || entity.alias || entity.id,
        appearanceCount: appearanceCountOf(snapshotCache[entity.id]),
      }));
      setRows(next);
      // Read-only appearance probe so the counts (and the disabled pill state)
      // are truthful. Failures keep the row at zero appearances.
      await Promise.all(
        next.map(row =>
          avatarStageActions
            .ensureAvatarState(row.entityId, getEntityAvatarState)
            .catch(error => {
              log.debug(`avatar probe failed for ${row.entityId}: ${String(error)}`);
            }),
        ),
      );
    } catch (error) {
      log.warn('failed to load characters', error);
    }
  }, [snapshotCache]);

  useEffect(() => {
    void load();
    // Re-probe once on mount only; the store pushes later updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const modeFor = useCallback(
    (row: CharacterRow): StageMode =>
      resolveEntityStageMode(
        { modeByEntity, avatarsOff: false },
        row.entityId,
        row.appearanceCount,
      ),
    [modeByEntity],
  );

  const header = useMemo(
    () => <ScreenHeader title={t('settings.title')} onBack={() => navigation.goBack()} />,
    [navigation, t],
  );

  if (!theme) return null;

  const accent = theme.colors.accent.primary;

  return (
    <ThemedView style={styles.container}>
      {header}
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[accent]}
            tintColor={accent}
            progressBackgroundColor={theme.colors.background.surface}
          />
        }
      >
        {/* ── Avatar library (5-2: the global catalog) ── */}
        <ThemedCard elevated accentStripe style={styles.libraryCard}>
          <SettingsLinkRow
            icon="robot-outline"
            label={t('library.title')}
            subtitle={t('library.subtitle')}
            theme={theme}
            testID="avatar-settings-open-library"
            onPress={() => navigation.navigate('AvatarLibrary')}
          />
        </ThemedCard>

        {/* ── Global opt-out ── */}
        <ThemedCard elevated accentStripe style={styles.card}>
          <View style={styles.row} testID="avatar-settings-avatars-off-row">
            <View style={styles.rowText}>
              <ThemedText size={15} weight="medium">
                {t('settings.avatarsOff')}
              </ThemedText>
              <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
                {t('settings.avatarsOffHint')}
              </ThemedText>
            </View>
            <Switch
              value={avatarsOff}
              onValueChange={value => {
                hapticLightPress();
                avatarStageActions.setAvatarsOff(value);
              }}
              trackColor={{ false: theme.colors.border.default, true: accent + '99' }}
              thumbColor={avatarsOff ? accent : theme.colors.text.muted}
              accessibilityRole="switch"
              accessibilityLabel={t('settings.avatarsOff')}
              accessibilityState={{ checked: avatarsOff }}
              testID="avatar-settings-avatars-off-switch"
            />
          </View>
          <View
            style={[
              styles.row,
              styles.rowDivider,
              { borderTopColor: theme.colors.border.default },
            ]}
            testID="avatar-settings-blinking"
          >
            <View style={styles.rowText}>
              <ThemedText size={15} weight="medium">
                {t('settings.blinking')}
              </ThemedText>
              <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
                {t('settings.blinkingHint')}
              </ThemedText>
            </View>
            <Switch
              value={blinkEnabled}
              onValueChange={value => {
                hapticLightPress();
                avatarStageActions.setBlinkEnabled(value);
              }}
              trackColor={{ false: theme.colors.border.default, true: accent + '99' }}
              thumbColor={blinkEnabled ? accent : theme.colors.text.muted}
              accessibilityRole="switch"
              accessibilityLabel={t('settings.blinking')}
              accessibilityState={{ checked: blinkEnabled }}
              testID="avatar-settings-blinking-switch"
            />
          </View>
          <View
            style={[
              styles.settingBlock,
              { borderTopColor: theme.colors.border.default },
            ]}
            testID="avatar-settings-texture-quality"
          >
            <View style={styles.rowText}>
              <ThemedText size={15} weight="medium">
                {t('settings.textureQuality')}
              </ThemedText>
              <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
                {t('settings.textureQualityHint')}
              </ThemedText>
            </View>
            <View style={styles.textureQualityRow}>
              {TEXTURE_QUALITY_CHOICES.map(choice => {
                const selected = textureQuality === choice;
                const label = t(TEXTURE_QUALITY_LABEL_KEY[choice]);
                return (
                  <TouchableOpacity
                    key={choice}
                    onPress={() => {
                      hapticLightPress();
                      avatarStageActions.setTextureQuality(choice);
                    }}
                    style={[
                      styles.textureQualityChip,
                      {
                        borderColor: selected
                          ? accent
                          : theme.colors.border.default + '66',
                        borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
                        backgroundColor: selected
                          ? accent + '22'
                          : theme.colors.background.surface,
                      },
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${t('settings.textureQuality')} ${label}`}
                    testID={`avatar-settings-texture-quality-${choice}`}
                  >
                    <ThemedText
                      size={12}
                      weight={selected ? 'medium' : 'normal'}
                      numberOfLines={1}
                      style={{
                        color: selected ? accent : theme.colors.text.secondary,
                      }}
                    >
                      {label}
                    </ThemedText>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        </ThemedCard>

        {/* ── Per-character mode preference ── */}
        <ThemedCard elevated accentStripe style={styles.card}>
          <SectionHeader title={t('settings.perEntityTitle')} style={styles.sectionHeader} />
          <ThemedText size={13} style={[styles.hint, { color: theme.colors.text.secondary }]}>
            {t('settings.perEntityHint')}
          </ThemedText>

          {rows.length === 0 ? (
            <ThemedText
              size={14}
              style={[styles.empty, { color: theme.colors.text.secondary }]}
              testID="avatar-settings-empty"
            >
              {t('settings.noCharacters')}
            </ThemedText>
          ) : null}

          {rows.map(row => {
            const mode = modeFor(row);
            const hasAppearance = row.appearanceCount > 0;
            const outfitCount =
              row.appearanceCount === 1
                ? t('settings.outfitsCountOne', { count: row.appearanceCount })
                : t('settings.outfitsCountMany', { count: row.appearanceCount });
            return (
              <View
                key={row.entityId}
                style={[styles.characterBlock, { borderTopColor: theme.colors.border.default }]}
                testID={`avatar-settings-${row.entityId}`}
              >
                <View style={styles.characterHeader}>
                  <ThemedText size={16} weight="medium" numberOfLines={1} style={styles.characterName}>
                    {row.name}
                  </ThemedText>
                  <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
                    {hasAppearance ? outfitCount : t('settings.noAppearances')}
                  </ThemedText>
                </View>
                {row.profileId ? (
                  <TouchableOpacity
                    onPress={() => {
                      hapticLightPress();
                      navigation.navigate('CharacterAppearances', {
                        profileId: row.profileId as string,
                        profileName: row.name,
                      });
                    }}
                    style={[
                      styles.appearancesLink,
                      { borderColor: accent + '55', backgroundColor: accent + '14' },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`${t('settings.manageAppearances')} — ${row.name}`}
                    testID={`avatar-settings-appearances-${row.entityId}`}
                  >
                    <Icon name="hanger" size={18} color={accent} />
                    <View style={styles.appearancesLinkText}>
                      <ThemedText size={14} weight="medium" style={{ color: accent }}>
                        {t('settings.manageAppearances')}
                      </ThemedText>
                      <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
                        {t('settings.outfitsFor', { name: row.name })}
                      </ThemedText>
                    </View>
                    <Icon name="chevron-right" size={18} color={accent} />
                  </TouchableOpacity>
                ) : null}
                <View style={styles.modeRow}>
                  {MODE_ORDER.map(candidate => {
                    const selected = candidate === mode;
                    // Without an outfit the only valid mode is chat-only;
                    // the other segments stay visible but inert (contract §4).
                    const disabled = !hasAppearance && candidate !== 'chat-only';
                    return (
                      <TouchableOpacity
                        key={candidate}
                        disabled={disabled}
                        onPress={() => {
                          if (disabled) return;
                          hapticLightPress();
                          avatarStageActions.setMode(row.entityId, candidate);
                        }}
                        style={[
                          styles.modeChip,
                          {
                            borderColor: selected
                              ? accent
                              : theme.colors.border.default + '66',
                            borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
                            backgroundColor: selected ? accent + '22' : theme.colors.background.surface,
                            opacity: disabled ? 0.4 : 1,
                          },
                        ]}
                        accessibilityRole="radio"
                        accessibilityState={{ selected, disabled }}
                        accessibilityLabel={t('settings.modeFor', { name: row.name }) + ' ' + t(MODE_LABEL_KEY[candidate])}
                        testID={`avatar-settings-${row.entityId}-${candidate}`}
                      >
                        <Icon
                          name={MODE_ICON[candidate]}
                          size={16}
                          color={selected ? accent : theme.colors.text.secondary}
                        />
                        <ThemedText
                          size={12}
                          weight={selected ? 'medium' : 'normal'}
                          numberOfLines={1}
                          style={{ color: selected ? accent : theme.colors.text.secondary }}
                        >
                          {t(MODE_LABEL_KEY[candidate])}
                        </ThemedText>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            );
          })}
        </ThemedCard>
      </ScrollView>
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 14, paddingTop: 10, gap: 12 },
  card: { padding: 14 },
  libraryCard: { padding: 4 },
  appearancesLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 48,
  },
  appearancesLinkText: { flex: 1, gap: 2 },
  sectionHeader: { marginBottom: 4 },
  hint: { marginBottom: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  rowDivider: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  settingBlock: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  textureQualityRow: { flexDirection: 'row', gap: 6 },
  textureQualityChip: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    paddingHorizontal: 4,
    paddingVertical: 6,
    minHeight: 44,
  },
  rowText: { flex: 1, gap: 3 },
  empty: { paddingVertical: 8 },
  characterBlock: {
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  characterHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  characterName: { flex: 1 },
  modeRow: { flexDirection: 'row', gap: 6 },
  modeChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 12,
    paddingHorizontal: 4,
    paddingVertical: 6,
    minHeight: 44,
  },
});

export default AvatarSettingsScreen;
