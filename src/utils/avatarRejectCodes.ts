/**
 * Engine reject-code vocabulary → UI presentation (avatar feature 5-2; desktop
 * 4-2 parity).
 *
 * The engine owns the vocabulary (phase 1-3 import gates,
 * `avatar/import_sheet.go`):
 *
 *   audio_track, interlaced, bit_depth, too_long, too_many_frames,
 *   oversize_dimensions, oversize_bytes, not_faststart, animated_still,
 *   sole_webm_source, watermark_detected, invalid_container, licence_missing
 *
 * The UI MUST surface those codes verbatim — a creator comparing the phone with
 * the desktop has to see the same word. Human strings are therefore mapped 1:1
 * through i18n keys, never re-worded into an invented code.
 *
 * `REJECT_REASON_CODES` is imported from the shared client rather than copied:
 * if the engine adds a code and the client learns it, the mapping test fails
 * until the locale file catches up.
 */

import {
  REJECT_REASON_CODES,
  isAvatarClientError,
} from '@soulbitsai/avatar-profile-client';
import type { HttpErrorCode } from '@soulbitsai/avatar-profile-client';

/** The engine's typed reject codes, in the client's canonical order. */
export const AVATAR_REJECT_REASON_CODES: readonly string[] = Object.freeze([
  ...REJECT_REASON_CODES,
]);

const REJECT_CODE_SET = new Set<string>(AVATAR_REJECT_REASON_CODES);

/**
 * Exact bundle-specific messages (AvatarBundleSpec §11) plus the other typed
 * rejection codes the bundle/set/card routes answer.
 */
export const AVATAR_BUNDLE_UNSUPPORTED_FORMAT_MESSAGE =
  'This bundle needs a newer app version';
export const AVATAR_NSFW_GATE_MISSING_MESSAGE =
  'This set contains outfits that need the content gate, which this version does not have yet';

/** Engine bundle/set/card codes that have a dedicated app message. */
export const AVATAR_BUNDLE_ERROR_MESSAGE_KEYS: Readonly<
  Record<string, string>
> = Object.freeze({
  unsupported_format_version: 'bundle.errors.unsupported_format_version',
  nsfw_gate_missing: 'bundle.errors.nsfw_gate_missing',
  not_a_design: 'bundle.errors.not_a_design',
  ambiguous_item: 'bundle.errors.ambiguous_item',
  item_in_set: 'bundle.errors.item_in_set',
  invalid_manifest: 'bundle.errors.invalid_manifest',
  no_card: 'bundle.errors.no_card',
  no_profile: 'bundle.errors.no_profile',
  invalid_card: 'bundle.errors.invalid_card',
});

const BUNDLE_CODE_SET = new Set<string>(
  Object.keys(AVATAR_BUNDLE_ERROR_MESSAGE_KEYS),
);

/** True when `code` is one of the bundle/set/card rejection codes. */
export function isBundleRejectCode(code: unknown): boolean {
  return typeof code === 'string' && BUNDLE_CODE_SET.has(code.trim());
}

/** i18n key for a bundle-specific error code, or `null` for other codes. */
export function avatarBundleErrorKey(errorOrCode: unknown): string | null {
  const code = isAvatarClientError(errorOrCode)
    ? String(errorOrCode.code)
    : typeof errorOrCode === 'object' &&
        errorOrCode !== null &&
        typeof (errorOrCode as Record<string, unknown>).code === 'string'
      ? ((errorOrCode as Record<string, unknown>).code as string).trim()
      : typeof errorOrCode === 'string'
        ? errorOrCode.trim()
        : '';
  const trimmed = code.trim();
  return trimmed !== ''
    ? (AVATAR_BUNDLE_ERROR_MESSAGE_KEYS[trimmed] ?? null)
    : null;
}

/** Client-side HTTP-class codes that can replace a missing typed code. */
export const AVATAR_HTTP_ERROR_CODES: readonly HttpErrorCode[] = Object.freeze([
  'bad_request',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'unprocessable',
  'server_error',
  'unavailable',
  'network_error',
  'invalid_response',
]);

const HTTP_CODE_SET = new Set<string>(AVATAR_HTTP_ERROR_CODES);

/** True when `code` is one of the engine's typed reject reasons. */
export function isRejectReasonCode(code: unknown): boolean {
  return typeof code === 'string' && REJECT_CODE_SET.has(code);
}

/**
 * i18n key for a typed reject code, or `null` when the code is not typed.
 * The key layout is 1:1 with the engine vocabulary (`avatar:reject.codes.<code>`).
 */
export function rejectReasonKey(code: unknown): string | null {
  return isRejectReasonCode(code) ? `reject.codes.${String(code)}` : null;
}

/** i18n key for an HTTP-class client code, or `null`. */
export function httpErrorKey(code: unknown): string | null {
  return typeof code === 'string' && HTTP_CODE_SET.has(code)
    ? `reject.http.${code}`
    : null;
}

/** One per-file import outcome, normalized for rendering. */
export interface ImportFileFailure {
  filename: string;
  usable: boolean;
  /** Engine codes, verbatim. */
  reasons: string[];
  /** Engine warning codes, verbatim. */
  warnings: string[];
}

/**
 * Normalized failure from a library import or a bundle install.
 *
 * `typed` is true when the engine sent one of its 13 reject codes; `code` keeps
 * the raw string either way so the banner can print it verbatim.
 */
export interface ImportFailure {
  code: string;
  /** True for any typed engine rejection (asset or bundle/set/card code). */
  typed: boolean;
  /** i18n key for a bundle-specific code, or `null`. */
  codeKey: string | null;
  /** The engine's `error` text, when it sent one. */
  reason: string;
  status: number | null;
  results: ImportFileFailure[];
  warnings: string[];
  /** The engine stores rejected assets (never drops them). */
  fileKept: boolean;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

/**
 * Turn any thrown import failure into the shape the banners render.
 *
 * Works for `AvatarClientError` (the normal path) and for plain errors thrown
 * by a transport shim (engine down). Never throws.
 */
export function normalizeImportFailure(error: unknown): ImportFailure {
  if (isAvatarClientError(error)) {
    const fields = error.fields ?? {};
    const rawResults = Array.isArray(fields.results) ? fields.results : [];
    const results: ImportFileFailure[] = rawResults.map(entry => {
      const record = (entry ?? {}) as Record<string, unknown>;
      return {
        filename: typeof record.filename === 'string' ? record.filename : '',
        usable: record.usable !== false,
        reasons: Array.isArray(record.reasons)
          ? record.reasons.filter(isNonEmptyString)
          : [],
        warnings: Array.isArray(record.warnings)
          ? record.warnings.filter(isNonEmptyString)
          : [],
      };
    });
    const codeKey = avatarBundleErrorKey(error.code);
    return {
      code: error.code,
      typed: isRejectReasonCode(error.code) || codeKey !== null,
      codeKey,
      reason: typeof error.reason === 'string' ? error.reason : '',
      status: typeof error.status === 'number' ? error.status : null,
      results,
      warnings: [],
      fileKept: isRejectReasonCode(error.code),
    };
  }

  const record =
    typeof error === 'object' && error !== null
      ? (error as Record<string, unknown>)
      : {};
  const code =
    typeof record.code === 'string' && record.code !== ''
      ? record.code
      : 'network_error';
  const reason =
    typeof record.message === 'string' ? record.message : String(error ?? '');
  const codeKey = avatarBundleErrorKey(code);
  return {
    code,
    typed: isRejectReasonCode(code) || codeKey !== null,
    codeKey,
    reason,
    status: typeof record.status === 'number' ? record.status : null,
    results: [],
    warnings: [],
    fileKept: isRejectReasonCode(code),
  };
}

/**
 * Aggregate the engine codes across a failure's per-file results, de-duplicated
 * and in first-seen order. The 422 body's top-level `code` is only the FIRST
 * reject; this is what a multi-file import actually hit.
 */
export function failureReasonCodes(
  failure: ImportFailure | null | undefined,
): string[] {
  const out: string[] = [];
  for (const result of failure?.results ?? []) {
    for (const reason of result.reasons ?? []) {
      if (!out.includes(reason)) out.push(reason);
    }
  }
  if (out.length === 0 && failure?.typed) out.push(failure.code);
  return out;
}

/** Human message for one engine rejection/bundle code, or `null`. */
export function rejectCodeMessageKey(code: unknown): string | null {
  const typed = rejectReasonKey(code);
  if (typed) return typed;
  return avatarBundleErrorKey(code);
}

/** True when at least one file in the failure was usable (a mixed import). */
export function hasUsableFiles(
  failure: ImportFailure | null | undefined,
): boolean {
  return (failure?.results ?? []).some(result => result.usable);
}

/**
 * A single human line for any avatar error (banner subtitle / toast).
 *
 * The engine's own text wins (`reason`), then the typed code, then the plain
 * `Error` message — never an empty string.
 */
export function avatarErrorMessage(error: unknown): string {
  if (isAvatarClientError(error)) {
    return error.reason && error.reason.trim() !== ''
      ? error.reason
      : error.code;
  }
  if (error instanceof Error) return error.message;
  return String(error ?? '');
}
