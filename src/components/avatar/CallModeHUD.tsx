/**
 * CallModeHUD — fullscreen ("call mode") chrome for the app stage
 * (avatar feature 3-3 step 4).
 *
 * In `fullscreen` the `ScreenHeader` is hidden and this HUD takes over
 * (mode contract §1): back/exit, the character name, the reserved capability
 * controls (⚑ registry — always disabled with a stated reason) and the mic FAB.
 * The transcript itself is the chat list hosted by `ChatDetailScreen` inside a
 * bottom sheet; the HUD only owns the reveal affordance, so the transcript
 * keeps a single implementation.
 *
 * Mic: in call mode the microphone is open while the call is active. The FAB
 * is the mute control (remembered per chat by ChatDetailScreen) and the accent
 * + open dot indicate that the local microphone is open; `micActive` reflects
 * the local recorder/stream state, never the partner's recording event. This
 * component only renders the FAB and reports presses.
 *
 * Camera is **reserved for Phase 10**: it renders `disabled` with the registry
 * copy (never hidden, never a silent no-op).
 */

import React from 'react';
import {
  Animated,
  PanResponder,
  StyleSheet,
  TouchableOpacity,
  View,
  type ViewStyle,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { capabilityFlagsForMode, type CapabilityFlagDefinition } from '@soulbitsai/avatar-stage';

import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { ThemedFab } from '../themed/ThemedFab';
import { hapticLightPress } from '../../utils/haptics';

/** Reserved-control icons (visual only; ids stay the contract). */
const FLAG_ICON: Record<string, string> = {
  camera: 'camera-outline',
  'realtime-chat-in-fullscreen': 'phone-in-talk-outline',
};

/** Copy for a reserved flag, built from the shared registry entry. */
export function capabilityTooltip(
  flag: CapabilityFlagDefinition,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const origin =
    flag.phase === 'later'
      ? t('capability.comingLater')
      : t('capability.comingInPhase', { phase: flag.phase });
  return `${t(`capability.${flag.id}`)} — ${origin}`;
}

export interface CallModeHUDProps {
  characterName: string;
  /** Exit call mode (back to the previous mode / chat-only). */
  onExit: () => void;
  /** Toggle the transcript bottom sheet. */
  onToggleTranscript: () => void;
  transcriptOpen: boolean;
  /** True while the LOCAL call microphone/recorder is open (live). */
  micActive: boolean;
  /** True when the user muted the call microphone for this chat. */
  micMuted?: boolean;
  /** Press on the mic FAB — toggles the call microphone mute. */
  onToggleMic: () => void;
  /** Disable the mic while the session is not connected. */
  micDisabled?: boolean;
  style?: ViewStyle;
  testID?: string;
}

export const CallModeHUD: React.FC<CallModeHUDProps> = ({
  characterName,
  onExit,
  onToggleTranscript,
  transcriptOpen,
  micActive,
  micMuted = false,
  onToggleMic,
  micDisabled = false,
  style,
  testID = 'avatar-call-hud',
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('avatar');
  const insets = useSafeAreaInsets();
  const [tooltip, setTooltip] = React.useState<string | null>(null);

  const reveal = capabilityFlagsForMode('fullscreen');
  const flags = reveal.length > 0 ? reveal : capabilityFlagsForMode('side-by-side');

  /**
   * Edge-swipe reveal: an upward swipe anywhere on the bottom edge opens the
   * transcript; a downward swipe closes it. Tap-and-scroll still work because
   * the strip only claims vertical drags starting at the edge.
   */
  const panResponder = React.useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dy) > 12 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dy < -24 && !transcriptOpen) {
            hapticLightPress();
            onToggleTranscript();
          } else if (gesture.dy > 24 && transcriptOpen) {
            hapticLightPress();
            onToggleTranscript();
          }
        },
      }),
    [onToggleTranscript, transcriptOpen],
  );

  const dismissTooltip = React.useCallback(() => setTooltip(null), []);
  React.useEffect(() => {
    if (!tooltip) return undefined;
    const timer = setTimeout(dismissTooltip, 2600);
    return () => clearTimeout(timer);
  }, [tooltip, dismissTooltip]);

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const micOpen = micActive && !micMuted;

  return (
    <View
      style={[StyleSheet.absoluteFill, styles.root, style]}
      pointerEvents="box-none"
      testID={testID}
    >
      {/* Top row: exit + name + reserved capability controls */}
      <Animated.View
        style={[
          styles.topBar,
          {
            paddingTop: insets.top + 8,
            backgroundColor: theme.colors.background.base + 'B3',
            borderBottomColor: theme.colors.border.default + '55',
          },
        ]}
        pointerEvents="box-none"
      >
        <TouchableOpacity
          onPress={() => {
            hapticLightPress();
            onExit();
          }}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={t('hud.exit')}
          testID={`${testID}-exit`}
        >
          <Icon name="chevron-down" size={24} color={theme.colors.text.primary} />
        </TouchableOpacity>

        <ThemedText size={15} weight="bold" numberOfLines={1} style={styles.name}>
          {characterName}
        </ThemedText>

        <View style={styles.flags}>
          {flags.map(flag => (
            <TouchableOpacity
              key={flag.id}
              disabled={flag.status === 'reserved'}
              onPress={() => setTooltip(capabilityTooltip(flag, t))}
              accessibilityRole="button"
              accessibilityState={{ disabled: flag.status === 'reserved' }}
              accessibilityLabel={capabilityTooltip(flag, t)}
              testID={`${testID}-flag-${flag.id}`}
              style={styles.flagButton}
            >
              <Icon
                name={FLAG_ICON[flag.id] ?? 'help-circle-outline'}
                size={20}
                color={theme.colors.text.muted}
              />
              <ThemedText size={9} style={{ color: theme.colors.text.muted }}>
                ⚑
              </ThemedText>
            </TouchableOpacity>
          ))}
        </View>
      </Animated.View>

      {tooltip ? (
        <View
          style={[
            styles.tooltip,
            {
              top: insets.top + 56,
              backgroundColor: theme.colors.background.elevated,
              borderColor: theme.colors.border.default,
            },
          ]}
          pointerEvents="none"
          testID={`${testID}-tooltip`}
        >
          <ThemedText size={11} variant="muted">
            {tooltip}
          </ThemedText>
        </View>
      ) : null}

      {/* Bottom cluster: mic FAB (existing voice path) + transcript handle.
          When the transcript sheet is open (52% of the screen), lift the
          cluster above it so the HUD controls stay reachable. */}
      <View
        style={[
          styles.bottomCluster,
          transcriptOpen && styles.bottomClusterAboveSheet,
          { paddingBottom: insets.bottom + 18 },
        ]}
        pointerEvents="box-none"
        testID={`${testID}-bottom-cluster`}
      >
        <View style={styles.micWrap}>
          <ThemedFab
            icon={micOpen ? 'microphone' : 'microphone-off'}
            onPress={() => {
              if (micDisabled) return;
              hapticLightPress();
              onToggleMic();
            }}
            disabled={micDisabled}
            accessibilityLabel={micMuted ? t('hud.unmuteMic') : t('hud.muteMic')}
            accessibilityState={{ disabled: micDisabled, selected: micOpen }}
            style={{
              ...styles.micFab,
              backgroundColor: micOpen ? accent : undefined,
            }}
            testID={`${testID}-mic`}
          />
          {micOpen ? (
            <View
              testID={`${testID}-mic-open-indicator`}
              accessibilityLabel={t('hud.micOpen')}
              style={[styles.micOpenDot, { backgroundColor: accent }]}
              pointerEvents="none"
            />
          ) : null}
        </View>

        <TouchableOpacity
          onPress={() => {
            hapticLightPress();
            onToggleTranscript();
          }}
          style={[
            styles.transcriptHandle,
            {
              backgroundColor: theme.colors.background.surface + 'D9',
              borderColor: theme.colors.border.default + '77',
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel={transcriptOpen ? t('hud.hideTranscript') : t('hud.showTranscript')}
          accessibilityState={{ expanded: transcriptOpen }}
          testID={`${testID}-transcript-toggle`}
          {...panResponder.panHandlers}
        >
          <View style={[styles.grabber, { backgroundColor: theme.colors.text.muted + '88' }]} />
          <ThemedText size={11} variant="muted">
            {transcriptOpen ? t('hud.hideTranscript') : t('hud.showTranscript')}
          </ThemedText>
          <Icon
            name={transcriptOpen ? 'chevron-down' : 'chevron-up'}
            size={16}
            color={theme.colors.text.muted}
          />
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    backgroundColor: 'transparent',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  name: {
    flex: 1,
  },
  flags: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  flagButton: {
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.55,
    paddingHorizontal: 4,
  },
  tooltip: {
    position: 'absolute',
    right: 14,
    maxWidth: 260,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  bottomCluster: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    gap: 14,
  },
  bottomClusterAboveSheet: {
    // Matches `callTranscriptSheet` height in ChatDetailScreen.
    bottom: '52%',
  },
  micWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  micFab: {
    position: 'relative',
    bottom: 0,
    right: 0,
    alignSelf: 'center',
  },
  micOpenDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: '#ffffff',
  },
  transcriptHandle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  grabber: {
    width: 28,
    height: 3,
    borderRadius: 2,
  },
});

export default CallModeHUD;
