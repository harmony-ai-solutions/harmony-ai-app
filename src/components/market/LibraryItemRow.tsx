/**
 * LibraryItemRow — a row in My Library showing an owned asset.
 *
 * Renders the SIX-KIND wire taxonomy (Phase 09.1, D-MKT-15): the kind icon chip
 * comes from `contentKindIcon`, the kind label from `listingKindLabelKey`, and
 * the acquisition badge from the ownership row (`purchase` / `free` / `own`).
 *
 * Layout contract (UI-SPEC Surface 2 §B, row chrome unchanged):
 *   [icon chip] [title (1 line, ellipsized) + kind label] [acquisition badge]
 *
 * A long title ellipsizes on ONE line so it can never displace the badge.
 */
import React from 'react';
import { Pressable, View, Text, StyleSheet } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { hexToRgba } from '../../utils/colorUtils';
import {
  contentKindIcon,
  listingKindLabelKey,
  type MarketplaceListingKind,
} from '../../utils/marketTypes';
import { FreeBadge } from './FreeBadge';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

/** How the entry was obtained — the wire's `OwnedLibraryEntry.kind`. */
export type LibraryAcquisitionKind = 'purchase' | 'free' | 'own';

interface LibraryItemRowProps {
  title: string;
  /**
   * True when the listing this copy came from has been removed from the Market
   * (phase 09.2, UI-SPEC A8 / Surface 6).
   *
   * BUYER TREATMENT — deliberately INFO-colored, never error-colored. The
   * buyer's copy is theirs regardless of what happened to the listing
   * (D-MKT-04 / D-ECO-10: grandfathering is architectural — once the content
   * syncs into the encrypted engine DB the server cannot reach it). A red badge
   * here would falsely signal a loss that is not happening.
   *
   * Optional and defaulting to false so a caller that cannot resolve the
   * status renders the row NORMALLY with no label, rather than a fabricated
   * error state (UI-SPEC A8 error row).
   */
  removedFromMarket?: boolean;
  /**
   * Delivered asset kind — the SIX-KIND wire taxonomy (Phase 09.1, D-MKT-15).
   * The legacy `'text'` value is tolerated because pre-09.1 library rows
   * persisted it; `contentKindIcon` renders it as a `text_pack`.
   *
   * Optional because `ContentAsset.kind` is optional on the seam (the presigned
   * asset endpoint carries no kind). A library row that genuinely cannot name
   * its kind renders the title with NO kind label rather than a guessed one.
   */
  kind?: MarketplaceListingKind | 'text';
  /** How the entry was obtained (badge). */
  acquiredKind?: LibraryAcquisitionKind;
  /** Secondary line under the title (usually the acquisition date). */
  acquiredLabel?: string;
  /**
   * True when a newer MODERATOR-APPROVED version of this owned content exists
   * (Option D). Renders a quiet, neutral "Update available" affordance.
   *
   * IT IS AN OFFER, NEVER AN ACTION. Nothing moves until the user taps it and
   * confirms; the row never updates itself. Optional/defaulting to false so a
   * caller that cannot resolve the flag renders the row normally rather than
   * fabricating an offer.
   */
  updateAvailable?: boolean;
  /** True while the opt-in request is in flight (shows a spinner, blocks re-tap). */
  updating?: boolean;
  /** Invoked when the user asks to fetch the newest approved version. */
  onUpdate?: () => void;
  onPress?: () => void;
  t?: (key: string) => string;
}

/** The acquisition badge copy key for a given ownership kind. */
function acquisitionBadgeKey(kind: LibraryAcquisitionKind | undefined): string {
  if (kind === 'purchase') return 'purchaseBadge';
  if (kind === 'free') return 'freeBadge';
  return 'ownedBadge';
}

export const LibraryItemRow: React.FC<LibraryItemRowProps> = ({
  title,
  kind,
  acquiredKind,
  acquiredLabel,
  removedFromMarket = false,
  updateAvailable = false,
  updating = false,
  onUpdate,
  onPress,
  t,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  // Info, not error: the buyer keeps the copy either way.
  const infoColor =
    (theme.colors.status as { info?: string } | undefined)?.info ??
    theme.colors.text.secondary;

  const resolvedKind = kind === 'text' ? 'text_pack' : kind;
  // Never guess a family. An unresolvable kind renders no label at all — an
  // empty string is honest; "Characters" would not be.
  const kindKey = resolvedKind ? listingKindLabelKey(resolvedKind) : '';
  const kindLabel = kindKey ? (t?.(kindKey) ?? '') : '';
  const badgeLabel = t?.(acquisitionBadgeKey(acquiredKind)) ?? '';

  return (
    <Pressable onPress={onPress}>
      {({ pressed }) => (
        <View
          style={[
            styles.row,
            {
              backgroundColor: pressed
                ? hexToRgba(accent, 0.12)
                : hexToRgba(theme.colors.background.base, 0.4),
              borderColor: hexToRgba(accent, 0.2),
            },
          ]}
        >
          <View style={[styles.iconWrap, { backgroundColor: hexToRgba(accent, 0.14) }]}>
            {/* No kind → a neutral package glyph, never a family icon we cannot justify. */}
            <Icon
              name={resolvedKind ? contentKindIcon(resolvedKind) : 'package-variant-closed'}
              size={20}
              color={accent}
            />
          </View>

          <View style={styles.body}>
            <Text style={[styles.title, { color: theme.colors.text.primary }]} numberOfLines={1}>
              {title}
            </Text>
            <Text style={[styles.meta, { color: theme.colors.text.muted }]} numberOfLines={1}>
              {[kindLabel, acquiredLabel].filter(Boolean).join(' · ')}
            </Text>

            {/*
              A8 — neutral info label. Never error-colored: the buyer's copy is
              kept, so this is a statement of fact, not a loss.
            */}
            {removedFromMarket && t ? (
              <View style={styles.removedRow}>
                <Icon name="information-outline" size={12} color={infoColor} />
                <Text
                  style={[styles.removedLabel, { color: infoColor }]}
                  numberOfLines={1}
                  testID="library-removed-label"
                >
                  {t('removedFromMarket')}
                </Text>
              </View>
            ) : null}

            {/*
              Option D — a quiet, neutral "Update available" affordance.

              Deliberately INFO-colored, never accent/error: this is a free
              convenience for content the buyer already owns, not a warning and
              not an upsell. The copy ("newest approved version", "free",
              "you keep access") is what stops it reading as a re-purchase.

              It is a SIBLING of the row's Pressable handler (the outer Pressable
              opens the asset; this inner Pressable opts in), so tapping "Update"
              never also opens the item.
            */}
            {updateAvailable && t ? (
              <Pressable
                onPress={updating ? undefined : onUpdate}
                disabled={updating}
                testID="library-update-available"
                accessibilityRole="button"
                accessibilityLabel={t('updateAvailableLabel')}
              >
                <View style={styles.updateRow}>
                  <Icon
                    name={updating ? 'progress-clock' : 'tray-arrow-down'}
                    size={12}
                    color={infoColor}
                  />
                  <Text style={[styles.updateLabel, { color: infoColor }]} numberOfLines={1}>
                    {updating ? t('updateAvailableUpdating') : t('updateAvailableLabel')}
                  </Text>
                </View>
              </Pressable>
            ) : null}
          </View>

          {acquiredKind === 'free' ? (
            <FreeBadge />
          ) : (
            <View
              style={[styles.badgeWrap, { borderColor: hexToRgba(accent, 0.3) }]}
            >
              <Text style={[styles.badgeText, { color: theme.colors.text.muted }]}>
                {badgeLabel}
              </Text>
            </View>
          )}
        </View>
      )}
    </Pressable>
  );
};

export default LibraryItemRow;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  body: {
    flex: 1,
    // Keeps the title/badge from fighting: the body yields space to the badge.
    minWidth: 0,
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
  },
  meta: {
    fontSize: 12,
    marginTop: 2,
  },
  removedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3,
  },
  updateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 3,
  },
  updateLabel: {
    fontSize: 11,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  removedLabel: {
    fontSize: 11,
    fontWeight: '600',
    flexShrink: 1,
  },
  badgeWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
});
