/**
 * AvatarRenderSheet — "Lighting & shading" for the current character's active
 * avatar (phase 14-3, extended by phase 15-4, stage 0.10.0).
 *
 * A bottom sheet over the stage (the screen keeps the stage above it), with
 * one main button "Done". Every control writes straight through `onChange`
 * (the screen stores the overrides and broadcasts `setRender`); the values
 * shown are the resolved effective settings of `mergeRender(authored,
 * overrides)` from the shared stage package, so style-dependent defaults such
 * as Toon's are never duplicated here.
 *
 * The three style icons are drawn vector primitives (a smooth shaded ball, the
 * same ball in two flat bands, and two bands with an outline in the part's own
 * colour); no character is drawn.
 */

import React, { useRef, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import Slider from '@react-native-community/slider';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  resolveRenderSettings,
  type RenderLightDirection,
  type RenderSettings,
  type RenderStyle,
} from '@soulbitsai/avatar-stage';

import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { ThemedButton } from '../themed/ThemedButton';
import { AvatarChip } from './AvatarChip';
import { hapticLightPress } from '../../utils/haptics';
import {
  RENDER_CAST_SHADOWS_CHOICES,
  RENDER_DIRECTION_CHOICES,
  RENDER_LIGHT_HEIGHT_CHOICES,
  RENDER_OUTLINE_CHOICES,
  RENDER_OUTLINE_COLOR_CHOICES,
  RENDER_RIM_CHOICES,
  RENDER_SHADOW_COLOR_CHOICES,
  RENDER_SHADOW_TYPE_CHOICES,
  RENDER_STYLE_CHOICES,
  RENDER_WARMTH_CHOICES,
  effectiveRenderSettings,
  hasRenderSettings,
  lightHeightChoiceForValue,
  outlineChoiceForWidth,
  outlineColorChoiceForMode,
  patchRenderSettings,
  patchShadowColor,
  rimChoiceForValue,
  shadowColorChoiceForSettings,
  warmthChoiceForColor,
  type RenderShadowColorChoice,
} from '../../utils/avatarRenderUtils';

export interface AvatarRenderSheetProps {
  visible: boolean;
  /** The avatar's own authored settings (`{}` when none). */
  authored: RenderSettings;
  /** The stored per-avatar overrides (`{}` when unchanged). */
  overrides: RenderSettings;
  /**
   * The built-in style the preview stage reports for this model (stage
   * 0.12.1, D309). Used only when neither `authored` nor `overrides` names a
   * style; `null` keeps Soft (`pbr`) as the fallback.
   */
  builtInStyle?: RenderStyle | null;
  /** Called with the next complete override set on every control change. */
  onChange: (next: RenderSettings) => void;
  /** "Use the avatar's own settings": clear this avatar's changes. */
  onReset: () => void;
  /** "Done": close the sheet. */
  onDone: () => void;
  /** The preview stage's current view (Body by default). */
  previewView?: 'face' | 'body';
  /** Face / Body switch; applies to the screen's preview stage only. */
  onPreviewViewChange?: (view: 'face' | 'body') => void;
}

/** A small drawn ball: smooth (Soft), two bands (Toon), or two bands + outline (Anime). */
export const ShadingStyleIcon: React.FC<{
  style: RenderStyle;
  size?: number;
  testID?: string;
}> = ({ style, size = 28, testID }) => {
  const half = size / 2;
  if (style === 'anime') {
    const borderWidth = Math.max(1.5, Math.round(size * 0.065));
    return (
      <View
        testID={testID}
        pointerEvents="none"
        style={[
          styles.ball,
          {
            width: size,
            height: size,
            borderRadius: half,
            borderWidth,
            borderColor: '#8e5666',
            backgroundColor: '#f2d8c8',
          },
        ]}
      >
        <View
          style={[
            styles.toonBand,
            {
              height: Math.round(size * 0.42),
              backgroundColor: '#c98c96',
            },
          ]}
        />
      </View>
    );
  }
  if (style === 'toon') {
    return (
      <View
        testID={testID}
        pointerEvents="none"
        style={[
          styles.ball,
          {
            width: size,
            height: size,
            borderRadius: half,
            backgroundColor: '#f2d8c8',
          },
        ]}
      >
        <View
          style={[
            styles.toonBand,
            {
              height: Math.round(size * 0.46),
              backgroundColor: '#b87f8d',
            },
          ]}
        />
      </View>
    );
  }
  return (
    <LinearGradient
      testID={testID}
      pointerEvents="none"
      colors={['#ffffff', '#c7cddb', '#7f8799']}
      start={{ x: 0.25, y: 0.15 }}
      end={{ x: 0.85, y: 0.95 }}
      style={[styles.ball, { width: size, height: size, borderRadius: half }]}
    >
      <View
        style={[
          styles.ballHighlight,
          {
            width: Math.round(size * 0.22),
            height: Math.round(size * 0.16),
            borderRadius: Math.round(size * 0.08),
          },
        ]}
      />
    </LinearGradient>
  );
};

export const AvatarRenderSheet: React.FC<AvatarRenderSheetProps> = ({
  visible,
  authored,
  overrides,
  builtInStyle = null,
  onChange,
  onReset,
  onDone,
  previewView = 'body',
  onPreviewViewChange,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(0);
  // Latest overrides across rapid calls in the same tick (sliders fire several
  // value updates before React re-renders).
  const overridesRef = useRef(overrides);
  overridesRef.current = overrides;

  if (!visible || !theme) return null;

  const accent = theme.colors.accent.primary;
  const effective = effectiveRenderSettings(authored, overrides);
  const resolved = resolveRenderSettings(effective, builtInStyle ?? undefined);
  const outlineChoice = outlineChoiceForWidth(resolved.outline.width);
  const outlineColorChoice = outlineColorChoiceForMode(resolved.outline.colorMode);
  const rimChoice = rimChoiceForValue(resolved.shading.rim);
  const shadowColorChoice = shadowColorChoiceForSettings(resolved.style, effective);
  const warmthChoice = warmthChoiceForColor(resolved.light.color);
  const lightHeightChoice = lightHeightChoiceForValue(resolved.light.height);
  const hasOverrides = hasRenderSettings(overrides);

  const commit = (next: RenderSettings) => {
    overridesRef.current = next;
    onChange(next);
  };

  const patch = (nextPatch: RenderSettings) => {
    hapticLightPress();
    commit(patchRenderSettings(overridesRef.current, nextPatch));
  };

  const chooseShadowColor = (choice: RenderShadowColorChoice) => {
    hapticLightPress();
    const style = resolveRenderSettings(
      effectiveRenderSettings(authored, overridesRef.current),
      builtInStyle ?? undefined,
    ).style;
    commit(patchShadowColor(overridesRef.current, style, choice));
  };

  return (
    <View
      style={[styles.overlay, { backgroundColor: theme.colors.background.base }]}
      pointerEvents="box-none"
      testID="render-sheet"
    >
      <View
        style={[
          styles.panel,
          {
            paddingBottom: 12 + insets.bottom,
            backgroundColor: theme.colors.background.surface,
            borderColor: theme.colors.border.default + '66',
          },
        ]}
      >
        <View
          testID="render-sheet-header"
          onLayout={event => setHeaderHeight(event.nativeEvent.layout.height)}
          style={[
            styles.header,
            { backgroundColor: theme.colors.background.surface },
          ]}
        >
          <ThemedText size={17} weight="bold" style={styles.title}>
            {t('render.title')}
          </ThemedText>

          {/* Face / Body: acts on the appearances screen's preview stage only. */}
          <View style={styles.viewSwitchRow}>
            {(['face', 'body'] as const).map(view => (
              <AvatarChip
                key={view}
                label={t(`render.view.${view}`)}
                selected={previewView === view}
                accessibilityRole="radio"
                accessibilityLabel={t(
                  view === 'face' ? 'render.view.showFace' : 'render.view.showBody',
                )}
                onPress={() => onPreviewViewChange?.(view)}
                testID={`render-view-${view}`}
              />
            ))}
          </View>
        </View>

        <ScrollView
          testID="render-sheet-scroll"
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingTop: headerHeight + 8 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* ── Shading: style ── */}
          <ThemedText size={14} weight="medium">
            {t('render.sections.shading')}
          </ThemedText>
          <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
            {t('render.style.label')}
          </ThemedText>
          <View style={styles.styleRow}>
            {RENDER_STYLE_CHOICES.map(style => {
              const selected = resolved.style === style;
              const testID =
                style === 'pbr' ? 'render-style-soft' : `render-style-${style}`;
              const labelKey = style === 'pbr' ? 'soft' : style;
              const label = t(`render.style.${labelKey}`);
              return (
                <TouchableOpacity
                  key={style}
                  onPress={() => patch({ style })}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={label}
                  testID={testID}
                  style={[
                    styles.styleOption,
                    {
                      borderColor: selected ? accent : theme.colors.border.default + '66',
                      borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth,
                      backgroundColor: selected
                        ? accent + '1F'
                        : theme.colors.background.elevated,
                    },
                  ]}
                >
                  <ShadingStyleIcon
                    style={style}
                    size={30}
                    testID={`${testID}-icon`}
                  />
                  <ThemedText
                    size={13}
                    weight={selected ? 'medium' : 'normal'}
                    style={{ color: selected ? accent : theme.colors.text.primary }}
                  >
                    {label}
                  </ThemedText>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* ── Shadow ── */}
          <ThemedText size={14} weight="medium">
            {t('render.sections.shadow')}
          </ThemedText>
          <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
            {t('render.shadow.hint')}
          </ThemedText>
          <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
            {t('render.shadow.type')}
          </ThemedText>
          <View style={styles.chipRow}>
            {RENDER_SHADOW_TYPE_CHOICES.map(type => (
              <AvatarChip
                key={type}
                label={t(`render.shadow.types.${type}`)}
                selected={resolved.shading.type === type}
                accessibilityRole="radio"
                onPress={() => patch({ shading: { type } })}
                testID={`render-shadow-type-${type}`}
              />
            ))}
          </View>
          <View style={styles.sliderHeader}>
            <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
              {t('render.shadow.density')}
            </ThemedText>
            <ThemedText size={12} style={{ color: theme.colors.text.muted }}>
              {`${Math.round(resolved.shading.density * 100)}%`}
            </ThemedText>
          </View>
          <Slider
            style={styles.slider}
            minimumValue={0}
            maximumValue={1}
            step={0.05}
            value={resolved.shading.density}
            onValueChange={value => patch({ shading: { density: value } })}
            minimumTrackTintColor={accent}
            maximumTrackTintColor={theme.colors.border.default}
            thumbTintColor={accent}
            accessibilityLabel={t('render.shadow.density')}
            testID="render-shadow-density"
          />
          <View style={styles.sliderHeader}>
            <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
              {t('render.shadow.edge')}
            </ThemedText>
            <ThemedText size={12} style={{ color: theme.colors.text.muted }}>
              {`${t('render.shadow.edgeCrisp')} – ${t('render.shadow.edgeSoft')}`}
            </ThemedText>
          </View>
          <Slider
            style={styles.slider}
            minimumValue={0}
            maximumValue={1}
            step={0.05}
            value={resolved.shading.softness}
            onValueChange={value => patch({ shading: { softness: value } })}
            minimumTrackTintColor={accent}
            maximumTrackTintColor={theme.colors.border.default}
            thumbTintColor={accent}
            accessibilityLabel={t('render.shadow.edge')}
            testID="render-shadow-edge"
          />
          <View style={styles.sliderHeader}>
            <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
              {t('render.shadow.darkness')}
            </ThemedText>
            <ThemedText size={12} style={{ color: theme.colors.text.muted }}>
              {`${t('render.shadow.darknessLight')} – ${t('render.shadow.darknessDark')}`}
            </ThemedText>
          </View>
          <Slider
            style={styles.slider}
            minimumValue={0}
            maximumValue={1}
            step={0.05}
            value={resolved.shading.depth}
            onValueChange={value => patch({ shading: { depth: value } })}
            minimumTrackTintColor={accent}
            maximumTrackTintColor={theme.colors.border.default}
            thumbTintColor={accent}
            accessibilityLabel={t('render.shadow.darkness')}
            testID="render-shadow-depth"
          />

          {/* ── Outline ── */}
          <ThemedText size={14} weight="medium">
            {t('render.sections.outline')}
          </ThemedText>
          <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
            {t('render.outline.hint')}
          </ThemedText>
          <View style={styles.chipRow}>
            {RENDER_OUTLINE_CHOICES.map(choice => (
              <AvatarChip
                key={choice.key}
                label={t(`render.outline.${choice.key}`)}
                selected={outlineChoice === choice.key}
                accessibilityRole="radio"
                onPress={() => patch({ outline: { width: choice.width } })}
                testID={`render-outline-${choice.key}`}
              />
            ))}
          </View>
          <View style={styles.sliderHeader}>
            <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
              {t('render.outline.density')}
            </ThemedText>
            <ThemedText size={12} style={{ color: theme.colors.text.muted }}>
              {`${Math.round(resolved.outline.density * 100)}%`}
            </ThemedText>
          </View>
          <Slider
            style={styles.slider}
            minimumValue={0}
            maximumValue={1}
            step={0.05}
            value={resolved.outline.density}
            onValueChange={value => patch({ outline: { density: value } })}
            minimumTrackTintColor={accent}
            maximumTrackTintColor={theme.colors.border.default}
            thumbTintColor={accent}
            accessibilityLabel={t('render.outline.density')}
            testID="render-outline-density"
          />

          {/* ── Light ── */}
          <ThemedText size={14} weight="medium">
            {t('render.sections.light')}
          </ThemedText>
          <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
            {t('render.light.rim')}
          </ThemedText>
          <View style={styles.chipRow}>
            {RENDER_RIM_CHOICES.map(choice => (
              <AvatarChip
                key={choice.key}
                label={t(`render.light.rimOptions.${choice.key}`)}
                selected={rimChoice === choice.key}
                accessibilityRole="radio"
                onPress={() => patch({ shading: { rim: choice.value } })}
                testID={`render-rim-${choice.key}`}
              />
            ))}
          </View>
          <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
            {t('render.light.from')}
          </ThemedText>
          <View style={styles.chipRow}>
            {RENDER_DIRECTION_CHOICES.map((direction: RenderLightDirection) => (
              <AvatarChip
                key={direction}
                label={t(`render.light.direction.${direction}`)}
                selected={resolved.light.direction === direction}
                accessibilityRole="radio"
                onPress={() => patch({ light: { direction } })}
                testID={`render-light-${direction}`}
              />
            ))}
          </View>
          <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
            {t('render.light.castShadows')}
          </ThemedText>
          <View style={styles.chipRow}>
            {RENDER_CAST_SHADOWS_CHOICES.map(mode => (
              <AvatarChip
                key={mode}
                label={t(`render.light.castShadowsOptions.${mode}`)}
                selected={resolved.light.shadows === mode}
                accessibilityRole="radio"
                onPress={() => patch({ light: { shadows: mode } })}
                testID={`render-cast-shadows-${mode}`}
              />
            ))}
          </View>
          <View style={styles.sliderHeader}>
            <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
              {t('render.light.brightness')}
            </ThemedText>
            <ThemedText size={12} style={{ color: theme.colors.text.muted }}>
              {`${Math.round(resolved.light.strength * 100)}%`}
            </ThemedText>
          </View>
          <Slider
            style={styles.slider}
            minimumValue={0}
            maximumValue={2}
            step={0.05}
            value={resolved.light.strength}
            onValueChange={value => patch({ light: { strength: value } })}
            minimumTrackTintColor={accent}
            maximumTrackTintColor={theme.colors.border.default}
            thumbTintColor={accent}
            accessibilityLabel={t('render.light.brightness')}
            testID="render-brightness"
          />
          <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
            {t('render.light.warmth')}
          </ThemedText>
          <View style={styles.chipRow}>
            {RENDER_WARMTH_CHOICES.map(choice => (
              <AvatarChip
                key={choice.key}
                label={t(`render.light.warmthOptions.${choice.key}`)}
                selected={warmthChoice === choice.key}
                accessibilityRole="radio"
                onPress={() => patch({ light: { color: choice.color } })}
                testID={`render-warmth-${choice.key}`}
              />
            ))}
          </View>

          {/* ── Details ── */}
          <TouchableOpacity
            onPress={() => {
              hapticLightPress();
              setDetailsOpen(open => !open);
            }}
            accessibilityRole="button"
            accessibilityState={{ expanded: detailsOpen }}
            accessibilityLabel={t('render.details')}
            testID="render-details"
            style={[
              styles.detailsButton,
              {
                borderColor: theme.colors.border.default + '66',
                backgroundColor: theme.colors.background.elevated,
              },
            ]}
          >
            <ThemedText size={14} weight="medium">
              {t('render.details')}
            </ThemedText>
            <Icon
              name={detailsOpen ? 'chevron-up' : 'chevron-down'}
              size={20}
              color={theme.colors.text.secondary}
            />
          </TouchableOpacity>
          {detailsOpen ? (
            <View style={styles.detailsBody}>
              <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
                {t('render.light.height')}
              </ThemedText>
              <View style={styles.chipRow}>
                {RENDER_LIGHT_HEIGHT_CHOICES.map(choice => (
                  <AvatarChip
                    key={choice.key}
                    label={t(`render.light.heightOptions.${choice.key}`)}
                    selected={lightHeightChoice === choice.key}
                    accessibilityRole="radio"
                    onPress={() => patch({ light: { height: choice.value } })}
                    testID={`render-light-height-${choice.key}`}
                  />
                ))}
              </View>
              <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
                {t('render.shadow.reach')}
              </ThemedText>
              <Slider
                style={styles.slider}
                minimumValue={0}
                maximumValue={2}
                step={0.05}
                value={resolved.shading.reach}
                onValueChange={value => patch({ shading: { reach: value } })}
                minimumTrackTintColor={accent}
                maximumTrackTintColor={theme.colors.border.default}
                thumbTintColor={accent}
                accessibilityLabel={t('render.shadow.reach')}
                testID="render-shadow-reach"
              />
              <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
                {t('render.shadow.color')}
              </ThemedText>
              <View style={styles.chipRow}>
                {RENDER_SHADOW_COLOR_CHOICES.map(choice => (
                  <AvatarChip
                    key={choice.key}
                    label={t(`render.shadow.tint.${choice.key}`)}
                    selected={shadowColorChoice === choice.key}
                    accessibilityRole="radio"
                    onPress={() => chooseShadowColor(choice.key)}
                    testID={`render-shadow-color-${choice.key}`}
                    aliasTestID={
                      choice.key === 'hers' ? undefined : `render-tint-${choice.key}`
                    }
                  />
                ))}
              </View>
              <ThemedText size={13} style={{ color: theme.colors.text.secondary }}>
                {t('render.outline.color')}
              </ThemedText>
              <View style={styles.chipRow}>
                {RENDER_OUTLINE_COLOR_CHOICES.map(choice => (
                  <AvatarChip
                    key={choice.key}
                    label={t(`render.outline.colorChoices.${choice.key}`)}
                    selected={outlineColorChoice === choice.key}
                    accessibilityRole="radio"
                    onPress={() => patch({ outline: { colorMode: choice.mode } })}
                    testID={`render-outline-color-${choice.key}`}
                  />
                ))}
              </View>
            </View>
          ) : null}
        </ScrollView>

        <View
          style={[
            styles.footer,
            { borderTopColor: theme.colors.border.default + '55' },
          ]}
        >
          <TouchableOpacity
            onPress={() => {
              if (!hasOverrides) return;
              hapticLightPress();
              overridesRef.current = {};
              onReset();
            }}
            disabled={!hasOverrides}
            accessibilityRole="button"
            accessibilityState={{ disabled: !hasOverrides }}
            accessibilityLabel={t('render.reset')}
            testID="render-reset"
            style={[
              styles.resetButton,
              {
                borderColor: theme.colors.border.default,
                opacity: hasOverrides ? 1 : 0.45,
              },
            ]}
          >
            <ThemedText
              size={13}
              numberOfLines={2}
              style={{ color: theme.colors.text.secondary, textAlign: 'center' }}
            >
              {t('render.reset')}
            </ThemedText>
          </TouchableOpacity>
          <ThemedButton
            label={t('render.done')}
            onPress={onDone}
            testID="render-done"
            style={styles.doneButton}
          />
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
  },
  panel: {
    flex: 1,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 8,
  },
  title: {
    marginBottom: 0,
  },
  viewSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    gap: 6,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  styleRow: {
    flexDirection: 'row',
    gap: 10,
  },
  styleOption: {
    flex: 1,
    minHeight: 64,
    minWidth: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  ball: {
    overflow: 'hidden',
    alignItems: 'flex-start',
    justifyContent: 'flex-start',
  },
  toonBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  ballHighlight: {
    position: 'absolute',
    top: '18%',
    left: '22%',
    backgroundColor: 'rgba(255,255,255,0.65)',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  sliderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  slider: {
    width: '100%',
    height: 44,
  },
  detailsButton: {
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 4,
  },
  detailsBody: {
    gap: 6,
    paddingTop: 2,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  resetButton: {
    flex: 1,
    minHeight: 44,
    minWidth: 44,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  doneButton: {
    flex: 1,
  },
});
