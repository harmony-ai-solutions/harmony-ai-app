/**
 * CharacterDescription — shared long-description renderer (Dossier / Collectible).
 *
 * Owns:
 *   - paragraph restoration (`splitParagraphs` — sentence-safe re-splitting of
 *     no-blank-line walls),
 *   - one `<Text>` per paragraph (no per-word views / layout animations),
 *   - a collapsed clamp whose height is `measuredLineHeight × collapsedLines`
 *     (Dynamic Type safe) + bottom gradient fade,
 *   - a ≥ 44 dp Read more / Show less control with `accessibilityState.expanded`
 *     and a "Read more about {name}" label; no control and no reserved space
 *     for short text (≤ 240 chars),
 *   - optional emphasised lead sentence (first sentence of paragraph 1),
 *   - optional "N paragraphs · M min read" meta (hidden for a short single
 *     paragraph).
 *
 * Variants:
 *   - `panel` — inside the tinted Bio panel (header row with diamond + title +
 *     meta, in-panel read-more button; fade matches the panel base colour),
 *   - `about` — glass-card reading block (header + fade to page base),
 *   - `plain` — bare reading block for profile bios / marketplace listings.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  NativeSyntheticEvent,
  PixelRatio,
  StyleProp,
  StyleSheet,
  Text,
  TextLayoutEventData,
  TextStyle,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTranslation } from 'react-i18next';
import { useAppTheme } from '../../contexts/ThemeContext';
import { hexToRgba } from '../../utils/colorUtils';
import {
  descriptionStats,
  firstSentence,
  isShortDescription,
  splitParagraphs,
} from '../../utils/descriptionFormat';

export type CharacterDescriptionVariant = 'about' | 'panel' | 'plain';

export interface CharacterDescriptionProps {
  text: string;
  variant?: CharacterDescriptionVariant;
  /** Lines shown before expansion (default 6). Clamp = measured line height × lines. */
  collapsedLines?: number;
  /** Emphasise the first sentence of paragraph 1 (16 sp / 25 sp / 600). */
  leadEmphasis?: boolean;
  /** Show the "N paragraphs · M min read" meta. */
  showMeta?: boolean;
  /** Character / profile name for accessibility labels. */
  name?: string;
  /** Prefix for testIDs (default `character-description`). */
  testIDPrefix?: string;
  /** Optional override for the header title (panel / about variants). */
  title?: string;
  /** Notified when Read more / Show less flips (screens re-measure jump offsets). */
  onExpandedChange?: (expanded: boolean) => void;
  /** Render the Read more / Show less control (default true). */
  collapsible?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

const PARAGRAPH_GAP = 15;

/** Body reading typography shared by every surface (15 sp / 24 sp). */
export const DESCRIPTION_BODY_SIZE = 15;
export const DESCRIPTION_BODY_LINE_HEIGHT = 24;
export const DESCRIPTION_LEAD_SIZE = 16;
export const DESCRIPTION_LEAD_LINE_HEIGHT = 25;
const FADE_HEIGHT = 74;

/**
 * Derive the collapsed clamp height from a measured line height (Dynamic Type
 * safe) with a font-scale fallback before the first text layout arrives.
 */
export function useCollapsedLines(
  collapsedLines: number,
  fallbackLineHeight?: number,
): {
  lineHeight: number;
  clampHeight: number;
  measureLineHeight: (height: number | null | undefined) => void;
} {
  const fontScale =
    typeof PixelRatio.getFontScale === 'function'
      ? PixelRatio.getFontScale()
      : 1;
  const fallback =
    fallbackLineHeight ?? DESCRIPTION_BODY_LINE_HEIGHT * (fontScale || 1);
  const [measured, setMeasured] = useState<number | null>(null);
  const measureLineHeight = useCallback((height: number | null | undefined) => {
    if (!height || !Number.isFinite(height) || height <= 0) return;
    setMeasured(prev => {
      if (prev != null && Math.abs(prev - height) < 0.5) return prev;
      return height;
    });
  }, []);
  const lineHeight = measured ?? fallback;
  const clampHeight = Math.round(lineHeight * Math.max(1, collapsedLines));
  return { lineHeight, clampHeight, measureLineHeight };
}

/** Blend `top` over `base` at opacity `alphaTop` (hex inputs → hex output). */
function mixHex(base: string, top: string, alphaTop: number): string {
  const parse = (hex: string): [number, number, number] | null => {
    let h = (hex || '').replace(/^#/, '');
    if (h.length === 3) {
      h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
    if (h.length !== 6) return null;
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    if ([r, g, b].some(n => Number.isNaN(n))) return null;
    return [r, g, b];
  };
  const a = parse(base);
  const b = parse(top);
  if (!a || !b) return base;
  const mix = (x: number, y: number) =>
    Math.round(x * (1 - alphaTop) + y * alphaTop);
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(mix(a[0], b[0]))}${toHex(mix(a[1], b[1]))}${toHex(mix(a[2], b[2]))}`;
}

export const CharacterDescription: React.FC<CharacterDescriptionProps> = ({
  text,
  variant = 'plain',
  collapsedLines = 6,
  leadEmphasis = false,
  showMeta = false,
  name,
  testIDPrefix = 'character-description',
  title,
  onExpandedChange,
  collapsible = true,
  style,
  textStyle,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('characters');
  const [expanded, setExpanded] = useState(false);

  const paragraphs = useMemo(() => splitParagraphs(text), [text]);
  const isShort = useMemo(() => isShortDescription(text), [text]);
  const stats = useMemo(() => descriptionStats(paragraphs), [paragraphs]);

  const { clampHeight, measureLineHeight } = useCollapsedLines(collapsedLines);

  const paragraphHeights = useRef<Record<number, number>>({});
  const [contentHeight, setContentHeight] = useState<number | null>(null);

  // Reset internal reading state when the text changes.
  useEffect(() => {
    setExpanded(false);
    paragraphHeights.current = {};
    setContentHeight(null);
  }, [text]);

  // Notify the parent when expansion toggles (for jump-offset re-measurement).
  const onExpandedChangeRef = useRef(onExpandedChange);
  onExpandedChangeRef.current = onExpandedChange;
  useEffect(() => {
    onExpandedChangeRef.current?.(expanded);
  }, [expanded]);

  const handleParagraphLayout = useCallback(
    (index: number) => (event: NativeSyntheticEvent<TextLayoutEventData>) => {
      const lines = event?.nativeEvent?.lines ?? [];
      if (!lines.length) return;
      const heights = lines
        .map(line => line.height)
        .filter(height => typeof height === 'number' && height > 0);
      if (!heights.length) return;
      // Body size is smallest; this keeps the clamp tied to body line height
      // even when paragraph 1 starts with the 16 sp lead sentence.
      measureLineHeight(Math.min(...heights));

      const paragraphHeight = lines.reduce(
        (sum, line) => sum + (line.height || 0),
        0,
      );
      if (paragraphHeight <= 0) return;
      paragraphHeights.current[index] = paragraphHeight;
      if (Object.keys(paragraphHeights.current).length >= paragraphs.length) {
        const total =
          Object.values(paragraphHeights.current).reduce((sum, h) => sum + h, 0) +
          PARAGRAPH_GAP * Math.max(0, paragraphs.length - 1);
        setContentHeight(total);
      }
    },
    [measureLineHeight, paragraphs.length],
  );

  if (!theme || paragraphs.length === 0) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary = theme.colors.accent.secondary ?? accent;
  const base = theme.colors.background.base;
  const elevated = theme.colors.background.elevated;

  const overflows = !isShort && (contentHeight == null || contentHeight > clampHeight + 1);
  const clampActive = collapsible && overflows && !expanded;
  const showControl = collapsible && overflows;
  const leadActive = leadEmphasis && !isShort;

  const metaVisible =
    showMeta && !(isShort && stats.paragraphs <= 1);
  const showHeader = variant === 'panel' || variant === 'about';
  const headerTitle =
    title ?? (variant === 'panel' ? t('bioTitle') : t('aboutTitle'));

  // The fade matches the surface the panel ends on (theme safe).
  const fadeColor =
    variant === 'panel' ? mixHex(base, elevated, 0.8) : base;

  const displayName = name?.trim();
  const toggleLabel = expanded
    ? displayName
      ? t('showLessAbout', { name: displayName })
      : t('showLess')
    : displayName
      ? t('readMoreAbout', { name: displayName })
      : t('readMore');

  const toggle = () => setExpanded(prev => !prev);

  const leadSentence =
    leadActive && paragraphs[0] ? firstSentence(paragraphs[0]) : '';
  const remainder =
    leadSentence && paragraphs[0].startsWith(leadSentence)
      ? paragraphs[0].slice(leadSentence.length).trimStart()
      : '';

  return (
    <View style={style} testID={testIDPrefix}>
      {showHeader ? (
        <View style={styles.headerRow}>
          <LinearGradient
            colors={[theme.colors.accent.primaryHover ?? accent, accentSecondary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.diamond}
          />
          <Text
            style={[styles.headerTitle, { color: theme.colors.text.primary }]}
            accessibilityRole="header"
          >
            {headerTitle}
          </Text>
          {metaVisible ? (
            <Text
              testID={`${testIDPrefix}-meta`}
              style={[styles.meta, { color: theme.colors.text.muted }]}
            >
              {t('paragraphsMeta', {
                count: stats.paragraphs,
                minutes: stats.minutes,
              })}
            </Text>
          ) : null}
        </View>
      ) : metaVisible ? (
        <Text
          testID={`${testIDPrefix}-meta`}
          style={[styles.metaPlain, { color: theme.colors.text.muted }]}
        >
          {t('paragraphsMeta', {
            count: stats.paragraphs,
            minutes: stats.minutes,
          })}
        </Text>
      ) : null}

      <View
        testID={`${testIDPrefix}-body`}
        style={[
          styles.bodyWrap,
          clampActive ? { maxHeight: clampHeight, overflow: 'hidden' } : null,
        ]}
      >
        <View>
          {paragraphs.map((paragraph, index) => {
            const isFirst = index === 0;
            const leadStyle = leadActive
              ? {
                  fontSize: DESCRIPTION_LEAD_SIZE,
                  lineHeight: DESCRIPTION_LEAD_LINE_HEIGHT,
                  fontWeight: '600' as const,
                  color: theme.colors.text.primary,
                }
              : null;
            const bodyStyle = [
              styles.bodyText,
              { color: theme.colors.text.secondary },
              textStyle,
            ];
            const paraStyle = index > 0 ? styles.paragraphGap : null;

            if (isFirst && leadSentence) {
              const hasRemainder =
                remainder.length > 0 || paragraphs[0].length > leadSentence.length;
              return (
                <Text
                  key={`p-${index}`}
                  testID={`${testIDPrefix}-paragraph-${index}`}
                  style={[bodyStyle, paraStyle]}
                  selectable
                  onTextLayout={handleParagraphLayout(index)}
                >
                  <Text
                    style={leadStyle}
                    testID={`${testIDPrefix}-lead`}
                  >
                    {leadSentence}
                  </Text>
                  {hasRemainder ? ` ${remainder}` : ''}
                </Text>
              );
            }

            return (
              <Text
                key={`p-${index}`}
                testID={`${testIDPrefix}-paragraph-${index}`}
                style={[bodyStyle, paraStyle]}
                selectable
                onTextLayout={handleParagraphLayout(index)}
              >
                {paragraph}
              </Text>
            );
          })}
        </View>

        {clampActive ? (
          <LinearGradient
            testID={`${testIDPrefix}-fade`}
            pointerEvents="none"
            colors={['transparent', hexToRgba(fadeColor, 0.8), fadeColor]}
            locations={[0, 0.5, 0.88]}
            style={styles.fade}
          />
        ) : null}
      </View>

      {showControl ? (
        <TouchableOpacity
          testID={`${testIDPrefix}-toggle`}
          onPress={toggle}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={toggleLabel}
          style={[
            styles.toggleButton,
            variant === 'panel'
              ? {
                  backgroundColor: hexToRgba(base, 0.52),
                  borderColor: hexToRgba(accent, expanded ? 0.3 : 0.48),
                }
              : {
                  backgroundColor: 'transparent',
                  borderColor: hexToRgba(accent, 0.4),
                },
          ]}
        >
          <Icon
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={theme.colors.text.primary}
          />
          <Text style={[styles.toggleText, { color: theme.colors.text.primary }]}>
            {expanded ? t('showLess') : t('readMore')}
          </Text>
          {!expanded && variant === 'panel' ? (
            <Text
              testID={`${testIDPrefix}-toggle-count`}
              style={[styles.toggleMeta, { color: theme.colors.text.muted }]}
            >
              · {t('paragraphCount', { count: stats.paragraphs })}
            </Text>
          ) : null}
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  diamond: {
    width: 7,
    height: 7,
    borderRadius: 1,
    transform: [{ rotate: '45deg' }],
  },
  headerTitle: {
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 1.9,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  meta: {
    marginLeft: 'auto',
    fontSize: 11,
    letterSpacing: 0.1,
  },
  metaPlain: {
    fontSize: 11,
    letterSpacing: 0.1,
    marginBottom: 6,
  },
  bodyWrap: {
    position: 'relative',
  },
  bodyText: {
    fontSize: DESCRIPTION_BODY_SIZE,
    lineHeight: DESCRIPTION_BODY_LINE_HEIGHT,
    letterSpacing: 0.05,
  },
  paragraphGap: {
    marginTop: PARAGRAPH_GAP,
  },
  fade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: FADE_HEIGHT,
  },
  toggleButton: {
    marginTop: 8,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  toggleText: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  toggleMeta: {
    fontSize: 11,
    fontWeight: '600',
    marginLeft: 2,
  },
});

export default CharacterDescription;
