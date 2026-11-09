/**
 * ListingManageRow — a management row in My Listings (edit / delist / re-list /
 * sales count, price or Free badge), plus the creator-facing REMOVAL REASON
 * surface (D-MKT-08, UI-SPEC Surface 2 §D).
 *
 * ── The reason block ─────────────────────────────────────────────────────
 *
 * When a listing is `removed` (a moderator takedown, or a self-delist), the row
 * gains an inline reason block:
 *
 *     Removed: <localized reason>
 *     <moderator note, when present>
 *     Edit and republish to submit it for review again.
 *     [Edit & republish]
 *
 * Rules this block obeys:
 *
 *   • The reason label resolves from the CLOSED machine-code vocabulary via
 *     `moderationReasonLabelKey`. A code outside that vocabulary is NOT echoed
 *     at the user — the block falls back to the neutral "Reason unavailable"
 *     line (T-09.1-10-03).
 *   • The note and reason are CLAMPED (2 lines collapsed) with an expand
 *     affordance, so a long moderator note can never push the Edit & republish
 *     action out of the row or grow the list unbounded (E13 overflow row).
 *   • A read failure yields the same neutral line; the CTA is always kept so the
 *     creator can act regardless of whether the reason was readable.
 */
import React, { useState } from 'react';
import { Pressable, View, Text, StyleSheet } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { hexToRgba } from '../../utils/colorUtils';
import {
  formatCoinPrice,
  itemTypeIcon,
  moderationReasonLabelKey,
  type MarketplaceItemType,
} from '../../utils/marketTypes';
import { FreeBadge } from './FreeBadge';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type { ListingRemovalReason } from '../../services/marketplace/MarketplaceService';

// Loosely-typed translate function — accepts i18next's TFunction.
type TranslateFn = (key: string, opts?: Record<string, unknown>) => string;

/** Lines shown before the reason block is clamped. */
const CLAMPED_LINES = 2;

interface ListingManageRowProps {
  title: string;
  itemType: MarketplaceItemType;
  priceCoins: number;
  status: 'active' | 'pending' | 'removed';
  salesCount?: number;
  /**
   * Why the listing was removed, from `getMyListings` (plan 03 wire).
   * `null`/absent means the server recorded no reason — the row then reports
   * "Reason unavailable" rather than implying there was none.
   */
  removalReason?: ListingRemovalReason | null;
  t: TranslateFn;
  onEdit?: () => void;
  onToggleStatus?: () => void;
  /** Routes into the publish wizard with `{ listingId }` (edit → re-moderation). */
  onEditAndRepublish?: () => void;
}

export const ListingManageRow: React.FC<ListingManageRowProps> = ({
  title,
  itemType,
  priceCoins,
  status,
  salesCount,
  removalReason,
  t,
  onEdit,
  onToggleStatus,
  onEditAndRepublish,
}) => {
  const { theme } = useAppTheme();
  const [reasonExpanded, setReasonExpanded] = useState(false);

  if (!theme) return null;
  const accent = theme.colors.accent.primary;

  const statusLabel =
    status === 'active'
      ? t('statusActive')
      : status === 'pending'
        ? t('statusPending')
        : t('statusRemoved');

  // Only `removed` listings carry a takedown reason. A `pending` listing is
  // awaiting review — that is a different statement, made below without a code.
  const showReasonBlock = status === 'removed';

  const reasonKey = moderationReasonLabelKey(removalReason?.code);
  const reasonLabel = reasonKey
    ? t(reasonKey)
    : removalReason?.code
      ? // A code we do not recognise is NOT shown to the creator.
        t('reasonUnavailable')
      : t('reasonUnavailable');
  const note = removalReason?.note?.trim() ?? '';

  return (
    <View
      style={[
        styles.row,
        {
          backgroundColor: hexToRgba(theme.colors.background.base, 0.4),
          borderColor: hexToRgba(accent, 0.2),
        },
      ]}
    >
      <View style={styles.mainRow}>
        <View style={[styles.iconWrap, { backgroundColor: hexToRgba(accent, 0.14) }]}>
          <Icon name={itemTypeIcon(itemType)} size={20} color={accent} />
        </View>

        <View style={styles.body}>
          <Text style={[styles.title, { color: theme.colors.text.primary }]} numberOfLines={1}>
            {title}
          </Text>
          <View style={styles.metaRow}>
            <Text style={[styles.meta, { color: theme.colors.text.muted }]}>
              {statusLabel}
              {salesCount != null ? ` · ${t('salesCountLabel', { count: salesCount })}` : ''}
              {priceCoins > 0 ? ` · ${formatCoinPrice(priceCoins)}` : ''}
            </Text>
            {priceCoins === 0 ? <FreeBadge /> : null}
          </View>
        </View>

        <View style={styles.actions}>
          <Pressable
            onPress={onEdit}
            style={[styles.iconBtn, { backgroundColor: hexToRgba(accent, 0.14) }]}
            accessibilityLabel={t('editListing')}
          >
            <Icon name="pencil-outline" size={16} color={accent} />
          </Pressable>
          <Pressable
            onPress={onToggleStatus}
            style={[styles.iconBtn, { backgroundColor: hexToRgba(theme.colors.text.muted, 0.1) }]}
            accessibilityLabel={status === 'active' || status === 'pending' ? t('delist') : t('relist')}
          >
            <Icon
              name={status === 'active' || status === 'pending' ? 'close-circle-outline' : 'reload'}
              size={16}
              color={theme.colors.text.muted}
            />
          </Pressable>
        </View>
      </View>

      {/* ── Pending: awaiting review (no reason code applies) ─────────── */}
      {status === 'pending' ? (
        <Text style={[styles.pendingLine, { color: theme.colors.text.muted }]}>
          {t('reasoningForPending')}
        </Text>
      ) : null}

      {/* ── Removed: the reason block ─────────────────────────────────── */}
      {showReasonBlock ? (
        <View
          style={[
            styles.reasonBlock,
            {
              backgroundColor: hexToRgba(theme.colors.status.warning, 0.08),
              borderColor: hexToRgba(theme.colors.status.warning, 0.35),
            },
          ]}
        >
          <View style={styles.reasonHeader}>
            <Icon name="alert-circle-outline" size={14} color={theme.colors.status.warning} />
            <Text
              style={[styles.reasonTitle, { color: theme.colors.status.warning }]}
              numberOfLines={reasonExpanded ? undefined : CLAMPED_LINES}
            >
              {t('removedReasonPrefix', { reason: reasonLabel })}
            </Text>
          </View>

          {note ? (
            <>
              <Text style={[styles.noteLabel, { color: theme.colors.text.muted }]}>
                {t('reasonNoteLabel')}
              </Text>
              <Text
                style={[styles.noteText, { color: theme.colors.text.secondary }]}
                numberOfLines={reasonExpanded ? undefined : CLAMPED_LINES}
              >
                {note}
              </Text>
            </>
          ) : null}

          {/* Expand affordance — only when there is something to reveal. */}
          {note ? (
            <Pressable
              onPress={() => setReasonExpanded(prev => !prev)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.expandBtn}
            >
              <Text style={[styles.expandText, { color: accent }]}>
                {reasonExpanded ? t('reasonCollapse') : t('reasonExpand')}
              </Text>
              <Icon
                name={reasonExpanded ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={accent}
              />
            </Pressable>
          ) : null}

          <Text style={[styles.followUp, { color: theme.colors.text.muted }]}>
            {t('rejectionFollowUp')}
          </Text>

          <Pressable
            onPress={onEditAndRepublish}
            style={[styles.republishBtn, { borderColor: hexToRgba(accent, 0.5) }]}
          >
            <Icon name="pencil-plus-outline" size={14} color={accent} />
            <Text style={[styles.republishText, { color: accent }]} numberOfLines={1}>
              {t('editRepublish')}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
};

export default ListingManageRow;

const styles = StyleSheet.create({
  row: {
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
    overflow: 'hidden',
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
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
    minWidth: 0,
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  meta: {
    fontSize: 12,
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
    marginLeft: 8,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingLine: {
    fontSize: 12,
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  reasonBlock: {
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  reasonHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  reasonTitle: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    flex: 1,
  },
  noteLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 2,
  },
  noteText: {
    fontSize: 12,
    lineHeight: 17,
  },
  expandBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
  expandText: {
    fontSize: 12,
    fontWeight: '600',
  },
  followUp: {
    fontSize: 12,
    marginTop: 2,
  },
  republishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    alignSelf: 'flex-start',
    marginTop: 4,
    // Never squeezed out of the row by a long note: the block wraps above it.
    flexShrink: 0,
  },
  republishText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
