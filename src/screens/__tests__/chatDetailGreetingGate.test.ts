/**
 * ChatDetailScreen — render-only greeting gate tests (§1-10).
 *
 * `shouldShowEmptyChatHint` is the display mirror of the engine's truly-new-chat
 * gate: show the (P1-disabled) "generate a greeting" hint ONLY when the engine
 * reported `has_first_mes === false` AND the conversation has zero messages.
 */
import {
  buildGreetingSwipes,
  hasAuthoredGreeting,
  isTranscriptUsed,
  resolveEmptyChatHintKey,
  resolveEmptyTranscriptHintKey,
  shouldRevealEmptyChat,
  shouldShowEmptyChatHint,
} from '../ChatDetailScreen';

describe('shouldShowEmptyChatHint (P1 empty-chat hint gate)', () => {
  it('shows the hint when has_first_mes=false and the chat has zero messages', () => {
    expect(shouldShowEmptyChatHint(false, 0)).toBe(true);
  });

  it('hides the hint when has_first_mes is true (greeting arrives as a message)', () => {
    expect(shouldShowEmptyChatHint(true, 0)).toBe(false);
  });

  it('hides the hint when the INIT_ENTITY signal has not arrived yet (null)', () => {
    expect(shouldShowEmptyChatHint(null, 0)).toBe(false);
  });

  it('hides the hint once the conversation has messages (existing chat)', () => {
    expect(shouldShowEmptyChatHint(false, 1)).toBe(false);
    expect(shouldShowEmptyChatHint(true, 3)).toBe(false);
  });
});

describe('shouldRevealEmptyChat (empty-chat splash reveal gate)', () => {
  it('reveals once loading settled with has_first_mes=false and zero messages', () => {
    expect(shouldRevealEmptyChat(false, false, 0)).toBe(true);
  });

  it('ALSO reveals for has_first_mes=true with zero rows (robust to 0 rows, 2-2c §7.1)', () => {
    // A greeting was promised but the transcript is empty (read race / wrong
    // POV): the splash must release to the truthful empty state, never hang.
    expect(shouldRevealEmptyChat(false, true, 0)).toBe(true);
  });

  it('holds the splash while the INIT_ENTITY signal is unknown (null / still loading)', () => {
    expect(shouldRevealEmptyChat(false, null, 0)).toBe(false);
    expect(shouldRevealEmptyChat(true, false, 0)).toBe(false);
    expect(shouldRevealEmptyChat(true, true, 0)).toBe(false);
  });

  it('never fires for non-empty chats (the content reveal owns those)', () => {
    expect(shouldRevealEmptyChat(false, false, 1)).toBe(false);
    expect(shouldRevealEmptyChat(false, true, 3)).toBe(false);
  });
});

describe('isTranscriptUsed (D19 unused vs used)', () => {
  it('treats an empty chat and a greeting-only transcript as unused', () => {
    expect(isTranscriptUsed([])).toBe(false);
    expect(
      isTranscriptUsed([{ message_type: 'greeting' } as any]),
    ).toBe(false);
  });

  it('treats any non-greeting row as used', () => {
    expect(
      isTranscriptUsed([
        { message_type: 'greeting' },
        { message_type: 'text' },
      ] as any),
    ).toBe(true);
    expect(isTranscriptUsed([{ message_type: 'audio' } as any])).toBe(true);
  });
});

describe('resolveEmptyTranscriptHintKey (truthful empty state at 0 rows)', () => {
  it('keeps the classic hint when has_first_mes=false and zero rows', () => {
    expect(
      resolveEmptyTranscriptHintKey({
        loading: false,
        hasFirstMes: false,
        messageCount: 0,
        authoredGreeting: true,
      }),
    ).toBe('greetingAlreadyShownHint');
  });

  it('shows a truthful hint for a revealed empty transcript with has_first_mes=true', () => {
    expect(
      resolveEmptyTranscriptHintKey({
        loading: false,
        hasFirstMes: true,
        messageCount: 0,
        authoredGreeting: true,
      }),
    ).toBe('greetingAlreadyShownHint');
    expect(
      resolveEmptyTranscriptHintKey({
        loading: false,
        hasFirstMes: true,
        messageCount: 0,
        authoredGreeting: false,
      }),
    ).toBe('noGreetingHint');
  });

  it('shows nothing while loading, unknown, or non-empty', () => {
    expect(
      resolveEmptyTranscriptHintKey({
        loading: true,
        hasFirstMes: true,
        messageCount: 0,
        authoredGreeting: true,
      }),
    ).toBeNull();
    expect(
      resolveEmptyTranscriptHintKey({
        loading: false,
        hasFirstMes: null,
        messageCount: 0,
        authoredGreeting: true,
      }),
    ).toBeNull();
    expect(
      resolveEmptyTranscriptHintKey({
        loading: false,
        hasFirstMes: true,
        messageCount: 2,
        authoredGreeting: true,
      }),
    ).toBeNull();
  });
});

describe('hasAuthoredGreeting (F4: does the card carry an opening at all?)', () => {
  it('detects an authored first_mes', () => {
    expect(hasAuthoredGreeting({ first_mes: 'September 1991 — the train' })).toBe(true);
  });

  it('detects authored alternates without a first_mes', () => {
    expect(
      hasAuthoredGreeting({ first_mes: '   ', alternate_greetings: '["Alt one"]' }),
    ).toBe(true);
  });

  it('is false for a card with neither (or no profile yet)', () => {
    expect(hasAuthoredGreeting({ first_mes: '', alternate_greetings: '[]' })).toBe(false);
    expect(hasAuthoredGreeting({ first_mes: '   ', alternate_greetings: '{not json' })).toBe(false);
    expect(hasAuthoredGreeting(null)).toBe(false);
  });
});

describe('resolveEmptyChatHintKey (F4: truthful empty-chat copy)', () => {
  const base = { hasFirstMes: false, messageCount: 0 };

  it('says "no greeting" when the card has no authored opening', () => {
    expect(resolveEmptyChatHintKey({ ...base, authoredGreeting: false })).toBe(
      'noGreetingHint',
    );
  });

  it('says "already shown" for a returning conversation whose opening was gated', () => {
    // F4: the greeting gate delivers the authored opening at most once per
    // (character, persona) pair, so a later conversation opens empty with
    // has_first_mes=false even though the card HAS 8 openings.
    expect(resolveEmptyChatHintKey({ ...base, authoredGreeting: true })).toBe(
      'greetingAlreadyShownHint',
    );
  });

  it('shows nothing outside the empty-chat gate', () => {
    expect(
      resolveEmptyChatHintKey({ hasFirstMes: true, messageCount: 0, authoredGreeting: true }),
    ).toBeNull();
    expect(
      resolveEmptyChatHintKey({ hasFirstMes: null, messageCount: 0, authoredGreeting: true }),
    ).toBeNull();
    expect(
      resolveEmptyChatHintKey({ hasFirstMes: false, messageCount: 3, authoredGreeting: true }),
    ).toBeNull();
  });
});

describe('buildGreetingSwipes (authored swipes: first_mes + alternate_greetings)', () => {
  it('prepends the delivered greeting to the parsed alternate_greetings', () => {
    expect(
      buildGreetingSwipes('Hello!', { alternate_greetings: '["Alt one","Alt two"]' }),
    ).toEqual(['Hello!', 'Alt one', 'Alt two']);
  });

  it('degrades to just the delivered greeting when the profile is missing', () => {
    expect(buildGreetingSwipes('Hello!', null)).toEqual(['Hello!']);
    expect(buildGreetingSwipes('Hello!', {})).toEqual(['Hello!']);
  });

  it('degrades to just the delivered greeting for malformed JSON columns', () => {
    expect(buildGreetingSwipes('Hello!', { alternate_greetings: '{not json' })).toEqual([
      'Hello!',
    ]);
    expect(buildGreetingSwipes('Hello!', { alternate_greetings: '"just a string"' })).toEqual([
      'Hello!',
    ]);
  });

  it('drops blank greetings (delivered or alternate)', () => {
    expect(
      buildGreetingSwipes('  ', { alternate_greetings: '["", "Real one", null]' }),
    ).toEqual(['Real one']);
  });
});
