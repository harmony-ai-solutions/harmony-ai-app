/**
 * AssetDetailBodies — the per-kind detail body of a delivered library asset
 * (UI-SPEC Surface 2 §B, E11).
 *
 * Six kinds, six bodies:
 *   character_card     → the existing card rendering (name + fields)
 *   text_pack          → entry list (title + teaser), bounded with "+N more"
 *   image_pack         → bounded multi-column grid
 *   voice_design       → config summary (model/language/voice + tunables)
 *   inference_preset   → sampling-parameter rows
 *   theme              → existing (the theme body rendered as text)
 *
 * Two rules every body obeys:
 *   1. An EMPTY payload renders an explicit empty body string — never a bare
 *      section header floating over nothing.
 *   2. An ABSENT optional field renders an explicit `—` — never a blank row and
 *      never a fabricated value.
 */
import React from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { SectionHeader } from '../themed/SectionHeader';
import { hexToRgba } from '../../utils/colorUtils';
import { createDataURL } from '../../database/base64';
import {
  ABSENT_VALUE,
  displayValue,
  orderedPresetParams,
  textPackEntryTeaser,
  textPackEntryTitle,
  type DecodedCharacterCard,
  type DecodedImagePack,
  type DecodedInferencePreset,
  type DecodedTextPack,
  type DecodedTheme,
  type DecodedVoiceDesign,
} from '../../utils/marketAssetPayload';

/** Bounds so a 200-entry pack or a 20-image pack cannot blow up the screen. */
const MAX_VISIBLE_ENTRIES = 8;
const MAX_VISIBLE_IMAGES = 9;

type TranslateFn = (key: string, opts?: Record<string, unknown>) => string;

interface BodyProps {
  t: TranslateFn;
}

// ── Shared ───────────────────────────────────────────────────────────────

/** An explicit "this body is empty" panel — never a bare header. */
const EmptyBody: React.FC<{ text: string; accent: string; baseHex: string }> = ({
  text,
  accent,
  baseHex,
}) => (
  <View
    style={[
      styles.emptyBody,
      { backgroundColor: hexToRgba(baseHex, 0.4), borderColor: hexToRgba(accent, 0.2) },
    ]}
  >
    <Icon name="inbox-outline" size={18} color={accent} />
    <Text style={[styles.emptyBodyText, { color: accent }]}>{text}</Text>
  </View>
);

/** A bordered glass panel used by every body section. */
const Panel: React.FC<{
  children: React.ReactNode;
  accent: string;
  baseHex: string;
}> = ({ children, accent, baseHex }) => (
  <View
    style={[
      styles.panel,
      { backgroundColor: hexToRgba(baseHex, 0.5), borderColor: hexToRgba(accent, 0.25) },
    ]}
  >
    {children}
  </View>
);

/** A label/value row. The value is `—` when the field is absent. */
const FieldRow: React.FC<{ label: string; value: string; accent: string }> = ({
  label,
  value,
  accent,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  const absent = value === ABSENT_VALUE;
  return (
    <View style={styles.fieldRow}>
      <Text style={[styles.fieldLabel, { color: theme.colors.text.muted }]} numberOfLines={1}>
        {label}
      </Text>
      <Text
        style={[
          styles.fieldValue,
          { color: absent ? theme.colors.text.disabled : theme.colors.text.primary },
        ]}
        numberOfLines={2}
      >
        {value}
      </Text>
    </View>
  );
};

/** "+N more" bound line shown under a truncated list. */
const MoreLine: React.FC<{ hidden: number; accent: string }> = ({ hidden, accent }) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  return (
    <Text style={[styles.moreLine, { color: accent }]} numberOfLines={1}>
      +{hidden}
    </Text>
  );
};

// ── character_card ───────────────────────────────────────────────────────

export const CharacterCardBody: React.FC<BodyProps & { payload: DecodedCharacterCard }> = ({
  t,
  payload,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;
  const card = payload.snapshot;

  return (
    <View>
      <SectionHeader title={t('assetSectionDescription')} />
      <Panel accent={accent} baseHex={baseHex}>
        <FieldRow label={t('fieldDescription')} value={displayValue(card.description)} accent={accent} />
        <FieldRow label={t('fieldPersonality')} value={displayValue(card.personality)} accent={accent} />
        <FieldRow label={t('fieldPrompt')} value={displayValue(card.base_prompt)} accent={accent} />
        <FieldRow label={t('fieldScenario')} value={displayValue(card.scenario)} accent={accent} />
        <FieldRow label={t('fieldDialogue')} value={displayValue(card.mes_example)} accent={accent} />
      </Panel>
    </View>
  );
};

// ── text_pack ────────────────────────────────────────────────────────────

export const TextPackBody: React.FC<BodyProps & { payload: DecodedTextPack }> = ({
  t,
  payload,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;

  const visible = payload.entries.slice(0, MAX_VISIBLE_ENTRIES);
  const hidden = payload.entries.length - visible.length;

  return (
    <View>
      <SectionHeader title={t('assetSectionEntries')} />
      {payload.entries.length === 0 ? (
        <EmptyBody text={t('textPackEmpty')} accent={accent} baseHex={baseHex} />
      ) : (
        <View>
          {visible.map((entry, index) => {
            const teaser = textPackEntryTeaser(entry);
            return (
              <View
                key={`${entry.id ?? 'entry'}-${index}`}
                style={[
                  styles.entryRow,
                  { backgroundColor: hexToRgba(baseHex, 0.45), borderColor: hexToRgba(accent, 0.18) },
                ]}
              >
                <Text
                  style={[styles.entryTitle, { color: theme.colors.text.primary }]}
                  numberOfLines={1}
                >
                  {textPackEntryTitle(entry, index)}
                </Text>
                {teaser ? (
                  <Text
                    style={[styles.entryTeaser, { color: theme.colors.text.muted }]}
                    numberOfLines={2}
                  >
                    {teaser}
                  </Text>
                ) : (
                  <Text style={[styles.entryTeaser, { color: theme.colors.text.disabled }]}>
                    {ABSENT_VALUE}
                  </Text>
                )}
              </View>
            );
          })}
          {hidden > 0 ? <MoreLine hidden={hidden} accent={accent} /> : null}
        </View>
      )}
    </View>
  );
};

// ── image_pack ───────────────────────────────────────────────────────────

export const ImagePackBody: React.FC<BodyProps & { payload: DecodedImagePack }> = ({
  t,
  payload,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;

  const visible = payload.images.slice(0, MAX_VISIBLE_IMAGES);
  const hidden = payload.images.length - visible.length;

  return (
    <View>
      <SectionHeader title={t('assetSectionImages')} />
      {payload.images.length === 0 ? (
        <EmptyBody text={t('imagePackEmpty')} accent={accent} baseHex={baseHex} />
      ) : (
        <View>
          {/* Bounded 3-column grid: never one column of full-size images. */}
          <View style={styles.imageGrid}>
            {visible.map((image, index) => (
              <View
                key={`img-${index}`}
                style={[styles.imageCell, { borderColor: hexToRgba(accent, 0.25) }]}
              >
                <Image
                  source={{ uri: createDataURL(image.image_data, image.mime_type) }}
                  style={styles.imageThumb}
                  resizeMode="cover"
                />
                {image.is_primary ? (
                  <View style={[styles.primaryTag, { backgroundColor: 'rgba(11,11,16,0.78)' }]}>
                    <Text style={[styles.primaryTagText, { color: accent }]}>
                      {t('imagePrimaryBadge')}
                    </Text>
                  </View>
                ) : null}
              </View>
            ))}
          </View>
          {hidden > 0 ? <MoreLine hidden={hidden} accent={accent} /> : null}
        </View>
      )}
    </View>
  );
};

// ── voice_design ─────────────────────────────────────────────────────────

export const VoiceDesignBody: React.FC<BodyProps & { payload: DecodedVoiceDesign }> = ({
  t,
  payload,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;
  const config = payload.config;

  const hasAnything =
    payload.name.trim() !== '' ||
    config.model !== undefined ||
    config.language !== undefined ||
    config.voice !== undefined;

  return (
    <View>
      <SectionHeader title={t('assetSectionVoiceConfig')} />
      {!hasAnything ? (
        <EmptyBody text={t('voiceDesignEmpty')} accent={accent} baseHex={baseHex} />
      ) : (
        <Panel accent={accent} baseHex={baseHex}>
          <FieldRow label={t('payloadVoiceModelLabel')} value={displayValue(config.model)} accent={accent} />
          <FieldRow
            label={t('payloadVoiceLanguageLabel')}
            value={displayValue(config.language)}
            accent={accent}
          />
          <FieldRow label={t('payloadVoiceVoiceLabel')} value={displayValue(config.voice)} accent={accent} />
          <FieldRow
            label={t('payloadVoiceModeLabel')}
            value={displayValue(config.operation_mode)}
            accent={accent}
          />
          <FieldRow label={t('payloadVoiceStyleLabel')} value={displayValue(config.style)} accent={accent} />
          <FieldRow label={t('payloadVoiceSpeedLabel')} value={displayValue(config.speed)} accent={accent} />
          <FieldRow label={t('payloadVoicePitchLabel')} value={displayValue(config.pitch)} accent={accent} />
          <FieldRow label={t('payloadVoiceEnergyLabel')} value={displayValue(config.energy)} accent={accent} />
          <FieldRow label={t('payloadVoiceSeedLabel')} value={displayValue(config.seed)} accent={accent} />
        </Panel>
      )}
    </View>
  );
};

// ── inference_preset ─────────────────────────────────────────────────────

export const InferencePresetBody: React.FC<
  BodyProps & { payload: DecodedInferencePreset }
> = ({ t, payload }) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;

  const rows = orderedPresetParams(payload.params);

  return (
    <View>
      <SectionHeader title={t('assetSectionPresetParams')} />
      {rows.length === 0 ? (
        <EmptyBody text={t('presetEmpty')} accent={accent} baseHex={baseHex} />
      ) : (
        <Panel accent={accent} baseHex={baseHex}>
          {rows.map(row => (
            <FieldRow
              key={row.key}
              label={row.key}
              value={displayValue(row.value)}
              accent={accent}
            />
          ))}
        </Panel>
      )}
    </View>
  );
};

// ── theme ────────────────────────────────────────────────────────────────

export const ThemeBody: React.FC<BodyProps & { payload: DecodedTheme }> = ({ payload }) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;

  if (!payload.text.trim()) {
    // An empty theme body renders an explicit empty body — never a header
    // floating over nothing, and never the APP's own theme name.
    return <EmptyBody text={ABSENT_VALUE} accent={accent} baseHex={baseHex} />;
  }

  return (
    <Panel accent={accent} baseHex={baseHex}>
      <Text style={[styles.themeText, { color: theme.colors.text.secondary }]}>
        {payload.text}
      </Text>
    </Panel>
  );
};

/** A neutral body for a payload that failed to decode. */
export const UndecodableBody: React.FC<BodyProps & { kindLabel: string }> = ({
  t,
  kindLabel,
}) => {
  const { theme } = useAppTheme();
  if (!theme) return null;
  return (
    <View>
      <SectionHeader title={kindLabel} />
      <EmptyBody
        text={t('assetLoadFailedHint')}
        accent={theme.colors.accent.primary}
        baseHex={theme.colors.background.base}
      />
    </View>
  );
};

// ── Styles ───────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  panel: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  emptyBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  emptyBodyText: {
    fontSize: 14,
    flexShrink: 1,
  },
  fieldRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 5,
  },
  fieldLabel: {
    fontSize: 13,
    flexShrink: 0,
    maxWidth: '45%',
  },
  fieldValue: {
    fontSize: 14,
    flexShrink: 1,
    textAlign: 'right',
  },
  entryRow: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 8,
  },
  entryTitle: {
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 3,
  },
  entryTeaser: {
    fontSize: 13,
    lineHeight: 18,
  },
  moreLine: {
    fontSize: 13,
    fontWeight: '600',
    paddingVertical: 4,
  },
  imageGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 6,
  },
  imageCell: {
    width: '31.5%',
    aspectRatio: 1,
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  imageThumb: {
    width: '100%',
    height: '100%',
  },
  primaryTag: {
    position: 'absolute',
    bottom: 4,
    left: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  primaryTagText: {
    fontSize: 9,
    fontWeight: '700',
  },
  themeText: {
    fontSize: 14,
    lineHeight: 20,
  },
});
