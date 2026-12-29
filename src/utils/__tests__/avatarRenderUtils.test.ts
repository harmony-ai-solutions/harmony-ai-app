/**
 * Pure helpers for "Lighting & shading" (phase 14-3, stage 0.7.0):
 * avatar key derivation, effective settings, choice matching and the mount
 * document's host `render` field.
 */

import type { AppearanceDocument } from '@soulbitsai/avatar-stage';

import {
  RENDER_CAST_SHADOWS_CHOICES,
  RENDER_LIGHT_HEIGHT_CHOICES,
  RENDER_RIM_CHOICES,
  RENDER_SHADOW_TYPE_CHOICES,
  RENDER_STYLE_CHOICES,
  builtInStyleFromStageSnapshot,
  documentWithRender,
  documentWithStageSettings,
  documentWithTextureQuality,
  effectiveRenderSettings,
  hasRenderSettings,
  isVrmAppearanceDocument,
  lightHeightChoiceForValue,
  outlineChoiceForWidth,
  outlineColorChoiceForMode,
  patchRenderSettings,
  patchShadowColor,
  renderAvatarKeyFromAppearance,
  renderAvatarKeyFromDocument,
  rimChoiceForValue,
  sanitizeRenderMap,
  shadowColorChoiceForSettings,
  tintChoiceForColor,
  warmthChoiceForColor,
} from '../avatarRenderUtils';

function document(overrides: Partial<AppearanceDocument> = {}): AppearanceDocument {
  return {
    appearance_id: 'avap-1',
    set_id: 'set-1',
    outfit_id: 'default',
    stance: '',
    nsfw: false,
    disabled: false,
    look: {
      library_item_id: 'look-1',
      name: 'Look',
      variant: 'vrm',
      manifest: {},
      assets: [],
    },
    body: null,
    garments: [],
    garments_off: [],
    state: null,
    ...overrides,
  } as AppearanceDocument;
}

describe('builtInStyleFromStageSnapshot', () => {
  it('reads a valid wire built_in_style and tolerates the stage snapshot key', () => {
    expect(builtInStyleFromStageSnapshot({ built_in_style: 'anime' })).toBe('anime');
    expect(builtInStyleFromStageSnapshot({ built_in_style: 'toon' })).toBe('toon');
    expect(builtInStyleFromStageSnapshot({ built_in_style: 'pbr' })).toBe('pbr');
    expect(builtInStyleFromStageSnapshot({ builtInStyle: 'anime' })).toBe('anime');
    expect(builtInStyleFromStageSnapshot({ built_in_style: null })).toBeNull();
    expect(builtInStyleFromStageSnapshot({ built_in_style: 'film' })).toBeNull();
    expect(builtInStyleFromStageSnapshot({})).toBeNull();
    expect(builtInStyleFromStageSnapshot(null)).toBeNull();
    expect(builtInStyleFromStageSnapshot('anime')).toBeNull();
  });
});

describe('avatar key derivation', () => {
  it('uses the set_id, or the look library item id when there is none', () => {
    expect(renderAvatarKeyFromAppearance({ setId: 'set-1', libraryItemId: 'look-1' })).toBe(
      'set-1',
    );
    expect(renderAvatarKeyFromAppearance({ setId: '', libraryItemId: 'look-1' })).toBe(
      'look-1',
    );
    expect(
      renderAvatarKeyFromAppearance({ set_id: null, library_item_id: 'look-2' }),
    ).toBe('look-2');
    expect(renderAvatarKeyFromAppearance(null)).toBe('');

    expect(renderAvatarKeyFromDocument(document())).toBe('set-1');
    expect(renderAvatarKeyFromDocument(document({ set_id: null }))).toBe('look-1');
    expect(renderAvatarKeyFromDocument(document({ set_id: '  ' }))).toBe('look-1');
    expect(renderAvatarKeyFromDocument(null)).toBe('');
  });
});

describe('effective settings + mount document', () => {
  it('merges authored defaults with overrides and detects empty settings', () => {
    expect(
      effectiveRenderSettings(
        { style: 'toon', shading: { tint: '#c08a9a', depth: 0.5 } },
        { shading: { depth: 0.8 } },
      ),
    ).toEqual({ style: 'toon', shading: { tint: '#c08a9a', depth: 0.8 } });
    expect(effectiveRenderSettings({}, {})).toEqual({});
    expect(hasRenderSettings({})).toBe(false);
    expect(hasRenderSettings({ style: 'toon' })).toBe(true);
    expect(patchRenderSettings({ style: 'toon' }, { outline: { width: 0.25 } })).toEqual({
      style: 'toon',
      outline: { width: 0.25 },
    });
  });

  it('puts the effective settings on document.render, and strips it when empty', () => {
    const withRender = documentWithRender(document(), { style: 'toon' });
    expect((withRender as Record<string, unknown>).render).toEqual({ style: 'toon' });
    const cleared = documentWithRender(
      document({ render: { style: 'toon' } } as never),
      {},
    );
    expect((cleared as Record<string, unknown>).render).toBeUndefined();
    expect(cleared.look?.library_item_id).toBe('look-1');
  });

  it('puts texture quality on VRM documents only and leaves Rive alone', () => {
    const vrm = document();
    expect(isVrmAppearanceDocument(vrm)).toBe(true);
    const withQuality = documentWithTextureQuality(vrm, 'low');
    expect((withQuality as Record<string, unknown>).textureQuality).toBe('low');
    expect(vrm.textureQuality).toBeUndefined();

    // Invalid/unset falls back to Automatic on a 3D document.
    expect(
      (documentWithTextureQuality(vrm, null) as Record<string, unknown>).textureQuality,
    ).toBe('auto');

    const rive = document({
      look: {
        library_item_id: 'look-1',
        name: 'Rive',
        variant: 'rive',
        manifest: {},
        assets: [],
      },
    });
    expect(isVrmAppearanceDocument(rive)).toBe(false);
    const untouched = documentWithTextureQuality(rive, 'low');
    expect(untouched).toBe(rive);
    expect((untouched as Record<string, unknown>).textureQuality).toBeUndefined();

    // Combined stage settings: render + texture quality on VRM.
    const staged = documentWithStageSettings(vrm, { style: 'toon' }, 'medium');
    expect((staged as Record<string, unknown>).render).toEqual({ style: 'toon' });
    expect((staged as Record<string, unknown>).textureQuality).toBe('medium');
  });

  it('highlights the exact outline chip, or the nearest chip between values', () => {
    expect(outlineChoiceForWidth(0)).toBe('off');
    expect(outlineChoiceForWidth(0.25)).toBe('thin');
    expect(outlineChoiceForWidth(0.5)).toBe('medium');
    expect(outlineChoiceForWidth(0.8)).toBe('thick');
    // Anime's 0.2 is between Off (0) and Thin (0.25), nearer Thin.
    expect(outlineChoiceForWidth(0.2)).toBe('thin');
    expect(outlineChoiceForWidth(0.6)).toBe('medium');
    expect(outlineChoiceForWidth(Number.NaN)).toBe('off');
  });

  it('matches the sheet choices to stored values', () => {
    expect(tintChoiceForColor('#C08A9A')).toBe('neutral');
    expect(tintChoiceForColor('#c98f74')).toBe('warm');
    expect(tintChoiceForColor('#8a9ac2')).toBe('cool');
    expect(tintChoiceForColor('#123456')).toBeNull();
    expect(warmthChoiceForColor('#FFFFFF')).toBe('neutral');
    expect(warmthChoiceForColor('#dce8ff')).toBe('cool');
    expect(warmthChoiceForColor('#ffe6c4')).toBe('warm');
    expect(warmthChoiceForColor('')).toBeNull();
  });

  it('sanitises the persisted map', () => {
    expect(sanitizeRenderMap({ e: { a: { style: 'toon', junk: 1 } } })).toEqual({
      e: { a: { style: 'toon' } },
    });
    expect(sanitizeRenderMap({ e: { a: { style: 'nope' } } })).toEqual({});
  });
});

describe('phase 15-4 choices (stage 0.10.0)', () => {
  it('offers Soft, Toon, Anime and the ten shadow types', () => {
    expect(RENDER_STYLE_CHOICES).toEqual(['pbr', 'toon', 'anime']);
    expect(RENDER_SHADOW_TYPE_CHOICES).toEqual([
      'perfectSmooth',
      'deepSharp',
      'deepSmooth',
      'boundary',
      'slightSmooth',
      'slightSharp',
      'none',
      'deepSmooth1',
      'deepSmooth2',
      'deepSmooth3',
    ]);
    expect(RENDER_RIM_CHOICES.map(choice => choice.value)).toEqual([0, 0.3, 0.7]);
  });

  it('offers cast shadow modes and the four Light height steps', () => {
    expect(RENDER_CAST_SHADOWS_CHOICES).toEqual(['off', 'soft', 'strong']);
    expect(RENDER_LIGHT_HEIGHT_CHOICES.map(choice => [choice.key, choice.value])).toEqual([
      ['low', 25],
      ['normal', 40],
      ['high', 55],
      ['veryhigh', 70],
    ]);
    expect(lightHeightChoiceForValue(25)).toBe('low');
    expect(lightHeightChoiceForValue(40)).toBe('normal');
    expect(lightHeightChoiceForValue(55)).toBe('high');
    expect(lightHeightChoiceForValue(70)).toBe('veryhigh');
    expect(lightHeightChoiceForValue(33)).toBeNull();
    expect(lightHeightChoiceForValue(Number.NaN)).toBeNull();
  });

  it('matches rim choices and the outline colour mode', () => {
    expect(rimChoiceForValue(0)).toBe('off');
    expect(rimChoiceForValue(0.3)).toBe('soft');
    expect(rimChoiceForValue(0.7)).toBe('strong');
    expect(rimChoiceForValue(0.5)).toBeNull();
    expect(rimChoiceForValue(Number.NaN)).toBeNull();
    expect(outlineColorChoiceForMode('model')).toBe('hers');
    expect(outlineColorChoiceForMode('fixed')).toBe('fixed');
    expect(outlineColorChoiceForMode(undefined)).toBe('hers');
  });

  it('derives the Shadow colour chip from effective settings and style', () => {
    expect(shadowColorChoiceForSettings('toon', {})).toBe('hers');
    expect(shadowColorChoiceForSettings('anime', {})).toBe('hers');
    expect(shadowColorChoiceForSettings('toon', { shading: { tint: '#c98f74' } })).toBe(
      'warm',
    );
    expect(
      shadowColorChoiceForSettings('toon', {
        shading: { tint: '#c98f74', colorOverride: '#8a9ac2' },
      }),
    ).toBe('cool');
    expect(
      shadowColorChoiceForSettings('anime', { shading: { tint: '#c98f74' } }),
    ).toBe('hers');
    expect(
      shadowColorChoiceForSettings('anime', {
        shading: { colorOverride: '#8a9ac2' },
      }),
    ).toBe('cool');
    expect(
      shadowColorChoiceForSettings('toon', { shading: { tint: '#123456' } }),
    ).toBe('hers');
  });

  it('writes the style-specific Shadow colour field and clears both for Hers', () => {
    expect(
      patchShadowColor(
        { style: 'toon', shading: { tint: '#8a9ac2', depth: 0.4 } },
        'toon',
        'warm',
      ),
    ).toEqual({ style: 'toon', shading: { depth: 0.4, tint: '#c98f74' } });

    expect(
      patchShadowColor(
        { shading: { tint: '#c98f74', colorOverride: '#8a9ac2', density: 0.5 } },
        'anime',
        'neutral',
      ),
    ).toEqual({ shading: { density: 0.5, colorOverride: '#c08a9a' } });

    expect(
      patchShadowColor(
        { shading: { tint: '#c98f74', colorOverride: '#8a9ac2', depth: 0.6 } },
        'anime',
        'hers',
      ),
    ).toEqual({ shading: { depth: 0.6 } });

    expect(patchShadowColor({}, 'toon', 'hers')).toEqual({});
  });
});
