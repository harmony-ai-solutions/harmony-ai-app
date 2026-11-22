/**
 * Phase 6-2 — Rive manifest editor model.
 *
 * Pins the three pure translations the phone editor needs: any accepted
 * document → rows, rows → the authored JSON object, and validation through the
 * shared `validateRiveManifest()` (never a re-implementation).
 */

import {
  draftFromManifest,
  isCanonicalViseme,
  manifestFromDraft,
  riveAssetsOf,
  riveInventoryOf,
  validateDraft,
  visemeOptions,
} from '../avatarRiveManifestEditor';

const AUTHORED = {
  artboard: 'Character',
  stateMachine: 'Main',
  defaultState: 'neutral',
  mappings: {
    neutral: { input: 'expr_neutral' },
    joy: { input: 'expr_joy', value: true },
    anger: { input: 'expression', value: 0.2 },
    // legacy string form
    sadness: 'expr_sad',
  },
  visemes: { aa: 'mouth_aa', MB: { input: 'mouth_MB' } },
  stances: { bow: { input: 'is_bowing', value: true } },
  triggers: {
    speaking: 'on_speak',
    listeningStart: { input: 'on_listen' },
  },
  extraField: { keep: 'me' },
};

describe('document → rows', () => {
  it('reads both the authored object and a resolved manifest wrapper', () => {
    const fromAuthored = draftFromManifest(AUTHORED);
    expect(fromAuthored.artboard).toBe('Character');
    expect(fromAuthored.stateMachine).toBe('Main');
    expect(fromAuthored.defaultState).toBe('neutral');
    expect(fromAuthored.mappings.map(row => row.key)).toEqual([
      'neutral',
      'joy',
      'anger',
      'sadness',
    ]);
    expect(fromAuthored.mappings[1]).toEqual({
      key: 'joy',
      input: 'expr_joy',
      valueKind: 'boolean',
      valueText: 'true',
    });
    expect(fromAuthored.mappings[2].valueKind).toBe('number');
    expect(fromAuthored.mappings[2].valueText).toBe('0.2');
    expect(fromAuthored.mappings[3].valueKind).toBe('unset');
    expect(fromAuthored.triggers.speaking).toBe('on_speak');
    expect(fromAuthored.triggers.listening).toBe('on_listen');
    expect(fromAuthored.triggers.thinking).toBe('');
    expect(fromAuthored.extras).toEqual({ extraField: { keep: 'me' } });

    const wrapped = draftFromManifest({
      library_item_id: 'lib-1',
      variant: 'rive',
      manifest: AUTHORED,
      assets: [{ id: 'a' }],
    });
    expect(wrapped.artboard).toBe('Character');
    expect(wrapped.extras).not.toHaveProperty('library_item_id');
  });

  it('accepts the snake_case aliases', () => {
    const draft = draftFromManifest({
      artboard_name: 'Hero',
      state_machine: 'SM',
      default_state: 'calm',
      inputs: { joy: { input: 'i_joy' } },
    });
    expect(draft.artboard).toBe('Hero');
    expect(draft.stateMachine).toBe('SM');
    expect(draft.defaultState).toBe('calm');
    expect(draft.mappings[0]).toEqual({
      key: 'joy',
      input: 'i_joy',
      valueKind: 'unset',
      valueText: '',
    });
  });
});

describe('rows → document', () => {
  it('round-trips the authored document', () => {
    const authored = manifestFromDraft(draftFromManifest(AUTHORED));
    expect(authored.artboard).toBe('Character');
    expect(authored.stateMachine).toBe('Main');
    expect(authored.defaultState).toBe('neutral');
    expect(authored.mappings).toEqual({
      neutral: { input: 'expr_neutral' },
      joy: { input: 'expr_joy', value: true },
      anger: { input: 'expression', value: 0.2 },
      sadness: { input: 'expr_sad' },
    });
    expect(authored.visemes).toEqual({
      aa: { input: 'mouth_aa' },
      MB: { input: 'mouth_MB' },
    });
    expect(authored.stances).toEqual({
      bow: { input: 'is_bowing', value: true },
    });
    expect(authored.triggers).toEqual({
      speaking: { input: 'on_speak' },
      listening: { input: 'on_listen' },
    });
    expect(authored.extraField).toEqual({ keep: 'me' });

    // A second round-trip is stable (the editor authors canonical keys only).
    expect(manifestFromDraft(draftFromManifest(authored))).toEqual(authored);
  });

  it('drops rows with no key or no input and normalizes aliases away', () => {
    const authored = manifestFromDraft({
      artboard: 'A',
      stateMachine: '',
      defaultState: '',
      mappings: [{ key: '', input: 'x', valueKind: 'unset', valueText: '' }],
      visemes: [{ viseme: 'aa', input: '' }],
      stances: [],
      triggers: { speaking: '', listening: 'y', thinking: '' },
      extras: { artboard_name: 'legacy', keep: 1 },
    });
    expect(authored.mappings).toEqual({});
    expect(authored.visemes).toEqual({});
    expect(authored.triggers).toEqual({ listening: { input: 'y' } });
    expect(authored).not.toHaveProperty('artboard_name');
    expect(authored.keep).toBe(1);
  });
});

describe('validation wiring', () => {
  it('errors with missing_source without resolved assets', () => {
    const validation = validateDraft(draftFromManifest(AUTHORED), null);
    expect(validation.ok).toBe(false);
    expect(validation.issues.some(issue => issue.code === 'missing_source')).toBe(
      true,
    );
  });

  it('passes with a resolved .riv and warns about missing names', () => {
    const assets = [
      {
        id: 'riv-1',
        kind: 'riv',
        url: '/api/avatar/assets/riv-1',
        flags: {},
      },
    ];
    expect(riveAssetsOf({ assets }).map(asset => asset.id)).toEqual(['riv-1']);

    const validation = validateDraft(
      draftFromManifest({ ...AUTHORED, stateMachine: '' }),
      riveAssetsOf({ assets }),
    );
    expect(validation.ok).toBe(true);
    const codes = validation.issues.map(issue => issue.code);
    expect(codes).toContain('missing_state_machine');
    expect(validation.issues.every(issue => issue.severity === 'warning')).toBe(
      true,
    );
  });

  it('reads the engine inventory for suggestions', () => {
    expect(
      riveInventoryOf({
        assets: [
          {
            flags: {
              artboards: ['Character', 'Face'],
              state_machines: ['Main'],
            },
          },
        ],
      }),
    ).toEqual({ artboards: ['Character', 'Face'], stateMachines: ['Main'] });
  });
});

describe('viseme helpers', () => {
  it('offers canonical visemes plus authored aliases', () => {
    expect(visemeOptions().length).toBeGreaterThan(9);
    expect(isCanonicalViseme('aa')).toBe(true);
    expect(isCanonicalViseme('MB')).toBe(true);
    expect(isCanonicalViseme('nope')).toBe(false);
  });
});
