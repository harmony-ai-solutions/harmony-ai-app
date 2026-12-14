import React, { useCallback, useRef, useState } from 'react';
import {
  Dimensions,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { ThemedButton } from '../themed/ThemedButton';
import { ThemedText } from '../themed/ThemedText';
import { GreetingBubble } from './GreetingBubble';
import { GreetingShimmer } from './GreetingShimmer';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { Theme } from '../../theme/types';

/**
 * Pre-layout fallback only. The pager MEASURES its own width with `onLayout`:
 * the chat renders it inside a padded wrapper (`greetingWrap`,
 * `paddingHorizontal: 12` in ChatDetailScreen), so the window width is 24 px
 * too wide — pages never landed exactly on their snap point, the LAST page
 * could not be reached, and the `n/total` indicator drifted after a swipe
 * (F5: geometry mismatch).
 */
const WINDOW_WIDTH_FALLBACK = Dimensions.get('window').width;

/** Scroll x for `index` when one page is `pageWidth` wide. */
export function pageOffsetForIndex(index: number, pageWidth: number): number {
  return index * Math.max(0, pageWidth);
}

/** Page index that a `offsetX` scroll position represents. */
export function pageIndexFromOffset(offsetX: number, pageWidth: number): number {
  if (!(pageWidth > 0)) return 0;
  return Math.round(offsetX / pageWidth);
}

export interface AlternateGreetingSwiperProps {
  /** Authored greetings: `[first_mes, ...alternate_greetings]`. Raw text — macros resolved at render. */
  greetings: string[];
  /** Character display name — substitutes {{char}}. */
  charName: string;
  /** User/own display name — substitutes {{user}}. */
  userName: string;
  theme: Theme | null;
  /** P2: regenerate-swipe callback. Undefined/disabled in P1 (authored only). */
  onRegenerateSwipe?: () => void;
  /**
   * Label of the DELIVERED opening (page 0) — e.g. "Opening 3 · Fourth Year".
   * Marks which authored opening is live in the transcript (audit row 7);
   * `null` when the delivered text matches no authored opening (an
   * LLM-generated greeting), so no wrong marker is shown.
   */
  activeLabel?: string | null;
  /**
   * `false` once the conversation has started: render the delivered opening as
   * one STATIC bubble — no pager, no chevrons, no regenerate slot. The pager is
   * preview-only, so it must stop looking interactive when it cannot apply
   * anything (audit row 6). Default `true` (fresh chat / greeting-only).
   */
  interactive?: boolean;
}

/**
 * Parse the `alternate_greetings` JSON TEXT column into a string[].
 * Malformed / non-array values degrade to an empty list (never throw).
 */
export function parseAlternateGreetings(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (x): x is string => typeof x === 'string' && x.trim().length > 0,
      );
    }
  } catch {
    // Malformed JSON column — treat as no alternates.
  }
  return [];
}

/**
 * AlternateGreetingSwiper — horizontal pager over the authored greetings
 * `[first_mes, ...alternate_greetings]` with chevron navigation and a
 * `{{n}}/{{total}}` indicator.
 *
 * P2: when `onRegenerateSwipe` is provided, a regenerate slot appears AFTER
 * the last authored greeting: swiping past the last page (or tapping ⟳)
 * shows a shimmer slot + dispatches GENERATE_GREETING. Generated greetings are
 * ephemeral until chosen. The slot is only rendered while the greeting is
 * still the only message (the parent gates `onRegenerateSwipe`).
 *
 * Reduced-motion: renders a single static page with chevron navigation only
 * (no swipe pager, no scroll animation).
 */
export const AlternateGreetingSwiper: React.FC<AlternateGreetingSwiperProps> = ({
  greetings,
  charName,
  userName,
  theme,
  onRegenerateSwipe,
  activeLabel,
  interactive = true,
}) => {
  const reduceMotion = useReducedMotion();
  const { t } = useTranslation('scenario');
  const scrollRef = useRef<ScrollView>(null);
  const [index, setIndex] = useState(0);
  // Measured pager width (see WINDOW_WIDTH_FALLBACK) — the layout width, not
  // the window width, is what a page must be and what a swipe offset means.
  const [pageWidth, setPageWidth] = useState(WINDOW_WIDTH_FALLBACK);

  const handlePagerLayout = useCallback((e: LayoutChangeEvent) => {
    const width = e.nativeEvent.layout.width;
    if (!(width > 0)) return;
    setPageWidth(prev => (Math.abs(prev - width) < 0.5 ? prev : width));
  }, []);

  const total = greetings.length;
  const hasRegenerateSlot = !!onRegenerateSwipe;
  const pageCount = total + (hasRegenerateSlot ? 1 : 0);
  const clampedIndex = pageCount === 0 ? 0 : Math.min(index, pageCount - 1);
  const isRegeneratePage = hasRegenerateSlot && clampedIndex === total;
  const current = isRegeneratePage ? '' : (greetings[clampedIndex] ?? '');

  const goTo = useCallback(
    (next: number) => {
      const target = Math.max(0, Math.min(next, pageCount - 1));
      setIndex(target);
      if (scrollRef.current) {
        scrollRef.current.scrollTo({
          x: pageOffsetForIndex(target, pageWidth),
          animated: !reduceMotion,
        });
      }
      // Swiping/stepping past the last authored greeting lands on the
      // regenerate slot → dispatch (parent gates while greeting is the only
      // message).
      if (hasRegenerateSlot && target === total) {
        onRegenerateSwipe?.();
      }
    },
    [pageCount, pageWidth, reduceMotion, hasRegenerateSlot, onRegenerateSwipe],
  );

  const onMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const page = pageIndexFromOffset(e.nativeEvent.contentOffset.x, pageWidth);
      const clamped = Math.max(0, Math.min(page, pageCount - 1));
      setIndex(clamped);
      if (hasRegenerateSlot && clamped === total) {
        onRegenerateSwipe?.();
      }
    },
    [pageCount, pageWidth, hasRegenerateSlot, onRegenerateSwipe],
  );

  const renderRegenerateSlot = () => (
    <View testID="greeting-swiper-regenerate">
      {/* Shimmer skeleton — communicates the in-flight generation (no
          streaming; this is the sole latency affordance). */}
      <GreetingShimmer />
      <ThemedButton
        label={t('generateAnother')}
        icon="refresh"
        variant="ghost"
        onPress={() => onRegenerateSwipe?.()}
        testID="greeting-swiper-regenerate-button"
        style={styles.regenerateButton}
      />
    </View>
  );

  if (total === 0) {
    return null;
  }

  // A conversation has started → the delivered opening is just a message now.
  // Render it statically (with its active-opening marker) instead of a pager
  // whose chevrons cannot apply anything (audit row 6).
  if (!interactive) {
    return (
      <View style={styles.container} testID="greeting-swiper-static">
        <View style={styles.page} testID="greeting-swiper-page-0">
          <GreetingBubble
            text={greetings[0] ?? ''}
            charName={charName}
            userName={userName}
            theme={theme}
            label={activeLabel}
            live
          />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* D24: the prev/next chevrons + `n/total` indicator live in a FIXED
          header row at the TOP of the greeting panel. Below the bubble they
          jumped up/down whenever a greeting of a different length was shown. */}
      <View style={styles.controls} testID="greeting-swiper-header">
        <ThemedButton
          label=""
          icon="chevron-left"
          variant="ghost"
          onPress={() => goTo(index - 1)}
          disabled={clampedIndex <= 0}
          testID="greeting-swiper-prev"
          // Icon-only control: a screen reader needs a real name, and Maestro
          // can then target it by label instead of by testID.
          accessibilityLabel={t('previousOpening')}
          style={styles.chevron}
        />
        <ThemedText
          variant="muted"
          size={12}
          testID="greeting-swiper-indicator"
        >
          {t('swipeIndicator', { n: clampedIndex + 1, total })}
        </ThemedText>
        <ThemedButton
          label=""
          icon="chevron-right"
          variant="ghost"
          onPress={() => goTo(index + 1)}
          disabled={clampedIndex >= pageCount - 1}
          testID="greeting-swiper-next"
          accessibilityLabel={t('nextOpening')}
          style={styles.chevron}
        />
      </View>

      {reduceMotion ? (
        // Chevrons only — single static page, no swipe pager.
        <View testID="greeting-swiper-page" style={styles.page}>
          {isRegeneratePage ? (
            renderRegenerateSlot()
          ) : (
            <GreetingBubble
              text={current}
              charName={charName}
              userName={userName}
              theme={theme}
              label={clampedIndex === 0 ? activeLabel : null}
              live={clampedIndex === 0}
            />
          )}
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onLayout={handlePagerLayout}
          onMomentumScrollEnd={onMomentumScrollEnd}
          testID="greeting-swiper-pager"
        >
          {greetings.map((greeting, i) => (
            <View
              key={i}
              testID={`greeting-swiper-page-${i}`}
              style={[styles.page, { width: pageWidth }]}
            >
              <GreetingBubble
                text={greeting}
                charName={charName}
                userName={userName}
                theme={theme}
                label={i === 0 ? activeLabel : null}
                live={i === 0}
              />
            </View>
          ))}
          {hasRegenerateSlot && (
            <View
              key="regenerate"
              testID={`greeting-swiper-page-${total}`}
              style={[styles.page, { width: pageWidth }]}
            >
              {renderRegenerateSlot()}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  page: {
    paddingHorizontal: 2,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    // Fixed-height header row at the top of the greeting panel (D24).
    minHeight: 48,
  },
  chevron: {
    // ≥48 dp touch target (Android accessibility minimum). The icon stays 18 px
    // inside the box; the box IS the touchable, so no hitSlop is needed.
    height: 48,
    width: 48,
    alignSelf: 'center',
    paddingHorizontal: 0,
  },
  regenerateButton: {
    height: 36,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    marginTop: 8,
  },
});
