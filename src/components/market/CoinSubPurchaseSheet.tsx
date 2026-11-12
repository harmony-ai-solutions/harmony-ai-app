/**
 * CoinSubPurchaseSheet — the coin-funded subscription spend confirmation
 * (phase 09.2, D-ECO-12; 09.2-UI-SPEC Surface 4 / A5 / A11).
 *
 * ── IT IS A CONFIRMATION, NOT A DESTRUCTIVE DIALOG ────────────────────────
 *
 * Spending Bits destroys no user data — the user receives a prepaid period — so
 * this mirrors the 9.1 apply-sheet pattern rather than a red destructive
 * dialog. There is no danger styling anywhere in it.
 *
 * ── THE FIVE FACTS IT MUST STATE BEFORE THE WRITE ─────────────────────────
 *
 *   1. the Bit price            (`PaymentProduct.coinPrice`, from the SERVER)
 *   2. the prepaid period       (`billingPeriod`)
 *   3. the resulting expiry     (computed from the period, shown as a date)
 *   4. the no-bonus asymmetry   (MANDATORY — may not be truncated, collapsed,
 *                                or hidden behind a disclosure)
 *   5. non-refundability
 *
 * ── SPEND SAFETY (T-09.2-31) ─────────────────────────────────────────────
 *
 *  • A FRESH UUID idempotency key is minted per ATTEMPT and reused if the same
 *    attempt is retried, so a double-tap cannot double-debit.
 *  • The confirm action is disabled while the write is in flight.
 *  • An unaffordable purchase cannot be submitted: the action renders disabled
 *    with the honest shortfall line (from the server's own balance) and a
 *    Buy Bits route.
 *  • A failure leaves the sheet open with "your balance is unchanged" and
 *    re-enables the action. Never a fake success.
 *
 * ── THE PRICE IS NEVER COMPUTED HERE ─────────────────────────────────────
 *
 * `coinPrice` arrives on the product from `GET /v1/payments/products`. The app
 * does not derive it, scale it, or send it: the purchase call takes a product
 * id only (T-09.2-12).
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { ThemedButton } from '../themed/ThemedButton';
import { CoinIcon } from './CoinIcon';
import { hexToRgba } from '../../utils/colorUtils';
import { generateId } from '../../utils/uuid';
import { walletService } from '../../services/wallet/WalletService';
import { WalletError } from '../../services/stub/StubServiceError';
import {
  PaymentsApiError,
  type PaymentProduct,
} from '../../services/payments/paymentsService';
import { createLogger } from '../../utils/logger';

const log = createLogger('[CoinSubSheet]');

interface CoinSubPurchaseSheetProps {
  visible: boolean;
  /** The subscription product being purchased. MUST carry `coinPrice`. */
  product: PaymentProduct | null;
  /** Current balance, used only for the pre-flight affordability check. */
  coinsAvailable: number | undefined;
  onClose: () => void;
  /** Called after a successful purchase so the caller can refresh its wallet. */
  onPurchased?: (result: { tierId: string; activeUntil: string; coinsAvailable: number }) => void;
  /** Route to the in-app Buy Bits surface when the balance is short. */
  onBuyBits?: () => void;
}

/**
 * Add one prepaid period to a date, for the "resulting expiry" line.
 *
 * Deliberately approximate-by-calendar rather than exact-to-the-second: the
 * SERVER owns the authoritative `activeUntil`, and this figure exists only so
 * the user knows roughly when the prepaid time runs out BEFORE paying. A
 * stacked purchase adds to the existing end (D-PAY-22), which the server
 * computes; the sheet never claims to know that precise instant in advance.
 */
function projectExpiry(from: Date, billingPeriod: string | undefined): string | null {
  if (!billingPeriod) return null;
  const d = new Date(from.getTime());
  const period = billingPeriod.toLowerCase();
  if (period === 'monthly' || period === 'month') d.setMonth(d.getMonth() + 1);
  else if (period === 'quarterly' || period === 'quarter') d.setMonth(d.getMonth() + 3);
  else if (period === 'yearly' || period === 'annual' || period === 'year') {
    d.setFullYear(d.getFullYear() + 1);
  } else return null;
  return d.toLocaleDateString();
}

export const CoinSubPurchaseSheet: React.FC<CoinSubPurchaseSheetProps> = ({
  visible,
  product,
  coinsAvailable,
  onClose,
  onPurchased,
  onBuyBits,
}) => {
  const { t } = useTranslation('market');
  const { theme } = useAppTheme();
  const { bottom: safeBottom } = useSafeAreaInsets();

  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  /**
   * The idempotency key for the CURRENT attempt. Minted lazily on first submit
   * and reused while the sheet stays open, so a retry of the same attempt
   * debits once. Cleared whenever the sheet closes or the product changes.
   */
  const attemptKeyRef = useRef<string | null>(null);

  const coinPrice = product?.coinPrice;
  const canAfford =
    typeof coinPrice === 'number' &&
    typeof coinsAvailable === 'number' &&
    coinsAvailable >= coinPrice;

  const shortfall = useMemo(() => {
    if (typeof coinPrice !== 'number' || typeof coinsAvailable !== 'number') return 0;
    return Math.max(0, coinPrice - coinsAvailable);
  }, [coinPrice, coinsAvailable]);

  const expiry = useMemo(() => projectExpiry(new Date(), product?.billingPeriod), [product?.billingPeriod]);

  const reset = useCallback(() => {
    setSubmitting(false);
    setFailed(false);
    attemptKeyRef.current = null;
  }, []);

  const handleClose = useCallback(() => {
    if (submitting) return; // never dismiss mid-write
    reset();
    onClose();
  }, [submitting, reset, onClose]);

  const handleConfirm = useCallback(async () => {
    if (!product || submitting || !canAfford) return;

    setFailed(false);
    setSubmitting(true);
    // One key per ATTEMPT: mint if absent, reuse on retry of this attempt.
    if (!attemptKeyRef.current) {
      attemptKeyRef.current = generateId();
    }
    const key = attemptKeyRef.current;

    try {
      const outcome = await walletService.purchaseCoinSubscription(product.id, key);
      // Success: the wallet status emitted `ready`, so every balance badge
      // listening to on('status') refreshes. Reset the attempt key so a LATER
      // purchase (a second period) is a genuinely new attempt.
      attemptKeyRef.current = null;
      setSubmitting(false);
      onPurchased?.(outcome);
    } catch (err) {
      // A 402 means NOTHING was debited. Say so plainly and let them retry.
      const isQuota =
        (err instanceof PaymentsApiError && err.isQuotaError) ||
        (err instanceof WalletError && err.isQuotaError);
      log.warn(`coin subscription purchase failed (quota=${isQuota})`, err);
      setFailed(true);
      setSubmitting(false);
      // Keep the SAME key: retrying this attempt must not become a new purchase.
    }
  }, [product, submitting, canAfford, onPurchased]);

  if (!theme) return null;

  const accent = theme.colors.accent.primary;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropFill} onPress={handleClose} accessibilityRole="button" />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.background.elevated,
              borderColor: hexToRgba(accent, 0.3),
              paddingBottom: 16 + safeBottom,
            },
          ]}
          testID="coin-sub-sheet"
        >
          <View style={styles.grabber}>
            <View style={[styles.grabberBar, { backgroundColor: hexToRgba(accent, 0.4) }]} />
          </View>

          <ScanHeader
            title={product?.displayName ?? ''}
            accent={accent}
          />

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            {/* 1 — the Bit price, from the server. Never computed. */}
            <View style={styles.priceRow}>
              <CoinIcon size={26} />
              <ThemedText size={28} weight="bold" variant="primary" hierarchy="header" numberOfLines={1}>
                {typeof coinPrice === 'number' ? coinPrice : '—'}
              </ThemedText>
              <ThemedText size={14} variant="muted" hierarchy="caption">
                {t('bits')}
              </ThemedText>
            </View>

            {/* 2 — the prepaid period. */}
            <FactRow
              label={t('coinSubPeriodLabel')}
              value={product?.billingPeriod ?? '—'}
            />

            {/* 3 — the resulting expiry (an explicit dash when unknowable). */}
            <FactRow
              label={t('coinSubExpiryLabel')}
              value={expiry ?? '—'}
            />

            {/* 4 — the MANDATORY no-bonus asymmetry. Not collapsible. */}
            <View
              style={[
                styles.asymmetry,
                {
                  borderColor: hexToRgba(theme.colors.status.warning, 0.4),
                  backgroundColor: hexToRgba(theme.colors.status.warning, 0.08),
                },
              ]}
            >
              <Icon name="information-outline" size={15} color={theme.colors.status.warning} />
              <ThemedText size={13} variant="secondary" style={styles.asymmetryText}>
                {t('coinSubNoBonusLine')}
              </ThemedText>
            </View>

            {/* 5 — non-refundability. */}
            <ThemedText size={12} variant="muted" hierarchy="caption" style={styles.note}>
              {t('coinSubNonRefundableLine')}
            </ThemedText>

            {/* Shortfall — disabled action, never a dead end. */}
            {!canAfford && typeof coinPrice === 'number' ? (
              <View
                style={[styles.shortfall, { borderColor: hexToRgba(theme.colors.status.error, 0.4) }]}
                testID="coin-sub-shortfall"
              >
                <ThemedText size={13} variant="primary" weight="bold" numberOfLines={2}>
                  {t('coinSubShortfall', { count: shortfall })}
                </ThemedText>
                {onBuyBits ? (
                  <ThemedButton
                    label={t('buyBits')}
                    variant="secondary"
                    icon="plus-circle-outline"
                    onPress={onBuyBits}
                  />
                ) : null}
              </View>
            ) : null}

            {/* Failure — balance unchanged, retry with the SAME key. */}
            {failed ? (
              <View
                style={[styles.shortfall, { borderColor: hexToRgba(theme.colors.status.error, 0.4) }]}
                testID="coin-sub-error"
              >
                <ThemedText size={13} variant="secondary" numberOfLines={3}>
                  {t('coinSubFailedLine')}
                </ThemedText>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.actions}>
            <ThemedButton
              label={t('buyCancel')}
              variant="ghost"
              onPress={handleClose}
              style={styles.actionBtn}
            />
            {submitting ? (
              <View style={[styles.actionBtn, styles.loadingAction]}>
                <ActivityIndicator size="small" color={accent} />
              </View>
            ) : (
              <ThemedButton
                label={t('coinSubConfirm', { price: typeof coinPrice === 'number' ? coinPrice : '—' })}
                variant="primary"
                disabled={!canAfford || !product}
                onPress={() => void handleConfirm()}
                style={styles.actionBtn}
                testID="coin-sub-confirm"
              />
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
};

/** Small local header — keeps the sheet self-contained. */
const ScanHeader: React.FC<{ title: string; accent: string }> = ({ title, accent }) => (
  <View style={styles.header}>
    <ThemedText size={18} weight="bold" variant="primary" hierarchy="header" numberOfLines={2}>
      {title}
    </ThemedText>
    <View style={[styles.headerRule, { backgroundColor: hexToRgba(accent, 0.3) }]} />
  </View>
);

/** One label/value fact row. An absent value renders an explicit dash. */
const FactRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={styles.factRow}>
    <ThemedText size={12} variant="muted" hierarchy="caption" numberOfLines={1}>
      {label}
    </ThemedText>
    <ThemedText size={14} variant="primary" weight="medium" numberOfLines={1}>
      {value}
    </ThemedText>
  </View>
);

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  backdropFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    maxHeight: '88%',
    paddingHorizontal: 20,
  },
  grabber: { alignItems: 'center', paddingTop: 10, paddingBottom: 6 },
  grabberBar: { width: 44, height: 4, borderRadius: 2 },
  header: { paddingBottom: 10, gap: 8 },
  headerRule: { height: 1, width: '100%' },
  body: { flexGrow: 0 },
  bodyContent: { gap: 12, paddingBottom: 8 },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  factRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  asymmetry: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  asymmetryText: { flex: 1 },
  note: { marginTop: 2 },
  shortfall: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  actions: { flexDirection: 'row', gap: 10, paddingTop: 12 },
  actionBtn: { flex: 1 },
  loadingAction: { alignItems: 'center', justifyContent: 'center', minHeight: 48 },
});

export default CoinSubPurchaseSheet;
