/**
 * marketTypes — UI + wire vocabulary for marketplace kinds, payloads, and the
 * content-asset vocabulary.
 *
 * Self-contained (zero DB/service imports) so screens and market components can
 * share the icon/label/kind helpers without touching the marketplace service.
 *
 * Phase 09.1 (D-MKT-15) extended this module from the legacy three-kind
 * vocabulary to the SIX-KIND wire taxonomy the marketplace-service now speaks.
 * The legacy `MarketplaceItemType` union is RETAINED and mapped onto the new
 * kind enum, so the three pre-existing kinds keep their screens and flows
 * verbatim (the plan's "extension only, never a redesign" prohibition).
 *
 * Frozen per-kind contract: `.planning/phases/09.1-marketplace-content-distribution-backend/09.1-KIND-SCHEMAS.md`.
 */

// ── The six-kind wire taxonomy ───────────────────────────────────────────
//
// Byte-for-byte the server enum (`MarketplaceKind` in pkg/openapi/openapi.yaml,
// mirrored in the generated JS client). The legacy `'text'` kind is SUPERSEDED
// by `'text_pack'` — see LEGACY_KIND_MAP below.
export type MarketplaceListingKind =
  | 'character_card'
  | 'theme'
  | 'text_pack'
  | 'image_pack'
  | 'voice_design'
  | 'inference_preset';

/** Every kind the marketplace supports, in the UI-SPEC card order. */
export const MARKETPLACE_LISTING_KINDS: readonly MarketplaceListingKind[] = [
  'character_card',
  'theme',
  'text_pack',
  'image_pack',
  'voice_design',
  'inference_preset',
];

/**
 * Kinds that carry a STRUCTURED payload and therefore take the extra
 * `payload` wizard step between `details` and `preview`.
 *
 * `character_card` and `theme` keep their existing four-step flows: the card is
 * built from the local profile (never hand-authored) and the theme body is the
 * legacy lightweight payload.
 */
export const STRUCTURED_PAYLOAD_KINDS: readonly MarketplaceListingKind[] = [
  'text_pack',
  'image_pack',
  'voice_design',
  'inference_preset',
];

/** True when this kind's wizard needs the structured payload step. */
export function hasStructuredPayload(kind: MarketplaceListingKind): boolean {
  return STRUCTURED_PAYLOAD_KINDS.includes(kind);
}

/**
 * The visibility enum, verbatim from the wire (`MarketplaceVisibility`).
 * `public` and `marketplace` both appear in Discover; free-ness is derived from
 * `priceCoins == 0`, never from visibility (D-MKT-09).
 */
export type MarketplaceVisibilityValue = 'private' | 'public' | 'marketplace';

// ── Legacy item-type vocabulary (retained, mapped) ───────────────────────
//
// The pre-09.1 wizard enumerated WHAT PART of a character to sell
// (backstory/personality/prompt...) as its own "type". Those all collapse onto
// the single `text_pack` wire kind now (a pack of entries), while `character`
// and `theme` map one-to-one. Keeping the union lets the existing wizard,
// filter chips, and My Listings rows render unchanged.

/** What can be listed for sale (or given away free) — legacy UI vocabulary. */
export type MarketplaceItemType =
  | 'character'
  | 'backstory'
  | 'description'
  | 'personality'
  | 'prompt'
  | 'dialogue'
  | 'theme';

/** Every legacy item type (the three existing kinds' flows). */
export const MARKETPLACE_ITEM_TYPES: readonly MarketplaceItemType[] = [
  'character',
  'backstory',
  'description',
  'personality',
  'prompt',
  'dialogue',
  'theme',
];

/**
 * Legacy item type → wire kind. Every free-text character field is a
 * `text_pack` entry pack; `character` is the character card; `theme` is a theme.
 */
export function legacyItemTypeToKind(type: MarketplaceItemType): MarketplaceListingKind {
  switch (type) {
    case 'character':
      return 'character_card';
    case 'theme':
      return 'theme';
    case 'backstory':
    case 'description':
    case 'personality':
    case 'prompt':
    case 'dialogue':
    default:
      return 'text_pack';
  }
}

/**
 * Wire kind → the legacy item type the existing screens still render it as.
 * Used to keep old surfaces (content-asset bodies, My Listings rows) working
 * without teaching them the six-kind taxonomy in this plan.
 *
 * Returns `null` for a kind we cannot name (and for `undefined`). A caller must
 * then render its neutral "unknown" surface — `itemTypeIcon` already has a
 * neutral glyph for exactly this. Guessing here would put the wrong family on
 * screen, which is the trapdoor class this phase litigated.
 */
export function kindToLegacyItemType(
  kind: MarketplaceListingKind | undefined | null,
): MarketplaceItemType | null {
  switch (kind) {
    case 'character_card':
      return 'character';
    case 'theme':
      return 'theme';
    case 'text_pack':
    case 'image_pack':
    case 'voice_design':
    case 'inference_preset':
      // The three new structured kinds have no legacy counterpart; the closest
      // legacy surface is the text/asset body, rendered by plan 09.1-10.
      return 'backstory';
    default:
      return null;
  }
}

/** i18n key (inside the `market` namespace) for a LEGACY type's short label. */
export function itemTypeLabelKey(type: MarketplaceItemType): string {
  return `itemType${type.charAt(0).toUpperCase()}${type.slice(1)}`;
}

/** i18n key (inside the `market` namespace) for a six-kind kind's label. */
export function listingKindLabelKey(kind: MarketplaceListingKind): string {
  const pascal = kind
    .split('_')
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return `listingKind${pascal}`;
}

/** Material icon name for a LEGACY type (used on cards / chips / rows). */
export function itemTypeIcon(type: MarketplaceItemType): string {
  switch (type) {
    case 'character':
      return 'account-heart';
    case 'backstory':
      return 'book-open-page-variant-outline';
    case 'description':
      return 'text-box-outline';
    case 'personality':
      return 'emoticon-outline';
    case 'prompt':
      return 'lightbulb-on-outline';
    case 'dialogue':
      return 'chat-processing-outline';
    case 'theme':
      return 'palette-outline';
    default:
      return 'package-variant-closed';
  }
}

/**
 * Material icon name for a wire kind. The icon table is frozen by the UI-SPEC
 * (Surface 2) — these five/six glyphs are the design contract, not a guess.
 */
export function listingKindIcon(kind: MarketplaceListingKind): string {
  switch (kind) {
    case 'character_card':
      return 'account-heart';
    case 'theme':
      return 'palette-outline';
    case 'text_pack':
      return 'book-open-page-variant-outline';
    case 'image_pack':
      return 'image-multiple-outline';
    case 'voice_design':
      return 'waveform';
    case 'inference_preset':
      return 'tune-variant';
    default:
      return 'package-variant-closed';
  }
}

/** True when a legacy type is delivered/consumed as plain text. */
export function isTextItemType(type: MarketplaceItemType): boolean {
  return (
    type === 'backstory' ||
    type === 'description' ||
    type === 'personality' ||
    type === 'prompt' ||
    type === 'dialogue'
  );
}

/**
 * Material icon name for a delivered content asset kind (library rows).
 *
 * Accepts the six-kind wire enum. The legacy `'text'` value is tolerated here
 * because pre-09.1 library rows persisted it; it renders as a text pack.
 */
export function contentKindIcon(kind: MarketplaceListingKind | 'text'): string {
  if (kind === 'text') return listingKindIcon('text_pack');
  return listingKindIcon(kind as MarketplaceListingKind);
}

/**
 * Format a Bits/coin price for badges/labels.
 */
export function formatCoinPrice(price: number): string {
  const n = Number(price) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

// ── Moderation reason vocabulary (D-MKT-08 + D-MKT-19) ───────────────────
//
// The CLOSED set of machine codes the moderation path stores and the portal
// renders. The app resolves a code to a label through this table; anything
// outside it is NOT guessed at — the caller renders the neutral
// `reasonUnavailable` line instead of echoing a raw code to the user.

/** Every reason code the moderation path can record. */
export const MODERATION_REASON_CODES = [
  'sexual_content',
  'harassment',
  'hate_speech',
  'violence',
  'illegal_activity',
  'copyright',
  'spam_or_misleading',
  'not_correctly_tagged',
  'other',
  // Removal-only (D-MKT-19, admin/GDPR path).
  'account_deleted',
] as const;

export type ModerationReasonCode = (typeof MODERATION_REASON_CODES)[number];

/**
 * The i18n key (inside `market`) for a reason code, or `null` when the code is
 * outside the closed vocabulary.
 *
 * Returning null is the point: a code we do not know is an unexpected wire
 * value, and rendering it verbatim would put internal jargon in front of a
 * creator. The caller shows its neutral fallback instead.
 */
export function moderationReasonLabelKey(code: string | null | undefined): string | null {
  if (!code) return null;
  const normalized = code.trim().toLowerCase();
  if (!(MODERATION_REASON_CODES as readonly string[]).includes(normalized)) return null;
  const pascal = normalized
    .split('_')
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return `reason${pascal}`;
}

// ── Frozen per-kind payload shapes (KIND-SCHEMAS) ────────────────────────
//
// These model the `payload` object the server validates per kind. They are the
// CONTRACT the wizard's payload step summarizes and validates against; the
// server re-validates everything (client validation is UX-only, T-09.1-09-02).

/** A single `text_pack` entry (engine `CharacterBookEntry`, required fields only). */
export interface TextPackEntry {
  /** Required, non-empty. */
  keys: string[];
  /** Required. */
  content: string;
  enabled: boolean;
  /** Optional display name for the entry (engine field). */
  name?: string;
  /** Optional engine fields carried through verbatim. */
  comment?: string;
  insertion_order?: number;
  case_sensitive?: boolean;
  use_regex?: boolean;
  constant?: boolean;
  priority?: number;
  id?: number;
  selective?: boolean;
  secondary_keys?: string[];
  position?: 'before_char' | 'after_char';
  extensions?: Record<string, unknown>;
}

/**
 * A `text_pack` payload: the engine `CharacterBook` shape.
 * `entries` is REQUIRED and capped 1..200 server-side.
 */
export interface TextPackPayload {
  name: string;
  description?: string | null;
  scan_depth?: number | null;
  token_budget?: number | null;
  recursive_scanning?: boolean | null;
  extensions?: Record<string, unknown>;
  entries: TextPackEntry[];
}

/** One image in an `image_pack` payload. */
export interface ImagePackImage {
  /** Base64 payload (or data URL). ≤5 MiB decoded per image. */
  image_data: string;
  mime_type: 'image/png' | 'image/jpeg' | 'image/webp';
  description?: string;
  is_primary?: boolean;
  display_order?: number;
}

/** An `image_pack` payload: 1..20 images, 25 MiB decoded total. */
export interface ImagePackPayload {
  images: ImagePackImage[];
}

/** Engine `HarmonySpeechVoiceConfig` — a `voice_design` payload's `config`. */
export interface VoiceDesignConfig {
  model: string;
  operation_mode: string;
  language: string;
  voice: string;
  style?: number;
  speed?: number;
  pitch?: number;
  energy?: number;
  seed?: number;
  target_embedding?: string;
}

/**
 * A `voice_design` payload. `name` (≤120) becomes the engine
 * `voices/<name>.json` filename on apply. `source_embedding` is deliberately
 * absent — it is commented out in the engine spec and NOT on the wire.
 */
export interface VoiceDesignPayload {
  name: string;
  config: VoiceDesignConfig;
}

/**
 * An `inference_preset` payload. `params` is the engine `SamplingPreset` as
 * JSON with pointer semantics (absent ≠ zero), so it stays an open record of
 * scalars rather than a closed interface that would imply defaults.
 */
export interface InferencePresetPayload {
  name: string;
  description?: string;
  source?: string;
  params: Record<string, number | boolean | string | null>;
}

/** The union of every structured (non card/theme) payload shape. */
export type StructuredPayload =
  | TextPackPayload
  | ImagePackPayload
  | VoiceDesignPayload
  | InferencePresetPayload;

// ── Caps (mirrored from KIND-SCHEMAS for client-side UX validation) ──────

/** Per-kind server caps, as the wizard must state them to the user. */
export const KIND_CAPS = {
  /** `text_pack`: entries array length bounds. */
  textPackMinEntries: 1,
  textPackMaxEntries: 200,
  /** `image_pack`: image count + per-image byte ceiling. */
  imagePackMinImages: 1,
  imagePackMaxImages: 20,
  imagePackImageMaxBytes: 5 * 1024 * 1024,
  /** Common listing field caps. */
  titleMaxChars: 120,
  previewTextMaxChars: 4000,
  tagsMaxCount: 10,
  tagMaxChars: 40,
  /** `inference_preset`: params object key ceiling. */
  presetMaxParams: 64,
} as const;

/** Result of a client-side payload validation pass (UX-only; server re-checks). */
export interface PayloadValidation {
  valid: boolean;
  /**
   * i18n key (inside `market`) naming the FAILED cap/field, when invalid.
   * The payload step renders it inside the "This can't be published yet" body.
   */
  errorKey?: string;
  /** Values interpolated into the error copy (e.g. the cap). */
  errorValues?: Record<string, string | number>;
}

const OK: PayloadValidation = { valid: true };

/**
 * Validate a `text_pack` payload against the frozen caps.
 * Names the failing cap so the payload step can say WHICH limit was hit.
 */
export function validateTextPackPayload(payload: TextPackPayload): PayloadValidation {
  const entries = payload.entries ?? [];
  if (entries.length < KIND_CAPS.textPackMinEntries) {
    return {
      valid: false,
      errorKey: 'payloadErrorNoEntries',
      errorValues: { min: KIND_CAPS.textPackMinEntries },
    };
  }
  if (entries.length > KIND_CAPS.textPackMaxEntries) {
    return {
      valid: false,
      errorKey: 'payloadErrorTooManyEntries',
      errorValues: { max: KIND_CAPS.textPackMaxEntries, count: entries.length },
    };
  }
  // Every entry needs at least one trigger key and non-empty content — the
  // engine ignores an entry with neither, so publishing it would be a silent
  // no-op for the buyer.
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const keys = entry.keys ?? [];
    if (keys.filter(k => k.trim().length > 0).length === 0) {
      return {
        valid: false,
        errorKey: 'payloadErrorEntryNoKeys',
        errorValues: { index: i + 1 },
      };
    }
    if (!(entry.content ?? '').trim()) {
      return {
        valid: false,
        errorKey: 'payloadErrorEntryNoContent',
        errorValues: { index: i + 1 },
      };
    }
  }
  return OK;
}

/** Validate an `image_pack` payload against the frozen caps. */
export function validateImagePackPayload(payload: ImagePackPayload): PayloadValidation {
  const images = payload.images ?? [];
  if (images.length < KIND_CAPS.imagePackMinImages) {
    return {
      valid: false,
      errorKey: 'payloadErrorNoImages',
      errorValues: { min: KIND_CAPS.imagePackMinImages },
    };
  }
  if (images.length > KIND_CAPS.imagePackMaxImages) {
    return {
      valid: false,
      errorKey: 'payloadErrorTooManyImages',
      errorValues: { max: KIND_CAPS.imagePackMaxImages, count: images.length },
    };
  }
  return OK;
}

/** Validate a `voice_design` payload (required model/language/voice). */
export function validateVoiceDesignPayload(payload: VoiceDesignPayload): PayloadValidation {
  if (!(payload.name ?? '').trim()) {
    return { valid: false, errorKey: 'payloadErrorMissingName' };
  }
  const config = payload.config;
  if (!config) {
    return { valid: false, errorKey: 'payloadErrorMissingVoiceConfig' };
  }
  if (!(config.model ?? '').trim()) {
    return { valid: false, errorKey: 'payloadErrorMissingVoiceModel' };
  }
  if (!(config.language ?? '').trim()) {
    return { valid: false, errorKey: 'payloadErrorMissingVoiceLanguage' };
  }
  if (!(config.voice ?? '').trim()) {
    return { valid: false, errorKey: 'payloadErrorMissingVoiceVoice' };
  }
  return OK;
}

/** Validate an `inference_preset` payload (name + scalar-only params, ≤64 keys). */
export function validateInferencePresetPayload(
  payload: InferencePresetPayload,
): PayloadValidation {
  if (!(payload.name ?? '').trim()) {
    return { valid: false, errorKey: 'payloadErrorMissingName' };
  }
  const params = payload.params;
  if (!params || typeof params !== 'object') {
    return { valid: false, errorKey: 'payloadErrorMissingParams' };
  }
  const keys = Object.keys(params);
  if (keys.length === 0) {
    return { valid: false, errorKey: 'payloadErrorEmptyParams' };
  }
  if (keys.length > KIND_CAPS.presetMaxParams) {
    return {
      valid: false,
      errorKey: 'payloadErrorTooManyParams',
      errorValues: { max: KIND_CAPS.presetMaxParams, count: keys.length },
    };
  }
  for (const key of keys) {
    const value = params[key];
    const scalar =
      value === null ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      typeof value === 'string';
    if (!scalar) {
      return {
        valid: false,
        errorKey: 'payloadErrorNonScalarParam',
        errorValues: { key },
      };
    }
  }
  return OK;
}
