import React, { useMemo, useRef } from 'react';
import {
  TouchableOpacity,
  View,
  StyleSheet,
  Animated,
  Text,
  PixelRatio,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useTranslation } from 'react-i18next';
import { SoulIcon } from '../market/SoulIcon';
import { hexToRgba, isLightColor } from '../../utils/colorUtils';
import { hapticLightPress } from '../../utils/haptics';
import {
  deriveCardCopy,
  parseTags,
} from '../../utils/descriptionFormat';
import { CharacterProfile } from '../../database/models';
import { CharacterPortrait } from '../character-card/CharacterPortrait';
import {
  CharacterTagChips,
  COMPACT_CHIP_MIN_HEIGHT,
} from '../character-card/CharacterTagChips';

// ── Text-metric base heights for the reserved slots (scaled by font scale) ──
// Each grid card reserves the same rows under the portrait so the name plate,
// tagline, chips row and creator row line up across a FlatList row even when a
// character has no tags or no creator attribution.
const TAGLINE_LINE_HEIGHT = 16;
const CREATOR_LINE_HEIGHT = 14;
/** Upper bound on the OS font scale used to grow the reserved (min) heights. */
function cardFontScale(): number {
  const scale =
    typeof PixelRatio.getFontScale === 'function'
      ? PixelRatio.getFontScale()
      : 1;
  return Math.max(1, scale || 1);
}

interface CharacterProfileCardProps {
  profile: CharacterProfile;
  imageUri: string | null; // base64 data URL or null for placeholder
  imageCount?: number;     // total images this profile has
  onPress: () => void;
  onLongPress: () => void;
  onChatPress: () => void;
  /**
   * Tap handler for the creator attribution line (4-3). When set, the compact
   * "by {creator}" row becomes tappable and drives the management-screen
   * creator filter. Optional — cards render the row read-only without it.
   */
  onCreatorPress?: (creator: string) => void;
  /** True when this profile is in the user's favorites */
  isFavorite?: boolean;
  /** Toggle favorite state for this profile */
  onFavoriteToggle?: () => void;
  /**
   * When set (> 0), this character is listed on the Marketplace with this
   * SOUL price — renders a price pill over the portrait so Discover shows
   * the paid state (chat requires a purchase).
   */
  priceSouls?: number;
}

/**
 * Collectible mini card (Direction B — Dossier / Collectible).
 *
 * Portrait-dominant 3:4 tile inside a 5 dp collectible frame (radius 20 outer /
 * 15 inner) with a 1 dp inner hairline inset 3 dp, a dark-glass name plate
 * centred at the bottom of the portrait (never over the face), a one-line
 * tagline derived by `deriveCardCopy`, squared compact chips (max 2 + "+N"),
 * a creator row, and action buttons over the portrait (Favorite heart 30 dp
 * glass top-left, Chat 34 dp gradient circle top-right).
 *
 * Props and testIDs are unchanged so Characters and Discover need no call-site
 * change.
 */
export const CharacterProfileCard: React.FC<CharacterProfileCardProps> = ({
  profile,
  imageUri,
  imageCount = 0,
  onPress,
  onLongPress,
  onChatPress,
  onCreatorPress,
  isFavorite = false,
  onFavoriteToggle,
  priceSouls,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('characters');
  const scaleAnim = useRef(new Animated.Value(1)).current;

  const copy = useMemo(() => deriveCardCopy(profile), [profile]);
  const tags = useMemo(() => parseTags(profile.tags), [profile.tags]);

  const handlePressIn = () => {
    Animated.spring(scaleAnim, {
      toValue: 0.96,
      useNativeDriver: true,
      speed: 24,
      bounciness: 4,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scaleAnim, {
      toValue: 1,
      useNativeDriver: true,
      speed: 24,
      bounciness: 4,
    }).start();
  };

  if (!theme) return null;

  const fontScale = cardFontScale();
  const taglineSlotHeight = Math.round(TAGLINE_LINE_HEIGHT * fontScale);
  const chipsSlotHeight = Math.round(COMPACT_CHIP_MIN_HEIGHT * fontScale);
  const creatorSlotHeight = Math.round(CREATOR_LINE_HEIGHT * fontScale);

  const glass = theme.colors.glass;
  const accent = theme.colors.accent;
  const accentSecondary = accent.secondary ?? accent.primaryHover;
  // Light themes need a calmer frame: dark-theme glass highlights are loud on
  // a pale page, and the heavy glow reads as a halo around every tile.
  const isLight = isLightColor(theme.colors.background.base);
  const frameColors: [string, string, string] = isLight
    ? [
        'rgba(255,255,255,0.72)',
        hexToRgba(accent.primary, 0.20),
        hexToRgba(accentSecondary, 0.14),
      ]
    : [
        hexToRgba(theme.colors.text.primary, 0.30),
        hexToRgba(accent.primary, 0.28),
        hexToRgba(accentSecondary, 0.22),
      ];

  return (
    <Animated.View
      style={[
        styles.wrapper,
        { transform: [{ scale: scaleAnim }] },
        {
          shadowColor: accent.primary,
          shadowOffset: { width: 0, height: isLight ? 3 : 5 },
          shadowOpacity: isLight ? glass.glowOpacity * 0.45 : glass.glowOpacity * 0.5,
          shadowRadius: isLight ? glass.glowRadius * 0.5 : glass.glowRadius * 0.65,
          elevation: isLight ? 2 : 4,
        },
      ]}
    >
      <TouchableOpacity
        onPress={onPress}
        onLongPress={onLongPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        activeOpacity={1}
        delayLongPress={400}
        style={styles.cardTouch}
        testID="character-profile-card"
        accessibilityRole="button"
        accessibilityLabel={`Character profile: ${copy.name}`}
      >
        {/* ── Thin collectible gradient frame (calmer on the small card) ── */}
        <LinearGradient
          colors={frameColors}
          start={{ x: 0.1, y: 0 }}
          end={{ x: 0.9, y: 1 }}
          style={styles.frame}
        >
          <View
            style={[
              styles.body,
              { backgroundColor: theme.colors.background.surface },
            ]}
          >
            {/* ── Image area (3:4 portrait, fixed ratio — never stretches) ── */}
            <View style={styles.imageContainer} testID="character-card-portrait-area">
              <CharacterPortrait
                uri={imageUri}
                name={copy.name}
                style={styles.image}
                monogramSize={42}
                cropAnchorY={0.12}
                decorative
              />

              {/* Bottom scrim — keeps the plate/tagline readable */}
              <LinearGradient
                colors={[
                  'rgba(11,15,25,0.25)',
                  'rgba(11,15,25,0)',
                  'rgba(11,15,25,0)',
                  'rgba(11,15,25,0.74)',
                  'rgba(11,15,25,0.92)',
                ]}
                locations={[0, 0.26, 0.56, 0.82, 1]}
                start={{ x: 0, y: 0 }}
                end={{ x: 0, y: 1 }}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
              />

              {/* 1 dp inner hairline inset 3 dp */}
              <View style={styles.innerHairline} pointerEvents="none" />

              {/* Image count badge */}
              {imageCount > 1 && (
                <View style={styles.imageBadge}>
                  <Icon name="image-multiple-outline" size={10} color="#fff" />
                  <Text style={styles.imageBadgeText}>{imageCount}</Text>
                </View>
              )}

              {/* Marketplace price pill */}
              {priceSouls != null && priceSouls > 0 && (
                <View style={styles.priceBadge}>
                  <SoulIcon size={12} />
                  <Text style={styles.priceBadgeText}>
                    {Number.isInteger(priceSouls)
                      ? String(priceSouls)
                      : priceSouls.toFixed(2)}
                  </Text>
                </View>
              )}

              {/* Chat button — 34 dp gradient circle over the portrait */}
              <TouchableOpacity
                onPress={() => {
                  hapticLightPress();
                  onChatPress();
                }}
                onPressIn={e => e.stopPropagation()}
                onPressOut={e => e.stopPropagation()}
                activeOpacity={0.82}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                style={styles.chatButton}
                testID="character-chat-button"
                accessibilityRole="button"
                accessibilityLabel={`Chat with ${copy.name}`}
              >
                <LinearGradient
                  colors={[accent.primary, '#6a4bd0', accentSecondary]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.chatButtonFill}
                >
                  <Icon name="chat-processing-outline" size={16} color="#fff" />
                </LinearGradient>
              </TouchableOpacity>

              {/* Favorite button — 30 dp glass heart top-left */}
              {onFavoriteToggle && (
                <TouchableOpacity
                  onPress={() => {
                    hapticLightPress();
                    onFavoriteToggle();
                  }}
                  onPressIn={e => e.stopPropagation()}
                  onPressOut={e => e.stopPropagation()}
                  activeOpacity={0.82}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  style={styles.favButton}
                  testID="character-favorite-button"
                  accessibilityRole="button"
                  accessibilityLabel={
                    isFavorite
                      ? `Remove ${copy.name} from favorites`
                      : `Add ${copy.name} to favorites`
                  }
                >
                  <Icon
                    name={isFavorite ? 'heart' : 'heart-outline'}
                    size={15}
                    color={isFavorite ? accent.primary : '#fff'}
                  />
                </TouchableOpacity>
              )}

              {/* Name plate — dark glass strip centred at the portrait bottom */}
              <View style={styles.namePlate} pointerEvents="none">
                <Text
                  style={styles.namePlateText}
                  numberOfLines={1}
                  testID="character-card-name"
                >
                  {copy.name}
                </Text>
              </View>
            </View>

            {/* ── Text area ──
                Every slot reserves its one-line height so cards in a row share
                the same text-block height whether or not they carry a tagline,
                tags or a creator. */}
            <View style={styles.textContainer}>
              <View
                style={[styles.taglineSlot, { minHeight: taglineSlotHeight }]}
                testID="character-card-tagline-slot"
              >
                {copy.tagline ? (
                  <Text
                    style={[
                      styles.tagline,
                      { color: theme.colors.text.secondary },
                    ]}
                    numberOfLines={1}
                    testID="character-card-tagline"
                    accessibilityLabel={t('cardTaglineA11y', { name: copy.name })}
                  >
                    {copy.tagline}
                  </Text>
                ) : null}
              </View>

              <View
                style={[styles.chipsSlot, { minHeight: chipsSlotHeight }]}
                testID="character-card-chips-slot"
              >
                <CharacterTagChips
                  tags={tags}
                  variant="compact"
                  max={2}
                  style={styles.chips}
                  testID="character-card-chips"
                  testIDPrefix="character-card-chip"
                />
              </View>

              {/* Compact creator attribution (4-3) — tappable to filter. */}
              <View
                style={[styles.creatorSlot, { minHeight: creatorSlotHeight }]}
                testID="character-card-creator-slot"
              >
                {profile.creator ? (
                  <TouchableOpacity
                    onPress={() => onCreatorPress?.(profile.creator as string)}
                    disabled={!onCreatorPress}
                    style={styles.creatorRow}
                    testID={`creator-attribution-${profile.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('byCreator', {
                      creator: profile.creator,
                    })}
                  >
                    <Icon name="account-outline" size={11} color={accent.primary} />
                    <Text
                      style={[
                        styles.creatorText,
                        { color: theme.colors.text.muted },
                      ]}
                      numberOfLines={1}
                    >
                      {t('byCreator', { creator: profile.creator })}
                      {profile.character_version
                        ? ` · v${profile.character_version}`
                        : ''}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>

            {/* Trailing flexible spacer — absorbs any remaining row height at
                the bottom of the card (e.g. at large font scales). */}
            <View style={styles.bottomSpacer} testID="character-card-spacer" />
          </View>
        </LinearGradient>
      </TouchableOpacity>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    flex: 1, // fills one column in FlatList numColumns={2}
    maxWidth: '50%',
  },
  cardTouch: {
    flex: 1,
  },
  // ── thin collectible gradient frame ──
  frame: {
    borderRadius: 20,
    padding: 3,
    flex: 1,
  },
  body: {
    borderRadius: 17,
    overflow: 'hidden',
    flex: 1,
  },
  // ── Image area — exact 3:4 of the card width. No flexGrow: a stretched
  // height would make Yoga widen the box via aspectRatio, overflowing the
  // card to the right. Row-height equalisation lives in `bottomSpacer`. ──
  imageContainer: {
    aspectRatio: 3 / 4,
    width: '100%',
    flexShrink: 0,
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  innerHairline: {
    position: 'absolute',
    top: 3,
    left: 3,
    right: 3,
    bottom: 3,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.13)',
  },
  // ── Image count badge ──
  imageBadge: {
    position: 'absolute',
    bottom: 42,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.15)',
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    gap: 3,
  },
  imageBadgeText: {
    color: '#fff',
    fontSize: 10,
    fontWeight: '500',
  },
  // ── Marketplace price pill ──
  priceBadge: {
    position: 'absolute',
    top: 44,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(139, 59, 167, 0.78)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.25)',
    borderRadius: 10,
    paddingHorizontal: 7,
    paddingVertical: 3,
    gap: 3,
  },
  priceBadgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  // ── Chat button (34 dp gradient circle, top-right) ──
  chatButton: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 34,
    height: 34,
    borderRadius: 17,
    shadowColor: '#8f3ba7',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 6,
    elevation: 5,
    overflow: 'hidden',
  },
  chatButtonFill: {
    flex: 1,
    borderRadius: 17,
    justifyContent: 'center',
    alignItems: 'center',
  },
  // ── Favorite button (30 dp glass heart, top-left) ──
  favButton: {
    position: 'absolute',
    top: 8,
    left: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(11,15,25,0.5)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.20)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // ── Name plate ──
  namePlate: {
    position: 'absolute',
    left: 7,
    right: 7,
    bottom: 7,
    minHeight: 28,
    borderRadius: 8,
    backgroundColor: 'rgba(9,12,23,0.84)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.17)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  namePlateText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '800',
    letterSpacing: 0.4,
    color: '#f8f6fd',
  },
  // ── Text area ──
  textContainer: {
    paddingTop: 8,
    paddingHorizontal: 5,
    paddingBottom: 3,
    flexShrink: 0,
  },
  taglineSlot: {
    justifyContent: 'center',
  },
  tagline: {
    fontSize: 11.5,
    lineHeight: TAGLINE_LINE_HEIGHT,
  },
  chipsSlot: {
    marginTop: 6,
    justifyContent: 'center',
  },
  chips: {
    gap: 4,
  },
  // ── Compact creator attribution row (4-3) ──
  creatorSlot: {
    marginTop: 6,
    justifyContent: 'center',
  },
  creatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  creatorText: {
    fontSize: 10.5,
    lineHeight: CREATOR_LINE_HEIGHT,
    flexShrink: 1,
  },
  bottomSpacer: {
    flexGrow: 1,
    flexBasis: 0,
    minHeight: 0,
    flexShrink: 0,
  },
});

export default CharacterProfileCard;
