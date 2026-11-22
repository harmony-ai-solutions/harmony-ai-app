/**
 * AvatarChip — one selectable pill used by the avatar management surfaces
 * (library filters, import kinds, appearance key subsets, editor vocabularies).
 *
 * A plain `TouchableOpacity` (not paper's `Chip`) so the selected state follows
 * the app theme's accent token exactly like the existing settings/mode chips.
 */

import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';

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
}

export const AvatarChip: React.FC<AvatarChipProps> = ({
  label,
  selected = false,
  disabled = false,
  onPress,
  testID,
  accessibilityRole = 'button',
}) => {
  const { theme } = useAppTheme();
  const accent = theme?.colors.accent.primary ?? '#b84fd0';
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
      accessibilityState={{ selected, disabled }}
      testID={testID}
      style={[
        styles.chip,
        {
          borderColor: selected
            ? accent + 'AA'
            : (theme?.colors.border.default ?? '#333333') + '66',
          backgroundColor: selected ? accent + '1F' : 'transparent',
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      <ThemedText
        size={11}
        numberOfLines={1}
        style={{
          color: selected ? accent : theme?.colors.text.muted ?? '#aaaaaa',
        }}
      >
        {label}
      </ThemedText>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
});

export default AvatarChip;
