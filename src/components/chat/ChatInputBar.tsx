import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Keyboard,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { launchImageLibrary } from 'react-native-image-picker';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBiometricLock } from '../../contexts/BiometricLockContext';
import { useToast } from '../../contexts/AppToastContext';
import { useAppAlert } from '../../contexts/AppAlertContext';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import { ThemedView } from '../themed/ThemedView';
import { ThemedText } from '../themed/ThemedText';
import EmojiPickerInline from '../emoji/EmojiPickerInline';
import { EmptyChatCTA } from './EmptyChatCTA';
import { EmojiEntry } from '../../types/emoji';
import AudioRecorder from '../../services/AudioRecorder';
import { hapticLightPress, hapticPulse } from '../../utils/haptics';
import { openAppSettings } from '../../utils/permissions';
import { createLogger } from '../../utils/logger';
import { hexToRgba } from '../../utils/colorUtils';

const log = createLogger('[ChatInputBar]');

const MAX_IMAGE_SELECTIONS = 5;
const MAX_RECORDING_SECONDS = 120;
/** Extra breathing room below the bar so it floats above the gesture/nav bar. */
const BOTTOM_LIFT = 14;

/**
 * Pure countdown tick for the recording timer (D1-3).
 *
 * Returns the next second value clamped to `max`, and invokes `onCeiling`
 * EXACTLY ONCE — when the count first reaches the ceiling (the 120 s
 * auto-stop). After that the count stays pinned at `max` without re-firing,
 * so callers never double-trigger the auto-stop.
 */
export function nextRecordingTick(
  current: number,
  max: number,
  onCeiling: () => void,
): number {
  const next = current + 1;
  if (next === max) {
    onCeiling();
  }
  return Math.min(next, max);
}

/** A single picked image, kept in memory as base64 until sent. */
export interface PickedImage {
  base64: string;
  mimeType: string;
}

interface ChatInputBarProps {
  /** Called when the user presses send with non-empty text. */
  onSendText: (text: string) => void;
  /** Called when a voice recording finishes and should be delivered. */
  onSendAudio: (audioData: string, mimeType: string, duration: number) => void;
  /**
   * Called when the user sends from the MAIN button with images selected.
   * `caption` is the trimmed composer text (undefined when empty) — it rides
   * along with the images instead of being dropped.
   */
  onSendImages: (images: PickedImage[], caption?: string) => void | Promise<void>;
  /** Called when a selected preview thumbnail is tapped (opens the viewer). */
  onPreviewImage?: (image: PickedImage) => void;
  /** When true, text sending is disabled (session offline) but photo/emoji/recording stay available. */
  disabled?: boolean;
  /** Own entity ID — used for the emoji picker action badges. */
  entityId?: string | null;
  /** Show the ✨ scenario trigger on the right while the input is empty. */
  showScenarioButton?: boolean;
  /** Called when the ✨ scenario trigger is tapped (opens ScenarioGeneratorSheet). */
  onScenarioPress?: () => void;
  /**
   * When set, a "Replying to X" preview bar renders above the input (reply
   * feature; gated by MESSAGE_REPLY_ENABLED — ChatDetail only passes it when
   * the gate is on).
   */
  replyTo?: { id: string; senderName: string; content: string } | null;
  /** Called when the ✕ on the reply preview bar is tapped. */
  onCancelReply?: () => void;
}

/**
 * Imperative surface for hosts that drive the composer's voice path from
 * outside the bar — call mode's HUD mic FAB (`CallModeHUD`). It deliberately
 * exposes ONLY the existing recording toggle: no new behaviour, no parallel
 * recorder, no engine call.
 */
export interface ChatInputBarHandle {
  /** Toggle recording exactly like the in-composer mic button. */
  toggleRecording(): void;
  /** Is a recording in flight? */
  isRecording(): boolean;
}

export const ChatInputBar = React.forwardRef<ChatInputBarHandle, ChatInputBarProps>(
  function ChatInputBar(
    {
      onSendText,
      onSendAudio,
      onSendImages,
      onPreviewImage,
      disabled = false,
      entityId,
      showScenarioButton = true,
      onScenarioPress,
      replyTo,
      onCancelReply,
    },
    ref,
  ) {
  const { t } = useTranslation('chatDetail');
  const { theme } = useAppTheme();
  const { bottom: safeBottom } = useSafeAreaInsets();
  const { showToast } = useToast();
  const { showAlert } = useAppAlert();
  const { withExternalFlow } = useBiometricLock();

  const inputRef = useRef<TextInput>(null);
  const selectionRef = useRef<number>(0);
  // Keep the latest input text in a ref so handleEmojiSelected stays
  // referentially stable (no picker re-renders when the user types).
  const inputTextRef = useRef<string>('');

  const [inputText, setInputText] = useState('');
  // Keep a ref mirror of inputText so stable callbacks never read stale values.
  useEffect(() => {
    inputTextRef.current = inputText;
  }, [inputText]);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [selectedImages, setSelectedImages] = useState<PickedImage[]>([]);
  const [isPickingImages, setIsPickingImages] = useState(false);
  const [isSendingImages, setIsSendingImages] = useState(false);
  // The composer bar floats above the IME; the shared hook tracks the height
  // (Android edge-to-edge: adjustResize does not fire).
  const keyboardOffset = useKeyboardHeight();

  // ── Recording state ──────────────────────────────────────────────────────
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isStoppingRecording, setIsStoppingRecording] = useState(false);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingAbortedRef = useRef(false);

  const pulseAnim = useRef(new Animated.Value(0)).current;
  const waveformAnim = useRef(new Animated.Value(0)).current;

  // Pulse + waveform animation while recording. Drives BOTH the pulsing accent
  // dot AND the animated "live" audio bars so the panel feels alive.
  useEffect(() => {
    if (isRecording) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.parallel([
            Animated.timing(pulseAnim, {
              toValue: 1,
              duration: 500,
              useNativeDriver: true,
            }),
            Animated.timing(waveformAnim, {
              toValue: 1,
              duration: 400,
              useNativeDriver: true,
            }),
          ]),
          Animated.parallel([
            Animated.timing(pulseAnim, {
              toValue: 0,
              duration: 500,
              useNativeDriver: true,
            }),
            Animated.timing(waveformAnim, {
              toValue: 0,
              duration: 400,
              useNativeDriver: true,
            }),
          ]),
        ]),
      );
      loop.start();
      return () => loop.stop();
    }
    pulseAnim.setValue(0);
    waveformAnim.setValue(0);
  }, [isRecording, pulseAnim, waveformAnim]);

  // ── Keyboard inset — the bar is translated by the IME height (hook above), so
  // it stays glued just above the keyboard without double-counting the inset.

  const clearRecordingTimer = useCallback(() => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  }, []);

  // Safety: stop + discard a dangling recording if the component unmounts.
  useEffect(() => {
    return () => {
      clearRecordingTimer();
    };
  }, [clearRecordingTimer]);

  // Track cursor position so emojis insert at the caret.
  const handleSelectionChange = useCallback(
    (e: any) => {
      selectionRef.current = e.nativeEvent.selection.start ?? inputText.length;
    },
    [inputText.length],
  );

  // ── Send — ONE button for text and for images (+ caption) ────────────────
  const handleSend = useCallback(async () => {
    if (isRecording || isSendingImages) return;

    // Images selected: the main button is the single send. The composer text
    // becomes the caption; BOTH are cleared only once the parent accepts the
    // send — a rejected send keeps previews + text for a retry.
    if (selectedImages.length > 0) {
      hapticLightPress();
      setIsSendingImages(true);
      try {
        await onSendImages(selectedImages, inputText.trim() || undefined);
        setSelectedImages([]);
        setInputText('');
        if (showEmojiPicker) {
          setShowEmojiPicker(false);
        }
      } catch (err) {
        log.warn('Image send failed — keeping previews for retry:', err);
      } finally {
        setIsSendingImages(false);
      }
      return;
    }

    // Text-only sends behave exactly as before.
    const text = inputText.trim();
    if (!text || disabled) return;
    hapticLightPress();
    onSendText(text);
    setInputText('');
    if (showEmojiPicker) {
      setShowEmojiPicker(false);
    }
  }, [
    inputText,
    disabled,
    isRecording,
    isSendingImages,
    selectedImages,
    onSendImages,
    onSendText,
    showEmojiPicker,
  ]);

  // ── Emoji ────────────────────────────────────────────────────────────────
  const toggleEmojiPicker = useCallback(() => {
    hapticLightPress();
    setShowEmojiPicker(prev => {
      const next = !prev;
      if (next) {
        Keyboard.dismiss();
      } else {
        inputRef.current?.focus();
      }
      return next;
    });
  }, []);

  // Referentially stable: reads current text from inputTextRef, so the memoized
  // EmojiPickerInline never re-renders just because the user typed in the box.
  const handleEmojiSelected = useCallback((emoji: EmojiEntry) => {
    const caret = selectionRef.current;
    const current = inputTextRef.current;
    const next = current.slice(0, caret) + emoji.native + current.slice(caret);
    setInputText(next);
    // Keep the ref mirror in sync immediately (avoids a stale read if the user
    // taps another emoji before React re-renders).
    inputTextRef.current = next;
    requestAnimationFrame(() => {
      const pos = caret + emoji.native.length;
      inputRef.current?.setNativeProps({
        selection: { start: pos, end: pos },
      });
    });
    selectionRef.current = caret + emoji.native.length;
  }, []);

  // ── Photo picking ────────────────────────────────────────────────────────
  const handlePickImages = useCallback(async () => {
    // NOTE: intentionally NOT gated by `disabled` — the parent screen handles
    // session-active checks on send (with a toast). This keeps the picker
    // responsive even when the sync session isn't ready yet.
    if (isPickingImages) return;
    hapticLightPress();
    try {
      setIsPickingImages(true);
      const result = await withExternalFlow(() =>
        launchImageLibrary({
          mediaType: 'photo',
          includeBase64: true,
          quality: 0.7,
          maxWidth: 1600,
          maxHeight: 1600,
          selectionLimit: Math.max(
            1,
            MAX_IMAGE_SELECTIONS - selectedImages.length,
          ),
        }),
      );
      if (result.didCancel || !result.assets) return;

      // Some devices (esp. iOS PHPicker / iCloud) don't populate `base64`.
      // Fall back to reading the picked file directly via react-native-fs so
      // the "+"/photo button always yields a usable image.
      const RNFS = require('react-native-fs');
      const picked: PickedImage[] = [];
      for (const asset of result.assets) {
        let base64 = asset.base64;
        if (!base64 && asset.uri) {
          try {
            base64 = await RNFS.readFile(asset.uri, 'base64');
          } catch (readErr) {
            log.warn('Failed to read picked image as base64:', readErr);
          }
        }
        if (!base64) continue;
        picked.push({
          base64,
          mimeType: asset.type ?? 'image/jpeg',
        });
      }

      if (picked.length === 0) {
        showToast(t('imagePickFailed'));
        return;
      }

      setSelectedImages(prev =>
        [...prev, ...picked].slice(0, MAX_IMAGE_SELECTIONS),
      );
    } catch (err) {
      log.error('Failed to pick images:', err);
      showToast(t('imagePickFailed'));
    } finally {
      setIsPickingImages(false);
    }
  }, [
    isPickingImages,
    selectedImages.length,
    withExternalFlow,
    showToast,
    t,
  ]);

  const handleRemoveImage = useCallback((index: number) => {
    setSelectedImages(prev => prev.filter((_, i) => i !== index));
  }, []);

  // ── Voice recording (tap to record, tap to stop & send) ──────────────────
  const finishRecording = useCallback(async () => {
    if (!isRecording) return;
    setIsStoppingRecording(true);
    clearRecordingTimer();
    try {
      const result = await AudioRecorder.stopRecording();
      if (!recordingAbortedRef.current && result && result.data) {
        onSendAudio(result.data, result.mimeType, result.duration);
      }
    } catch (err: any) {
      log.error('Failed to stop recording:', err);
      showToast(t('recordingStopFailed'));
    } finally {
      setIsRecording(false);
      setIsStoppingRecording(false);
      setRecordingSeconds(0);
    }
  }, [
    isRecording,
    clearRecordingTimer,
    onSendAudio,
    showToast,
    t,
  ]);

  // D1-3: the countdown interval below is created inside startRecording's
  // closure, which captured the PRE-recording render's finishRecording
  // (isRecording === false at that point). Firing that stale copy made the
  // 120 s auto-stop a silent no-op. Keep the LATEST finishRecording in a ref
  // so the auto-stop behaves exactly like the user pressing the stop button.
  const finishRecordingRef = useRef(finishRecording);
  useEffect(() => {
    finishRecordingRef.current = finishRecording;
  }, [finishRecording]);

  const startRecording = useCallback(async () => {
    if (disabled || isRecording) return;
    Keyboard.dismiss();
    setShowEmojiPicker(false);

    recordingAbortedRef.current = false;
    try {
      await AudioRecorder.startRecording();
      hapticPulse(24);
      setRecordingSeconds(0);
      setIsRecording(true);
      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds(prev =>
          nextRecordingTick(prev, MAX_RECORDING_SECONDS, () => {
            // D1-3: the 120 s auto-stop FINISHES the recording (stop + attach
            // to the composer) exactly like the stop button — it must NOT set
            // recordingAbortedRef (that flag means "user cancelled → discard";
            // cancelRecording is the only path that sets it). finishRecordingRef
            // holds the latest callback so the stale-closure bug that made the
            // auto-stop a silent no-op (and left the abort flag set, so the
            // eventual manual stop DISCARDED the audio) cannot recur.
            if (!recordingAbortedRef.current) {
              void finishRecordingRef.current();
            }
          }),
        );
      }, 1000);
    } catch (err: any) {
      log.error('Failed to start recording:', err);
      showAlert(
        t('permissionRequired'),
        t('permissionMessage'),
        [
          { text: t('cancel'), style: 'cancel' },
          {
            text: t('openSettings'),
            onPress: () => {
              void openAppSettings();
            },
          },
        ],
        { icon: 'microphone-off' },
      );
    }
  }, [disabled, isRecording, finishRecording, showAlert, t]);

  const cancelRecording = useCallback(() => {
    if (!isRecording) return;
    recordingAbortedRef.current = true;
    clearRecordingTimer();
    AudioRecorder.stopRecording().catch(() => {
      // Best effort — the native recorder is reset either way.
    });
    setIsRecording(false);
    setRecordingSeconds(0);
    hapticLightPress();
  }, [isRecording, clearRecordingTimer]);

  const handleToggleRecording = useCallback(() => {
    if (isRecording) {
      void finishRecording();
    } else {
      void startRecording();
    }
  }, [isRecording, finishRecording, startRecording]);

  // Call-mode HUD mic FAB (avatar 3-3): same toggle, no second recorder.
  React.useImperativeHandle(
    ref,
    () => ({
      toggleRecording: handleToggleRecording,
      isRecording: () => isRecording,
    }),
    [handleToggleRecording, isRecording],
  );

  if (!theme) return null;

  const hasText = inputText.trim().length > 0;
  const hasImages = selectedImages.length > 0;
  // The main button is the ONLY send: it appears for text, images, or both.
  const showSendButton = (hasText || hasImages) && !isRecording;
  // Text-only sends keep their `disabled` gate inside handleSend (offline →
  // no-op); images may still be attempted so the parent can toast.
  const sendDisabled =
    isRecording || isSendingImages || (!hasText && !hasImages);
  const accent = theme.colors.accent.primary;
  const accentSecondary =
    theme.colors.accent.secondary ?? theme.colors.accent.primaryHover ?? accent;

  // ── Recording panel (replaces the input row while recording) ─────────────
  const renderRecordingPanel = () => {
    const dotScale = pulseAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [1, 1.5],
    });
    const dotOpacity = pulseAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [0.9, 0.3],
    });

    // Fake "live" waveform: 16 bars whose heights are derived from the pulse.
    const bars = Array.from({ length: 16 }, (_, i) => {
      const height = waveformAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [8, 16 + ((i * 13) % 14)],
      });
      return (
        <Animated.View
          key={i}
          style={[
            styles.waveBar,
            {
              height,
              backgroundColor: accent,
              opacity: 0.6 + ((i % 3) * 0.13),
            },
          ]}
        />
      );
    });

    return (
      <View style={styles.recordingPanel}>
        <LinearGradient
          colors={[accent + '22', accentSecondary + '14']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.recordingGlow}
          pointerEvents="none"
        />
        <Animated.View
          style={[
            styles.recordingDot,
            {
              backgroundColor: accent,
              transform: [{ scale: dotScale }],
              opacity: dotOpacity,
            },
          ]}
        />
        <ThemedText
          size={13}
          weight="medium"
          style={[styles.recordingTimerText, { color: accent }]}
        >
          {t('recording', { duration: formatDuration(recordingSeconds) })}
        </ThemedText>
        <View style={styles.waveRow}>{bars}</View>

        <View style={styles.recordingActions}>
          <TouchableOpacity
            onPress={cancelRecording}
            style={styles.recordingCancelBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Icon name="close" size={22} color={theme!.colors.text.secondary} />
          </TouchableOpacity>
          <LinearGradient
            colors={[accent, accentSecondary]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.recordingStopBtn}
          >
            <TouchableOpacity
              onPress={() => void finishRecording()}
              disabled={isStoppingRecording}
              style={styles.recordingStopBtnInner}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              {isStoppingRecording ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Icon name="send" size={20} color="#fff" />
              )}
            </TouchableOpacity>
          </LinearGradient>
        </View>
      </View>
    );
  };

  return (
    <ThemedView
      variant="elevated"
      style={[
        styles.container,
        { paddingBottom: Math.max(safeBottom, BOTTOM_LIFT) + 4 },
        { transform: [{ translateY: -keyboardOffset }] },
      ]}
    >
      {/* Top accent hairline — glassmorphic gradient border */}
      <LinearGradient
        colors={[accent + '00', accent + '88', accentSecondary + '66', accent + '00']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={styles.topAccent}
        pointerEvents="none"
      />

      {/* ── Selected image previews — tap a thumbnail to preview, ✕ removes ── */}
      {selectedImages.length > 0 && (
        <View style={styles.imagePreviewRow}>
          {selectedImages.map((img, i) => (
            <TouchableOpacity
              key={`${img.base64.slice(0, 24)}-${i}`}
              style={styles.imagePreviewWrap}
              onPress={() => onPreviewImage?.(img)}
              activeOpacity={0.8}
              accessibilityRole="imagebutton"
              testID={`chat-input-image-preview-${i}`}
            >
              <Image
                source={{ uri: `data:${img.mimeType};base64,${img.base64}` }}
                style={styles.imagePreview}
                resizeMode="cover"
              />
              <TouchableOpacity
                onPress={() => handleRemoveImage(i)}
                style={styles.imageRemoveBtn}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                testID={`chat-input-image-remove-${i}`}
              >
                <Icon name="close" size={12} color="#fff" />
              </TouchableOpacity>
            </TouchableOpacity>
          ))}
          <TouchableOpacity
            onPress={handlePickImages}
            disabled={
              selectedImages.length >= MAX_IMAGE_SELECTIONS ||
              isSendingImages
            }
            style={styles.imageAddBtn}
          >
            {isPickingImages ? (
              <ActivityIndicator size="small" color={accent} />
            ) : (
              <Icon name="plus" size={20} color={accent} />
            )}
          </TouchableOpacity>
        </View>
      )}

      {/* ── Reply preview bar (feature-gated; rendered only when replyTo is set) ── */}
      {replyTo && (
        <View
          style={[
            styles.replyBar,
            {
              backgroundColor: theme.colors.accent.primary + '14',
              borderColor: theme.colors.accent.primary + '44',
            },
          ]}
        >
          <View style={[styles.replyAccent, { backgroundColor: theme.colors.accent.primary }]} />
          <View style={styles.replyInfo}>
            <ThemedText variant="accent" size={12} weight="medium" numberOfLines={1}>
              {t('replyingTo', { name: replyTo.senderName })}
            </ThemedText>
            <ThemedText variant="muted" size={12} numberOfLines={2}>
              {replyTo.content || t('mediaMessage')}
            </ThemedText>
          </View>
          {onCancelReply && (
            <TouchableOpacity
              onPress={onCancelReply}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.replyClose}
              accessibilityRole="button"
              accessibilityLabel={t('cancel')}
            >
              <Icon name="close" size={18} color={theme.colors.text.muted} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ── Main input row / recording panel ── */}
      {isRecording ? (
        renderRecordingPanel()
      ) : (
        <View style={styles.inputRow}>
          {/* Emoji toggle */}
          <TouchableOpacity
            onPress={toggleEmojiPicker}
            style={[
              styles.iconBtn,
              {
                backgroundColor: showEmojiPicker
                  ? hexToRgba(accent, 0.22)
                  : hexToRgba(theme!.colors.background.surface, 0.85),
              },
            ]}
            activeOpacity={0.7}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="Emoji"
            testID="chat-input-emoji-btn"
          >
            <Icon
              name={showEmojiPicker ? 'keyboard-outline' : 'emoticon-happy-outline'}
              size={22}
              color={showEmojiPicker ? accent : theme!.colors.text.secondary}
            />
          </TouchableOpacity>

          {/* Photo picker */}
          <TouchableOpacity
            onPress={handlePickImages}
            style={[
              styles.iconBtn,
              {
                backgroundColor: hexToRgba(theme!.colors.background.surface, 0.85),
              },
            ]}
            activeOpacity={0.7}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="Attach photos"
            testID="chat-input-photo-btn"
          >
            {isPickingImages ? (
              <ActivityIndicator size="small" color={theme!.colors.text.secondary} />
            ) : (
              <Icon
                name="image-multiple-outline"
                size={22}
                color={theme!.colors.text.secondary}
              />
            )}
          </TouchableOpacity>

          {/* Text field */}
          <View
            style={[
              styles.inputShell,
              {
                backgroundColor: hexToRgba(theme!.colors.background.surface, 0.85),
                borderColor: theme!.colors.border.default,
              },
            ]}
          >
            <TextInput
              ref={inputRef}
              value={inputText}
              onChangeText={setInputText}
              onSelectionChange={handleSelectionChange}
              onFocus={() => {
                if (showEmojiPicker) setShowEmojiPicker(false);
              }}
              onEndEditing={() => {
                if (showEmojiPicker) setShowEmojiPicker(false);
              }}
              placeholder={t('typeMessage')}
              placeholderTextColor={theme!.colors.text.muted}
              multiline
              maxLength={4000}
              style={[
                styles.input,
                { color: theme!.colors.text.primary },
              ]}
              editable={!disabled}
              testID="chat-input-text"
            />
            {disabled && (
              <View style={styles.inputLockedBadge}>
                <Icon name="cloud-off-outline" size={13} color={theme!.colors.text.muted} />
              </View>
            )}
          </View>

          {/* Send / Mic — the ONE send button (images carry the caption) */}
          {showSendButton ? (
            <TouchableOpacity
              onPress={() => void handleSend()}
              disabled={sendDisabled}
              style={styles.sendBtnWrap}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Send message"
              accessibilityState={{ disabled: sendDisabled, busy: isSendingImages }}
              testID="chat-input-send-btn"
            >
              <LinearGradient
                colors={[accent, accentSecondary]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.sendBtn}
              >
                {isSendingImages ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Icon name="send" size={19} color="#fff" />
                )}
              </LinearGradient>
              {/* Image-count badge — same language as the old ➤N pill, now on
                  the single main send button. Hidden for text-only sends. */}
              {hasImages && !isSendingImages && (
                <View
                  style={styles.sendCountBadge}
                  testID="chat-input-send-count-badge"
                >
                  <ThemedText
                    size={10}
                    weight="bold"
                    style={[styles.sendCountText, { color: accent }]}
                  >
                    {selectedImages.length}
                  </ThemedText>
                </View>
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={handleToggleRecording}
              style={[
                styles.iconBtn,
                {
                  backgroundColor: hexToRgba(theme!.colors.background.surface, 0.85),
                },
              ]}
              activeOpacity={0.7}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              accessibilityRole="button"
              accessibilityLabel="Record voice message"
              testID="chat-input-mic-btn"
            >
              <Icon
                name="microphone-outline"
                size={22}
                color={theme!.colors.text.secondary}
              />
            </TouchableOpacity>
          )}

          {/* ✨ Scenario trigger — shown beside the mic while the input is
              empty, vanishes on typing. Opens ScenarioGeneratorSheet. */}
          {!showSendButton && showScenarioButton && (
            <EmptyChatCTA
              variant="icon"
              disabled={disabled}
              onPress={onScenarioPress}
              theme={theme}
            />
          )}
        </View>
      )}

      {/* ── Inline emoji picker ── */}
      {showEmojiPicker && !isRecording && (
        <EmojiPickerInline
          onEmojiSelected={handleEmojiSelected}
          entityId={entityId}
        />
      )}
    </ThemedView>
  );
  },
);

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  container: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  topAccent: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  replyAccent: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
    marginRight: 10,
  },
  replyInfo: {
    flex: 1,
  },
  replyClose: {
    marginLeft: 8,
    padding: 2,
  },
  iconBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(127,127,127,0.18)',
  },
  inputShell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 6,
    minHeight: 42,
    maxHeight: 120,
  },
  input: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
    paddingVertical: 6,
    paddingHorizontal: 0,
    // Keep Android from showing its own underline
    // (also avoids the extra bottom padding on iOS)
    textAlignVertical: 'center',
  },
  inputLockedBadge: {
    marginLeft: 6,
  },
  sendBtnWrap: {
    width: 42,
    height: 42,
    borderRadius: 21,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 6,
  },
  sendBtn: {
    flex: 1,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendCountBadge: {
    position: 'absolute',
    // Kept INSIDE the 42x42 button bounds: Android ViewGroups can clip children
    // that overhang their parent, which would hide a negative-offset badge.
    top: 0,
    right: 0,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.25,
    shadowRadius: 2,
    elevation: 3,
  },
  sendCountText: {
    lineHeight: 14,
  },
  // ── Image previews ──
  imagePreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 8,
  },
  imagePreviewWrap: {
    position: 'relative',
  },
  imagePreview: {
    width: 54,
    height: 54,
    borderRadius: 12,
    backgroundColor: '#000',
  },
  imageRemoveBtn: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageAddBtn: {
    width: 54,
    height: 54,
    borderRadius: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: 'rgba(127,127,127,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(127,127,127,0.08)',
  },
  // ── Recording panel ──
  recordingPanel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
    minHeight: 56,
    borderRadius: 16,
    overflow: 'hidden',
  },
  recordingGlow: {
    ...StyleSheet.absoluteFill,
  },
  recordingDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  recordingTimerText: {
    fontSize: 13,
    fontWeight: '600',
  },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flex: 1,
  },
  waveBar: {
    width: 3,
    borderRadius: 1.5,
  },
  recordingActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  recordingCancelBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(127,127,127,0.15)',
  },
  recordingStopBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 5,
  },
  recordingStopBtnInner: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default ChatInputBar;
