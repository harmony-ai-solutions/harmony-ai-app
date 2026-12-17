/**
 * Reveal note slice of the avatar stage store (phases 8-3/8-6).
 *
 * `setEntityRevealNote` records the engine-composed note when present and
 * CLEARS it when the update carried none (no second line), trims blank values,
 * and never persists.
 */

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

import {
  avatarStageActions,
  resetAvatarStageStore,
} from '../avatarStageStore';

beforeEach(() => {
  resetAvatarStageStore();
});

describe('avatarStageActions reveal note', () => {
  it('stores a note per entity with trimmed params', () => {
    avatarStageActions.setEntityRevealNote(
      'char-1',
      {
        key: ' reveal.changed_outfit ',
        text: ' *Mira switches to their Gown* ',
        params: { name: 'Mira', design: 'Gown', bad: 3 as never },
      },
      'avap-2',
      1234,
    );

    const entry = avatarStageActions.revealNoteFor('char-1');
    expect(entry).toMatchObject({
      id: 'avap-2:1234',
      entityId: 'char-1',
      appearanceId: 'avap-2',
      at: 1234,
      note: {
        key: 'reveal.changed_outfit',
        text: '*Mira switches to their Gown*',
        params: { name: 'Mira', design: 'Gown' },
      },
    });
    expect(avatarStageActions.revealNoteFor('other')).toBeNull();
  });

  it('clears the note when an update arrives without one', () => {
    avatarStageActions.setEntityRevealNote('char-1', {
      key: 'reveal.changed_outfit',
      text: '*Mira switches to their Gown*',
      params: { name: 'Mira' },
    });
    expect(avatarStageActions.revealNoteFor('char-1')).not.toBeNull();

    avatarStageActions.setEntityRevealNote('char-1', null, 'avap-3');
    expect(avatarStageActions.revealNoteFor('char-1')).toBeNull();
  });

  it('drops a note whose key and text are blank', () => {
    avatarStageActions.setEntityRevealNote('char-1', {
      key: '  ',
      text: '',
      params: {},
    });
    expect(avatarStageActions.revealNoteFor('char-1')).toBeNull();
  });

  it('keeps entries for other entities when one is cleared', () => {
    avatarStageActions.setEntityRevealNote('char-1', {
      key: 'reveal.changed_outfit',
      text: 'one',
      params: {},
    });
    avatarStageActions.setEntityRevealNote('char-2', {
      key: 'reveal.changed_outfit',
      text: 'two',
      params: {},
    });
    avatarStageActions.clearEntityRevealNote('char-1');
    expect(avatarStageActions.revealNoteFor('char-1')).toBeNull();
    expect(avatarStageActions.revealNoteFor('char-2')?.note.text).toBe('two');
  });

  it('reset clears every reveal note', () => {
    avatarStageActions.setEntityRevealNote('char-1', {
      key: 'reveal.changed_outfit',
      text: 'one',
      params: {},
    });
    resetAvatarStageStore();
    expect(avatarStageActions.revealNoteFor('char-1')).toBeNull();
  });
});

