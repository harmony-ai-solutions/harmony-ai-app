/**
 * PayloadSummaryStep — the wizard's read-only PAYLOAD summary (Phase 09.1, E9).
 *
 * Shows the caller exactly WHAT will be published, in a structured, scannable
 * form — never a raw JSON/YAML textarea:
 *
 *   text_pack        → entry count + entry titles (with an excerpt each)
 *   image_pack       → image count + thumbnail strip
 *   voice_design     → model / language / voice + tunable values
 *   inference_preset → sampling-parameter rows (name = value)
 *
 * It also renders the per-kind validation state. While invalid, the title
 * "This can't be published yet" plus a body NAMING the failed cap/field is
 * shown and the caller blocks Continue. Absent optional fields render an
 * explicit "—" so an empty value is visibly empty rather than silently missing,
 * and long lists are bounded with "+N more" so the step never grows unbounded.
 *
 * Validation here is UX-only: the server re-validates every cap (T-09.1-09-02).
 */

import React from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { hexToRgba } from '../../utils/colorUtils';
import {
  KIND_CAPS,
  listingKindIcon,
  type ImagePackPayload,
  type InferencePresetPayload,
  type MarketplaceListingKind,
  type PayloadValidation,
  type TextPackPayload,
  type VoiceDesignPayload,
} from '../../utils/marketTypes';

/** How many list rows to render before collapsing into "+N more". */
const MAX_VISIBLE_ROWS = 8;
/** How many characters of an entry's body to show as its excerpt. */
const ENTRY_EXCERPT_CHARS = 120;

interface PayloadSummaryStepProps {
  kind: MarketplaceListingKind;
  /** The assembled payload (already validated by the caller). */
  payload:
    | TextPackPayload
    | ImagePackPayload
    | VoiceDesignPayload
    | InferencePresetPayload
    | null;
  /** The current validation result for that payload. */
  validation: PayloadValidation;
}

export const PayloadSummaryStep: React.FC<PayloadSummaryStepProps> = ({
  kind,
  payload,
  validation,
}) => {
  const { t } = useTranslation('market');
  const { theme } = useAppTheme();
  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const baseHex = theme.colors.background.base;
  const cardBg = hexToRgba(baseHex, 0.5);

  const dash = '—';

  /** A label/value row; absent values render the explicit em dash. */
  const row = (label: string, value: string | number | null | undefined, key: string) => (
    <View key={key} style={styles.row}>
      <Text style={[styles.rowLabel, { color: theme.colors.text.muted }]}>{label}</Text>
      <Text
        style={[styles.rowValue, { color: theme.colors.text.primary }]}
        numberOfLines={2}
        ellipsizeMode="tail"
      >
        {value === null || value === undefined || value === '' ? dash : String(value)}
      </Text>
    </View>
  );

  /** A section heading inside the summary card. */
  const sectionTitle = (text: string) => (
    <Text style={[styles.sectionTitle, { color: theme.colors.text.secondary }]}>{text}</Text>
  );

  const renderInvalid = () => (
    <View
      style={[
        styles.invalidCard,
        { backgroundColor: hexToRgba('#d9534f', 0.12), borderColor: hexToRgba('#d9534f', 0.45) },
      ]}
    >
      <Icon name="alert-circle-outline" size={22} color="#d9534f" />
      <Text style={[styles.invalidTitle, { color: theme.colors.text.primary }]}>
        {t('payloadInvalidTitle')}
      </Text>
      <Text style={[styles.invalidBody, { color: theme.colors.text.muted }]}>
        {validation.errorKey
          ? t(validation.errorKey, validation.errorValues ?? {})
          : t('payloadInvalidBody')}
      </Text>
    </View>
  );

  const renderTextPack = (p: TextPackPayload) => {
    const entries = p.entries ?? [];
    const visible = entries.slice(0, MAX_VISIBLE_ROWS);
    const hidden = entries.length - visible.length;
    return (
      <>
        {sectionTitle(
          t('payloadEntryCountLabel', {
            count: entries.length,
            max: KIND_CAPS.textPackMaxEntries,
          }),
        )}
        {row(t('payloadPackNameLabel'), p.name, 'pack-name')}
        {visible.map((entry, index) => (
          <View key={`entry-${index}`} style={styles.entryRow}>
            <View style={[styles.entryIndex, { backgroundColor: hexToRgba(accent, 0.16) }]}>
              <Text style={[styles.entryIndexText, { color: accent }]}>{index + 1}</Text>
            </View>
            <View style={styles.entryText}>
              <Text
                style={[styles.entryTitle, { color: theme.colors.text.primary }]}
                numberOfLines={1}
                ellipsizeMode="tail"
              >
                {entry.name?.trim() || entry.keys?.join(', ') || dash}
              </Text>
              <Text
                style={[styles.entryExcerpt, { color: theme.colors.text.muted }]}
                numberOfLines={2}
                ellipsizeMode="tail"
              >
                {(entry.content ?? '').slice(0, ENTRY_EXCERPT_CHARS) || dash}
              </Text>
            </View>
          </View>
        ))}
        {hidden > 0 ? (
          <Text style={[styles.moreText, { color: theme.colors.text.muted }]}>
            {t('payloadMoreRows', { count: hidden })}
          </Text>
        ) : null}
      </>
    );
  };

  const renderImagePack = (p: ImagePackPayload) => {
    const images = p.images ?? [];
    const visible = images.slice(0, MAX_VISIBLE_ROWS);
    const hidden = images.length - visible.length;
    return (
      <>
        {sectionTitle(
          t('payloadImageCountLabel', {
            count: images.length,
            max: KIND_CAPS.imagePackMaxImages,
          }),
        )}
        <View style={styles.strip}>
          {visible.map((img, index) =>
            img.image_data ? (
              <Image
                key={`img-${index}`}
                source={{
                  uri: img.image_data.startsWith('data:')
                    ? img.image_data
                    : `data:${img.mime_type};base64,${img.image_data}`,
                }}
                style={[styles.stripThumb, { borderColor: hexToRgba(accent, 0.35) }]}
                resizeMode="cover"
              />
            ) : (
              <View
                key={`img-${index}`}
                style={[
                  styles.stripThumb,
                  styles.stripFallback,
                  { borderColor: hexToRgba(accent, 0.35) },
                ]}
              >
                <Icon name="image-outline" size={16} color={accent} />
              </View>
            ),
          )}
        </View>
        {hidden > 0 ? (
          <Text style={[styles.moreText, { color: theme.colors.text.muted }]}>
            {t('payloadMoreRows', { count: hidden })}
          </Text>
        ) : null}
      </>
    );
  };

  const renderVoiceDesign = (p: VoiceDesignPayload) => {
    const cfg = p.config;
    return (
      <>
        {sectionTitle(t('payloadVoiceSummaryLabel'))}
        {row(t('payloadPackNameLabel'), p.name, 'voice-name')}
        {row(t('payloadVoiceModelLabel'), cfg?.model, 'voice-model')}
        {row(t('payloadVoiceLanguageLabel'), cfg?.language, 'voice-language')}
        {row(t('payloadVoiceVoiceLabel'), cfg?.voice, 'voice-voice')}
        {row(t('payloadVoiceModeLabel'), cfg?.operation_mode, 'voice-mode')}
        {row(t('payloadVoiceStyleLabel'), cfg?.style, 'voice-style')}
        {row(t('payloadVoiceSpeedLabel'), cfg?.speed, 'voice-speed')}
        {row(t('payloadVoicePitchLabel'), cfg?.pitch, 'voice-pitch')}
        {row(t('payloadVoiceEnergyLabel'), cfg?.energy, 'voice-energy')}
        {row(t('payloadVoiceSeedLabel'), cfg?.seed, 'voice-seed')}
      </>
    );
  };

  const renderInferencePreset = (p: InferencePresetPayload) => {
    const params = p.params ?? {};
    const keys = Object.keys(params);
    const visible = keys.slice(0, MAX_VISIBLE_ROWS);
    const hidden = keys.length - visible.length;
    return (
      <>
        {sectionTitle(
          t('payloadParamCountLabel', {
            count: keys.length,
            max: KIND_CAPS.presetMaxParams,
          }),
        )}
        {row(t('payloadPackNameLabel'), p.name, 'preset-name')}
        {row(t('payloadPresetSourceLabel'), p.source, 'preset-source')}
        {row(t('payloadPresetDescriptionLabel'), p.description, 'preset-desc')}
        {visible.map(key => row(key, params[key] as string | number, `param-${key}`))}
        {hidden > 0 ? (
          <Text style={[styles.moreText, { color: theme.colors.text.muted }]}>
            {t('payloadMoreRows', { count: hidden })}
          </Text>
        ) : null}
      </>
    );
  };

  const renderBody = () => {
    if (!payload) return null;
    switch (kind) {
      case 'text_pack':
        return renderTextPack(payload as TextPackPayload);
      case 'image_pack':
        return renderImagePack(payload as ImagePackPayload);
      case 'voice_design':
        return renderVoiceDesign(payload as VoiceDesignPayload);
      case 'inference_preset':
        return renderInferencePreset(payload as InferencePresetPayload);
      default:
        return null;
    }
  };

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.stepContent}>
      <Text style={[styles.stepTitle, { color: theme.colors.text.primary }]}>
        {t('sellStepPayload')}
      </Text>

      {!validation.valid ? renderInvalid() : null}

      <View style={[styles.card, { backgroundColor: cardBg, borderColor: hexToRgba(accent, 0.25) }]}>
        <View style={styles.cardHeader}>
          <Icon name={listingKindIcon(kind)} size={16} color={accent} />
          <Text style={[styles.cardHeaderText, { color: accent }]}>
            {t('payloadReviewHeading')}
          </Text>
        </View>
        {renderBody()}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  // Existing wizard metrics — reused, not rounded.
  stepContent: { padding: 20 },
  stepTitle: { fontSize: 17, fontWeight: '700', marginBottom: 16 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 4,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  cardHeaderText: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  sectionTitle: { fontSize: 12, fontWeight: '700', marginTop: 8, marginBottom: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  rowLabel: { fontSize: 12, fontWeight: '500', flexShrink: 0, maxWidth: '45%' },
  rowValue: { fontSize: 14, fontWeight: '500', flexShrink: 1, textAlign: 'right' },
  entryRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 8 },
  entryIndex: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  entryIndexText: { fontSize: 11, fontWeight: '700' },
  entryText: { flex: 1 },
  entryTitle: { fontSize: 14, fontWeight: '500' },
  entryExcerpt: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  moreText: { fontSize: 12, fontWeight: '500', marginTop: 8 },
  strip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  stripThumb: { width: 56, height: 56, borderRadius: 12, borderWidth: 1 },
  stripFallback: { alignItems: 'center', justifyContent: 'center' },
  invalidCard: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 16,
  },
  invalidTitle: { fontSize: 14, fontWeight: '700' },
  invalidBody: { fontSize: 14, lineHeight: 20, width: '100%' },
});
