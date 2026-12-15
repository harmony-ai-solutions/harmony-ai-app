/**
 * ProfileDossierParts — presentational building blocks for Direction B
 * (Dossier / Collectible) on the AI character profile screen.
 *
 *   - DossierPortraitCard  framed 226 dp portrait with 7 dp gradient frame,
 *                          corner ticks, bottom scrim and overlapping glass
 *                          name plate (eyebrow from tags, 23 sp name, tagline)
 *   - SectionJumpStrip     sticky glass quick-jump pill strip (tap-to-jump,
 *                          no scroll-spy)
 *   - BioPanel             magenta-tinted gradient panel wrapper for
 *                          <CharacterDescription variant="panel" />
 *   - DossierSectionCard   glass card with gradient hairline + diamond header
 *                          used by Gallery / Forks / Details / Owner tools
 */

import React from 'react';
import {
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  ViewStyle,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import { useAppTheme } from '../../contexts/ThemeContext';
import { hexToRgba } from '../../utils/colorUtils';
import { hapticLightPress } from '../../utils/haptics';
import { deriveTagline } from '../../utils/descriptionFormat';
import { CharacterPortrait } from '../character-card/CharacterPortrait';

const BRAND_GRADIENT: [string, string] = ['#8f3ba7', '#7c3aed'];

/**
 * Scroll destination for a quick-jump tap: the section's measured content
 * offset minus the sticky strip height (so the section header isn't hidden
 * under the strip). Returns null when the section is absent / not measured.
 */
export function jumpScrollTarget(
  sectionY: number | null | undefined,
  stripHeight: number,
): number | null {
  if (typeof sectionY !== 'number' || !Number.isFinite(sectionY)) return null;
  return Math.max(0, sectionY - stripHeight - 4);
}

// ── DossierPortraitCard ────────────────────────────────────────────────

export interface DossierPortraitCardProps {
  name: string;
  imageUri: string | null;
  tags: string[];
  description: string;
  testID?: string;
}

export const DossierPortraitCard: React.FC<DossierPortraitCardProps> = ({
  name,
  imageUri,
  tags,
  description,
  testID,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary = theme.colors.accent.secondary ?? accent;
  const eyebrow = tags.slice(0, 2).join(' · ');
  const tagline =
    description.trim().length > 90 ? deriveTagline(description, name) : '';
  const showTagline = tagline.length > 0;

  return (
    <LinearGradient
      colors={[
        'rgba(255,255,255,0.58)',
        hexToRgba(accent, 0.48),
        hexToRgba(accentSecondary, 0.38),
      ]}
      start={{ x: 0.1, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.portraitFrame}
    >
      <View
        style={[
          styles.portraitBox,
          { backgroundColor: theme.colors.background.surface },
        ]}
      >
        <CharacterPortrait
          uri={imageUri}
          name={name}
          style={StyleSheet.absoluteFill}
          monogramSize={62}
          cropAnchorY={0.12}
          testID={testID}
        />

        {/* Bottom scrim */}
        <LinearGradient
          colors={[
            'rgba(11,15,25,0.20)',
            'rgba(11,15,25,0)',
            'rgba(11,15,25,0)',
            'rgba(11,15,25,0.42)',
          ]}
          locations={[0, 0.24, 0.54, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />

        {/* Corner ticks — decorative */}
        <View
          style={[styles.tick, styles.tickTL]}
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no"
        />
        <View
          style={[styles.tick, styles.tickTR]}
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no"
        />

        {/* Glass name plate */}
        <View style={styles.plate} testID="ai-profile-name-plate">
          {eyebrow ? (
            <View style={styles.eyebrowRow}>
              <LinearGradient
                colors={[theme.colors.accent.primaryHover ?? accent, theme.colors.accent.secondaryHover ?? accentSecondary]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.eyebrowDiamond}
              />
              <Text
                style={[styles.eyebrowText, styles.plateOverPhotoEyebrow]}
                numberOfLines={1}
              >
                {eyebrow}
              </Text>
            </View>
          ) : null}
          <Text
            style={[styles.plateName, styles.plateOverPhotoText]}
            numberOfLines={2}
            testID="ai-profile-name"
          >
            {name}
          </Text>
          {showTagline ? (
            <Text
              style={[styles.plateTagline, styles.plateOverPhotoTagline]}
              numberOfLines={1}
              ellipsizeMode="tail"
              testID="ai-profile-tagline"
            >
              {tagline}
            </Text>
          ) : null}
        </View>
      </View>
    </LinearGradient>
  );
};

// ── SectionJumpStrip ───────────────────────────────────────────────────

export interface JumpSection {
  key: string;
  label: string;
}

export interface SectionJumpStripProps {
  sections: JumpSection[];
  activeKey: string | null;
  onJump: (key: string) => void;
  testID?: string;
  onLayout?: (event: any) => void;
}

export const SectionJumpStrip: React.FC<SectionJumpStripProps> = ({
  sections,
  activeKey,
  onJump,
  testID = 'profile-jump-strip',
  onLayout,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;

  const base = theme.colors.background.base;

  return (
    <View
      style={[
        styles.jumpStrip,
        {
          // Fully opaque in BOTH themes so scrolled content never ghosts
          // through behind the pills; a hairline edge separates it from content.
          backgroundColor: base,
          borderBottomColor: hexToRgba(theme.colors.text.primary, 0.12),
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.12,
          shadowRadius: 4,
          elevation: 3,
        },
      ]}
      testID={testID}
      onLayout={onLayout}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.jumpContent}
        keyboardShouldPersistTaps="handled"
      >
        {sections.map(section => {
          const active = section.key === activeKey;
          return (
            <TouchableOpacity
              key={section.key}
              onPress={() => {
                hapticLightPress();
                onJump(section.key);
              }}
              activeOpacity={0.8}
              hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={section.label}
              testID={`profile-jump-${section.key}`}
              style={styles.jumpHit}
            >
              {active ? (
                <LinearGradient
                  colors={BRAND_GRADIENT}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.jumpPill}
                >
                  <Text style={[styles.jumpText, styles.jumpTextActive]}>
                    {section.label}
                  </Text>
                </LinearGradient>
              ) : (
                <View
                  style={[
                    styles.jumpPill,
                    {
                      backgroundColor: hexToRgba(theme.colors.text.primary, 0.06),
                      borderColor: hexToRgba(theme.colors.text.primary, 0.14),
                      borderWidth: 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.jumpText,
                      { color: theme.colors.text.secondary },
                    ]}
                  >
                    {section.label}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
};

// ── BioPanel ───────────────────────────────────────────────────────────

export interface BioPanelProps {
  children: React.ReactNode;
  /** When provided, renders the standard diamond + uppercase title head. */
  headTitle?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export const BioPanel: React.FC<BioPanelProps> = ({
  children,
  headTitle,
  testID = 'ai-profile-bio-panel',
  style,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary = theme.colors.accent.secondary ?? accent;

  return (
    <LinearGradient
      colors={[
        hexToRgba(accent, 0.22),
        hexToRgba(accentSecondary, 0.14),
        hexToRgba(theme.colors.background.elevated, 0.8),
      ]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        styles.bioPanel,
        { borderColor: hexToRgba(accent, 0.36) },
        style,
      ]}
      testID={testID}
    >
      {headTitle ? (
        <View style={styles.sectionHead}>
          <LinearGradient
            colors={[theme.colors.accent.primaryHover ?? accent, theme.colors.accent.secondaryHover ?? accentSecondary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.diamond}
          />
          <Text
            style={[styles.sectionTitle, { color: theme.colors.text.primary }]}
            accessibilityRole="header"
          >
            {headTitle}
          </Text>
        </View>
      ) : null}
      {children}
    </LinearGradient>
  );
};

// ── DossierSectionCard ─────────────────────────────────────────────────

export interface DossierSectionCardProps {
  title: string;
  meta?: string;
  children: React.ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export const DossierSectionCard: React.FC<DossierSectionCardProps> = ({
  title,
  meta,
  children,
  testID,
  style,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary = theme.colors.accent.secondary ?? accent;

  return (
    <LinearGradient
      colors={[
        'rgba(255,255,255,0.28)',
        hexToRgba(accent, 0.24),
      ]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.sectionCardShell, style]}
      testID={testID}
    >
      <View
        style={[
          styles.sectionCardInner,
          { backgroundColor: theme.colors.background.surface },
        ]}
      >
        <View style={styles.sectionHead}>
          <LinearGradient
            colors={[theme.colors.accent.primaryHover ?? accent, theme.colors.accent.secondaryHover ?? accentSecondary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.diamond}
          />
          <Text
            style={[styles.sectionTitle, { color: theme.colors.text.primary }]}
            accessibilityRole="header"
          >
            {title}
          </Text>
          {meta ? (
            <Text
              style={[styles.sectionMeta, { color: theme.colors.text.muted }]}
            >
              {meta}
            </Text>
          ) : null}
        </View>
        {children}
      </View>
    </LinearGradient>
  );
};

const styles = StyleSheet.create({
  // Portrait card
  portraitFrame: {
    borderRadius: 24,
    padding: 7,
    shadowColor: '#8f3ba7',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.28,
    shadowRadius: 18,
    elevation: 8,
  },
  portraitBox: {
    height: 226,
    borderRadius: 17,
    overflow: 'hidden',
  },
  tick: {
    position: 'absolute',
    width: 13,
    height: 13,
    borderColor: 'rgba(255,255,255,0.62)',
  },
  tickTL: {
    top: 9,
    left: 9,
    borderTopWidth: 1.5,
    borderLeftWidth: 1.5,
    borderTopLeftRadius: 3,
  },
  tickTR: {
    top: 9,
    right: 9,
    borderTopWidth: 1.5,
    borderRightWidth: 1.5,
    borderTopRightRadius: 3,
  },
  plate: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    borderRadius: 14,
    paddingTop: 9,
    paddingBottom: 10,
    paddingHorizontal: 13,
    backgroundColor: 'rgba(9,12,23,0.82)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.17)',
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  eyebrowDiamond: {
    width: 5,
    height: 5,
    transform: [{ rotate: '45deg' }],
  },
  eyebrowText: {
    flex: 1,
    fontSize: 9.5,
    lineHeight: 13,
    letterSpacing: 1.8,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  // The name plate is always dark glass over the photo, so its text stays
  // light on both dark and light themes (mockup over-photo colours).
  plateOverPhotoText: {
    color: '#f8f6fd',
  },
  plateOverPhotoEyebrow: {
    color: '#e2bff3',
  },
  plateOverPhotoTagline: {
    color: '#cfc8e2',
  },
  plateName: {
    marginTop: 3,
    fontSize: 23,
    lineHeight: 26,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  plateTagline: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  // Jump strip
  jumpStrip: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 5,
  },
  jumpContent: {
    paddingHorizontal: 16,
    paddingTop: 5,
    gap: 6,
    alignItems: 'center',
  },
  jumpHit: {
    borderRadius: 999,
  },
  jumpPill: {
    minHeight: 34,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpText: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.15,
  },
  jumpTextActive: {
    color: '#fff',
    fontWeight: '700',
  },
  // Bio panel
  bioPanel: {
    borderRadius: 20,
    paddingTop: 14,
    paddingHorizontal: 15,
    paddingBottom: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  // Shared section head
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  diamond: {
    width: 7,
    height: 7,
    borderRadius: 1,
    transform: [{ rotate: '45deg' }],
  },
  sectionTitle: {
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 1.9,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  sectionMeta: {
    marginLeft: 'auto',
    fontSize: 11,
    letterSpacing: 0.1,
  },
  // Section card
  sectionCardShell: {
    borderRadius: 20,
    padding: 1,
  },
  sectionCardInner: {
    borderRadius: 19,
    paddingTop: 14,
    paddingBottom: 14,
    paddingHorizontal: 15,
  },
});

export default DossierPortraitCard;
