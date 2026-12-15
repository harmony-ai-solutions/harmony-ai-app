/**
 * CharacterTagChips — read-only tag chips for the Dossier profile, grid card
 * and list row (distinct from the editable `TagChips.tsx` used by the editor).
 *
 * Variants:
 *   - `label`   squared 8 dp "dossier label" chips (profile screen: 26 dp, 11 sp)
 *   - `pill`    round chips (13 dp radius)
 *   - `compact` squared 6 dp chips for the grid card / list row (10 sp)
 *
 * `max` caps visible tags and appends a `+N` overflow chip; `onTagPress` makes
 * each chip actionable (filter). Chips use `minHeight` (never a fixed height)
 * so 200 % font scale can grow them instead of clipping the label.
 */

import React from 'react';
import {
  StyleProp,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAppTheme } from '../../contexts/ThemeContext';
import { hexToRgba } from '../../utils/colorUtils';

export type CharacterTagChipsVariant = 'pill' | 'label' | 'compact';

/**
 * Minimum height of one `compact` chip (matches `chipCompact.minHeight`) so
 * callers that reserve a one-chip row (grid card alignment) can derive the
 * slot height from the same source instead of a duplicated dp literal.
 */
export const COMPACT_CHIP_MIN_HEIGHT = 21;

export interface CharacterTagChipsProps {
  tags: string[];
  variant?: CharacterTagChipsVariant;
  /** Maximum visible tags before a `+N` overflow chip (default: all). */
  max?: number;
  onTagPress?: (tag: string) => void;
  testID?: string;
  testIDPrefix?: string;
  style?: StyleProp<ViewStyle>;
}

export const CharacterTagChips: React.FC<CharacterTagChipsProps> = ({
  tags,
  variant = 'pill',
  max,
  onTagPress,
  testID,
  testIDPrefix = 'tag-chip',
  style,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('characters');

  if (!theme) return null;

  const clean = (tags ?? [])
    .map(tag => (typeof tag === 'string' ? tag.trim() : ''))
    .filter(Boolean);
  if (clean.length === 0) return null;

  const visible =
    typeof max === 'number' && max > 0 ? clean.slice(0, max) : clean;
  const moreCount = clean.length - visible.length;

  const accent = theme.colors.accent.primary;
  const chipBg = hexToRgba(accent, variant === 'compact' ? 0.13 : 0.12);
  const chipBorder = hexToRgba(accent, 0.38);
  const chipTextColor = theme.colors.text.primary;

  const chipStyle = [
    styles.chip,
    variant === 'label'
      ? styles.chipLabel
      : variant === 'compact'
        ? styles.chipCompact
        : styles.chipPill,
    { backgroundColor: chipBg, borderColor: chipBorder },
  ];
  const textStyle = [
    styles.chipText,
    variant === 'label'
      ? styles.chipTextLabel
      : variant === 'compact'
        ? styles.chipTextCompact
        : styles.chipTextPill,
    { color: chipTextColor },
  ];

  const renderChip = (tag: string, index: number) => {
    const content = (
      <>
        <Text style={textStyle} numberOfLines={1}>
          {tag}
        </Text>
      </>
    );
    if (onTagPress) {
      return (
        <TouchableOpacity
          key={`${tag}-${index}`}
          onPress={() => onTagPress(tag)}
          activeOpacity={0.75}
          style={chipStyle}
          testID={`${testIDPrefix}-${index}`}
          accessibilityRole="button"
          accessibilityLabel={t('filterByTag') + ': ' + tag}
        >
          {content}
        </TouchableOpacity>
      );
    }
    return (
      <View
        key={`${tag}-${index}`}
        style={chipStyle}
        testID={`${testIDPrefix}-${index}`}
      >
        {content}
      </View>
    );
  };

  return (
    <View
      style={[
        styles.row,
        variant === 'compact' ? styles.rowCompact : null,
        style,
      ]}
      testID={testID}
    >
      {visible.map(renderChip)}
      {moreCount > 0 ? (
        <View
          style={[
            chipStyle,
            styles.moreChip,
            {
              backgroundColor: 'rgba(255,255,255,0.06)',
              borderColor: 'rgba(255,255,255,0.16)',
            },
          ]}
          testID={`${testIDPrefix}-more`}
        >
          <Text style={[textStyle, { color: theme.colors.text.secondary }]}>
            +{moreCount}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  rowCompact: {
    flexWrap: 'nowrap',
    overflow: 'hidden',
    gap: 4,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  chipLabel: {
    minHeight: 26,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 8,
  },
  chipPill: {
    minHeight: 28,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  chipCompact: {
    minHeight: COMPACT_CHIP_MIN_HEIGHT,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    flexShrink: 1,
    minWidth: 0,
    overflow: 'hidden',
  },
  chipText: {
    fontWeight: '600',
  },
  chipTextLabel: {
    fontSize: 11,
    letterSpacing: 0.15,
  },
  chipTextPill: {
    fontSize: 11.5,
    letterSpacing: 0.15,
  },
  chipTextCompact: {
    fontSize: 10,
    letterSpacing: 0.1,
    flexShrink: 1,
  },
  moreChip: {
    flexShrink: 0,
  },
});

export default CharacterTagChips;
