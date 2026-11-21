/**
 * BannedStateBanner — the persistent D-SOC-17 social-pause banner (E10).
 *
 * States WHAT is restricted, WHY (a localized reason), and UNTIL WHEN — an
 * absolute date for a timed tier, or "permanently" for the permanent tier. The
 * `until` value is EXPLICIT NULL for a permanent pause (never omitted), so
 * `until === null` means "forever" rather than "unknown".
 *
 * ── WHAT IT MUST NOT DO ────────────────────────────────────────────────────
 *   • It uses `status.warning`, NEVER `status.error` — a restriction is not a
 *     failure.
 *   • It does NOT disable reporting (a banned user can still be a victim) and
 *     does NOT block marketplace publishing (D-SOC-17: one mechanism per
 *     surface). This banner is purely informational.
 *   • It offers no `Restore` affordance — the ban lapses server-side, and the
 *     banner simply stops rendering on the next read.
 *
 * The reason is a server-supplied CODE rendered through i18n, never raw text and
 * never an empty slot: when no reason code is known the copy falls back to a
 * neutral phrase rather than showing a blank.
 */

import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';

export interface SocialBanState {
  /** The server's reason code (localized here), or null when none was supplied. */
  reasonCode: string | null;
  /** The ban tier label the server sent (`24h` / `7d` / `30d` / `permanent`). */
  tier: string | null;
  /** ISO 8601 end instant, or null for a PERMANENT pause. */
  until: string | null;
}

interface BannedStateBannerProps {
  ban: SocialBanState;
  /** When true, appends the profile-edit-frozen line (EditProfileScreen). */
  showProfileFrozen?: boolean;
}

/** Localize a server reason code. Unknown codes fall back — never shown raw. */
function reasonText(
  code: string | null,
  t: (key: string) => string,
): string {
  switch (code) {
    case 'harassment':
      return t('bannedReasonHarassment');
    case 'hate_speech':
      return t('bannedReasonHateSpeech');
    case 'spam_or_misleading':
      return t('bannedReasonSpam');
    case 'sexual_content':
      return t('bannedReasonSexualContent');
    case 'violence':
      return t('bannedReasonViolence');
    default:
      // A neutral phrase rather than an empty slot or a raw code.
      return t('bannedReasonGeneric');
  }
}

/** Format an ISO instant as an absolute date (no client countdown). */
function formatUntil(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export const BannedStateBanner: React.FC<BannedStateBannerProps> = ({
  ban,
  showProfileFrozen = false,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('social');

  if (!theme) return null;

  const warning = theme.colors.status.warning;
  const reason = reasonText(ban.reasonCode, t);
  const permanent = ban.until === null;

  return (
    <View
      style={[
        styles.banner,
        { backgroundColor: theme.colors.status.warningBg, borderColor: warning },
      ]}
      testID="banned-state-banner"
      accessibilityRole="alert"
    >
      <Icon name="alert-outline" size={18} color={warning} />
      <View style={styles.body}>
        <ThemedText size={14} weight="medium" style={{ color: warning }}>
          {permanent
            ? t('bannedTitlePermanent').replace('{{reason}}', reason)
            : t('bannedTitleTemporary').replace('{{reason}}', reason)}
        </ThemedText>
        <ThemedText size={12} variant="muted">
          {permanent
            ? t('bannedStillAllowed')
            : t('bannedUntil').replace('{{date}}', formatUntil(ban.until as string)) +
              ' ' +
              t('bannedStillAllowed')}
        </ThemedText>
        {showProfileFrozen && (
          <ThemedText size={12} variant="muted">
            {t('bannedProfileFrozen')}
          </ThemedText>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  body: {
    flex: 1,
    gap: 2,
  },
});

export default BannedStateBanner;
