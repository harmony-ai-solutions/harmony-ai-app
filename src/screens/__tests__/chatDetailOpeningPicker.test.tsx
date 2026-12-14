/**
 * ChatDetailScreen — authored-opening picker (contract 1.15.0, SELECT_GREETING).
 *
 * Verifies:
 *  - a FIRST-EVER chat (INIT_ENTITY reported `has_first_mes=true`, the default
 *    opening arrived as a message) opens the picker once, with rows built from
 *    the card in engine-index order (0 = default, n = alternate[n-1], -1 last);
 *  - a RETURNING conversation (`has_first_mes=false`, zero messages) does NOT
 *    auto-open it (the menu action is the path there);
 *  - "Start without an opening" dispatches greeting_index -1 and drops the
 *    greeting bubble locally (a removal emits no event);
 *  - picking an alternate dispatches its engine index;
 *  - the menu's "Restart from opening…" opens the same list and CONFIRMS before
 *    dispatching.
 */
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ChatDetailScreen } from '../ChatDetailScreen';
import EntitySessionService from '../../services/EntitySessionService';

const mockShowAlert = jest.fn();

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

const mockLogWarn = jest.fn();
jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: (...args: any[]) => mockLogWarn(...args),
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
  useAppAlert: () => ({ showAlert: mockShowAlert }),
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
  svc.selectGreeting = jest.fn();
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

// The header resolution awaits the marketplace lock gate BEFORE loading the
// partner profile — keep it deterministic (own library is never locked).
jest.mock('../../services/marketplace/MarketplaceService', () => ({
  __esModule: true,
  isChatLocked: jest.fn().mockResolvedValue(false),
  isChatLockedSync: jest.fn().mockReturnValue(false),
}));

jest.mock('../../services/variant/entityAccess', () => ({
  isEntityLocked: jest.fn().mockResolvedValue(false),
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
  getCharacterProfile: jest.fn(),
  imageToDataURL: jest.fn().mockReturnValue(null),
}));

jest.mock('../../services/engine/repositories/entities', () => ({
  getAllEntities: jest.fn().mockResolvedValue([
    {
      id: 'char-entity',
      alias: 'Draconia',
      character_profile_id: 'profile-draconia',
      entity_type: 'character',
    },
    { id: 'user-entity', alias: 'You', entity_type: 'user' },
  ]),
  deleteEntity: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../services/engine/repositories/interactions', () => ({
  deriveParticipantKey: jest.fn().mockReturnValue('pk'),
  deriveScopeFromParticipants: jest.fn().mockReturnValue('one_on_one'),
}));

jest.mock('../../components/themed/ScreenHeader', () => {
  const React = require('react');
  const { View } = require('react-native');
  // Render the `right` controls: the entity menu button (and therefore the
  // "Restart from opening…" row) lives there.
  return {
    __esModule: true,
    ScreenHeader: ({ right }: any) =>
      React.createElement(View, { testID: 'screen-header-mock' }, right),
  };
});

jest.mock('../../components/themed/ThemedView', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, ThemedView: ({ children, style, ...props }: any) => React.createElement(View, { style, ...props }, children) };
});

jest.mock('../../components/themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return { __esModule: true, ThemedText: ({ children, style, ...props }: any) => React.createElement(Text, { style, ...props }, children) };
});

jest.mock('../../components/chat/ChatBubble', () => ({
  __esModule: true,
  ChatBubble: () => null,
  isPartnerMessage: (m: any, own: string) => m.sender_entity_id !== own,
}));

jest.mock('../../components/chat/ChatInputBar', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, ChatInputBar: (props: any) => React.createElement(View, { testID: 'chat-input-mock', ...props }) };
});

jest.mock('../../components/chat/TypingIndicator', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, TypingIndicator: () => React.createElement(View, { testID: 'typing-indicator-mock' }) };
});

jest.mock('../../components/chat/NewMessagesDivider', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, NewMessagesDivider: () => React.createElement(View, { testID: 'new-messages-divider-mock' }) };
});

jest.mock('../../components/emoji/EmojiPickerInline', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, EmojiPickerInline: () => React.createElement(View, { testID: 'emoji-picker-mock' }) };
});

// Keep the real positional parser shape (the screen derives the preview carousel
// from it), but render nothing — the picker is the surface under test.
jest.mock('../../components/chat/AlternateGreetingSwiper', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    AlternateGreetingSwiper: (props: any) =>
      React.createElement(View, { testID: 'greeting-swiper-mock', ...props }),
    parseAlternateGreetings: (json: string | null | undefined) => {
      if (!json) return [];
      try {
        const parsed = JSON.parse(json);
        return Array.isArray(parsed)
          ? parsed.filter((x: any) => typeof x === 'string' && x.trim().length > 0)
          : [];
      } catch {
        return [];
      }
    },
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

// The picker sheet itself is covered by its own render; here the SCREEN's props
// are what matter (open mode, rows, preselection, dispatch callbacks).
jest.mock('../../components/chat/GreetingPickerSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    GreetingPickerSheet: (props: any) =>
      React.createElement(View, {
        testID: 'greeting-picker-sheet',
        open: props.open,
        mode: props.mode,
        options: props.options,
        selectedIndex: props.selectedIndex,
        busy: props.busy,
        onSelect: props.onSelect,
        onDismiss: props.onDismiss,
        scenario: props.scenario,
        used: props.used,
        userName: props.userName,
      }),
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

const { getRecentConversationMessages } = require('../../services/engine/repositories/conversation_messages');
const { getCharacterProfile } = require('../../services/engine/repositories/characters');

const ownEntityId = 'user-entity';
const partnerEntityId = 'char-entity';

const FIRST_MES =
  'September 1991 — First Year, Hogwarts Express\nDraconia Malfoy stops in the compartment doorway.';
const ALTERNATES = [
  'September 1992 — Second Year, Quidditch Pitch\nDraconia lands a brand-new Nimbus 2001.',
  'December 1993 — Third Year, Hogsmeade\nSnow has collected along Draconia\'s pale hair.',
  'December 1994 — Fourth Year, Yule Ball\nDraconia insists she does not care.',
  'September 1995 — Fifth Year, Hogwarts Express\nDraconia taps the new prefect badge.',
  'February 1997 — Sixth Year, Outside the Room of Requirement\nDraconia nearly collides with Harry.',
  'Summer 1997 — Seventh Year, Malfoy Manor\nMalfoy Manor no longer feels like home.',
  'May 1998 — After the Battle, a Ward She Does Not Know\nDraconia wakes to a ceiling she has never seen.',
];

const PROFILE = {
  id: 'profile-draconia',
  name: 'Draconia Malfoy',
  nickname: '',
  first_mes: FIRST_MES,
  alternate_greetings: JSON.stringify(ALTERNATES),
  scenario:
    'The story takes place during Draconia Malfoy\'s Hogwarts years, with the chosen opening establishing the current school year.',
};

function makeGreetingMsg(content = FIRST_MES) {
  return {
    id: 'msg-greeting',
    entity_id: ownEntityId,
    sender_entity_id: partnerEntityId,
    interaction_id: 'ix-test',
    content,
    message_type: 'greeting',
    audio_duration: null,
    audio_data: null,
    audio_mime_type: null,
    image_data: null,
    image_mime_type: null,
    vl_model: null,
    vl_model_interpretation: null,
    emotional_state_bits: 0,
    is_recon_followup: false,
    is_edited: false,
    edit_of_message_id: null,
    is_read: true,
    created_at: new Date(),
    updated_at: new Date(),
    deleted_at: null,
  };
}

const route = {
  key: 'chat-detail-1',
  name: 'ChatDetail',
  params: {
    interactionId: 'ix-test',
    participantKey: 'pk',
    participantIds: [ownEntityId, partnerEntityId],
    entityId: ownEntityId,
    entityName: 'Draconia Malfoy',
  },
} as any;
const navigation = { goBack: jest.fn(), navigate: jest.fn() } as any;

async function renderScreen() {
  const utils = await render(<ChatDetailScreen route={route} navigation={navigation} />);
  // Let the header/profile resolution settle.
  await act(async () => {});
  return utils;
}

function emitSessionStarted(hasFirstMes: boolean) {
  return act(async () => {
    (EntitySessionService as any).emit('session:started', 'ix-test', {
      interactionId: 'ix-test',
      ownEntityId,
      participantIds: [ownEntityId, partnerEntityId],
      hasFirstMes,
    });
  });
}

describe('ChatDetailScreen — authored-opening picker (SELECT_GREETING)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockShowAlert.mockClear();
    getRecentConversationMessages.mockResolvedValue([]);
    getCharacterProfile.mockResolvedValue(PROFILE);
    (EntitySessionService as any).selectGreeting.mockResolvedValue({
      greeting: '',
      interactionId: 'ix-test',
      greetingIndex: 0,
      replacedInPlace: true,
    });
  });

  it('opens the picker for a first-ever chat with openings (default preselected)', async () => {
    getRecentConversationMessages.mockResolvedValue([makeGreetingMsg()]);
    const utils = await renderScreen();
    await emitSessionStarted(true);
    await act(async () => {});

    const sheet = utils.getByTestId('greeting-picker-sheet');
    expect(sheet.props.open).toBe(true);
    expect(sheet.props.mode).toBe('first');
    expect(sheet.props.selectedIndex).toBe(0);
    expect(sheet.props.scenario).toContain('Hogwarts years');

    // Engine-index rows: 0, 1..7 (each authored alternate), -1 last.
    const indices = sheet.props.options.map((o: any) => o.index);
    expect(indices).toEqual([0, 1, 2, 3, 4, 5, 6, 7, -1]);
    expect(sheet.props.options[0].kind).toBe('default');
    expect(sheet.props.options[0].tag).toBe('First Year');
    expect(sheet.props.options[7].firstLine).toContain('After the Battle');
    expect(sheet.props.options[8].kind).toBe('none');
  });

  it('does NOT auto-open for a returning conversation (no default was delivered)', async () => {
    getRecentConversationMessages.mockResolvedValue([]);
    const utils = await renderScreen();
    await emitSessionStarted(false);
    await act(async () => {});

    expect(utils.getByTestId('greeting-picker-sheet').props.open).toBe(false);
  });

  it('"Start without an opening" dispatches greeting_index -1 and drops the bubble', async () => {
    getRecentConversationMessages.mockResolvedValue([makeGreetingMsg()]);
    const utils = await renderScreen();
    await emitSessionStarted(true);
    await act(async () => {});

    const sheet = utils.getByTestId('greeting-picker-sheet');
    await act(async () => {
      sheet.props.onSelect(-1);
    });

    expect((EntitySessionService as any).selectGreeting).toHaveBeenCalledTimes(1);
    expect((EntitySessionService as any).selectGreeting).toHaveBeenCalledWith({
      entityId: partnerEntityId,
      targetEntityId: ownEntityId,
      greetingIndex: -1,
    });

    // A removal emits NO event — the greeting bubble is dropped, and the empty
    // chat previews every authored opening with NO live page (D21: starts at
    // 1/8, none highlighted).
    const swiper = utils.getByTestId('greeting-swiper-mock');
    expect(swiper.props.liveIndex).toBeNull();
    expect(swiper.props.greetings).toEqual([FIRST_MES, ...ALTERNATES]);
    expect(utils.getByTestId('greeting-picker-sheet').props.open).toBe(false);
    // The truthful empty-chat hint is now the "already shown" variant.
    expect(utils.getByText('scenario:greetingAlreadyShownHint')).toBeTruthy();
  });

  it('picking an alternate (index 7) dispatches that exact engine index', async () => {
    getRecentConversationMessages.mockResolvedValue([makeGreetingMsg()]);
    (EntitySessionService as any).selectGreeting.mockResolvedValue({
      greeting: ALTERNATES[6],
      interactionId: 'ix-test',
      greetingIndex: 7,
      replacedInPlace: true,
    });
    const utils = await renderScreen();
    await emitSessionStarted(true);
    await act(async () => {});

    const sheet = utils.getByTestId('greeting-picker-sheet');
    const option = sheet.props.options.find((o: any) => o.index === 7);
    expect(option.firstLine).toContain('After the Battle');

    // The engine replaced the greeting in place: the next read returns the
    // newly seeded opening.
    getRecentConversationMessages.mockResolvedValue([makeGreetingMsg(ALTERNATES[6])]);

    await act(async () => {
      sheet.props.onSelect(7);
    });

    expect((EntitySessionService as any).selectGreeting).toHaveBeenCalledWith({
      entityId: partnerEntityId,
      targetEntityId: ownEntityId,
      greetingIndex: 7,
    });
    // The reload renders the newly seeded opening in the transcript.
    const swiper = utils.getByTestId('greeting-swiper-mock');
    expect(swiper.props.activeLabel).toBe(
      'scenario:openingIndexed · After the Battle',
    );
    // Every authored opening exactly once in card order; Opening 7 is the 8th
    // page (live at its natural position).
    expect(swiper.props.greetings).toEqual([FIRST_MES, ...ALTERNATES]);
    expect(swiper.props.liveIndex).toBe(7);
  });

  it('swap to Opening 2 in place: carousel lists the default once and Opening 2 once, live at index 2 (3/8)', async () => {
    getRecentConversationMessages.mockResolvedValue([makeGreetingMsg()]);
    (EntitySessionService as any).selectGreeting.mockResolvedValue({
      greeting: ALTERNATES[1],
      interactionId: 'ix-test',
      greetingIndex: 2,
      replacedInPlace: true,
    });
    const utils = await renderScreen();
    await emitSessionStarted(true);
    await act(async () => {});

    const sheet = utils.getByTestId('greeting-picker-sheet');
    getRecentConversationMessages.mockResolvedValue([
      makeGreetingMsg(ALTERNATES[1]),
    ]);
    await act(async () => {
      sheet.props.onSelect(2);
    });
    await act(async () => {});

    const swiper = utils.getByTestId('greeting-swiper-mock');
    // All 8 authored openings, each once (default included, Opening 2 once).
    expect(swiper.props.greetings).toEqual([FIRST_MES, ...ALTERNATES]);
    expect(swiper.props.greetings).toHaveLength(8);
    expect(new Set(swiper.props.greetings).size).toBe(8);
    // Opening 2 is the third page (index 2 → 3/8) and is the live one.
    expect(swiper.props.liveIndex).toBe(2);
    expect(swiper.props.greetings[swiper.props.liveIndex]).toBe(ALTERNATES[1]);
    expect(swiper.props.activeLabel).toBe(
      'scenario:openingIndexed · Third Year',
    );
  });

  it('menu "Restart from opening…" opens the list, passes used/userName and dispatches on confirm', async () => {
    // A started conversation: greeting + one user turn.
    getRecentConversationMessages.mockResolvedValue([
      makeGreetingMsg(),
      {
        ...makeGreetingMsg(),
        id: 'msg-user',
        sender_entity_id: ownEntityId,
        message_type: 'text',
        content: 'Hi!',
      },
    ]);
    const utils = await renderScreen();
    await emitSessionStarted(false);
    await act(async () => {});

    // Returning conversation → no auto picker.
    expect(utils.getByTestId('greeting-picker-sheet').props.open).toBe(false);

    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-entity-menu-button'));
    });
    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-restart-from-opening'));
    });

    const sheet = utils.getByTestId('greeting-picker-sheet');
    expect(sheet.props.open).toBe(true);
    expect(sheet.props.mode).toBe('restart');
    // The live opening (the delivered default) is preselected.
    expect(sheet.props.selectedIndex).toBe(0);
    // D25: the sheet owns the preview + D19 copy; the screen tells it whether
    // the chat is used and the {{user}} display name for macro resolution.
    expect(sheet.props.used).toBe(true);
    expect(sheet.props.userName).toBe('You');

    // The preview panel's confirm calls onSelect → SELECT_GREETING dispatch;
    // no native alert is raised any more.
    await act(async () => {
      sheet.props.onSelect(7);
    });
    expect(mockShowAlert).not.toHaveBeenCalled();
    expect((EntitySessionService as any).selectGreeting).toHaveBeenCalledWith({
      entityId: partnerEntityId,
      targetEntityId: ownEntityId,
      greetingIndex: 7,
    });
  });

  it('unused chat (greeting only) passes used=false so the preview shows the replace copy', async () => {
    getRecentConversationMessages.mockResolvedValue([makeGreetingMsg()]);
    const utils = await renderScreen();
    await emitSessionStarted(true);
    await act(async () => {});

    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-entity-menu-button'));
    });
    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-restart-from-opening'));
    });
    const sheet = utils.getByTestId('greeting-picker-sheet');
    expect(sheet.props.used).toBe(false);
    await act(async () => {
      sheet.props.onSelect(7);
    });
    expect(mockShowAlert).not.toHaveBeenCalled();
    expect((EntitySessionService as any).selectGreeting).toHaveBeenCalledWith({
      entityId: partnerEntityId,
      targetEntityId: ownEntityId,
      greetingIndex: 7,
    });
  });

  it('unused chat + no opening dispatches greeting_index -1 on confirm', async () => {
    getRecentConversationMessages.mockResolvedValue([makeGreetingMsg()]);
    const utils = await renderScreen();
    await emitSessionStarted(true);
    await act(async () => {});

    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-entity-menu-button'));
    });
    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-restart-from-opening'));
    });
    const sheet = utils.getByTestId('greeting-picker-sheet');
    expect(sheet.props.used).toBe(false);
    await act(async () => {
      sheet.props.onSelect(-1);
    });
    expect(mockShowAlert).not.toHaveBeenCalled();
    expect((EntitySessionService as any).selectGreeting).toHaveBeenCalledWith({
      entityId: partnerEntityId,
      targetEntityId: ownEntityId,
      greetingIndex: -1,
    });
  });

  it('used chat restart keeps earlier messages and appends the new opening (D19/D20)', async () => {
    const earlier = [
      makeGreetingMsg(),
      {
        ...makeGreetingMsg(),
        id: 'msg-user',
        sender_entity_id: ownEntityId,
        message_type: 'text',
        content: 'Hi!',
      },
    ];
    getRecentConversationMessages.mockResolvedValue(earlier);
    const utils = await renderScreen();
    await emitSessionStarted(false);
    await act(async () => {});

    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-entity-menu-button'));
    });
    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-restart-from-opening'));
    });
    const sheet = utils.getByTestId('greeting-picker-sheet');
    expect(sheet.props.selectedIndex).toBe(0);
    expect(sheet.props.used).toBe(true);

    // Engine Behaviour B: new interaction seeded with the opening; earlier
    // rows stay in the transcript above the appended greeting row.
    (EntitySessionService as any).selectGreeting.mockResolvedValue({
      greeting: ALTERNATES[6],
      interactionId: 'ix-new',
      greetingIndex: 7,
      replacedInPlace: false,
    });
    const newGreeting = {
      ...makeGreetingMsg(ALTERNATES[6]),
      id: 'msg-greeting-new',
      interaction_id: 'ix-new',
    };
    getRecentConversationMessages.mockResolvedValue([
      ...earlier,
      newGreeting,
    ]);

    await act(async () => {
      sheet.props.onSelect(7);
    });
    await act(async () => {});

    expect((EntitySessionService as any).selectGreeting).toHaveBeenCalledWith({
      entityId: partnerEntityId,
      targetEntityId: ownEntityId,
      greetingIndex: 7,
    });
    // The live opening marker resolves from the NEWEST greeting row.
    expect(utils.getByTestId('greeting-swiper-mock').props.activeLabel).toBe(
      'scenario:openingIndexed · After the Battle',
    );
    // No app/engine disagreement was logged (both agree: used → restart).
    expect(mockLogWarn).not.toHaveBeenCalledWith(
      expect.stringContaining('SELECT_GREETING: app transcript'),
    );
  });

  it('used chat + no opening restart keeps earlier messages (does not filter earlier greeting)', async () => {
    const earlier = [
      makeGreetingMsg(),
      {
        ...makeGreetingMsg(),
        id: 'msg-user',
        sender_entity_id: ownEntityId,
        message_type: 'text',
        content: 'Hi!',
      },
    ];
    getRecentConversationMessages.mockResolvedValue(earlier);
    const utils = await renderScreen();
    await emitSessionStarted(false);
    await act(async () => {});

    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-entity-menu-button'));
    });
    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-restart-from-opening'));
    });
    const sheet = utils.getByTestId('greeting-picker-sheet');
    expect(sheet.props.used).toBe(true);

    (EntitySessionService as any).selectGreeting.mockResolvedValue({
      greeting: '',
      interactionId: 'ix-new-empty',
      greetingIndex: -1,
      replacedInPlace: false,
    });
    // Earlier messages untouched — the reload still carries all of them.
    getRecentConversationMessages.mockResolvedValue(earlier);

    await act(async () => {
      sheet.props.onSelect(-1);
    });
    await act(async () => {});

    // The earlier conversation (incl. its greeting) is still rendered.
    expect(utils.getByTestId('greeting-swiper-mock')).toBeTruthy();
    expect(utils.getByTestId('greeting-picker-sheet').props.open).toBe(false);
  });

  it('trusts the engine replaced_in_place flag and logs when it disagrees with the transcript', async () => {
    // App sees greeting-only (unused) but engine restarts (replacedInPlace=false).
    getRecentConversationMessages.mockResolvedValue([makeGreetingMsg()]);
    const utils = await renderScreen();
    await emitSessionStarted(true);
    await act(async () => {});

    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-entity-menu-button'));
    });
    await act(async () => {
      fireEvent.press(utils.getByTestId('chat-restart-from-opening'));
    });
    const sheet = utils.getByTestId('greeting-picker-sheet');
    expect(sheet.props.used).toBe(false);

    (EntitySessionService as any).selectGreeting.mockResolvedValue({
      greeting: ALTERNATES[6],
      interactionId: 'ix-engine-restart',
      greetingIndex: 7,
      replacedInPlace: false,
    });
    getRecentConversationMessages.mockResolvedValue([
      makeGreetingMsg(ALTERNATES[6]),
    ]);

    await act(async () => {
      sheet.props.onSelect(7);
    });
    await act(async () => {});
    expect(mockLogWarn).toHaveBeenCalledWith(
      expect.stringContaining('replaced_in_place=false'),
    )
    // Trusts the flag: the reloaded opening is rendered and the sheet closed.
    expect(utils.getByTestId('greeting-swiper-mock').props.activeLabel).toBe(
      'scenario:openingIndexed · After the Battle',
    );
    expect(utils.getByTestId('greeting-picker-sheet').props.open).toBe(false);
  });
});



