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
import { act, render } from '@testing-library/react-native';
import { ChatDetailScreen } from '../ChatDetailScreen';
import EntitySessionService from '../../services/EntitySessionService';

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
  svc.isTranscriptionFailed = jest.fn().mockReturnValue(false);
  svc.isIngestionSessionError = jest.fn().mockReturnValue(false);
  svc.registerOpenConversation = jest.fn();
  svc.unregisterOpenConversation = jest.fn();
  svc.getPendingMessages = jest.fn().mockReturnValue([]);
  svc.reconcilePendingMessages = jest.fn();
  svc.clearPendingMessages = jest.fn();
  svc.patchPendingMessage = jest.fn();
  return {
    __esModule: true,
    EntitySessionService: svc,
    default: svc,
    isIngestionSessionError: jest.fn().mockReturnValue(false),
  };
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
  ChatBubble: () => null,
  isPartnerMessage: (m: any, own: string) => m.sender_entity_id !== own,
}));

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
    NewMessagesDivider: () =>
      React.createElement(View, { testID: 'new-messages-divider-mock' }),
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
