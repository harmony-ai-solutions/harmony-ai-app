import React, { useEffect, useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Modal, Portal } from 'react-native-paper';
import LinearGradient from 'react-native-linear-gradient';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { ThemedButton } from '../themed/ThemedButton';
import { resolveMacros } from '../../utils/macros';
import {
  NO_OPENING_INDEX,
  OpeningOption,
  openingLabelParts,
} from './greetingPicker';

export interface GreetingPickerSheetProps {
  open: boolean;
  /**
   * `first` — the chat-start picker for a genuinely new conversation (the
   * default opening was just auto-delivered). Dismissing keeps it.
   * `restart` — the "Restart from opening…" menu action (new interaction).
   */
  mode: 'first' | 'restart';
  /** Character display name (subtitle copy). */
  characterName: string;
  /** The card's `scenario` — shown underneath the list as the setting brief. */
  scenario?: string | null;
  /** Rows from `buildOpeningOptions` (engine-index order, "none" last). */
  options: OpeningOption[];
  /** Pre-selected engine index (0 for a first chat; the active opening on restart). */
  selectedIndex: number | null;
  /** A dispatch is in flight — rows are inert. */
  busy?: boolean;
  /**
   * True when the loaded transcript has messages beyond the opening (D19).
   * Drives the preview panel's confirmation copy (replace vs restart).
   */
  used?: boolean;
  /** User/own display name ({{user}} macro substitution in the preview). */
  userName?: string;
  /**
   * The preview panel's confirmation button was pressed for `index`
   * (D25 — the row tap previews; the caller dispatches only on confirm).
   */
  onSelect: (index: number) => void;
  /** Backdrop / button dismissal. First mode = keep the delivered default. */
  onDismiss: () => void;
}

/**
 * GreetingPickerSheet — choose an AUTHORED opening for this conversation
 * (contract 1.15.0, `SELECT_GREETING`).
 *
 * Lists "Default opening" (index 0), every non-blank alternate by its card
 * position ("Opening 3" + a derived year/scene tag) and "Start without an
 * opening" (-1, always offered — owner D9), with the card's `scenario`
 * underneath. `react-native-paper` `Modal`+`Portal`, same sheet idiom as
 * `ScenarioGeneratorSheet` (§A18 — no @gorhom/bottom-sheet).
 */
export const GreetingPickerSheet: React.FC<GreetingPickerSheetProps> = ({
  open,
  mode,
  characterName,
  scenario,
  options,
  selectedIndex,
  busy = false,
  used = false,
  userName = '',
  onSelect,
  onDismiss,
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('scenario');
  const { bottom } = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  // Bounded height on OUR shell (not only the Modal container): the option
  // ScrollView can only shrink against a definite parent max height. 86% of
  // the window keeps the sheet clear of the status bar and inside the bottom
  // safe area on both normal and compact screens.
  const sheetMaxHeight = Math.max(240, Math.round(windowHeight * 0.86));

  // D25: tapping a row switches to a SECOND (preview) panel. `pendingIndex`
  // keeps the chosen row highlighted when Back returns to the list.
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [pendingIndex, setPendingIndex] = useState<number | null>(selectedIndex);
  useEffect(() => {
    setPendingIndex(selectedIndex);
    setPreviewIndex(null);
  }, [selectedIndex, open, mode]);

  if (!theme) return null;
  // Render nothing (and mount no paper Portal/Modal) while closed — screens
  // that never open the picker keep their render tree untouched.
  if (!open) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary =
    theme.colors.accent.secondary ?? theme.colors.accent.primaryHover;

  const highlightedIndex = pendingIndex ?? selectedIndex;
  const previewOption =
    previewIndex !== null
      ? options.find(option => option.index === previewIndex) ?? null
      : null;

  const optionTitle = (option: OpeningOption): string => {
    const label = openingLabelParts(option);
    // Explicit literals per the repo i18n convention (no dynamic key strings).
    return label.key === 'openingDefault'
      ? t('openingDefault')
      : label.key === 'openingIndexed'
        ? t('openingIndexed', { n: option.position ?? option.index })
        : t('openingNone');
  };

  const renderRow = (option: OpeningOption) => {
    const selected = option.index === highlightedIndex;
    const title = optionTitle(option);
    return (
      <TouchableOpacity
        key={option.index}
        testID={`opening-option-${option.index}`}
        accessibilityRole="button"
        accessibilityState={{ selected, disabled: busy }}
        disabled={busy}
        activeOpacity={0.7}
        onPress={() => {
          if (busy) return;
          setPendingIndex(option.index);
          setPreviewIndex(option.index);
        }}
        style={[
          styles.row,
          {
            borderColor: selected ? accent : theme.colors.border.default,
            backgroundColor: selected ? accent + '1A' : 'transparent',
          },
        ]}
      >
        <View style={styles.rowHeader}>
          <ThemedText
            size={14}
            weight="medium"
            variant={selected ? 'accent' : 'primary'}
            testID={`opening-option-${option.index}-title`}
          >
            {title}
          </ThemedText>
          {option.tag ? (
            <ThemedText
              variant="muted"
              size={11}
              style={styles.tag}
              testID={`opening-option-${option.index}-tag`}
            >
              {option.tag}
            </ThemedText>
          ) : null}
          <View style={styles.rowSpacer} />
          {selected ? (
            <Icon
              name="check-circle"
              size={16}
              color={accent}
              testID={`opening-option-${option.index}-selected`}
            />
          ) : null}
        </View>
        {option.firstLine ? (
          <ThemedText
            variant="secondary"
            size={12}
            numberOfLines={2}
            style={styles.preview}
            testID={`opening-option-${option.index}-preview`}
          >
            {option.firstLine}
          </ThemedText>
        ) : null}
      </TouchableOpacity>
    );
  };

  // D19/D25 preview-panel copy: the confirmation label + one explanatory line
  // reflect what will actually happen (unused chat = swap in place; used chat
  // = new conversation; -1 = no opening).
  const previewNoOpening = previewOption?.index === NO_OPENING_INDEX;
  const previewTitle = previewOption ? optionTitle(previewOption) : '';
  const previewText =
    previewOption && !previewNoOpening
      ? resolveMacros(previewOption.text, characterName, userName)
      : '';
  // Copy by MODE + transcript state:
  //  - `first` (chat-start picker on a brand-new chat): "Start with this
  //    opening?" (owner decision — the chat has no messages yet);
  //  - `restart` on an unused chat: "Replace the opening?" (D19);
  //  - `restart` on a used chat: "Start from this opening?" (D19);
  //  - the "Start without an opening" row always keeps its own action label.
  const isFirstMode = mode === 'first';
  const confirmTitle = isFirstMode
    ? previewNoOpening
      ? t('openingConfirmRemoveTitle')
      : t('openingConfirmFirstTitle')
    : !used
      ? previewNoOpening
        ? t('openingConfirmRemoveTitle')
        : t('openingConfirmReplaceTitle')
      : t('openingConfirmRestartTitle');
  const confirmBody = isFirstMode
    ? previewNoOpening
      ? t('openingConfirmRemoveBody')
      : t('openingConfirmFirstBody')
    : !used
      ? previewNoOpening
        ? t('openingConfirmRemoveBody')
        : t('openingConfirmReplaceBody')
      : previewNoOpening
        ? t('openingConfirmRestartNoOpeningBody', { name: characterName })
        : t('openingConfirmRestartBody', { name: characterName });
  const confirmLabel = isFirstMode
    ? previewNoOpening
      ? t('openingConfirmStartNoOpeningAction')
      : t('openingConfirmFirstAction')
    : !used
      ? previewNoOpening
        ? t('openingConfirmStartNoOpeningAction')
        : t('openingConfirmReplaceAction')
      : previewNoOpening
        ? t('openingConfirmStartNoOpeningAction')
        : t('openingConfirmStartAction');

  return (
    <Portal>
      <Modal
        visible={open}
        onDismiss={busy ? undefined : onDismiss}
        style={styles.modalWrapper}
        contentContainerStyle={styles.sheet}
        testID="opening-picker-sheet"
      >
        <View
          style={[styles.sheetShell, { maxHeight: sheetMaxHeight }]}
          testID="opening-picker-shell"
        >
          <LinearGradient
            colors={[theme.colors.background.elevated, theme.colors.background.surface]}
            start={{ x: 0, y: 0 }}
            end={{ x: 0, y: 1 }}
            style={[StyleSheet.absoluteFill, styles.sheetRadius]}
          />
          <LinearGradient
            colors={[accent + '10', 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0.6 }}
            style={[StyleSheet.absoluteFill, styles.sheetRadius]}
            pointerEvents="none"
          />
          <LinearGradient
            colors={[accent + 'CC', accentSecondary + '66', 'transparent']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={styles.topStripe}
          />

          <View style={styles.grabber} />

          {previewOption ? (
            // ── SECOND panel (D25): full opening preview + Back + Confirm ──
            <View style={styles.panel} testID="opening-picker-preview">
              <TouchableOpacity
                onPress={() => {
                  if (busy) return;
                  setPreviewIndex(null);
                }}
                disabled={busy}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={t('common:back')}
                style={styles.previewBack}
                testID="opening-picker-preview-back"
              >
                <Icon name="chevron-left" size={22} color={theme.colors.text.primary} />
                <ThemedText size={14} weight="medium">
                  {t('common:back')}
                </ThemedText>
              </TouchableOpacity>

              <ScrollView
                style={styles.scroll}
                contentContainerStyle={styles.scrollContent}
                testID="opening-picker-preview-scroll"
              >
                <View style={styles.previewHeaderRow}>
                  <ThemedText
                    size={16}
                    weight="bold"
                    variant="accent"
                    testID="opening-picker-preview-label"
                  >
                    {previewTitle}
                  </ThemedText>
                  {previewOption.tag ? (
                    <ThemedText
                      variant="muted"
                      size={12}
                      style={styles.tag}
                      testID="opening-picker-preview-tag"
                    >
                      {previewOption.tag}
                    </ThemedText>
                  ) : null}
                </View>
                {previewText.trim().length > 0 ? (
                  <ThemedText
                    size={14}
                    style={styles.previewBodyText}
                    testID="opening-picker-preview-text"
                  >
                    {previewText}
                  </ThemedText>
                ) : null}
              </ScrollView>

              <View
                style={[styles.footer, { paddingBottom: bottom + 12 }]}
                testID="opening-picker-footer"
              >
                {busy ? (
                  <ThemedText
                    variant="muted"
                    size={12}
                    testID="opening-picker-busy"
                    style={styles.busy}
                  >
                    {t('openingPickerBusy')}
                  </ThemedText>
                ) : null}
                <ThemedText
                  size={14}
                  weight="medium"
                  testID="opening-picker-preview-title"
                >
                  {confirmTitle}
                </ThemedText>
                <ThemedText
                  variant="secondary"
                  size={12}
                  style={styles.previewExplanation}
                  testID="opening-picker-preview-explanation"
                >
                  {confirmBody}
                </ThemedText>
                <ThemedButton
                  variant="primary"
                  label={confirmLabel}
                  onPress={() => onSelect(previewOption.index)}
                  disabled={busy}
                  testID="opening-picker-confirm"
                />
              </View>
            </View>
          ) : (
            <>
              <View style={styles.header}>
                <ThemedText
                  size={18}
                  weight="bold"
                  style={styles.title}
                  testID="opening-picker-title"
                >
                  {mode === 'first'
                    ? t('openingPickerTitle')
                    : t('openingRestartTitle')}
                </ThemedText>
                <ThemedText variant="muted" size={12} style={styles.subtitle}>
                  {mode === 'first'
                    ? t('openingPickerSubtitle', { name: characterName })
                    : t('openingRestartSubtitle')}
                </ThemedText>
              </View>

              <ScrollView
                style={styles.scroll}
                contentContainerStyle={styles.scrollContent}
                keyboardShouldPersistTaps="handled"
                testID="opening-picker-scroll"
              >
                {options.map(renderRow)}

                {scenario && scenario.trim().length > 0 ? (
                  <View
                    style={[
                      styles.scenarioBlock,
                      { borderColor: theme.colors.border.default },
                    ]}
                    testID="opening-picker-scenario"
                  >
                    <ThemedText variant="muted" size={11} weight="medium">
                      {t('openingPickerScenarioLabel')}
                    </ThemedText>
                    <ThemedText
                      variant="secondary"
                      size={12}
                      numberOfLines={6}
                      style={styles.scenarioText}
                    >
                      {scenario}
                    </ThemedText>
                  </View>
                ) : null}
              </ScrollView>

              <View
                style={[styles.footer, { paddingBottom: bottom + 12 }]}
                testID="opening-picker-footer"
              >
                {busy ? (
                  <ThemedText
                    variant="muted"
                    size={12}
                    testID="opening-picker-busy"
                    style={styles.busy}
                  >
                    {t('openingPickerBusy')}
                  </ThemedText>
                ) : null}
                <ThemedButton
                  variant="ghost"
                  label={
                    mode === 'first'
                      ? t('openingPickerKeepDefault')
                      : t('common:cancel')
                  }
                  onPress={onDismiss}
                  disabled={busy}
                  testID="opening-picker-dismiss"
                />
              </View>
            </>
          )}
        </View>
      </Modal>
    </Portal>
  );
};

const styles = StyleSheet.create({
  modalWrapper: {
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: 'transparent',
  },
  sheetShell: {
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#151d30', // opaque fallback — prevents transparency
  },
  sheetRadius: {
    borderRadius: 20,
  },
  topStripe: {
    height: 2,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    marginTop: 8,
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
  },
  title: {
    letterSpacing: 0.3,
  },
  subtitle: {
    marginTop: 2,
  },
  scroll: {
    // Shrink inside the sheet's maxHeight so the footer (Keep/Cancel) stays
    // pinned inside the safe area on compact screens (9 rows + scenario exceed
    // the viewport; without flexShrink the ScrollView overflows and clips it).
    flexGrow: 0,
    flexShrink: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  row: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowSpacer: {
    flex: 1,
  },
  tag: {
    marginLeft: 8,
  },
  preview: {
    marginTop: 4,
    lineHeight: 16,
  },
  scenarioBlock: {
    borderWidth: 1,
    borderRadius: 12,
    borderStyle: 'dashed',
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 4,
    marginBottom: 12,
  },
  scenarioText: {
    marginTop: 4,
    lineHeight: 16,
  },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 4,
    flexShrink: 0,
  },
  busy: {
    textAlign: 'center',
    marginBottom: 6,
  },
  panel: {
    // Constrain the preview panel inside the shell maxHeight so its ScrollView
    // shrinks and the Back/Confirm footer stays pinned inside the safe area.
    flexShrink: 1,
  },
  previewBack: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    // ≥48 dp touch target on both axes (Android accessibility minimum; was
    // 44 dp tall). Flush-left and the box IS the touchable — no hitSlop.
    minHeight: 48,
    minWidth: 48,
    paddingLeft: 10,
    paddingRight: 16,
    marginTop: 4,
  },
  previewHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  previewBodyText: {
    lineHeight: 20,
  },
  previewExplanation: {
    marginTop: 2,
    marginBottom: 10,
    lineHeight: 16,
  },
});
