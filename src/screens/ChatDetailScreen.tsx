import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
} from 'react';
import {
  StyleSheet,
  FlatList,
  ActivityIndicator,
  RefreshControl,
  Platform,
  ToastAndroid,
  NativeScrollEvent,
  NativeSyntheticEvent,
  TouchableOpacity,
  Modal,
  View,
  TouchableWithoutFeedback,
  Animated,
  Image,
} from 'react-native';
import type { ImageSourcePropType } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import LinearGradient from 'react-native-linear-gradient';
import { Avatar } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { AppLifecycle } from 'react-native-applifecycle';
import { useTranslation } from 'react-i18next';
import { v7 as uuidv7 } from 'uuid';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useAppTheme } from '../contexts/ThemeContext';
import { useAppAlert } from '../contexts/AppAlertContext';
import { useToast } from '../contexts/AppToastContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ThemedText } from '../components/themed/ThemedText';
import { hapticLightPress } from '../utils/haptics';
import { ChatBubble, indicatesAudio, isPartnerMessage } from '../components/chat/ChatBubble';
import { ChatInputBar, PickedImage } from '../components/chat/ChatInputBar';
import type { ChatInputBarHandle } from '../components/chat/ChatInputBar';
import { AvatarStageWebView } from '../components/avatar/AvatarStageWebView';
import { CallModeHUD } from '../components/avatar/CallModeHUD';
import { ModePill } from '../components/avatar/ModePill';
import { LocalVadModelPrompt } from '../components/config/LocalVadModelPrompt';
import { avatarStageActions, useAvatarStageStore } from '../store/avatarStageStore';
import { appearanceCountOf } from '../store/avatarStageUtils';
import { getEntityAvatarState } from '../services/avatar/avatarService';
import { TypingIndicator } from '../components/chat/TypingIndicator';
import { NewMessagesDivider } from '../components/chat/NewMessagesDivider';
import { AlternateGreetingSwiper, parseAlternateGreetings } from '../components/chat/AlternateGreetingSwiper';
import { EmptyChatCTA } from '../components/chat/EmptyChatCTA';
import { GreetingBubble } from '../components/chat/GreetingBubble';
import { ScenarioGeneratorSheet, ScenarioGuidedInputs } from '../components/chat/ScenarioGeneratorSheet';
import { GreetingPickerSheet } from '../components/chat/GreetingPickerSheet';
import {
  NO_OPENING_INDEX,
  buildOpeningCarousel,
  buildOpeningOptions,
  isSelectableGreetingIndex,
  openingLabelParts,
  resolveActiveOpening,
} from '../components/chat/greetingPicker';
import { CharacterStateSheet } from '../components/chat/CharacterStateSheet';
import { RevealNote } from '../components/chat/RevealNote';
import { ChatSettingsSheet } from '../components/chat/ChatSettingsSheet';
import { getEmotionDisplay } from '../components/chat/EmotionBars';
import { useEmotionState } from '../hooks/useEmotionState';
import {
  getShowEmotionState,
  setShowEmotionState,
} from '../utils/chatDisplayPrefs';
import { DayDivider } from '../components/chat/DayDivider';
import EntityEmojiActionService from '../services/EntityEmojiActionService';
import { useEntitySession } from '../contexts/EntitySessionContext';
import EntitySessionService, { InteractionSession, PendingMessage, isIngestionSessionError } from '../services/EntitySessionService'; // Still needed for event listeners
import AudioPlayer from '../services/AudioPlayer';
import AudioRecorder from '../services/AudioRecorder';
import { startAudioStream } from '../services/streaming/streamingService';
import { CallModeAutoPlayer } from '../services/callModeAutoPlay';
import { CallModeOpenMic, type CallPhrase } from '../services/callModeOpenMic';
import { loadDevCallMicFeed } from '../services/devCallMicFeed';
import { ensureCallMicPermission } from '../services/callModeMicPermission';
import {
  enterCallAudioSession,
  leaveCallAudioSession,
  reassertCallAudioRoute,
  subscribeCallAudioInterrupted,
} from '../services/callAudioSession';
import { resolveEntityVadProvider } from '../services/voiceInput/entityVadProvider';
import {
  downloadLocalVadModel,
  getLocalVadModelState,
  isLocalVadModelUnavailable,
  refreshLocalVadModelStatus,
  setLocalVadPromptChoice,
  subscribeLocalVadModel,
  type LocalVadModelState,
} from '../services/vad/localVadModelService';
import {
  getCallMicMuted,
  getCallMicMutedSync,
  hasCallMicMutedSync,
  setCallMicMuted as persistCallMicMuted,
} from '../services/callModeMicPrefs';
import { fetchMessageAudioBase64, loadMessageAudioForPlayback } from '../services/messageAudioPlayback';
import { enterCallModeReplyMode, leaveCallModeReplyMode } from '../services/callModeReplyMode';
import { createPlaybackSignalReporter } from '../services/playbackSignals';
import {
  markPlaybackReported,
  markPlaybackStarted,
  observeStoredMessages,
  rememberHeldPlaybackIds,
  subscribePlaybackStarted,
} from '../services/playbackTrackingStore';
import { reportUnheardRepliesBeforeSend } from '../services/playbackInterruptionTrigger';
import { filterVisibleConversationMessages } from '../services/messageVisibility';
import {
  getConversationMessagesByParticipantKey,
  getRecentConversationMessages,
  updateConversationMessage,
  getConversationMessage,
  deleteConversationMessage,
} from '../database/repositories';
import {
  getPrimaryImage,
  getCharacterProfile,
  imageToDataURL,
} from '../database/repositories';
import {
  getAllEntities,
  deleteEntity,
  getEntity,
  setEntityDisabled,
} from '../database/repositories';
import { getReplyMode } from '../database/repositories';
import { getUserPersona } from '../database/repositories';
import { PersonaSwitcherModal } from '../components/modals/PersonaSwitcherModal';
import { ImageViewerModal } from '../components/modals/ImageViewerModal';
import { useSyncConnection } from '../contexts/SyncConnectionContext';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import ChatPreferencesService from '../services/ChatPreferencesService';
import ChatBackgroundService from '../services/ChatBackgroundService';
import { createLogger } from '../utils/logger';
import { ConversationMessage, CharacterProfile } from '../database/models';
import {
  deriveParticipantKey,
  deriveScopeFromParticipants,
} from '../database/repositories';
import {
  MessageActionSheet,
  MessageAction,
} from '../components/chat/MessageActionSheet';
import { MESSAGE_REPLY_ENABLED } from '../constants/chatFeatures';
import {
  ForwardPickerModal,
  ForwardTarget,
} from '../components/chat/ForwardPickerModal';
import { markConversationMessagesRead } from '../database/repositories';
import {
  showBubble,
  hasBubblePermission,
  requestBubblePermission,
} from '../services/ChatBubbleService';
import { isChatLocked } from '../services/marketplace/MarketplaceService';
import { isEntityLocked } from '../services/variant/entityAccess';

const log = createLogger('[ChatDetailScreen]');

// TODO: Automatic scrollback pagination — when the user scrolls near the top of the
// message list, older messages should be loaded via getConversationMessagesByParticipantKey.
// The `before` cursor is OPAQUE: pass the engine's `next_cursor` from the previous page
// VERBATIM (3-1/3-2 — the engine stores timestamps in mixed formats, so a synthesized
// `created_at` cursor is wrong). The initial load and refresh calls should use the same
// page size, but refreshes (new message,
// edit, delete) currently replace the entire list — they need to be changed to smart-merge
// (append new, keep older pages) so the user doesn't lose already-loaded history.
// For now, this constant controls the fixed window size shown on open and refresh.
const MESSAGES_PAGE_SIZE = 200;

/**
 * Empty-chat hint gate (§1-10): show the (P1-disabled) "generate a greeting"
 * hint only when the engine told us the card has NO first_mes AND the
 * conversation has zero messages — the display mirror of the engine's
 * truly-new-chat gate ("no prior interaction with messages"). `null` means the
 * INIT_ENTITY signal hasn't arrived yet → show nothing (still loading).
 */
export function shouldShowEmptyChatHint(
  hasFirstMes: boolean | null,
  messageCount: number,
): boolean {
  return hasFirstMes === false && messageCount === 0;
}

/**
 * Empty-chat splash reveal gate (display mirror of the §1-10 engine contract):
 * reveal the chat as soon as the message query settled AND the engine reported
 * `has_first_mes === false` with zero messages — no greeting message will ever
 * arrive for that conversation, so waiting for content would strand it on the
 * splash forever. The splash must hold while the signal is unknown (null) or a
 * greeting is pending (true).
 */
export function shouldRevealEmptyChat(
  loading: boolean,
  hasFirstMes: boolean | null,
  messageCount: number,
): boolean {
  // Robust to "0 rows" (2-2c §7.1 step 1): once the initial message query has
  // settled AND the INIT_ENTITY signal is known (true OR false), an empty
  // transcript must open on the truthful empty state — never hang on the
  // splash. A `has_first_mes=true` with zero rows can happen when the greeting
  // is pending or unreadable (wrong POV / read race); waiting for content
  // forever strands the first-ever chat. While the signal is still unknown
  // (null — INIT in flight) the splash still holds (a greeting may arrive).
  return !loading && hasFirstMes !== null && messageCount === 0;
}

/**
 * D19: a conversation is "used" once its loaded transcript holds anything
 * other than a greeting (0 rows or greeting-only = an unused chat whose opening
 * can simply be swapped/removed in place). Used from the loaded transcript only.
 */
export function isTranscriptUsed(
  messages: Pick<ConversationMessage, 'message_type'>[],
): boolean {
  return messages.some(message => message.message_type !== 'greeting');
}

/**
 * Empty-transcript hint gate (F4 + the 0-row splash release). Besides the
 * classic `has_first_mes=false` hint, a revealed transcript that is empty while
 * the engine reported `has_first_mes=true` (greeting pending/unreadable) must
 * still show a truthful empty state rather than a blank screen.
 */
export function resolveEmptyTranscriptHintKey({
  loading,
  hasFirstMes,
  messageCount,
  authoredGreeting,
}: {
  loading: boolean;
  hasFirstMes: boolean | null;
  messageCount: number;
  authoredGreeting: boolean;
}): EmptyChatHintKey | null {
  const resolved = resolveEmptyChatHintKey({
    hasFirstMes,
    messageCount,
    authoredGreeting,
  });
  if (resolved) return resolved;
  if (!loading && hasFirstMes === true && messageCount === 0) {
    return authoredGreeting ? 'greetingAlreadyShownHint' : 'noGreetingHint';
  }
  return null;
}

/**
 * Transcript pin gate — should a content-size change re-pin the list to the
 * latest message?
 *
 * Chat follow semantics: the viewport follows the newest content ONLY while the
 * user is already at/near the bottom, so an incoming partner message never
 * yanks a reader who scrolled up into history. Two cases always pin:
 *
 *  - `pendingOwnMessage` — the user just sent something; their own message must
 *    land above the keyboard even if the viewport metrics are momentarily stale.
 *  - `settling` — the short post-reveal window that absorbs async row growth
 *    (image decode / batched rows) and must not strand the viewport mid-chat.
 *
 * Everything else is decided by `nearBottom` — deliberately NOT by the message
 * count: the list is a FIXED window of the newest `MESSAGES_PAGE_SIZE` rows, so
 * once a conversation holds that many messages an incoming reply replaces the
 * oldest window row and the array length never grows (owner-reported: "the chat
 * does not auto-scroll when the AI sends a new message"). Row-less growth
 * (image decode inside a bubble, a message edit that re-wraps) needs the same
 * corrective pin.
 */
export function shouldPinToLatestOnGrowth({
  nearBottom,
  pendingOwnMessage,
  settling,
}: {
  nearBottom: boolean;
  pendingOwnMessage: boolean;
  settling: boolean;
}): boolean {
  return settling || pendingOwnMessage || nearBottom;
}

/**
 * Replace-vs-restart gate (§2-4): GENERATE_GREETING is valid only while the
 * greeting is the only message (the engine enforces this too and returns ERROR
 * otherwise — the client then falls back to START_NEW_SCENARIO). `true` also
 * covers the truly-empty chat (FIRST custom greeting).
 */
export function shouldUseGenerateGreeting(
  messages: Pick<ConversationMessage, 'message_type'>[],
): boolean {
  return (
    messages.length === 0 ||
    (messages.length === 1 && messages[0].message_type === 'greeting')
  );
}

/**
 * Does the partner carry an AUTHORED opening? (F4) The engine's greeting gate
 * delivers the authored greeting at most once per (character, persona) pair and
 * rolls interactions over after a 60-minute gap, so a RETURNING conversation
 * legitimately opens with zero messages and `has_first_mes=false` — even though
 * the card has an opening. The empty-chat copy must not claim "this character
 * has no greeting" in that case.
 */
export function hasAuthoredGreeting(
  profile: { first_mes?: string | null; alternate_greetings?: string | null } | null,
): boolean {
  if (!profile) return false;
  if ((profile.first_mes ?? '').trim().length > 0) return true;
  return parseAlternateGreetings(profile.alternate_greetings).length > 0;
}

export type EmptyChatHintKey = 'noGreetingHint' | 'greetingAlreadyShownHint';

/**
 * Which empty-chat hint to show (F4). `null` = no hint at all (not an empty
 * chat, or the INIT signal is still unknown). Two truthful states:
 *
 *  - `noGreetingHint` — the card really has no authored opening.
 *  - `greetingAlreadyShownHint` — an authored opening exists but this
 *    conversation is a later one for the same (character, persona) pair, so the
 *    gate already spent it.
 */
export function resolveEmptyChatHintKey({
  hasFirstMes,
  messageCount,
  authoredGreeting,
}: {
  hasFirstMes: boolean | null;
  messageCount: number;
  authoredGreeting: boolean;
}): EmptyChatHintKey | null {
  if (!shouldShowEmptyChatHint(hasFirstMes, messageCount)) return null;
  return authoredGreeting ? 'greetingAlreadyShownHint' : 'noGreetingHint';
}

/**
 * Session-INIT gate (Q8 / review). The screen must NEVER send INIT for a
 * disabled partner (the engine would reject with ErrEntityDisabled and the user
 * would see an error toast) and must never INIT before the partner's disabled
 * flag has loaded — `disabledLoaded` closes the async `getEntity`-on-mount
 * race (the init effect can run BEFORE the flag loads and otherwise see the
 * stale `isDisabled=false` default). `chatLocked` guards the marketplace
 * preview lock.
 */
export function shouldInitializeEntitySession(params: {
  chatLocked: boolean;
  isConnected: boolean;
  participantKey: string | null;
  disabledLoaded: boolean;
  isDisabled: boolean;
  /**
   * Store-variant runtime lock (plan 7-14 V3): a locked entity (a provider this
   * build doesn't offer) must never send INIT. Optional so existing callers /
   * tests are unaffected (absent ⇒ unlocked).
   */
  locked?: boolean;
}): boolean {
  if (params.chatLocked) return false;
  if (params.locked) return false;
  if (!params.isConnected || !params.participantKey) return false;
  if (!params.disabledLoaded) return false;
  if (params.isDisabled) return false;
  return true;
}

/** 4-3 (D36): the header connection-dot states — the original three plus the
 *  net-new terminal `'error'` state (red dot; a session:init failure must not
 *  masquerade as "connecting" forever). */
export type ChatConnectionState = 'connected' | 'connecting' | 'offline' | 'error';

/**
 * 4-3 (D36): the 4-state connection mapping, shared by the header dot render,
 * the pulse effect and the input-bar gating so all three can never disagree.
 * Extracted as a pure helper so the union-member mapping is unit-testable in
 * one place (exhaustive per review-3: the dot render's final `else` must not
 * swallow the error state).
 *
 * Precedence: offline (no sync transport — most accurate description, and the
 * banner surfaces the failure independently) > error (terminal session
 * failure) > connected > connecting.
 */
export function resolveChatConnectionState(params: {
  isConnected: boolean;
  isSessionActive: boolean;
  sessionFailed: boolean;
  /**
   * Store-variant lock (7-14 V3): a locked entity never starts a session, so it
   * must NOT show the eternal amber "connecting" pulse — a calm grey (offline)
   * dot is the clean presentation. Optional ⇒ full-variant callers unchanged.
   */
  locked?: boolean;
}): ChatConnectionState {
  if (params.locked) return 'offline';
  if (!params.isConnected) return 'offline';
  if (params.sessionFailed) return 'error';
  return params.isSessionActive ? 'connected' : 'connecting';
}

/**
 * Persona-switch decision (review): the persona switcher must navigate to the
 * persona's OWN thread — the data model is thread-per-persona (`participant_key`
 * includes the own identity; the engine's FindResumableSession matches exact
 * participant sets). This pure helper decides between a no-op and a
 * replace-target param set for the persona's own thread, so the switch logic is
 * unit-testable without a screen render harness (RN 0.86 node-env crash).
 *
 * - Selecting the currently-active persona → `noop` (the caller just closes the
 *   modal; this early-return happens BEFORE any state changes).
 * - A new persona / 'user' ("chat as myself") → `switch` with the replace
 *   params: the own identity is swapped for the persona, every OTHER participant
 *   (the partner in a private chat, all other members in a group chat) is kept,
 *   and the participant_key is re-derived so it becomes a distinct thread.
 */
export type PersonaSwitchPlan =
  | { action: 'noop' }
  | {
      action: 'switch';
      params: {
        interactionId: string;
        participantKey: string;
        participantIds: string[];
        entityId: string;
        entityName?: string;
      };
    };

export function buildPersonaSwitchPlan(input: {
  personaId: string;
  currentOwnEntityId: string;
  currentParticipantIds: string[];
  partnerEntityName?: string;
  newInteractionId: string;
}): PersonaSwitchPlan {
  const {
    personaId,
    currentOwnEntityId,
    currentParticipantIds,
    partnerEntityName,
    newInteractionId,
  } = input;

  // Selecting the currently-active persona → no-op (modal already closed).
  if (personaId === currentOwnEntityId) {
    return { action: 'noop' };
  }

  // Replace the own identity, keep every OTHER participant.
  const others = currentParticipantIds.filter(id => id !== currentOwnEntityId);
  const newParticipantIds = [personaId, ...others];
  const scope = deriveScopeFromParticipants(newParticipantIds);
  const participantKey = deriveParticipantKey(newParticipantIds, personaId, scope);

  return {
    action: 'switch',
    params: {
      interactionId: newInteractionId,
      participantKey,
      participantIds: newParticipantIds,
      entityId: personaId,
      entityName: partnerEntityName,
    },
  };
}

// After revealing the conversation (list made visible), keep re-pinning to the
// bottom for this long so async content growth (message images decoding, rows
// rendering in later batches) doesn't leave the viewport stranded partway up
// the conversation. The list opens at the latest message and stays there until
// these late sizes settle.
const INITIAL_SCROLL_SETTLE_MS = 1200;

/** Returns true when the two timestamps fall on the same local calendar day. */
function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

type Props = NativeStackScreenProps<RootStackParamList, 'ChatDetail'>;

/**
 * D-35 — project an optimistic pending row into the ConversationMessage shape
 * the chat renders. Pending rows are read-only projections (never persisted);
 * `is_read` is true so they never enter the unread/divider math.
 */
function pendingToConversationMessage(p: PendingMessage): ConversationMessage {
  return {
    id: p.id,
    entity_id: p.entity_id,
    sender_entity_id: p.sender_entity_id,
    interaction_id: p.interactionId,
    content: p.content,
    audio_duration: p.audio_duration,
    message_type: p.message_type,
    audio_data: p.audio_data,
    audio_mime_type: p.audio_mime_type,
    image_data: p.image_data,
    image_mime_type: p.image_mime_type,
    vl_model: null,
    vl_model_interpretation: null,
    emotional_state_bits: 0,
    is_recon_followup: false,
    is_edited: false,
    edit_of_message_id: null,
    reactions_json: null,
    reply_to_message_id: p.reply_to_message_id,
    is_pinned: false,
    is_read: true,
    created_at: p.created_at,
    updated_at: p.created_at,
    deleted_at: null,
  };
}

export const ChatDetailScreen: React.FC<Props> = ({ route, navigation }) => {
  const { t } = useTranslation('chatDetail');
  const { bottom: safeBottom } = useSafeAreaInsets();
  const {
    interactionId: routeInteractionId,
    participantKey: routeParticipantKey,
    participantIds: routeParticipantIds,
    entityId: ownEntityId,
    entityName: routeEntityName,
  } = route.params;
  const { theme } = useAppTheme();
  const { showAlert } = useAppAlert();
  const { showToast } = useToast();
  const { isConnected } = useSyncConnection();
  const {
    isSessionActive,
    activeSessions,
    startInteractionSession,
    stopInteractionSession,
    clearFailedSession,
  } = useEntitySession();

  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  /**
   * D-35 — optimistic, IN-MEMORY outgoing rows for this interaction, fed by
   * EntitySessionService's `message:pending` event. The engine authors the
   * authoritative rows; pending rows are reconciled away once the engine read
   * returns them (see the reconcile effect below).
   */
  const [pendingMessages, setPendingMessages] = useState<PendingMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [partnerName, setPartnerName] = useState<string>('Chat');
  const [partnerAvatar, setPartnerAvatar] = useState<string | null>(null);
  const [partnerProfileId, setPartnerProfileId] = useState<string | null>(null);
  const [failedTranscriptions, setFailedTranscriptions] = useState<Set<string>>(
    new Set(),
  );

  // Render-only greeting support (§1-10):
  // - hasFirstMes: surfaced from the INIT_ENTITY SUCCESS payload via the
  //   InteractionSession (session:started). null until known.
  // - partnerProfile: the partner character's profile — provides
  //   alternate_greetings (authored swipes) + nickname for macro resolution.
  // - ownEntityName: the own entity's alias — {{user}} macro substitution.
  const [hasFirstMes, setHasFirstMes] = useState<boolean | null>(null);
  const [partnerProfile, setPartnerProfile] = useState<CharacterProfile | null>(null);
  const [ownEntityName, setOwnEntityName] = useState<string>('You');

  // Scenario generation (§2-4):
  // - scenarioSheetOpen: drives the ScenarioGeneratorSheet (paper Modal+Portal).
  // - greetingPreparing: in-flight generation → GreetingBubble `preparing`
  //   (GreetingShimmer + TypingIndicator). No streaming — the shimmer is the
  //   sole latency affordance.
  // - lastGuidedRef: remembers the last guided inputs so the swiper's
  //   "Generate another" reuses the same directed style (or random if the last
  //   generation was "Surprise me").
  const [scenarioSheetOpen, setScenarioSheetOpen] = useState(false);
  const [greetingPreparing, setGreetingPreparing] = useState(false);
  const lastGuidedRef = useRef<ScenarioGuidedInputs | null>(null);
  // Reveal settle timer (started below) — cleared on unmount so a screen that
  // unmounts mid-settle does not leave a 1.2 s interval running.
  const revealIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Tracked requestAnimationFrame handles (scroll-to-end follow-ups): pending
  // frames are cancelled on unmount so they never fire after teardown (in jest
  // rAF is a 0 ms setTimeout — an un-cancelled frame keeps the worker alive).
  const rafHandlesRef = useRef<Set<number>>(new Set());
  const scheduleRaf = useCallback((callback: () => void) => {
    const id = requestAnimationFrame(() => {
      rafHandlesRef.current.delete(id);
      callback();
    });
    rafHandlesRef.current.add(id);
  }, []);

  // Authored-opening picker (contract 1.15.0, SELECT_GREETING):
  // - openingPickerMode: `first` = the chat-start picker (a genuinely new
  //   conversation whose default opening was just auto-delivered), `restart` =
  //   the menu action. `null` = closed.
  // - openingApplying: a SELECT_GREETING dispatch is in flight (rows inert).
  // - greetingAutoDeliveredRef: the interaction for which INIT_ENTITY reported
  //   `has_first_mes=true` — the ONLY trigger for the automatic picker (so a
  //   scenario restart / a picked opening never re-opens it).
  // - openingPickerShownRef: interactions the picker has already been shown
  //   for — "once per new conversation", including after a dismiss.
  const [openingPickerMode, setOpeningPickerMode] = useState<'first' | 'restart' | null>(null);
  const [openingApplying, setOpeningApplying] = useState(false);
  const greetingAutoDeliveredRef = useRef<string | null>(null);
  const openingPickerShownRef = useRef<Set<string>>(new Set());

  // Resolve participant info for header
  const [participantIds, setParticipantIds] = useState<string[]>(
    routeParticipantIds || [ownEntityId]
  );
  const [participantKey, setParticipantKey] = useState<string>(
    routeParticipantKey || ''
  );

  // The partner ENTITY whose chat background/dim this conversation shows.
  // Backgrounds are entity-scoped (not persona-scoped): switching persona
  // keeps the same character background.
  const chatEntityId = useMemo(
    () => participantIds.find(id => id !== ownEntityId) ?? null,
    [participantIds, ownEntityId],
  );

  // ── Avatar stage mode (avatar feature 3-3) ────────────────────────────────
  // The mode is host-owned presentation state, resolved by the shared
  // `resolveStageMode` from the cached appearance count + the persisted
  // preference + the global avatars-off flag. `chat-only` renders no stage at
  // all (zero-rendering guarantee).
  const avatarSnapshot = useAvatarStageStore(state =>
    chatEntityId ? state.snapshotCache[chatEntityId] : undefined,
  );
  const avatarStoredMode = useAvatarStageStore(state =>
    chatEntityId ? state.modeByEntity[chatEntityId] ?? null : null,
  );
  const avatarAvatarsOff = useAvatarStageStore(state => state.avatarsOff);
  const avatarAppearanceCount = appearanceCountOf(avatarSnapshot);
  const avatarMode = useMemo(
    () =>
      chatEntityId
        ? avatarStageActions.resolvedModeFor(chatEntityId)
        : ('chat-only' as const),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chatEntityId, avatarSnapshot, avatarStoredMode, avatarAvatarsOff],
  );
  const [callTranscriptOpen, setCallTranscriptOpen] = useState(false);
  const [activePlaybackMessageId, setActivePlaybackMessageId] = useState<string | null>(null);
  // D359: the auto-player's held set hides a reply at once, before its
  // `playback_state` arrives through sync. Vis-only — no tap/transcription path.
  const [autoHeldPlaybackMessageIds, setAutoHeldPlaybackMessageIds] = useState<Set<string>>(
    () => new Set(),
  );
  // D359: a held reply stays hidden until its local `started` marker fires;
  // bumping this revision re-runs the visible-list filter.
  const [playbackTrackingRevision, setPlaybackTrackingRevision] = useState(0);
  const avatarModeRef = useRef(avatarMode);
  avatarModeRef.current = avatarMode;
  const callModeActiveRef = useRef(false);
  const callModeRestoreGenRef = useRef(0);
  const autoPlayerRef = useRef<CallModeAutoPlayer | null>(null);
  const autoPlaySeenIdsRef = useRef<Set<string>>(new Set());
  const callModeAutoPlayArmedRef = useRef(false);
  const chatInputBarRef = useRef<ChatInputBarHandle>(null);
  const avatarEntityId = chatEntityId ?? '';
  const chatEntityIdRef = useRef<string | null>(chatEntityId);
  chatEntityIdRef.current = chatEntityId;
  const ownEntityIdRef = useRef<string>(ownEntityId);
  ownEntityIdRef.current = ownEntityId;
  const previousAvatarModeRef = useRef(avatarMode);

  // Call-mode open microphone state. `callMicActive` is the LOCAL recorder/
  // stream state (drives the HUD indicator); `callMicMuted` is remembered per
  // chat. The controller and its effects live further below once
  // `connectionState` is known.
  const callMicPrefKey = participantKey || routeParticipantKey || '';
  const [callMicMuted, setCallMicMutedState] = useState<boolean>(() =>
    getCallMicMutedSync(callMicPrefKey),
  );
  const [callMicMutedLoaded, setCallMicMutedLoaded] = useState<boolean>(() =>
    hasCallMicMutedSync(callMicPrefKey),
  );
  const [callMicActive, setCallMicActive] = useState(false);
  // Local-VAD model gate for the entity's STT slot. `resolving` waits for the
  // entity provider read (and, when local, the fresh model status) before the
  // stream may open; `other` starts with no gate exactly as before.
  const [callVadProvider, setCallVadProvider] = useState<'resolving' | 'local' | 'other'>('resolving');
  const [localVadModelState, setLocalVadModelState] = useState<LocalVadModelState>(() =>
    getLocalVadModelState(),
  );
  const [callVadPromptDismissed, setCallVadPromptDismissed] = useState(false);
  const [appInForeground, setAppInForeground] = useState<boolean>(() => {
    const state = String((AppLifecycle as any)?.currentState ?? 'active');
    return state === 'active' || state === 'foreground';
  });
  const callMicControllerRef = useRef<CallModeOpenMic | null>(null);
  const callMicGenerationRef = useRef(0);
  // Phase 8-3/8-6 inline reveal note: present only when the last
  // APPEARANCE_UPDATE carried a note; an update without one leaves it null.
  const revealNote = useAvatarStageStore(state =>
    chatEntityId ? state.revealNoteByEntity[chatEntityId] ?? null : null,
  );

  useEffect(
    () => () => {
      if (chatEntityId) avatarStageActions.clearEntityRevealNote(chatEntityId);
    },
    [chatEntityId],
  );

  // Seed the appearance snapshot for the mode pill / split guard. Read-only:
  // a missing avatar endpoint is not fatal (the UI stays at zero appearances
  // ⇒ chat-only), so failures only log.
  useEffect(() => {
    if (!avatarEntityId) return;
    void avatarStageActions
      .ensureAvatarState(avatarEntityId, getEntityAvatarState)
      .catch(error => {
        log.debug(`avatar state probe failed for ${avatarEntityId}: ${String(error)}`);
      });
  }, [avatarEntityId]);

  // Leaving a chat always returns to the plain chat surface: a backgrounded
  // screen must not keep a stage mode armed for the next entity.
  useEffect(() => {
    if (avatarMode === 'fullscreen') setCallTranscriptOpen(false);
  }, [avatarMode]);

  // ── Character state (tts-voice-ux Phase 5) ────────────────────────────────
  // The header mood chip is OPT-IN via an app-local, per-conversation
  // preference (no engine change). The combined State | Memories | Knowledge
  // sheet is reachable from the chip and from chat settings.
  const [showEmotionState, setShowEmotionStatePref] = useState(false);
  const [chatSettingsVisible, setChatSettingsVisible] = useState(false);
  const [stateSheetVisible, setStateSheetVisible] = useState(false);

  // Read the preference whenever the conversation (participantKey) resolves.
  // The in-memory mirror in chatDisplayPrefs makes the toggle flip instantly.
  useEffect(() => {
    let cancelled = false;
    if (!participantKey) {
      setShowEmotionStatePref(false);
      return;
    }
    void getShowEmotionState(participantKey).then(value => {
      if (!cancelled) setShowEmotionStatePref(value);
    });
    return () => {
      cancelled = true;
    };
  }, [participantKey]);

  const toggleShowEmotionState = useCallback(
    (enabled: boolean) => {
      setShowEmotionStatePref(enabled);
      void setShowEmotionState(participantKey || null, enabled);
    },
    [participantKey],
  );

  // Assistant turns are the only signal the app has that the engine's emotion
  // vector may have moved (there is no live emotion event) — each completed
  // assistant turn re-reads the vector while the indicator/sheet is in use.
  const assistantTurnCount = useMemo(
    () =>
      messages.reduce(
        (count, message) =>
          message.sender_entity_id !== ownEntityId && !message.deleted_at
            ? count + 1
            : count,
        0,
      ),
    [messages, ownEntityId],
  );

  const {
    emotion: emotionState,
    derived: emotionDerived,
    dominant: dominantEmotion,
    loading: emotionLoading,
    error: emotionError,
    refresh: refreshEmotion,
  } = useEmotionState(chatEntityId, {
    enabled: showEmotionState || stateSheetVisible,
    refreshToken: assistantTurnCount,
  });

  // Pull-based freshness: re-read on every chat focus (the sheet open and the
  // assistant-turn bump are handled above / by the hook).
  useFocusEffect(
    useCallback(() => {
      void refreshEmotion();
    }, [refreshEmotion]),
  );

  const openCharacterStateSheet = useCallback(() => {
    hapticLightPress();
    setStateSheetVisible(true);
    // Sheet open = refresh (the other triggers are chat focus and each
    // assistant turn). A pref that is still off flips `enabled` instead, which
    // the hook already turns into a fetch — one request, never two.
    void refreshEmotion();
  }, [refreshEmotion]);
  const closeCharacterStateSheet = useCallback(() => {
    setStateSheetVisible(false);
  }, []);
  const handleRefreshEmotion = useCallback(() => {
    void refreshEmotion();
  }, [refreshEmotion]);

  /** Resolved background image + image opacity + scrim opacity for the chat. */
  const [chatBackground, setChatBackground] = useState<{
    source: ImageSourcePropType | null;
    dim: number;
    transparency: number;
  } | null>(null);

  const [actionSheetMessage, setActionSheetMessage] =
    useState<ConversationMessage | null>(null);
  // Reply-to context: the message the user is replying to (consumed on send).
  // The UI entry points stay gated behind MESSAGE_REPLY_ENABLED (chatFeatures);
  // the pipeline itself is fully restored so a flag flip activates the feature.
  const [replyToMessage, setReplyToMessage] =
    useState<ConversationMessage | null>(null);
  const [forwardPickerVisible, setForwardPickerVisible] = useState(false);
  const [forwardMessageText, setForwardMessageText] = useState('');
  // Full-screen zoomable viewer shared by image BUBBLES and composer
  // thumbnails. `imageUri` is the data URL handed to ImageViewerModal; it is
  // kept after close so the fade-out doesn't flash an empty frame.
  const [imageViewer, setImageViewer] = useState<{
    visible: boolean;
    imageUri: string | null;
  }>({ visible: false, imageUri: null });
  const [isDisabled, setIsDisabled] = useState(false);
  // True once the partner entity's disabled flag has been read from the DB.
  // The init effect gates on this so it never sends INIT while the flag is
  // still loading (see shouldInitializeEntitySession — Q8).
  const [disabledLoaded, setDisabledLoaded] = useState(false);
  // Store-variant runtime lock (plan 7-14 V3): true when the partner entity is
  // wired to a provider this build doesn't offer. The chat shows a neutral
  // banner and refuses new sessions; it is COMPUTED, never persisted. Full
  // variant → always false (isEntityLocked short-circuits, zero fetches).
  const [isLocked, setIsLocked] = useState(false);

  // 4-3 (D36): terminal session-failure state. Set by the session:error
  // listener (matched by interactionId OR participant set — a terminal failure
  // never performs the temp→canonical id swap, so the emitted id is usually a
  // service-temp id this screen never saw). Drives the inline error card
  // (Retry / Back / Sync now), the red header dot, and the splash reveal.
  // Cleared on session:started for this chat (success) and on Retry.
  const [sessionFailed, setSessionFailed] = useState<{
    error: string;
    ingestionHint: boolean;
  } | null>(null);

  // Track the canonical interactionId — starts as temp UUIDv7 from route params,
  // updated to the server-assigned canonical ID when INIT_ENTITY response arrives.
  // Using a ref (not state) avoids re-render cascades and stale closure issues
  // in event listeners that need the current ID at callback time.
  const currentInteractionIdRef = useRef(routeInteractionId);
  /**
   * Live context session map. Mirrored into a ref so the re-arm callbacks stay
   * referentially stable: a new identity on every session update would re-run
   * the focus effect and re-arm needlessly (same pattern as the context's own
   * `activeSessionsRef`).
   */
  const activeSessionsRef = useRef(activeSessions);
  activeSessionsRef.current = activeSessions;
  /**
   * True while this screen's own INIT is in flight — focus/foreground must not
   * race the mount effect into a second INIT.
   */
  const sessionInitInFlightRef = useRef(false);
  /**
   * Toast + translation refs. Both are used by the INIT path, but their
   * identities are not guaranteed stable (a context provider re-create or a
   * test double would change them), which would change `initializeSession` and
   * re-fire the init effect on every render — one INIT per render.
   */
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const tRef = useRef(t);
  tRef.current = t;
  /**
   * False once this screen unmounts. Used by the session init/re-arm toast so a
   * slow load that lands after the user left cannot pop a toast over the next
   * screen.
   */
  const screenMountedRef = useRef(true);
  useEffect(() => {
    screenMountedRef.current = true;
    return () => {
      screenMountedRef.current = false;
    };
  }, []);

  // Call-mode auto-play: a new partner utterance is loaded through the same
  // speaker-role path a bubble tap uses, one at a time, in arrival order.
  useEffect(() => {
    const player = new CallModeAutoPlayer({
      fetchAudio: async message => {
        try {
          return await fetchMessageAudioBase64(message);
        } catch (error) {
          log.warn(`Call-mode auto-play audio fetch failed for ${message.id}:`, error);
          return null;
        }
      },
      isMessageLoaded: messageId => AudioPlayer.isMessageLoaded(messageId),
      loadAudio: (message, bytes) => loadMessageAudioForPlayback(message, bytes, false),
      resume: () => AudioPlayer.resume(),
      stop: cause => AudioPlayer.stopSessionAudio(cause),
      subscribePlayback: listener => AudioPlayer.subscribePlayback(listener),
      onActiveMessageChange: messageId => {
        if (screenMountedRef.current) setActivePlaybackMessageId(messageId);
      },
      onHeldMessageIdsChange: messageIds => {
        // Keep the launch-local knowledge even if this screen is unmounting
        // (chat list preview/unread must not surface the held reply either).
        rememberHeldPlaybackIds(messageIds);
        if (screenMountedRef.current) {
          setAutoHeldPlaybackMessageIds(new Set(messageIds));
        }
      },
      onMessageHeld: message => {
        const interactionId = currentInteractionIdRef.current;
        const speakerId = message.sender_entity_id || chatEntityId || '';
        if (!interactionId || !speakerId) return;
        const service = EntitySessionService as any;
        if (typeof service.sendPlaybackSignal !== 'function') return;
        void Promise.resolve(
          service.sendPlaybackSignal(interactionId, speakerId, 'interrupted', {
            messageId: message.id,
            state: 'held',
            playedMs: 0,
          }),
        )
          .then(() => markPlaybackReported(message.id))
          .catch(error => log.warn('Failed to send held playback signal:', error));
      },
      onError: (error, message) =>
        log.warn(
          `Call-mode auto-play failed${message ? ` for ${message.id}` : ''}:`,
          error,
        ),
    });
    autoPlayerRef.current = player;
    return () => {
      autoPlayerRef.current = null;
      player.dispose();
    };
  }, []);

  // Call mode reply-mode switch: entering switches the live session to instant
  // without writing the stored preference; leaving reads the stored preference
  // through the repository read and restores the live session (best-effort).
  useEffect(() => {
    const entering = avatarMode === 'fullscreen';
    const wasActive = callModeActiveRef.current;
    if (entering === wasActive) return;
    callModeActiveRef.current = entering;
    const generation = ++callModeRestoreGenRef.current;
    const interactionId = currentInteractionIdRef.current;

    if (entering) {
      void enterCallModeReplyMode(interactionId).catch(error =>
        log.warn('Call-mode enter reply-mode switch failed:', error),
      );
    } else {
      const key = participantKey || routeParticipantKey || '';
      void leaveCallModeReplyMode(interactionId, key, ownEntityId, {
        shouldApply: () =>
          callModeRestoreGenRef.current === generation && !callModeActiveRef.current,
      }).catch(error => log.warn('Call-mode leave reply-mode restore failed:', error));
    }
  }, [avatarMode, participantKey, routeParticipantKey, ownEntityId]);

  // Enable/disable auto-play with call mode; leaving drops the queue and stops
  // playback so a tap remains the only playback path outside it.
  useEffect(() => {
    const wasFullscreen = previousAvatarModeRef.current === 'fullscreen';
    previousAvatarModeRef.current = avatarMode;
    const player = autoPlayerRef.current;
    if (avatarMode !== 'fullscreen') {
      callModeAutoPlayArmedRef.current = false;
      autoPlaySeenIdsRef.current = new Set();
      setActivePlaybackMessageId(null);
      setAutoHeldPlaybackMessageIds(new Set());
      // Leaving call mode (the HUD hang-up or any mode exit) stops a voice
      // reply that is still playing with the hang-up cause on the FIRST stop:
      // the auto-player's disable path stops its active track with `hangup`
      // before the fallback session stop below. Both carry the same cause so
      // a competing later stop can never yield a causeless cut.
      player?.setEnabled(false, 'hangup');
      if (wasFullscreen && typeof AudioPlayer.stopSessionAudio === 'function') {
        void Promise.resolve(AudioPlayer.stopSessionAudio('hangup')).catch(error =>
          log.warn('Call-mode leave audio stop failed:', error),
        );
      }
    } else {
      player?.setEnabled(true);
    }
  }, [avatarMode]);

  // Tell the session service when this chat is in call mode: its engine
  // recording indicator must not be forwarded as the stage's thinking channel
  // while the open microphone is listening.
  useEffect(() => {
    const active = avatarMode === 'fullscreen';
    if (!avatarEntityId) return undefined;
    (EntitySessionService as any).setCallModeActive?.(avatarEntityId, active);
    if (active) setIsRecording(false);
    return () => {
      (EntitySessionService as any).setCallModeActive?.(avatarEntityId, false);
    };
  }, [avatarMode, avatarEntityId]);

  // External audio interruptions (realtime-stage 2-6): subscribe before
  // entering the native session so an immediate focus loss is not missed.
  // On began: cut the playing reply at its position with cause `interruption`
  // through the 2-5 path, pause the open microphone without ending the stream,
  // and hold replies (the auto-player stays in its suppressed state). On
  // ended: resume the microphone, re-assert the route, leave held replies held
  // (nothing plays by itself), and send CALL_INTERRUPTED once on the speaker's
  // connection with the elapsed interruption duration and cause.
  useEffect(() => {
    if (avatarMode !== 'fullscreen') return undefined;
    let subscribed = true;
    let interruptedAt: number | null = null;
    const unsubscribe = subscribeCallAudioInterrupted(event => {
      if (!subscribed) return;
      if (event.phase === 'began') {
        if (interruptedAt !== null) return;
        interruptedAt = Date.now();
        // Stop any next queued reply from draining after the cut; held replies
        // stay in the held set (no short-transition release, no disable).
        autoPlayerRef.current?.suspendForInterruption();
        if (typeof AudioPlayer.stopSessionAudio === 'function') {
          void Promise.resolve(AudioPlayer.stopSessionAudio('interruption')).catch(error =>
            log.warn('Call-mode interruption audio stop failed:', error),
          );
        }
        const controller = callMicControllerRef.current;
        if (controller) {
          void controller.pauseForInterruption().catch(error =>
            log.warn('Call-mode microphone pause failed:', error),
          );
        }
        return;
      }

      if (interruptedAt === null) return;
      const durationMs = Math.max(0, Date.now() - interruptedAt);
      interruptedAt = null;
      const controller = callMicControllerRef.current;
      if (controller) {
        void controller.resumeFromInterruption().catch(error =>
          log.warn('Call-mode microphone resume failed:', error),
        );
      }
      void reassertCallAudioRoute().catch(error =>
        log.warn('Call-mode route re-assert failed:', error),
      );
      // Nothing plays by itself: lift the interruption suspension without
      // releasing held replies or draining the auto-play queue.
      autoPlayerRef.current?.resumeAfterInterruption();
      const interactionId = currentInteractionIdRef.current;
      const speakerId = chatEntityIdRef.current || avatarEntityId || '';
      const service = EntitySessionService as any;
      if (
        interactionId &&
        speakerId &&
        typeof service.sendCallInterrupted === 'function'
      ) {
        void Promise.resolve(
          service.sendCallInterrupted(interactionId, speakerId, {
            durationMs,
            cause: event.cause,
          }),
        ).catch(error => log.warn('Failed to send CALL_INTERRUPTED:', error));
      }
    });
    return () => {
      subscribed = false;
      unsubscribe();
    };
  }, [avatarMode, avatarEntityId]);

  // Call-mode audio session (realtime-stage 2-1b): enter on fullscreen and
  // leave on exit/unmount. Android sets MODE_IN_COMMUNICATION + pins the
  // communication device and switches the recorder source to
  // VOICE_COMMUNICATION; iOS re-asserts playAndRecord/defaultToSpeaker/
  // allowBluetooth. Leaving restores the saved mode/source and clears route.
  useEffect(() => {
    if (avatarMode !== 'fullscreen') return undefined;
    const bluetoothRationale = {
      title: tRef.current('callBluetoothPermissionTitle'),
      message: tRef.current('callBluetoothPermissionMessage'),
      buttonPositive: tRef.current('callBluetoothPermissionAllow'),
    };
    void enterCallAudioSession({ bluetoothRationale }).catch(error =>
      log.warn('Call-mode audio session enter failed:', error),
    );
    return () => {
      void leaveCallAudioSession().catch(error =>
        log.warn('Call-mode audio session leave failed:', error),
      );
    };
  }, [avatarMode]);

  // Queue only NEW partner audible messages that arrive while call mode is open.
  // On entering call mode (or while the initial window is still loading) the
  // current rows are marked as history and never replayed. Order is array order.
  useEffect(() => {
    if (avatarMode !== 'fullscreen') return;
    const player = autoPlayerRef.current;
    if (!player) return;

    if (!callModeAutoPlayArmedRef.current) {
      if (loading) return;
      autoPlaySeenIdsRef.current = new Set(messages.map(message => message.id));
      callModeAutoPlayArmedRef.current = true;
      return;
    }

    const seen = autoPlaySeenIdsRef.current;
    for (const message of messages) {
      if (seen.has(message.id)) continue;
      if (message.sender_entity_id === ownEntityId || message.deleted_at) {
        seen.add(message.id);
        continue;
      }
      if (!indicatesAudio(message)) continue;
      seen.add(message.id);
      player.enqueue(message as any);
    }
  }, [avatarMode, messages, loading, ownEntityId]);

  // Playback signals to the engine + the active playback message for the
  // transcript sheet (auto-play and taps both flow through AudioPlayer events).
  useEffect(() => {
    if (typeof AudioPlayer.subscribePlayback !== 'function') return;
    const reporter = createPlaybackSignalReporter({
      send: async (signal, event) => {
        const interactionId = currentInteractionIdRef.current;
        const speakerId = event.entityId || chatEntityIdRef.current || '';
        if (!interactionId || !speakerId || !event.messageId) return;
        const service = EntitySessionService as any;
        if (typeof service.sendPlaybackSignal !== 'function') return;
        if (signal === 'started' && event.messageId) {
          await markPlaybackStarted(event.messageId);
        }
        return service.sendPlaybackSignal(interactionId, speakerId, signal, {
          messageId: event.messageId,
          durationSeconds: event.durationSeconds,
        });
      },
      sendCut: async payload => {
        const interactionId = currentInteractionIdRef.current;
        if (!interactionId || !payload.message_id || !payload.entity_id) return;
        const service = EntitySessionService as any;
        if (typeof service.sendPlaybackSignal !== 'function') return;
        await service.sendPlaybackSignal(interactionId, payload.entity_id, 'interrupted', {
          messageId: payload.message_id,
          state: 'cut',
          playedMs: payload.played_ms,
          ...(payload.cause ? { cause: payload.cause } : {}),
        });
        await markPlaybackReported(payload.message_id);
      },
      getParticipantId: () => ownEntityIdRef.current,
      getPositionSeconds: async () => {
        const audio = AudioPlayer as any;
        try {
          if (typeof audio.getPosition === 'function') {
            const position = await audio.getPosition();
            if (typeof position === 'number' && Number.isFinite(position)) return position;
          }
          if (typeof audio.getProgress === 'function') {
            const progress = await audio.getProgress();
            const position = progress?.position;
            if (typeof position === 'number' && Number.isFinite(position)) return position;
          }
        } catch {
          // fall through to 0
        }
        return 0;
      },
      onError: error => log.warn('Failed to send playback signal:', error),
    });
    const unsubscribe = AudioPlayer.subscribePlayback(event => {
      reporter.handle(event);
      if (event.kind !== 'state' || !event.messageId) return;
      if (event.playing && event.drivesAvatar) {
        setActivePlaybackMessageId(event.messageId);
      } else if (
        !event.playing &&
        (event.reason === 'ended' ||
          event.reason === 'stopped' ||
          event.reason === 'error' ||
          event.reason === 'paused')
      ) {
        setActivePlaybackMessageId(prev => (prev === event.messageId ? null : prev));
      }
    });
    return () => {
      // Leaving the chat while a voice message plays stops it (2-5). Keep the
      // listener attached until the stopped event has been reported so the
      // cut signal still goes out before the session tears down.
      let stopPromise: Promise<void> | null = null;
      try {
        if (typeof AudioPlayer.stopSessionAudio === 'function') {
          const result = AudioPlayer.stopSessionAudio('left');
          if (result && typeof (result as Promise<void>).then === 'function') {
            stopPromise = result as Promise<void>;
          }
        }
      } catch (error) {
        log.warn('Failed to stop session audio on leave:', error);
      }
      const finish = () => {
        unsubscribe();
        reporter.reset();
      };
      if (stopPromise) {
        void stopPromise
          .catch(error => log.warn('Session audio stop on leave failed:', error))
          .finally(finish);
      } else {
        finish();
      }
    };
  }, []);

  // HARD GATE — marketplace preview lock (viewable free, chat locked until
  // acquired; own library never locked): once set, this chat is a locked
  // marketplace conversation — the session must never start and any open is
  // reverted. Guards the async race between the header-resolution lock check
  // and session initialization.
  const chatLockedRef = useRef(false);

  const flatListRef = useRef<FlatList<any>>(null);
  const isInitialScrollDone = useRef(false);
  const isArmRevealScheduled = useRef(false);
  const isNearBottom = useRef(true);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [isReadyToShow, setIsReadyToShow] = useState(false);
  const isReadyToShowRef = useRef(false);
  const pendingOwnMessageScroll = useRef(false);
  // While this is non-zero (timestamp of the scheduled settle check), the list
  // keeps re-pinning to the bottom on every onContentSizeChange. This absorbs
  // async content growth (images loading, rows rendering in batches) that would
  // otherwise leave the viewport stranded partway up the conversation, so we
  // only stop re-pinning once everything has settled.
  const settleUntilRef = useRef(0);
  const loadedMessagesRef = useRef<ConversationMessage[]>([]);
  const [showDivider, setShowDivider] = useState(true);
  const [menuVisible, setMenuVisible] = useState(false);
  const [personaSwitcherVisible, setPersonaSwitcherVisible] = useState(false);
  const [isGroupChat, setIsGroupChat] = useState(false);
  const [headerName, setHeaderName] = useState<string>('Chat');

  // ── Keyboard — keep the last messages visible & scrollable above the IME ──
  // The input bar lifts itself above the keyboard (ChatInputBar translateY) by
  // the same shared height, so the message list must move with it. Translating
  // the list (instead of shrinking it) keeps the full scroll range and keeps its
  // bottom aligned with the input bar top.
  const keyboardHeight = useKeyboardHeight();
  // True while the soft keyboard is up. Used to re-scroll after the keyboard
  // padding applies so a just-sent message is never left behind the keyboard.
  const keyboardVisibleRef = useRef(false);
  // The first run reports height 0 for a hidden keyboard — don't scroll on mount
  // (initial positioning is owned by the message-load effects).
  const keyboardEffectMountedRef = useRef(false);
  useEffect(() => {
    if (!keyboardEffectMountedRef.current) {
      keyboardEffectMountedRef.current = true;
      return;
    }
    keyboardVisibleRef.current = keyboardHeight > 0;
    // Reveal the latest message above the keyboard (show) / return to the true
    // bottom (hide).
    scheduleRaf(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    });
  }, [keyboardHeight, scheduleRaf]);

  // Derive participantKey if not provided (for group chats or new)
  useEffect(() => {
    if (!participantKey && participantIds.length > 0) {
      const scope = deriveScopeFromParticipants(participantIds);
      const key = deriveParticipantKey(participantIds, ownEntityId, scope);
      if (key) {
        setParticipantKey(key);
      }
    }
  }, [participantKey, participantIds, ownEntityId]);

  // Derive isGroupChat from participantIds
  useEffect(() => {
    if (participantIds.length > 2) {
      setIsGroupChat(true);
    }
  }, [participantIds]);

  // Resolve header display name and avatar per D-11
  useEffect(() => {
    const resolveHeaderName = async () => {
      // Set name from routeEntityName if provided, then CONTINUE to load avatar
      if (routeEntityName) {
        setHeaderName(routeEntityName);
        setPartnerName(routeEntityName);
        // Fall through to avatar loading below
      }

      // Reset partner profile linkage each resolution pass; it is only set
      // for a private chat with an AI character (not group chats).
      setPartnerProfileId(null);

      if (isGroupChat) {
        // Group chat: show participant names inline per D-11
        const otherIds = participantIds.filter(id => id !== ownEntityId);
        const allEntities = await getAllEntities();
        const entityMap = new Map(allEntities.map(e => [e.id, e]));
        const names: string[] = [];

        for (const pid of otherIds) {
          const entity = entityMap.get(pid);
          if (entity?.character_profile_id) {
            const profile = await getCharacterProfile(entity.character_profile_id);
            if (profile) {
              names.push(profile.name);
              continue;
            }
          }
          names.push(pid);
        }

        const displayName = names.join(', ');
        if (!routeEntityName) {
          setHeaderName(displayName);
          setPartnerName(displayName);
        }

        // Set avatar from first participant
        if (otherIds.length > 0) {
          const firstEntity = entityMap.get(otherIds[0]);
          if (firstEntity?.character_profile_id) {
            const image = await getPrimaryImage(firstEntity.character_profile_id);
            if (image) {
              setPartnerAvatar(imageToDataURL(image));
            }
          }
        }
      } else {
        // Private chat: load partner info
        const otherIds = participantIds.filter(id => id !== ownEntityId);
        const partnerEntityId = otherIds[0] || '';
        if (!routeEntityName) {
          setPartnerName(partnerEntityId);
        }

        const allEntities = await getAllEntities();
        const entity = allEntities.find(e => e.id === partnerEntityId);
        // D21-8: the entity alias is the final display-name fallback — the
        // persona naming convention carries the human name in `alias` (D56),
        // so a profile-less partner must never surface the bare id or the
        // 'Chat' placeholder when an alias exists.
        const partnerAlias = entity?.alias ?? null;
        if (entity?.character_profile_id) {
          // HARD GATE — marketplace preview lock (viewable free, chat locked
          // until acquired; own library never locked): if the partner is a
          // marketplace-listed AI the local user has not acquired (and does
          // not own), this chat must never open — navigate back immediately
          // and stop the session before any message can be sent or received.
          // Defense in depth: the central openCharacterChat gate normally
          // prevents reaching this screen, but direct navigation (chat list,
          // bubbles, deep links) still hits this path.
          try {
            if (await isChatLocked(entity.character_profile_id)) {
              log.warn(
                `Chat locked for marketplace profile ${entity.character_profile_id} — closing chat.`,
              );
              // Never let a session start for this chat, stop any session the
              // context may have started, then leave.
              chatLockedRef.current = true;
              stopInteractionSession(routeInteractionId).catch(() => {});
              navigation.goBack();
              return;
            }
          } catch (lockErr) {
            log.warn('Failed to check chat lock, allowing:', lockErr);
          }

          // Link the header to the partner's AI profile (tap avatar/name →
          // AIProfile). Skip in group chats — there is no single profile to open.
          setPartnerProfileId(entity.character_profile_id);
          const profile = await getCharacterProfile(entity.character_profile_id);
          if (profile) {
            // Partner profile — drives authored alternate-greeting swipes and
            // {{char}} macro resolution (nickname || name) for the greeting.
            setPartnerProfile(profile);
            if (!routeEntityName) {
              // D21-8: the header/label chain gains the alias fallback —
              // nickname || profile name || alias (previously neither the
              // nickname nor the alias ever reached headerName).
              const resolvedName =
                profile.nickname?.trim() ||
                profile.name ||
                partnerAlias ||
                partnerEntityId;
              setPartnerName(resolvedName);
              setHeaderName(resolvedName);
            }
          } else if (!routeEntityName && partnerAlias) {
            // D21-8: linked profile missing — the alias still carries a name.
            setPartnerName(partnerAlias);
            setHeaderName(partnerAlias);
          }
          const image = await getPrimaryImage(entity.character_profile_id);
          if (image) {
            setPartnerAvatar(imageToDataURL(image));
          }
        } else if (!routeEntityName && partnerAlias) {
          // D21-8: profile-less partner (e.g. a persona entity) — the alias
          // carries the visible name for BOTH headerName and charName.
          setPartnerName(partnerAlias);
          setHeaderName(partnerAlias);
        }

        // Own entity's display name — {{user}} macro substitution in greetings.
        const own = allEntities.find(e => e.id === ownEntityId);
        if (own?.alias) {
          setOwnEntityName(own.alias);
        }
      }
    };

    resolveHeaderName();
  }, [ownEntityId, participantIds, isGroupChat, routeEntityName]);

  // Load messages and last-read timestamp
  const loadMessagesAndTimestamp = useCallback(async () => {
    try {
      if (!participantKey) {
        return;
      }

      // UX-4-A: a refetch is an authoritative re-read — any stale "typing…"
      // indicator from before a background/resume must not survive it.
      setIsTyping(false);
      const existingMessages = await getRecentConversationMessages(
        ownEntityId,
        participantKey,
        MESSAGES_PAGE_SIZE,
      );
      setMessages(existingMessages);
      loadedMessagesRef.current = existingMessages;

      // Detect stuck transcriptions (messages with audio but no text that aren't actively transcribing).
      // Engine parity: timeline payloads are metadata-only — presence is
      // signaled by the mime column / message_type, not by inline bytes.
      const stuckTranscriptions = existingMessages
        .filter(
          msg =>
            indicatesAudio(msg) &&
            (!msg.content || msg.content.trim().length === 0) &&
            msg.sender_entity_id === ownEntityId,
        )
        .map(msg => msg.id);

      if (stuckTranscriptions.length > 0) {
        log.info(
          `Found ${stuckTranscriptions.length} stuck transcriptions on load`,
        );
        setFailedTranscriptions(new Set(stuckTranscriptions));
      }

      // Fallback: if session:started fired before this screen mounted, read
      // has_first_mes straight from the live session (primary path is the
      // session:started listener below).
      const liveSession = EntitySessionService.getInteractionSession(
        currentInteractionIdRef.current,
      );
      if (liveSession?.hasFirstMes !== undefined) {
        setHasFirstMes(liveSession.hasFirstMes);
      }
    } catch (error) {
      log.error('Failed to load messages:', error);
    }
  }, [routeInteractionId, participantKey, ownEntityId]);

  // Load disabled state (the partner ENTITY flag, Q8) + register the
  // conversation as open (so incoming messages don't bump the unread counter
  // while this chat is on screen).
  useEffect(() => {
    let mounted = true;
    const loadDisabled = async () => {
      try {
        if (participantKey) {
          const partnerEntityId = participantIds.find(id => id !== ownEntityId);
          if (partnerEntityId) {
            const partner = await getEntity(partnerEntityId);
            if (mounted) setIsDisabled(partner?.is_disabled === 1);
            // Store-variant lock (no-op / false in the full variant).
            const locked = await isEntityLocked(partnerEntityId);
            if (mounted) setIsLocked(locked);
          }
        }
      } catch (error) {
        log.error('Failed to load disabled state:', error);
      } finally {
        // Always mark the flag as read (even on error) so the init effect is
        // never blocked waiting on this load — on error we fall back to the
        // safe default (not disabled) and let the engine guard downstream.
        if (mounted) setDisabledLoaded(true);
      }
    };
    loadDisabled();
    if (participantKey) {
      EntitySessionService.registerOpenConversation(participantKey);
    }
    return () => {
      mounted = false;
      if (participantKey) {
        EntitySessionService.unregisterOpenConversation(participantKey);
      }
    };
  }, [participantKey, participantIds, ownEntityId]);

  // Chat background (entity-scoped). Reloaded on focus so returning from the
  // picker (or the AI profile image viewer) shows the new image immediately.
  // A dangling profile/file ref self-heals to "no background" on read.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      if (!chatEntityId) {
        setChatBackground(null);
        return undefined;
      }
      ChatBackgroundService.loadChatBackground(chatEntityId)
        .then(resolved => {
          if (cancelled) return;
          setChatBackground({
            source: resolved.source,
            dim: resolved.dim,
            transparency: resolved.transparency,
          });
        })
        .catch(err => {
          if (!cancelled) log.warn('Failed to load chat background:', err);
        });
      return () => {
        cancelled = true;
      };
    }, [chatEntityId]),
  );

  // Load messages and last-read timestamp on mount
  useEffect(() => {
    const init = async () => {
      setLoading(true);
      await loadMessagesAndTimestamp();
      setLoading(false);
    };
    init();
  }, [loadMessagesAndTimestamp]);

  // Pull-to-refresh handler
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadMessagesAndTimestamp();
    setRefreshing(false);
  }, [loadMessagesAndTimestamp]);

  // Keep stable refs in sync with state
  useEffect(() => {
    loadedMessagesRef.current = messages;
  }, [messages]);

  // Sync/read ingestion path (2-2c): messages arriving from this version on
  // are marked tracked when they are stored. Older rows are skipped inside the
  // store by the persisted baseline.
  useEffect(() => {
    if (messages.length === 0) return;
    void observeStoredMessages(messages);
  }, [messages]);

  // D359: re-filter the visible lists when a local started marker fires so a
  // released held reply appears immediately, before the engine clears the row.
  useEffect(() => {
    return subscribePlaybackStarted(() => {
      setPlaybackTrackingRevision(prev => prev + 1);
    });
  }, []);

  // Unheard-reply trigger (2-2c): before the user's next message of this
  // interaction goes out, report tracked audible replies of hers that were
  // never started and never reported. The signals are awaited before the send.
  const reportUnheardBeforeSend = useCallback(async () => {
    const interactionId = currentInteractionIdRef.current;
    const service = EntitySessionService as any;
    if (!interactionId || typeof service.sendPlaybackSignal !== 'function') return;
    await reportUnheardRepliesBeforeSend({
      messages: loadedMessagesRef.current,
      ownEntityId,
      interactionId,
      sendSignal: (iid, entityId, signal, info) =>
        service.sendPlaybackSignal(iid, entityId, signal, info),
      onError: (error, message) =>
        log.warn(`Failed to report unheard reply ${message.id}:`, error),
    });
  }, [ownEntityId]);

  // Track canonical interactionId — temp UUIDv7 is replaced by server's canonical
  // ID when INIT_ENTITY response arrives. This listener updates the ref so all
  // service calls and event comparisons use the correct ID.
  useEffect(() => {
    const handleSessionStarted = (interactionId: string, session: InteractionSession) => {
      if (session.ownEntityId === ownEntityId) {
        const screenParticipants = [...participantIds].sort().join('+');
        const sessionParticipants = [...session.participantIds].sort().join('+');
        if (screenParticipants === sessionParticipants) {
          if (interactionId !== currentInteractionIdRef.current) {
            log.info(`InteractionId updated from ${currentInteractionIdRef.current} to canonical ${interactionId}`);
            currentInteractionIdRef.current = interactionId;
          }
          // Render-only greeting support (§1-10): surface has_first_mes so the
          // screen can branch synchronously (GreetingBubble vs EmptyChatCTA).
          if (session.hasFirstMes !== undefined) {
            setHasFirstMes(session.hasFirstMes);
            // `true` = the engine just auto-delivered this card's `first_mes`
            // for a NEW interaction — the moment the authored-opening picker is
            // offered (it opens once, only for this interaction).
            greetingAutoDeliveredRef.current =
              session.hasFirstMes === true ? interactionId : null;
          }
          // 4-3 (D36): the session started — clear any terminal-failure state
          // (a retry succeeded; the error card must make way for the chat).
          setSessionFailed(null);
          // UX-4-A: on session (re-)start (fresh INIT or resume) re-read the
          // message window — a reply generated while backgrounded is already
          // an engine-authored row with no live event to chase.
          setIsTyping(false);
          if (callModeActiveRef.current) {
            // A session started/restarted while call mode is open: switch its
            // live copy to instant without touching the stored preference.
            void enterCallModeReplyMode(interactionId).catch(error =>
              log.warn('Call-mode session-start reply-mode switch failed:', error),
            );
          }
          void loadMessagesAndTimestamp();
        }
      }
    };

    EntitySessionService.on('session:started', handleSessionStarted);
    return () => {
      EntitySessionService.off('session:started', handleSessionStarted);
    };
  }, [ownEntityId, participantIds, loadMessagesAndTimestamp]);

  // Session lifecycle – stop session only when the screen unmounts
  useEffect(() => {
    return () => {
      log.info(`Screen unmounting – stopping session for ${currentInteractionIdRef.current}`);
      stopInteractionSession(currentInteractionIdRef.current);
      // 4-3 bounded retention (review 4): also clear any FLAGGED (failed)
      // session entry for this participant set. Its key is a service-temp
      // interactionId the ref above never saw (the temp→canonical swap only
      // happens on INIT SUCCESS), so the plain stop-by-id never matched it.
      clearFailedSession(ownEntityId, participantIds);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeInteractionId]);

  // ── Session init / re-arm ──────────────────────────────────────────────

  // GATE (shouldInitializeEntitySession, Q8 / review): never send INIT for a
  // locked marketplace conversation, while disconnected/un-ready, before the
  // partner's disabled flag has loaded, or for a DISABLED partner — the engine
  // would reject with ErrEntityDisabled and the user would see an error toast.
  // Silent skip (debug log, no toast); re-inits when the flag loads or when the
  // user re-enables from the chat menu.
  const canInitializeSession = useCallback(
    () =>
      shouldInitializeEntitySession({
        chatLocked: chatLockedRef.current,
        isConnected,
        participantKey,
        disabledLoaded,
        isDisabled,
        locked: isLocked,
      }),
    [isConnected, participantKey, disabledLoaded, isDisabled, isLocked],
  );

  /** The ONE INIT path: the mount effect and every re-arm call this. */
  const initializeSession = useCallback(async () => {
    sessionInitInFlightRef.current = true;
    try {
      log.info(`Initializing interaction session for ${routeInteractionId}...`);
      // Reply mode is read fresh from the SYNCED settings column on every
      // session init so the mode is not lost between navigations. Uses
      // participantKey (stable). 4-4: supersedes ChatPreferencesService; the
      // one-time legacy AsyncStorage migration runs inside getReplyMode.
      const savedMode = await getReplyMode(participantKey);
      const mode = savedMode || 'realistic';
      await startInteractionSession(ownEntityId, participantIds, mode);
    } catch (error: any) {
      log.error('Failed to initialize entity session:', error);

      if (!screenMountedRef.current) return;

      const errorMessage = error?.message || 'Unknown error';
      showToastRef.current(`${tRef.current('common:error')}: ${errorMessage}`);
    } finally {
      sessionInitInFlightRef.current = false;
    }
  }, [
    ownEntityId,
    participantIds,
    participantKey,
    routeInteractionId,
    startInteractionSession,
  ]);

  /**
   * Ref-routed INIT handle for the effects below. Same failure mode — and the
   * same remedy — as showToastRef/tRef above: `initializeSession` is a
   * useCallback, and any dep of it that changes identity (a context provider
   * handing out fresh closures, a test double, `participantIds` being re-derived)
   * rebuilds it. Listing it in an effect's dependency array then re-runs that
   * effect on every render — the 3 Hz loop from the owner-device trace
   * (2026-10-21): "Initializing interaction session for <id>…" → context
   * "Starting interaction session…" → service "Reusing existing interaction
   * session…", forever, while the screen stayed mounted (stacked screens too).
   * The effects therefore depend only on the gate STATE that decides when an
   * INIT may happen, and read the latest callback through this ref.
   */
  const initializeSessionRef = useRef(initializeSession);
  initializeSessionRef.current = initializeSession;

  /**
   * True when a session for THIS own entity + participant set already exists —
   * CONNECTING included. Such a session must not be restarted: the service
   * would reuse it anyway, and skipping avoids a pointless INIT round-trip and
   * guarantees a partial session is never torn down. FAILED entries are
   * terminal, so they do not count (a retry still creates a fresh session).
   */
  const hasLiveSessionForParticipantSet = useCallback((): boolean => {
    const targetKey = [...participantIds].sort().join('+');
    for (const session of activeSessionsRef.current.values()) {
      if (session.failed) continue;
      if (session.ownEntityId !== ownEntityId) continue;
      if ([...session.participantIds].sort().join('+') !== targetKey) continue;
      return true;
    }
    return false;
  }, [ownEntityId, participantIds]);

  /**
   * Re-arm the session after a deliberate teardown.
   *
   * EntitySessionService closes every session on whole-app ON_STOP while the
   * sync connection is deliberately kept up (D1-5 always-connected), so
   * `isConnected` never changes and the init effect never re-ran: the open chat
   * stayed dead until a full unmount/remount (owner device, 2026-10-21).
   * Teardown-on-leave/unmount is unchanged and still intentional.
   *
   * Calls the INIT through initializeSessionRef so this callback (and the two
   * effects wired to it: focus + AppLifecycle) keeps a stable identity — the
   * other half of the same owner-device loop.
   */
  const rearmSessionIfNeeded = useCallback(() => {
    if (sessionInitInFlightRef.current) return;
    if (!canInitializeSession()) return;
    if (hasLiveSessionForParticipantSet()) return;
    initializeSessionRef.current();
  }, [canInitializeSession, hasLiveSessionForParticipantSet]);

  // Session initialization – (re)start when sync/partner state changes.
  //
  // Guarded EXACTLY like the re-arm path above (owner device, 2026-10-21). This
  // effect used to call initializeSession() unconditionally, so every re-run —
  // and it re-ran on every render while the provider's callbacks were unstable —
  // paid a chat-list read (~330 ms) followed by a reused INIT,
  // then stored the identical session under a fresh Map, which restarted the
  // cycle. A live session for this participant set (CONNECTING included) or an
  // INIT already in flight means there is nothing to do. Mount is unaffected:
  // the service tears sessions down on leave/unmount, so the next mount finds
  // nothing live and INITs as before; `canInitializeSession`/`isLocked` changes
  // still re-run this effect and get a fresh INIT when the gate opens.
  useEffect(() => {
    if (!canInitializeSession()) {
      if (isDisabled) {
        log.debug('Skipping session INIT: partner entity is disabled');
      }
      if (isLocked) {
        log.debug('Skipping session INIT: partner entity is locked (store variant)');
      }
      return;
    }
    if (sessionInitInFlightRef.current) return;
    if (hasLiveSessionForParticipantSet()) return;

    initializeSessionRef.current();
  }, [
    canInitializeSession,
    hasLiveSessionForParticipantSet,
    isDisabled,
    isLocked,
    // routeInteractionId is NOT a callback dep any more, but a param change on a
    // re-used screen instance (same mount, new chat) must still re-evaluate the
    // gate exactly as the pre-fix `initializeSession` dep did.
    routeInteractionId,
  ]);

  // Re-arm when the screen becomes interactive again: a back-nav from a pushed
  // screen re-fires focus even though this screen never unmounted.
  useFocusEffect(
    useCallback(() => {
      rearmSessionIfNeeded();
    }, [rearmSessionIfNeeded]),
  );

  /**
   * Re-arm on app FOREGROUND. useFocusEffect does NOT re-fire when the app
   * returns with this screen already focused, and the ON_STOP teardown leaves
   * sync connected (D1-5), so nothing else would bring the chat back (owner
   * device, 2026-10-21). Android emits active/background from androidx
   * ProcessLifecycleOwner; iOS falls back to AppState (active/inactive/
   * background). Only a real foreground re-arms.
   */
  useEffect(() => {
    const subscription = AppLifecycle.addEventListener('change', nextState => {
      const state = nextState as string;
      if (state !== 'active' && state !== 'foreground') return;
      rearmSessionIfNeeded();
      // UX-4-A: the engine authors replies while the app is backgrounded
      // (counterpart POV copy) with no WS event attached. Returning to the
      // foreground must re-read the message window and drop any stuck
      // "typing…" indicator.
      setIsTyping(false);
      void loadMessagesAndTimestamp();
    });
    return () => {
      subscription?.remove?.();
    };
    // loadMessagesAndTimestamp is a stable useCallback keyed on route/participant
    // facts; rearmSessionIfNeeded stays unchanged (its HIGH-impact identity guard).
  }, [rearmSessionIfNeeded, loadMessagesAndTimestamp]);

  // App foreground/background state for the call-mode open microphone: the
  // stream stops on a real background and resumes on foreground when call mode
  // is still open and not muted.
  useEffect(() => {
    const subscription = AppLifecycle.addEventListener('change', nextState => {
      const state = String(nextState);
      setAppInForeground(state === 'active' || state === 'foreground');
    });
    return () => {
      subscription?.remove?.();
    };
  }, []);

  // Listen for new messages and typing indicator
  useEffect(() => {
    const handleNewMessage = (receivedInteractionId: string) => {
      if (receivedInteractionId === currentInteractionIdRef.current) {
        // Do NOT clear the reveal note here: the engine dispatches the reply
        // ENTITY_UTTERANCE and the APPEARANCE_UPDATE flip back-to-back, and
        // the async utterance handler's message:received can land after the
        // note was set for this very turn. The note is cleared when the next
        // user turn starts (send handlers) or by an APPEARANCE_UPDATE without
        // a note.
        // Reload messages from database
        if (participantKey) {
          getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          ).then(setMessages);
        }
      }
    };

    const handleTyping = (
      receivedInteractionId: string,
      senderId: string,
      isTypingActive: boolean,
    ) => {
      if (
        receivedInteractionId === currentInteractionIdRef.current &&
        (senderId !== ownEntityId || senderId === '')
      ) {
        setIsTyping(isTypingActive);
        if (isTypingActive) setIsRecording(false);
      }
    };

    const handleRecording = (
      receivedInteractionId: string,
      senderId: string,
      isRecordingActive: boolean,
    ) => {
      if (
        receivedInteractionId === currentInteractionIdRef.current &&
        (senderId !== ownEntityId || senderId === '')
      ) {
        // Call mode: the engine's recording indicator is the partner's
        // generation state, not the open microphone — never show it as
        // thinking in the call view.
        if (callModeActiveRef.current) return;
        setIsRecording(isRecordingActive);
        if (isRecordingActive) setIsTyping(false);
      }
    };

    // Cleanup indicators when session becomes inactive
    if (!isSessionActive(currentInteractionIdRef.current)) {
      setIsTyping(false);
      setIsRecording(false);
    }

    const handleTranscriptionCompleted = (
      receivedInteractionId: string,
      messageId: string,
      text: string,
    ) => {
      if (receivedInteractionId === currentInteractionIdRef.current) {
        log.info(`Transcription completed for message ${messageId}: "${text}"`);
        setFailedTranscriptions(prev => {
          const newSet = new Set(prev);
          newSet.delete(messageId);
          return newSet;
        });
        if (participantKey) {
          getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          ).then(updatedMessages => {
            pendingOwnMessageScroll.current = true;
            setMessages(updatedMessages);
          });
        }
      }
    };

    const handleTranscriptionFailed = (
      receivedInteractionId: string,
      messageId: string,
    ) => {
      if (receivedInteractionId === currentInteractionIdRef.current) {
        log.warn(`Transcription failed for message ${messageId}`);
        setFailedTranscriptions(prev => new Set(prev).add(messageId));
        if (participantKey) {
          getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          ).then(setMessages);
        }
      }
    };

    const handleIncomingMessageEdit = (receivedInteractionId: string) => {
      if (receivedInteractionId === currentInteractionIdRef.current) {
        if (participantKey) {
          getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          ).then(setMessages);
        }
      }
    };

    const handlePlayHeld = (
      receivedInteractionId: string,
      messageId: string,
      _entityId: string,
    ) => {
      if (receivedInteractionId !== currentInteractionIdRef.current) return;
      if (!messageId || avatarModeRef.current !== 'fullscreen') return;
      autoPlayerRef.current?.playHeld(messageId);
    };

    // UX-4-A: the session was suspended/closed (app background teardown,
    // deliberate stop) — a "typing…" bubble left over from before must not
    // stick on screen.
    const handleSessionStopped = (stoppedInteractionId: string) => {
      if (stoppedInteractionId === currentInteractionIdRef.current) {
        setIsTyping(false);
        setIsRecording(false);
      }
    };

    EntitySessionService.on('message:received', handleNewMessage);
    EntitySessionService.on('message:edited', handleIncomingMessageEdit);
    EntitySessionService.on('playback:play-held', handlePlayHeld);
    EntitySessionService.on('typing:indicator', handleTyping);
    EntitySessionService.on('recording:indicator', handleRecording);
    EntitySessionService.on(
      'transcription:completed',
      handleTranscriptionCompleted,
    );
    EntitySessionService.on('transcription:failed', handleTranscriptionFailed);
    EntitySessionService.on('session:stopped', handleSessionStopped);

    return () => {
      EntitySessionService.off('message:received', handleNewMessage);
      EntitySessionService.off('message:edited', handleIncomingMessageEdit);
      EntitySessionService.off('playback:play-held', handlePlayHeld);
      EntitySessionService.off('typing:indicator', handleTyping);
      EntitySessionService.off('recording:indicator', handleRecording);
      EntitySessionService.off(
        'transcription:completed',
        handleTranscriptionCompleted,
      );
      EntitySessionService.off(
        'transcription:failed',
        handleTranscriptionFailed,
      );
      EntitySessionService.off('session:stopped', handleSessionStopped);
    };
  }, [routeInteractionId, ownEntityId, participantKey, chatEntityId]);

  // D-35 — optimistic pending rows for this interaction. Seed from the service
  // (covers a session started before this screen mounted) and track updates.
  useEffect(() => {
    setPendingMessages(
      EntitySessionService.getPendingMessages(currentInteractionIdRef.current),
    );
    const handlePending = (
      receivedInteractionId: string,
      pending: PendingMessage[],
    ) => {
      if (receivedInteractionId === currentInteractionIdRef.current) {
        setPendingMessages(pending);
      }
    };
    EntitySessionService.on('message:pending', handlePending);
    return () => {
      EntitySessionService.off('message:pending', handlePending);
    };
  }, [routeInteractionId]);

  // D-35 reconciliation — whenever the engine-authored list refreshes, drop
  // pending rows the engine has now authored (matched by type+content+sender+
  // timing, since the engine mints its own id). The service emits
  // `message:pending` with the reduced set, which updates the state above.
  useEffect(() => {
    if (messages.length === 0) return;
    EntitySessionService.reconcilePendingMessages(
      currentInteractionIdRef.current,
      messages,
    );
  }, [messages]);

  // Drop any un-reconciled pending rows when the chat closes (the engine
  // authors the authoritative rows; they reappear on the next open).
  useEffect(() => {
    return () => {
      EntitySessionService.clearPendingMessages(currentInteractionIdRef.current);
    };
  }, []);

  // Listen for session errors
  useEffect(() => {
    const sortedScreenParticipants = [...participantIds].sort().join('+');
    const handleSessionError = (errorInteractionId: string, error: string) => {
      // 4-3 (D36): match this screen's chat by interactionId OR by participant
      // set. A terminal failure never performs the temp→canonical id swap
      // (that only happens on INIT SUCCESS), so the id the service/context
      // emits is usually a service-temp id this screen never saw — the
      // participant-set match is what makes the terminal error actually
      // surface (screen side of the review-4 wiring fix).
      const errorSession =
        EntitySessionService.getInteractionSession(errorInteractionId);
      const matchesThisScreen =
        errorInteractionId === currentInteractionIdRef.current ||
        (!!errorSession &&
          errorSession.ownEntityId === ownEntityId &&
          [...errorSession.participantIds].sort().join('+') ===
            sortedScreenParticipants);

      if (!matchesThisScreen) {
        return;
      }

      log.error(`Session error for ${currentInteractionIdRef.current}:`, error);
      // UX-4-A: a closed/failed session can never complete the pending turn —
      // never leave a stuck "typing…" indicator behind it.
      setIsTyping(false);
      setIsRecording(false);

      // Q8/A3 — a DISABLED AI partner is a terminal state. The engine refuses
      // INIT_ENTITY with `entity_disabled`; the app surfaces the honest
      // disabled-partner toast and jumps to the AI profile (which shows the
      // disabled state + the enable action). Distinct from the generic error
      // path.
      if (error === 'entity_disabled') {
        showToast(t('entityDisabledBody', { name: headerName }));
        if (partnerProfileId) {
          navigation.navigate('AIProfile', { profileId: partnerProfileId });
        }
        return;
      }

      // 4-3 (D36): terminal failure → the inline error card (Retry / Back /
      // and — for the D35 ingestion class — Sync now). The card replaces the
      // legacy free-text toast as the actionable surface for this chat.
      setSessionFailed({
        error,
        ingestionHint: isIngestionSessionError(error),
      });
    };

    EntitySessionService.on('session:error', handleSessionError);

    return () => {
      EntitySessionService.off('session:error', handleSessionError);
    };
  }, [routeInteractionId, partnerProfileId, headerName, navigation, showToast, t, ownEntityId, participantIds]);

  // 4-3 (D36): Retry after a terminal session failure — clears the failure
  // state and re-invokes startInteractionSession (the service purges the
  // flagged entry for this participant set and mints a fresh session; the
  // context re-arms its initialization timer/retry budget).
  const handleSessionRetry = useCallback(async () => {
    log.info(`Retrying session for ${currentInteractionIdRef.current} after terminal failure`);
    hapticLightPress();
    setSessionFailed(null);
    try {
      // Reply mode read fresh from the SYNCED settings column (same as the
      // init effect) — but BEST-EFFORT here: a failed preference read must
      // never block the retry (the session is already down; fall back to the
      // default pacing), matching the service's getSyncedReplyMode fallback.
      let mode = 'realistic';
      try {
        const savedMode = participantKey ? await getReplyMode(participantKey) : null;
        if (savedMode) {
          mode = savedMode;
        }
      } catch (modeError) {
        log.warn('Failed to read reply mode for session retry, using default:', modeError);
      }
      await startInteractionSession(ownEntityId, participantIds, mode);
    } catch (error: any) {
      log.error('Session retry failed:', error);
      showToast(`${t('common:error')}: ${error?.message || 'Unknown error'}`);
    }
  }, [participantKey, ownEntityId, participantIds, startInteractionSession, showToast, t]);

  // 4-3 (D35): ingestion-class failures ("the AI couldn't be found on the
  // engine") — retry the session. Task 3-4: the entity is authored directly on
  // the engine (management API), so there is no sync step to run first.
  const handleSyncAndRetry = useCallback(async () => {
    hapticLightPress();
    await handleSessionRetry();
  }, [handleSessionRetry]);

  // Seed emoji action defaults once the session is live.
  //
  // The key MUST be the OWN entity id, never the interaction id (owner device,
  // 2026-10-21). Two reasons:
  //   1. The engine's `emoji_actions` table is scoped by ENTITY — its FK is
  //      `emoji_actions.entity_id → entities(id)`. Seeding with an interaction
  //      id violated it for every row, so the log filled with "Failed to seed
  //      emoji action defaults: EngineApiError: FOREIGN KEY constraint failed"
  //      and the engine logged the same per action.
  //   2. Picker parity — the inline picker already uses the own entity:
  //      ChatInputBar gets `entityId={ownEntityId}` (chat input bar render
  //      below) and hands it to EmojiPickerInline, which calls
  //      EntityEmojiActionService.getActionsMap(entityId). The action editor
  //      scopes the same way. Seeding the own entity means picker, editor and
  //      message sending all read one set of actions.
  useEffect(() => {
    if (!ownEntityId) return;
    const interactionId = currentInteractionIdRef.current;
    if (!interactionId || !isSessionActive(interactionId)) return;
    EntityEmojiActionService.seedDefaults(ownEntityId).catch(err => {
      log.warn('Failed to seed emoji action defaults:', err);
    });
    // activeSessions stays a dep on purpose: isSessionActive's identity is now
    // stable (see EntitySessionContext), so the connecting → active transition —
    // the moment seeding becomes possible — is only observable through the
    // session map itself.
  }, [routeInteractionId, isSessionActive, activeSessions, ownEntityId]);

  const handleConfirmAndSendMessage = useCallback(
    async (messageId: string, finalText: string) => {
      if (!isSessionActive(currentInteractionIdRef.current)) {
        log.warn('Cannot send message: session not active');
        return;
      }

      try {
        // D-35: the audio lives on the in-memory pending row (the engine has no
        // app-facing message read).
        const pending = EntitySessionService.getPendingMessage(messageId);
        if (!pending || !pending.audio_data) {
          throw new Error('Message not found or has no audio');
        }

        const base64Audio = pending.audio_data;

        // Resolve emoji actions in the text.
        // OWN entity id is the lookup key (engine FK: emoji_actions.entity_id →
        // entities(id); the picker/editor scope by it too). Passing the
        // interaction id here always resolved an EMPTY action map, so emoji → RP
        // substitution and additional_effects silently never fired (owner
        // device, 2026-10-21).
        let sendText = finalText;
        let additionalEffects = null;

        const resolved = await EntityEmojiActionService.resolveMessageActions(
          ownEntityId,
          sendText,
        );

        if (resolved.hasActions) {
          sendText = resolved.substitutedText;
          additionalEffects = resolved.effects;
        }

        // D-35: patch the pending row to the combined shape the engine will
        // author (message_type is engine-authored and NOT patchable via the
        // message PATCH route), so reconciliation matches it on the next read.
        EntitySessionService.patchPendingMessage(messageId, {
          message_type: 'combined',
          content: sendText,
        });

        // Build the combined utterance (audio + text)
        const session = EntitySessionService.getInteractionSession(currentInteractionIdRef.current);
        if (session) {
          const utterance: any = {
            entity_id: session.ownEntityId,
            content: sendText,
            type: 'UTTERANCE_COMBINED',
            audio: base64Audio,
            audio_type: pending.audio_mime_type || 'audio/wav',
            audio_duration: pending.audio_duration || 0,
            message_id: messageId,
          };

          if (additionalEffects) {
            utterance.additional_effects = additionalEffects;
          }

          // 2-2c: mark unheard replies before the voice note goes out.
          await reportUnheardBeforeSend();
          // Send to ALL partner connections (participant-agnostic broadcast)
          await EntitySessionService.sendCombinedMessage(
            currentInteractionIdRef.current,
            utterance,
          );

          log.info(`Message ${messageId} sent for interaction ${routeInteractionId}`);

          if (participantKey) {
            const updatedMessages = await getRecentConversationMessages(
              ownEntityId,
              participantKey,
              MESSAGES_PAGE_SIZE,
            );
            pendingOwnMessageScroll.current = true;
            setMessages(updatedMessages);
          }
        }
      } catch (error: any) {
        log.error('Failed to send message:', error);
        showToast(t('failedToSend', { message: error.message }));
      }
    },
    [routeInteractionId, ownEntityId, participantKey, isSessionActive, reportUnheardBeforeSend],
  );

  // ---------------------------------------------------------------------------
  // Message action sheet (long-press a bubble)
  // ---------------------------------------------------------------------------

  const handleLongPressMessage = useCallback((message: ConversationMessage) => {
    setActionSheetMessage(message);
  }, []);

  const closeActionSheet = useCallback(() => {
    setActionSheetMessage(null);
  }, []);

  const handleReactToMessage = useCallback(
    async (messageId: string, emoji: string) => {
      try {
        // D-35: look the message up from the loaded list — the engine has no
        // id-only message GET route.
        const msg = loadedMessagesRef.current.find(m => m.id === messageId) ?? null;
        if (!msg) return;

        // Parse existing reactions
        let reactions: string[] = [];
        if (msg.reactions_json) {
          try {
            const parsed = JSON.parse(msg.reactions_json);
            if (Array.isArray(parsed)) {
              reactions = parsed.filter((r): r is string => typeof r === 'string');
            }
          } catch {
            reactions = [];
          }
        }

        // Toggle: remove if already present, else add
        const next = reactions.includes(emoji)
          ? reactions.filter(r => r !== emoji)
          : [...reactions, emoji];

        await updateConversationMessage(messageId, {
          reactions_json: JSON.stringify(next),
        });

        if (participantKey) {
          const updatedMessages = await getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          );
          setMessages(updatedMessages);
        }
      } catch (error) {
        log.error('Failed to toggle reaction:', error);
      }
    },
    [ownEntityId, participantKey],
  );

  const handleCopyMessage = useCallback(async (message: ConversationMessage) => {
    if (message.content) {
      await Clipboard.setString(message.content);
      showToast(t('toastCopied'));
    }
  }, [t]);

  const handleForwardMessage = useCallback((message: ConversationMessage) => {
    // Open the forward target picker — all characters the user has chatted with.
    setForwardMessageText(message.content || '');
    setForwardPickerVisible(true);
  }, []);

  const handleForwardSelect = useCallback(
    (target: ForwardTarget) => {
      setForwardPickerVisible(false);
      showToast(t('forwarding'));

      // Send the message directly to the target character's session in the
      // background — no navigation, the user stays on the current chat.
      EntitySessionService.forwardTextMessage(
        ownEntityId,
        target.participantIds,
        forwardMessageText,
      )
        .then(() => {
          showToast(t('toastForwarded'));
        })
        .catch(err => {
          log.error('Failed to forward message:', err);
          showToast(t('toastForwardFailed'));
        });
    },
    [ownEntityId, forwardMessageText, t, showToast],
  );

  const handleTranslateMessage = useCallback(
    async (message: ConversationMessage) => {
      // NOTE: There is no translation backend available yet. We show a
      // friendly confirmation so the action is not a dead button.
      if (!message.content) return;
      showAlert(
        t('translateTitle'),
        t('translateNotAvailable'),
        [{ text: t('common:ok') }],
      );
    },
    [showAlert, t],
  );

  const handleTogglePinMessage = useCallback(
    async (message: ConversationMessage) => {
      try {
        const nextPinned = !message.is_pinned;
        await updateConversationMessage(message.id, { is_pinned: nextPinned });
        // Keep the sheet's label in sync with the live message state.
        setActionSheetMessage(prev =>
          prev && prev.id === message.id ? { ...prev, is_pinned: nextPinned } : prev,
        );
        if (participantKey) {
          const updatedMessages = await getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          );
          setMessages(updatedMessages);
        }
        showToast(nextPinned ? t('toastPinned') : t('toastUnpinned'));
      } catch (error) {
        log.error('Failed to toggle pin:', error);
      }
    },
    [ownEntityId, participantKey],
  );

  // Delete message handler
  const handleDeleteMessage = useCallback(
    async (messageId: string) => {
      showAlert(
        t('deleteMessageTitle'),
        t('deleteMessageBody'),
        [
          { text: t('common:cancel'), style: 'cancel' },
          {
            text: t('common:delete'),
            style: 'destructive',
            onPress: async () => {
              try {
                await deleteConversationMessage(messageId);
                if (participantKey) {
                  const updatedMessages = await getRecentConversationMessages(
                    ownEntityId,
                    participantKey,
                    MESSAGES_PAGE_SIZE,
                  );
                  setMessages(updatedMessages);
                }

                showToast(t('toastMessageDeleted'));
              } catch (error) {
                log.error('Failed to delete message:', error);
              }
            },
          },
        ],
      );
    },
    [ownEntityId, participantKey],
  );

  // Regenerate message handler
  const handleRegenerateMessage = useCallback(
    async (messageId: string) => {
      showAlert(
        t('regenerateTitle'),
        t('regenerateBody'),
        [
          { text: t('common:cancel'), style: 'cancel' },
          {
            text: t('regenerateButton'),
            onPress: async () => {
              try {
                await deleteConversationMessage(messageId);

                const userMessages = messages.filter(
                  m => m.sender_entity_id === ownEntityId,
                );
                if (userMessages.length === 0) {
                  throw new Error('No previous message to regenerate from');
                }

                const lastUserMessage = userMessages[userMessages.length - 1];

                await deleteConversationMessage(lastUserMessage.id);

                await reportUnheardBeforeSend();
                await EntitySessionService.sendTextMessage(
                  currentInteractionIdRef.current,
                  lastUserMessage.content,
                );

                if (participantKey) {
                  const updatedMessages = await getRecentConversationMessages(
                    ownEntityId,
                    participantKey,
                    MESSAGES_PAGE_SIZE,
                  );
                  pendingOwnMessageScroll.current = true;
                  setMessages(updatedMessages);
                }

                showToast(t('toastRegenerating'));
              } catch (error: any) {
                log.error('Failed to regenerate:', error);
                showToast(t('toastFailed', { message: error.message }));
              }
            },
          },
        ],
      );
    },
    [messages, ownEntityId, currentInteractionIdRef, participantKey, reportUnheardBeforeSend],
  );

  // Edit message handler
  const handleEditMessage = useCallback(
    async (messageId: string, newText: string) => {
      showAlert(
        t('editResendTitle'),
        t('editResendBody'),
        [
          { text: t('common:cancel'), style: 'cancel' },
          {
            text: t('edit'),
            onPress: async () => {
              try {
                // Soft-delete the original so only the replacement appears
                await deleteConversationMessage(messageId);

                await reportUnheardBeforeSend();
                await EntitySessionService.sendTextMessage(
                  currentInteractionIdRef.current,
                  newText,
                );

                if (participantKey) {
                  const updatedMessages = await getRecentConversationMessages(
                    ownEntityId,
                    participantKey,
                    MESSAGES_PAGE_SIZE,
                  );
                  setMessages(updatedMessages);
                }

                showToast(t('toastMessageUpdated'));
              } catch (error: any) {
                log.error('Failed to edit message:', error);
                showToast(t('toastFailed', { message: error.message }));
              }
            },
          },
        ],
      );
    },
    [ownEntityId, routeInteractionId, participantKey, reportUnheardBeforeSend],
  );

  const handleRetryTranscription = useCallback(
    async (messageId: string) => {
      try {
        setFailedTranscriptions(prev => {
          const newSet = new Set(prev);
          newSet.delete(messageId);
          return newSet;
        });

        await EntitySessionService.retryTranscription(
          messageId,
          currentInteractionIdRef.current,
        );

        showToast(t('toastRetryingTranscription'));
      } catch (error: any) {
        log.error('Failed to retry transcription:', error);
        setFailedTranscriptions(prev => new Set(prev).add(messageId));
        showToast(t('toastRetryFailed', { message: error.message }));
      }
    },
    [routeInteractionId],
  );

  // ---------------------------------------------------------------------------
  // Message sending — text / audio / images (driven by ChatInputBar)
  // ---------------------------------------------------------------------------

  const handleSendTextMessage = useCallback(
    async (text: string) => {
      if (isDisabled) {
        log.warn('Cannot send message: AI is disabled');
        showToast(t('disabledBanner'));
        return;
      }
      if (!isSessionActive(currentInteractionIdRef.current)) {
        log.warn('Cannot send message: session not active');
        showToast(t('failedToSend', { message: 'Session not active' }));
        return;
      }

      // A new user turn begins: drop any reveal note from the previous turn.
      if (chatEntityId) avatarStageActions.clearEntityRevealNote(chatEntityId);

      try {
        // Resolve emoji actions in the text.
        // OWN entity id — not the interaction id — matching the picker/editor and
        // the engine's entity-scoped emoji_actions FK (see the seed effect above).
        // With the interaction id this always came back empty, so emoji → RP
        // substitution and additional_effects silently never fired.
        let sendText = text;
        let additionalEffects = null;
        const replyId = replyToMessage?.id ?? null;

        const resolved = await EntityEmojiActionService.resolveMessageActions(
          ownEntityId,
          sendText,
        );

        if (resolved.hasActions) {
          sendText = resolved.substitutedText;
          additionalEffects = resolved.effects;
        }

        // 2-2c: mark unheard replies before the text goes out.
        await reportUnheardBeforeSend();
        // Store the reply reference (reply_to_message_id) instead of embedding
        // a text quote — the UI renders a proper "Replying to" header.
        await EntitySessionService.sendTextMessage(
          currentInteractionIdRef.current,
          sendText,
          additionalEffects,
          replyId,
        );

        // Reply context consumed
        if (replyToMessage) {
          setReplyToMessage(null);
        }

        log.info(`Text message sent for interaction ${routeInteractionId}`);
        if (participantKey) {
          const updatedMessages = await getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          );
          pendingOwnMessageScroll.current = true;
          setMessages(updatedMessages);
        }
      } catch (error: any) {
        log.error('Failed to send text message:', error);
        showToast(t('failedToSend', { message: error.message }));
      }
    },
    [
      routeInteractionId,
      ownEntityId,
      participantKey,
      isSessionActive,
      showToast,
      t,
      replyToMessage,
      reportUnheardBeforeSend,
    ],
  );

  const handleSendAudioMessage = useCallback(
    async (audioData: string, mimeType: string, duration: number) => {
      if (isDisabled) {
        log.warn('Cannot send audio: AI is disabled');
        showToast(t('disabledBanner'));
        return;
      }
      if (!isSessionActive(currentInteractionIdRef.current)) {
        log.warn('Cannot send audio: session not active');
        showToast(t('failedToSend', { message: 'Session not active' }));
        return;
      }

      // A new user turn begins: drop any reveal note from the previous turn.
      if (chatEntityId) avatarStageActions.clearEntityRevealNote(chatEntityId);

      try {
        // 2-2c: the user's next turn begins with the voice note; mark unheard
        // replies before the recording enters the send flow.
        await reportUnheardBeforeSend();
        // newAudioMessage stores the message locally and requests transcription.
        // Transcription completes server-side and fires 'transcription:completed'.
        await EntitySessionService.newAudioMessage(
          currentInteractionIdRef.current,
          audioData,
          mimeType,
          duration,
        );

        log.info(`Audio message flow started for interaction ${routeInteractionId}`);
        if (participantKey) {
          const updatedMessages = await getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          );
          pendingOwnMessageScroll.current = true;
          setMessages(updatedMessages);
        }
      } catch (error: any) {
        log.error('Failed to send audio message:', error);
        showToast(t('audioSendFailed', { message: error.message }));
      }
    },
    [
      routeInteractionId,
      ownEntityId,
      participantKey,
      isSessionActive,
      showToast,
      t,
      reportUnheardBeforeSend,
    ],
  );

  /**
   * One detected call-mode phrase → the chat's own voice-message path
   * (audio + transcription as an UTTERANCE_COMBINED). The streaming transcript
   * is already known, so the voice-note's second STT round-trip is skipped.
   */
  const sendCallPhrase = useCallback(
    async (phrase: CallPhrase) => {
      const interactionId = currentInteractionIdRef.current;
      if (!interactionId || !isSessionActive(interactionId)) {
        log.warn('Dropping call-mode phrase: session not active');
        return;
      }
      if (isDisabled) {
        log.warn('Dropping call-mode phrase: AI is disabled');
        return;
      }

      if (chatEntityId) avatarStageActions.clearEntityRevealNote(chatEntityId);

      let sendText = phrase.text;
      let additionalEffects: any = null;
      const resolved = await EntityEmojiActionService.resolveMessageActions(
        ownEntityId,
        sendText,
      );
      if (resolved.hasActions) {
        sendText = resolved.substitutedText;
        additionalEffects = resolved.effects;
      }

      const service = EntitySessionService as any;
      // 2-2c: before the phrase (including the first phrase of a call) goes
      // out, mark any unheard tracked reply and await the signals.
      await reportUnheardBeforeSend();
      if (typeof service.sendAudioMessageWithTranscription === 'function') {
        await service.sendAudioMessageWithTranscription(
          interactionId,
          phrase.audioBase64,
          phrase.mimeType,
          phrase.durationSeconds,
          sendText,
          additionalEffects,
        );
      } else {
        // Test/mocked-service fallback: the same UTTERANCE_COMBINED shape the
        // voice-note confirmation path broadcasts.
        const session = service.getInteractionSession?.(interactionId);
        if (!session || typeof service.sendCombinedMessage !== 'function') {
          throw new Error('Voice message send path unavailable');
        }
        const utterance: any = {
          message_id: `pending-${uuidv7()}`,
          entity_id: session.ownEntityId,
          content: sendText,
          type: 'UTTERANCE_COMBINED',
          audio: phrase.audioBase64,
          audio_type: phrase.mimeType,
          audio_duration: phrase.durationSeconds,
        };
        if (additionalEffects) utterance.additional_effects = additionalEffects;
        await service.sendCombinedMessage(interactionId, utterance);
      }

      log.info(`Call-mode phrase sent for interaction ${interactionId}`);
      if (participantKey) {
        const updatedMessages = await getRecentConversationMessages(
          ownEntityId,
          participantKey,
          MESSAGES_PAGE_SIZE,
        );
        pendingOwnMessageScroll.current = true;
        setMessages(updatedMessages);
      }
    },
    [
      currentInteractionIdRef,
      isSessionActive,
      isDisabled,
      chatEntityId,
      ownEntityId,
      participantKey,
      reportUnheardBeforeSend,
    ],
  );
  const sendCallPhraseRef = useRef(sendCallPhrase);
  sendCallPhraseRef.current = sendCallPhrase;

  const handleSendImages = useCallback(
    async (images: PickedImage[], caption?: string) => {
      if (isDisabled) {
        log.warn('Cannot send images: AI is disabled');
        showToast(t('disabledBanner'));
        // Rethrow so the input bar keeps the previews AND the caption for a
        // retry — same contract as the session-not-active guard below.
        throw new Error('AI is disabled');
      }
      if (!isSessionActive(currentInteractionIdRef.current)) {
        log.warn('Cannot send images: session not active');
        showToast(t('failedToSend', { message: 'Session not active' }));
        // Rethrow so the input bar keeps the previews for a retry.
        throw new Error('Session not active');
      }

      // A new user turn begins: drop any reveal note from the previous turn.
      if (chatEntityId) avatarStageActions.clearEntityRevealNote(chatEntityId);

      try {
        const trimmedCaption = caption?.trim();
        for (let i = 0; i < images.length; i++) {
          const image = images[i];
          const isLast = i === images.length - 1;
          // Caption rides on the LAST image only: the transcript then reads
          // like a caption under the image stack, and the rapid-fire
          // utterances merge into one engine turn.
          if (isLast && trimmedCaption) {
            await EntitySessionService.sendImageMessage(
              currentInteractionIdRef.current,
              image.base64,
              image.mimeType,
              trimmedCaption,
            );
          } else {
            await EntitySessionService.sendImageMessage(
              currentInteractionIdRef.current,
              image.base64,
              image.mimeType,
            );
          }
        }

        log.info(`Sent ${images.length} image message(s) for interaction ${routeInteractionId}`);
        if (participantKey) {
          const updatedMessages = await getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          );
          pendingOwnMessageScroll.current = true;
          setMessages(updatedMessages);
        }
      } catch (error: any) {
        log.error('Failed to send image message:', error);
        showToast(t('imageSendFailed', { message: error.message }));
        throw error;
      }
    },
    [
      routeInteractionId,
      ownEntityId,
      participantKey,
      isSessionActive,
      showToast,
      t,
    ],
  );

  // ---------------------------------------------------------------------------
  // Full-screen image viewer (chat bubbles + composer thumbnails)
  // ---------------------------------------------------------------------------

  /** Open the shared viewer for a base64 payload (bubble bytes / picked image). */
  const openImageViewer = useCallback((base64: string, mimeType: string) => {
    setImageViewer({
      visible: true,
      imageUri: `data:${mimeType || 'image/jpeg'};base64,${base64}`,
    });
  }, []);

  /** ChatBubble `onImagePress` — bytes are guaranteed present by the bubble. */
  const handleBubbleImagePress = useCallback(
    (imageBase64: string, mimeType: string) =>
      openImageViewer(imageBase64, mimeType),
    [openImageViewer],
  );

  /** Composer thumbnail tap — preview the image before sending. */
  const handlePreviewPickedImage = useCallback(
    (image: PickedImage) => openImageViewer(image.base64, image.mimeType),
    [openImageViewer],
  );

  const closeImageViewer = useCallback(() => {
    setImageViewer(prev => ({ ...prev, visible: false }));
  }, []);

  const handleReplyToMessage = useCallback(
    (message: ConversationMessage) => {
      setReplyToMessage(message);
    },
    [],
  );

  const handleCancelReply = useCallback(() => {
    setReplyToMessage(null);
  }, []);

  // Handle the message action sheet selection
  const handleMessageAction = useCallback(
    (action: MessageAction) => {
      const message = actionSheetMessage;
      if (!message) return;
      closeActionSheet();

      switch (action) {
        case 'reply':
          handleReplyToMessage(message);
          break;
        case 'delete':
          handleDeleteMessage(message.id);
          break;
        case 'copy':
          handleCopyMessage(message);
          break;
        case 'forward':
          handleForwardMessage(message);
          break;
        case 'translate':
          handleTranslateMessage(message);
          break;
        case 'pin':
          handleTogglePinMessage(message);
          break;
      }
    },
    [
      actionSheetMessage,
      closeActionSheet,
      handleReplyToMessage,
      handleDeleteMessage,
      handleCopyMessage,
      handleForwardMessage,
      handleTranslateMessage,
      handleTogglePinMessage,
    ],
  );

  // ── Disable / enable ──
  const handleDisableToggle = useCallback(() => {
    setMenuVisible(false);
    if (!participantKey) return;
    const otherIds = participantIds.filter(id => id !== ownEntityId);
    const partnerEntityId = otherIds[0] || '';
    const partnerName = headerName || t('partnerSettings');

    // Disable is a per-ENTITY flag (Q8) — no single partner (group) → no-op.
    if (!partnerEntityId) return;

    if (!isDisabled) {
      showAlert(
        t('disableTitle', { name: partnerName }),
        t('disableBody', { name: partnerName }),
        [
          { text: t('common:cancel'), style: 'cancel' },
          {
            text: t('disableTitle', { name: partnerName }),
            style: 'destructive',
            onPress: async () => {
              try {
                await setEntityDisabled(partnerEntityId, true);
                setIsDisabled(true);
                showToast(t('toastDisabled'));
              } catch (error) {
                log.error('Failed to disable:', error);
              }
            },
          },
        ],
      );
    } else {
      // Enable — the send/incoming guards read the entity flag directly
      // (Q8), no conversation override to seed.
      setIsDisabled(false);
      showToast(t('toastEnabled'));
      setEntityDisabled(partnerEntityId, false).catch(error =>
        log.error('Failed to enable:', error),
      );
    }
  }, [
    participantKey,
    participantIds,
    ownEntityId,
    headerName,
    isDisabled,
    showAlert,
    showToast,
    t,
  ]);

  // ── Open chat bubble ──
  const handleOpenBubble = useCallback(async () => {
    setMenuVisible(false);
    const conversation = {
      participantKey,
      interactionId: currentInteractionIdRef.current,
      entityId: participantIds.filter(id => id !== ownEntityId)[0] || '',
      ownEntityId,
      entityName: headerName,
      participantIds,
      avatar: partnerAvatar,
    };

    // showBubble remembers the conversation and auto-requests the overlay
    // permission when missing; the bubble auto-shows on return from settings.
    const shown = await showBubble(conversation);
    if (shown) {
      showToast(t('openBubble'));
      return;
    }

    // Permission not granted yet — request it; pending conversation auto-shows.
    const accepted = await requestBubblePermission();
    if (!accepted) {
      showToast(t('common:error'));
    } else {
      showToast(t('openBubble'));
    }
  }, [
    participantKey,
    participantIds,
    ownEntityId,
    headerName,
    partnerAvatar,
    showToast,
    t,
  ]);

  // Entity context menu
  const handleEntityContextMenu = useCallback(() => {
    setMenuVisible(true);
  }, []);

  const handleDeleteEntity = useCallback(() => {
    setMenuVisible(false);
    // For the delete entity flow, we need the partner entity ID from participantIds
    const otherIds = participantIds.filter(id => id !== ownEntityId);
    const partnerEntityId = otherIds[0] || '';
    showAlert(
      t('deleteEntityTitle'),
      t('deleteEntityBody', { name: headerName }),
      [
        { text: t('common:cancel'), style: 'cancel' },
        {
          text: t('common:delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteEntity(partnerEntityId);
              navigation.navigate('MainTabs');
            } catch (err: any) {
              showAlert(
                t('common:error'),
                err?.message ?? t('common:error'),
              );
            }
          },
        },
      ],
    );
  }, [ownEntityId, participantIds, headerName, navigation]);

  // Open the persona switcher (the "My Personas" role in this chat). Personas
  // are the ONLY identities the user can chat as; switching the active persona
  // persists the global preference and shows a confirmation in the chat.
  const handleOpenPersonaSwitcher = useCallback(() => {
    setMenuVisible(false);
    setPersonaSwitcherVisible(true);
  }, []);

  // Chat settings (tts-voice-ux Phase 5) — per-conversation display options
  // (the opt-in "Show emotional state" toggle + the character-state entry).
  const openChatSettings = useCallback(() => {
    setMenuVisible(false);
    setChatSettingsVisible(true);
  }, []);

  // Switch the active persona for this chat ('user' = chat as own profile).
  // Persists the global preference, stops the OLD session, and navigates to the
  // persona's OWN thread (thread-per-persona — the participant_key includes the
  // own identity, so each persona/partner pair is its own conversation; the
  // engine resolves the resumable session on INIT). The old in-chat
  // "Now chatting as X" divider is gone (review) — confirmation is a toast.
  const handleSwitchPersona = useCallback(
    async (personaId: string) => {
      setPersonaSwitcherVisible(false);
      try {
        const plan = buildPersonaSwitchPlan({
          personaId,
          currentOwnEntityId: ownEntityId,
          currentParticipantIds: participantIds,
          partnerEntityName: partnerName,
          newInteractionId: uuidv7(),
        });
        // Selecting the currently-active persona → no-op (modal already closed).
        if (plan.action === 'noop') {
          return;
        }

        // Resolve the persona display name for the confirmation toast.
        let personaName = personaId;
        if (personaId !== 'user') {
          const persona = await getUserPersona(personaId);
          personaName = persona?.name ?? personaId;
        }

        // 1. Persist the global impersonation pref ('user' clears it).
        await ChatPreferencesService.setGlobalImpersonatedEntity(personaId);

        // 2. Stop the OLD session before navigating to the new thread.
        stopInteractionSession(currentInteractionIdRef.current).catch(() => {});

        // 3. Navigate to the persona's own thread.
        navigation.replace('ChatDetail', plan.params);

        // 4. Confirmation toast.
        showToast(
          personaId === 'user'
            ? t('personaChangedUser')
            : t('personaChanged', { name: personaName }),
        );
      } catch (err) {
        log.error('Failed to switch persona:', err);
      }
    },
    [t, ownEntityId, participantIds, partnerName, navigation, stopInteractionSession],
  );

  // Open settings for the OTHER participant (partner/character) in this chat.
  // Resolves the partner entity → its character profile and opens the single
  // edit surface (Create AI Partner screen in edit mode).
  const handlePartnerSettings = useCallback(() => {
    setMenuVisible(false);
    const otherIds = participantIds.filter(id => id !== ownEntityId);
    const partnerEntityId = otherIds[0] || '';
    if (!partnerEntityId) return;
    (async () => {
      try {
        const entity = await getEntity(partnerEntityId);
        if (entity?.character_profile_id) {
          navigation.navigate('CreateAI', {
            editProfileId: entity.character_profile_id,
          });
        }
      } catch (err) {
        log.warn('Failed to resolve partner entity for settings:', err);
      }
    })();
  }, [ownEntityId, participantIds, navigation]);

  // Open the per-entity chat background picker (Set background). The
  // background belongs to the partner entity, so it survives persona switches.
  const handleOpenBackgroundPicker = useCallback(() => {
    setMenuVisible(false);
    if (!chatEntityId) return;
    hapticLightPress();
    navigation.navigate('ChatBackgroundPicker', {
      entityId: chatEntityId,
      participantKey: participantKey || undefined,
      povEntityId: ownEntityId,
    });
  }, [chatEntityId, participantKey, ownEntityId, navigation]);

  // Open the AI partner's profile page (AIProfile) when the user taps the
  // header avatar or character name in a private chat with an AI character.
  const handleOpenPartnerProfile = useCallback(() => {
    if (!partnerProfileId) return;
    hapticLightPress();
    navigation.navigate('AIProfile', { profileId: partnerProfileId });
  }, [partnerProfileId, navigation]);

  // D359: hide held partner replies from every user-facing list. The helper
  // also sees the local started marker, so a released reply appears as soon as
  // its playback starts without waiting for the engine's cleared row.
  const visibleMessages = useMemo(
    () =>
      filterVisibleConversationMessages(messages, {
        ownEntityId,
        heldMessageIds: autoHeldPlaybackMessageIds,
      }),
    // playbackTrackingRevision invalidates the memo when the started marker
    // changes (the store is read synchronously by the helper).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messages, ownEntityId, autoHeldPlaybackMessageIds, playbackTrackingRevision],
  );

  // Index visible messages by id so reply headers never quote a hidden reply.
  const messageById = useMemo(() => {
    const map = new Map<string, ConversationMessage>();
    for (const m of visibleMessages) {
      map.set(m.id, m);
    }
    return map;
  }, [visibleMessages]);

  // D-35: engine-authored messages plus the optimistic pending rows, rendered
  // immediately; pending rows are reconciled away once the engine read returns
  // their authoritative counterparts.
  const displayMessages = useMemo(
    () => [
      ...visibleMessages,
      ...pendingMessages.map(pendingToConversationMessage),
    ],
    [visibleMessages, pendingMessages],
  );

  // Calculate messages with divider AND compute the initial scroll target
  const { messagesWithDivider, initialScrollTarget } = useMemo(() => {
    const msgs = displayMessages;
    if (msgs.length === 0) {
      return { messagesWithDivider: msgs, initialScrollTarget: 'bottom' as const };
    }

    // Insert a calendar-day divider before the first message of each new day.
    // This runs on the raw messages so dividers stay stable regardless of the
    // session/divider insertion below. D1-8: also emit a divider for the FIRST
    // message (i === 0) so a freshly opened conversation shows its start date
    // ("Today"/"Yesterday"/date) like mainstream chat apps.
    let withDivider: any[] = [];
    for (let i = 0; i < msgs.length; i++) {
      if (
        i === 0 ||
        !isSameCalendarDay(msgs[i - 1].created_at, msgs[i].created_at)
      ) {
        withDivider.push({
          id: `day-divider-${msgs[i].id}`,
          type: 'day',
          date: msgs[i].created_at,
        });
      }
      withDivider.push(msgs[i]);
    }

    if (showDivider) {
      // "New messages" divider = the FIRST partner-sent UNREAD message at open,
      // derived from the loaded page's `is_read` flags (3-1 — no AsyncStorage;
      // the legacy last-read-timestamp divider-key derivation is gone A5/A2).
      const firstUnreadIndex = msgs.findIndex(
        m =>
          m.sender_entity_id !== ownEntityId &&
          m.is_read === false,
      );

      if (firstUnreadIndex > 0) {
        // Map the raw-message index to the corresponding index in the
        // day-augmented array (each message has one preceding day-divider).
        const insertionIndex = withDivider.findIndex(
          (m: any) => m.id === msgs[firstUnreadIndex].id,
        );
        if (insertionIndex !== -1) {
          const newMessageCount = msgs.length - firstUnreadIndex;
          withDivider.splice(insertionIndex, 0, {
            id: 'new-messages-divider',
            type: 'divider',
            count: newMessageCount,
          });
        }
      }
    }

    // ALWAYS open the conversation at the most recent (bottom) message. The
    // "new messages" divider is still inserted above so it stays visible for
    // context when the user scrolls up, but the initial viewport must land on
    // the latest message — starting mid-conversation (on the divider) was the
    // reported bug, so the scroll target is never a divider index.
    return { messagesWithDivider: withDivider, initialScrollTarget: 'bottom' as const };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayMessages, showDivider, ownEntityId]);

  useEffect(() => {
    if (!isInitialScrollDone.current) {
      isNearBottom.current = initialScrollTarget === 'bottom';
    }
  }, [initialScrollTarget]);

  // Authority for the initial reveal + bottom-pin. This is driven by DATA
  // (messages / persona-change row) instead of onContentSizeChange, so it is
  // reliable regardless of when/whether the list reports size changes — the
  // first onContentSizeChange fires while the list is empty, which would
  // otherwise arm (and expire) the reveal before a slow, chunked message load
  // finishes, stranding the viewport on the very first message.
  //
  // When real content first arrives: arm a short settle window during which we
  // keep snapping to the bottom (absorbing async image decode / late batches),
  // then reveal the screen. Re-runs whenever the message list grows during
  // init so a late-arriving message still re-anchors the viewport to the bottom.
  //
  //   Known-empty chats reveal WITHOUT content: once the message query has
  //   settled AND the engine reported has_first_mes=false, no greeting message
  //   will EVER arrive for this conversation (§1-10 engine contract) — waiting
  //   for content here stranded those chats on the splash forever. The revealed
  //   empty chat shows the generate-greeting hint via the ListEmptyComponent;
  //   a message arriving later still pins to the bottom via onContentSizeChange
  //   (the near-bottom follow keeps applying after reveal).
  //
  //   4-3 (D36): a terminally FAILED session also reveals immediately — a
  //   failed init never delivers content, so holding the splash would dead-end
  //   behind the error card. No settle window: reveal at once.
  useEffect(() => {
    const hasRealContent =
      messages.length > 0;
    const isKnownEmpty = shouldRevealEmptyChat(
      loading,
      hasFirstMes,
      messages.length,
    );
    if (
      !isReadyToShowRef.current &&
      !isInitialScrollDone.current &&
      ((initialScrollTarget === 'bottom' && hasRealContent) ||
        isKnownEmpty ||
        sessionFailed !== null ||
        // Store-variant lock (7-14 V3): a locked entity never INITs, so
        // has_first_mes stays unknown — reveal immediately so the lock banner
        // (and any existing history) is not stranded behind the splash.
        isLocked)
    ) {
      if (isKnownEmpty || sessionFailed !== null || isLocked) {
        // Nothing to scroll or pin — reveal immediately.
        isInitialScrollDone.current = true;
        isReadyToShowRef.current = true;
        setIsReadyToShow(true);
        return;
      }
      const scroll = () => flatListRef.current?.scrollToEnd({ animated: false });
      // First snap immediately, then keep re-snapping on a few frames so rows
      // get a chance to render (images decode async → content grows).
      scheduleRaf(scroll);

      if (!isArmRevealScheduled.current) {
        isArmRevealScheduled.current = true;
        isInitialScrollDone.current = true;
        settleUntilRef.current = Date.now() + INITIAL_SCROLL_SETTLE_MS;

        const begin = Date.now();
        const interval = setInterval(() => {
          scroll();
          if (Date.now() - begin >= INITIAL_SCROLL_SETTLE_MS) {
            clearInterval(interval);
            revealIntervalRef.current = null;
            settleUntilRef.current = 0;
            isReadyToShowRef.current = true;
            setIsReadyToShow(true);
          }
        }, 60);
        revealIntervalRef.current = interval;
      }
    }
  }, [messages, messagesWithDivider, initialScrollTarget, loading, hasFirstMes, sessionFailed, isLocked, scheduleRaf]);

  // Unmount cleanup for the reveal settle interval (kept separate from the
  // render-decision effect above: that effect re-runs while revealing and must
  // not cancel its own settle window).
  useEffect(
    () => () => {
      if (revealIntervalRef.current) {
        clearInterval(revealIntervalRef.current);
        revealIntervalRef.current = null;
      }
      for (const id of rafHandlesRef.current) {
        cancelAnimationFrame(id);
      }
      rafHandlesRef.current.clear();
    },
    [],
  );

  const persistMarkAsRead = useCallback(() => {
    // Derived unread (A5/A2): mark partner-sent messages in THIS conversation
    // read, fire-and-forget. Reading the chat clears the derived unread badge.
    if (participantKey) {
      markConversationMessagesRead(participantKey, ownEntityId).catch(error =>
        log.error('Failed to mark conversation read:', error),
      );
    }
    // The legacy last-read-timestamp AsyncStorage key is gone (3-1) — the
    // divider no longer depends on it; only the derived-first-unread flags
    // matter. Hide the divider once the reveal settles so it doesn't re-appear
    // on scroll.
    if (isReadyToShowRef.current) {
      setShowDivider(false);
    }
  }, [participantKey, ownEntityId]);

  const handleScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      const distanceFromBottom =
        contentSize.height - (contentOffset.y + layoutMeasurement.height);

      isNearBottom.current = distanceFromBottom < 150;
      setShowScrollToBottom(!isNearBottom.current);

      if (isNearBottom.current) {
        persistMarkAsRead();
      }
    },
    [persistMarkAsRead],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      const distanceFromBottom =
        contentSize.height - (contentOffset.y + layoutMeasurement.height);

      isNearBottom.current = distanceFromBottom < 150;
      setShowScrollToBottom(!isNearBottom.current);

      if (isNearBottom.current) {
        persistMarkAsRead();
      }
    },
    [persistMarkAsRead],
  );

  // ✨ Scenario trigger (§2-4): P1 left the composer ✨ icon + ✨ pill PRESENT
  // but DISABLED. Opening the sheet is now wired (the sheet's Generate →
  // onGenerate → runScenarioGeneration dispatches the engine event).
  const openScenarioSheet = useCallback(() => {
    setScenarioSheetOpen(true);
  }, []);

  const closeScenarioSheet = useCallback(() => {
    setScenarioSheetOpen(false);
  }, []);

  const showGenerateFailed = useCallback(() => {
    if (Platform.OS === 'android') {
      ToastAndroid.show(t('scenario:generateFailedBackend'), ToastAndroid.LONG);
    } else {
      showAlert(t('scenario:title'), t('scenario:generateFailedBackend'), [
        { text: t('common:ok') },
      ]);
    }
  }, [t, showAlert]);

  /** Greeting generation failure — its own honest message, never the
   *  connection-failure banner (a real connection failure still sets that). */
  const showGreetingGenerateFailed = useCallback(() => {
    if (Platform.OS === 'android') {
      ToastAndroid.show(t('scenario:greetingGenerateFailed'), ToastAndroid.LONG);
    } else {
      showAlert(t('scenario:title'), t('scenario:greetingGenerateFailed'), [
        { text: t('common:ok') },
      ]);
    }
  }, [t, showAlert]);

  /** Dispatch GENERATE_GREETING (replace path) — shared by the sheet's
   *  replace branch and the swiper's "Generate another" slot. */
  const performGenerateGreeting = useCallback(
    async (guided: ScenarioGuidedInputs | null) => {
      const partnerEntityId = participantIds.find(id => id !== ownEntityId);
      if (!partnerEntityId) return;

      const mode = guided ? ('directed' as const) : ('random' as const);

      setGreetingPreparing(true);
      try {
        await EntitySessionService.generateGreeting({
          entityId: partnerEntityId,
          targetEntityId: ownEntityId,
          interactionId: currentInteractionIdRef.current,
          mode,
          ...(guided ? { guided } : {}),
        });

        // Reload so the (new/updated) greeting message renders — the engine
        // delivers it via the message/sync path; this is a belt-and-braces
        // refresh on top of the message:received listener.
        if (participantKey) {
          const updatedMessages = await getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          );
          setMessages(updatedMessages);
          loadedMessagesRef.current = updatedMessages;
        }
      } catch (error) {
        log.error('Greeting generation failed:', error);
        // Non-blocking toast/alert — chat stays as-is (no fabrication). This is
        // a generation failure, not a connection failure (no session banner).
        showGreetingGenerateFailed();
      } finally {
        setGreetingPreparing(false);
      }
    },
    [participantIds, ownEntityId, participantKey, showGreetingGenerateFailed],
  );

  /** Restart path — START_NEW_SCENARIO with interaction-id swap + blocking sync. */
  const performScenarioRestart = useCallback(
    async (guided: ScenarioGuidedInputs | null) => {
      const partnerEntityId = participantIds.find(id => id !== ownEntityId);
      if (!partnerEntityId) return;

      const mode = guided ? ('directed' as const) : ('random' as const);

      setGreetingPreparing(true);
      try {
        const result = await EntitySessionService.startNewScenario({
          entityId: partnerEntityId,
          targetEntityId: ownEntityId,
          mode,
          ...(guided ? { guided } : {}),
        });

        // Swap the active interactionId to the brand-new interaction, then run
        // a blocking sync to fetch the new interaction + its first message
        // before unblocking (the chat re-renders the fresh scenario).
        if (result.interactionId && result.interactionId !== currentInteractionIdRef.current) {
          log.info(
            `Scenario restart: swapping interaction ${currentInteractionIdRef.current} → ${result.interactionId}`,
          );
          currentInteractionIdRef.current = result.interactionId;
        }
        setHasFirstMes(true);

        if (participantKey) {
          const updatedMessages = await getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          );
          setMessages(updatedMessages);
          loadedMessagesRef.current = updatedMessages;
        }
      } catch (error) {
        log.error('Scenario restart failed:', error);
        showGenerateFailed();
      } finally {
        setGreetingPreparing(false);
      }
    },
    [participantIds, ownEntityId, participantKey, showGenerateFailed],
  );

  /** Replace-vs-restart dispatch selection (based on message count). */
  const runScenarioGeneration = useCallback(
    async (guided: ScenarioGuidedInputs | null) => {
      if (shouldUseGenerateGreeting(messages)) {
        await performGenerateGreeting(guided);
      } else {
        await performScenarioRestart(guided);
      }
    },
    [messages, performGenerateGreeting, performScenarioRestart],
  );

  const handleScenarioGenerate = useCallback(
    async (guided: ScenarioGuidedInputs | null) => {
      lastGuidedRef.current = guided;
      setScenarioSheetOpen(false); // Generate collapses the sheet
      await runScenarioGeneration(guided);
    },
    [runScenarioGeneration],
  );

  /** Regenerate swipe — "Generate another" in the AlternateGreetingSwiper slot. */
  const handleRegenerateGreeting = useCallback(async () => {
    if (greetingPreparing) return;
    await performGenerateGreeting(lastGuidedRef.current);
  }, [greetingPreparing, performGenerateGreeting]);

  // The regenerate slot is only shown while the greeting is still the only
  // message (GENERATE_GREETING gate — the engine enforces this too).
  const canRegenerateGreeting = useMemo(
    () => shouldUseGenerateGreeting(messages),
    [messages],
  );

  // Render-only greeting support (§1-10): the engine delivers the authored
  // first_mes as a normal message_type="greeting" PARTNER message. For a
  // truly-new chat it is the FIRST message in the conversation — wrap it in
  // the authored AlternateGreetingSwiper (first_mes + alternate_greetings from
  // the profile JSON column). No local first_mes, no optimistic placeholder,
  // no reconciliation.
  //
  // D19/D20: a restart-from-opening keeps earlier messages and appends the new
  // opening as the LAST message — the live opening is therefore the NEWEST
  // partner greeting row (older greetings stay as earlier history), and its
  // marker/label resolves from that row.
  const { greetingMessage, isGreetingOpening } = useMemo(() => {
    let found: ConversationMessage | null = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.message_type === 'greeting' && isPartnerMessage(m, ownEntityId)) {
        found = m;
        break;
      }
    }
    return {
      greetingMessage: found,
      isGreetingOpening: found !== null,
    };
  }, [messages, ownEntityId]);

  // Empty-chat copy (F4): "no greeting at all" vs "the authored opening was
  // already delivered in an earlier conversation for this character × persona".
  const emptyChatHintKey = useMemo(
    () =>
      resolveEmptyTranscriptHintKey({
        loading,
        hasFirstMes,
        messageCount: messagesWithDivider.length,
        authoredGreeting: hasAuthoredGreeting(partnerProfile),
      }),
    [loading, hasFirstMes, messagesWithDivider.length, partnerProfile],
  );

  // {{char}} → profile nickname || profile name || entity alias (D21-8: the
  // alias fallback rides partnerName, set by the header resolution);
  // {{user}} → own entity alias.
  const charName = partnerProfile?.nickname || partnerProfile?.name || partnerName;

  // ── Authored-opening picker (contract 1.15.0, SELECT_GREETING) ─────────────
  // Rows are built in ENGINE-INDEX order: 0 = "Default opening", n = the card's
  // nth alternate ("Opening n"), -1 = "Start without an opening" (always last).
  // Blank alternates keep their positional slot but are not offered — see
  // src/components/chat/greetingPicker.ts (pure + unit tested).
  const openingOptions = useMemo(
    () => buildOpeningOptions(partnerProfile),
    [partnerProfile],
  );

  // Which AUTHORED opening is live in the transcript? Identity is by text; an
  // LLM-generated greeting matches none → `null` (no marker, never a wrong one).
  const activeOpening = useMemo(
    () =>
      resolveActiveOpening({
        greetingText: greetingMessage?.content,
        profile: partnerProfile,
        charName,
        userName: ownEntityName,
      }),
    [greetingMessage?.content, partnerProfile, charName, ownEntityName],
  );

  // Carousel truth (same as the picker): every authored opening ONCE in card
  // order, with the live opening at its natural position (`liveIndex`); `null`
  // when the chat has no live greeting ("start without an opening", D21).
  const openingCarousel = useMemo(
    () =>
      buildOpeningCarousel({
        greetingText: greetingMessage?.content,
        profile: partnerProfile,
        charName,
        userName: ownEntityName,
      }),
    [greetingMessage?.content, partnerProfile, charName, ownEntityName],
  );

  /** Marker text above the greeting bubble ("Opening 3 · Fifth Year"). */
  const activeOpeningLabel = useMemo(() => {
    if (!activeOpening) return null;
    const parts = openingLabelParts(activeOpening);
    // Explicit literals per the repo i18n convention (no dynamic key strings).
    const base =
      parts.key === 'openingDefault'
        ? t('scenario:openingDefault')
        : parts.key === 'openingIndexed'
          ? t('scenario:openingIndexed', {
              n: activeOpening.position ?? activeOpening.index,
            })
          : t('scenario:openingNone');
    return activeOpening.tag ? `${base} · ${activeOpening.tag}` : base;
  }, [activeOpening, t]);

  /**
   * Chat-start picker (audit F1): offer the authored openings ONCE for a
   * genuinely NEW conversation — the interaction INIT_ENTITY just auto-delivered
   * `first_mes` for — when the card carries at least one alternate. A returning
   * conversation (`has_first_mes=false`) never auto-opens it; the menu action
   * ("Restart from opening…") is the path there.
   */
  useEffect(() => {
    if (openingPickerMode !== null) return;
    // The default opening actually arrived as a message (the auto-delivery the
    // picker offers alternatives to).
    if (!greetingMessage) return;
    if (hasFirstMes !== true) return;
    const interactionId = currentInteractionIdRef.current;
    if (!interactionId) return;
    if (greetingAutoDeliveredRef.current !== interactionId) return;
    // "Default opening" + at least one authored alternate.
    if (openingOptions.filter(option => option.kind !== 'none').length < 2) {
      return;
    }
    if (openingPickerShownRef.current.has(interactionId)) return;
    openingPickerShownRef.current.add(interactionId);
    setOpeningPickerMode('first');
  }, [openingPickerMode, greetingMessage, hasFirstMes, openingOptions]);

  const showOpeningApplyFailed = useCallback(() => {
    if (Platform.OS === 'android') {
      ToastAndroid.show(t('scenario:openingApplyFailed'), ToastAndroid.LONG);
    } else {
      showAlert(
        t('scenario:openingRestartTitle'),
        t('scenario:openingApplyFailed'),
        [{ text: t('common:ok') }],
      );
    }
  }, [t, showAlert]);

  /**
   * Dispatch SELECT_GREETING and reconcile from the response (engine record
   * 2-2b §8.3):
   *  - `replaced_in_place: true`  → same interaction; the engine tombstoned the
   *    old greeting row and emitted a fresh one, so the reload below is the
   *    reconciliation (the local cache must not keep both).
   *  - `replaced_in_place: false` → the engine forced a NEW interaction; the
   *    service re-keyed the session, the screen swaps its ref and reloads.
   *  - `-1` → no event is emitted for a removal, so the greeting bubble is
   *    dropped locally (and filtered out of the reload, defensively).
   */
  const performSelectGreeting = useCallback(
    async (index: number) => {
      const partnerEntityId = participantIds.find(id => id !== ownEntityId);
      if (!partnerEntityId) return;
      // Never send an index the picker did not present (the engine does not
      // clamp; a mismatch would be a client bug).
      if (!isSelectableGreetingIndex(openingOptions, index)) {
        log.warn(`Refusing to send opening index ${index}: not offered by the picker`);
        return;
      }

      const wasUsed = isTranscriptUsed(messages);
      setOpeningApplying(true);
      try {
        const result = await EntitySessionService.selectGreeting({
          entityId: partnerEntityId,
          targetEntityId: ownEntityId,
          greetingIndex: index,
        });

        // D19: the app decides unused vs used from the loaded transcript, but
        // the engine's actual `replaced_in_place` flag is authoritative — log
        // a disagreement and trust the flag for every reconciliation step.
        const expectedInPlace = !wasUsed;
        if (result.replacedInPlace !== expectedInPlace) {
          log.warn(
            `SELECT_GREETING: app transcript says ${wasUsed ? 'used' : 'unused'} (expected replaced_in_place=${expectedInPlace}) but engine reported replaced_in_place=${result.replacedInPlace} — trusting the engine flag (interaction ${result.interactionId})`,
          );
        }

        if (
          !result.replacedInPlace &&
          result.interactionId &&
          result.interactionId !== currentInteractionIdRef.current
        ) {
          log.info(
            `Opening restart: swapping interaction ${currentInteractionIdRef.current} → ${result.interactionId}`,
          );
          currentInteractionIdRef.current = result.interactionId;
        }

        // A removal inside the SAME interaction emits no event (and the old
        // greeting row is gone) → drop it locally. A RESTART (new interaction)
        // never touches earlier messages: the reload below keeps the whole
        // transcript, including any earlier greeting (D19/D20).
        const removedInPlace =
          index === NO_OPENING_INDEX && result.replacedInPlace;

        if (removedInPlace) {
          setHasFirstMes(false);
          setMessages(prev => prev.filter(m => m.message_type !== 'greeting'));
        }

        if (participantKey) {
          const updatedMessages = await getRecentConversationMessages(
            ownEntityId,
            participantKey,
            MESSAGES_PAGE_SIZE,
          );
          const reconciled = removedInPlace
            ? updatedMessages.filter(m => m.message_type !== 'greeting')
            : updatedMessages;
          setMessages(reconciled);
          loadedMessagesRef.current = reconciled;

          // Claim "an opening is live" only when the reload actually shows a
          // greeting row. A conversation read can legitimately return zero
          // rows for a greeting (old engines wrote the greeting to the
          // PARTNER's POV only); claiming `hasFirstMes = true` then suppresses
          // the empty-chat hint and leaves a silent blank screen. Keep the
          // truthful hint instead.
          if (removedInPlace) {
            setHasFirstMes(false);
          } else {
            setHasFirstMes(
              reconciled.some(m => m.message_type === 'greeting'),
            );
          }

          // D20: after the interaction swap + reload, keep the transcript
          // scrolled to the (new) last message — earlier messages stay above,
          // the new opening is at the bottom. Reuse the UX-2a settle pin so
          // late image/row growth does not strand the viewport mid-history.
          if (reconciled.length > 0) {
            isNearBottom.current = true;
            settleUntilRef.current = Date.now() + INITIAL_SCROLL_SETTLE_MS;
            scheduleRaf(() => {
              flatListRef.current?.scrollToEnd({ animated: false });
            });
          }
        } else {
          setHasFirstMes(
            index === NO_OPENING_INDEX && result.replacedInPlace
              ? false
              : true,
          );
        }

        setOpeningPickerMode(null);
      } catch (error) {
        log.error('Opening selection failed:', error);
        // Non-blocking; the sheet stays open so the user can pick again.
        showOpeningApplyFailed();
      } finally {
        setOpeningApplying(false);
      }
    },
    [
      participantIds,
      ownEntityId,
      openingOptions,
      participantKey,
      showOpeningApplyFailed,
      messages,
      scheduleRaf,
    ],
  );

  /**
   * Confirmation from the picker's preview panel (D25 — replaces the native
   * alert): the preview panel owns the D19 copy and calls this only when the
   * user confirms, so dispatch SELECT_GREETING directly.
   */
  const handleOpeningPick = useCallback(
    (index: number) => {
      if (openingApplying) return;
      void performSelectGreeting(index);
    },
    [openingApplying, performSelectGreeting],
  );

  const dismissOpeningPicker = useCallback(() => {
    if (openingApplying) return;
    // First mode: dismissing KEEPS the auto-delivered default opening.
    setOpeningPickerMode(null);
  }, [openingApplying]);

  const openOpeningPickerFromMenu = useCallback(() => {
    setMenuVisible(false);
    setOpeningPickerMode('restart');
  }, []);

  const renderMessage = useCallback(
    ({ item }: { item: any }) => {
      if (item.type === 'divider') {
        return <NewMessagesDivider count={item.count} theme={theme!} />;
      }
      if (item.type === 'day') {
        return <DayDivider date={item.date} theme={theme!} />;
      }

const isOwn = !isPartnerMessage(item, ownEntityId);

      // Truly-new chat + has_first_mes → the delivered greeting is the opening:
      // render it wrapped in the authored AlternateGreetingSwiper, with the ✨
      // Scenario pill beside it for discoverability (enabled in P2 — opens the
      // generator sheet). The regenerate slot appears after the last authored
      // greeting while GENERATE_GREETING is valid (greeting = only message).
      if (
        !isOwn &&
        item.message_type === 'greeting' &&
        item.id === greetingMessage?.id &&
        isGreetingOpening
      ) {
        return (
          <View style={styles.greetingWrap}>
            <AlternateGreetingSwiper
              key={item.id}
              greetings={openingCarousel.greetings}
              liveIndex={openingCarousel.liveIndex}
              charName={charName}
              userName={ownEntityName}
              theme={theme!}
              activeLabel={activeOpeningLabel}
              // Once a turn exists the pager can no longer apply anything: show
              // the live opening as one static, marked bubble (audit rows 6-7).
              interactive={canRegenerateGreeting}
              onRegenerateSwipe={
                canRegenerateGreeting ? handleRegenerateGreeting : undefined
              }
            />
            <View style={styles.scenarioPillRow}>
              <EmptyChatCTA
                variant="pill"
                disabled={false}
                onPress={openScenarioSheet}
                theme={theme!}
              />
            </View>
          </View>
        );
      }

      const isLastMessage =
        displayMessages.length > 0 &&
        item.id === displayMessages[displayMessages.length - 1].id;
      const isTranscriptionFailed = failedTranscriptions.has(item.id);
      const repliedMessage =
        item.reply_to_message_id && messageById.has(item.reply_to_message_id)
          ? messageById.get(item.reply_to_message_id)
          : null;

      return (
        <ChatBubble
          message={item}
          isOwn={isOwn}
          isTranscriptionFailed={isTranscriptionFailed}
          partnerAvatar={!isOwn ? partnerAvatar : null}
          partnerName={partnerName}
          repliedMessage={repliedMessage}
          onImagePress={handleBubbleImagePress}
          onSendMessage={handleConfirmAndSendMessage}
          onEdit={handleEditMessage}
          onRetryTranscription={handleRetryTranscription}
          onLongPress={handleLongPressMessage}
          onReact={handleReactToMessage}
          forceShowTranscription={
            avatarMode === 'fullscreen' &&
            activePlaybackMessageId === item.id
          }
          theme={theme!}
        />
      );
    },
    [
      displayMessages,
      messageById,
      partnerAvatar,
      theme,
      ownEntityId,
      failedTranscriptions,
      handleConfirmAndSendMessage,
      handleEditMessage,
      handleRetryTranscription,
      greetingMessage,
      isGreetingOpening,
      openingCarousel,
      activeOpeningLabel,
      charName,
      ownEntityName,
      openScenarioSheet,
      canRegenerateGreeting,
      handleRegenerateGreeting,
      handleLongPressMessage,
      handleReactToMessage,
      handleBubbleImagePress,
      avatarMode,
      activePlaybackMessageId,
    ],
  );

  // Connection indicator (D1-7, extended by 4-3/D36): four states.
  //   connected  — sync WS up AND the entity session is fully active (green)
  //   connecting — sync WS up, session still initializing (amber, pulsing)
  //   error      — the session terminally FAILED (red; no more infinite amber)
  //   offline    — sync WS down / disconnected (grey)
  // The mapping lives in the pure resolveChatConnectionState helper (shared by
  // the dot render, the pulse effect and the input-bar gating).
  const connectionState: ChatConnectionState = resolveChatConnectionState({
    isConnected,
    isSessionActive: isSessionActive(currentInteractionIdRef.current),
    sessionFailed: sessionFailed !== null,
    locked: isLocked,
  });

  // ── Call-mode open microphone ─────────────────────────────────────────────
  // Per-chat mute preference load (remembered across calls).
  useEffect(() => {
    let cancelled = false;
    if (!callMicPrefKey) {
      setCallMicMutedState(false);
      setCallMicMutedLoaded(true);
      return undefined;
    }
    if (hasCallMicMutedSync(callMicPrefKey)) {
      setCallMicMutedState(getCallMicMutedSync(callMicPrefKey));
      setCallMicMutedLoaded(true);
      return undefined;
    }
    setCallMicMutedLoaded(false);
    void getCallMicMuted(callMicPrefKey).then(value => {
      if (cancelled) return;
      setCallMicMutedState(value);
      setCallMicMutedLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [callMicPrefKey]);

  const stopCallMic = useCallback(async () => {
    const controller = callMicControllerRef.current;
    callMicControllerRef.current = null;
    if (screenMountedRef.current) setCallMicActive(false);
    if (!controller) return;
    // Muting while the detector says the user speaks: lift suppression
    // immediately (leaving call mode instead disables/clears the auto-player).
    if (screenMountedRef.current && avatarModeRef.current === 'fullscreen') {
      autoPlayerRef.current?.setSpeechSuppressed(false, { shortTransition: true });
    }
    try {
      await controller.stop();
    } catch (error) {
      log.warn('Call-mode open microphone stop failed:', error);
    }
  }, []);

  const handleToggleCallMic = useCallback(() => {
    const next = !callMicMuted;
    setCallMicMutedState(next);
    if (callMicPrefKey) {
      void persistCallMicMuted(callMicPrefKey, next);
    }
  }, [callMicMuted, callMicPrefKey]);

  // Subscribe to the local speech model status while call mode is open and
  // resolve the entity's STT VAD slot. The entity's STT link is the same
  // source the speech config screens use (`stt_config_id` -> `vad_provider`).
  useEffect(() => {
    if (avatarMode !== 'fullscreen') return undefined;
    setLocalVadModelState(getLocalVadModelState());
    return subscribeLocalVadModel(next => setLocalVadModelState(next));
  }, [avatarMode]);

  useEffect(() => {
    let cancelled = false;
    setCallVadPromptDismissed(false);
    if (avatarMode !== 'fullscreen' || !avatarEntityId) {
      setCallVadProvider('resolving');
      return undefined;
    }
    setCallVadProvider('resolving');
    void (async () => {
      const provider = await resolveEntityVadProvider(avatarEntityId);
      if (cancelled) return;
      if (provider !== 'local') {
        setCallVadProvider('other');
        return;
      }
      // Local VAD: read a fresh model status before letting the stream open.
      // Older engines answer 404 -> `unknown`, which falls through to the
      // engine like the speech test panel.
      const refreshed = await refreshLocalVadModelStatus();
      if (cancelled) return;
      setLocalVadModelState(refreshed);
      setCallVadProvider('local');
    })();
    return () => {
      cancelled = true;
    };
  }, [avatarMode, avatarEntityId]);

  const callVadModelBlocked =
    avatarMode === 'fullscreen' &&
    callVadProvider === 'local' &&
    isLocalVadModelUnavailable(localVadModelState);
  const callVadPromptVisible = callVadModelBlocked && !callVadPromptDismissed;

  const handleCallVadDownload = useCallback(() => {
    setCallVadPromptDismissed(false);
    void setLocalVadPromptChoice('accepted');
    void downloadLocalVadModel();
  }, []);

  const handleCallVadRetry = useCallback(() => {
    setCallVadPromptDismissed(false);
    void downloadLocalVadModel();
  }, []);

  const handleCallVadDismiss = useCallback(() => {
    setCallVadPromptDismissed(true);
    void setLocalVadPromptChoice('dismissed');
  }, []);

  const desiredCallMicOpen =
    avatarMode === 'fullscreen' &&
    callMicMutedLoaded &&
    !callMicMuted &&
    appInForeground &&
    !isDisabled &&
    !isLocked &&
    connectionState === 'connected' &&
    !!avatarEntityId;
  const callMicCanStart =
    desiredCallMicOpen &&
    callVadProvider !== 'resolving' &&
    !callVadModelBlocked;

  useEffect(() => {
    const token = ++callMicGenerationRef.current;
    if (!callMicCanStart) {
      void stopCallMic();
      return undefined;
    }

    let cancelled = false;
    void (async () => {
      try {
        const granted = await ensureCallMicPermission({
          title: tRef.current('callMicPermissionTitle'),
          message: tRef.current('callMicPermissionMessage'),
          buttonPositive: tRef.current('callMicPermissionAllow'),
        });
        if (cancelled || token !== callMicGenerationRef.current) return;
        if (!granted) {
          log.debug('Call-mode microphone permission not granted');
          return;
        }

        const devFeed = await loadDevCallMicFeed().catch(error => {
          log.warn('Dev call microphone feed unavailable:', error);
          return null;
        });
        if (cancelled || token !== callMicGenerationRef.current) return;

        if (callMicControllerRef.current) return;

        const controller = new CallModeOpenMic({
          entityId: avatarEntityId,
          startStream: startAudioStream,
          subscribeLivePcm: onChunk => AudioRecorder.subscribeLivePcm(onChunk),
          startRecorder: () => AudioRecorder.startRecording(),
          stopRecorder: async () => {
            await AudioRecorder.stopRecording();
          },
          devFeed,
          sendPhrase: phrase => sendCallPhraseRef.current(phrase),
          dispatchStageEvent: event => {
            if (avatarEntityId) {
              avatarStageActions.dispatchStageEvent(avatarEntityId, event);
            }
          },
          onSpeechSuppressionChange: (suppressed, info) => {
            if (token !== callMicGenerationRef.current) return;
            if (!screenMountedRef.current || avatarModeRef.current !== 'fullscreen') return;
            autoPlayerRef.current?.setSpeechSuppressed(suppressed, info);
          },
          onStateChange: state => {
            if (!cancelled && token === callMicGenerationRef.current) {
              setCallMicActive(state === 'live');
            }
          },
          onShortPhraseDropped: (durationMs, transcript) => {
            log.info(
              `Dropped short call-mode phrase (${Math.round(durationMs)} ms): "${transcript.text}"`,
            );
          },
          onError: (error, phase) => {
            log.warn(`Call-mode open microphone error (${phase}):`, error);
          },
        });
        callMicControllerRef.current = controller;
        await controller.start();

        if (cancelled || token !== callMicGenerationRef.current) {
          if (callMicControllerRef.current === controller) {
            callMicControllerRef.current = null;
          }
          await controller.stop();
          if (!cancelled) setCallMicActive(false);
        }
      } catch (error) {
        if (!cancelled && token === callMicGenerationRef.current) {
          setCallMicActive(false);
          log.warn('Call-mode open microphone failed to start:', error);
        }
      }
    })();

    return () => {
      cancelled = true;
      callMicGenerationRef.current++;
      void stopCallMic();
    };
  }, [callMicCanStart, avatarEntityId, stopCallMic]);

  // Pulsing affordance for the "connecting" state.
  const pulseAnim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (connectionState === 'connecting') {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 0.35,
            duration: 700,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 700,
            useNativeDriver: true,
          }),
        ]),
      );
      loop.start();
      return () => loop.stop();
    }
    pulseAnim.setValue(1);
  }, [connectionState, pulseAnim]);

  // In-flight generation affordance (§2-4): GreetingBubble `preparing` (shimmer
  // + TypingIndicator) plus the "Preparing the opening…" caption. No streaming —
  // this shimmer is the sole latency affordance.
  const renderGreetingPreparing = useCallback(() => {
    return (
      <View style={styles.preparingWrap} testID="scenario-preparing">
        <GreetingBubble
          text=""
          charName={charName}
          userName={ownEntityName}
          theme={theme}
          state="preparing"
        />
        <ThemedText
          variant="muted"
          size={12}
          style={styles.preparingText}
          testID="scenario-preparing-text"
        >
          {t('scenario:preparingOpening')}
        </ThemedText>
      </View>
    );
  }, [charName, ownEntityName, theme, t]);

  // Header mood chip (opt-in). Nothing renders until the engine reports an
  // emotion vector — the chip "appears after the first turn" by design.
  const moodChipDisplay =
    showEmotionState && dominantEmotion
      ? getEmotionDisplay(dominantEmotion.emotion)
      : null;

  return (
    <ThemedView style={styles.container}>
      {!isReadyToShow && (
        <ThemedView
          style={[styles.loadingOverlay, styles.centered]}
          pointerEvents="none"
          testID="chat-detail-splash"
        >
          <ActivityIndicator size="large" color={theme?.colors.accent.primary} />
        </ThemedView>
      )}
      {avatarMode !== 'fullscreen' && (
      <ScreenHeader
        title={headerName}
        onTitlePress={partnerProfileId ? handleOpenPartnerProfile : undefined}
        titleRight={
          <View style={styles.titleRightRow}>
            {connectionState === 'connected' ? (
            <View
              style={styles.statusDotWrap}
              accessibilityRole="image"
              accessibilityLabel={t('statusConnected')}
            >
              <LinearGradient
                colors={[
                  (theme?.colors.status.success ?? '#10b981') + 'E6',
                  (theme?.colors.status.success ?? '#10b981') + '80',
                ]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[styles.statusDot, styles.statusDotOnline]}
              />
            </View>
          ) : connectionState === 'connecting' ? (
            <Animated.View
              style={[styles.statusDotWrap, { opacity: pulseAnim }]}
              accessibilityRole="image"
              accessibilityLabel={t('statusConnecting')}
            >
              <View style={[styles.statusDot, styles.statusDotConnecting]} />
            </Animated.View>
          ) : connectionState === 'error' ? (
            // 4-3 (D36): terminal failure — explicit red state. Must stay a
            // dedicated branch BEFORE the final else (which is the grey
            // offline dot and must not swallow unknown/error states).
            <View
              style={styles.statusDotWrap}
              accessibilityRole="image"
              accessibilityLabel={t('statusError')}
              testID="chat-detail-status-error"
            >
              <View style={[styles.statusDot, styles.statusDotError]} />
            </View>
          ) : (
            <View
              style={styles.statusDotWrap}
              accessibilityRole="image"
              accessibilityLabel={t('statusOffline')}
            >
              <LinearGradient
                colors={['#6b7280', '#9ca3af']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[styles.statusDot, styles.statusDotOffline]}
              />
            </View>
          )}

            {/* Mood chip (opt-in) — tap opens the combined character-state sheet. */}
            {moodChipDisplay && dominantEmotion ? (
              <TouchableOpacity
                onPress={openCharacterStateSheet}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={t('openCharacterState')}
                testID="chat-mood-chip"
                style={[
                  styles.moodChip,
                  {
                    borderColor: moodChipDisplay.color + '66',
                    backgroundColor: moodChipDisplay.color + '1A',
                  },
                ]}
              >
                <ThemedText size={11} numberOfLines={1}>
                  {moodChipDisplay.emoji} {t(moodChipDisplay.labelKey)}{' '}
                  {dominantEmotion.intensity.toFixed(1)}
                  {dominantEmotion.crystallized ? ' ✦' : ''}
                </ThemedText>
              </TouchableOpacity>
            ) : null}
          </View>
        }
        onBack={() => navigation.goBack()}
        left={
          partnerAvatar ? (
            <Avatar.Image
              size={36}
              source={{ uri: partnerAvatar }}
              style={styles.headerAvatar}
            />
          ) : (
            <LinearGradient
              colors={[
                (theme?.colors.accent.primary ?? '#7c3aed') + '33',
                theme?.colors.background.elevated ?? '#1e1e2e',
              ]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.headerAvatarFallback}
            >
              <ThemedText
                size={14}
                weight="bold"
                style={{ color: theme?.colors.accent.primary }}
              >
                {headerName.substring(0, 2).toUpperCase()}
              </ThemedText>
            </LinearGradient>
          )
        }
        right={
          <View style={styles.headerControlsRow}>
            <TouchableOpacity
              onPress={() => {
                hapticLightPress();
                handleEntityContextMenu();
              }}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              testID="chat-entity-menu-button"
            >
              <Icon
                name="dots-vertical"
                size={24}
                color={theme?.colors.text.primary}
              />
            </TouchableOpacity>
          </View>
        }
      />
      )}

      <Modal
        visible={menuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuVisible(false)}
      >
        <TouchableWithoutFeedback onPress={() => setMenuVisible(false)}>
          <View style={styles.menuOverlay}>
            <TouchableWithoutFeedback>
              <View style={styles.menuShell}>
                <LinearGradient
                  colors={[
                    theme!.colors.background.elevated,
                    theme!.colors.background.surface,
                  ]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 0, y: 1 }}
                  style={[StyleSheet.absoluteFill, styles.menuGradientRadius]}
                />
                <LinearGradient
                  colors={[theme!.colors.accent.primary + '12', 'transparent']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0.6 }}
                  style={[StyleSheet.absoluteFill, styles.menuGradientRadius]}
                  pointerEvents="none"
                />
                <LinearGradient
                  colors={[
                    theme!.colors.accent.primary + 'CC',
                    (theme!.colors.accent.secondary ?? theme!.colors.accent.primaryHover) + '66',
                    'transparent',
                  ]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.menuTopStripe}
                />
                {/* ── My Personas (the identity the user is acting as) ── */}
                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={handleOpenPersonaSwitcher}
                  activeOpacity={0.65}
                  testID="chat-persona-switcher"
                >
                  <View
                    style={[
                      styles.menuIconBadge,
                      { backgroundColor: theme!.colors.accent.primary + '1A' },
                    ]}
                  >
                    <Icon name="account-switch-outline" size={18} color={theme!.colors.accent.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <ThemedText size={15} weight="medium">
                      {t('myPersonas')}
                    </ThemedText>
                    <ThemedText variant="muted" size={11}>
                      {t('myPersonasCaption')}
                    </ThemedText>
                  </View>
                  <Icon name="chevron-right" size={18} color={theme!.colors.text.muted} />
                </TouchableOpacity>
                <View
                  style={[
                    styles.menuItemSeparator,
                    { backgroundColor: theme!.colors.border.default + '44' },
                  ]}
                />

                {/* ── Partner / Character (the OTHER participant) ── */}
                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={handlePartnerSettings}
                  activeOpacity={0.65}
                >
                  <View
                    style={[
                      styles.menuIconBadge,
                      { backgroundColor: (theme!.colors.accent.secondary ?? theme!.colors.accent.primaryHover) + '1A' },
                    ]}
                  >
                    <Icon
                      name="cog-outline"
                      size={18}
                      color={theme!.colors.accent.secondary ?? theme!.colors.accent.primaryHover}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <ThemedText size={15} weight="medium">
                      {t('partnerSettings')}
                    </ThemedText>
                    <ThemedText variant="muted" size={11}>
                      {t('partnerSettingsCaption', { name: headerName })}
                    </ThemedText>
                  </View>
                  <Icon name="chevron-right" size={18} color={theme!.colors.text.muted} />
                </TouchableOpacity>
                <View
                  style={[
                    styles.menuItemSeparator,
                    { backgroundColor: theme!.colors.border.default + '44' },
                  ]}
                />
                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={openChatSettings}
                  activeOpacity={0.65}
                  testID="chat-open-settings"
                >
                  <View
                    style={[
                      styles.menuIconBadge,
                      { backgroundColor: theme!.colors.accent.primary + '1A' },
                    ]}
                  >
                    <Icon
                      name="tune-variant"
                      size={18}
                      color={theme!.colors.accent.primary}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <ThemedText size={15} weight="medium">
                      {t('chatSettings')}
                    </ThemedText>
                    <ThemedText variant="muted" size={11}>
                      {t('chatSettingsCaption', { name: headerName })}
                    </ThemedText>
                  </View>
                  <Icon name="chevron-right" size={18} color={theme!.colors.text.muted} />
                </TouchableOpacity>
                <View
                  style={[
                    styles.menuItemSeparator,
                    { backgroundColor: theme!.colors.border.default + '44' },
                  ]}
                />
                {/* Authored-opening restart (contract 1.15.0, SELECT_GREETING):
                    re-opens the conversation on one of the card's openings —
                    the only path for a RETURNING conversation (has_first_mes
                    false) to get an opening at all. */}
                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={openOpeningPickerFromMenu}
                  activeOpacity={0.65}
                  testID="chat-restart-from-opening"
                >
                  <View
                    style={[
                      styles.menuIconBadge,
                      { backgroundColor: (theme!.colors.accent.secondary ?? theme!.colors.accent.primaryHover) + '1A' },
                    ]}
                  >
                    <Icon
                      name="restart"
                      size={18}
                      color={theme!.colors.accent.secondary ?? theme!.colors.accent.primaryHover}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <ThemedText size={15} weight="medium">
                      {t('restartFromOpening')}
                    </ThemedText>
                    <ThemedText variant="muted" size={11}>
                      {t('restartFromOpeningCaption', { name: headerName })}
                    </ThemedText>
                  </View>
                  <Icon name="chevron-right" size={18} color={theme!.colors.text.muted} />
                </TouchableOpacity>
                <View
                  style={[
                    styles.menuItemSeparator,
                    { backgroundColor: theme!.colors.border.default + '44' },
                  ]}
                />
                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={handleOpenBackgroundPicker}
                  activeOpacity={0.65}
                  testID="chat-set-background"
                >
                  <View
                    style={[
                      styles.menuIconBadge,
                      { backgroundColor: (theme!.colors.accent.secondary ?? theme!.colors.accent.primaryHover) + '1A' },
                    ]}
                  >
                    <Icon
                      name="wallpaper"
                      size={18}
                      color={theme!.colors.accent.secondary ?? theme!.colors.accent.primaryHover}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <ThemedText size={15} weight="medium">
                      {t('setBackground')}
                    </ThemedText>
                    <ThemedText variant="muted" size={11}>
                      {t('setBackgroundCaption')}
                    </ThemedText>
                  </View>
                  <Icon name="chevron-right" size={18} color={theme!.colors.text.muted} />
                </TouchableOpacity>
                <View
                  style={[
                    styles.menuItemSeparator,
                    { backgroundColor: theme!.colors.border.default + '44' },
                  ]}
                />
                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={handleOpenBubble}
                  activeOpacity={0.65}
                  testID="chat-open-bubble"
                >
                  <View
                    style={[
                      styles.menuIconBadge,
                      { backgroundColor: (theme!.colors.accent.secondary ?? theme!.colors.accent.primaryHover) + '1A' },
                    ]}
                  >
                    <Icon
                      name="chat-processing-outline"
                      size={18}
                      color={theme!.colors.accent.secondary ?? theme!.colors.accent.primaryHover}
                    />
                  </View>
                  <ThemedText size={15} weight="medium" style={{ flex: 1 }}>
                    {t('openBubble')}
                  </ThemedText>
                  <Icon name="chevron-right" size={18} color={theme!.colors.text.muted} />
                </TouchableOpacity>
                <View
                  style={[
                    styles.menuItemSeparator,
                    { backgroundColor: theme!.colors.border.default + '44' },
                  ]}
                />
                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={handleDisableToggle}
                  activeOpacity={0.65}
                  testID="chat-disable-toggle"
                >
                  <View
                    style={[
                      styles.menuIconBadge,
                      { backgroundColor: theme!.colors.status.error + '1A' },
                    ]}
                  >
                    <Icon
                      name={isDisabled ? 'shield-account-outline' : 'shield-off-outline'}
                      size={18}
                      color={theme!.colors.status.error}
                    />
                  </View>
                  <ThemedText size={15} weight="medium" style={{ flex: 1, color: theme!.colors.status.error }}>
                    {isDisabled ? t('enable') : t('disableTitle', { name: headerName })}
                  </ThemedText>
                </TouchableOpacity>
                <View
                  style={[
                    styles.menuItemSeparator,
                    { backgroundColor: theme!.colors.border.default + '44' },
                  ]}
                />
                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={handleDeleteEntity}
                  activeOpacity={0.65}
                >
                  <View
                    style={[
                      styles.menuIconBadge,
                      { backgroundColor: theme!.colors.status.error + '1A' },
                    ]}
                  >
                    <Icon name="delete-outline" size={18} color={theme!.colors.status.error} />
                  </View>
                  <ThemedText size={15} weight="medium" style={{ flex: 1, color: theme!.colors.status.error }}>
                    {t('deleteCharacter', { name: headerName })}
                  </ThemedText>
                </TouchableOpacity>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

      {/* Persona switcher — pick the persona to chat as, or create a new one */}
      <PersonaSwitcherModal
        visible={personaSwitcherVisible}
        activePersonaId={ownEntityId === 'user' ? null : ownEntityId}
        onSelect={handleSwitchPersona}
        onClose={() => setPersonaSwitcherVisible(false)}
      />

      {/* Message action sheet — long-press a bubble. Only the last message of
          the conversation may be deleted, so deletion is hidden otherwise. */}
      <MessageActionSheet
        visible={actionSheetMessage !== null}
        message={actionSheetMessage}
        isOwn={actionSheetMessage?.sender_entity_id === ownEntityId}
        partnerName={partnerName}
        isPinned={actionSheetMessage?.is_pinned ?? false}
        hideReactions
        hideForward
        canDelete={
          actionSheetMessage !== null &&
          displayMessages.length > 0 &&
          displayMessages[displayMessages.length - 1].id === actionSheetMessage.id
        }
        onAction={handleMessageAction}
        onReact={(emoji) => {
          if (actionSheetMessage) {
            handleReactToMessage(actionSheetMessage.id, emoji);
          }
        }}
        onClose={closeActionSheet}
      />

      {/* Forward picker — choose a character to forward the message to */}
      <ForwardPickerModal
        visible={forwardPickerVisible}
        ownEntityId={ownEntityId}
        messageText={forwardMessageText}
        onSelect={handleForwardSelect}
        onClose={() => setForwardPickerVisible(false)}
      />

      {/* Full-screen zoomable viewer — chat image bubbles + composer previews */}
      <ImageViewerModal
        visible={imageViewer.visible}
        imageUri={imageViewer.imageUri}
        onClose={closeImageViewer}
      />

      <View
        style={styles.keyboardAvoid}
      >
      {/* Entity chat background: cover image + dark scrim (dim/100) behind
          the message list. `transparency` is the image's own opacity — the
          scrim stays after it, and every chat element renders above this
          layer (there is no overlay mode). Bubbles are opaque cards, so they
          stay legible. */}
      {chatBackground?.source && (
        <View
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
          testID="chat-background-layer"
        >
          <Image
            source={chatBackground.source}
            style={[
              StyleSheet.absoluteFill,
              { opacity: chatBackground.transparency / 100 },
            ]}
            resizeMode="cover"
            testID="chat-background-image"
          />
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: '#000', opacity: chatBackground.dim / 100 },
            ]}
            testID="chat-background-scrim"
          />
        </View>
      )}

      {/* ── Avatar stage (avatar feature 3-3) ──────────────────────────────
          Three layouts, one lazily-created WebView (the component itself also
          guards, so `chat-only` renders nothing at all):
            side-by-side → stage occupies the top ~40%, chat the rest;
            fullscreen   → stage full-bleed behind a call-mode HUD, and the chat
                           collapses into the bottom-sheet transcript below.
          Fail-open: a stage failure keeps its poster (or nothing) and never
          blocks the chat surface. */}
      {/* One stage instance across both stage modes: side-by-side ↔ fullscreen
          is a layout change only (the WebView must not be recreated or
          re-seeded). */}
      {avatarMode === 'side-by-side' || avatarMode === 'fullscreen' ? (
        <View
          style={
            avatarMode === 'fullscreen'
              ? StyleSheet.absoluteFill
              : styles.avatarSplitStage
          }
          testID={
            avatarMode === 'fullscreen'
              ? 'chat-avatar-call-stage'
              : 'chat-avatar-split-stage'
          }
        >
          <AvatarStageWebView
            entityId={avatarEntityId}
            mode={avatarMode}
            posterUrl={partnerAvatar}
            testID="chat-avatar-stage"
          />
        </View>
      ) : null}

      <View
        style={[
          styles.chatBody,
          avatarMode === 'fullscreen' && styles.callTranscriptSheet,
          avatarMode === 'fullscreen' && !callTranscriptOpen && styles.callTranscriptSheetHidden,
        ]}
        pointerEvents={avatarMode === 'fullscreen' && !callTranscriptOpen ? 'none' : 'auto'}
        testID="chat-body-surface"
      >
      {avatarMode === 'fullscreen' && callTranscriptOpen ? (
        <View style={styles.callTranscriptHeader}>
          <TouchableOpacity
            onPress={() => {
              hapticLightPress();
              setCallTranscriptOpen(false);
            }}
            accessibilityRole="button"
            accessibilityLabel={t('avatar:hud.hideTranscript')}
            testID="call-transcript-close"
            style={[
              styles.callTranscriptClose,
              {
                backgroundColor: theme?.colors.background.surface + 'D9',
                borderColor: theme?.colors.border.default + '77',
              },
            ]}
          >
            <Icon name="chevron-down" size={18} color={theme?.colors.text.muted} />
            <ThemedText size={12} variant="muted">
              {t('avatar:hud.hideTranscript')}
            </ThemedText>
          </TouchableOpacity>
        </View>
      ) : null}
      <View
        style={[
          styles.content,
          !isReadyToShow && styles.hidden,
          // The input bar floats above the keyboard via translateY (visual
          // only). Translate the message list up by the SAME amount so both
          // move together — the list keeps its full height/scroll range (no
          // shrinking) and its bottom stays aligned with the input bar top.
          // Sending a message then scrolls to the list's end, which now sits
          // above the keyboard, making the new message the visible one.
          keyboardHeight > 0 && { transform: [{ translateY: -keyboardHeight }] },
        ]}
      >
        <FlatList
        style={{ flex: 1 }}
        ref={flatListRef}
          testID="chat-message-list"
          data={messagesWithDivider}
          renderItem={renderMessage}
          keyExtractor={item => item.id}
          contentContainerStyle={[styles.messageList, { flexGrow: 1 }]}
          ListFooterComponent={
            revealNote ? (
              <RevealNote key={revealNote.id} note={revealNote.note} />
            ) : null
          }
          ListEmptyComponent={
            // In-flight first generation → preparing shimmer instead of the hint.
            greetingPreparing ? (
              <View style={styles.emptyChat}>{renderGreetingPreparing()}</View>
            ) : // No first_mes → empty chat + the generate-greeting hint (enabled
            // in P2 — tapping opens the ScenarioGeneratorSheet). has_first_mes=false
            // is known only once the session surfaces it; before that we show
            // nothing (still loading). The copy differentiates a card with NO
            // authored opening from one whose opening was already delivered in
            // an earlier conversation for this character × persona (F4).
            emptyChatHintKey !== null ? (
              <View style={styles.emptyChat}>
                {/* No live greeting (D21 "start without an opening"): every
                    authored opening is previewable at 1/total, none live. */}
                {openingCarousel.greetings.length > 0 ? (
                  <View style={styles.emptyGreetingWrap}>
                    <AlternateGreetingSwiper
                      greetings={openingCarousel.greetings}
                      liveIndex={openingCarousel.liveIndex}
                      charName={charName}
                      userName={ownEntityName}
                      theme={theme!}
                      activeLabel={activeOpeningLabel}
                      interactive={canRegenerateGreeting}
                      onRegenerateSwipe={
                        canRegenerateGreeting
                          ? handleRegenerateGreeting
                          : undefined
                      }
                    />
                  </View>
                ) : null}
                <ThemedText variant="muted" size={13} style={styles.emptyChatHint}>
                  {emptyChatHintKey === 'greetingAlreadyShownHint'
                    ? t('scenario:greetingAlreadyShownHint')
                    : t('scenario:noGreetingHint')}
                </ThemedText>
                <EmptyChatCTA
                  variant="pill"
                  disabled={false}
                  onPress={openScenarioSheet}
                  theme={theme!}
                />
              </View>
            ) : null
          }
          onScroll={handleScroll}
          scrollEventThrottle={100}
          onMomentumScrollEnd={handleScrollEnd}
          onScrollEndDrag={handleScrollEnd}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[theme!.colors.accent.primary]}
              tintColor={theme!.colors.accent.primary}
              progressBackgroundColor={theme!.colors.background.surface}
            />
          }
          initialNumToRender={MESSAGES_PAGE_SIZE}
          maxToRenderPerBatch={MESSAGES_PAGE_SIZE}
          windowSize={21}
          onScrollToIndexFailed={() => {
            flatListRef.current?.scrollToEnd({ animated: false });
          }}
          onContentSizeChange={() => {
            if (!isReadyToShowRef.current) {
              // Initial load (data-driven effect owns the reveal). While not yet
              // revealed, keep re-pinning to the bottom on EVERY content-size
              // change: messages are chronological (oldest→newest) in a
              // non-inverted list and rows have variable height (images decode
              // async, later batches render after the first pass), so contentSize
              // grows several times before it's stable. Re-pinning each change
              // keeps the viewport anchored at the latest message.
              if (initialScrollTarget === 'bottom') {
                flatListRef.current?.scrollToEnd({ animated: false });
              }
            } else {
              // Post-reveal follow. The decision is CONTENT-SIZE driven, not
              // count driven: the list is a fixed window of the newest
              // MESSAGES_PAGE_SIZE rows, so once a conversation is that long an
              // incoming reply swaps the oldest row out and the row count never
              // grows — the old `length > messagesCountAtReveal` guard therefore
              // never fired again and the transcript stopped following the AI
              // (owner bug report). Row-less growth (an image decoding inside a
              // bubble, an edit re-wrapping text) needs the same corrective pin.
              // See shouldPinToLatestOnGrowth — it pins the user's own send and
              // the post-reveal settle window unconditionally, and otherwise
              // only when the user is already at/near the bottom.
              const settling =
                settleUntilRef.current !== 0 && Date.now() < settleUntilRef.current;
              const pin = shouldPinToLatestOnGrowth({
                nearBottom: isNearBottom.current,
                pendingOwnMessage: pendingOwnMessageScroll.current,
                settling,
              });
              if (!pin) {
                return;
              }
              if (settling) {
                // Inside the reveal settle window: snap (no animation) on every
                // content change and keep the window open.
                flatListRef.current?.scrollToEnd({ animated: false });
                return;
              }
              // Settle window done — clear it.
              if (settleUntilRef.current !== 0) {
                settleUntilRef.current = 0;
              }
              if (pendingOwnMessageScroll.current) {
                // A message was just sent — always reveal it above the keyboard.
                pendingOwnMessageScroll.current = false;
                isNearBottom.current = true;
              }
              // Wait for the keyboard margin to apply before scrolling so the
              // new message lands above the keyboard, not behind it.
              if (keyboardVisibleRef.current) {
                scheduleRaf(() => {
                  scheduleRaf(() => {
                    flatListRef.current?.scrollToEnd({ animated: true });
                  });
                });
              } else {
                flatListRef.current?.scrollToEnd({ animated: true });
              }
            }
          }}
        />

        {greetingPreparing && messages.length > 0 && renderGreetingPreparing()}
        {isTyping && <TypingIndicator theme={theme} mode="text" />}
        {isRecording && <TypingIndicator theme={theme} mode="audio" />}

        {showScrollToBottom && (
          <TouchableOpacity
            style={[
              styles.scrollToBottomButton,
              { backgroundColor: theme?.colors.accent.primary },
            ]}
            onPress={() => {
              hapticLightPress();
              flatListRef.current?.scrollToEnd({ animated: true });
            }}
            activeOpacity={0.8}
          >
            <Icon
              name="chevron-down"
              size={24}
              color={theme?.colors.background.base}
            />
          </TouchableOpacity>
        )}

</View>

{isLocked ? (
        // Store-variant lock (plan 7-14 V3): neutral copy, NO CTA/link/steering.
        // Reuses the composer-slot container (same trade as the disabled banner):
        // nothing can be sent while locked, so the composer is replaced.
        <View
          style={[styles.disabledBanner, styles.lockedBanner, { paddingBottom: safeBottom + 14 }]}
          testID="locked-entity-banner"
        >
          <Icon name="lock-outline" size={18} color={theme?.colors.text.muted} />
          <ThemedText variant="muted" size={13} style={styles.disabledBannerText}>
            {t('lockedBanner')}
          </ThemedText>
        </View>
      ) : isDisabled ? (
        <View style={[styles.disabledBanner, { paddingBottom: safeBottom + 14 }]}>
          <Icon name="shield-off-outline" size={18} color={theme?.colors.status.error} />
          <ThemedText variant="muted" size={13} style={styles.disabledBannerText}>
            {t('disabledBanner')}
          </ThemedText>
        </View>
      ) : sessionFailed ? (
        // 4-3 (D36): terminal session-failure card. Reuses the disabledBanner
        // visual (same container tokens, composer slot) with column layout for
        // the hint + action rows. The composer is unreachable while the
        // session is failed (nothing can be sent), so it is replaced here —
        // same trade the disabled banner already makes.
        <View
          style={[styles.disabledBanner, styles.sessionErrorBanner, { paddingBottom: safeBottom + 14 }]}
          testID="session-error-card"
        >
          <View style={styles.sessionErrorRow}>
            <Icon name="alert-circle-outline" size={18} color={theme?.colors.status.error} />
            <ThemedText variant="muted" size={13} style={styles.disabledBannerText}>
              {t('sessionErrorBanner', { name: headerName })}
            </ThemedText>
          </View>
          {sessionFailed.ingestionHint ? (
            <View style={styles.sessionErrorRow}>
              <Icon name="sync-alert" size={18} color={theme?.colors.status.warning} />
              <ThemedText variant="muted" size={13} style={styles.disabledBannerText}>
                {t('sessionErrorSyncHint')}
              </ThemedText>
              <TouchableOpacity
                onPress={handleSyncAndRetry}
                style={styles.sessionErrorActionButton}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={t('sessionErrorSyncNow')}
                testID="session-error-sync"
              >
                <ThemedText size={13} weight="bold" style={styles.sessionErrorAction}>
                  {t('sessionErrorSyncNow')}
                </ThemedText>
              </TouchableOpacity>
            </View>
          ) : null}
          <View style={styles.sessionErrorRow}>
            <TouchableOpacity
              onPress={handleSessionRetry}
              style={styles.sessionErrorActionButton}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={t('retry')}
              testID="session-error-retry"
            >
              <ThemedText size={13} weight="bold" style={styles.sessionErrorAction}>
                {t('retry')}
              </ThemedText>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              style={styles.sessionErrorActionButton}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={t('back')}
              testID="session-error-back"
            >
              <ThemedText size={13} weight="bold" style={styles.sessionErrorAction}>
                {t('back')}
              </ThemedText>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <ChatInputBar
          ref={chatInputBarRef}
          onSendText={handleSendTextMessage}
          onSendAudio={handleSendAudioMessage}
          onSendImages={handleSendImages}
          onPreviewImage={handlePreviewPickedImage}
          disabled={connectionState !== 'connected'}
          entityId={ownEntityId}
          showScenarioButton={!hasFirstMes}
          onScenarioPress={openScenarioSheet}
          replyTo={
            MESSAGE_REPLY_ENABLED && replyToMessage
              ? {
                  id: replyToMessage.id,
                  senderName:
                    replyToMessage.sender_entity_id === ownEntityId
                      ? ownEntityName
                      : partnerName,
                  content: replyToMessage.content || '',
                }
              : null
          }
          onCancelReply={handleCancelReply}
        />
      )}
      </View>

      {/* Call-mode HUD renders above the transcript sheet so its own mic and
          transcript controls stay reachable while the sheet is open. */}
      {avatarMode === 'fullscreen' ? (
        <CallModeHUD
          characterName={headerName}
          onExit={() => {
            setCallTranscriptOpen(false);
            avatarStageActions.exitFullscreen(avatarEntityId);
          }}
          onToggleTranscript={() => setCallTranscriptOpen(open => !open)}
          transcriptOpen={callTranscriptOpen}
          micActive={callMicActive}
          micMuted={callMicMuted}
          micDisabled={isDisabled || isLocked || connectionState !== 'connected'}
          onToggleMic={handleToggleCallMic}
          testID="chat-avatar-call-hud"
        />
      ) : null}

      {/* Local Silero speech model gate for call-mode open microphone. Shown
          when the entity's STT VAD slot is `local` and the model is missing,
          downloading, or failed; the open-mic stream waits until it is ready. */}
      {avatarMode === 'fullscreen' ? (
        <View style={styles.callVadPromptWrap} pointerEvents="box-none">
          <LocalVadModelPrompt
            visible={callVadPromptVisible}
            state={localVadModelState}
            onDownload={handleCallVadDownload}
            onDismiss={handleCallVadDismiss}
            onRetry={handleCallVadRetry}
          />
        </View>
      ) : null}

      {/* ── Mode pill (avatar 3-3 step 5) ──────────────────────────────────
          Bottom-corner switcher; visibility/enabled come from the shared
          `resolveModeSwitcher` (hidden under avatarsOff, disabled with zero
          appearances). In call mode the HUD carries the affordances, so the
          pill only shows on the chat surfaces. */}
      {avatarEntityId && avatarMode !== 'fullscreen' && avatarAppearanceCount > 0 && !avatarAvatarsOff ? (
        <View style={styles.modePillWrap} pointerEvents="box-none">
          <ModePill
            entityId={avatarEntityId}
            mode={avatarMode}
            onAddAppearance={() => {
              navigation.navigate('AvatarSettings');
            }}
            testID="chat-avatar-mode-pill"
          />
        </View>
      ) : null}

      {/* Chat settings (tts-voice-ux Phase 5) — per-conversation display
          options: the opt-in "Show emotional state" toggle + the entry into
          the combined character-state sheet. */}
      <ChatSettingsSheet
        visible={chatSettingsVisible}
        onClose={() => setChatSettingsVisible(false)}
        showEmotionState={showEmotionState}
        onToggleShowEmotionState={toggleShowEmotionState}
        onOpenCharacterState={openCharacterStateSheet}
        characterName={headerName}
      />

      {/* Combined character state — ONE surface: State | Memories | Knowledge.
          Mounted once; the Memories/Knowledge tabs only fetch when activated. */}
      <CharacterStateSheet
        visible={stateSheetVisible}
        onClose={closeCharacterStateSheet}
        entityId={chatEntityId}
        partnerEntityId={ownEntityId}
        characterName={headerName}
        avatarUri={partnerAvatar}
        emotion={emotionState}
        dominant={dominantEmotion}
        derived={emotionDerived}
        emotionLoading={emotionLoading}
        emotionError={emotionError}
        onRefreshEmotion={handleRefreshEmotion}
        vocalExpressiveness={partnerProfile?.vocal_expressiveness}
      />

      {/* Scenario generator bottom sheet (§2-4) — paper Modal+Portal (§A18).
          Generate collapses the sheet and dispatches GENERATE_GREETING /
          START_NEW_SCENARIO (replace vs restart) via handleScenarioGenerate. */}
      <ScenarioGeneratorSheet
        open={scenarioSheetOpen}
        onClose={closeScenarioSheet}
        onGenerate={handleScenarioGenerate}
      />

      {/* Authored-opening picker (contract 1.15.0, SELECT_GREETING). `first` is
          offered once for a genuinely new conversation; `restart` is the menu
          action. Selecting dispatches SELECT_GREETING and reconciles from the
          response (replace-in-place or new interaction). */}
      <GreetingPickerSheet
        open={openingPickerMode !== null}
        mode={openingPickerMode ?? 'first'}
        characterName={charName}
        scenario={partnerProfile?.scenario}
        options={openingOptions}
        selectedIndex={
          openingPickerMode === 'restart'
            ? activeOpening?.index ?? null
            : openingPickerMode === 'first'
              ? 0
              : null
        }
        busy={openingApplying}
        used={isTranscriptUsed(messages)}
        userName={ownEntityName}
        onSelect={handleOpeningPick}
        onDismiss={dismissOpeningPicker}
      />
      </View>
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  keyboardAvoid: {
    flex: 1,
    // Clip the translated-up message list at the header's bottom edge so the
    // conversation never bleeds over the header when the keyboard is open.
    overflow: 'hidden',
  },
  centered: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  content: {
    flex: 1,
  },
  hidden: {
    opacity: 0,
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 10,
  },
  messageList: {
    paddingVertical: 8,
  },
  greetingWrap: {
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  preparingWrap: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  preparingText: {
    marginTop: 4,
    marginLeft: 4,
  },
  scenarioPillRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 6,
  },
  emptyChat: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingBottom: 48,
  },
  emptyGreetingWrap: {
    alignSelf: 'stretch',
    marginBottom: 16,
  },
  emptyChatHint: {
    textAlign: 'center',
    marginBottom: 12,
  },
  headerAvatar: {
    marginRight: 8,
  },
  headerAvatarFallback: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
  },
  statusDotWrap: {
    marginLeft: 2,
  },
  titleRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  moodChip: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1,
    maxWidth: 132,
  },
  statusDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  // Semantic "connected" dot (review): success green instead of brand violet.
  statusDotOnline: {
    shadowColor: '#10b981',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 4,
    elevation: 3,
  },
  // Amber "session initializing" dot (D1-7 third state); the Animated.View
  // wrapping it pulses opacity while connecting.
  statusDotConnecting: {
    backgroundColor: '#f59e0b',
  },
  // Red "terminal session failure" dot (4-3 / D36 fourth state).
  statusDotError: {
    backgroundColor: '#ef4444',
  },
  statusDotOffline: {
    opacity: 0.85,
  },
  headerControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  scrollToBottomButton: {
    position: 'absolute',
    right: 16,
    bottom: 80,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  menuOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
  },
  menuShell: {
    width: 260,
    marginTop: 56,
    marginRight: 8,
    borderRadius: 14,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 10,
    overflow: 'hidden',
  },
  menuGradientRadius: {
    borderRadius: 14,
  },
  menuTopStripe: {
    height: 2,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 13,
    paddingHorizontal: 16,
    gap: 12,
  },
  menuIconBadge: {
    width: 34,
    height: 34,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  menuItemSeparator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 62,
  },
  disabledBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: 'rgba(220, 38, 38, 0.12)',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(220, 38, 38, 0.3)',
  },
  disabledBannerText: {
    flex: 1,
  },
  // Store-variant lock banner (7-14 V3): NEUTRAL tint (not the red disabled
  // treatment) — the user did NOT disable this entity; its provider simply
  // isn't offered by this build. No CTA/link/steering.
  lockedBanner: {
    backgroundColor: 'rgba(124, 58, 237, 0.10)',
    borderTopColor: 'rgba(124, 58, 237, 0.28)',
  },
  // 4-3 (D36): terminal session-failure card — applied ON TOP of
  // disabledBanner (same container tokens); only switches the row layout to a
  // column stack so the hint + action rows fit the composer slot.
  sessionErrorBanner: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 10,
  },
  sessionErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sessionErrorActionButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(220, 38, 38, 0.18)',
  },
  sessionErrorAction: {
    color: '#ef4444',
  },
  // ── Avatar stage layouts (avatar feature 3-3) ──────────────────────────
  // Side-by-side: the stage takes the top ~40%, the chat body the rest.
  avatarSplitStage: {
    height: '40%',
    width: '100%',
  },
  // The chat body is the existing message list + composer. In the default and
  // split layouts it simply fills the remaining space.
  chatBody: {
    flex: 1,
  },
  // Call mode: the chat collapses into a bottom-sheet transcript over the
  // full-bleed stage. `callTranscriptSheetHidden` keeps it mounted (so the
  // composer and scroll position survive) but off-screen.
  callTranscriptSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '52%',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    overflow: 'hidden',
    backgroundColor: 'rgba(10, 12, 20, 0.92)',
  },
  callTranscriptHeader: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 8,
    paddingBottom: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  callTranscriptClose: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  callTranscriptSheetHidden: {
    transform: [{ translateY: '108%' }],
  },
  modePillWrap: {
    position: 'absolute',
    right: 12,
    bottom: 84,
    alignItems: 'flex-end',
  },
  callVadPromptWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    top: 96,
    zIndex: 30,
  },
});
