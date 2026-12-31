/**
 * LocalVadModelPrompt — the one-time explanation + download choice for the
 * local Silero speech model (local VAD, engine contract 1.23.0).
 *
 * Reusable: the speech test panel renders it inside the panel; the realtime
 * stage plan can render the same component for call mode's open microphone.
 * Nothing is downloaded until the user presses the download button; the
 * parent persists the choice and drives the service.
 */

import React from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import type { LocalVadModelState } from '../../services/vad/localVadModelService';

export interface LocalVadModelPromptProps {
  visible: boolean;
  state: LocalVadModelState;
  onDownload: () => void;
  onDismiss: () => void;
  onRetry: () => void;
}

export const LocalVadModelPrompt: React.FC<LocalVadModelPromptProps> = ({
  visible,
  state,
  onDownload,
  onDismiss,
  onRetry,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('voiceInput');

  if (!visible || !theme) return null;

  const downloading = state.status === 'downloading';
  const failed = state.status === 'failed';
  const errorMessage = state.error || t('localModelDownloadFailedUnknown');

  return (
    <View
      testID="local-vad-model-prompt"
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.background.surface,
          borderColor: theme.colors.accent.primary + '66',
        },
      ]}
    >
      <ThemedText size={12.5} weight="medium" testID="local-vad-model-prompt-line">
        {t('localModelPromptLine')}
      </ThemedText>
      <ThemedText size={11} variant="muted" testID="local-vad-model-prompt-source">
        {t('localModelPromptSource')}
      </ThemedText>

      {downloading ? (
        <View testID="local-vad-model-prompt-progress" style={styles.progressRow}>
          <ActivityIndicator size="small" color={theme.colors.accent.primary} />
          <ThemedText size={11.5} variant="secondary">
            {t('localModelDownloading')}
          </ThemedText>
        </View>
      ) : failed ? (
        <View style={styles.failureBlock}>
          <ThemedText
            size={11.5}
            style={{ color: theme.colors.status.error }}
            testID="local-vad-model-prompt-error"
          >
            {t('localModelDownloadFailed', { message: errorMessage })}
          </ThemedText>
          <TouchableOpacity
            testID="local-vad-model-prompt-retry"
            onPress={onRetry}
            accessibilityRole="button"
            style={[
              styles.primaryButton,
              { backgroundColor: theme.colors.accent.primary },
            ]}
          >
            <ThemedText size={12} weight="medium" style={styles.primaryButtonText}>
              {t('localModelRetry')}
            </ThemedText>
          </TouchableOpacity>
        </View>
      ) : (
        <TouchableOpacity
          testID="local-vad-model-prompt-download"
          onPress={onDownload}
          accessibilityRole="button"
          style={[
            styles.primaryButton,
            { backgroundColor: theme.colors.accent.primary },
          ]}
        >
          <ThemedText size={12} weight="medium" style={styles.primaryButtonText}>
            {t('localModelDownloadButton')}
          </ThemedText>
        </TouchableOpacity>
      )}

      {!downloading ? (
        <TouchableOpacity
          testID="local-vad-model-prompt-dismiss"
          onPress={onDismiss}
          accessibilityRole="button"
          style={styles.dismissButton}
        >
          <ThemedText size={11.5} variant="muted">
            {t('localModelNotNow')}
          </ThemedText>
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  failureBlock: {
    gap: 8,
  },
  primaryButton: {
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  dismissButton: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
});
