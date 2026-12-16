/**
 * RelationshipStateBlock — the State tab's relationship section.
 *
 * Three parts, in order:
 *   1. "Relationship State:" caption label;
 *   2. one non-interactive row of the six states (Familiar, Close, Trusted,
 *      Loyal [engine id `devoted`], Intimate, Love), with the current state (engine `tier_badge`)
 *      as a filled pill in its own colour with a soft glow, and the other
 *      states as muted text tinted with a dimmed version of their own colour,
 *      separated by thin vertical dividers;
 *   3. one small muted sentence explaining what the state means.
 *
 * `love_intimate` lights Love; an empty/unknown badge highlights nothing.
 * The row scrolls horizontally when it does not fit (narrow screens / 200%
 * font scale) so no label is ever clipped or truncated.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { ThemedText } from '../themed/ThemedText';
import {
  RELATIONSHIP_STATES,
  getRelationshipStateVisuals,
  normalizeRelationshipState,
  type RelationshipStateKey,
} from '../../utils/relationshipStateVisuals';

export interface RelationshipStateBlockProps {
  /** Engine recomputed `tier_badge` ('' / null when no level yet). */
  level?: string | null;
  /** Partner name interpolated into the explanatory sentence. */
  characterName: string;
}

const LoveShimmer: React.FC<{ reduceMotion: boolean }> = ({ reduceMotion }) => {
  const pulse = useRef(new Animated.Value(0.04)).current;

  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.12,
          duration: 2200,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.04,
          duration: 2200,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion]);

  return (
    <Animated.View
      pointerEvents="none"
      testID="relationship-state-love-shimmer"
      style={[styles.shimmer, { opacity: reduceMotion ? 0.06 : pulse }]}
    />
  );
};

export const RelationshipStateBlock: React.FC<RelationshipStateBlockProps> = ({
  level,
  characterName,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('chatDetail');
  const reduceMotion = useReducedMotion();
  const visuals = useMemo(
    () => (theme ? getRelationshipStateVisuals(theme) : null),
    [theme],
  );

  if (!theme || !visuals) return null;

  const activeKey: RelationshipStateKey | null = normalizeRelationshipState(level);

  return (
    <View style={styles.container} testID="character-state-relationship">
      <ThemedText
        size={11}
        variant="muted"
        hierarchy="caption"
        style={styles.label}
        testID="character-state-relationship-label"
      >
        {t('relationshipStateLabel')}
      </ThemedText>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        bounces={false}
        style={styles.rowScroll}
        contentContainerStyle={styles.row}
        testID="character-state-relationship-row"
      >
        {RELATIONSHIP_STATES.map((key, index) => {
          const active = key === activeKey;
          const visual = visuals[key];
          return (
            <React.Fragment key={key}>
              {index > 0 ? (
                <View
                  testID={`relationship-state-divider-${index}`}
                  style={[
                    styles.divider,
                    { backgroundColor: theme.colors.border.default },
                  ]}
                />
              ) : null}
              <View
                testID={`relationship-state-${key}`}
                accessibilityState={{ selected: active }}
                style={[
                  styles.stateItem,
                  active
                    ? {
                        backgroundColor: visual.activeBackground,
                        borderColor: visual.activeBackground,
                        shadowColor: visual.glowColor,
                        shadowOffset: { width: 0, height: 0 },
                        shadowOpacity: 0.6,
                        shadowRadius: 8,
                        elevation: 6,
                      }
                    : styles.stateItemInactive,
                ]}
              >
                {active && key === 'love' ? (
                  <LoveShimmer reduceMotion={reduceMotion} />
                ) : null}
                <ThemedText
                  size={12}
                  weight={active ? 'medium' : 'normal'}
                  style={{
                    color: active ? visual.activeText : visual.inactiveText,
                    zIndex: 1,
                  }}
                  testID={`relationship-state-text-${key}`}
                >
                  {t(`relationshipLevel.${key}`)}
                </ThemedText>
              </View>
            </React.Fragment>
          );
        })}
      </ScrollView>

      <ThemedText
        size={11}
        variant="muted"
        style={styles.caption}
        testID="character-state-relationship-caption"
      >
        {t('relationshipStateCaption', { name: characterName })}
      </ThemedText>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: 12,
  },
  label: {
    marginBottom: 4,
    letterSpacing: 0.2,
  },
  rowScroll: {
    marginHorizontal: -2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 2,
    paddingVertical: 6,
  },
  stateItem: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    position: 'relative',
  },
  stateItemInactive: {
    borderColor: 'transparent',
    backgroundColor: 'transparent',
  },
  divider: {
    width: 1,
    height: 12,
    opacity: 0.55,
    borderRadius: 0.5,
  },
  shimmer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 999,
    backgroundColor: '#ffffff',
  },
  caption: {
    marginTop: 2,
  },
});

export default RelationshipStateBlock;
