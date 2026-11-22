/**
 * Rive import side effects for the app host (avatar feature 6-2).
 *
 * The watermark RULES are pure and live in `utils/avatarRiveWatermark.ts`; this
 * module owns the two things a phone must do around them:
 *
 *   1. read a picked `.riv`'s bytes (a document picker hands us a `file://` or
 *      `content://` URI, never a `Blob`) and scan them before submit;
 *   2. reconcile the engine's post-install asset flag into
 *      `provenance.watermarked`, so the badge survives every LIST read (the
 *      list DTO carries no assets).
 *
 * Both are dependency-injected where they touch IO, so the jest suite drives
 * them without a device.
 */

import RNFS from 'react-native-fs';

import {
  mergeRiveWatermarkScans,
  scanRiveWatermarkBase64,
  type RiveWatermarkScan,
} from '../../utils/avatarRiveWatermark';

/**
 * A picker URI → a path RNFS can read.
 *
 * RNFS reads `content://` (Android) and absolute paths (iOS) directly; only a
 * `file://` URI needs the scheme stripped and the path percent-decoded (the
 * same rule `ExpressionEditorScreen` uses for JSON import).
 */
export function readableUri(uri: string): string {
  if (typeof uri !== 'string') return '';
  return uri.startsWith('file://')
    ? decodeURIComponent(uri.replace('file://', ''))
    : uri;
}

/** Read one file as base64 (RNFS). Rejects on an unreadable URI. */
export type RiveFileReader = (path: string) => Promise<string>;

const defaultReader: RiveFileReader = path => RNFS.readFile(path, 'base64');

/**
 * Scan one picked `.riv` file for the engine's watermark markers.
 * Never throws: an unreadable file answers `null` (fail closed).
 */
export async function scanRiveWatermarkUri(
  uri: string,
  readFile: RiveFileReader = defaultReader,
): Promise<RiveWatermarkScan | null> {
  const path = readableUri(uri);
  if (path === '') return null;
  try {
    const base64 = await readFile(path);
    return scanRiveWatermarkBase64(base64);
  } catch {
    return null;
  }
}

/** One per-file scan outcome (the sheet aggregates with the merge helper). */
export interface RiveWatermarkScanEntry {
  uri: string;
  name: string;
}

/**
 * Scan every selected `.riv` entry and merge the answers in selection order.
 * Any unreadable entry makes the aggregate `unreadable`.
 */
export async function scanRiveWatermarkUris(
  entries: ReadonlyArray<RiveWatermarkScanEntry>,
  readFile: RiveFileReader = defaultReader,
): Promise<{ status: 'done' | 'unreadable'; markers: string[] }> {
  const results: Array<RiveWatermarkScan | null> = [];
  for (const entry of entries) {
    results.push(await scanRiveWatermarkUri(entry.uri, readFile));
  }
  return mergeRiveWatermarkScans(results);
}

/** The two library calls reconciliation needs (injected; avatarClient's). */
export interface WatermarkReconcileDeps {
  getManifest: (itemId: string) => Promise<unknown>;
  updateItem: (
    itemId: string,
    input: { provenance?: Record<string, unknown> },
  ) => Promise<unknown>;
}

/** True when `value` looks like a watermarked provenance bag. */
function provenanceIsWatermarked(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).watermarked === true
  );
}

/** True when the resolved manifest carries the engine's watermark flag. */
function resolvedIsWatermarked(resolved: unknown): boolean {
  if (!resolved || typeof resolved !== 'object') return false;
  const assets = (resolved as { assets?: unknown }).assets;
  if (!Array.isArray(assets)) return false;
  return assets.some(asset => {
    if (!asset || typeof asset !== 'object') return false;
    const record = asset as Record<string, unknown>;
    const flags = record.flags;
    if (
      flags &&
      typeof flags === 'object' &&
      (flags as Record<string, unknown>).watermarked === true
    ) {
      return true;
    }
    return (
      Array.isArray(record.warnings) &&
      (record.warnings as unknown[]).includes('watermark_detected')
    );
  });
}

/**
 * Promote the engine's watermark flag into `provenance.watermarked`.
 *
 * Best effort: a failed reconcile never fails the import, and it never
 * *removes* an existing flag. Returns true only when provenance was updated.
 */
export async function reconcileWatermarkProvenance(
  itemId: string | null | undefined,
  baseProvenance: unknown,
  deps: WatermarkReconcileDeps,
): Promise<boolean> {
  if (typeof itemId !== 'string' || itemId === '') return false;
  if (provenanceIsWatermarked(baseProvenance)) return false;
  try {
    const resolved = await deps.getManifest(itemId);
    if (!resolvedIsWatermarked(resolved)) return false;
    const provenance =
      baseProvenance && typeof baseProvenance === 'object'
        ? { ...(baseProvenance as Record<string, unknown>), watermarked: true }
        : { source: 'import', watermarked: true };
    await deps.updateItem(itemId, { provenance });
    return true;
  } catch {
    return false;
  }
}
