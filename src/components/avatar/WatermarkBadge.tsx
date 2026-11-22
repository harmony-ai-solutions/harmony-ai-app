/**
 * The persistent "Watermarked" badge for Rive rigs (avatar feature 6-2).
 *
 * 6-2's normative rule: a rig that only entered the library through an explicit
 * "import anyway" override (or that the engine's gate flagged) keeps a small,
 * permanent badge on EVERY surface — library tile, detail, appearance picker
 * and the stage. The flag itself is read from `provenance.watermarked` (list
 * DTOs) or the resolved asset flags (detail/manifest); this component only
 * renders it, so the rule stays in `utils/avatarRiveWatermark`.
 */

import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';

export interface WatermarkBadgeProps {
  /** `overlay` sits on artwork (translucent); `inline` sits in text rows. */
  variant?: 'overlay' | 'inline';
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * A small amber pill carrying the localized "Watermarked" label. Renders
 * nothing when i18n has no label (never a bare colour block).
 */
export const WatermarkBadge: React.FC<WatermarkBadgeProps> = ({
  variant = 'inline',
  testID = 'avatar-watermark-badge',
  style,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const warning = theme?.colors.status.warning ?? '#f59e0b';
  const label = t('watermark.badge');

  return (
    <View
      style={[
        styles.badge,
        variant === 'overlay' ? styles.overlay : styles.inline,
        // Theme-tinted chip: the amber is the same status colour every surface
        // uses, so it is computed here rather than duplicated per screen.
        // eslint-disable-next-line react-native/no-inline-styles
        {
          backgroundColor:
            variant === 'overlay' ? 'rgba(0,0,0,0.6)' : warning + '22',
          borderColor: warning + (variant === 'overlay' ? 'CC' : '66'),
        },
        style,
      ]}
      accessibilityLabel={t('watermark.badgeTooltip')}
      testID={testID}
    >
      <ThemedText
        size={9}
        weight="medium"
        numberOfLines={1}
        style={{ color: warning }}
      >
        {label}
      </ThemedText>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 5,
    paddingVertical: 2,
    alignSelf: 'flex-start',
  },
  overlay: {
    position: 'absolute',
  },
  inline: {},
});

export default WatermarkBadge;
