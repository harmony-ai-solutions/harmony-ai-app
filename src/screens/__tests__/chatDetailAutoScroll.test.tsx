/**
 * ChatDetailScreen — transcript follows incoming content (regression, owner bug).
 *
 * Bug: "the chat does not auto-scroll to the bottom when the AI sends a new
 * message". Root cause: the post-reveal pin was gated on the message ROW COUNT
 * growing (`messagesWithDivider.length > messagesCountAtReveal`). The screen
 * loads a fixed window of the newest `MESSAGES_PAGE_SIZE` (200) rows, so once a
 * conversation is that long an incoming reply replaces the oldest window row —
 * the array length never changes again and the pin never fires. Row-less growth
 * (an image decoding inside a bubble, an edit re-wrapping) was swallowed the
 * same way.
 *
 * The pin is now content-size driven: `shouldPinToLatestOnGrowth` pins the
 * user's own send and the reveal settle window unconditionally, and otherwise
 * only while the viewport is at/near the bottom — so an incoming message never
 * yanks a user who scrolled up into history.
 *
 * The harness mounts the KNOWN-EMPTY reveal path on purpose: it reveals without
 * the settle interval (no pending timers), which keeps the assertions about the
 * post-reveal follow deterministic.
 */
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { FlatList } from 'react-native';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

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

jest.mock('../../contexts/EntitySessionContext', () => ({
  useEntitySession: () => ({
    isSessionActive: () => true,
    activeSessions: new Map(),
    startInteractionSession: jest.fn().mockResolvedValue(undefined),
    stopInteractionSession: jest.fn(),
    clearFailedSession: jest.fn().mockResolvedValue(undefined),
  }),
}));

jest.mock('../../services/EntitySessionService', () => {
  const { EventEmitter } = require('eventemitter3');
  const svc = new EventEmitter();
  svc.generateGreeting = jest.fn();
  svc.startNewScenario = jest.fn();
  svc.getInteractionSession = jest.fn().mockReturnValue(null);
  svc.isTranscriptionFailed = jest.fn().mockReturnValue(false);
  svc.registerOpenConversation = jest.fn();
  svc.unregisterOpenConversation = jest.fn();
  svc.getPendingMessages = jest.fn().mockReturnValue([]);
  svc.reconcilePendingMessages = jest.fn();
  svc.clearPendingMessages = jest.fn();
  svc.patchPendingMessage = jest.fn();
  return { __esModule: true, EntitySessionService: svc, default: svc };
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

jest.mock('../../components/chat/ChatBubble', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ChatBubble: ({ message }: any) =>
      React.createElement(Text, { testID: `bubble-${message.id}` }, message.content),
    isPartnerMessage: (m: any, own: string) => m.sender_entity_id !== own,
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
    TypingIndicator: () => React.createElement(View, { testID: 'typing-indicator-mock' }),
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
    EmojiPickerInline: () => React.createElement(View, { testID: 'emoji-picker-mock' }),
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
      React.createElement(View, { testID: `greeting-bubble-${state ?? 'arrived'}`, ...props }),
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

jest.mock('../../components/themed/ThemedButton', () => {
  const React = require('react');
  const { View, Text } = require('react-native');
  return {
    __esModule: true,
    ThemedButton: ({ label, onPress, disabled, testID, ...props }: any) =>
      React.createElement(
        View,
        {
          onPress: () => onPress(),
          accessibilityState: { disabled: !!disabled },
          testID,
          accessibilityRole: 'button',
          ...props,
        },
        React.createElement(Text, { testID: `${testID}-label` }, label),
      ),
  };
});

const { ChatDetailScreen, shouldPinToLatestOnGrowth } = require('../ChatDetailScreen');
const EntitySessionService = require('../../services/EntitySessionService').default;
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
    entityName: 'Iris',
  },
} as any;
const navigation = { goBack: jest.fn(), navigate: jest.fn() } as any;

const makeMsg = (id: string, sender: string, content: string) => ({
  id,
  entity_id: partnerEntityId,
  sender_entity_id: sender,
  interaction_id: INTERACTION_ID,
  content,
  audio_duration: null,
  message_type: 'text' as const,
  emotional_state_bits: 0,
  is_recon_followup: false,
  is_edited: false,
  is_read: true,
  created_at: new Date('2026-12-14T10:00:00.000Z'),
  updated_at: new Date('2026-12-14T10:00:00.000Z'),
  deleted_at: null,
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

let scrollSpy: jest.SpyInstance;

async function renderRevealedEmptyChat() {
  const utils = await render(<ChatDetailScreen route={route} navigation={navigation} />);
  await flush();
  // The engine reports has_first_mes=false with zero messages → the screen
  // reveals at once (known-empty path; no settle interval, no pending timers).
  await act(async () => {
    EntitySessionService.emit('session:started', INTERACTION_ID, {
      ownEntityId,
      participantIds: [ownEntityId, partnerEntityId],
      hasFirstMes: false,
    });
  });
  // Splash gone ⇒ revealed (the body is opacity 0 until then, which the
  // default hidden-element filter would skip).
  await waitFor(() => {
    expect(utils.queryByTestId('chat-detail-splash')).toBeNull();
  });
  scrollSpy.mockClear();
  return utils;
}

function scrollMetrics(distanceFromBottom: number) {
  // viewport 600 high, content 1500 → distance from bottom as requested.
  return {
    nativeEvent: {
      contentOffset: { x: 0, y: 900 - distanceFromBottom },
      contentSize: { width: 320, height: 1500 },
      layoutMeasurement: { width: 320, height: 600 },
    },
  };
}

describe('shouldPinToLatestOnGrowth (transcript follow gate)', () => {
  it('pins while the user is at/near the bottom', () => {
    expect(
      shouldPinToLatestOnGrowth({ nearBottom: true, pendingOwnMessage: false, settling: false }),
    ).toBe(true);
  });

  it('never yanks a user who scrolled up into history', () => {
    expect(
      shouldPinToLatestOnGrowth({ nearBottom: false, pendingOwnMessage: false, settling: false }),
    ).toBe(false);
  });

  it('always pins the user’s own send, even without fresh viewport metrics', () => {
    expect(
      shouldPinToLatestOnGrowth({ nearBottom: false, pendingOwnMessage: true, settling: false }),
    ).toBe(true);
  });

  it('always pins inside the post-reveal settle window', () => {
    expect(
      shouldPinToLatestOnGrowth({ nearBottom: false, pendingOwnMessage: false, settling: true }),
    ).toBe(true);
  });
});


describe('ChatDetailScreen — follows incoming partner content', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Reset BOTH the call log and the resolved value (clearAllMocks keeps
    // implementations, so a previous test's window would leak in).
    getRecentConversationMessages.mockReset();
    getRecentConversationMessages.mockResolvedValue([]);
    // Spy for the whole test: a pending RN timer must never reach the real
    // FlatList.scrollToEnd after teardown (known teardown-noise footgun here).
    scrollSpy = jest
      .spyOn((FlatList as any).prototype, 'scrollToEnd')
      .mockImplementation((() => undefined) as any);
  });

  afterEach(() => {
    scrollSpy.mockRestore();
  });

  it('pins to the newest message when a reply arrives while at the bottom', async () => {
    const utils = await renderRevealedEmptyChat();
    const list = utils.getByTestId('chat-message-list');

    // Viewport is pinned to the bottom.
    await act(async () => {
      fireEvent(list, 'scroll', scrollMetrics(0));
    });
    scrollSpy.mockClear();

    const reply = makeMsg('m-reply', partnerEntityId, 'And what do you want?');
    getRecentConversationMessages.mockResolvedValue([reply]);
    await act(async () => {
      EntitySessionService.emit('message:received', INTERACTION_ID, {});
    });
    await flush();

    // The list re-measures with the new row.
    await act(async () => {
      fireEvent(list, 'contentSizeChange', 320, 1520);
    });

    expect(scrollSpy).toHaveBeenCalled();
    expect(scrollSpy.mock.calls[scrollSpy.mock.calls.length - 1][0]).toEqual({
      animated: true,
    });
    await utils.unmount();
  });

  it('still pins when the fixed message window means the ROW COUNT does not grow', async () => {
    // A full 200-row window: the incoming reply replaces the oldest row, so the
    // array length is unchanged — the exact case the old count guard missed.
    const window = Array.from({ length: 200 }, (_, i) =>
      makeMsg(`m-${i}`, i % 2 === 0 ? ownEntityId : partnerEntityId, `line ${i}`),
    );

    const utils = await renderRevealedEmptyChat();
    const list = utils.getByTestId('chat-message-list');
    await act(async () => {
      fireEvent(list, 'scroll', scrollMetrics(0));
    });

    // Seed the window (0 → 200 rows) and let it settle.
    getRecentConversationMessages.mockResolvedValue(window);
    await act(async () => {
      EntitySessionService.emit('message:received', INTERACTION_ID, {});
    });
    await flush();
    await act(async () => {
      fireEvent(list, 'contentSizeChange', 320, 1500);
    });
    scrollSpy.mockClear();

    const slidWindow = [
      ...window.slice(1),
      makeMsg('m-new', partnerEntityId, 'late reply'),
    ];
    expect(slidWindow.length).toBe(window.length);
    getRecentConversationMessages.mockResolvedValue(slidWindow);
    await act(async () => {
      EntitySessionService.emit('message:received', INTERACTION_ID, {});
    });
    await flush();

    await act(async () => {
      fireEvent(list, 'contentSizeChange', 320, 1600);
    });

    // Same row count, new content → the viewport still follows the reply.
    expect(scrollSpy).toHaveBeenCalled();
    await utils.unmount();
  });

  it('does not yank the viewport when the user has scrolled up to read history', async () => {
    const utils = await renderRevealedEmptyChat();
    const list = utils.getByTestId('chat-message-list');

    // Reading history: ~900 px above the bottom.
    await act(async () => {
      fireEvent(list, 'scroll', scrollMetrics(900));
    });
    scrollSpy.mockClear();

    getRecentConversationMessages.mockResolvedValue([
      makeMsg('m-history', partnerEntityId, 'old line'),
      makeMsg('m-reply2', partnerEntityId, 'new line'),
    ]);
    await act(async () => {
      EntitySessionService.emit('message:received', INTERACTION_ID, {});
    });
    await flush();

    await act(async () => {
      fireEvent(list, 'contentSizeChange', 320, 1700);
    });

    expect(scrollSpy).not.toHaveBeenCalled();
    await utils.unmount();
  });
});

