import React from 'react';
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
import { OpeningOption, openingLabelParts } from './greetingPicker';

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
  /** The user picked a row (the caller confirms restart-mode selections). */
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

  if (!theme) return null;
  // Render nothing (and mount no paper Portal/Modal) while closed — screens
  // that never open the picker keep their render tree untouched.
  if (!open) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary =
    theme.colors.accent.secondary ?? theme.colors.accent.primaryHover;

  const renderRow = (option: OpeningOption) => {
    const selected = option.index === selectedIndex;
    const label = openingLabelParts(option);
    // Explicit literals per the repo i18n convention (no dynamic key strings).
    const title =
      label.key === 'openingDefault'
        ? t('openingDefault')
        : label.key === 'openingIndexed'
          ? t('openingIndexed', { n: option.position ?? option.index })
          : t('openingNone');
    return (
      <TouchableOpacity
        key={option.index}
        testID={`opening-option-${option.index}`}
        accessibilityRole="button"
        accessibilityState={{ selected, disabled: busy }}
        disabled={busy}
        activeOpacity={0.7}
        onPress={() => onSelect(option.index)}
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
});
