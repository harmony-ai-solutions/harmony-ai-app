/**
 * Rive manifest (mapping) editor — avatar feature 6-2, the advanced tier of the
 * 5-2 library/detail surface.
 *
 * Visible for `variant: "rive"` library items only. Validation is delegated to
 * the shared `validateRiveManifest()` (no rule is re-implemented here) and the
 * structured issues are rendered with their code + path; missing artboard /
 * state-machine names are WARNINGS because the runtime falls back to the file's
 * first ones. Saving writes the authored object back into the item's
 * `manifest_json` through `updateLibraryItem` — the 1-3 CRUD route, no invented
 * endpoint.
 *
 * ── PREVIEW DECISION (v1, recorded) ────────────────────────────────────────
 *
 * 6-2 asked for a simplified preview ("first artboard render only"). Rendering
 * an artboard requires the full Rive runtime (WASM + a canvas), which on the
 * phone would mean a second, authenticated WebView that fetches the `.riv`
 * bytes — out of scope for this slice. The documented v1 choice is therefore
 * **validation-only, no preview**: the editor shows the validator's structured
 * issues (and the runtime's first-artboard fallback) and the saved mapping.
 * The `riveEditor.previewNote` string states this to the user.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useAppTheme } from '../../contexts/ThemeContext';
import type { Theme } from '../../theme/types';
import { ThemedText } from '../themed/ThemedText';
import { ThemedButton } from '../themed/ThemedButton';
import { AvatarChip } from './AvatarChip';
import {
  RIVE_TRIGGER_KEYS,
  RIVE_VALUE_KINDS,
  draftFromManifest,
  isCanonicalViseme,
  manifestFromDraft,
  riveAssetsOf,
  riveInventoryOf,
  validateDraft,
  visemeOptions,
  type RiveEditorDraft,
  type RiveValueKind,
  type RiveValueRow,
} from '../../utils/avatarRiveManifestEditor';
import { updateLibraryItem } from '../../services/avatar/avatarClient';

/** The library item the editor writes to (a subset of the list DTO). */
export interface RiveManifestEditorItem {
  id: string;
  variant?: string;
  manifest?: unknown;
}

export interface RiveManifestEditorProps {
  item: RiveManifestEditorItem | null;
  /** The resolved manifest (assets/inventory) when the detail sheet loaded it. */
  resolved?: unknown;
  /** Called with the PUT result so the parent can refresh its cache. */
  onSaved?: (updated: unknown) => void;
  testID?: string;
}

/** Deep-ish clone of a draft (arrays are the only mutable members). */
function cloneDraft(draft: RiveEditorDraft): RiveEditorDraft {
  return {
    ...draft,
    mappings: draft.mappings.map(row => ({ ...row })),
    visemes: draft.visemes.map(row => ({ ...row })),
    stances: draft.stances.map(row => ({ ...row })),
    triggers: { ...draft.triggers },
    extras: { ...draft.extras },
  };
}

/** Replace one row in an array immutably. */
function patchRow<T extends object>(
  rows: T[],
  index: number,
  patch: Partial<T>,
): T[] {
  return rows.map((row, rowIndex) =>
    rowIndex === index ? { ...row, ...patch } : row,
  );
}

function inputStyle(theme: Theme | null | undefined) {
  return {
    color: theme?.colors.text.primary ?? '#ffffff',
    borderColor: theme?.colors.border.default ?? '#333333',
    backgroundColor: theme?.colors.background.surface ?? '#151d30',
  };
}

/** One key/input/value row shared by expressions and stances. */
const MappingRow: React.FC<{
  row: RiveValueRow;
  keyLabel: string;
  onChange: (patch: Partial<RiveValueRow>) => void;
  onRemove: () => void;
  testID?: string;
}> = ({ row, keyLabel, onChange, onRemove, testID }) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();
  return (
    <View style={styles.row} testID={testID}>
      <TextInput
        value={row.key}
        onChangeText={key => onChange({ key })}
        placeholder={keyLabel}
        placeholderTextColor={theme?.colors.text.muted}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, inputStyle(theme)]}
        accessibilityLabel={keyLabel}
      />
      <TextInput
        value={row.input}
        onChangeText={input => onChange({ input })}
        placeholder={t('riveEditor.inputName')}
        placeholderTextColor={theme?.colors.text.muted}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.input, inputStyle(theme)]}
        accessibilityLabel={t('riveEditor.inputName')}
      />
      <View style={styles.chipRow}>
        {RIVE_VALUE_KINDS.map(kind => (
          <AvatarChip
            key={kind}
            label={t(`riveEditor.valueKinds.${kind}`)}
            selected={row.valueKind === kind}
            onPress={() => onChange({ valueKind: kind as RiveValueKind })}
            testID={testID ? `${testID}-kind-${kind}` : undefined}
          />
        ))}
      </View>
      {row.valueKind !== 'unset' ? (
        <TextInput
          value={row.valueText}
          onChangeText={valueText => onChange({ valueText })}
          placeholder={row.valueKind === 'boolean' ? 'true' : '1'}
          placeholderTextColor={theme?.colors.text.muted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, inputStyle(theme)]}
          accessibilityLabel={t('riveEditor.value')}
        />
      ) : null}
      <ThemedButton
        label={t('riveEditor.removeRow')}
        variant="ghost"
        onPress={onRemove}
        testID={testID ? `${testID}-remove` : undefined}
      />
    </View>
  );
};

/**
 * The rive mapping editor. Collapsed by default (the advanced tier is opt-in),
 * and rendered only for `variant: "rive"` items by its parent.
 */
export const RiveManifestEditor: React.FC<RiveManifestEditorProps> = ({
  item,
  resolved = null,
  onSaved,
  testID = 'rive-manifest-editor',
}) => {
  const { t } = useTranslation('avatar');
  const { theme } = useAppTheme();

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<RiveEditorDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);

  const resolvedRecord =
    resolved && typeof resolved === 'object'
      ? (resolved as { manifest?: unknown })
      : null;

  const source = useMemo(
    () => item?.manifest ?? resolvedRecord?.manifest ?? {},
    [item?.manifest, resolvedRecord?.manifest],
  );

  useEffect(() => {
    setDraft(draftFromManifest(source));
    setSaveError('');
    setSaved(false);
  }, [item?.id, source]);

  const assets = useMemo(
    () => riveAssetsOf(resolved as { assets?: unknown[] } | null),
    [resolved],
  );
  const inventory = useMemo(
    () => riveInventoryOf(resolved as { assets?: unknown[] } | null),
    [resolved],
  );
  const validation = useMemo(
    () => (draft ? validateDraft(draft, assets) : null),
    [draft, assets],
  );

  const visemeList = useMemo(
    () => visemeOptions((draft?.visemes ?? []).map(row => row.viseme)),
    [draft?.visemes],
  );

  if (!item || (item.variant ?? '') !== 'rive') return null;

  const patch = (changes: Partial<RiveEditorDraft>) =>
    setDraft(current => (current ? { ...current, ...changes } : current));

  const patchMapping = (index: number, changes: Partial<RiveValueRow>) => {
    if (!draft) return;
    patch({ mappings: patchRow(draft.mappings, index, changes) });
  };
  const patchStance = (index: number, changes: Partial<RiveValueRow>) => {
    if (!draft) return;
    patch({ stances: patchRow(draft.stances, index, changes) });
  };
  const patchViseme = (index: number, changes: Partial<{ viseme: string; input: string }>) => {
    if (!draft) return;
    patch({ visemes: patchRow(draft.visemes, index, changes) });
  };

  const issues = validation?.issues ?? [];
  const errors = issues.filter(issue => issue.severity === 'error');
  const warnings = issues.filter(issue => issue.severity !== 'error');

  const handleSave = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setSaveError('');
    setSaved(false);
    try {
      const authored = manifestFromDraft(cloneDraft(draft));
      const updated = await updateLibraryItem(item.id, { manifest: authored });
      setSaved(true);
      onSaved?.(updated);
    } catch (error) {
      setSaveError(
        t('riveEditor.saveFailed', {
          message: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.head}>
        <ThemedText size={12} weight="bold">
          {t('riveEditor.title')}
        </ThemedText>
        <ThemedButton
          label={open ? t('riveEditor.collapse') : t('riveEditor.expand')}
          variant="outline"
          onPress={() => setOpen(value => !value)}
          testID={`${testID}-toggle`}
        />
      </View>
      <ThemedText size={9} variant="muted">
        {t('riveEditor.previewNote')}
      </ThemedText>

      {open && draft ? (
        <View style={styles.body}>
          <ThemedText size={10} variant="muted">
            {t('riveEditor.hint')}
          </ThemedText>

          <TextInput
            value={draft.artboard}
            onChangeText={artboard => patch({ artboard })}
            placeholder={t('riveEditor.artboardPlaceholder')}
            placeholderTextColor={theme?.colors.text.muted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, inputStyle(theme)]}
            accessibilityLabel={t('riveEditor.artboard')}
          />
          {inventory.artboards.length > 0 ? (
            <View style={styles.chipRow}>
              {inventory.artboards.map(name => (
                <AvatarChip
                  key={`artboard-${name}`}
                  label={name}
                  selected={draft.artboard === name}
                  onPress={() => patch({ artboard: name })}
                />
              ))}
            </View>
          ) : null}

          <TextInput
            value={draft.stateMachine}
            onChangeText={stateMachine => patch({ stateMachine })}
            placeholder={t('riveEditor.stateMachinePlaceholder')}
            placeholderTextColor={theme?.colors.text.muted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, inputStyle(theme)]}
            accessibilityLabel={t('riveEditor.stateMachine')}
          />
          {inventory.stateMachines.length > 0 ? (
            <View style={styles.chipRow}>
              {inventory.stateMachines.map(name => (
                <AvatarChip
                  key={`sm-${name}`}
                  label={name}
                  selected={draft.stateMachine === name}
                  onPress={() => patch({ stateMachine: name })}
                />
              ))}
            </View>
          ) : null}

          <TextInput
            value={draft.defaultState}
            onChangeText={defaultState => patch({ defaultState })}
            placeholder="neutral"
            placeholderTextColor={theme?.colors.text.muted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.input, inputStyle(theme)]}
            accessibilityLabel={t('riveEditor.defaultState')}
          />

          <ThemedText size={11} weight="medium">
            {t('riveEditor.mappingsTitle')}
          </ThemedText>
          <ThemedText size={9} variant="muted">
            {t('riveEditor.mappingsHint')}
          </ThemedText>
          {draft.mappings.map((row, index) => (
            <MappingRow
              key={`mapping-${index}`}
              row={row}
              keyLabel={t('riveEditor.expressionKey')}
              onChange={changes => patchMapping(index, changes)}
              onRemove={() =>
                patch({
                  mappings: draft.mappings.filter((_, i) => i !== index),
                })
              }
              testID={`${testID}-mapping-${index}`}
            />
          ))}
          <ThemedButton
            label={t('riveEditor.addMapping')}
            variant="secondary"
            onPress={() =>
              patch({
                mappings: [
                  ...draft.mappings,
                  { key: '', input: '', valueKind: 'unset', valueText: '' },
                ],
              })
            }
            testID={`${testID}-add-mapping`}
          />

          <ThemedText size={11} weight="medium">
            {t('riveEditor.visemesTitle')}
          </ThemedText>
          <ThemedText size={9} variant="muted">
            {t('riveEditor.visemesHint')}
          </ThemedText>
          {draft.visemes.map((row, index) => (
            <View key={`viseme-${index}`} style={styles.row}>
              <View style={styles.chipRow}>
                {visemeList.map(viseme => (
                  <AvatarChip
                    key={`viseme-${index}-${viseme}`}
                    label={viseme}
                    selected={row.viseme === viseme}
                    onPress={() => patchViseme(index, { viseme })}
                  />
                ))}
              </View>
              <TextInput
                value={row.viseme}
                onChangeText={viseme => patchViseme(index, { viseme })}
                placeholder={t('riveEditor.viseme')}
                placeholderTextColor={theme?.colors.text.muted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, inputStyle(theme)]}
                accessibilityLabel={t('riveEditor.viseme')}
              />
              {!isCanonicalViseme(row.viseme) && row.viseme !== '' ? (
                <ThemedText
                  size={9}
                  style={{ color: theme?.colors.status.warning ?? '#f59e0b' }}
                >
                  {t('riveEditor.issueCodes.unknown_viseme')}
                </ThemedText>
              ) : null}
              <TextInput
                value={row.input}
                onChangeText={input => patchViseme(index, { input })}
                placeholder={t('riveEditor.inputName')}
                placeholderTextColor={theme?.colors.text.muted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, inputStyle(theme)]}
                accessibilityLabel={t('riveEditor.inputName')}
              />
              <ThemedButton
                label={t('riveEditor.removeRow')}
                variant="ghost"
                onPress={() =>
                  patch({
                    visemes: draft.visemes.filter((_, i) => i !== index),
                  })
                }
              />
            </View>
          ))}
          <ThemedButton
            label={t('riveEditor.addViseme')}
            variant="secondary"
            onPress={() =>
              patch({ visemes: [...draft.visemes, { viseme: 'aa', input: '' }] })
            }
            testID={`${testID}-add-viseme`}
          />

          <ThemedText size={11} weight="medium">
            {t('riveEditor.stancesTitle')}
          </ThemedText>
          <ThemedText size={9} variant="muted">
            {t('riveEditor.stancesHint')}
          </ThemedText>
          {draft.stances.map((row, index) => (
            <MappingRow
              key={`stance-${index}`}
              row={row}
              keyLabel={t('riveEditor.stanceKey')}
              onChange={changes => patchStance(index, changes)}
              onRemove={() =>
                patch({ stances: draft.stances.filter((_, i) => i !== index) })
              }
              testID={`${testID}-stance-${index}`}
            />
          ))}
          <ThemedButton
            label={t('riveEditor.addStance')}
            variant="secondary"
            onPress={() =>
              patch({
                stances: [
                  ...draft.stances,
                  { key: '', input: '', valueKind: 'unset', valueText: '' },
                ],
              })
            }
            testID={`${testID}-add-stance`}
          />

          <ThemedText size={11} weight="medium">
            {t('riveEditor.triggersTitle')}
          </ThemedText>
          {RIVE_TRIGGER_KEYS.map(key => (
            <TextInput
              key={`trigger-${key}`}
              value={draft.triggers[key] ?? ''}
              onChangeText={value =>
                patch({ triggers: { ...draft.triggers, [key]: value } })
              }
              placeholder={t(`riveEditor.triggers.${key}`)}
              placeholderTextColor={theme?.colors.text.muted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, inputStyle(theme)]}
              accessibilityLabel={t(`riveEditor.triggers.${key}`)}
              testID={`${testID}-trigger-${key}`}
            />
          ))}

          {issues.length > 0 ? (
            <View style={styles.issues} testID={`${testID}-issues`}>
              <ThemedText size={10} weight="medium">
                {errors.length > 0
                  ? t('riveEditor.errorsTitle')
                  : t('riveEditor.warningsTitle')}
              </ThemedText>
              {[...errors, ...warnings].map((issue, index) => (
                <ThemedText
                  key={`${issue.code}-${index}`}
                  size={9}
                  style={styles.mono}
                >
                  <ThemedText
                    size={9}
                    weight="bold"
                    style={{
                      color:
                        issue.severity === 'error'
                          ? theme?.colors.status.error
                          : theme?.colors.status.warning,
                    }}
                  >
                    {issue.code}
                  </ThemedText>
                  {' — '}
                  {t(`riveEditor.issueCodes.${issue.code}`, {
                    defaultValue: issue.message,
                  })}
                  {issue.path ? ` (${issue.path})` : ''}
                </ThemedText>
              ))}
            </View>
          ) : null}

          {saveError !== '' ? (
            <ThemedText size={10} style={{ color: theme?.colors.status.error }}>
              {saveError}
            </ThemedText>
          ) : null}
          {saved ? (
            <ThemedText
              size={10}
              style={{ color: theme?.colors.status.success }}
            >
              {t('riveEditor.saved')}
            </ThemedText>
          ) : null}

          <ThemedButton
            label={saving ? t('riveEditor.saving') : t('riveEditor.save')}
            onPress={handleSave}
            disabled={saving || errors.length > 0}
            testID={`${testID}-save`}
          />
          {errors.length > 0 ? (
            <ThemedText size={9} variant="muted">
              {t('riveEditor.blockedByErrors')}
            </ThemedText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  section: { gap: 6 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  body: { gap: 6 },
  row: {
    gap: 4,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(148,163,184,0.2)',
  },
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
  issues: { gap: 4 },
  mono: { fontFamily: 'monospace' },
});

export default RiveManifestEditor;
