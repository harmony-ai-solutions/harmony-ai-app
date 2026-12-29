/**
 * Pure helpers behind the per-avatar "Lighting & shading" settings (phase
 * 14-3; choices extended for stage 0.10.0).
 *
 * The table, validation, defaults, authored extraction and merging all come
 * from the shared `@soulbitsai/avatar-stage` package — this module only holds
 * the app-side choices (the sheet's option lists), the avatar key and the
 * persisted map shape. No React, no storage, no stage.
 */

import {
  RENDER_SHADOW_MODES,
  RENDER_SHADOW_TYPES,
  documentLook,
  isTextureQuality,
  mergeRender,
  validateRenderSettings,
  type AppearanceDocument,
  type RenderLightDirection,
  type RenderSettings,
  type RenderShadowMode,
  type RenderShadowType,
  type RenderStyle,
  type TextureQuality,
} from '@soulbitsai/avatar-stage';

/** Persisted shape: `{ "<entity id>": { "<avatar key>": RenderSettings } }`. */
export type RenderByEntity = Record<string, Record<string, RenderSettings>>;

/** The outline thickness chip keys of the sheet. */
export type RenderOutlineChoice = 'off' | 'thin' | 'medium' | 'thick';

/** The outline thickness choices of the sheet (plan 14-3 table). */
export const RENDER_OUTLINE_CHOICES: ReadonlyArray<{
  key: RenderOutlineChoice;
  width: number;
}> = [
  { key: 'off', width: 0 },
  { key: 'thin', width: 0.25 },
  { key: 'medium', width: 0.5 },
  { key: 'thick', width: 0.8 },
];

/** The ten shadow type values (stage 0.10.0), in the stage table's order. */
export const RENDER_SHADOW_TYPE_CHOICES: readonly RenderShadowType[] =
  RENDER_SHADOW_TYPES;

/** Key-light cast-shadow choices: Off, Soft and Strong (`light.shadows`). */
export const RENDER_CAST_SHADOWS_CHOICES: readonly RenderShadowMode[] =
  RENDER_SHADOW_MODES;

/** The four Light height steps behind Details (`light.height` degrees). */
export type RenderLightHeightChoice = 'low' | 'normal' | 'high' | 'veryhigh';

export const RENDER_LIGHT_HEIGHT_CHOICES: ReadonlyArray<{
  key: RenderLightHeightChoice;
  value: number;
}> = [
  { key: 'low', value: 25 },
  { key: 'normal', value: 40 },
  { key: 'high', value: 55 },
  { key: 'veryhigh', value: 70 },
];

/** The shadow tint presets: the stage's default tint is the neutral one. */
export const RENDER_TINT_CHOICES: ReadonlyArray<{
  key: 'neutral' | 'warm' | 'cool';
  color: string;
}> = [
  { key: 'neutral', color: '#c08a9a' },
  { key: 'warm', color: '#c98f74' },
  { key: 'cool', color: '#8a9ac2' },
];

/** One Shadow colour choice; Hers writes neither field. */
export type RenderShadowColorChoice = 'hers' | 'neutral' | 'warm' | 'cool';

/** The four Shadow colour choices, Hers first. */
export const RENDER_SHADOW_COLOR_CHOICES: ReadonlyArray<{
  key: RenderShadowColorChoice;
}> = [
  { key: 'hers' },
  ...RENDER_TINT_CHOICES.map(choice => ({ key: choice.key })),
];

/** The rim light choices (Off, Soft, Strong). */
export const RENDER_RIM_CHOICES: ReadonlyArray<{
  key: 'off' | 'soft' | 'strong';
  value: number;
}> = [
  { key: 'off', value: 0 },
  { key: 'soft', value: 0.3 },
  { key: 'strong', value: 0.7 },
];

/** The outline colour choices: Hers (`model`) or Dark (`fixed`). */
export const RENDER_OUTLINE_COLOR_CHOICES: ReadonlyArray<{
  key: 'hers' | 'fixed';
  mode: 'model' | 'fixed';
}> = [
  { key: 'hers', mode: 'model' },
  { key: 'fixed', mode: 'fixed' },
];

/** The light warmth choices (`light.color`). */
export const RENDER_WARMTH_CHOICES: ReadonlyArray<{
  key: 'cool' | 'neutral' | 'warm';
  color: string;
}> = [
  { key: 'cool', color: '#dce8ff' },
  { key: 'neutral', color: '#ffffff' },
  { key: 'warm', color: '#ffe6c4' },
];

/** The five light directions, left to right. */
export const RENDER_DIRECTION_CHOICES: ReadonlyArray<RenderLightDirection> = [
  'left',
  'frontLeft',
  'front',
  'frontRight',
  'right',
];

function trimmedNonEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The sheet choice highlighted for a resolved outline width: an exact chip
 * when one matches, otherwise the nearest chip by width (ties keep the lower
 * width). Anime's built-in 0.2 therefore highlights Thin (0.25).
 */
export function outlineChoiceForWidth(width: number): RenderOutlineChoice {
  let nearest = RENDER_OUTLINE_CHOICES[0];
  if (!Number.isFinite(width)) return nearest.key;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const choice of RENDER_OUTLINE_CHOICES) {
    const distance = Math.abs(choice.width - width);
    if (distance < nearestDistance) {
      nearest = choice;
      nearestDistance = distance;
    }
  }
  return nearest.key;
}

/** The tint choice key for a stored `shading.tint` colour, or null. */
export function tintChoiceForColor(color: string): string | null {
  const normalized = trimmedNonEmpty(color).toLowerCase();
  if (normalized === '') return null;
  return RENDER_TINT_CHOICES.find(choice => choice.color === normalized)?.key ?? null;
}

/** The rim choice matching a resolved `shading.rim`, or null when custom. */
export function rimChoiceForValue(rim: number): 'off' | 'soft' | 'strong' | null {
  if (!Number.isFinite(rim)) return null;
  for (const choice of RENDER_RIM_CHOICES) {
    if (Math.abs(choice.value - rim) < 0.001) return choice.key;
  }
  return null;
}

/** The Light height chip matching a resolved `light.height`, or null when custom. */
export function lightHeightChoiceForValue(
  height: number,
): RenderLightHeightChoice | null {
  if (!Number.isFinite(height)) return null;
  for (const choice of RENDER_LIGHT_HEIGHT_CHOICES) {
    if (Math.abs(choice.value - height) < 0.001) return choice.key;
  }
  return null;
}

/**
 * The Shadow colour chip for effective (unresolved) settings. Hers is the
 * default (neither field set) and also covers a custom authored colour; the
 * presets match an explicit colour. Anime reads `colorOverride`; Toon lets
 * `colorOverride` win over `tint` as the stage does.
 */
export function shadowColorChoiceForSettings(
  style: RenderStyle,
  settings: RenderSettings | null | undefined,
): RenderShadowColorChoice {
  const cleaned = validateRenderSettings(settings ?? null).settings;
  const color =
    style === 'anime'
      ? cleaned.shading?.colorOverride
      : cleaned.shading?.colorOverride ?? cleaned.shading?.tint;
  if (color === undefined) return 'hers';
  const preset = tintChoiceForColor(color);
  return preset === 'neutral' || preset === 'warm' || preset === 'cool'
    ? preset
    : 'hers';
}

/**
 * Apply one Shadow colour choice to the stored overrides. Hers removes both
 * colour fields; the presets clear both and write `shading.tint` for Toon (and
 * Soft) or `shading.colorOverride` for Anime.
 */
export function patchShadowColor(
  overrides: RenderSettings | null | undefined,
  style: RenderStyle,
  choice: RenderShadowColorChoice,
): RenderSettings {
  const base = mergeRender(overrides ?? {}, {});
  if (base.shading) {
    delete base.shading.tint;
    delete base.shading.colorOverride;
    if (Object.keys(base.shading).length === 0) delete base.shading;
  }
  if (choice === 'hers') return base;
  const selected = RENDER_TINT_CHOICES.find(option => option.key === choice);
  if (!selected) return base;
  return patchRenderSettings(base, {
    shading:
      style === 'anime'
        ? { colorOverride: selected.color }
        : { tint: selected.color },
  });
}

/** The outline colour chip matching an `outline.colorMode` (`model` → Hers). */
export function outlineColorChoiceForMode(mode: string | undefined): 'hers' | 'fixed' {
  return mode === 'fixed' ? 'fixed' : 'hers';
}

/** The warmth choice key for a stored `light.color`, or null. */
export function warmthChoiceForColor(color: string): string | null {
  const normalized = trimmedNonEmpty(color).toLowerCase();
  if (normalized === '') return null;
  return RENDER_WARMTH_CHOICES.find(choice => choice.color === normalized)?.key ?? null;
}

/**
 * The avatar key: the appearance's `set_id`, or the mounted look's
 * `library_item_id` when there is none. Accepts the app camelCase appearance
 * shape and the engine snake_case snapshot/document shape.
 */
export function renderAvatarKeyFromAppearance(
  appearance:
    | {
        setId?: string | null;
        set_id?: string | null;
        libraryItemId?: string | null;
        library_item_id?: string | null;
      }
    | null
    | undefined,
): string {
  if (!appearance) return '';
  const setId = trimmedNonEmpty(
    appearance.setId !== undefined ? appearance.setId : appearance.set_id,
  );
  if (setId !== '') return setId;
  return trimmedNonEmpty(
    appearance.libraryItemId !== undefined
      ? appearance.libraryItemId
      : appearance.library_item_id,
  );
}

/** The avatar key from a resolved appearance document. */
export function renderAvatarKeyFromDocument(
  document: AppearanceDocument | null | undefined,
): string {
  if (!document) return '';
  const setId = trimmedNonEmpty(document.set_id);
  if (setId !== '') return setId;
  const look = documentLook(document);
  return trimmedNonEmpty(look?.library_item_id);
}

/** True when a validated settings object carries at least one field. */
export function hasRenderSettings(settings: RenderSettings | null | undefined): boolean {
  return Object.keys(validateRenderSettings(settings ?? null).settings).length > 0;
}

/** The effective settings of one avatar: authored defaults plus overrides. */
export function effectiveRenderSettings(
  authored: RenderSettings | null | undefined,
  overrides: RenderSettings | null | undefined,
): RenderSettings {
  return mergeRender(authored ?? {}, overrides ?? {});
}

/** Apply one control's partial patch on top of the stored overrides. */
export function patchRenderSettings(
  overrides: RenderSettings | null | undefined,
  patch: RenderSettings,
): RenderSettings {
  return mergeRender(overrides ?? {}, patch);
}

/**
 * The document handed to the stage at mount: `document.render` carries the
 * effective settings when there are any (stage 0.7.0 reads it at mount). With
 * no effective settings the document carries no host `render` field (Soft).
 */
export function documentWithRender(
  document: AppearanceDocument,
  effective: RenderSettings | null | undefined,
): AppearanceDocument {
  const cleaned = validateRenderSettings(effective ?? null).settings;
  const rest: Record<string, unknown> = {
    ...(document as unknown as Record<string, unknown>),
  };
  delete rest.render;
  if (Object.keys(cleaned).length === 0) {
    return rest as unknown as AppearanceDocument;
  }
  return { ...rest, render: cleaned } as unknown as AppearanceDocument;
}

/** True when the mounted look is a 3D (VRM) model; Rive and sheet are not. */
export function isVrmAppearanceDocument(
  document: AppearanceDocument | null | undefined,
): boolean {
  if (!document) return false;
  const variant = documentLook(document)?.variant;
  return typeof variant === 'string' && variant.trim().toLowerCase() === 'vrm';
}

/**
 * Put the device-wide texture quality on a 3D document (`document.textureQuality`).
 * Rive and sheet documents are returned untouched (stage 0.8.0 only reads it for
 * VRM; "Rive avatars do not change").
 */
export function documentWithTextureQuality(
  document: AppearanceDocument,
  textureQuality: TextureQuality | null | undefined,
): AppearanceDocument {
  if (!isVrmAppearanceDocument(document)) return document;
  return {
    ...document,
    textureQuality: isTextureQuality(textureQuality) ? textureQuality : 'auto',
  };
}

/**
 * The document handed to a 3D stage: effective render settings plus the
 * device-wide texture quality. Non-3D documents only get the render helper's
 * existing behaviour (texture quality is left untouched).
 */
export function documentWithStageSettings(
  document: AppearanceDocument,
  effectiveRender: RenderSettings | null | undefined,
  textureQuality: TextureQuality | null | undefined,
): AppearanceDocument {
  return documentWithTextureQuality(
    documentWithRender(document, effectiveRender),
    textureQuality,
  );
}

/** The choice order for the "Texture quality" row (Automatic first). */
export const TEXTURE_QUALITY_CHOICES: readonly TextureQuality[] = [
  'auto',
  'high',
  'medium',
  'low',
];

/** Untrusted stored value → the persisted map (empty entries dropped). */
export function sanitizeRenderMap(raw: unknown): RenderByEntity {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: RenderByEntity = {};
  for (const [entityId, avatars] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entityId !== 'string' || entityId.trim() === '') continue;
    if (!avatars || typeof avatars !== 'object' || Array.isArray(avatars)) continue;
    const avatarMap: Record<string, RenderSettings> = {};
    for (const [avatarKey, settings] of Object.entries(
      avatars as Record<string, unknown>,
    )) {
      if (typeof avatarKey !== 'string' || avatarKey.trim() === '') continue;
      const cleaned = validateRenderSettings(settings).settings;
      if (Object.keys(cleaned).length > 0) avatarMap[avatarKey] = cleaned;
    }
    if (Object.keys(avatarMap).length > 0) out[entityId] = avatarMap;
  }
  return out;
}

/** The style keys shown by the sheet: Soft, Toon, Anime (stage 0.9.0). */
export const RENDER_STYLE_CHOICES: ReadonlyArray<RenderStyle> = [
  'pbr',
  'toon',
  'anime',
];

/**
 * The built-in style the stage reports for the loaded model (stage 0.12.1,
 * D309), read from a stage handle's `snapshot()` telemetry: the wire state's
 * `built_in_style` (`stage/state`), with the stage state's camelCase
 * `builtInStyle` accepted for a direct Stage instance. Anything unknown or
 * absent is `null` (the sheet then keeps Soft as the fallback).
 */
export function builtInStyleFromStageSnapshot(
  snapshot: unknown,
): RenderStyle | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const record = snapshot as Record<string, unknown>;
  const raw =
    record.built_in_style !== undefined
      ? record.built_in_style
      : record.builtInStyle;
  return typeof raw === 'string' &&
    (RENDER_STYLE_CHOICES as readonly string[]).includes(raw)
    ? (raw as RenderStyle)
    : null;
}
