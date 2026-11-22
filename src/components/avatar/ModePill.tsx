/**
 * ModePill — the app's compact mode switcher (avatar feature 3-3 step 5).
 *
 * Behaviour is pinned by the shared mode contract §7 and delegated to
 * `resolveModeSwitcher` (via the store's `resolveDock`):
 *
 *   - visible + enabled with ≥1 appearance and avatars on;
 *   - visible but **disabled** with zero appearances (it advertises the
 *     feature, paired with the quiet "+ Add appearance" affordance);
 *   - **hidden** under `avatarsOff`, in a `floating-chat` surface and on any
 *     chat-only-locked surface — a pill that cannot do anything is noise.
 *
 * Selecting a segment writes the per-entity preference and lets the resolution
 * + transition tables drive the stage: the pill never keeps parallel truth.
 * Visual design (compact bottom-corner pill) is the host's business.
 */

import React from 'react';
import { StyleSheet, TouchableOpacity, View, type ViewStyle } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTranslation } from 'react-i18next';
import type { StageMode } from '@soulbitsai/avatar-stage';

import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { avatarStageActions, useAvatarStageStore } from '../../store/avatarStageStore';
import { appearanceCountOf, resolveDockState } from '../../store/avatarStageUtils';
import { hapticLightPress } from '../../utils/haptics';
import type { AvatarSurface } from '../../store/avatarStageStore';

/** Icon per mode — visual detail only, never contract. */
const MODE_ICON: Record<StageMode, string> = {
  'chat-only': 'message-text-outline',
  'side-by-side': 'view-split-vertical',
  fullscreen: 'account-voice',
};

const MODE_ORDER: StageMode[] = ['chat-only', 'side-by-side', 'fullscreen'];

export interface ModePillProps {
  entityId: string;
  /** Surface the pill sits on (defaults to the main chat). */
  surface?: AvatarSurface;
  /** Current resolved mode (the stage's truth, not the stored preference). */
  mode: StageMode;
  /** Opens the "+ Add appearance" affordance when nothing is bound. */
  onAddAppearance?: () => void;
  style?: ViewStyle;
  testID?: string;
}

export const ModePill: React.FC<ModePillProps> = ({
  entityId,
  surface = 'chat',
  mode,
  onAddAppearance,
  style,
  testID = 'avatar-mode-pill',
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('avatar');
  const snapshot = useAvatarStageStore(state => state.snapshotCache[entityId]);
  const avatarsOff = useAvatarStageStore(state => state.avatarsOff);
  const appearanceCount = appearanceCountOf(snapshot);

  if (!theme) return null;

  const dock = resolveDockState({ appearanceCount, avatarsOff, context: surface });
  // Hidden is not disabled: render nothing at all.
  if (!dock.visible) return null;

  const accent = theme.colors.accent.primary;

  return (
    <View
      style={[
        styles.wrap,
        {
          backgroundColor: theme.colors.background.surface + 'E6',
          borderColor: theme.colors.border.default + '88',
        },
        style,
      ]}
      testID={testID}
      accessibilityRole="tablist"
    >
      {MODE_ORDER.map(candidate => {
        const selected = candidate === mode;
        const disabled = !dock.enabled;
        return (
          <TouchableOpacity
            key={candidate}
            onPress={() => {
              if (disabled) {
                // Disabled-with-reason: selecting a disabled state does nothing.
                onAddAppearance?.();
                return;
              }
              hapticLightPress();
              avatarStageActions.setMode(entityId, candidate);
            }}
            style={[
              styles.segment,
              selected && { backgroundColor: accent + '26' },
            ]}
            accessibilityRole="tab"
            accessibilityState={{ selected, disabled }}
            accessibilityLabel={t(`mode.${candidate}`)}
            testID={`${testID}-${candidate}`}
            activeOpacity={0.75}
          >
            <Icon
              name={MODE_ICON[candidate]}
              size={16}
              color={selected ? accent : theme.colors.text.muted}
            />
            {selected ? (
              <ThemedText size={11} weight="medium" style={{ color: accent }} numberOfLines={1}>
                {t(`mode.${candidate}`)}
              </ThemedText>
            ) : null}
          </TouchableOpacity>
        );
      })}
      {!dock.enabled ? (
        <TouchableOpacity
          onPress={onAddAppearance}
          style={styles.addButton}
          accessibilityRole="button"
          accessibilityLabel={t('addAppearance')}
          testID={`${testID}-add-appearance`}
        >
          <Icon name="plus" size={14} color={theme.colors.text.muted} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 4,
    paddingVertical: 3,
    gap: 2,
  },
  segment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 999,
  },
  addButton: {
    paddingHorizontal: 6,
    paddingVertical: 5,
  },
});

export default ModePill;
