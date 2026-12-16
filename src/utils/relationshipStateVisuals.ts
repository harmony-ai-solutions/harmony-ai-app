/**
 * Relationship state colours — one distinct hue per engine tier badge,
 * derived with the active theme's surface/background/text tokens so the block
 * works in every shipped theme (dark and light).
 *
 * Hues (cool → warm): Familiar slate, Close blue, Trusted teal, Loyal (engine
 * id `devoted`) violet, Intimate magenta/pink, Love rose/red. Active pill colours are chosen to keep
 * text contrast at or above 4.5:1; inactive labels are dimmed tints of the same
 * hue.
 */

import type { Theme } from '../theme/types';
import { isLightColor } from './colorUtils';

export const RELATIONSHIP_STATES = [
  'familiar',
  'close',
  'trusted',
  'devoted',
  'intimate',
  'love',
] as const;

export type RelationshipStateKey = (typeof RELATIONSHIP_STATES)[number];

interface BaseStateColors {
  /** Filled pill colour used when this state is current. */
  active: string;
  /** Brighter tint used to derive the dimmed inactive label and glow. */
  soft: string;
}

const BASE_COLORS: Record<RelationshipStateKey, BaseStateColors> = {
  familiar: { active: '#475569', soft: '#94a3b8' },
  close: { active: '#1d4ed8', soft: '#60a5fa' },
  trusted: { active: '#0f766e', soft: '#2dd4bf' },
  devoted: { active: '#6d28d9', soft: '#a78bfa' },
  intimate: { active: '#a21caf', soft: '#f472b6' },
  love: { active: '#be123c', soft: '#fb7185' },
};

export interface RelationshipStateVisual {
  key: RelationshipStateKey;
  /** Filled pill background for the current state. */
  activeBackground: string;
  /** Readable text colour on the active pill (contrast >= 4.5:1). */
  activeText: string;
  /** Shadow colour for the soft glow (same colour as the pill). */
  glowColor: string;
  /** Plain muted, dimmed tint of this state's own hue for non-current states. */
  inactiveText: string;
}

function parseHex(hex: string): [number, number, number] {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) {
    h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  }
  if (h.length !== 6) return [0, 0, 0];
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  if ([r, g, b].some(n => Number.isNaN(n))) return [0, 0, 0];
  return [r, g, b];
}

function channelHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');
}

function toHex(r: number, g: number, b: number): string {
  return `#${channelHex(r)}${channelHex(g)}${channelHex(b)}`;
}

/** Linear blend of two hex colours (0 = a, 1 = b). */
export function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const w = Math.max(0, Math.min(1, t));
  return toHex(ar + (br - ar) * w, ag + (bg - ag) * w, ab + (bb - ab) * w);
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(value => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio between two hex colours. */
export function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function pickActiveText(background: string, lightTheme: boolean, textPrimary: string): string {
  const darkInk = lightTheme ? textPrimary : '#0b0f19';
  const whiteContrast = contrastRatio('#ffffff', background);
  const darkContrast = contrastRatio(darkInk, background);
  return whiteContrast >= darkContrast ? '#ffffff' : darkInk;
}

/**
 * Normalizes an engine `tier_badge` to one of the six displayed states.
 * `love_intimate` lights Love (the row shows these six only); empty or unknown
 * values highlight nothing.
 */
export function normalizeRelationshipState(
  level: string | null | undefined,
): RelationshipStateKey | null {
  const normalized = (level ?? '').trim().toLowerCase();
  if (normalized === 'love_intimate') return 'love';
  return (RELATIONSHIP_STATES as readonly string[]).includes(normalized)
    ? (normalized as RelationshipStateKey)
    : null;
}

/** Derives the full six-state visual table for the active theme. */
export function getRelationshipStateVisuals(
  theme: Theme,
): Record<RelationshipStateKey, RelationshipStateVisual> {
  const background = theme.colors.background;
  const lightTheme = isLightColor(background.surface ?? background.base);
  const textPrimary = theme.colors.text?.primary ?? '#f0edf6';
  const surface = background.surface;
  const base = background.base;

  const visuals = {} as Record<RelationshipStateKey, RelationshipStateVisual>;
  for (const key of RELATIONSHIP_STATES) {
    const { active, soft } = BASE_COLORS[key];

    // Blend a touch of the theme canvas into the pill so it sits in the active
    // theme; contrast is verified and corrected below if needed.
    let activeBackground = mixHex(active, base, lightTheme ? 0.04 : 0.1);
    let activeText = pickActiveText(activeBackground, lightTheme, textPrimary);

    if (contrastRatio(activeText, activeBackground) < 4.5) {
      activeBackground = active;
      activeText = pickActiveText(activeBackground, lightTheme, textPrimary);
    }
    if (contrastRatio(activeText, activeBackground) < 4.5) {
      // Push toward black/white only as a last resort so contrast is guaranteed.
      const target = activeText.toLowerCase() === '#ffffff' ? '#000000' : '#ffffff';
      for (let step = 1; step <= 10; step += 1) {
        const candidate = mixHex(active, target, step * 0.08);
        const candidateText = pickActiveText(candidate, lightTheme, textPrimary);
        if (contrastRatio(candidateText, candidate) >= 4.5) {
          activeBackground = candidate;
          activeText = candidateText;
          break;
        }
      }
    }

    const inactiveSource = lightTheme ? active : soft;
    const inactiveText = mixHex(inactiveSource, surface, lightTheme ? 0.25 : 0.35);

    visuals[key] = {
      key,
      activeBackground,
      activeText,
      glowColor: activeBackground,
      inactiveText,
    };
  }
  return visuals;
}
