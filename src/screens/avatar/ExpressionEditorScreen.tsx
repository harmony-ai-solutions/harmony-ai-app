/**
 * ExpressionEditorScreen — the tiered expression-set editor (avatar feature
 * 5-2; desktop 4-2 `ExpressionSetEditor` parity).
 *
 * BOTH tiers edit the SAME document through the shared 2-2 editor model —
 * validation, core-9 locking, the description-required rule and undo all come
 * from `@soulbitsai/avatar-profile-client`; this screen never re-implements a
 * rule, it only renders the model's state and surfaces its issue codes.
 *
 *   - **Simple** (default): core-9 show/hide + descriptions, a custom entry with
 *     a required description, and the idle-rule quick list.
 *   - **Advanced** (an in-section expander — owner ruling: the app is not a
 *     basic-only surface): the full idle-rule builder, per-entry variants map,
 *     and JSON import/export (share sheet / document picker).
 *
 * PERSISTENCE (Correction B): the engine's expression-set endpoint is GET-only,
 * so saving goes through the profile-extensions PUT
 * (`character_profiles.extensions["character.expressions"]`), isolated in
 * `saveExpressionSet`.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  Platform,
  Switch,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { pick } from '@react-native-documents/picker';
import RNFS from 'react-native-fs';

import { useAppTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/AppToastContext';
import { useBiometricLock } from '../../contexts/BiometricLockContext';
import { ScreenHeader } from '../../components/themed/ScreenHeader';
import { ThemedText } from '../../components/themed/ThemedText';
import { ThemedButton } from '../../components/themed/ThemedButton';
import { ThemedCard } from '../../components/themed/ThemedCard';
import { AvatarChip } from '../../components/avatar/AvatarChip';
import type { Theme } from '../../theme/types';
import type { RootStackParamList } from '../../navigation/AppNavigator';
import {
  IDLE_QUICK_RULES,
  addCustomEntry,
  addCustomIdleRule,
  addQuickRule,
  canRedoEdit,
  canUndoEdit,
  coreRows,
  customRows,
  editorSummary,
  entryByKey,
  exportJson,
  idleRuleVocabulary,
  importJson,
  issuesOf,
  quickRuleAvailable,
  redoEdit,
  removeCustomEntry,
  removeRule,
  ruleValueBounds,
  safeCreateEditorState,
  setEntryVariants,
  toggleEntryHidden,
  undoEdit,
  updateEntryDescription,
} from '../../utils/avatarExpressionUtils';
import { avatarErrorMessage } from '../../utils/avatarRejectCodes';
import {
  loadExpressionSetSource,
  saveExpressionSet,
} from '../../services/avatar/avatarClient';
import { hapticLightPress } from '../../utils/haptics';
import { createLogger } from '../../utils/logger';
import type {
  ExpressionSetEditorState,
  ExpressionSetIssue,
} from '@soulbitsai/avatar-profile-client';

const log = createLogger('[ExpressionEditorScreen]');

type Nav = NativeStackNavigationProp<RootStackParamList, 'ExpressionEditor'>;
type Route = RouteProp<RootStackParamList, 'ExpressionEditor'>;

const EXPORT_FILENAME = 'character-expressions.json';

// ── Issue list ────────────────────────────────────────────────────────────

/** Issue rows with the model's code kept visible (never re-worded). */
export const ExpressionIssues: React.FC<{
  issues: readonly ExpressionSetIssue[];
  testID?: string;
}> = ({ issues, testID }) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  if (issues.length === 0) return null;
  return (
    <View style={styles.issueList} testID={testID}>
      {issues.map((issue, index) => (
        <ThemedText
          key={`${issue.code}-${index}`}
          size={10}
          style={{ color: theme?.colors.status.error }}
        >
          <ThemedText size={10} weight="bold" style={styles.mono}>
            {issue.code}
          </ThemedText>
          {' — '}
          {t(`expressionEditor.issueCodes.${issue.code}`, {
            defaultValue: issue.message,
          })}
          {issue.path ? ` (${issue.path})` : ''}
        </ThemedText>
      ))}
    </View>
  );
};

// ── Description field (commit on blur = one undo step per edit) ───────────

const DescriptionField: React.FC<{
  value: string;
  placeholder: string;
  onCommit: (next: string) => void;
  disabled?: boolean;
  testID?: string;
}> = ({ value, placeholder, onCommit, disabled = false, testID }) => {
  const { theme } = useAppTheme();
  const [local, setLocal] = useState(value ?? '');
  useEffect(() => {
    setLocal(value ?? '');
  }, [value]);
  return (
    <TextInput
      value={local}
      onChangeText={setLocal}
      onBlur={() => {
        if (local !== (value ?? '')) onCommit(local);
      }}
      placeholder={placeholder}
      placeholderTextColor={theme?.colors.text.muted}
      editable={!disabled}
      style={[styles.input, inputStyle(theme)]}
      testID={testID}
    />
  );
};

// ── Screen ────────────────────────────────────────────────────────────────

export const ExpressionEditorScreen: React.FC = () => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();
  const { withExternalFlow } = useBiometricLock();

  const { profileId, profileName } = route.params;

  const [state, setState] = useState<ExpressionSetEditorState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadIssues, setLoadIssues] = useState<ExpressionSetIssue[]>([]);
  const [actionIssues, setActionIssues] = useState<ExpressionSetIssue[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const [jsonDraft, setJsonDraft] = useState('');
  const [jsonIssues, setJsonIssues] = useState<ExpressionSetIssue[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setActionIssues([]);
    setJsonIssues([]);
    try {
      const source = await loadExpressionSetSource(profileId);
      const result = safeCreateEditorState(source.raw ?? null);
      if (result.ok) {
        setState(result.state);
        setLoadIssues([]);
      } else {
        setState(null);
        setLoadIssues(result.issues);
      }
    } catch (error) {
      log.warn('failed to load the expression set:', String(error));
      setState(null);
      setLoadIssues([
        { code: 'expression_set_schema', message: avatarErrorMessage(error) },
      ]);
    } finally {
      setLoading(false);
    }
  }, [profileId]);

  useEffect(() => {
    void load();
  }, [load]);

  const apply = useCallback(
    (
      operation: (
        current: ExpressionSetEditorState,
      ) => ExpressionSetEditorState,
    ): boolean => {
      if (!state) return false;
      try {
        setState(operation(state));
        setActionIssues([]);
        return true;
      } catch (error) {
        setActionIssues(issuesOf(error));
        return false;
      }
    },
    [state],
  );

  const handleSave = async () => {
    if (!state || saving) return;
    setSaving(true);
    setActionIssues([]);
    try {
      const json = exportJson(state);
      await saveExpressionSet(profileId, state.doc, json);
      showToast(t('expressionEditor.saved'));
    } catch (error) {
      log.warn('failed to save the expression set:', String(error));
      setActionIssues(issuesOf(error));
      showToast(
        t('expressionEditor.saveFailed', {
          message: avatarErrorMessage(error),
        }),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleImportJson = (raw: unknown) => {
    if (!state) return;
    const result = importJson(state, raw);
    if (!result.ok) {
      setJsonIssues(result.issues);
      return;
    }
    setState(result.state);
    setJsonIssues([]);
    setJsonDraft('');
    setActionIssues([]);
    showToast(t('expressionEditor.imported'));
  };

  const importFromFile = async () => {
    try {
      const docs = await withExternalFlow(() =>
        pick({ allowMultiSelection: false, type: ['application/json'] }),
      );
      const doc = docs[0];
      if (!doc) return;
      // RNFS reads `content://` (Android) and absolute paths (iOS); only a
      // `file://` URI needs the scheme + percent-encoding stripped.
      const target = doc.uri.startsWith('file://')
        ? decodeURIComponent(doc.uri.replace('file://', ''))
        : doc.uri;
      const text = await RNFS.readFile(target, 'utf8');
      handleImportJson(text);
    } catch (error) {
      setJsonIssues([
        { code: 'expression_set_schema', message: String(error) },
      ]);
    }
  };

  const exportToShare = async () => {
    if (!state) return;
    let json = '';
    try {
      json = exportJson(state);
    } catch (error) {
      setActionIssues(issuesOf(error));
      return;
    }
    try {
      const path = `${RNFS.CachesDirectoryPath}/${EXPORT_FILENAME}`;
      await RNFS.writeFile(path, json, 'utf8');
      await Share.share(
        Platform.OS === 'ios'
          ? { url: `file://${path}`, title: EXPORT_FILENAME }
          : { message: json, title: EXPORT_FILENAME },
        { dialogTitle: t('expressionEditor.jsonTitle') },
      );
    } catch (error) {
      // Sharing is best-effort; the copy affordance below stays available.
      log.debug('expression export share failed:', String(error));
    }
  };

  const summary = useMemo(() => (state ? editorSummary(state) : null), [state]);
  const vocabulary = useMemo(() => idleRuleVocabulary(), []);
  const core = useMemo(() => (state ? coreRows(state) : []), [state]);
  const custom = useMemo(() => (state ? customRows(state) : []), [state]);

  const accent = theme?.colors.accent.primary ?? '#b84fd0';
  const danger = theme?.colors.status.error ?? '#ef4444';

  const visibleExpressions = useMemo(() => {
    if (!state) return [];
    return [
      ...core.filter(row => !row.hidden).map(row => row.key),
      ...custom
        .filter(entry => entry.kind !== 'stance')
        .map(entry => entry.key),
    ];
  }, [core, custom, state]);

  const visibleStances = useMemo(
    () =>
      custom.filter(entry => entry.kind === 'stance').map(entry => entry.key),
    [custom],
  );

  const variantsRows = useMemo(() => {
    if (!state) return [];
    return [
      ...core.map(row => ({
        key: row.key,
        kind: 'expression',
        variants: entryByKey(state, row.key)?.variants ?? {},
      })),
      ...custom.map(entry => ({
        key: entry.key,
        kind: entry.kind as string,
        variants: entry.variants ?? {},
      })),
    ];
  }, [core, custom, state]);

  const header = (
    <ScreenHeader
      title={t('expressionEditor.title')}
      subtitle={profileName}
      onBack={() => navigation.goBack()}
      right={
        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={() => apply(undoEdit)}
            disabled={!state || !canUndoEdit(state)}
            accessibilityRole="button"
            accessibilityLabel={t('expressionEditor.undo')}
            testID="expression-undo"
            style={styles.iconButton}
          >
            <Icon
              name="undo"
              size={18}
              color={
                state && canUndoEdit(state)
                  ? theme?.colors.text.primary
                  : theme?.colors.text.muted
              }
            />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => apply(redoEdit)}
            disabled={!state || !canRedoEdit(state)}
            accessibilityRole="button"
            accessibilityLabel={t('expressionEditor.redo')}
            testID="expression-redo"
            style={styles.iconButton}
          >
            <Icon
              name="redo"
              size={18}
              color={
                state && canRedoEdit(state)
                  ? theme?.colors.text.primary
                  : theme?.colors.text.muted
              }
            />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              hapticLightPress();
              void handleSave();
            }}
            disabled={!state || saving}
            accessibilityRole="button"
            accessibilityLabel={t('expressionEditor.save')}
            testID="expression-save"
            style={[styles.saveButton, { backgroundColor: accent + '22' }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <Icon name="content-save-outline" size={16} color={accent} />
            )}
          </TouchableOpacity>
        </View>
      }
    />
  );

  if (loading) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        {header}
        <ActivityIndicator size="small" color={accent} style={styles.loading} />
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {header}
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + 32 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <ThemedText size={11} variant="muted">
          {t('expressionEditor.hint')}
        </ThemedText>
        {summary ? (
          <ThemedText size={10} variant="muted" testID="expression-summary">
            {t('expressionEditor.summary', summary)}
          </ThemedText>
        ) : null}

        {loadIssues.length > 0 ? (
          <ThemedCard style={styles.card}>
            <ThemedText size={12} weight="medium">
              {t('expressionEditor.title')}
            </ThemedText>
            <ExpressionIssues
              issues={loadIssues}
              testID="expression-load-issues"
            />
            <ThemedButton
              label={t('library.retry')}
              variant="outline"
              onPress={() => {
                void load();
              }}
            />
          </ThemedCard>
        ) : null}

        {actionIssues.length > 0 ? (
          <View
            style={[
              styles.banner,
              { borderColor: danger + '66', backgroundColor: danger + '14' },
            ]}
            testID="expression-action-issues"
          >
            <ExpressionIssues issues={actionIssues} />
          </View>
        ) : null}

        {state ? (
          <>
            {/* ── Core-9 (both tiers) ──────────────────────────────── */}
            <ThemedCard style={styles.card}>
              <ThemedText size={13} weight="bold">
                {t('expressionEditor.coreTitle')}
              </ThemedText>
              <ThemedText size={10} variant="muted">
                {t('expressionEditor.coreHint')}
              </ThemedText>
              {core.map(row => (
                <View
                  key={row.key}
                  style={styles.coreRow}
                  testID={`expression-core-${row.key}`}
                >
                  <View style={styles.coreHead}>
                    <ThemedText
                      size={12}
                      weight="medium"
                      style={styles.coreKey}
                    >
                      {row.key}
                    </ThemedText>
                    <ThemedText size={10} variant="muted">
                      {row.hidden
                        ? t('expressionEditor.hidden')
                        : t('expressionEditor.shown')}
                    </ThemedText>
                    <Switch
                      value={!row.hidden}
                      onValueChange={() => {
                        apply(current => toggleEntryHidden(current, row.key));
                      }}
                      trackColor={{
                        false: theme?.colors.border.default ?? '#333333',
                        true: accent + '99',
                      }}
                      thumbColor={
                        !row.hidden ? accent : theme?.colors.text.muted
                      }
                      accessibilityLabel={`${t('expressionEditor.hide')} ${
                        row.key
                      }`}
                      testID={`expression-core-switch-${row.key}`}
                    />
                  </View>
                  <DescriptionField
                    value={row.description}
                    placeholder={t('expressionEditor.descriptionPlaceholder')}
                    onCommit={description =>
                      apply(current =>
                        updateEntryDescription(current, row.key, description),
                      )
                    }
                    testID={`expression-core-description-${row.key}`}
                  />
                </View>
              ))}
              <ThemedText size={10} variant="muted">
                {t('expressionEditor.lockedNotice')}
              </ThemedText>
            </ThemedCard>

            {/* ── Custom entries ───────────────────────────────────── */}
            <ThemedCard style={styles.card}>
              <ThemedText size={13} weight="bold">
                {t('expressionEditor.customTitle')}
              </ThemedText>
              {custom.length === 0 ? (
                <ThemedText size={10} variant="muted">
                  {t('expressionEditor.customEmpty')}
                </ThemedText>
              ) : null}
              {custom.map(entry => (
                <View
                  key={entry.key}
                  style={styles.customRow}
                  testID={`expression-custom-${entry.key}`}
                >
                  <View style={styles.coreHead}>
                    <ThemedText
                      size={12}
                      weight="medium"
                      style={styles.coreKey}
                    >
                      {entry.key}
                    </ThemedText>
                    <ThemedText size={9} variant="muted">
                      {t(
                        `expressionEditor.kinds.${
                          entry.kind === 'stance' ? 'stance' : 'expression'
                        }`,
                      )}
                    </ThemedText>
                    <TouchableOpacity
                      onPress={() =>
                        apply(current => removeCustomEntry(current, entry.key))
                      }
                      accessibilityRole="button"
                      accessibilityLabel={t('expressionEditor.remove')}
                      testID={`expression-remove-${entry.key}`}
                      style={styles.iconButton}
                    >
                      <Icon
                        name="close"
                        size={16}
                        color={theme?.colors.text.muted}
                      />
                    </TouchableOpacity>
                  </View>
                  <DescriptionField
                    value={entry.description ?? ''}
                    placeholder={t('expressionEditor.descriptionPlaceholder')}
                    onCommit={description =>
                      apply(current =>
                        updateEntryDescription(current, entry.key, description),
                      )
                    }
                    testID={`expression-description-${entry.key}`}
                  />
                </View>
              ))}
              <AddCustomEntry
                onSubmit={input =>
                  apply(current => addCustomEntry(current, input))
                }
              />
            </ThemedCard>

            {/* ── Idle rules ───────────────────────────────────────── */}
            <ThemedCard style={styles.card}>
              <ThemedText size={13} weight="bold">
                {t('expressionEditor.idleTitle')}
              </ThemedText>
              <ThemedText size={10} variant="muted">
                {t('expressionEditor.idleHint')}
              </ThemedText>
              {state.doc.idleRules.length === 0 ? (
                <ThemedText size={10} variant="muted">
                  {t('expressionEditor.idleEmpty')}
                </ThemedText>
              ) : null}
              {state.doc.idleRules.map((rule, index) => (
                <View
                  key={`${rule.when.emotion}-${index}`}
                  style={styles.ruleRow}
                  testID={`expression-rule-${index}`}
                >
                  <ThemedText
                    size={11}
                    style={styles.ruleText}
                    numberOfLines={2}
                  >
                    {t('expressionEditor.idleRuleText', {
                      emotion: rule.when.emotion,
                      op: rule.when.op,
                      value: rule.when.value,
                      key: rule.then.key,
                      stance: rule.then.stance ?? '',
                    })}
                  </ThemedText>
                  <TouchableOpacity
                    onPress={() => apply(current => removeRule(current, index))}
                    accessibilityRole="button"
                    accessibilityLabel={t('expressionEditor.idleRemove')}
                    testID={`expression-rule-remove-${index}`}
                    style={styles.iconButton}
                  >
                    <Icon
                      name="close"
                      size={16}
                      color={theme?.colors.text.muted}
                    />
                  </TouchableOpacity>
                </View>
              ))}

              <ThemedText size={11} variant="muted" weight="medium">
                {t('expressionEditor.idleQuickTitle')}
              </ThemedText>
              <View style={styles.chipRow}>
                {IDLE_QUICK_RULES.map(preset => (
                  <AvatarChip
                    key={preset.id}
                    label={t(`expressionEditor.idleQuick.${preset.id}`)}
                    disabled={!quickRuleAvailable(state, preset)}
                    onPress={() =>
                      apply(current => addQuickRule(current, preset.id))
                    }
                    testID={`expression-quick-${preset.id}`}
                  />
                ))}
              </View>
            </ThemedCard>

            {/* ── Advanced (in-section expander) ───────────────────── */}
            <TouchableOpacity
              style={[
                styles.advancedToggle,
                {
                  borderColor:
                    (theme?.colors.border.default ?? '#333333') + '66',
                  backgroundColor: advanced ? accent + '14' : 'transparent',
                },
              ]}
              onPress={() => {
                hapticLightPress();
                setAdvanced(current => !current);
              }}
              accessibilityRole="button"
              accessibilityState={{ expanded: advanced }}
              testID="expression-advanced-toggle"
            >
              <Icon
                name={advanced ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={accent}
              />
              <ThemedText size={12} weight="medium" style={{ color: accent }}>
                {t('expressionEditor.advanced')}
              </ThemedText>
              <ThemedText size={10} variant="muted" style={styles.flex}>
                {t('expressionEditor.advancedHint')}
              </ThemedText>
            </TouchableOpacity>

            {advanced ? (
              <>
                <ThemedCard style={styles.card}>
                  <ThemedText size={13} weight="bold">
                    {t('expressionEditor.builderTitle')}
                  </ThemedText>
                  <IdleRuleBuilder
                    expressions={visibleExpressions}
                    stances={visibleStances}
                    emotions={vocabulary.emotions}
                    ops={vocabulary.ops}
                    onAdd={rule =>
                      apply(current => addCustomIdleRule(current, rule))
                    }
                  />
                </ThemedCard>

                <ThemedCard style={styles.card}>
                  <ThemedText size={13} weight="bold">
                    {t('expressionEditor.variantsTitle')}
                  </ThemedText>
                  <ThemedText size={10} variant="muted">
                    {t('expressionEditor.variantsHint')}
                  </ThemedText>
                  {variantsRows.map(entry => (
                    <View key={entry.key} style={styles.customRow}>
                      <ThemedText size={11} weight="medium">
                        {entry.key}
                      </ThemedText>
                      <VariantsEditor
                        variants={entry.variants}
                        onCommit={variants =>
                          apply(current =>
                            setEntryVariants(current, entry.key, variants),
                          )
                        }
                        testID={`expression-variants-${entry.key}`}
                      />
                    </View>
                  ))}
                </ThemedCard>

                <ThemedCard style={styles.card}>
                  <ThemedText size={13} weight="bold">
                    {t('expressionEditor.jsonTitle')}
                  </ThemedText>
                  <ThemedText size={10} variant="muted">
                    {t('expressionEditor.jsonHint')}
                  </ThemedText>
                  <View style={styles.chipRow}>
                    <ThemedButton
                      label={t('expressionEditor.exportJson')}
                      variant="secondary"
                      icon="share-variant"
                      onPress={() => {
                        void exportToShare();
                      }}
                      testID="expression-export-json"
                    />
                    <ThemedButton
                      label={t('expressionEditor.importFile')}
                      variant="secondary"
                      icon="file-import-outline"
                      onPress={() => {
                        void importFromFile();
                      }}
                      testID="expression-import-file"
                    />
                    <ThemedButton
                      label={t('expressionEditor.importJson')}
                      variant="secondary"
                      icon="content-paste"
                      onPress={() => handleImportJson(jsonDraft)}
                      disabled={jsonDraft.trim() === ''}
                      testID="expression-import-json"
                    />
                  </View>
                  <TextInput
                    value={jsonDraft}
                    onChangeText={setJsonDraft}
                    multiline
                    numberOfLines={6}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder={t('expressionEditor.jsonPlaceholder')}
                    placeholderTextColor={theme?.colors.text.muted}
                    style={[styles.input, styles.jsonInput, inputStyle(theme)]}
                    testID="expression-json-draft"
                  />
                  <ExpressionIssues
                    issues={jsonIssues}
                    testID="expression-json-issues"
                  />
                  <TouchableOpacity
                    onPress={() => {
                      try {
                        setJsonDraft(exportJson(state));
                        setJsonIssues([]);
                      } catch (error) {
                        setActionIssues(issuesOf(error));
                      }
                    }}
                    accessibilityRole="button"
                    testID="expression-load-current-json"
                  >
                    <ThemedText size={10} variant="accent">
                      {t('expressionEditor.loadCurrent')}
                    </ThemedText>
                  </TouchableOpacity>
                </ThemedCard>
              </>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
};

// ── Add custom entry ──────────────────────────────────────────────────────

const AddCustomEntry: React.FC<{
  onSubmit: (input: {
    key: string;
    kind: string;
    description: string;
  }) => boolean;
}> = ({ onSubmit }) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  const [key, setKey] = useState('');
  const [kind, setKind] = useState<'expression' | 'stance'>('expression');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  const submit = () => {
    if (key.trim() === '' || description.trim() === '') {
      setError(t('expressionEditor.descriptionRequired'));
      return;
    }
    const ok = onSubmit({
      key: key.trim(),
      kind,
      description: description.trim(),
    });
    if (ok) {
      setKey('');
      setDescription('');
      setError('');
    }
  };

  return (
    <View style={styles.addEntry} testID="expression-add-custom">
      <ThemedText size={11} variant="muted" weight="medium">
        {t('expressionEditor.addTitle')}
      </ThemedText>
      <TextInput
        value={key}
        onChangeText={setKey}
        placeholder={t('expressionEditor.keyPlaceholder')}
        placeholderTextColor={theme?.colors.text.muted}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, inputStyle(theme)]}
        testID="expression-add-key"
      />
      <View style={styles.chipRow}>
        <AvatarChip
          label={t('expressionEditor.kinds.expression')}
          selected={kind === 'expression'}
          accessibilityRole="radio"
          onPress={() => setKind('expression')}
          testID="expression-add-kind-expression"
        />
        <AvatarChip
          label={t('expressionEditor.kinds.stance')}
          selected={kind === 'stance'}
          accessibilityRole="radio"
          onPress={() => setKind('stance')}
          testID="expression-add-kind-stance"
        />
      </View>
      <TextInput
        value={description}
        onChangeText={setDescription}
        placeholder={t('expressionEditor.descriptionPlaceholder')}
        placeholderTextColor={theme?.colors.text.muted}
        style={[styles.input, inputStyle(theme)]}
        testID="expression-add-description"
      />
      {error ? (
        <ThemedText size={10} style={{ color: theme?.colors.status.error }}>
          {error}
        </ThemedText>
      ) : null}
      <ThemedButton
        label={t('expressionEditor.add')}
        variant="secondary"
        onPress={submit}
        testID="expression-add-submit"
      />
      <ThemedText size={9} variant="muted">
        {t('expressionEditor.keyHint')}
      </ThemedText>
    </View>
  );
};

// ── Idle-rule builder (Advanced) ──────────────────────────────────────────

interface IdleRuleBuilderProps {
  expressions: string[];
  stances: string[];
  emotions: string[];
  ops: string[];
  onAdd: (rule: {
    emotion: string;
    op: string;
    value: number;
    key: string;
    stance?: string;
  }) => void;
}

const IdleRuleBuilder: React.FC<IdleRuleBuilderProps> = ({
  expressions,
  stances,
  emotions,
  ops,
  onAdd,
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();

  const [emotion, setEmotion] = useState<string>(emotions[0] ?? 'joy');
  const [op, setOp] = useState<string>(ops[0] ?? '>=');
  const [value, setValue] = useState('5');
  const [key, setKey] = useState(expressions[0] ?? '');
  const [stance, setStance] = useState('');

  useEffect(() => {
    if (expressions.length > 0 && !expressions.includes(key)) {
      setKey(expressions[0]);
    }
  }, [expressions, key]);

  const bounds = ruleValueBounds(emotion);

  const submit = () => {
    const numeric = Number(value);
    onAdd({
      emotion,
      op,
      value: Number.isFinite(numeric) ? numeric : 0,
      key,
      ...(stance ? { stance } : {}),
    });
  };

  return (
    <View style={styles.builder} testID="expression-idle-builder">
      <ThemedText size={10} variant="muted" weight="medium">
        {t('expressionEditor.builderEmotion')}
      </ThemedText>
      <View style={styles.chipRow}>
        {emotions.map(id => (
          <AvatarChip
            key={id}
            label={id}
            selected={emotion === id}
            accessibilityRole="radio"
            onPress={() => setEmotion(id)}
            testID={`expression-builder-emotion-${id}`}
          />
        ))}
      </View>

      <ThemedText size={10} variant="muted" weight="medium">
        {t('expressionEditor.builderOp')}
      </ThemedText>
      <View style={styles.chipRow}>
        {ops.map(id => (
          <AvatarChip
            key={id}
            label={id}
            selected={op === id}
            accessibilityRole="radio"
            onPress={() => setOp(id)}
            testID={`expression-builder-op-${id === '>=' ? 'gte' : 'lte'}`}
          />
        ))}
      </View>

      <ThemedText size={10} variant="muted" weight="medium">
        {t('expressionEditor.builderValue')}
      </ThemedText>
      <TextInput
        value={value}
        onChangeText={setValue}
        keyboardType="numeric"
        style={[styles.input, inputStyle(theme)]}
        testID="expression-builder-value"
      />
      <ThemedText size={9} variant="muted">
        {t('expressionEditor.boundsHint', {
          min: bounds.min,
          max: bounds.max,
        })}
      </ThemedText>

      <ThemedText size={10} variant="muted" weight="medium">
        {t('expressionEditor.builderKey')}
      </ThemedText>
      <View style={styles.chipRow}>
        {expressions.map(id => (
          <AvatarChip
            key={id}
            label={id}
            selected={key === id}
            accessibilityRole="radio"
            onPress={() => setKey(id)}
            testID={`expression-builder-key-${id}`}
          />
        ))}
      </View>

      {stances.length > 0 ? (
        <>
          <ThemedText size={10} variant="muted" weight="medium">
            {t('expressionEditor.builderStance')}
          </ThemedText>
          <View style={styles.chipRow}>
            <AvatarChip
              label={t('expressionEditor.builderNone')}
              selected={stance === ''}
              accessibilityRole="radio"
              onPress={() => setStance('')}
              testID="expression-builder-stance-none"
            />
            {stances.map(id => (
              <AvatarChip
                key={id}
                label={id}
                selected={stance === id}
                accessibilityRole="radio"
                onPress={() => setStance(id)}
                testID={`expression-builder-stance-${id}`}
              />
            ))}
          </View>
        </>
      ) : null}

      <ThemedButton
        label={t('expressionEditor.builderAdd')}
        variant="secondary"
        onPress={submit}
        disabled={!key}
        testID="expression-builder-add"
      />
    </View>
  );
};

// ── Variants editor (Advanced) ────────────────────────────────────────────

const VariantsEditor: React.FC<{
  variants: Record<string, string>;
  onCommit: (next: Record<string, string>) => void;
  testID?: string;
}> = ({ variants, onCommit, testID }) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();

  const serialized = Object.entries(variants ?? {})
    .map(([name, value]) => `${name}=${value}`)
    .join('\n');
  const [local, setLocal] = useState(serialized);

  useEffect(() => {
    setLocal(serialized);
  }, [serialized]);

  const commit = () => {
    const next: Record<string, string> = {};
    for (const line of local.split('\n')) {
      const trimmed = line.trim();
      if (trimmed === '') continue;
      const index = trimmed.indexOf('=');
      if (index <= 0) continue;
      next[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
    }
    onCommit(next);
  };

  return (
    <TextInput
      value={local}
      onChangeText={setLocal}
      onBlur={commit}
      multiline
      numberOfLines={3}
      autoCapitalize="none"
      autoCorrect={false}
      placeholder={`${t('expressionEditor.variantName')}=${t(
        'expressionEditor.variantValue',
      )}`}
      placeholderTextColor={theme?.colors.text.muted}
      style={[styles.input, styles.variantsInput, inputStyle(theme)]}
      testID={testID}
    />
  );
};

function inputStyle(theme: Theme | null | undefined) {
  return {
    color: theme?.colors.text.primary ?? '#ffffff',
    borderColor: theme?.colors.border.default ?? '#333333',
    backgroundColor: theme?.colors.background.surface ?? '#151d30',
  };
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 14, paddingTop: 8, gap: 10 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconButton: { padding: 4 },
  saveButton: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  card: { padding: 12, gap: 8 },
  loading: { marginTop: 32, alignSelf: 'center' },
  banner: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  issueList: { gap: 4 },
  mono: { fontFamily: 'monospace' },
  coreRow: { gap: 4, paddingVertical: 4 },
  coreHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  coreKey: { flex: 1 },
  customRow: {
    gap: 4,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(148,163,184,0.2)',
  },
  ruleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ruleText: { flex: 1 },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 40,
    fontSize: 13,
  },
  jsonInput: {
    height: 120,
    textAlignVertical: 'top',
    paddingTop: 8,
    fontFamily: 'monospace',
  },
  variantsInput: {
    height: 64,
    textAlignVertical: 'top',
    paddingTop: 8,
    fontFamily: 'monospace',
  },
  addEntry: { gap: 6, paddingTop: 8 },
  builder: { gap: 6 },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  flex: { flex: 1 },
});

export default ExpressionEditorScreen;
