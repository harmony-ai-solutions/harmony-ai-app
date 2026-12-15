/**
 * CharacterPortrait — shared portrait box: <Image> or the monogram placeholder
 * in the identical box (no layout shift, no broken-image icon).
 *
 * Used by the Dossier framed card (226 dp), the grid card 3:4 tile, the list
 * row thumb and the profile avatar slot. Placeholder: up to two initials over a
 * magenta → indigo wash (~38 % over #161e35).
 */

import React, { useCallback, useState } from 'react';
import {
  Image,
  LayoutChangeEvent,
  NativeSyntheticEvent,
  ImageStyle,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { useTranslation } from 'react-i18next';
import { useAppTheme } from '../../contexts/ThemeContext';
import { hexToRgba } from '../../utils/colorUtils';
import { initials } from '../../utils/descriptionFormat';

export interface CharacterPortraitProps {
  uri?: string | null;
  name: string;
  style?: StyleProp<ViewStyle>;
  borderRadius?: number;
  monogramSize?: number;
  resizeMode?: 'cover' | 'contain';
  testID?: string;
  /** Overrides the default "Portrait of {name}" / placeholder labels. */
  accessibilityLabel?: string;
  /** Decorative usage (parent already labels the card) — hides from a11y tree. */
  decorative?: boolean;
  /**
   * Vertical anchor of the `cover` crop, as a CSS `object-position` fraction
   * (0 = top, 0.5 = centre, 1 = bottom). Portrait cards pass 0.12 so the top of
   * the head / speech bubble stays in frame instead of being centre-cropped.
   * When the image does not overflow vertically, or its natural size is not
   * known yet, it simply fills the box with no offset.
   */
  cropAnchorY?: number;
}

type BoxSize = { width: number; height: number };

const PLACEHOLDER_BASE = '#161e35';

export const CharacterPortrait: React.FC<CharacterPortraitProps> = ({
  uri,
  name,
  style,
  borderRadius = 0,
  monogramSize = 42,
  resizeMode = 'cover',
  testID,
  accessibilityLabel,
  decorative = false,
  cropAnchorY = 0.5,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('characters');
  const [boxSize, setBoxSize] = useState<BoxSize | null>(null);
  const [imageSize, setImageSize] = useState<BoxSize | null>(null);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (!(width > 0 && height > 0)) return;
    setBoxSize(prev =>
      prev && Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5
        ? prev
        : { width, height },
    );
  }, []);

  const handleImageLoad = useCallback(
    (event: NativeSyntheticEvent<any>) => {
      const source = event.nativeEvent?.source as { width?: number; height?: number } | undefined;
      if (source && source.width && source.height) {
        setImageSize(prev =>
          prev && prev.width === source.width && prev.height === source.height
            ? prev
            : { width: source.width as number, height: source.height as number },
        );
      }
    },
    [],
  );

  const accentPrimary = theme?.colors?.accent?.primary ?? '#b84fd0';
  const accentSecondary = theme?.colors?.accent?.secondary ?? '#4a5fcf';
  const textColor = theme?.colors?.text?.primary ?? '#f0edf6';

  const rootStyle = [
    styles.root,
    { borderRadius, backgroundColor: PLACEHOLDER_BASE },
    style,
  ];

  const a11yProps = decorative
    ? { accessible: false, importantForAccessibility: 'no' as const }
    : {
        accessible: true,
        accessibilityRole: 'image' as const,
        accessibilityLabel:
          accessibilityLabel ??
          (uri
            ? `Portrait of ${name}`
            : t('portraitPlaceholderA11y', { name })),
      };

  if (uri) {
    // Same `cover` geometry as CSS `object-position: center {anchor}%`:
    // scale to cover, centre horizontally, anchor vertically.
    let cropStyle: ImageStyle | null = null;
    if (resizeMode === 'cover' && boxSize && imageSize) {
      const scale = Math.max(
        boxSize.width / imageSize.width,
        boxSize.height / imageSize.height,
      );
      const displayWidth = imageSize.width * scale;
      const displayHeight = imageSize.height * scale;
      const anchorY = Math.max(0, Math.min(1, cropAnchorY));
      cropStyle = {
        width: displayWidth,
        height: displayHeight,
        left: (boxSize.width - displayWidth) * 0.5,
        top: (boxSize.height - displayHeight) * anchorY,
      };
    }
    return (
      <View
        style={rootStyle}
        testID={testID}
        onLayout={handleLayout}
        {...a11yProps}
      >
        <Image
          source={{ uri }}
          style={[styles.image, cropStyle]}
          resizeMode={cropStyle ? 'stretch' : resizeMode}
          onLoad={handleImageLoad}
        />
      </View>
    );
  }

  const monogram = initials(name);
  return (
    <View style={rootStyle} testID={testID} {...a11yProps}>
      <LinearGradient
        colors={[
          hexToRgba(accentPrimary, 0.38),
          PLACEHOLDER_BASE,
          hexToRgba(accentSecondary, 0.42),
        ]}
        locations={[0, 0.5, 1]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <View style={styles.monogramWrap} pointerEvents="none">
        <Text
          style={[
            styles.monogram,
            {
              color: hexToRgba(textColor, 0.92),
              fontSize: monogramSize,
              lineHeight: Math.round(monogramSize * 1.1),
            },
          ]}
          numberOfLines={1}
          allowFontScaling={false}
        >
          {monogram}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    overflow: 'hidden',
  },
  image: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  monogramWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monogram: {
    fontWeight: '800',
    letterSpacing: 1,
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 7,
  },
});

export default CharacterPortrait;
