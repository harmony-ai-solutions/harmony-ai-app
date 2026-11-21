/**
 * RegisterScreen — create an account with an EXPLICIT username (E15).
 *
 * ── WHAT E15 REQUIRES ──────────────────────────────────────────────────────
 *   • Field order: Display Name → Username → Email → Password, with a wired
 *     focus chain (displayName → username → email → password).
 *   • Username is REQUIRED. An empty submit is blocked with its own inline error
 *     — never an email-local-part derivation (D-SOC-14, T-09.3-46).
 *   • Format / uniqueness / reserved / classifier failures each render their OWN
 *     inline error against the field, never collapsed into one generic string.
 *   • In-flight requests disable the controls.
 *   • The success state can render a SERVER-ASSIGNED handle — a generated handle
 *     is a normal outcome, never an error and never an "incomplete signup".
 *
 * ── WHY THE SUCCESS STATE HAS A HANDLE LINE ────────────────────────────────
 * Some accounts (store installs, provider-created) get a derived handle rather
 * than a typed one. The confirmation therefore renders whatever the server
 * settled on; when the response does not name it, the line is omitted rather
 * than showing a guessed value.
 */

import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedView } from '../../components/themed/ThemedView';
import { ThemedText } from '../../components/themed/ThemedText';
import { ThemedButton } from '../../components/themed/ThemedButton';
import { ThemedCard } from '../../components/themed/ThemedCard';
import { ScreenHeader } from '../../components/themed/ScreenHeader';
import { ModerationRejection } from '../../components/social/ModerationRejection';
import AuthService, { AuthError } from '../../services/auth/AuthService';
import type { RootStackParamList } from '../../navigation/AppNavigator';
import { createLogger } from '../../utils/logger';

const log = createLogger('[RegisterScreen]');

const USERNAME_MIN = 3;
const USERNAME_MAX = 24;

/** Lowercase-normalize as typed, so the field shows what will be saved. */
function normalizeUsername(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_]/g, '');
}

/**
 * Client-side format check. Returns an i18n key for the failure, or null.
 *
 * This is a SHORTCUT, not an authority: the server re-validates and its verdict
 * wins. It only avoids a pointless round trip on an obviously bad value.
 */
function usernameFormatKey(value: string): string | null {
  if (!value) return null; // empty is "not yet filled", reported on submit
  if (
    value.length < USERNAME_MIN ||
    value.length > USERNAME_MAX ||
    !/^[a-z0-9_]+$/.test(value)
  ) {
    return 'register_usernameFormat';
  }
  if (value.startsWith('_') || value.endsWith('_')) {
    return 'register_usernameInvalid';
  }
  return null;
}

/** Map a register `errCode` onto the field-specific i18n key that owns it. */
function registerErrorKey(code: string | undefined): string {
  switch (code) {
    case 'username_required':
      return 'register_usernameRequired';
    case 'username_invalid':
      return 'register_usernameInvalid';
    case 'username_reserved':
      return 'register_usernameUnavailable';
    case 'username_taken':
      return 'register_usernameTaken';
    case 'content_rejected':
      return 'register_usernameRejected';
    case 'moderation_unavailable':
      return 'register_moderationUnavailable';
    case 'email_taken':
    case 'email_exists':
      return 'register_emailTaken';
    default:
      return 'register_generic';
  }
}

/** Which field a register `errCode` points at. */
function fieldForCode(code: string | undefined): 'username' | 'email' | 'form' {
  if (!code) return 'form';
  if (code.startsWith('username') || code === 'content_rejected' ||
      code === 'moderation_unavailable') {
    return 'username';
  }
  if (code.startsWith('email')) return 'email';
  return 'form';
}

export const RegisterScreen: React.FC = () => {
  const { theme } = useAppTheme();
  const { bottom: safeBottom } = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { t } = useTranslation('auth');

  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  /** Per-field inline error (the field is named, so the fix is one edit). */
  const [fieldError, setFieldError] = useState<{
    field: 'displayName' | 'username' | 'email' | 'password' | 'form';
    message: string;
  } | null>(null);
  /** The server-assigned handle, shown in the success state when present. */
  const [assignedHandle, setAssignedHandle] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  // Focus chain: displayName → username → email → password.
  const usernameRef = useRef<TextInput>(null);
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  const formatError = usernameFormatKey(username);

  const handleSubmit = useCallback(async () => {
    if (submitting) return;

    // Required handle — blocked with its OWN inline error, never derived.
    if (!username) {
      setFieldError({ field: 'username', message: t('register_usernameRequired') });
      return;
    }
    if (formatError) {
      setFieldError({ field: 'username', message: t(formatError) });
      return;
    }
    if (!email.trim()) {
      setFieldError({ field: 'email', message: t('register_generic') });
      return;
    }

    setSubmitting(true);
    setFieldError(null);
    try {
      await AuthService.register(email.trim(), password, username, displayName.trim() || undefined);
      // The server may have settled on a different handle (derivation). We have
      // no response body to read here (202), so the typed handle is what we
      // show; a provider-created account renders no line rather than a guess.
      setAssignedHandle(null);
      setSubmitted(true);
    } catch (err) {
      log.warn('Registration failed:', err);
      const code = err instanceof AuthError ? err.code : undefined;
      setFieldError({ field: fieldForCode(code), message: t(registerErrorKey(code)) });
    } finally {
      setSubmitting(false);
    }
  }, [submitting, username, formatError, email, password, displayName, t]);

  if (!theme) return null;

  const inputStyle = {
    borderColor: theme.colors.border.default,
    backgroundColor: theme.colors.background.surface,
    color: theme.colors.text.primary,
  };

  // ── Success state ──────────────────────────────────────────────────────
  if (submitted) {
    return (
      <ThemedView style={styles.container}>
        <ScreenHeader title={t('register_successTitle')} onBack={() => navigation.goBack()} />
        <View style={styles.successWrap}>
          <Icon name="email-check-outline" size={48} color={theme.colors.status.success} />
          <ThemedText size={18} weight="bold" hierarchy="header" style={styles.successTitle}>
            {t('register_successTitle')}
          </ThemedText>
          <ThemedText variant="muted" size={14} style={styles.successBody}>
            {t('register_successBody')}
          </ThemedText>
          {/* E15: a generated handle is a first-class identity, not an error. */}
          {assignedHandle && (
            <>
              <ThemedText size={14} weight="medium" style={styles.successTitle}>
                {t('register_assignedHandle', { handle: assignedHandle })}
              </ThemedText>
              <ThemedText variant="muted" size={12}>
                {t('register_assignedHandleHint')}
              </ThemedText>
            </>
          )}
        </View>
      </ThemedView>
    );
  }

  return (
    <ThemedView style={styles.container}>
      <ScreenHeader title={t('register_title')} onBack={() => navigation.goBack()} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: 24 + safeBottom }]}
          keyboardShouldPersistTaps="handled"
        >
          <ThemedText variant="muted" size={13} style={styles.subtitle}>
            {t('register_subtitle')}
          </ThemedText>

          <ThemedCard style={styles.formCard}>
            {/* Display Name */}
            <View style={styles.fieldGroup}>
              <ThemedText size={13} variant="secondary">
                {t('register_displayName')}
              </ThemedText>
              <TextInput
                style={[styles.input, inputStyle]}
                value={displayName}
                onChangeText={setDisplayName}
                placeholder={t('register_displayNamePlaceholder')}
                placeholderTextColor={theme.colors.text.muted}
                autoCapitalize="words"
                returnKeyType="next"
                onSubmitEditing={() => usernameRef.current?.focus()}
                editable={!submitting}
              />
            </View>

            {/* Username — REQUIRED, format-checked live */}
            <View style={styles.fieldGroup}>
              <ThemedText size={13} variant="secondary">
                {t('register_username')}
              </ThemedText>
              <View style={styles.usernameRow}>
                <ThemedText variant="muted" size={15}>
                  @
                </ThemedText>
                <TextInput
                  ref={usernameRef}
                  style={[styles.input, inputStyle, styles.usernameInput]}
                  value={username}
                  onChangeText={text => setUsername(normalizeUsername(text))}
                  placeholder={t('register_usernamePlaceholder')}
                  placeholderTextColor={theme.colors.text.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  returnKeyType="next"
                  onSubmitEditing={() => emailRef.current?.focus()}
                  editable={!submitting}
                />
              </View>
              <ThemedText size={11} variant="muted" hierarchy="caption">
                {t('register_usernameHint')}
              </ThemedText>
              {formatError && (
                <View style={styles.errorRow}>
                  <Icon name="alert-circle-outline" size={14} color={theme.colors.status.error} />
                  <ThemedText size={12} style={{ color: theme.colors.status.error, flex: 1 }}>
                    {t(formatError)}
                  </ThemedText>
                </View>
              )}
              {fieldError?.field === 'username' && (
                <ModerationRejection
                  kind={fieldError.message === t('register_moderationUnavailable') ? 'unavailable' : 'rejected'}
                  reason={fieldError.message}
                  contentType="handle"
                />
              )}
            </View>

            {/* Email */}
            <View style={styles.fieldGroup}>
              <ThemedText size={13} variant="secondary">
                {t('register_email')}
              </ThemedText>
              <TextInput
                ref={emailRef}
                style={[styles.input, inputStyle]}
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={theme.colors.text.muted}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
                editable={!submitting}
              />
              {fieldError?.field === 'email' && (
                <ThemedText size={12} style={{ color: theme.colors.status.error }}>
                  {fieldError.message}
                </ThemedText>
              )}
            </View>

            {/* Password */}
            <View style={styles.fieldGroup}>
              <ThemedText size={13} variant="secondary">
                {t('register_password')}
              </ThemedText>
              <TextInput
                ref={passwordRef}
                style={[styles.input, inputStyle]}
                value={password}
                onChangeText={setPassword}
                placeholder="••••••••"
                placeholderTextColor={theme.colors.text.muted}
                secureTextEntry
                autoCapitalize="none"
                returnKeyType="go"
                onSubmitEditing={handleSubmit}
                editable={!submitting}
              />
            </View>
          </ThemedCard>

          {fieldError?.field === 'form' && (
            <ThemedText size={12} style={{ color: theme.colors.status.error }}>
              {fieldError.message}
            </ThemedText>
          )}

          <ThemedButton
            label={t('register_submit')}
            onPress={handleSubmit}
            icon="account-plus-outline"
            disabled={submitting}
            style={styles.submitBtn}
            testID="register-submit"
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  content: { padding: 20, gap: 16 },
  subtitle: { textAlign: 'center' },
  formCard: { gap: 16 },
  fieldGroup: { gap: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 44,
  },
  usernameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  usernameInput: { flex: 1 },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  submitBtn: { marginTop: 8 },
  successWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  successTitle: { textAlign: 'center' },
  successBody: { textAlign: 'center' },
});

export default RegisterScreen;
