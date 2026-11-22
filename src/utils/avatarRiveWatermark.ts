/**
 * Watermark detection + badge rules for Rive rigs (avatar feature 6-2; desktop
 * parity).
 *
 * ── WHY THIS EXISTS ────────────────────────────────────────────────────────
 *
 * The engine's `.riv` gate (`avatar/import_rive.go`, phase 1-3) scans for known
 * Rive trial/export markers and, when one is found, records
 * `flags.watermarked: true` and surfaces `watermark_detected` as a WARNING. It
 * deliberately does NOT reject: a 422 would throw the file away and rob the UI
 * of the fact it has to display. 6-2's normative rule ("reject by default with
 * an import-anyway override") is therefore HOST UX, and the host can only
 * honour it by looking at the bytes BEFORE it submits:
 *
 *   1. the import sheet scans every selected `.riv` file here (bytes come from
 *      RNFS as base64 — {@link scanRiveWatermarkBase64});
 *   2. a hit renders the rejection-style panel and blocks submit until the
 *      user explicitly overrides;
 *   3. the override is persisted into `provenance.watermarked` (so every
 *      library surface can show the badge from the list DTO) and the engine's
 *      own asset flag remains the source of truth on the resolved manifest.
 *
 * The marker list below is a deliberate mirror of
 * `avatar/import_rive.go::riveWatermarkMarkers`; the unit test pins the two
 * lists together in spirit (the engine list is copied verbatim, including its
 * ordering). Matching is case-insensitive over the raw bytes, exactly like the
 * engine's `strings.ToLower(string(data))` scan.
 *
 * Pure TS, no React Native imports: the jest suite drives it directly and the
 * screens own file IO.
 */

import { base64ToUint8Array } from '../database/base64';

/** Trial/export markers, verbatim from `avatar/import_rive.go`. */
export const RIVE_WATERMARK_MARKERS: readonly string[] = Object.freeze([
  'rive_watermark',
  'rivewatermark',
  'rive watermark',
  'made with rive',
  'trial version',
  'watermark',
]);

/** The engine reject vocabulary's watermark code (typed, shown verbatim). */
export const RIVE_WATERMARK_CODE = 'watermark_detected';

/** One scan answer. `null` (from the file reader) means "could not read". */
export interface RiveWatermarkScan {
  watermarked: boolean;
  markers: string[];
}

/**
 * Decode bytes as latin1 (one char per byte) without blowing the call stack on
 * multi-megabyte rigs. `TextDecoder` is used when present (browser/jest); the
 * manual path is the React Native (Hermes) fallback.
 */
function bytesToLatin1(
  bytes: Uint8Array | ArrayBuffer | readonly number[] | null | undefined,
): string {
  if (!bytes) return '';
  let view: Uint8Array | null = null;
  if (bytes instanceof Uint8Array) view = bytes;
  else if (bytes instanceof ArrayBuffer) view = new Uint8Array(bytes);
  else if (ArrayBuffer.isView(bytes)) {
    view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } else if (Array.isArray(bytes)) view = Uint8Array.from(bytes);
  if (!view) return '';

  if (typeof TextDecoder === 'function') {
    try {
      return new TextDecoder('latin1').decode(view);
    } catch {
      /* fall through to the manual decoder */
    }
  }
  const parts: string[] = [];
  const chunk = 0x2000;
  for (let index = 0; index < view.length; index += chunk) {
    parts.push(
      String.fromCharCode.apply(
        null,
        view.subarray(index, index + chunk) as unknown as number[],
      ),
    );
  }
  return parts.join('');
}

/**
 * Scan `.riv` bytes for the engine's watermark markers. Never throws.
 */
export function scanRiveWatermarkBytes(
  bytes: Uint8Array | ArrayBuffer | readonly number[] | null | undefined,
): RiveWatermarkScan {
  const text = bytesToLatin1(bytes).toLowerCase();
  if (text === '') return { watermarked: false, markers: [] };
  const markers: string[] = [];
  for (const marker of RIVE_WATERMARK_MARKERS) {
    if (text.includes(marker) && !markers.includes(marker)) markers.push(marker);
  }
  return { watermarked: markers.length > 0, markers };
}

/**
 * Scan a base64 body (RNFS `readFile(uri, 'base64')`). Never throws: `null`
 * means the string could not be decoded, which the sheet treats as a hard stop
 * for `.riv` rigs (fail closed, not open).
 */
export function scanRiveWatermarkBase64(
  base64: string | null | undefined,
): RiveWatermarkScan | null {
  if (typeof base64 !== 'string' || base64 === '') return null;
  try {
    return scanRiveWatermarkBytes(base64ToUint8Array(base64));
  } catch {
    return null;
  }
}

/**
 * Merge two scan answers: markers are de-duplicated in engine order and any
 * unreadable input makes the whole answer `null` (fail closed).
 */
export function mergeRiveWatermarkScans(
  results: ReadonlyArray<RiveWatermarkScan | null>,
): { status: 'done' | 'unreadable'; markers: string[] } {
  const markers: string[] = [];
  let unreadable = false;
  for (const result of results) {
    if (result === null) {
      unreadable = true;
      continue;
    }
    for (const marker of result.markers) {
      if (!markers.includes(marker)) markers.push(marker);
    }
  }
  return { status: unreadable ? 'unreadable' : 'done', markers };
}

/** True when a filename looks like a Rive rig (`.riv`, case-insensitive). */
export function isRiveFilename(name: unknown): boolean {
  return typeof name === 'string' && /\.riv$/i.test(name.trim());
}

/** The gate decision the sheet renders. */
export interface WatermarkGate {
  showPanel: boolean;
  mustOverride: boolean;
  blocked: boolean;
  canSubmit: boolean;
  reason:
    | 'clean'
    | 'no_rive'
    | 'scanning'
    | 'override'
    | 'blocked'
    | 'unreadable';
}

export interface WatermarkGateInput {
  /** at least one selected file is `.riv` */
  hasRiveFile?: boolean;
  /** the pre-submit scan found a marker */
  watermarked?: boolean;
  /** a scan is still in flight */
  scanning?: boolean;
  /** the user explicitly chose "import anyway" */
  override?: boolean;
  /** bytes could not be read */
  scanFailed?: boolean;
}

/**
 * The watermark gate for the import sheet — the normative 6-2 rule as a pure
 * decision.
 *
 *   - no `.riv` selected            → nothing to gate;
 *   - `.riv` present, scan running  → blocked (never submit before the answer);
 *   - `.riv` present, watermarked   → panel shown, submit BLOCKED until the
 *     explicit override flips `override` to `true`;
 *   - `.riv` present, clean         → submit allowed.
 */
export function resolveWatermarkGate({
  hasRiveFile = false,
  watermarked = false,
  scanning = false,
  override = false,
  scanFailed = false,
}: WatermarkGateInput = {}): WatermarkGate {
  if (!hasRiveFile) {
    return {
      showPanel: false,
      mustOverride: false,
      blocked: false,
      canSubmit: true,
      reason: 'no_rive',
    };
  }
  if (scanning) {
    return {
      showPanel: false,
      mustOverride: false,
      blocked: true,
      canSubmit: false,
      reason: 'scanning',
    };
  }
  if (scanFailed) {
    // Fail closed: a rig we cannot read must not slip past the gate.
    return {
      showPanel: true,
      mustOverride: true,
      blocked: true,
      canSubmit: false,
      reason: 'unreadable',
    };
  }
  if (!watermarked) {
    return {
      showPanel: false,
      mustOverride: false,
      blocked: false,
      canSubmit: true,
      reason: 'clean',
    };
  }
  if (override === true) {
    return {
      showPanel: true,
      mustOverride: true,
      blocked: false,
      canSubmit: true,
      reason: 'override',
    };
  }
  return {
    showPanel: true,
    mustOverride: true,
    blocked: true,
    canSubmit: false,
    reason: 'blocked',
  };
}

/** A resolved library asset row (engine shape, tolerant). */
interface ResolvedAssetLike {
  flags?: Record<string, unknown>;
  warnings?: unknown[];
}

/**
 * True when one resolved asset carries the engine's watermark flag/warning.
 * The engine writes BOTH (`flags.watermarked` and the `watermark_detected`
 * warning); either is enough for the badge.
 */
export function assetIsWatermarked(
  asset: ResolvedAssetLike | null | undefined,
): boolean {
  if (!asset) return false;
  if (
    asset.flags &&
    typeof asset.flags === 'object' &&
    asset.flags.watermarked === true
  ) {
    return true;
  }
  return (
    Array.isArray(asset.warnings) &&
    (asset.warnings as unknown[]).includes(RIVE_WATERMARK_CODE)
  );
}

/**
 * True when a library list/detail item is watermarked.
 *
 * The library LIST route does not send assets, so the durable signal there is
 * `provenance.watermarked` — which the host writes when the user overrides the
 * gate, and reconciles from the engine's asset flags after an import. Detail
 * reads may also carry assets; those flags are checked too.
 */
export function isWatermarkedItem(
  item: { provenance?: unknown; assets?: unknown[] } | null | undefined,
): boolean {
  const provenance = item?.provenance;
  if (
    provenance &&
    typeof provenance === 'object' &&
    (provenance as Record<string, unknown>).watermarked === true
  ) {
    return true;
  }
  const assets = Array.isArray(item?.assets)
    ? (item!.assets as ResolvedAssetLike[])
    : [];
  return assets.some(assetIsWatermarked);
}

/** True when a resolved manifest is watermarked (provenance or asset flags). */
export function isWatermarkedManifest(
  resolved:
    | { provenance?: unknown; assets?: unknown[] }
    | null
    | undefined,
): boolean {
  return isWatermarkedItem(resolved);
}

/**
 * Watermark markers the engine recorded on a resolved asset list.
 */
export function watermarkMarkersOf(
  resolved: { assets?: unknown[] } | null | undefined,
): string[] {
  const assets = Array.isArray(resolved?.assets) ? resolved!.assets : [];
  const out: string[] = [];
  for (const asset of assets as ResolvedAssetLike[]) {
    const markers = asset?.flags?.watermark_markers;
    if (Array.isArray(markers)) {
      for (const marker of markers) {
        if (typeof marker === 'string' && marker !== '' && !out.includes(marker)) {
          out.push(marker);
        }
      }
    }
  }
  return out;
}

/** Provenance fields the import sheet collects (camelCase UI shape). */
export interface ImportProvenanceInput {
  author?: string;
  licence?: string;
  rightsUrl?: string;
}

/**
 * Build the provenance object an import should persist. Only an explicit
 * override or the engine's own flag may add `watermarked`.
 */
export function importProvenance(
  input: ImportProvenanceInput = {},
  watermarked = false,
): Record<string, string | boolean> {
  const provenance: Record<string, string | boolean> = { source: 'import' };
  if (input.author && input.author.trim() !== '') {
    provenance.author = String(input.author).trim();
  }
  if (input.licence && input.licence.trim() !== '') {
    provenance.licence = String(input.licence).trim();
  }
  if (input.rightsUrl && input.rightsUrl.trim() !== '') {
    provenance.rights_url = String(input.rightsUrl).trim();
  }
  if (watermarked === true) provenance.watermarked = true;
  return provenance;
}

/**
 * Add `watermarked: true` to a provenance bag without dropping its other
 * fields (the post-install reconciliation PUT).
 */
export function withWatermarkProvenance(
  baseProvenance: unknown,
): Record<string, unknown> {
  return baseProvenance && typeof baseProvenance === 'object'
    ? { ...(baseProvenance as Record<string, unknown>), watermarked: true }
    : { source: 'import', watermarked: true };
}
