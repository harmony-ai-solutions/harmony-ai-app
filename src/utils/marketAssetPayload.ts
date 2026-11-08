/**
 * marketAssetPayload — decode a delivered content asset's payload per kind.
 *
 * ── THE DATA PATH THIS MODELS ────────────────────────────────────────────
 *
 * `MarketplaceService.getContentAsset(id)` returns a `ContentAsset` whose
 * `text` field carries a SHORT-LIVED PRESIGNED URL — not the bytes (plan
 * 09.1-09 deviation 7, KIND-SCHEMAS A8 / D-MKT-04). The bytes live behind that
 * URL and they are a JSON document in the kind's frozen payload shape
 * (09.1-KIND-SCHEMAS.md), so reading an asset is a two-step operation:
 *
 *     getContentAsset(id)  →  { text: presignedUrl }
 *     fetch(presignedUrl)  →  JSON body  →  decode per kind
 *
 * Nothing here fabricates payload fields. A payload that does not decode to the
 * kind's shape is reported as `null` (the screen renders its honest empty body)
 * rather than being coerced into a plausible-looking object.
 *
 * The parsers are deliberately tolerant: wire payloads can carry extra keys, and
 * optional tunables are frequently absent. Absent is represented as `undefined`
 * so the UI can render its explicit `—` — never as 0/'' which would read as a
 * real value.
 */

import type {
  ImagePackImage,
  InferencePresetPayload,
  MarketplaceListingKind,
  TextPackEntry,
  TextPackPayload,
  VoiceDesignConfig,
  VoiceDesignPayload,
} from './marketTypes';
import type { CharacterSnapshot } from '../services/marketplace/MarketplaceService';

/** A decoded `text_pack` (engine `CharacterBook`). `entries` may be empty. */
export interface DecodedTextPack {
  kind: 'text_pack';
  name?: string;
  description?: string;
  entries: TextPackEntry[];
}

/** A decoded `image_pack`. `images` may be empty. */
export interface DecodedImagePack {
  kind: 'image_pack';
  images: ImagePackImage[];
}

/** A decoded `voice_design`. `config` may be partial on a malformed payload. */
export interface DecodedVoiceDesign {
  kind: 'voice_design';
  name: string;
  config: Partial<VoiceDesignConfig>;
}

/** A decoded `inference_preset`. `params` is an open scalar record. */
export interface DecodedInferencePreset {
  kind: 'inference_preset';
  name: string;
  description?: string;
  source?: string;
  params: InferencePresetPayload['params'];
}

/** A decoded `character_card` (the frozen flat 11-field snapshot). */
export interface DecodedCharacterCard {
  kind: 'character_card';
  snapshot: CharacterSnapshot;
}

/** A decoded `theme` — its body is theme JSON, kept as text for the existing UI. */
export interface DecodedTheme {
  kind: 'theme';
  text: string;
}

export type DecodedAssetPayload =
  | DecodedTextPack
  | DecodedImagePack
  | DecodedVoiceDesign
  | DecodedInferencePreset
  | DecodedCharacterCard
  | DecodedTheme;

/**
 * The result of reading an asset: the decoded payload (or `null` when the body
 * did not decode), plus the raw text so the caller can still offer a copy action
 * or render a theme body verbatim.
 */
export interface DecodedAsset {
  kind: MarketplaceListingKind;
  payload: DecodedAssetPayload | null;
  /** The raw body text exactly as served ('' when the read produced none). */
  rawText: string;
}

// ── Primitive readers ────────────────────────────────────────────────────

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function asScalar(
  value: unknown,
): number | boolean | string | null | undefined {
  if (value === null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  return undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.filter((v): v is string => typeof v === 'string');
  return out.length > 0 ? out : [];
}

// ── Per-kind decoders ────────────────────────────────────────────────────

function decodeTextPack(raw: Record<string, unknown>): DecodedTextPack {
  const rawEntries = Array.isArray(raw.entries) ? raw.entries : [];
  const entries: TextPackEntry[] = [];
  for (const item of rawEntries) {
    const entry = asRecord(item);
    if (!entry) continue;
    entries.push({
      keys: asStringArray(entry.keys) ?? [],
      content: asString(entry.content) ?? '',
      enabled: asBoolean(entry.enabled) ?? true,
      name: asString(entry.name),
      comment: asString(entry.comment),
      insertion_order: asNumber(entry.insertion_order),
      case_sensitive: asBoolean(entry.case_sensitive),
      use_regex: asBoolean(entry.use_regex),
      constant: asBoolean(entry.constant),
      priority: asNumber(entry.priority),
      id: typeof entry.id === 'number' ? entry.id : undefined,
      selective: asBoolean(entry.selective),
      secondary_keys: asStringArray(entry.secondary_keys),
      position:
        entry.position === 'before_char' || entry.position === 'after_char'
          ? entry.position
          : undefined,
    });
  }
  return {
    kind: 'text_pack',
    name: asString(raw.name),
    description: asString(raw.description),
    entries,
  };
}

function decodeImagePack(raw: Record<string, unknown>): DecodedImagePack {
  const rawImages = Array.isArray(raw.images) ? raw.images : [];
  const images: ImagePackImage[] = [];
  for (const item of rawImages) {
    const image = asRecord(item);
    if (!image) continue;
    const data = asString(image.image_data);
    const mime = asString(image.mime_type);
    // An image without bytes or a recognised MIME cannot be rendered at all;
    // dropping it is honest (it is not shown), keeping it would render a broken
    // frame (E1's thumbnail-fallback rule).
    if (!data) continue;
    if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') continue;
    images.push({
      image_data: data,
      mime_type: mime,
      description: asString(image.description),
      is_primary: asBoolean(image.is_primary),
      display_order: asNumber(image.display_order),
    });
  }
  images.sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0));
  return { kind: 'image_pack', images };
}

function decodeVoiceDesign(raw: Record<string, unknown>): DecodedVoiceDesign {
  const config = asRecord(raw.config) ?? {};
  return {
    kind: 'voice_design',
    name: asString(raw.name) ?? '',
    config: {
      model: asString(config.model),
      operation_mode: asString(config.operation_mode),
      language: asString(config.language),
      voice: asString(config.voice),
      style: asNumber(config.style),
      speed: asNumber(config.speed),
      pitch: asNumber(config.pitch),
      energy: asNumber(config.energy),
      seed: asNumber(config.seed),
      target_embedding: asString(config.target_embedding),
    },
  };
}

function decodeInferencePreset(raw: Record<string, unknown>): DecodedInferencePreset {
  const rawParams = asRecord(raw.params) ?? {};
  const params: InferencePresetPayload['params'] = {};
  for (const [key, value] of Object.entries(rawParams)) {
    const scalar = asScalar(value);
    // Non-scalars cannot be rendered as a sampling row; dropping them is honest.
    if (scalar !== undefined) params[key] = scalar;
  }
  return {
    kind: 'inference_preset',
    name: asString(raw.name) ?? '',
    description: asString(raw.description),
    source: asString(raw.source),
    params,
  };
}

function decodeCharacterCard(raw: Record<string, unknown>): DecodedCharacterCard | null {
  const name = asString(raw.name);
  if (!name) return null;
  return {
    kind: 'character_card',
    snapshot: {
      name,
      description: asString(raw.description) ?? null,
      personality: asString(raw.personality) ?? null,
      base_prompt: asString(raw.base_prompt) ?? null,
      scenario: asString(raw.scenario) ?? null,
      mes_example: asString(raw.mes_example) ?? null,
      voice_characteristics: asString(raw.voice_characteristics) ?? null,
      typing_speed_wpm: asNumber(raw.typing_speed_wpm) ?? null,
      audio_response_chance_percent: asNumber(raw.audio_response_chance_percent) ?? null,
      image_data: asString(raw.image_data) ?? null,
      image_mime: asString(raw.image_mime) ?? null,
    },
  };
}

/**
 * Decode a raw asset body for a given kind.
 *
 * A body that is not a JSON object decodes to `null` — the caller renders the
 * kind's explicit empty body. `theme` is the exception: its body IS the theme
 * document, and the existing theme UI consumes it as text, so it is returned
 * verbatim.
 */
export function decodeAssetPayload(
  kind: MarketplaceListingKind,
  rawText: string,
): DecodedAsset {
  if (kind === 'theme') {
    return { kind, payload: { kind: 'theme', text: rawText }, rawText };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { kind, payload: null, rawText };
  }
  const raw = asRecord(parsed);
  if (!raw) return { kind, payload: null, rawText };

  let payload: DecodedAssetPayload | null;
  switch (kind) {
    case 'text_pack':
      payload = decodeTextPack(raw);
      break;
    case 'image_pack':
      payload = decodeImagePack(raw);
      break;
    case 'voice_design':
      payload = decodeVoiceDesign(raw);
      break;
    case 'inference_preset':
      payload = decodeInferencePreset(raw);
      break;
    case 'character_card':
      payload = decodeCharacterCard(raw);
      break;
    default:
      payload = null;
  }
  return { kind, payload, rawText };
}

/**
 * Fetch an asset's bytes from its presigned URL and decode them.
 *
 * The URL is a bearer token for a short-lived GET; it is used exactly once here
 * and never stored. Any transport failure (expired link, offline) throws — the
 * screen turns that into an honest error with a retry (E10).
 */
export async function fetchAndDecodeAsset(
  kind: MarketplaceListingKind,
  presignedUrl: string,
): Promise<DecodedAsset> {
  const response = await fetch(presignedUrl);
  if (!response.ok) {
    throw new Error(`asset fetch failed: HTTP ${response.status}`);
  }
  const rawText = await response.text();
  return decodeAssetPayload(kind, rawText);
}

// ── Display helpers shared by the detail body and the apply sheet ────────

/** The explicit placeholder for an absent optional value (never blank). */
export const ABSENT_VALUE = '—';

/** Render a possibly-absent scalar as a display string (`—` when absent). */
export function displayValue(value: number | boolean | string | null | undefined): string {
  if (value === null || value === undefined) return ABSENT_VALUE;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  return value.trim() ? value : ABSENT_VALUE;
}

/** A short one-line human label for a text-pack entry. */
export function textPackEntryTitle(entry: TextPackEntry, index: number): string {
  const named = entry.name?.trim() || entry.comment?.trim();
  if (named) return named;
  const keys = entry.keys.filter(k => k.trim().length > 0);
  if (keys.length > 0) return keys.slice(0, 3).join(', ');
  return `#${index + 1}`;
}

/** A single-line teaser of an entry's content, collapsed and bounded. */
export function textPackEntryTeaser(entry: TextPackEntry, maxChars = 160): string {
  const collapsed = entry.content.replace(/\s+/g, ' ').trim();
  if (!collapsed) return '';
  return collapsed.length > maxChars ? `${collapsed.slice(0, maxChars).trimEnd()}…` : collapsed;
}

/**
 * The sampling-parameter rows a preset renders, in the engine's
 * `SamplingPreset` order. Only keys PRESENT on the payload are listed — an
 * absent field is simply not a row (the preset's semantics are "pointer":
 * absent ≠ zero, KIND-SCHEMAS `inference_preset`).
 */
export const SAMPLING_PARAM_ORDER: readonly string[] = [
  'temperature',
  'top_p',
  'top_k',
  'min_p',
  'top_a',
  'typical_p',
  'tfs',
  'repetition_penalty',
  'encoder_repetition_penalty',
  'frequency_penalty',
  'presence_penalty',
  'max_tokens',
  'min_tokens',
  'seed',
  'no_repeat_ngram_size',
  'penalty_alpha',
  'mirostat',
  'mirostat_tau',
  'mirostat_eta',
  'dynatemp_range',
  'dynatemp_exponent',
  'smoothing_factor',
  'smoothing_curve',
  'epsilon_cutoff',
  'eta_cutoff',
  'top_n_sigma',
  'do_sample',
  'temperature_last',
  'ignore_eos',
];

/**
 * Order a preset's params for display: known keys first in engine order, then
 * any remaining keys in their payload order. Every entry keeps its real value.
 */
export function orderedPresetParams(
  params: Record<string, number | boolean | string | null>,
): { key: string; value: number | boolean | string | null }[] {
  const seen = new Set<string>();
  const rows: { key: string; value: number | boolean | string | null }[] = [];
  for (const key of SAMPLING_PARAM_ORDER) {
    if (!(key in params)) continue;
    seen.add(key);
    rows.push({ key, value: params[key] });
  }
  for (const [key, value] of Object.entries(params)) {
    if (seen.has(key)) continue;
    rows.push({ key, value });
  }
  return rows;
}
