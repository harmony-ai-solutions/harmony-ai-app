/**
 * ReportSheet — the one report flow for all four target types (E7, D-SOC-07).
 *
 * Compliance-load-bearing, so the interaction rules are stated here once:
 *
 *   • Opens with NO reason selected and Submit DISABLED.
 *   • `isLoading` prevents double-submit.
 *   • A failure renders inline with the reason AND the note preserved — the
 *     user's work is never discarded by an error.
 *   • A 429 keeps the sheet open, preserves the selection, and states the retry
 *     window. Never a silent drop, never a fake success.
 *   • Selecting `other` makes the note REQUIRED and blocks submit until filled.
 *   • The success acknowledgement promises only REVIEW
 *     ("Thanks — a moderator will review this.") — never removal, never a ban.
 *   • The entry is never rendered on your own content (the caller gates that).
 *   • Reporting stays reachable while banned (D-SOC-17) — no ban check here.
 *
 * The stored value is the stable code; the label is localized from that code and
 * is never free-formed. Per-target applicability is enforced by the caller via
 * `targetType`, so a post can never offer `impersonation` (a profile-only
 * reason) or `not_correctly_tagged` (a listing-only reason).
 *
 * A block is invisible here by construction: nothing on this sheet describes the
 * target's state, and a failure says only "we couldn't send that report".
 */

import React, { useMemo, useState } from 'react';
import {
  View,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  TextInput,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { ThemedButton } from '../themed/ThemedButton';
import { ThemedCard } from '../themed/ThemedCard';
import { ScreenHeader } from '../themed/ScreenHeader';
import { hapticLightPress } from '../../utils/haptics';
import * as SocialService from '../../services/social/SocialService';
import type {
  ReportReasonCode,
  ReportTargetType,
} from '../../services/social/SocialService';
import { createLogger } from '../../utils/logger';

const log = createLogger('[ReportSheet]');

interface ReportSheetProps {
  visible: boolean;
  targetType: ReportTargetType;
  targetId: string;
  onClose: () => void;
  /** Called after the server accepts the report (the caller shows the toast). */
  onSubmitted?: () => void;
}

// ── The closed vocabulary, with its per-target applicability ─────────────
// Source: UI-SPEC §E7. The CODE is stored; the label is localized from it.
const ALL_REASONS: ReportReasonCode[] = [
  'sexual_content',
  'harassment',
  'hate_speech',
  'violence',
  'illegal_activity',
  'copyright',
  'spam_or_misleading',
  'not_correctly_tagged',
  'impersonation',
  'other',
];

/** Which reasons each target type may offer (UI-SPEC §E7 applicability). */
function reasonsFor(targetType: ReportTargetType): ReportReasonCode[] {
  switch (targetType) {
    case 'post':
    case 'comment':
      // Everything except the listing-only tag reason and the profile-only
      // impersonation reason.
      return ALL_REASONS.filter(
        r => r !== 'not_correctly_tagged' && r !== 'impersonation',
      );
    case 'profile':
      // Everything except the listing-only tag reason.
      return ALL_REASONS.filter(r => r !== 'not_correctly_tagged');
    case 'listing':
      // The 09.1 set unchanged — no impersonation.
      return ALL_REASONS.filter(r => r !== 'impersonation');
  }
}

/** Stable code → i18n key. Never render the raw code. */
function reasonLabelKey(code: ReportReasonCode): string {
  switch (code) {
    case 'sexual_content':
      return 'reasonSexualContent';
    case 'harassment':
      return 'reasonHarassment';
    case 'hate_speech':
      return 'reasonHateSpeech';
    case 'violence':
      return 'reasonViolence';
    case 'illegal_activity':
      return 'reasonIllegalActivity';
    case 'copyright':
      return 'reasonCopyright';
    case 'spam_or_misleading':
      return 'reasonSpam';
    case 'not_correctly_tagged':
      return 'reasonNotTagged';
    case 'impersonation':
      return 'reasonImpersonation';
    case 'other':
      return 'reasonOther';
  }
}

function reasonHintKey(code: ReportReasonCode): string {
  return `${reasonLabelKey(code)}Hint`;
}

function kindLabelKey(targetType: ReportTargetType): string {
  switch (targetType) {
    case 'post':
      return 'reportKindPost';
    case 'comment':
      return 'reportKindComment';
    case 'profile':
      return 'reportKindProfile';
    case 'listing':
      return 'reportKindListing';
  }
}

/** The retry window from a 429, in seconds, or null when absent. */
function readRetryAfter(err: unknown): number | null {
  const raw = (err as { retryAfter?: unknown } | null)?.retryAfter;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  return null;
}

function formatRetryWindow(seconds: number | null): string {
  if (seconds === null) return 'a moment';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  return `${Math.ceil(seconds / 60)}m`;
}

export const ReportSheet: React.FC<ReportSheetProps> = ({
  visible,
  targetType,
  targetId,
  onClose,
  onSubmitted,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('social');

  const [reason, setReason] = useState<ReportReasonCode | null>(null);
  const [note, setNote] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reasons = useMemo(() => reasonsFor(targetType), [targetType]);
  const noteRequired = reason === 'other';
  const canSubmit =
    reason !== null && (!noteRequired || note.trim().length > 0) && !isLoading;

  /** Reset every piece of state — the sheet always opens clean. */
  const resetAndClose = () => {
    setReason(null);
    setNote('');
    setError(null);
    setIsLoading(false);
    onClose();
  };

  const handleSubmit = async () => {
    if (!canSubmit || reason === null) return;
    setIsLoading(true);
    setError(null);
    try {
      await SocialService.createReport({
        targetType,
        targetId,
        reasonCode: reason,
        note: note.trim() ? note.trim() : null,
      });
      // The acknowledgement promises REVIEW only.
      onSubmitted?.();
      resetAndClose();
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      // Everything is preserved: reason and note stay exactly as the user left
      // them, so the retry is one tap.
      if (status === 429) {
        setError(
          t('reportRateLimited', { time: formatRetryWindow(readRetryAfter(err)) }),
        );
      } else {
        // Neutral — never hints at the target's state (E11).
        setError(t('reportFailed'));
      }
      log.warn('Report failed:', err);
    } finally {
      setIsLoading(false);
    }
  };

  if (!theme) return null;

  const accent = theme.colors.accent.primary;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={resetAndClose}
    >
      <ThemedCard elevated accentStripe style={styles.sheet}>
        <ScreenHeader title={t('reportTitle', { kind: t(kindLabelKey(targetType)) })} onBack={resetAndClose} />

        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {/* ── Closed reason vocabulary, one radio row per code ── */}
          {reasons.map(code => {
            const selected = reason === code;
            return (
              <TouchableOpacity
                key={code}
                onPress={() => {
                  hapticLightPress();
                  setReason(code);
                  setError(null);
                }}
                activeOpacity={0.7}
                style={[
                  styles.radioRow,
                  selected && {
                    backgroundColor: accent + '18',
                    borderColor: accent + '55',
                  },
                ]}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                testID={`report-reason-${code}`}
              >
                <Icon
                  name={selected ? 'radiobox-marked' : 'radiobox-blank'}
                  size={20}
                  color={selected ? accent : theme.colors.text.muted}
                />
                <View style={styles.radioText}>
                  <ThemedText size={14} weight="medium">
                    {t(reasonLabelKey(code))}
                  </ThemedText>
                  <ThemedText variant="muted" size={12} hierarchy="caption">
                    {t(reasonHintKey(code))}
                  </ThemedText>
                </View>
              </TouchableOpacity>
            );
          })}

          {/* ── Optional note; REQUIRED when the reason is `other` ── */}
          <View style={styles.noteGroup}>
            <ThemedText size={13} variant="secondary">
              {t('reportNoteLabel')}
              {noteRequired ? ' *' : ''}
            </ThemedText>
            <TextInput
              style={[
                styles.noteInput,
                {
                  borderColor: theme.colors.border.default,
                  backgroundColor: theme.colors.background.surface,
                  color: theme.colors.text.primary,
                },
              ]}
              value={note}
              onChangeText={setNote}
              placeholder={t('reportNotePlaceholder')}
              placeholderTextColor={theme.colors.text.muted}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              editable={!isLoading}
              testID="report-note-input"
            />
          </View>

          {/* ── Inline failure: neutral, selection preserved ── */}
          {error && (
            <View style={styles.errorRow} testID="report-error">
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

        {/* ── Footer: Submit + Discard ── */}
        <View style={styles.footer}>
          <ThemedButton
            label={t('reportSubmit')}
            onPress={handleSubmit}
            disabled={!canSubmit}
            icon="send-outline"
            testID="report-submit"
          />
          <ThemedButton
            label={t('reportDiscard')}
            onPress={resetAndClose}
            variant="ghost"
            testID="report-discard"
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
    gap: 16,
  },
  radioRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 16,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  radioText: {
    flex: 1,
    gap: 2,
  },
  noteGroup: {
    gap: 6,
    marginTop: 8,
  },
  noteInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 88,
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

export default ReportSheet;
