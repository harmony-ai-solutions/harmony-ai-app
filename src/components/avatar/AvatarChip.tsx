/**
 * AvatarChip — one selectable pill used by the avatar management surfaces
 * (library filters, import kinds, appearance key subsets, editor vocabularies).
 *
 * A plain `TouchableOpacity` (not paper's `Chip`) so the selected state follows
 * the app theme's accent token exactly like the existing settings/mode chips.
 */

import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { hapticLightPress } from '../../utils/haptics';

export interface AvatarChipProps {
  label: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
  accessibilityRole?: 'button' | 'radio' | 'checkbox';
  /** Explicit screen-reader label; defaults to the visible text. */
  accessibilityLabel?: string;
  /** Show a leading check icon (the selected/tinted state). */
  showCheck?: boolean;
  /** testID for the check icon (garment switch tests). */
  checkTestID?: string;
  /**
   * Secondary (legacy) testID on a non-interactive inner view. Presses bubble
   * to the chip and the selected/disabled state mirrors on both nodes.
   */
  aliasTestID?: string;
}

export const AvatarChip: React.FC<AvatarChipProps> = ({
  label,
  selected = false,
  disabled = false,
  onPress,
  testID,
  accessibilityRole = 'button',
  accessibilityLabel,
  showCheck = false,
  checkTestID,
  aliasTestID,
}) => {
  const { theme } = useAppTheme();
  const accent = theme?.colors.accent.primary;
  const borderColor = selected
    ? accent
      ? accent + 'AA'
      : undefined
    : theme?.colors.border.default
      ? theme.colors.border.default + '66'
      : undefined;
  const content = (
    <>
      {showCheck ? (
        <Icon
          name="check"
          size={16}
          color={accent ?? theme?.colors.text.primary}
          testID={checkTestID}
        />
      ) : null}
      <ThemedText
        size={13}
        numberOfLines={1}
        style={{
          color: selected
            ? accent
            : theme?.colors.text.secondary ?? theme?.colors.text.primary,
        }}
      >
        {label}
      </ThemedText>
    </>
  );
  return (
    <TouchableOpacity
      onPress={() => {
        if (disabled) return;
        hapticLightPress();
        onPress();
      }}
      disabled={disabled}
      activeOpacity={0.75}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, disabled }}
      testID={testID}
      style={[
        styles.chip,
        {
          borderColor,
          backgroundColor: selected && accent ? accent + '1F' : 'transparent',
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      {aliasTestID ? (
        <View
          testID={aliasTestID}
          accessible={false}
          accessibilityState={{ selected, disabled }}
          pointerEvents="none"
          style={styles.alias}
        >
          {content}
        </View>
      ) : (
        content
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  chip: {
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  alias: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
});

export default AvatarChip;
