/**
 * CreatorEarningsScreen — where a creator sees what their listings earned
 * (phase 09.2, ECO-17 app half; 09.2-UI-SPEC Surface 3).
 *
 * ── THIS SURFACE IS COINS-ONLY AND PRIVATE ────────────────────────────────
 *
 *  • PRIVATE BY CONSTRUCTION. There is no creator id in any call — the server
 *    scopes both reads to the authenticated caller (T-09.2-01). Nothing here
 *    can be pointed at another user's earnings.
 *
 *  • BITS ONLY. Every figure is a whole coin count from the wire. There is no
 *    fiat equivalent, no exchange rate, and no derived valuation anywhere on
 *    this screen — D-ECO-02 forbids computing one, and this screen has no field
 *    to put one in.
 *
 *  • NO MONETIZATION AFFORDANCE, EVER. Earnings cannot leave the app: there is
 *    no conversion-to-real-money control, no external-account control, no KYC
 *    flow, and no copy implying one is coming (D-ECO-01). Earnings are Bits you
 *    spend in the app, and the standing line says exactly that. That is a locked
 *    rule of this phase, not a current limitation.
 *
 * ── HONEST STATES (UI-SPEC A1–A4, A10) ────────────────────────────────────
 *
 *  loading   accent ActivityIndicator — never a blank header
 *  error     honest inline error + Retry — never a fabricated total
 *  populated Total earned (Display + CoinIcon) · Pending + hold explainer ·
 *            the standing spend-in-app line · per-listing FlatList
 *  zero      a 0 total is a VALID read rendered as `0`, with the documented
 *            list empty state — a non-creator still sees their own honest zero
 *  reversal  Reversed badge (error variant) + the note, and NO undo/restore —
 *            the ledger is append-only, so the entry stays visible forever
 *
 * The pending figure is only rendered from a completed read; zero pending shows
 * `0` WITHOUT the hold explainer (there is nothing being held, so explaining a
 * hold would be noise). A failed list read degrades on its own without hiding
 * the summary, and vice versa.
 */
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../contexts/ThemeContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ThemedText } from '../components/themed/ThemedText';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { SectionHeader } from '../components/themed/SectionHeader';
import { ThemedEmptyState } from '../components/themed/ThemedEmptyState';
import { ThemedButton } from '../components/themed/ThemedButton';
import { CoinIcon } from '../components/market/CoinIcon';
import { TAB_BAR_CONTENT_PAD } from '../components/navigation/GlassTabBar';
import { hexToRgba } from '../utils/colorUtils';
import { contentKindIcon, listingKindLabelKey } from '../utils/marketTypes';
import {
  getEarningsSummary,
  getAllEarningsListings,
  type EarningsSummary,
  type EarningsListing,
} from '../services/marketplace/earningsService';

// Loosely-typed translate function — accepts i18next's TFunction.
type TranslateFn = (key: string, opts?: Record<string, unknown>) => string;

/** Explicit dash for a genuinely absent optional value. Never a blank. */
const DASH = '—';

/** One per-listing earnings row (reuses ListingManageRow's chrome metrics). */
const EarningsRow: React.FC<{ row: EarningsListing; t: TranslateFn }> = ({ row, t }) => {
  const { theme } = useAppTheme();
  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const reversed = row.reversedCoins > 0;
  // A kind we cannot name renders the neutral package glyph and NO label —
  // a guessed family would mislabel the creator's own listing.
  const kindKey = row.kind ? listingKindLabelKey(row.kind) : '';
  const kindLabel = kindKey ? t(kindKey) : '';

  return (
    <View
      style={[
        styles.row,
        {
          backgroundColor: hexToRgba(theme.colors.background.base, 0.4),
          borderColor: hexToRgba(accent, 0.2),
        },
      ]}
      testID={`earnings-row-${row.listingId}`}
    >
      <View style={styles.mainRow}>
        <View style={[styles.iconWrap, { backgroundColor: hexToRgba(accent, 0.14) }]}>
          <Icon
            name={row.kind ? contentKindIcon(row.kind) : 'package-variant-closed'}
            size={20}
            color={accent}
          />
        </View>

        <View style={styles.body}>
          <ThemedText
            variant="primary"
            size={15}
            weight="bold"
            numberOfLines={1}
            hierarchy="header"
          >
            {row.title || DASH}
          </ThemedText>
          <ThemedText variant="muted" size={12} numberOfLines={1} hierarchy="caption">
            {[
              kindLabel,
              t('salesCountLabel', { count: row.salesCount }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </ThemedText>
        </View>

        <View style={styles.figures}>
          <View style={styles.figureRow}>
            <ThemedText variant="primary" size={13} weight="bold" numberOfLines={1}>
              {row.landedCoins}
            </ThemedText>
            <CoinIcon size={13} />
          </View>
          {row.pendingCoins > 0 ? (
            <ThemedText
              variant="muted"
              size={11}
              numberOfLines={1}
              style={{ color: theme.colors.status.warning }}
            >
              {t('earningsPendingLine', { amount: row.pendingCoins })}
            </ThemedText>
          ) : null}
        </View>
      </View>

      {/* ── Reversed: error badge + honest note. No undo, no restore. ──── */}
      {reversed ? (
        <View
          style={[
            styles.reversedBlock,
            {
              backgroundColor: hexToRgba(theme.colors.status.error, 0.08),
              borderColor: hexToRgba(theme.colors.status.error, 0.35),
            },
          ]}
        >
          <View style={styles.reversedHeader}>
            <Icon
              name="alert-circle-outline"
              size={14}
              color={theme.colors.status.error}
            />
            <View
              style={[
                styles.reversedBadge,
                { borderColor: hexToRgba(theme.colors.status.error, 0.5) },
              ]}
            >
              <ThemedText
                variant="primary"
                size={11}
                weight="bold"
                hierarchy="header"
                style={{ color: theme.colors.status.error }}
              >
                {t('earningsReversedBadge')}
              </ThemedText>
            </View>
            <ThemedText
              variant="secondary"
              size={12}
              numberOfLines={2}
              style={styles.reversedAmount}
            >
              {`${row.reversedCoins}`}
            </ThemedText>
          </View>
          <ThemedText variant="secondary" size={12} numberOfLines={3}>
            {t('earningsReversedNote')}
          </ThemedText>
        </View>
      ) : null}
    </View>
  );
};

export const CreatorEarningsScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { t } = useTranslation('market');
  const { theme } = useAppTheme();
  const { bottom: safeBottom } = useSafeAreaInsets();

  const [summary, setSummary] = useState<EarningsSummary | null>(null);
  const [listings, setListings] = useState<EarningsListing[]>([]);
  const [summaryError, setSummaryError] = useState(false);
  const [listError, setListError] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setSummaryError(false);
    setListError(false);

    // Read the two independently: a list failure must not hide an already-
    // truthful total, and a summary failure must not blank the breakdown.
    const [summaryResult, listingsResult] = await Promise.allSettled([
      getEarningsSummary(),
      getAllEarningsListings(),
    ]);

    if (summaryResult.status === 'fulfilled') {
      setSummary(summaryResult.value);
    } else {
      // Never a fabricated total — an unreadable figure is an error, not 0.
      setSummary(null);
      setSummaryError(true);
    }

    if (listingsResult.status === 'fulfilled') {
      setListings(listingsResult.value);
    } else {
      // Never stale rows that look current.
      setListings([]);
      setListError(true);
    }

    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const retry = useCallback(() => {
    setLoading(true);
    void load();
  }, [load]);

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const pending = summary?.pendingCoins ?? 0;

  const header = (
    <>
      <ScreenHeader
        title={t('earningsTitle')}
        subtitle={t('earningsSubtitle')}
        onBack={() => navigation.goBack()}
      />

      {/* ── Aggregate block ─────────────────────────────────────────────── */}
      <View style={styles.summaryWrap}>
        {loading ? (
          // First load: an accent spinner, never a blank header.
          <View style={styles.summaryLoading}>
            <ActivityIndicator size="large" color={accent} />
          </View>
        ) : summaryError ? (
          <View
            style={[styles.errorCard, { borderColor: hexToRgba(theme.colors.status.error, 0.4) }]}
            testID="earnings-summary-error"
          >
            <Icon name="alert-circle-outline" size={18} color={theme.colors.status.error} />
            <ThemedText variant="primary" size={14} weight="bold" numberOfLines={2}>
              {t('earningsLoadFailedTitle')}
            </ThemedText>
            <ThemedText variant="secondary" size={13} numberOfLines={2}>
              {t('earningsLoadFailedHint')}
            </ThemedText>
            <ThemedButton
              label={t('retryAction')}
              variant="secondary"
              icon="reload"
              onPress={retry}
            />
          </View>
        ) : (
          <View
            style={[
              styles.summaryCard,
              { borderColor: hexToRgba(accent, 0.28) },
            ]}
            testID="earnings-summary"
          >
            <ThemedText variant="muted" size={12} hierarchy="caption">
              {t('earningsTotalLabel')}
            </ThemedText>

            <View style={styles.totalRow}>
              <CoinIcon size={22} />
              {/* Display figure: 28px / bold per the app type scale. */}
              <ThemedText
                variant="primary"
                size={28}
                weight="bold"
                numberOfLines={1}
                hierarchy="header"
                adjustsFontSizeToFit
                minimumFontScale={0.6}
                style={styles.totalFigure}
                testID="earnings-total-figure"
              >
                {summary?.totalEarnedCoins ?? 0}
              </ThemedText>
            </View>

            <View style={styles.pendingRow}>
              <ThemedText variant="muted" size={12} hierarchy="caption">
                {`${t('earningsPendingLabel')}: `}
              </ThemedText>
              <ThemedText
                variant="primary"
                size={13}
                weight="medium"
                numberOfLines={1}
                style={{ color: pending > 0 ? theme.colors.status.warning : theme.colors.text.secondary }}
              >
                {`${pending} ${t('bits')}`}
              </ThemedText>
            </View>

            {/* The explainer appears ONLY when something is actually held. */}
            {pending > 0 ? (
              <ThemedText variant="muted" size={12} numberOfLines={3} hierarchy="caption">
                {t('earningsPendingExplainer')}
              </ThemedText>
            ) : null}

            {/* ── The standing spend-in-app line. MANDATORY (D-ECO-01). ── */}
            <View
              style={[
                styles.noCashOut,
                { borderColor: hexToRgba(theme.colors.border?.focus ?? accent, 0.3) },
              ]}
            >
              <Icon name="information-outline" size={14} color={theme.colors.text.muted} />
              <ThemedText
                variant="muted"
                size={12}
                numberOfLines={3}
                hierarchy="caption"
                style={styles.noCashOutText}
              >
                {t('earningsNoCashOutLine')}
              </ThemedText>
            </View>
          </View>
        )}
      </View>

      {/* Only render the section heading when there is a list to head. */}
      {!loading && !listError && listings.length > 0 ? (
        <View style={styles.sectionWrap}>
          <SectionHeader title={t('earningsByListingHeading')} />
        </View>
      ) : null}
    </>
  );

  return (
    <ThemedView variant="base" style={styles.container}>
      <FlatList
        style={styles.list}
        data={loading ? [] : listings}
        keyExtractor={item => item.listingId}
        ListHeaderComponent={header}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: TAB_BAR_CONTENT_PAD + safeBottom },
        ]}
        renderItem={({ item }) => <EarningsRow row={item} t={t} />}
        ListEmptyComponent={
          loading ? null : listError ? (
            <ThemedEmptyState
              icon="cloud-off-outline"
              title={t('earningsLoadFailedTitle')}
              subtitle={t('earningsLoadFailedHint')}
              action={
                <ThemedButton
                  label={t('retryAction')}
                  variant="secondary"
                  icon="reload"
                  onPress={retry}
                />
              }
            />
          ) : (
            // Documented list empty state. A creator with a 0 total sees this
            // alongside the honest `0` above — the two are consistent.
            <ThemedEmptyState
              icon="chart-line"
              title={t('earningsListingEmptyTitle')}
              subtitle={t('earningsListingEmptyHint')}
            />
          )
        }
      />
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  list: { flex: 1 },
  listContent: { paddingBottom: 0 },
  summaryWrap: { paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12 },
  summaryLoading: { paddingVertical: 40, alignItems: 'center' },
  summaryCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 6,
  },
  summaryLoadingCard: { borderWidth: 1, borderRadius: 14, padding: 16 },
  errorCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 8,
  },
  totalRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  totalFigure: { flexShrink: 1 },
  pendingRow: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  noCashOut: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 6,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  noCashOutText: { flex: 1 },
  sectionWrap: { paddingHorizontal: 20, paddingBottom: 8 },
  row: {
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 8,
    marginHorizontal: 20,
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
  body: { flex: 1, minWidth: 0 },
  figures: { alignItems: 'flex-end', marginLeft: 8, flexShrink: 0 },
  figureRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  reversedBlock: {
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  reversedHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  reversedBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 1,
  },
  reversedAmount: { flexShrink: 1 },
});

export default CreatorEarningsScreen;
