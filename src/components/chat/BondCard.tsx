/**
 * BondCard — the state sheet's Bond card (avatar feature phases 8-5 / 8-6).
 *
 * Shows the relationship projection the engine computes on read:
 *   - the recomputed tier badge (it can STEP DOWN as the bond fades) plus the
 *     full tier ladder with `familiar`/`close` labelled as never falling;
 *   - the effective trust/affection meters (falling back to the served raw
 *     meters when an older engine omits `effective_baselines`);
 *   - the remaining relationship meters (messages, interactions, voice minutes,
 *     active days, missing signal);
 *   - the permanent unlock gallery (designs this partner has revealed), with
 *     the plain never-re-lock sentence.
 *
 * Everything wraps freely (no `numberOfLines`) so 200 % font scale never clips
 * a value or label.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';

import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { AvatarThumb } from '../avatar/AvatarThumb';
import { useBondRelationship } from '../../hooks/useBondRelationship';
import {
  BOND_BASELINE_CAP,
  bondMeterPercent,
  resolveBondAxes,
} from '../../services/avatar/avatarBond';
import { listLibrary } from '../../services/avatar/avatarClient';
import type { AvatarLibraryItem } from '../../services/avatar/avatarClient';
import { libraryItemPreviewAssetId } from '../../utils/avatarLibraryUtils';
import { createLogger } from '../../utils/logger';

const log = createLogger('[BondCard]');

/** Engine tier order (familiar < close < ... < love_intimate). */
export const BOND_TIER_ORDER = Object.freeze([
  'familiar',
  'close',
  'trusted',
  'devoted',
  'intimate',
  'love',
  'love_intimate',
]);

/** Tiers driven by interaction counts — they never step down. */
export const BOND_NEVER_FALLS_TIERS: ReadonlySet<string> = new Set([
  'familiar',
  'close',
]);

export interface BondCardProps {
  /** AI character entity id. */
  entityId: string | null | undefined;
  /** Partner (own persona) entity id. */
  partnerEntityId: string | null | undefined;
  /** Re-read trigger. */
  refreshToken?: number | string;
}

function formatMeter(value: number): string {
  if (!Number.isFinite(value)) return '0.00';
  return value.toFixed(2);
}

export const BondCard: React.FC<BondCardProps> = ({
  entityId,
  partnerEntityId,
  refreshToken,
}) => {
  const { t } = useTranslation('chatDetail');
  const { theme } = useAppTheme();
  const { relationship, loading, error, refresh } = useBondRelationship(
    entityId,
    partnerEntityId,
    { refreshToken },
  );

  const [itemsById, setItemsById] = useState<Record<string, AvatarLibraryItem>>(
    {},
  );

  const unlockKey = useMemo(
    () => (relationship?.unlocks ?? []).join('\u0000'),
    [relationship],
  );

  useEffect(() => {
    const ids = relationship?.unlocks ?? [];
    if (ids.length === 0) {
      setItemsById({});
      return;
    }
    let active = true;
    void listLibrary()
      .then(items => {
        if (!active) return;
        const byId: Record<string, AvatarLibraryItem> = {};
        for (const item of Array.isArray(items) ? items : []) {
          if (item && typeof item.id === 'string') byId[item.id] = item;
        }
        setItemsById(byId);
      })
      .catch(err => {
        if (active) {
          log.warn('failed to load library items for the bond gallery:', String(err));
        }
      });
    return () => {
      active = false;
    };
    // `unlockKey` tracks membership changes without re-fetching on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlockKey]);

  if (!theme) return null;

  const accent = theme.colors.accent.primary ?? '#b84fd0';
  const success = theme.colors.status.success ?? '#22c55e';
  const errorColor = theme.colors.status.error ?? '#ef4444';
  const muted = theme.colors.text.muted ?? '#aaaaaa';
  const borderColor = (theme.colors.border.default ?? '#333333') + '66';
  const sectionBg = (theme.colors.background.base ?? '#0f0f1a') + '55';

  const validPair =
    typeof entityId === 'string' &&
    entityId !== '' &&
    typeof partnerEntityId === 'string' &&
    partnerEntityId !== '' &&
    entityId !== partnerEntityId;

  if (!validPair) {
    return (
      <View style={styles.centered} testID="bond-unavailable">
        <ThemedText size={12} variant="muted" style={styles.centeredText}>
          {t('bond.unavailable')}
        </ThemedText>
      </View>
    );
  }

  if (loading && !relationship) {
    return (
      <View style={styles.centered} testID="bond-loading">
        <ActivityIndicator color={accent} />
      </View>
    );
  }

  if (!relationship) {
    return (
      <View style={styles.centered} testID="bond-error">
        <ThemedText size={12} variant="muted" style={styles.centeredText}>
          {error
            ? t('bond.error', { message: error })
            : t('bond.error', { message: '' })}
        </ThemedText>
        <TouchableOpacity
          onPress={() => {
            void refresh();
          }}
          accessibilityRole="button"
          testID="bond-retry"
          style={styles.retryButton}
        >
          <ThemedText size={12} variant="accent">
            {t('retry')}
          </ThemedText>
        </TouchableOpacity>
      </View>
    );
  }

  const axes = resolveBondAxes(relationship);
  const tier = relationship.tierBadge;
  const tierNote = tier === ''
    ? t('bond.tierNone')
    : BOND_NEVER_FALLS_TIERS.has(tier)
      ? t('bond.tierNeverFalls')
      : t('bond.tierCanFall');

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      testID="bond-card"
    >
      {/* ── Tier badge + ladder ── */}
      <View
        style={[
          styles.section,
          {
            borderColor,
            backgroundColor: sectionBg,
          },
        ]}
        testID="bond-tier-section"
      >
        <ThemedText size={11} variant="muted" style={styles.sectionLabel}>
          {t('bond.tier')}
        </ThemedText>
        {tier !== '' ? (
          <View
            style={[styles.tierBadge, { backgroundColor: accent + '22', borderColor: accent + '66' }]}
            testID="bond-tier-badge"
          >
            <ThemedText size={16} weight="bold" style={{ color: accent }}>
              {t(`bond.tiers.${tier}`, { defaultValue: tier })}
            </ThemedText>
          </View>
        ) : (
          <ThemedText size={13} variant="muted" testID="bond-tier-badge-none">
            {t('bond.noTier')}
          </ThemedText>
        )}
        <ThemedText size={11} variant="secondary" testID="bond-tier-note">
          {tierNote}
        </ThemedText>

        <View style={styles.tierLadder} testID="bond-tier-ladder">
          {BOND_TIER_ORDER.map(name => {
            const active = name === tier;
            const neverFalls = BOND_NEVER_FALLS_TIERS.has(name);
            return (
              <View
                key={name}
                style={[
                  styles.tierChip,
                  {
                    borderColor: active ? accent + 'AA' : borderColor,
                    backgroundColor: active ? accent + '1F' : 'transparent',
                  },
                ]}
                testID={`bond-tier-${name}`}
              >
                <ThemedText
                  size={10}
                  weight={active ? 'bold' : 'normal'}
                  variant={active ? 'accent' : 'muted'}
                >
                  {t(`bond.tiers.${name}`, { defaultValue: name })}
                </ThemedText>
                {neverFalls ? (
                  <ThemedText
                    size={9}
                    variant="muted"
                    testID={`bond-tier-never-falls-${name}`}
                  >
                    {t('bond.neverFalls')}
                  </ThemedText>
                ) : null}
              </View>
            );
          })}
        </View>
      </View>

      {!relationship.hasHistory ? (
        <ThemedText size={11} variant="muted" testID="bond-no-history">
          {t('bond.noHistory')}
        </ThemedText>
      ) : null}

      {/* ── Effective trust / affection ── */}
      <View
        style={[styles.section, { borderColor, backgroundColor: sectionBg }]}
        testID={`bond-axes-${axes.source}`}
      >
        <BondMeterRow
          label={t('bond.trust')}
          value={axes.trust}
          color={success}
          testID="bond-trust"
          accessibilityText={t('bond.meterValue', {
            value: formatMeter(axes.trust),
            max: BOND_BASELINE_CAP.toFixed(1),
          })}
        />
        <BondMeterRow
          label={t('bond.affection')}
          value={axes.affection}
          color={accent}
          testID="bond-affection"
          accessibilityText={t('bond.meterValue', {
            value: formatMeter(axes.affection),
            max: BOND_BASELINE_CAP.toFixed(1),
          })}
        />

        {/* ── Remaining meters ── */}
        <View style={styles.statsGrid}>
          <BondStat
            label={t('bond.messages')}
            value={String(relationship.meters.messagesCount)}
            testID="bond-stat-messages"
          />
          <BondStat
            label={t('bond.interactions')}
            value={String(relationship.meters.interactionsCount)}
            testID="bond-stat-interactions"
          />
          <BondStat
            label={t('bond.voiceMinutes')}
            value={relationship.meters.voiceMinutes.toFixed(1)}
            testID="bond-stat-voice"
          />
          <BondStat
            label={t('bond.activeDays')}
            value={String(relationship.meters.activeDays)}
            testID="bond-stat-active-days"
          />
          <BondStat
            label={t('bond.missing')}
            value={relationship.meters.missing.toFixed(2)}
            testID="bond-stat-missing"
          />
          {relationship.meters.missingElapsedDays > 0 ? (
            <BondStat
              label={t('bond.daysApart')}
              value={relationship.meters.missingElapsedDays.toFixed(1)}
              testID="bond-stat-days-apart"
            />
          ) : null}
        </View>
      </View>

      {/* ── Permanent unlock gallery ── */}
      <View
        style={[styles.section, { borderColor, backgroundColor: sectionBg }]}
        testID="bond-unlocks-section"
      >
        <ThemedText size={11} variant="muted" style={styles.sectionLabel}>
          {t('bond.unlocksTitle', { count: relationship.unlocks.length })}
        </ThemedText>
        {relationship.unlocks.length === 0 ? (
          <ThemedText size={12} variant="muted" testID="bond-unlocks-empty">
            {t('bond.unlocksEmpty')}
          </ThemedText>
        ) : (
          <View style={styles.gallery} testID="bond-unlock-gallery">
            {relationship.unlocks.map(designId => {
              const item = itemsById[designId] ?? null;
              return (
                <View
                  key={designId}
                  style={[styles.unlockTile, { borderColor }]}
                  testID={`bond-unlock-${designId}`}
                >
                  <AvatarThumb
                    assetId={libraryItemPreviewAssetId(item)}
                    size={56}
                    radius={10}
                  />
                  <View style={styles.unlockBody}>
                    <ThemedText size={12} weight="medium">
                      {item?.name || designId}
                    </ThemedText>
                    {item?.description ? (
                      <ThemedText size={10} variant="muted">
                        {item.description}
                      </ThemedText>
                    ) : null}
                    {item ? (
                      <ThemedText size={9} variant="muted">
                        {t(`library.variant.${item.variant}`, {
                          defaultValue: item.variant,
                        })}
                      </ThemedText>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        )}
        <ThemedText
          size={11}
          variant="secondary"
          testID="bond-never-relock"
          style={styles.neverRelock}
        >
          {t('bond.neverRelock')}
        </ThemedText>
      </View>

      {error ? (
        <ThemedText size={11} style={{ color: errorColor }} testID="bond-refresh-error">
          {t('bond.error', { message: error })}
        </ThemedText>
      ) : null}
      <TouchableOpacity
        onPress={() => {
          void refresh();
        }}
        accessibilityRole="button"
        testID="bond-refresh"
        style={styles.refreshButton}
      >
        <ThemedText size={11} style={{ color: muted }}>
          {t('bond.refresh')}
        </ThemedText>
      </TouchableOpacity>
    </ScrollView>
  );
};

interface BondMeterRowProps {
  label: string;
  value: number;
  color: string;
  testID: string;
  accessibilityText: string;
}

const BondMeterRow: React.FC<BondMeterRowProps> = ({
  label,
  value,
  color,
  testID,
  accessibilityText,
}) => {
  const { theme } = useAppTheme();
  const pct = bondMeterPercent(value);
  return (
    <View style={styles.meterRow} testID={testID}>
      <View style={styles.meterHeader}>
        <ThemedText size={12} weight="medium">
          {label}
        </ThemedText>
        <ThemedText size={12} variant="secondary" testID={`${testID}-value`}>
          {accessibilityText}
        </ThemedText>
      </View>
      <View
        style={[
          styles.track,
          { backgroundColor: (theme?.colors.border.default ?? '#333333') + '55' },
        ]}
        accessibilityRole="progressbar"
        accessibilityLabel={label}
        accessibilityValue={{
          min: 0,
          max: BOND_BASELINE_CAP,
          now: value,
          text: accessibilityText,
        }}
      >
        <View
          testID={`${testID}-bar`}
          style={[styles.fill, { width: `${pct}%`, backgroundColor: color }]}
        />
      </View>
    </View>
  );
};

interface BondStatProps {
  label: string;
  value: string;
  testID: string;
}

const BondStat: React.FC<BondStatProps> = ({ label, value, testID }) => (
  <View style={styles.stat} testID={testID}>
    <ThemedText size={10} variant="muted">
      {label}
    </ThemedText>
    <ThemedText size={13} weight="medium" testID={`${testID}-value`}>
      {value}
    </ThemedText>
  </View>
);

const styles = StyleSheet.create({
  scroll: { flexShrink: 1 },
  content: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 12,
  },
  centered: {
    paddingHorizontal: 20,
    paddingVertical: 28,
    alignItems: 'center',
    gap: 8,
  },
  centeredText: { textAlign: 'center' },
  section: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 12,
    gap: 8,
  },
  sectionLabel: {
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  tierBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  tierLadder: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tierChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 3,
    alignItems: 'center',
  },
  meterRow: { gap: 4 },
  meterHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 3,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  stat: {
    minWidth: 88,
    flexGrow: 1,
    flexBasis: '28%',
    gap: 2,
  },
  gallery: { gap: 8 },
  unlockTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 8,
  },
  unlockBody: { flex: 1, gap: 2 },
  neverRelock: { marginTop: 2 },
  retryButton: { paddingHorizontal: 12, paddingVertical: 6 },
  refreshButton: { alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 4 },
});

export default BondCard;
