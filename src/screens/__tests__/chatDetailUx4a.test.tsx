/**
 * ChatDetailScreen — UX-4-A (owner D12 + 2-5 §8 app checklist).
 *
 * The engine authors the user-POV copy of a reply generated while the app was
 * backgrounded; the open chat must (1) re-read its message window when the app
 * returns to the foreground AND on session (re-)start, and (2) drop the
 * "typing…" indicator on that refetch and whenever the session is
 * suspended/closed (no stuck typing bubble).
 */
import React from 'react';
import { DeviceEventEmitter, NativeModules } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ChatDetailScreen } from '../ChatDetailScreen';
import EntitySessionService from '../../services/EntitySessionService';
import AudioPlayer from '../../services/AudioPlayer';
import AudioRecorder from '../../services/AudioRecorder';
import { startAudioStream } from '../../services/streaming/streamingService';
import { loadDevCallMicFeed } from '../../services/devCallMicFeed';
import { resetCallMicPrefsForTests } from '../../services/callModeMicPrefs';
import { resetCallAudioSessionForTests } from '../../services/callAudioSession';
import {
  resetLocalVadModelServiceForTests,
  setLocalVadModelClientForTests,
  setLocalVadModelPollIntervalForTests,
} from '../../services/vad/localVadModelService';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  markPlaybackStarted,
  resetPlaybackTrackingForTests,
} from '../../services/playbackTrackingStore';
import { avatarStageActions, resetAvatarStageStore } from '../../store/avatarStageStore';
import {
  getReplyMode as readStoredReplyMode,
  setReplyMode as writeStoredReplyMode,
} from '../../services/engine/repositories/chatConversationSettings';

const THEME = {
  colors: {
    accent: {
      primary: '#7c3aed',
      secondary: '#a78bfa',
      primaryHover: '#6d28d9',
      secondaryHover: '#8b5cf6',
    },
    background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e', hover: '#1a1a2e' },
    border: { default: '#333333', focus: '#7c3aed', hover: '#444', accent: '#7c3aed' },
    text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
    status: { error: '#ef4444', success: '#22c55e', warning: '#f59e0b', info: '#3b82f6' },
    gradients: { primary: '', secondary: '', surface: '' },
    glass: {
      cardOpacity: 0.5,
      glowOpacity: 0.08,
      glowRadius: 14,
      borderGradientStart: 'rgba(255,255,255,0.4)',
      borderGradientEnd: 'rgba(167,139,250,0.4)',
    },
    typography: { headerOpacity: 1, subtextOpacity: 0.7, captionOpacity: 0.5 },
  },
} as any;

const mockLifecycleHandlers: Array<(state: string) => void> = [];

jest.mock('react-native-applifecycle', () => ({
  AppLifecycle: {
    addEventListener: (_event: string, handler: (state: string) => void) => {
      mockLifecycleHandlers.push(handler);
      return {
        remove: () => {
          const at = mockLifecycleHandlers.indexOf(handler);
          if (at >= 0) mockLifecycleHandlers.splice(at, 1);
        },
      };
    },
    currentState: 'active',
    isAvailable: true,
  },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../contexts/AppToastContext', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));

jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: null }),
}));

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    useNavigation: () => ({ navigate: jest.fn() }),
    useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]),
  };
});

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../../utils/haptics', () => ({
  hapticLightPress: jest.fn(),
}));

jest.mock('react-native-linear-gradient', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ children, style, ...props }: any) =>
    React.createElement(View, { style, ...props }, children);
});

jest.mock('react-native-paper', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    Provider: ({ children }: any) => children,
    Avatar: { Image: (props: any) => React.createElement(View, props) },
  };
});

jest.mock('../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({ theme: THEME }),
}));

jest.mock('../../contexts/AppAlertContext', () => ({
  useAppAlert: () => ({ showAlert: jest.fn() }),
}));

jest.mock('../../contexts/SyncConnectionContext', () => ({
  useSyncConnection: () => ({ isConnected: true }),
}));

const mockActiveSessions = new Map<string, any>();
const mockStartSession = jest.fn().mockResolvedValue(undefined);

jest.mock('../../contexts/EntitySessionContext', () => ({
  useEntitySession: () => ({
    isSessionActive: () => true,
    activeSessions: mockActiveSessions,
    startInteractionSession: (...args: any[]) => mockStartSession(...args),
    stopInteractionSession: jest.fn(),
    clearFailedSession: jest.fn().mockResolvedValue(undefined),
  }),
}));

jest.mock('../../services/EntitySessionService', () => {
  const { EventEmitter } = require('eventemitter3');
  const svc = new EventEmitter();
  svc.generateGreeting = jest.fn();
  svc.startNewScenario = jest.fn();
  svc.selectGreeting = jest.fn();
  svc.getInteractionSession = jest.fn().mockReturnValue(null);
  svc.setReplyMode = jest.fn().mockResolvedValue(undefined);
  svc.sendPlaybackSignal = jest.fn().mockResolvedValue(undefined);
  svc.sendCallInterrupted = jest.fn().mockResolvedValue(undefined);
  svc.isTranscriptionFailed = jest.fn().mockReturnValue(false);
  svc.isIngestionSessionError = jest.fn().mockReturnValue(false);
  svc.registerOpenConversation = jest.fn();
  svc.unregisterOpenConversation = jest.fn();
  svc.getPendingMessages = jest.fn().mockReturnValue([]);
  svc.getPendingMessage = jest.fn().mockReturnValue(null);
  svc.reconcilePendingMessages = jest.fn();
  svc.clearPendingMessages = jest.fn();
  svc.patchPendingMessage = jest.fn();
  svc.sendTextMessage = jest.fn().mockResolvedValue(undefined);
  svc.newAudioMessage = jest.fn().mockResolvedValue(undefined);
  svc.sendAudioMessageWithTranscription = jest.fn().mockResolvedValue(undefined);
  svc.sendCombinedMessage = jest.fn().mockResolvedValue(undefined);
  svc.setCallModeActive = jest.fn();
  return {
    __esModule: true,
    EntitySessionService: svc,
    default: svc,
    isIngestionSessionError: jest.fn().mockReturnValue(false),
  };
});

jest.mock('../../services/engine/repositories/chatConversationSettings', () => ({
  getReplyMode: jest.fn().mockResolvedValue('realistic'),
  setReplyMode: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/AudioPlayer', () => {
  const mockSubscribers = new Set();
  const mockState = {
    messageId: null,
    entityId: null,
    drivesAvatar: false,
    durationSeconds: 0,
    position: 0,
  };
  const mockEmit = (payload: any) => {
    for (const listener of [...mockSubscribers]) (listener as any)(payload);
  };
  const mockPlayer = {
    __subscribers: mockSubscribers,
    __state: mockState,
    __emitState: (messageId: any, playing: any, reason: any, positionSeconds?: number) =>
      mockEmit({
        kind: 'state',
        playing,
        reason,
        messageId,
        entityId: mockState.entityId,
        drivesAvatar: mockState.drivesAvatar,
        durationSeconds: mockState.durationSeconds,
        at: Date.now(),
        ...(typeof positionSeconds === 'number' ? { positionSeconds } : {}),
      }),
    isMessageLoaded: jest.fn((id: any) => mockState.messageId === id),
    loadAudioForMessage: jest.fn(async (id: any, _base64: any, _mime: any, role: any) => {
      const previous = {
        messageId: mockState.messageId,
        entityId: mockState.entityId,
        drivesAvatar: mockState.drivesAvatar,
        durationSeconds: mockState.durationSeconds,
      };
      if (previous.messageId && previous.messageId !== id) {
        mockEmit({
          kind: 'state',
          playing: false,
          reason: 'stopped',
          messageId: previous.messageId,
          entityId: previous.entityId,
          drivesAvatar: previous.drivesAvatar,
          durationSeconds: previous.durationSeconds,
          positionSeconds: mockState.position,
          cause: 'replaced',
          at: Date.now(),
        });
      }
      mockState.messageId = id;
      mockState.entityId = role?.entityId ?? null;
      mockState.drivesAvatar = role?.drivesAvatar === true;
      mockState.durationSeconds = 1.5;
      // The real player claims the id before TrackPlayer.reset(), which emits
      // a stopped state for the loading message before resume.
      mockEmit({
        kind: 'state',
        playing: false,
        reason: 'stopped',
        messageId: id,
        entityId: mockState.entityId,
        drivesAvatar: mockState.drivesAvatar,
        durationSeconds: 0,
        at: Date.now(),
      });
      mockEmit({
        kind: 'loaded',
        playing: false,
        reason: 'loaded',
        messageId: id,
        entityId: mockState.entityId,
        drivesAvatar: mockState.drivesAvatar,
        durationSeconds: mockState.durationSeconds,
        at: Date.now(),
      });
    }),
    resume: jest.fn(async () => {
      mockEmit({
        kind: 'state',
        playing: true,
        reason: 'playing',
        messageId: mockState.messageId,
        entityId: mockState.entityId,
        drivesAvatar: mockState.drivesAvatar,
        durationSeconds: mockState.durationSeconds,
        at: Date.now(),
      });
    }),
    stop: jest.fn(async (cause: any = 'other') => {
      mockEmit({
        kind: 'state',
        playing: false,
        reason: 'stopped',
        messageId: mockState.messageId,
        entityId: mockState.entityId,
        drivesAvatar: mockState.drivesAvatar,
        durationSeconds: mockState.durationSeconds,
        positionSeconds: mockState.position,
        cause,
        at: Date.now(),
      });
      mockState.messageId = null;
      mockState.entityId = null;
      mockState.drivesAvatar = false;
      mockState.durationSeconds = 0;
      mockState.position = 0;
    }),
    stopSessionAudio: jest.fn(async (cause: any = 'other') => {
      if (!mockState.messageId) return;
      mockEmit({
        kind: 'state',
        playing: false,
        reason: 'stopped',
        messageId: mockState.messageId,
        entityId: mockState.entityId,
        drivesAvatar: mockState.drivesAvatar,
        durationSeconds: mockState.durationSeconds,
        positionSeconds: mockState.position,
        cause,
        at: Date.now(),
      });
      mockState.messageId = null;
      mockState.entityId = null;
      mockState.drivesAvatar = false;
      mockState.durationSeconds = 0;
      mockState.position = 0;
    }),
    getPosition: jest.fn(async () => mockState.position),
    getProgress: jest.fn(async () => ({
      position: mockState.position,
      duration: mockState.durationSeconds,
      buffered: 0,
    })),
    subscribePlayback: jest.fn((listener: any) => {
      mockSubscribers.add(listener);
      return () => mockSubscribers.delete(listener);
    }),
  };
  return { __esModule: true, default: mockPlayer };
});

jest.mock('../../services/EntityEmojiActionService', () => ({
  __esModule: true,
  default: {
    seedDefaults: jest.fn().mockResolvedValue(undefined),
    resolveMessageActions: jest.fn().mockResolvedValue({
      hasActions: false,
      substitutedText: '',
      effects: null,
    }),
  },
}));

jest.mock('../../services/streaming/streamingService', () => ({
  __esModule: true,
  startAudioStream: jest.fn(async () => ({
    entityId: 'char-entity',
    feedAudio: jest.fn(),
    stop: jest.fn(async () => undefined),
  })),
  default: { startAudioStream: jest.fn() },
}));

jest.mock('../../services/AudioRecorder', () => ({
  __esModule: true,
  ANDROID_AUDIO_SOURCE_VOICE_RECOGNITION: 6,
  ANDROID_AUDIO_SOURCE_VOICE_COMMUNICATION: 7,
  default: {
    startRecording: jest.fn(async () => undefined),
    stopRecording: jest.fn(async () => ({
      data: '',
      mimeType: 'audio/wav',
      duration: 0,
    })),
    subscribeLivePcm: jest.fn(() => () => undefined),
    getRecordingStatus: jest.fn(() => false),
    setAndroidAudioSource: jest.fn(),
  },
}));

jest.mock('../../services/devCallMicFeed', () => ({
  __esModule: true,
  loadDevCallMicFeed: jest.fn(async () => null),
  default: jest.fn(async () => null),
}));

jest.mock('../../services/ChatPreferencesService', () => ({
  __esModule: true,
  default: {
    getReplyMode: jest.fn().mockResolvedValue('realistic'),
    setReplyMode: jest.fn().mockResolvedValue(undefined),
    getGlobalImpersonatedEntity: jest.fn().mockResolvedValue(null),
    setGlobalImpersonatedEntity: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../services/ChatBackgroundService', () => ({
  __esModule: true,
  default: {
    loadChatBackground: jest
      .fn()
      .mockResolvedValue({ ref: null, dim: 40, transparency: 100, source: null }),
  },
}));

jest.mock('../../services/engine/repositories/conversation_messages', () => ({
  getConversationMessagesByParticipantKey: jest.fn().mockResolvedValue([]),
  getRecentConversationMessages: jest.fn().mockResolvedValue([]),
  updateConversationMessage: jest.fn().mockResolvedValue(undefined),
  getConversationMessage: jest.fn().mockResolvedValue(null),
  getConversationMessageAudioBase64: jest.fn().mockResolvedValue('QUJDRA=='),
  deleteConversationMessage: jest.fn().mockResolvedValue(undefined),
  markConversationMessagesRead: jest.fn().mockResolvedValue(0),
  markConversationMessagesUnread: jest.fn().mockResolvedValue(0),
  getUnreadCountByParticipantKeys: jest.fn().mockResolvedValue(new Map()),
}));

jest.mock('../../services/engine/repositories/characters', () => ({
  getPrimaryImage: jest.fn().mockResolvedValue(null),
  getCharacterProfile: jest.fn().mockResolvedValue(null),
  imageToDataURL: jest.fn().mockReturnValue(null),
}));

jest.mock('../../services/engine/repositories/entities', () => ({
  getAllEntities: jest.fn().mockResolvedValue([]),
  deleteEntity: jest.fn().mockResolvedValue(undefined),
  getEntity: jest.fn().mockResolvedValue(null),
  getEntityModuleMapping: jest.fn().mockResolvedValue(null),
}));

jest.mock('../../services/engine/repositories/modules', () => ({
  getSTTConfig: jest.fn().mockResolvedValue(null),
}));

jest.mock('../../services/engine/repositories/interactions', () => ({
  deriveParticipantKey: jest.fn().mockReturnValue('pk'),
  deriveScopeFromParticipants: jest.fn().mockReturnValue('one_on_one'),
}));

jest.mock('../../components/themed/ScreenHeader', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ScreenHeader: () => React.createElement(View, { testID: 'screen-header-mock' }),
  };
});

jest.mock('../../components/themed/ThemedView', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ThemedView: ({ children, style, ...props }: any) =>
      React.createElement(View, { style, ...props }, children),
  };
});

jest.mock('../../components/themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, style, ...props }: any) =>
      React.createElement(Text, { style, ...props }, children),
  };
});

jest.mock('../../components/chat/ChatBubble', () => ({
  __esModule: true,
  ChatBubble: (props: any) => {
    const store = (globalThis as any).__chatBubbleProps || {};
    store[props.message.id] = props;
    (globalThis as any).__chatBubbleProps = store;
    const React = require('react');
    const { View } = require('react-native');
    return React.createElement(View, {
      testID: `chat-bubble-${props.message.id}`,
    });
  },
  isPartnerMessage: (m: any, own: string) => m.sender_entity_id !== own,
  indicatesAudio: (m: any) =>
    !!m &&
    (m.message_type === 'audio' ||
      m.message_type === 'combined' ||
      !!m.audio_data ||
      !!m.audio_mime_type),
}));

jest.mock('../../components/avatar/AvatarStageWebView', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    AvatarStageWebView: (props: any) =>
      React.createElement(View, { testID: 'avatar-stage-webview-mock', ...props }),
  };
});

jest.mock('../../components/avatar/CallModeHUD', () => {
  const React = require('react');
  const { View, TouchableOpacity } = require('react-native');
  return {
    __esModule: true,
    CallModeHUD: (props: any) => {
      (globalThis as any).__callHudProps = props;
      return React.createElement(
        View,
        { testID: 'call-hud-mock' },
        React.createElement(TouchableOpacity, {
          testID: 'call-hud-transcript-toggle',
          onPress: props.onToggleTranscript,
        }),
        React.createElement(TouchableOpacity, {
          testID: 'call-hud-exit',
          onPress: props.onExit,
        }),
        React.createElement(TouchableOpacity, {
          testID: 'call-hud-mic',
          onPress: props.onToggleMic,
        }),
      );
    },
  };
});

jest.mock('../../components/avatar/ModePill', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ModePill: () => React.createElement(View, { testID: 'mode-pill-mock' }),
  };
});

jest.mock('../../components/chat/ChatInputBar', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ChatInputBar: (props: any) =>
      React.createElement(View, { testID: 'chat-input-mock', ...props }),
  };
});

jest.mock('../../components/chat/TypingIndicator', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    TypingIndicator: () =>
      React.createElement(View, { testID: 'typing-indicator-mock' }),
  };
});

jest.mock('../../components/chat/NewMessagesDivider', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    NewMessagesDivider: (props: any) => {
      (globalThis as any).__newMessagesDividerProps = props;
      return React.createElement(View, { testID: 'new-messages-divider-mock' });
    },
  };
});

jest.mock('../../components/emoji/EmojiPickerInline', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    EmojiPickerInline: () =>
      React.createElement(View, { testID: 'emoji-picker-mock' }),
  };
});

jest.mock('../../components/chat/AlternateGreetingSwiper', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    AlternateGreetingSwiper: (props: any) =>
      React.createElement(View, { testID: 'greeting-swiper-mock', ...props }),
    parseAlternateGreetings: () => [],
  };
});

jest.mock('../../components/chat/GreetingBubble', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    GreetingBubble: ({ state, ...props }: any) =>
      React.createElement(View, {
        testID: `greeting-bubble-${state ?? 'arrived'}`,
        ...props,
      }),
  };
});

jest.mock('../../components/chat/ScenarioGeneratorSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    ScenarioGeneratorSheet: (props: any) =>
      React.createElement(View, { testID: 'scenario-generator-sheet', ...props }),
  };
});

jest.mock('../../components/chat/GreetingPickerSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    GreetingPickerSheet: (props: any) =>
      React.createElement(View, { testID: 'greeting-picker-sheet', ...props }),
  };
});

jest.mock('../../components/themed/ThemedButton', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({ label, onPress, disabled, testID, ...props }: any) =>
      React.createElement(
        View,
        {
          onPress: () => onPress?.(),
          accessibilityState: { disabled: !!disabled },
          testID,
          accessibilityRole: 'button',
          ...props,
        },
        React.createElement(Text, { testID: `${testID}-label` }, label),
      ),
  };
});

const {
  getRecentConversationMessages,
} = require('../../services/engine/repositories/conversation_messages');

const ownEntityId = 'user-entity';
const partnerEntityId = 'char-entity';
const INTERACTION_ID = 'ix-test';

const route = {
  key: 'chat-detail-1',
  name: 'ChatDetail',
  params: {
    interactionId: INTERACTION_ID,
    participantKey: 'pk',
    participantIds: [ownEntityId, partnerEntityId],
    entityId: ownEntityId,
    entityName: 'Draconia Malfoy',
  },
} as any;
const navigation = { goBack: jest.fn(), navigate: jest.fn() } as any;

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function renderScreen() {
  const utils = await render(
    <ChatDetailScreen route={route} navigation={navigation} />,
  );
  await flush();
  return utils;
}

async function startTyping(utils: any) {
  await act(async () => {
    EntitySessionService.emit(
      'typing:indicator',
      INTERACTION_ID,
      partnerEntityId,
      true,
    );
  });
  expect(utils.getByTestId('typing-indicator-mock')).toBeTruthy();
}

describe('ChatDetailScreen — UX-4-A refetch + typing reset', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLifecycleHandlers.length = 0;
    mockActiveSessions.clear();
    mockStartSession.mockResolvedValue(undefined);
    getRecentConversationMessages.mockReset();
    getRecentConversationMessages.mockResolvedValue([]);
    (EntitySessionService as any).getInteractionSession.mockReturnValue(null);
  });

  it('refetches the message window and clears typing when the app returns to the foreground', async () => {
    const utils = await renderScreen();
    await startTyping(utils);

    getRecentConversationMessages.mockClear();
    await act(async () => {
      mockLifecycleHandlers.forEach(handler => handler('active'));
    });
    await flush();

    expect(getRecentConversationMessages).toHaveBeenCalledWith(
      ownEntityId,
      'pk',
      200,
    );
    expect(utils.queryByTestId('typing-indicator-mock')).toBeNull();
    await utils.unmount();
  });

  it('does NOT refetch on background', async () => {
    const utils = await renderScreen();
    getRecentConversationMessages.mockClear();

    await act(async () => {
      mockLifecycleHandlers.forEach(handler => handler('background'));
    });
    await flush();

    expect(getRecentConversationMessages).not.toHaveBeenCalled();
    await utils.unmount();
  });

  it('refetches and clears typing on session:started (fresh INIT or resume)', async () => {
    const utils = await renderScreen();
    await startTyping(utils);

    getRecentConversationMessages.mockClear();
    await act(async () => {
      EntitySessionService.emit('session:started', INTERACTION_ID, {
        interactionId: INTERACTION_ID,
        ownEntityId,
        participantIds: [ownEntityId, partnerEntityId],
        hasFirstMes: false,
      } as any);
    });
    await flush();

    expect(getRecentConversationMessages).toHaveBeenCalledWith(
      ownEntityId,
      'pk',
      200,
    );
    expect(utils.queryByTestId('typing-indicator-mock')).toBeNull();
    await utils.unmount();
  });

  it('clears typing when the session is stopped (suspended/closed)', async () => {
    const utils = await renderScreen();
    await startTyping(utils);

    await act(async () => {
      EntitySessionService.emit('session:stopped', INTERACTION_ID);
    });

    expect(utils.queryByTestId('typing-indicator-mock')).toBeNull();
    await utils.unmount();
  });

  it('clears typing on session:error', async () => {
    const utils = await renderScreen();
    await startTyping(utils);

    await act(async () => {
      EntitySessionService.emit('session:error', INTERACTION_ID, 'boom');
    });

    expect(utils.queryByTestId('typing-indicator-mock')).toBeNull();
    await utils.unmount();
  });
});

function audioMessage(id: string) {
  return {
    id,
    entity_id: ownEntityId,
    sender_entity_id: partnerEntityId,
    interaction_id: INTERACTION_ID,
    content: `text-${id}`,
    audio_data: null,
    audio_mime_type: 'audio/wav',
    audio_duration: 1.5,
    image_data: null,
    image_mime_type: null,
    reply_to_message_id: null,
    message_type: 'combined',
    is_read: true,
    created_at: new Date('2026-12-31T12:00:00Z'),
  };
}

describe('ChatDetailScreen — call mode (instant + auto-play + signals)', () => {
  const mockReadStored = readStoredReplyMode as jest.Mock;
  const mockWriteStored = writeStoredReplyMode as jest.Mock;
  const mockSetLive: jest.Mock = (EntitySessionService as any).setReplyMode;
  const mockSendSignal: jest.Mock = (EntitySessionService as any).sendPlaybackSignal;
  const mockAudio = AudioPlayer as any;

  function setStageMode(mode: 'chat-only' | 'fullscreen') {
    avatarStageActions.setAvatarsOff(false);
    avatarStageActions.setEntityAvatarState(partnerEntityId, {
      entity_id: partnerEntityId,
      available_appearances: [{}],
      active_appearance: {},
      current_expression: null,
      expression_set_ref: {},
    });
    avatarStageActions.setMode(partnerEntityId, mode);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    resetPlaybackTrackingForTests();
    mockLifecycleHandlers.length = 0;
    mockActiveSessions.clear();
    mockStartSession.mockResolvedValue(undefined);
    (globalThis as any).__chatBubbleProps = {};
    getRecentConversationMessages.mockReset();
    getRecentConversationMessages.mockResolvedValue([]);
    mockReadStored.mockResolvedValue('realistic');
    mockWriteStored.mockResolvedValue(undefined);
    mockSetLive.mockResolvedValue(undefined);
    mockSendSignal.mockResolvedValue(undefined);
    mockAudio.__subscribers.clear();
    mockAudio.__state.messageId = null;
    mockAudio.__state.entityId = null;
    mockAudio.__state.drivesAvatar = false;
    mockAudio.__state.durationSeconds = 0;
    mockAudio.__state.position = 0;
    setStageMode('chat-only');
  });

  it('entering switches the live session to instant without writing stored; leaving restores the repository read', async () => {
    const session: any = {
      interactionId: INTERACTION_ID,
      ownEntityId,
      participantIds: [ownEntityId, partnerEntityId],
      replyMode: 'realistic',
      connections: new Map(),
    };
    (EntitySessionService as any).getInteractionSession.mockReturnValue(session);

    const utils = await renderScreen();
    expect(mockSetLive).not.toHaveBeenCalled();
    expect(mockWriteStored).not.toHaveBeenCalled();

    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();

    expect(mockSetLive).toHaveBeenCalledWith(INTERACTION_ID, 'instant', {
      persist: false,
    });
    expect(mockWriteStored).not.toHaveBeenCalled();

    session.replyMode = 'instant';
    mockReadStored.mockResolvedValue('realistic');
    await act(async () => {
      setStageMode('chat-only');
    });
    await flush();

    expect(mockReadStored).toHaveBeenCalledWith('pk', ownEntityId);
    expect(mockSetLive).toHaveBeenLastCalledWith(INTERACTION_ID, 'realistic', {
      persist: false,
    });
    expect(mockWriteStored).not.toHaveBeenCalled();
    await utils.unmount();
  });

  it('applies the live instant switch with persist:false from the session:started hook while call mode is open', async () => {
    const session: any = {
      interactionId: INTERACTION_ID,
      ownEntityId,
      participantIds: [ownEntityId, partnerEntityId],
      replyMode: 'realistic',
      connections: new Map(),
    };
    (EntitySessionService as any).getInteractionSession.mockReturnValue(session);
    setStageMode('fullscreen');

    const utils = await renderScreen();
    await flush();
    mockSetLive.mockClear();
    session.replyMode = 'realistic';

    await act(async () => {
      (EntitySessionService as any).emit('session:started', INTERACTION_ID, {
        interactionId: INTERACTION_ID,
        ownEntityId,
        participantIds: [ownEntityId, partnerEntityId],
        hasFirstMes: false,
      });
    });
    await flush();

    expect(mockSetLive).toHaveBeenCalledWith(INTERACTION_ID, 'instant', {
      persist: false,
    });
    await utils.unmount();
  });

  it('opens the transcript sheet and closes it from its own control while the HUD control stays reachable', async () => {
    setStageMode('fullscreen');
    const utils = await renderScreen();

    expect(utils.queryByTestId('call-transcript-close')).toBeNull();
    await act(async () => {
      fireEvent.press(utils.getByTestId('call-hud-transcript-toggle'));
    });
    expect(utils.getByTestId('call-transcript-close')).toBeTruthy();
    expect(utils.getByTestId('call-hud-transcript-toggle')).toBeTruthy();

    await act(async () => {
      fireEvent.press(utils.getByTestId('call-transcript-close'));
    });
    expect(utils.queryByTestId('call-transcript-close')).toBeNull();

    // The HUD's own transcript toggle is still reachable and closes the sheet.
    await act(async () => {
      fireEvent.press(utils.getByTestId('call-hud-transcript-toggle'));
    });
    expect(utils.getByTestId('call-transcript-close')).toBeTruthy();
    await act(async () => {
      fireEvent.press(utils.getByTestId('call-hud-transcript-toggle'));
    });
    expect(utils.queryByTestId('call-transcript-close')).toBeNull();
    await utils.unmount();
  });

  it('auto-plays only new partner utterances while call mode is open, one at a time, with transcription text and start/end signals', async () => {
    const session: any = {
      interactionId: INTERACTION_ID,
      ownEntityId,
      participantIds: [ownEntityId, partnerEntityId],
      replyMode: 'realistic',
      connections: new Map(),
    };
    (EntitySessionService as any).getInteractionSession.mockReturnValue(session);

    const utils = await renderScreen();

    // Outside call mode: a new reply does not auto-play.
    getRecentConversationMessages.mockResolvedValue([audioMessage('m1')]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: 'm1',
      });
    });
    await flush();
    expect(mockAudio.loadAudioForMessage).not.toHaveBeenCalled();

    // Entering call mode: existing history (m1) is not replayed.
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    expect(mockAudio.loadAudioForMessage).not.toHaveBeenCalled();

    // Two new partner utterances arrive in one refresh: queue in order.
    getRecentConversationMessages.mockResolvedValue([
      audioMessage('m1'),
      audioMessage('m2'),
      audioMessage('m3'),
    ]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: 'm3',
      });
    });
    await flush();

    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledTimes(1);
    expect(mockAudio.loadAudioForMessage.mock.calls[0][0]).toBe('m2');
    expect(mockAudio.loadAudioForMessage.mock.calls[0][3]).toEqual({
      entityId: partnerEntityId,
      drivesAvatar: true,
    });
    expect(mockAudio.resume).toHaveBeenCalledTimes(1);
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'started',
      expect.objectContaining({ messageId: 'm2', durationSeconds: 1.5 }),
    );
    expect((globalThis as any).__chatBubbleProps.m2.forceShowTranscription).toBe(true);

    // End m2 -> signal done and start queued m3.
    await act(async () => {
      mockAudio.__emitState('m2', false, 'ended');
    });
    await flush();

    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledTimes(2);
    expect(mockAudio.loadAudioForMessage.mock.calls[1][0]).toBe('m3');
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'done',
      expect.objectContaining({ messageId: 'm2' }),
    );
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'started',
      expect.objectContaining({ messageId: 'm3' }),
    );

    await act(async () => {
      mockAudio.__emitState('m3', false, 'ended');
    });
    await flush();
    expect(mockSendSignal).toHaveBeenLastCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'done',
      expect.objectContaining({ messageId: 'm3' }),
    );
    await utils.unmount();
  });
});

describe('ChatDetailScreen — call mode open microphone (task 2-1)', () => {
  let streamOptions: any[] = [];
  let streamHandles: Array<{
    entityId: string;
    feedAudio: jest.Mock;
    stop: jest.Mock;
  }> = [];
  let pcmListeners: Array<(pcm: Uint8Array) => void> = [];

  const mockStartStream = startAudioStream as jest.Mock;
  const mockGetEntityModuleMapping = require('../../services/engine/repositories/entities')
    .getEntityModuleMapping as jest.Mock;
  const mockGetSTTConfig = require('../../services/engine/repositories/modules')
    .getSTTConfig as jest.Mock;
  let mockGetVadStatus: jest.Mock;
  let mockDownloadVad: jest.Mock;
  const localVadDto = (status: string, extra: Record<string, unknown> = {}) => ({
    status,
    version: '6.3',
    size: 1250932,
    sha256: '59892301a48e373121ff29ef512598b4e5ff7ebba1a461e05d490fb3c21b354b',
    ...extra,
  });
  const flushTimers = async () => {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    await flush();
  };
  const mockSubscribeLivePcm = (AudioRecorder as any).subscribeLivePcm as jest.Mock;
  const mockStartRecorder = (AudioRecorder as any).startRecording as jest.Mock;
  const mockStopRecorder = (AudioRecorder as any).stopRecording as jest.Mock;
  const mockLoadDevFeed = loadDevCallMicFeed as jest.Mock;
  const mockSetCallModeActive = (EntitySessionService as any).setCallModeActive as jest.Mock;
  const mockSendVoice = (EntitySessionService as any).sendAudioMessageWithTranscription as jest.Mock;

  function setStageMode(mode: 'chat-only' | 'fullscreen') {
    avatarStageActions.setAvatarsOff(false);
    avatarStageActions.setEntityAvatarState(partnerEntityId, {
      entity_id: partnerEntityId,
      available_appearances: [{}],
      active_appearance: {},
      current_expression: null,
      expression_set_ref: {},
    });
    avatarStageActions.setMode(partnerEntityId, mode);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    resetCallMicPrefsForTests();
    resetAvatarStageStore();
    mockLifecycleHandlers.length = 0;
    mockActiveSessions.clear();
    mockStartSession.mockResolvedValue(undefined);
    getRecentConversationMessages.mockReset();
    getRecentConversationMessages.mockResolvedValue([]);
    (globalThis as any).__callHudProps = {};
    (EntitySessionService as any).getInteractionSession.mockReturnValue({
      interactionId: INTERACTION_ID,
      ownEntityId,
      participantIds: [ownEntityId, partnerEntityId],
      replyMode: 'instant',
      connections: new Map(),
    });
    mockSetCallModeActive.mockReset();
    mockSendVoice.mockReset().mockResolvedValue(undefined);

    (AsyncStorage.getItem as jest.Mock).mockReset();
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    (AsyncStorage.setItem as jest.Mock).mockReset();
    (AsyncStorage.setItem as jest.Mock).mockResolvedValue(undefined);

    streamOptions = [];
    streamHandles = [];
    pcmListeners = [];
    mockStartStream.mockReset();
    mockStartStream.mockImplementation(async (options: any) => {
      const handle = {
        entityId: partnerEntityId,
        feedAudio: jest.fn(),
        stop: jest.fn(async () => undefined),
      };
      streamOptions.push(options);
      streamHandles.push(handle);
      return handle;
    });
    mockSubscribeLivePcm.mockReset();
    mockSubscribeLivePcm.mockImplementation((listener: (pcm: Uint8Array) => void) => {
      pcmListeners.push(listener);
      return () => undefined;
    });
    mockStartRecorder.mockReset();
    mockStartRecorder.mockResolvedValue(undefined);
    mockStopRecorder.mockReset();
    mockStopRecorder.mockResolvedValue({ data: '', mimeType: 'audio/wav', duration: 0 });
    mockLoadDevFeed.mockReset();
    mockLoadDevFeed.mockResolvedValue(null);

    resetLocalVadModelServiceForTests();
    setLocalVadModelPollIntervalForTests(0);
    mockGetVadStatus = jest.fn().mockResolvedValue(localVadDto('unknown'));
    mockDownloadVad = jest.fn();
    setLocalVadModelClientForTests({
      getVadModelStatus: mockGetVadStatus,
      downloadVadModel: mockDownloadVad,
    });
    mockGetEntityModuleMapping.mockReset();
    mockGetEntityModuleMapping.mockResolvedValue(null);
    mockGetSTTConfig.mockReset();
    mockGetSTTConfig.mockResolvedValue(null);

    resetCallAudioSessionForTests();
    delete (NativeModules as Record<string, unknown>).CallAudio;
  });

  afterEach(() => {
    resetAvatarStageStore();
    resetCallMicPrefsForTests();
    resetLocalVadModelServiceForTests();
    resetCallAudioSessionForTests();
    delete (NativeModules as Record<string, unknown>).CallAudio;
  });

  it('opens the stream with the phone device type while call mode is open and stops it on close', async () => {
    const utils = await renderScreen();
    expect(mockStartStream).not.toHaveBeenCalled();

    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect(mockStartStream).toHaveBeenCalledTimes(1);
    const options = streamOptions[0];
    expect(options.entityId).toBe(partnerEntityId);
    expect(options.deviceType).toBe('phone');
    expect(options.autoVad).toBe(true);
    expect(options.resultMode).toBe('return');
    expect(options.format).toEqual({ channels: 1, bitDepth: 16, sampleRate: 16000 });
    expect(mockSubscribeLivePcm).toHaveBeenCalledTimes(1);
    expect(mockStartRecorder).toHaveBeenCalledTimes(1);
    expect(mockSetCallModeActive).toHaveBeenCalledWith(partnerEntityId, true);

    expect((globalThis as any).__callHudProps.micActive).toBe(true);
    expect((globalThis as any).__callHudProps.micMuted).toBe(false);

    await act(async () => {
      setStageMode('chat-only');
    });
    await flush();

    expect(streamHandles[0].stop).toHaveBeenCalledTimes(1);
    expect(mockStopRecorder).toHaveBeenCalledTimes(1);
    expect(mockSetCallModeActive).toHaveBeenCalledWith(partnerEntityId, false);
    await utils.unmount();
  });

  it('enters the call audio session on entering call mode and restores it on exit', async () => {
    const mockSetAndroidSource = (AudioRecorder as any).setAndroidAudioSource as jest.Mock;
    const enter = jest.fn().mockResolvedValue({ route: 'speaker', aecAvailable: true });
    const leave = jest.fn().mockResolvedValue({ left: true });
    (NativeModules as Record<string, unknown>).CallAudio = {
      enterCallMode: enter,
      leaveCallMode: leave,
    };

    const utils = await renderScreen();
    expect(enter).not.toHaveBeenCalled();

    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect(enter).toHaveBeenCalledTimes(1);
    expect(mockSetAndroidSource).toHaveBeenCalledWith(7);

    await act(async () => {
      setStageMode('chat-only');
    });
    await flush();

    expect(leave).toHaveBeenCalledTimes(1);
    expect(mockSetAndroidSource).toHaveBeenLastCalledWith(6);
    await utils.unmount();
  });

  it('handles an external audio interruption: cuts with interruption, pauses/resumes mic, sends CALL_INTERRUPTED once', async () => {
    let now = 1_000_000;
    const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => now);
    const enter = jest.fn().mockResolvedValue({ route: 'speaker', aecAvailable: true });
    const leave = jest.fn().mockResolvedValue({ left: true });
    (NativeModules as Record<string, unknown>).CallAudio = {
      enterCallMode: enter,
      leaveCallMode: leave,
      addListener: jest.fn(),
      removeListeners: jest.fn(),
    };
    const mockAudio = AudioPlayer as any;
    const mockSendSignal = (EntitySessionService as any).sendPlaybackSignal as jest.Mock;
    const mockSendCallInterrupted = (EntitySessionService as any).sendCallInterrupted as jest.Mock;
    mockSendSignal.mockReset().mockResolvedValue(undefined);
    mockSendCallInterrupted.mockReset().mockResolvedValue(undefined);
    mockAudio.__state.messageId = null;
    mockAudio.__state.entityId = null;
    mockAudio.__state.drivesAvatar = false;
    mockAudio.__state.durationSeconds = 0;
    mockAudio.__state.position = 0;

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();
    expect(mockStartStream).toHaveBeenCalledTimes(1);
    expect(mockStartRecorder).toHaveBeenCalledTimes(1);

    getRecentConversationMessages.mockResolvedValue([audioMessage('int-reply')]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: 'int-reply',
      });
    });
    await flush();
    await flush();
    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledTimes(1);
    expect(mockAudio.resume).toHaveBeenCalledTimes(1);
    mockAudio.__state.position = 1.25;
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'started',
      expect.objectContaining({ messageId: 'int-reply' }),
    );

    // Interruption begins while she is speaking.
    now += 4200;
    await act(async () => {
      DeviceEventEmitter.emit('callAudioInterrupted', {
        phase: 'began',
        cause: 'phone_call',
        willResume: true,
      });
    });
    await flush();

    const cutCalls = mockSendSignal.mock.calls.filter(
      call => call[2] === 'interrupted' && call[3]?.state === 'cut',
    );
    expect(cutCalls).toHaveLength(1);
    expect(cutCalls[0][3]).toEqual({
      messageId: 'int-reply',
      state: 'cut',
      playedMs: 1250,
      cause: 'interruption',
    });
    expect(mockAudio.stopSessionAudio).toHaveBeenCalledWith('interruption');
    expect(mockStopRecorder).toHaveBeenCalledTimes(1);
    expect(streamHandles[0].stop).not.toHaveBeenCalled();
    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledTimes(1);
    expect(mockAudio.resume).toHaveBeenCalledTimes(1);

    // Interruption ends after 3 s: mic resumes, route re-asserted, nothing
    // plays by itself, CALL_INTERRUPTED sent once with the duration.
    now += 3000;
    await act(async () => {
      DeviceEventEmitter.emit('callAudioInterrupted', {
        phase: 'ended',
        cause: 'phone_call',
        willResume: true,
      });
    });
    await flush();

    expect(mockStartRecorder).toHaveBeenCalledTimes(2);
    expect(streamHandles[0].stop).not.toHaveBeenCalled();
    expect(enter).toHaveBeenCalledTimes(2);
    expect(mockSendCallInterrupted).toHaveBeenCalledTimes(1);
    expect(mockSendCallInterrupted).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      { durationMs: 3000, cause: 'phone_call' },
    );
    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledTimes(1);
    expect(mockAudio.resume).toHaveBeenCalledTimes(1);

    // A duplicate ended notice changes nothing.
    await act(async () => {
      DeviceEventEmitter.emit('callAudioInterrupted', {
        phase: 'ended',
        cause: 'phone_call',
        willResume: true,
      });
    });
    await flush();
    expect(mockSendCallInterrupted).toHaveBeenCalledTimes(1);

    nowSpy.mockRestore();
    await utils.unmount();
  });

  it('forwards listening and speech transitions to the avatar stage while open', async () => {
    const dispatched: any[] = [];
    avatarStageActions.registerStageHandle(partnerEntityId, {
      dispatched,
      dispatch: (event: any) => dispatched.push(event),
      snapshot: () => ({}) as any,
      destroy: () => undefined,
    } as any);

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect(dispatched.map(e => e.type)).toEqual(['STT_START_LISTEN']);
    const options = streamOptions[0];
    await act(async () => {
      options.onVoiceActivity?.(true, 1000);
      options.onVoiceActivity?.(false, 1600);
    });
    expect(dispatched.map(e => e.type)).toEqual([
      'STT_START_LISTEN',
      'STT_SPEECH_STARTED',
      'STT_SPEECH_STOPPED',
    ]);

    await act(async () => {
      setStageMode('chat-only');
    });
    await flush();
    expect(dispatched.map(e => e.type).slice(-1)).toEqual(['STT_STOP_LISTEN']);
    await utils.unmount();
  });

  it('sends a detected phrase once through the chat voice path and drops a shorter one', async () => {
    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    const options = streamOptions[0];
    await act(async () => {
      pcmListeners[0](new Uint8Array(16000).fill(1));
      options.onVoiceActivity?.(true, 1000);
      options.onVoiceActivity?.(false, 1600);
      options.onTranscript?.({ text: 'hello open mic', messageId: 'call-1' });
    });
    await flush();

    expect(mockSendVoice).toHaveBeenCalledTimes(1);
    const args = mockSendVoice.mock.calls[0];
    expect(args[0]).toBe(INTERACTION_ID);
    expect(String(args[1])).toMatch(/^UklGR/); // RIFF WAV base64
    expect(args[2]).toBe('audio/wav');
    expect(typeof args[3]).toBe('number');
    expect(args[4]).toBe('hello open mic');

    // Duplicate transcript message id is ignored.
    await act(async () => {
      options.onTranscript?.({ text: 'hello open mic', messageId: 'call-1' });
    });
    await flush();
    expect(mockSendVoice).toHaveBeenCalledTimes(1);

    // A 100 ms phrase is dropped and counted (not sent).
    await act(async () => {
      options.onVoiceActivity?.(true, 2000);
      options.onVoiceActivity?.(false, 2100);
      options.onTranscript?.({ text: 'noise', messageId: 'call-2' });
    });
    await flush();
    expect(mockSendVoice).toHaveBeenCalledTimes(1);
    await utils.unmount();
  });

  it('mutes and unmutes from the HUD, stopping/restarting the stream and remembering the choice', async () => {
    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect((globalThis as any).__callHudProps.micActive).toBe(true);
    await act(async () => {
      fireEvent.press(utils.getByTestId('call-hud-mic'));
    });
    await flush();

    expect(streamHandles[0].stop).toHaveBeenCalledTimes(1);
    expect(mockStopRecorder).toHaveBeenCalledTimes(1);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      '@soulbits_chat_call_mic_muted_pk',
      '1',
    );
    expect((globalThis as any).__callHudProps.micMuted).toBe(true);
    expect((globalThis as any).__callHudProps.micActive).toBe(false);

    await act(async () => {
      fireEvent.press(utils.getByTestId('call-hud-mic'));
    });
    await flush();
    await flush();

    expect(streamOptions).toHaveLength(2);
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(
      '@soulbits_chat_call_mic_muted_pk',
      '0',
    );
    expect((globalThis as any).__callHudProps.micMuted).toBe(false);
    expect((globalThis as any).__callHudProps.micActive).toBe(true);
    await utils.unmount();
  });

  it('remembers a muted chat on entering call mode and does not open the stream', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('1');
    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect(mockStartStream).not.toHaveBeenCalled();
    expect(mockStartRecorder).not.toHaveBeenCalled();
    expect((globalThis as any).__callHudProps.micMuted).toBe(true);
    expect((globalThis as any).__callHudProps.micActive).toBe(false);
    await utils.unmount();
  });

  it('stops on app background and restarts on foreground while call mode stays open', async () => {
    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();
    expect(mockStartStream).toHaveBeenCalledTimes(1);

    await act(async () => {
      mockLifecycleHandlers.forEach(handler => handler('background'));
    });
    await flush();

    expect(streamHandles[0].stop).toHaveBeenCalledTimes(1);
    expect(mockStopRecorder).toHaveBeenCalledTimes(1);
    expect((globalThis as any).__callHudProps.micActive).toBe(false);

    await act(async () => {
      mockLifecycleHandlers.forEach(handler => handler('active'));
    });
    await flush();
    await flush();

    expect(mockStartStream).toHaveBeenCalledTimes(2);
    expect((globalThis as any).__callHudProps.micActive).toBe(true);
    await utils.unmount();
  });

  it('does not forward the partner recording indicator as thinking and keeps the HUD bound to local state', async () => {
    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect((globalThis as any).__callHudProps.micActive).toBe(true);
    await act(async () => {
      EntitySessionService.emit('recording:indicator', INTERACTION_ID, partnerEntityId, true);
    });
    await flush();
    expect(utils.queryByTestId('typing-indicator-mock')).toBeNull();
    expect((globalThis as any).__callHudProps.micActive).toBe(true);

    // Mute the local mic: the partner recording event still cannot flip the indicator.
    await act(async () => {
      fireEvent.press(utils.getByTestId('call-hud-mic'));
    });
    await flush();
    expect((globalThis as any).__callHudProps.micActive).toBe(false);
    await act(async () => {
      EntitySessionService.emit('recording:indicator', INTERACTION_ID, partnerEntityId, true);
    });
    await flush();
    expect(utils.queryByTestId('typing-indicator-mock')).toBeNull();
    expect((globalThis as any).__callHudProps.micActive).toBe(false);
    await utils.unmount();
  });

  it('local VAD slot with the model absent shows the prompt and opens no stream', async () => {
    mockGetEntityModuleMapping.mockResolvedValue({
      entity_id: partnerEntityId,
      stt_config_id: 'stt-local',
    });
    mockGetSTTConfig.mockResolvedValue({
      id: 'stt-local',
      transcription_provider: 'soulbitscloud',
      vad_provider: 'local',
    });
    mockGetVadStatus.mockResolvedValue(localVadDto('absent'));

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect(utils.getByTestId('local-vad-model-prompt')).toBeTruthy();
    expect(utils.getByTestId('local-vad-model-prompt-download')).toBeTruthy();
    expect(mockStartStream).not.toHaveBeenCalled();
    expect(mockStartRecorder).not.toHaveBeenCalled();
    expect((globalThis as any).__callHudProps.micActive).toBe(false);
    await utils.unmount();
  });

  it('local VAD slot starts the stream exactly once when the model becomes ready', async () => {
    let ready = false;
    mockGetEntityModuleMapping.mockResolvedValue({
      entity_id: partnerEntityId,
      stt_config_id: 'stt-local',
    });
    mockGetSTTConfig.mockResolvedValue({
      id: 'stt-local',
      transcription_provider: 'soulbitscloud',
      vad_provider: 'local',
    });
    mockGetVadStatus.mockImplementation(() =>
      Promise.resolve(localVadDto(ready ? 'ready' : 'absent')),
    );
    mockDownloadVad.mockImplementation(() => {
      ready = true;
      return Promise.resolve(localVadDto('ready'));
    });

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect(utils.getByTestId('local-vad-model-prompt')).toBeTruthy();
    expect(mockStartStream).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.press(utils.getByTestId('local-vad-model-prompt-download'));
    });
    await flushTimers();
    await flush();
    await flush();

    expect(utils.queryByTestId('local-vad-model-prompt')).toBeNull();
    expect(mockStartStream).toHaveBeenCalledTimes(1);
    expect(mockStartRecorder).toHaveBeenCalledTimes(1);
    expect((globalThis as any).__callHudProps.micActive).toBe(true);
    await utils.unmount();
  });

  it('another VAD provider has no local model gate and starts at once', async () => {
    mockGetEntityModuleMapping.mockResolvedValue({
      entity_id: partnerEntityId,
      stt_config_id: 'stt-cloud',
    });
    mockGetSTTConfig.mockResolvedValue({
      id: 'stt-cloud',
      transcription_provider: 'soulbitscloud',
      vad_provider: 'soulbitscloud',
    });
    mockGetVadStatus.mockResolvedValue(localVadDto('absent'));

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect(utils.queryByTestId('local-vad-model-prompt')).toBeNull();
    expect(mockGetVadStatus).not.toHaveBeenCalled();
    expect(mockStartStream).toHaveBeenCalledTimes(1);
    expect(mockStartRecorder).toHaveBeenCalledTimes(1);
    await utils.unmount();
  });

  it('holds a reply while the user speaks, sends interrupted held once, and sends no done when a later reply plays', async () => {
    const mockAudio = AudioPlayer as any;
    const mockSendSignal = (EntitySessionService as any).sendPlaybackSignal as jest.Mock;
    (globalThis as any).__chatBubbleProps = {};
    mockAudio.__state.messageId = null;
    mockAudio.__state.entityId = null;
    mockAudio.__state.drivesAvatar = false;
    mockAudio.__state.durationSeconds = 0;
    getRecentConversationMessages.mockResolvedValue([]);

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    const opts = streamOptions[0];
    await act(async () => {
      opts.onVoiceActivity?.(true, 1000);
    });
    await flush();

    // The data does NOT say held yet (no sync yet): the auto-player's own
    // held set must hide it at once (D359 emulator fix).
    getRecentConversationMessages.mockResolvedValue([audioMessage('held-1')]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: 'held-1',
      });
    });
    await flush();
    await flush();

    expect(mockAudio.loadAudioForMessage).not.toHaveBeenCalled();
    expect(mockAudio.resume).not.toHaveBeenCalled();
    expect(utils.queryByTestId('chat-bubble-held-1')).toBeNull();
    const interrupted = mockSendSignal.mock.calls.filter(
      call => call[2] === 'interrupted',
    );
    expect(interrupted).toHaveLength(1);
    expect(interrupted[0]).toEqual([
      INTERACTION_ID,
      partnerEntityId,
      'interrupted',
      { messageId: 'held-1', state: 'held', playedMs: 0 },
    ]);

    await act(async () => {
      opts.onVoiceActivity?.(false, 1600);
    });
    await flush();
    await flush();

    expect(mockAudio.loadAudioForMessage).not.toHaveBeenCalled();
    expect(mockAudio.resume).not.toHaveBeenCalled();
    expect(
      mockSendSignal.mock.calls.filter(
        call => call[2] === 'done' && call[3]?.messageId === 'held-1',
      ),
    ).toHaveLength(0);

    // The character's later reply starts playing; the held reply gets no done
    // and stays hidden for good (D359), even while its data still has no state.
    getRecentConversationMessages.mockResolvedValue([
      audioMessage('held-1'),
      audioMessage('later-1'),
    ]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: 'later-1',
      });
    });
    await flush();
    await flush();

    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledTimes(1);
    expect(mockAudio.loadAudioForMessage.mock.calls[0][0]).toBe('later-1');
    expect(mockAudio.resume).toHaveBeenCalledTimes(1);
    expect(
      mockSendSignal.mock.calls.filter(
        call => call[2] === 'done' && call[3]?.messageId === 'held-1',
      ),
    ).toHaveLength(0);
    expect(mockSendSignal).not.toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'started',
      expect.objectContaining({ messageId: 'held-1' }),
    );
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'started',
      expect.objectContaining({ messageId: 'later-1' }),
    );
    expect(utils.queryByTestId('chat-bubble-held-1')).toBeNull();
    expect(utils.queryByTestId('chat-bubble-later-1')).not.toBeNull();

    await act(async () => {
      mockAudio.__emitState('later-1', false, 'ended');
    });
    await flush();
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'done',
      expect.objectContaining({ messageId: 'later-1' }),
    );
    expect(
      mockSendSignal.mock.calls.filter(
        call => call[2] === 'done' && call[3]?.messageId === 'held-1',
      ),
    ).toHaveLength(0);
    await utils.unmount();
  });

  it('plays the named reply from several held ones without signalling the rest', async () => {
    const mockAudio = AudioPlayer as any;
    const mockSendSignal = (EntitySessionService as any).sendPlaybackSignal as jest.Mock;
    (globalThis as any).__chatBubbleProps = {};
    mockAudio.__state.messageId = null;
    mockAudio.__state.entityId = null;
    mockAudio.__state.drivesAvatar = false;
    mockAudio.__state.durationSeconds = 0;
    getRecentConversationMessages.mockResolvedValue([]);

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    const opts = streamOptions[0];
    await act(async () => {
      opts.onVoiceActivity?.(true, 1000);
    });
    await flush();

    getRecentConversationMessages.mockResolvedValue([audioMessage('held-play')]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: 'held-play',
      });
    });
    await flush();
    await flush();

    getRecentConversationMessages.mockResolvedValue([
      audioMessage('held-play'),
      audioMessage('held-other'),
    ]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: 'held-other',
      });
    });
    await flush();
    await flush();

    await act(async () => {
      opts.onVoiceActivity?.(false, 1600);
    });
    await flush();
    await flush();
    expect(mockAudio.loadAudioForMessage).not.toHaveBeenCalled();
    expect(
      mockSendSignal.mock.calls.filter(call => call[2] === 'interrupted'),
    ).toHaveLength(2);

    await act(async () => {
      (EntitySessionService as any).emit(
        'playback:play-held',
        INTERACTION_ID,
        'held-play',
        partnerEntityId,
      );
    });
    await flush();
    await flush();

    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledTimes(1);
    expect(mockAudio.loadAudioForMessage.mock.calls[0][0]).toBe('held-play');
    expect(mockAudio.resume).toHaveBeenCalledTimes(1);
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'started',
      expect.objectContaining({ messageId: 'held-play' }),
    );
    expect(
      mockSendSignal.mock.calls.filter(
        call => call[2] === 'done' && call[3]?.messageId === 'held-play',
      ),
    ).toHaveLength(0);

    // The released reply is now rendered as a spoken line while the other
    // held reply stays hidden.
    expect(utils.queryByTestId('chat-bubble-held-play')).not.toBeNull();
    expect(utils.queryByTestId('chat-bubble-held-other')).toBeNull();

    // The other held reply is untouched: no done/started, still held and hidden.
    expect(
      mockSendSignal.mock.calls.filter(call => call[3]?.messageId === 'held-other'),
    ).toHaveLength(1); // only its hold-time interrupted signal
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'interrupted',
      { messageId: 'held-other', state: 'held', playedMs: 0 },
    );

    await act(async () => {
      mockAudio.__emitState('held-play', false, 'ended');
    });
    await flush();
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'done',
      expect.objectContaining({ messageId: 'held-play' }),
    );
    expect(
      mockSendSignal.mock.calls.filter(call => call[3]?.messageId === 'held-other'),
    ).toHaveLength(1);
    await utils.unmount();
  });

  it('shows held replies one by one as a short transition releases them', async () => {
    const mockAudio = AudioPlayer as any;
    (globalThis as any).__chatBubbleProps = {};
    mockAudio.__state.messageId = null;
    mockAudio.__state.entityId = null;
    mockAudio.__state.drivesAvatar = false;
    mockAudio.__state.durationSeconds = 0;
    getRecentConversationMessages.mockResolvedValue([]);

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    const opts = streamOptions[0];
    await act(async () => {
      opts.onVoiceActivity?.(true, 1000);
    });
    await flush();

    getRecentConversationMessages.mockResolvedValue([
      audioMessage('short-a'),
      audioMessage('short-b'),
    ]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: 'short-b',
      });
    });
    await flush();
    await flush();

    expect(mockAudio.loadAudioForMessage).not.toHaveBeenCalled();
    expect(utils.queryByTestId('chat-bubble-short-a')).toBeNull();
    expect(utils.queryByTestId('chat-bubble-short-b')).toBeNull();

    // 200 ms false transition (< 400 ms): release in order; only the one
    // currently starting is shown, the queued next stays hidden until its turn.
    await act(async () => {
      opts.onVoiceActivity?.(false, 1200);
    });
    await flush();
    await flush();

    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledTimes(1);
    expect(mockAudio.loadAudioForMessage.mock.calls[0][0]).toBe('short-a');
    expect(utils.queryByTestId('chat-bubble-short-a')).not.toBeNull();
    expect(utils.queryByTestId('chat-bubble-short-b')).toBeNull();

    await act(async () => {
      mockAudio.__emitState('short-a', false, 'ended');
    });
    await flush();
    await flush();

    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledTimes(2);
    expect(mockAudio.loadAudioForMessage.mock.calls[1][0]).toBe('short-b');
    expect(utils.queryByTestId('chat-bubble-short-b')).not.toBeNull();
    await utils.unmount();
  });

  it('hides a held reply again after a reload when the state is held in the data', async () => {
    resetPlaybackTrackingForTests();
    await markPlaybackStarted('held-reload');
    (globalThis as any).__chatBubbleProps = {};
    getRecentConversationMessages.mockResolvedValue([
      { ...audioMessage('held-reload'), playback_state: 'held' as const },
    ]);

    const firstLaunch = await renderScreen();
    await flush();
    // The local started marker reveals it in the launch where it played.
    expect((globalThis as any).__chatBubbleProps['held-reload']).toBeDefined();
    await firstLaunch.unmount();

    // App restart drops the launch marker; the held state in the data hides it.
    resetPlaybackTrackingForTests();
    (globalThis as any).__chatBubbleProps = {};
    const reloaded = await renderScreen();
    await flush();
    expect((globalThis as any).__chatBubbleProps['held-reload']).toBeUndefined();
    await reloaded.unmount();
  });

  it('hides a held reply in the chat and transcript, excludes it from unread, and renders it when data clears on reload', async () => {
    resetPlaybackTrackingForTests();
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    (globalThis as any).__newMessagesDividerProps = undefined;
    const own = {
      ...audioMessage('own-before'),
      sender_entity_id: ownEntityId,
      entity_id: partnerEntityId,
      is_read: true,
    };
    const held = {
      ...audioMessage('held-hidden'),
      playback_state: 'held' as const,
      is_read: false,
    };
    const visible = { ...audioMessage('visible-unread'), is_read: false };
    getRecentConversationMessages.mockResolvedValue([own, held, visible]);

    const utils = await renderScreen();
    await flush();

    expect((globalThis as any).__chatBubbleProps['held-hidden']).toBeUndefined();
    expect((globalThis as any).__chatBubbleProps['visible-unread']).toBeDefined();
    // The unread divider counts only the visible unread reply.
    expect((globalThis as any).__newMessagesDividerProps?.count).toBe(1);

    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();
    await act(async () => {
      fireEvent.press(utils.getByTestId('call-hud-transcript-toggle'));
    });
    await flush();
    expect(utils.getByTestId('call-transcript-close')).toBeTruthy();
    expect((globalThis as any).__chatBubbleProps['held-hidden']).toBeUndefined();
    expect((globalThis as any).__chatBubbleProps['visible-unread']).toBeDefined();
    await utils.unmount();

    // Reload with the engine row cleared: the reply now comes from the data.
    (globalThis as any).__chatBubbleProps = {};
    (globalThis as any).__newMessagesDividerProps = undefined;
    getRecentConversationMessages.mockResolvedValue([
      { ...audioMessage('cleared-reply'), playback_state: null },
    ]);
    const reloaded = await renderScreen();
    await flush();
    expect((globalThis as any).__chatBubbleProps['cleared-reply']).toBeDefined();
    await reloaded.unmount();
  });

  it('keeps a held reply hidden after leaving call mode and re-entering', async () => {
    resetPlaybackTrackingForTests();
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    getRecentConversationMessages.mockResolvedValue([
      { ...audioMessage('held-stays'), playback_state: 'held' as const },
    ]);

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();
    expect((globalThis as any).__chatBubbleProps['held-stays']).toBeUndefined();

    await act(async () => {
      setStageMode('chat-only');
    });
    await flush();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    expect((globalThis as any).__chatBubbleProps['held-stays']).toBeUndefined();
    await utils.unmount();
  });

  it('releases nothing late when call mode is left while a reply is held', async () => {
    const mockAudio = AudioPlayer as any;
    (globalThis as any).__chatBubbleProps = {};
    mockAudio.__state.messageId = null;
    mockAudio.__state.entityId = null;
    mockAudio.__state.drivesAvatar = false;
    mockAudio.__state.durationSeconds = 0;
    getRecentConversationMessages.mockResolvedValue([]);

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    const opts = streamOptions[0];
    await act(async () => {
      opts.onVoiceActivity?.(true, 1000);
    });
    await flush();

    getRecentConversationMessages.mockResolvedValue([audioMessage('held-leave')]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: 'held-leave',
      });
    });
    await flush();
    await flush();
    expect(mockAudio.loadAudioForMessage).not.toHaveBeenCalled();

    await act(async () => {
      setStageMode('chat-only');
    });
    await flush();
    await flush();

    // The engine's late speech-stop from the stop grace must not release it.
    await act(async () => {
      opts.onVoiceActivity?.(false, 1600);
    });
    await flush();
    expect(mockAudio.loadAudioForMessage).not.toHaveBeenCalled();
    expect(mockAudio.resume).not.toHaveBeenCalled();
    await utils.unmount();
  });

  it('reports unheard replies before the first call phrase goes out', async () => {
    resetPlaybackTrackingForTests();
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    const reply = {
      ...audioMessage('call-reply-1'),
      created_at: new Date(Date.now() + 60_000),
      updated_at: new Date(Date.now() + 60_000),
      audio_data: null,
    };
    getRecentConversationMessages.mockResolvedValue([reply]);
    const order: string[] = [];
    const sendSignal = (EntitySessionService as any).sendPlaybackSignal as jest.Mock;
    sendSignal.mockImplementation(async (...args: any[]) => {
      order.push(`signal:${args[3]?.state}`);
    });
    mockSendVoice.mockImplementation(async () => {
      order.push('voice');
    });

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    const options = streamOptions[0];
    await act(async () => {
      pcmListeners[0](new Uint8Array(16000).fill(1));
      options.onVoiceActivity?.(true, 1000);
      options.onVoiceActivity?.(false, 1600);
      options.onTranscript?.({ text: 'hello call', messageId: 'call-1' });
    });
    await flush();

    expect(order).toEqual(['signal:unheard', 'voice']);
    expect(sendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'interrupted',
      { messageId: 'call-reply-1', state: 'unheard', playedMs: 0 },
    );
    await utils.unmount();
  });

  it('a failed local model download shows the retry and starts nothing', async () => {
    mockGetEntityModuleMapping.mockResolvedValue({
      entity_id: partnerEntityId,
      stt_config_id: 'stt-local',
    });
    mockGetSTTConfig.mockResolvedValue({
      id: 'stt-local',
      transcription_provider: 'soulbitscloud',
      vad_provider: 'local',
    });
    mockGetVadStatus.mockResolvedValue(localVadDto('absent'));
    mockDownloadVad.mockRejectedValueOnce(new Error('network down'));

    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();

    expect(utils.getByTestId('local-vad-model-prompt')).toBeTruthy();
    await act(async () => {
      fireEvent.press(utils.getByTestId('local-vad-model-prompt-download'));
    });
    await flushTimers();
    await flush();

    expect(utils.getByTestId('local-vad-model-prompt-error')).toBeTruthy();
    expect(utils.getByTestId('local-vad-model-prompt-retry')).toBeTruthy();
    expect(mockStartStream).not.toHaveBeenCalled();
    expect(mockStartRecorder).not.toHaveBeenCalled();
    expect((globalThis as any).__callHudProps.micActive).toBe(false);
    await utils.unmount();
  });
});

describe('ChatDetailScreen — cut on stop (task 2-5)', () => {
  const mockAudio = AudioPlayer as any;
  const mockSendSignal = (EntitySessionService as any).sendPlaybackSignal as jest.Mock;

  function setStageMode(mode: 'chat-only' | 'fullscreen') {
    avatarStageActions.setAvatarsOff(false);
    avatarStageActions.setEntityAvatarState(partnerEntityId, {
      entity_id: partnerEntityId,
      available_appearances: [{}],
      active_appearance: {},
      current_expression: null,
      expression_set_ref: {},
    });
    avatarStageActions.setMode(partnerEntityId, mode);
  }

  async function startPartnerPlayback(
    messageId: string,
    positionSeconds: number,
  ) {
    mockAudio.__state.messageId = messageId;
    mockAudio.__state.entityId = partnerEntityId;
    mockAudio.__state.drivesAvatar = true;
    mockAudio.__state.durationSeconds = 2;
    mockAudio.__state.position = positionSeconds;
    await act(async () => {
      mockAudio.__emitState(messageId, true, 'playing');
    });
    await flush();
  }

  async function startAutoPlayedPartnerReply(
    messageId: string,
    positionSeconds: number,
  ) {
    getRecentConversationMessages.mockResolvedValue([audioMessage(messageId)]);
    await act(async () => {
      (EntitySessionService as any).emit('message:received', INTERACTION_ID, {
        message_id: messageId,
      });
    });
    await flush();
    await flush();
    expect(mockAudio.loadAudioForMessage).toHaveBeenCalledWith(
      messageId,
      expect.anything(),
      'audio/wav',
      { entityId: partnerEntityId, drivesAvatar: true },
    );
    mockAudio.__state.position = positionSeconds;
  }

  function cutCalls() {
    return mockSendSignal.mock.calls.filter(
      call => call[2] === 'interrupted' && call[3]?.state === 'cut',
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    resetPlaybackTrackingForTests();
    (globalThis as any).__chatBubbleProps = {};
    getRecentConversationMessages.mockReset();
    getRecentConversationMessages.mockResolvedValue([]);
    mockSendSignal.mockReset().mockResolvedValue(undefined);
    mockAudio.__subscribers.clear();
    mockAudio.__state.messageId = null;
    mockAudio.__state.entityId = null;
    mockAudio.__state.drivesAvatar = false;
    mockAudio.__state.durationSeconds = 0;
    mockAudio.__state.position = 0;
    setStageMode('chat-only');
  });

  it('sends one hang-up cut when call-mode auto-play owns the playing reply', async () => {
    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();
    await startAutoPlayedPartnerReply('cut-hangup', 1.234);

    await act(async () => {
      fireEvent.press(utils.getByTestId('call-hud-exit'));
    });
    await flush();

    expect(cutCalls()).toHaveLength(1);
    expect(cutCalls()[0]).toEqual([
      INTERACTION_ID,
      partnerEntityId,
      'interrupted',
      { messageId: 'cut-hangup', state: 'cut', playedMs: 1234, cause: 'hangup' },
    ]);
    expect(mockAudio.stopSessionAudio).toHaveBeenCalledWith('hangup');
    await utils.unmount();
  });

  it('sends one hang-up cut when leaving call mode programmatically during auto-play', async () => {
    const utils = await renderScreen();
    await act(async () => {
      setStageMode('fullscreen');
    });
    await flush();
    await flush();
    await startAutoPlayedPartnerReply('cut-leave-mode', 0.75);

    await act(async () => {
      setStageMode('chat-only');
    });
    await flush();

    expect(cutCalls()).toHaveLength(1);
    expect(cutCalls()[0][3]).toEqual({
      messageId: 'cut-leave-mode',
      state: 'cut',
      playedMs: 750,
      cause: 'hangup',
    });
    expect(mockAudio.stopSessionAudio).toHaveBeenCalledWith('hangup');
    await utils.unmount();
  });

  it('sends cut when leaving the chat screen while a voice message plays', async () => {
    const utils = await renderScreen();
    await startPartnerPlayback('cut-leave-chat', 1.5);

    await act(async () => {
      utils.unmount();
      await Promise.resolve();
    });
    await flush();

    expect(cutCalls()).toHaveLength(1);
    expect(cutCalls()[0][3]).toEqual({
      messageId: 'cut-leave-chat',
      state: 'cut',
      playedMs: 1500,
      cause: 'left',
    });
  });

  it('sends cut for the previous reply when another of her bubbles takes the player', async () => {
    const utils = await renderScreen();
    await startPartnerPlayback('cut-previous', 1.75);

    await act(async () => {
      await mockAudio.loadAudioForMessage('cut-next', 'QUJDRA==', 'audio/wav', {
        entityId: partnerEntityId,
        drivesAvatar: true,
      });
    });
    await flush();

    expect(cutCalls()).toHaveLength(1);
    expect(cutCalls()[0][3]).toEqual({
      messageId: 'cut-previous',
      state: 'cut',
      playedMs: 1750,
      cause: 'replaced',
    });
    await utils.unmount();
  });

  it('sends cut on a stop control/path and treats a stop at zero as 0 ms', async () => {
    const utils = await renderScreen();
    await startPartnerPlayback('cut-zero', 0);

    await act(async () => {
      await mockAudio.stop();
    });
    await flush();

    expect(cutCalls()).toHaveLength(1);
    expect(cutCalls()[0][3]).toEqual({
      messageId: 'cut-zero',
      state: 'cut',
      playedMs: 0,
      cause: 'other',
    });
    await utils.unmount();
  });

  it('sends no cut on a natural end', async () => {
    const utils = await renderScreen();
    await startPartnerPlayback('cut-natural', 1.5);

    await act(async () => {
      mockAudio.__emitState('cut-natural', false, 'ended');
    });
    await flush();

    expect(cutCalls()).toHaveLength(0);
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'done',
      expect.objectContaining({ messageId: 'cut-natural' }),
    );
    await utils.unmount();
  });

  it('sends no cut on a pause or a pause followed by resume', async () => {
    const utils = await renderScreen();
    await startPartnerPlayback('cut-pause', 1.2);

    await act(async () => {
      mockAudio.__emitState('cut-pause', false, 'paused');
    });
    await flush();
    expect(cutCalls()).toHaveLength(0);

    await act(async () => {
      mockAudio.__emitState('cut-pause', true, 'playing');
    });
    await flush();
    expect(cutCalls()).toHaveLength(0);

    await act(async () => {
      mockAudio.__emitState('cut-pause', false, 'ended');
    });
    await flush();
    expect(cutCalls()).toHaveLength(0);
    await utils.unmount();
  });

  it('sends cut at the position on a pause followed by a stop', async () => {
    const utils = await renderScreen();
    await startPartnerPlayback('cut-pause-stop', 1.5);

    await act(async () => {
      mockAudio.__emitState('cut-pause-stop', false, 'paused');
    });
    await flush();
    expect(cutCalls()).toHaveLength(0);

    mockAudio.__state.position = 1.5;
    await act(async () => {
      await mockAudio.stop();
    });
    await flush();

    expect(cutCalls()).toHaveLength(1);
    expect(cutCalls()[0][3]).toEqual({
      messageId: 'cut-pause-stop',
      state: 'cut',
      playedMs: 1500,
      cause: 'other',
    });
    await utils.unmount();
  });
});

describe('ChatDetailScreen — unheard trigger (task 2-2c)', () => {
  const mockAudio = AudioPlayer as any;
  const mockSendSignal = (EntitySessionService as any).sendPlaybackSignal as jest.Mock;
  const mockSendText = (EntitySessionService as any).sendTextMessage as jest.Mock;
  const mockNewAudio = (EntitySessionService as any).newAudioMessage as jest.Mock;
  const mockSendCombined = (EntitySessionService as any).sendCombinedMessage as jest.Mock;

  function freshAudioMessage(id: string) {
    return {
      ...audioMessage(id),
      audio_data: null,
      created_at: new Date(Date.now() + 60_000),
      updated_at: new Date(Date.now() + 60_000),
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    resetPlaybackTrackingForTests();
    (globalThis as any).__chatBubbleProps = {};
    getRecentConversationMessages.mockReset();
    getRecentConversationMessages.mockResolvedValue([]);
    mockSendSignal.mockReset().mockResolvedValue(undefined);
    mockSendText.mockReset().mockResolvedValue(undefined);
    mockNewAudio.mockReset().mockResolvedValue(undefined);
    mockSendCombined.mockReset().mockResolvedValue(undefined);
    (EntitySessionService as any).getPendingMessages.mockReturnValue([]);
    (EntitySessionService as any).getPendingMessage.mockReturnValue(null);
    (EntitySessionService as any).getInteractionSession.mockReturnValue(null);
    mockAudio.__subscribers.clear();
    mockAudio.__state.messageId = null;
    mockAudio.__state.entityId = null;
    mockAudio.__state.drivesAvatar = false;
    mockAudio.__state.durationSeconds = 0;
    mockAudio.__state.position = 0;
    avatarStageActions.setAvatarsOff(false);
    avatarStageActions.setMode(partnerEntityId, 'chat-only');
  });

  it('sends unheard and awaits it before the text send goes out', async () => {
    getRecentConversationMessages.mockResolvedValue([freshAudioMessage('unheard-text')]);
    const order: string[] = [];
    let releaseSignal!: () => void;
    mockSendSignal.mockImplementation((...args: any[]) => {
      order.push(`signal:${args[3]?.state}:${args[3]?.messageId}`);
      return new Promise<void>(resolve => {
        releaseSignal = resolve;
      });
    });
    mockSendText.mockImplementation(async () => {
      order.push('message');
    });

    const utils = await renderScreen();
    const input = utils.getByTestId('chat-input-mock');
    let sendPromise: Promise<void>;
    await act(async () => {
      sendPromise = input.props.onSendText('hello');
      await Promise.resolve();
    });
    await flush();

    expect(order).toEqual(['signal:unheard:unheard-text']);
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'interrupted',
      { messageId: 'unheard-text', state: 'unheard', playedMs: 0 },
    );
    expect(mockSendText).not.toHaveBeenCalled();

    releaseSignal();
    await act(async () => {
      await sendPromise!;
    });
    await flush();

    expect(order).toEqual([
      'signal:unheard:unheard-text',
      'message',
    ]);

    // Reported locally: the next turn does not send it again.
    mockSendSignal.mockClear();
    mockSendText.mockImplementation(async () => undefined);
    await act(async () => {
      await input.props.onSendText('again');
    });
    await flush();
    expect(mockSendSignal).not.toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'interrupted',
      expect.objectContaining({ messageId: 'unheard-text' }),
    );
    await utils.unmount();
  });

  it('sends unheard before the voice note confirmation send goes out', async () => {
    getRecentConversationMessages.mockResolvedValue([freshAudioMessage('unheard-voice')]);
    const pending = {
      id: 'pending-voice',
      interactionId: INTERACTION_ID,
      entity_id: ownEntityId,
      sender_entity_id: ownEntityId,
      content: 'voice text',
      message_type: 'audio',
      audio_data: 'QUJDRA==',
      audio_mime_type: 'audio/wav',
      audio_duration: 1,
      image_data: null,
      image_mime_type: null,
      reply_to_message_id: null,
      created_at: new Date(),
    };
    (EntitySessionService as any).getPendingMessages.mockReturnValue([pending]);
    (EntitySessionService as any).getPendingMessage.mockImplementation((id: string) =>
      id === pending.id ? pending : null,
    );
    (EntitySessionService as any).getInteractionSession.mockReturnValue({
      interactionId: INTERACTION_ID,
      ownEntityId,
      participantIds: [ownEntityId, partnerEntityId],
      replyMode: 'realistic',
      connections: new Map(),
    });
    const order: string[] = [];
    mockSendSignal.mockImplementation(async (...args: any[]) => {
      order.push(`signal:${args[3]?.state}:${args[3]?.messageId}`);
    });
    mockSendCombined.mockImplementation(async () => {
      order.push('voice');
    });

    const utils = await renderScreen();
    const pendingProps = (globalThis as any).__chatBubbleProps['pending-voice'];
    expect(pendingProps).toBeTruthy();

    await act(async () => {
      await pendingProps.onSendMessage('pending-voice', 'voice text');
    });
    await flush();

    expect(order).toEqual(['signal:unheard:unheard-voice', 'voice']);
    expect(mockSendSignal).toHaveBeenCalledWith(
      INTERACTION_ID,
      partnerEntityId,
      'interrupted',
      { messageId: 'unheard-voice', state: 'unheard', playedMs: 0 },
    );
    await utils.unmount();
  });

  it('sends unheard before a voice note enters the transcription flow', async () => {
    getRecentConversationMessages.mockResolvedValue([freshAudioMessage('unheard-audio')]);
    const order: string[] = [];
    mockSendSignal.mockImplementation(async (...args: any[]) => {
      order.push(`signal:${args[3]?.state}:${args[3]?.messageId}`);
    });
    mockNewAudio.mockImplementation(async () => {
      order.push('audio');
    });
    const utils = await renderScreen();
    const input = utils.getByTestId('chat-input-mock');
    await act(async () => {
      await input.props.onSendAudio('QUJDRA==', 'audio/wav', 1);
    });
    await flush();
    expect(order).toEqual(['signal:unheard:unheard-audio', 'audio']);
    await utils.unmount();
  });

  it('never reports older rows and skips already reported rows', async () => {
    getRecentConversationMessages.mockResolvedValue([
      { ...audioMessage('old-reply'), audio_data: null },
      { ...freshAudioMessage('held-reply'), playback_state: 'held' },
    ]);
    const utils = await renderScreen();
    const input = utils.getByTestId('chat-input-mock');
    await act(async () => {
      await input.props.onSendText('hello');
    });
    await flush();
    expect(
      mockSendSignal.mock.calls.filter(call => call[2] === 'interrupted'),
    ).toHaveLength(0);
    await utils.unmount();
  });
});
