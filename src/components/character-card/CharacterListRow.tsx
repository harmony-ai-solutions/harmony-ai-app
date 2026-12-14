/**
 * CharacterListRow — "ticket" list row (72 dp) from Direction B (Dossier).
 *
 * 1 dp gradient hairline card (radius 16) · 42 × 56 thumb (CharacterPortrait,
 * inner hairline) · name 14 sp / 800 · one-line tagline from deriveTagline ·
 * squared 5–6 dp chips (max 2 + "+N") · trailing 38 dp gradient Chat circle.
 *
 * Copy is driven by `deriveCardCopy(profile)` — the same helper as the grid
 * card. Reserved for Discover list mode / partner pickers; the Characters
 * screen has no list toggle today.
 */

import React, { useMemo } from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { hexToRgba } from '../../utils/colorUtils';
import { hapticLightPress } from '../../utils/haptics';
import {
  deriveCardCopy,
  parseTags,
} from '../../utils/descriptionFormat';
import type { CharacterProfile } from '../../database/models';
import { CharacterPortrait } from './CharacterPortrait';
import { CharacterTagChips } from './CharacterTagChips';

export interface CharacterListRowProps {
  profile: CharacterProfile;
  imageUri?: string | null;
  onPress: () => void;
  onLongPress?: () => void;
  onChatPress?: () => void;
  testID?: string;
  chatTestID?: string;
}

export const CharacterListRow: React.FC<CharacterListRowProps> = ({
  profile,
  imageUri,
  onPress,
  onLongPress,
  onChatPress,
  testID = 'character-list-row',
  chatTestID = 'character-list-row-chat-button',
}) => {
  const { theme } = useAppTheme();

  const copy = useMemo(() => deriveCardCopy(profile), [profile]);
  const tags = useMemo(() => parseTags(profile.tags), [profile.tags]);

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary = theme.colors.accent.secondary ?? accent;

  return (
    <TouchableOpacity
      onPress={onPress}
      onLongPress={onLongPress}
      activeOpacity={0.85}
      delayLongPress={400}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`Character profile: ${copy.name}`}
    >
      <LinearGradient
        colors={[
          hexToRgba(theme.colors.text.primary, 0.3),
          hexToRgba(accent, 0.22),
        ]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.shell}
      >
        <View
          style={[
            styles.body,
            { backgroundColor: theme.colors.background.surface },
          ]}
        >
          <View style={styles.thumbWrap}>
            <CharacterPortrait
              uri={imageUri ?? null}
              name={copy.name}
              borderRadius={9}
              monogramSize={14}
              style={styles.thumb}
              decorative
            />
            <View style={styles.thumbHairline} pointerEvents="none" />
          </View>

          <View style={styles.textArea}>
            <Text
              style={[styles.name, { color: theme.colors.text.primary }]}
              numberOfLines={1}
            >
              {copy.name}
            </Text>
            {copy.tagline ? (
              <Text
                style={[styles.tagline, { color: theme.colors.text.secondary }]}
                numberOfLines={1}
                testID={`${testID}-tagline`}
              >
                {copy.tagline}
              </Text>
            ) : null}
            <CharacterTagChips
              tags={tags}
              variant="compact"
              max={2}
              style={styles.chips}
              testID={`${testID}-chips`}
              testIDPrefix={`${testID}-chip`}
            />
          </View>

          {onChatPress ? (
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
              testID={chatTestID}
              accessibilityRole="button"
              accessibilityLabel={`Chat with ${copy.name}`}
            >
              <LinearGradient
                colors={[accent, accentSecondary]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.chatButtonFill}
              >
                <Icon name="chat-processing-outline" size={17} color="#fff" />
              </LinearGradient>
            </TouchableOpacity>
          ) : null}
        </View>
      </LinearGradient>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  shell: {
    borderRadius: 16,
    padding: 1,
  },
  body: {
    minHeight: 72,
    borderRadius: 15,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 7,
    paddingBottom: 7,
    paddingLeft: 8,
    paddingRight: 9,
  },
  thumbWrap: {
    width: 42,
    height: 56,
    flexShrink: 0,
  },
  thumb: {
    width: 42,
    height: 56,
  },
  thumbHairline: {
    position: 'absolute',
    top: 2,
    left: 2,
    right: 2,
    bottom: 2,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.20)',
  },
  textArea: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    fontSize: 14,
    lineHeight: 17,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  tagline: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 15,
  },
  chips: {
    marginTop: 5,
    gap: 4,
  },
  chatButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    flexShrink: 0,
    overflow: 'hidden',
    shadowColor: '#8f3ba7',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.45,
    shadowRadius: 6,
    elevation: 4,
  },
  chatButtonFill: {
    flex: 1,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default CharacterListRow;
