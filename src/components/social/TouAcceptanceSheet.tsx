/**
 * TouAcceptanceSheet — the Terms-of-Use acceptance sheet on the first UGC action
 * (D-SOC-19 / SOC-24).
 *
 * ── WHAT THIS SHEET IS ─────────────────────────────────────────────────────
 * It is BOTH the acceptance gate AND the in-app policy disclosure. The body IS
 * the disclosure — a Terms-of-Use + community-guidelines summary — which
 * satisfies the policy-disclosure half of the UGC clause; there is no separate
 * "read the policy" link a user can route around.
 *
 * ── WHEN IT OPENS ──────────────────────────────────────────────────────────
 * The composer opens it in one of two ways:
 *
 *   1. PROACTIVELY, when `/me` reports `touAcceptedAt === null`, or
 *   2. REACTIVELY, when a submit returns `403 tou_acceptance_required`.
 *
 * An already-accepted user never sees it — the `/me` signal is the app's
 * never-show-again authority.
 *
 * ── THE ACTIONS ────────────────────────────────────────────────────────────
 *   • Accept calls `AuthService.acceptTermsOfUse()` (`POST
 *     /v1/auth/me/tou-acceptance`, 204, idempotent) and then the caller RETRIES
 *     the original submit with the draft preserved. The retry must succeed; a
 *     failure to record acceptance is reported honestly and the draft survives.
 *   • Cancel dismisses without submitting anything.
 *
 * Acceptance is exempt from the social-ban freeze — it is the REMEDY for the
 * state that blocks posting, not a gated write.
 */

import React, { useState } from 'react';
import { View, StyleSheet, Modal, ScrollView } from 'react-native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { ThemedButton } from '../themed/ThemedButton';
import { ThemedCard } from '../themed/ThemedCard';
import { ScreenHeader } from '../themed/ScreenHeader';
import AuthService from '../../services/auth/AuthService';
import { createLogger } from '../../utils/logger';

const log = createLogger('[TouAcceptanceSheet]');

interface TouAcceptanceSheetProps {
  visible: boolean;
  /** Dismissed without accepting — NOTHING is submitted. */
  onCancel: () => void;
  /**
   * Acceptance was recorded server-side. The caller retries the original submit
   * with the draft intact.
   */
  onAccepted: () => void;
}

export const TouAcceptanceSheet: React.FC<TouAcceptanceSheetProps> = ({
  visible,
  onCancel,
  onAccepted,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('social');
  const [isAccepting, setIsAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAccept = async () => {
    setIsAccepting(true);
    setError(null);
    try {
      await AuthService.acceptTermsOfUse();
      // The caller owns the retry, so the draft it holds is the one resubmitted.
      onAccepted();
    } catch (err) {
      // The acceptance did not stick — report it honestly and leave the draft
      // untouched. Nothing was published.
      log.warn('Failed to record ToU acceptance:', err);
      setError(t('touSheetAcceptFailed'));
    } finally {
      setIsAccepting(false);
    }
  };

  const handleCancel = () => {
    if (isAccepting) return;
    setError(null);
    onCancel();
  };

  if (!theme) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={handleCancel}
    >
      <ThemedCard elevated accentStripe style={styles.sheet}>
        <ScreenHeader title={t('touSheetTitle')} onBack={handleCancel} />

        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          <ThemedText variant="secondary" size={14} hierarchy="subtext">
            {t('touSheetIntro')}
          </ThemedText>

          {/* ── Terms of Use disclosure ── */}
          <View style={styles.section}>
            <ThemedText size={16} weight="bold" hierarchy="header">
              {t('touSheetTermsHeading')}
            </ThemedText>
            <ThemedText variant="secondary" size={14} style={styles.paragraph}>
              {t('touSheetTermsBody')}
            </ThemedText>
          </View>

          {/* ── Community guidelines disclosure ── */}
          <View style={styles.section}>
            <ThemedText size={16} weight="bold" hierarchy="header">
              {t('touSheetGuidelinesHeading')}
            </ThemedText>
            <ThemedText variant="secondary" size={14} style={styles.paragraph}>
              {t('touSheetGuidelinesBody')}
            </ThemedText>
          </View>

          {error && (
            <View style={styles.errorRow} testID="tou-accept-error">
              <Icon
                name="alert-circle-outline"
                size={14}
                color={theme.colors.status.error}
              />
              <ThemedText
                size={12}
                style={{ color: theme.colors.status.error, flex: 1 }}
              >
                {error}
              </ThemedText>
            </View>
          )}
        </ScrollView>

        <View style={styles.footer}>
          <ThemedButton
            label={t('touSheetAccept')}
            onPress={handleAccept}
            disabled={isAccepting}
            icon="check"
            testID="tou-accept"
          />
          <ThemedButton
            label={t('touSheetCancel')}
            onPress={handleCancel}
            variant="ghost"
            disabled={isAccepting}
            testID="tou-cancel"
          />
        </View>
      </ThemedCard>
    </Modal>
  );
};

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    borderRadius: 0,
    padding: 0,
  },
  content: {
    padding: 16,
    gap: 20,
  },
  section: {
    gap: 8,
  },
  paragraph: {
    lineHeight: 20,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  footer: {
    padding: 16,
    gap: 8,
  },
});

export default TouAcceptanceSheet;
