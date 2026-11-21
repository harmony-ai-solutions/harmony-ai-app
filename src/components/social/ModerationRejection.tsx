/**
 * ModerationRejection — the ONE shared inline rejection for every gated write
 * (E9: posts, comments, avatars, username/bio and registration handles).
 *
 * Only the reason text differs between surfaces; the component and its retry
 * affordance are identical. This is the phase's most important honesty surface,
 * so the rules live here:
 *
 *   • No fake success. A rejected write says so, inline, above the CTA.
 *   • The reason is ALWAYS rendered through i18n, never a raw server code.
 *   • When the classifier was UNAVAILABLE the copy says so and the CTA becomes
 *     `Try again` — a retryable condition is distinct from a content rejection.
 *   • An UNCERTAIN verdict tells the user to edit and retry.
 *   • A `tou_acceptance_required` rejection NEVER lands here — the caller routes
 *     it to `TouAcceptanceSheet` (that is an acceptance gate, not a rejection).
 *   • The content itself is never optimistically inserted anywhere, so this
 *     component reports a state the user is already looking at.
 */

import React from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';

export type RejectionKind =
  /** Content rejected by the classifier — the user must edit. */
  | 'rejected'
  /** The classifier could not be reached — retryable, nothing was stored. */
  | 'unavailable'
  /** An uncertain verdict — edit and retry. */
  | 'uncertain'
  /** A rate-limit / cooldown — states the window. */
  | 'rateLimited'
  /** Duplicate content — the fix is an edit. */
  | 'duplicate'
  /** A social-ban freeze. */
  | 'banned';

interface ModerationRejectionProps {
  kind: RejectionKind;
  /** The localized reason (already resolved through i18n by the caller). */
  reason?: string | null;
  /** The write kind, for "Your {{kind}} wasn't posted: …". */
  contentType?: 'post' | 'comment' | 'avatar' | 'profile' | 'handle';
  /** Shown for `rateLimited` — a human retry window ("30s", "2m"). */
  retryWindow?: string | null;
  /** When provided, renders the `Try again` affordance. */
  onRetry?: () => void;
}

export const ModerationRejection: React.FC<ModerationRejectionProps> = ({
  kind,
  reason,
  contentType = 'post',
  retryWindow,
  onRetry,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('social');

  if (!theme) return null;

  const color =
    kind === 'unavailable' || kind === 'rateLimited'
      ? theme.colors.status.warning
      : theme.colors.status.error;

  const kindLabel =
    contentType === 'comment'
      ? t('rejectionKindComment')
      : t('rejectionKindPost');

  let message: string;
  switch (kind) {
    case 'unavailable':
      message = t('rejectionUnavailable');
      break;
    case 'uncertain':
      message = t('rejectionUncertain');
      break;
    case 'duplicate':
      message = t('duplicateContent');
      break;
    case 'rateLimited':
      message = t('cooldownServer')
        .replace('{{date}}', retryWindow ?? '')
        .replace('{{reason}}', reason ?? '')
        .trim();
      break;
    case 'banned':
      message = t('bannedTitleTemporary').replace('{{reason}}', reason ?? '');
      break;
    case 'rejected':
    default:
      message = t('rejectionTitle')
        .replace('{{kind}}', kindLabel)
        .replace('{{reason}}', reason ?? '');
      break;
  }

  // A retry affordance is offered for the RETRYABLE conditions only — a content
  // rejection needs an edit, not a retry, so its CTA is absent.
  const showRetry =
    !!onRetry && (kind === 'unavailable' || kind === 'uncertain' || kind === 'rateLimited');

  return (
    <View
      style={[styles.wrap, { borderColor: color, backgroundColor: theme.colors.background.surface }]}
      testID="moderation-rejection"
      accessibilityRole="alert"
    >
      <View style={styles.row}>
        <Icon name="alert-circle-outline" size={15} color={color} />
        <ThemedText size={12} style={{ color, flex: 1 }}>
          {message}
        </ThemedText>
      </View>
      {showRetry && (
        <TouchableOpacity
          onPress={onRetry}
          activeOpacity={0.7}
          style={styles.retryBtn}
          accessibilityRole="button"
          testID="moderation-rejection-retry"
        >
          <Icon name="refresh" size={14} color={color} />
          <ThemedText size={12} weight="medium" style={{ color }}>
            {t('rejectionTryAgain')}
          </ThemedText>
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingVertical: 4,
  },
});

export default ModerationRejection;
