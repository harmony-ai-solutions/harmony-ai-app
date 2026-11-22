/**
 * Phase 6-2 — Rive watermark gate + badge rules (app parity).
 *
 * Pins the normative rule (a watermarked rig imports only through an explicit
 * override) and the marker scan that mirrors the engine's `.riv` gate. The
 * table intentionally matches the desktop host's `avatarRiveWatermark.test.js`.
 */

import {
  RIVE_WATERMARK_MARKERS,
  assetIsWatermarked,
  importProvenance,
  isRiveFilename,
  isWatermarkedItem,
  isWatermarkedManifest,
  mergeRiveWatermarkScans,
  resolveWatermarkGate,
  scanRiveWatermarkBase64,
  scanRiveWatermarkBytes,
  watermarkMarkersOf,
  withWatermarkProvenance,
} from '../avatarRiveWatermark';

/** ASCII/latin1 bytes for a fake `.riv` body. */
function bytesOf(text: string): Uint8Array {
  return Uint8Array.from(Buffer.from(text, 'latin1'));
}

function base64Of(text: string): string {
  return Buffer.from(text, 'latin1').toString('base64');
}

describe('watermark scan mirrors the engine gate', () => {
  it('lists the markers verbatim from avatar/import_rive.go', () => {
    expect([...RIVE_WATERMARK_MARKERS]).toEqual([
      'rive_watermark',
      'rivewatermark',
      'rive watermark',
      'made with rive',
      'trial version',
      'watermark',
    ]);
  });

  it('does not flag a clean .riv body', () => {
    const result = scanRiveWatermarkBytes(
      bytesOf('RIVE\x07\x00\x00\x00ArtboardHero\x00state machine Main'),
    );
    expect(result).toEqual({ watermarked: false, markers: [] });
  });

  it('finds a marker case-insensitively, like the engine scan', () => {
    const result = scanRiveWatermarkBytes(
      bytesOf('RIVE\x07\x00RiveWatermark\x00ArtboardHero'),
    );
    expect(result.watermarked).toBe(true);
    // `watermark` is a substring of `rivewatermark` too, in engine order.
    expect(result.markers).toEqual(['rivewatermark', 'watermark']);
  });

  it('reports every matching marker once, in engine order', () => {
    const result = scanRiveWatermarkBytes(
      bytesOf('watermark and TRIAL VERSION and watermark'),
    );
    expect(result).toEqual({
      watermarked: true,
      markers: ['trial version', 'watermark'],
    });
  });

  it('accepts ArrayBuffer / Uint8Array / arrays and never throws on empty', () => {
    const text = 'rive watermark';
    expect(
      scanRiveWatermarkBytes(bytesOf(text).buffer as ArrayBuffer).watermarked,
    ).toBe(true);
    expect(scanRiveWatermarkBytes(null).watermarked).toBe(false);
    expect(scanRiveWatermarkBytes(undefined).watermarked).toBe(false);
    expect(scanRiveWatermarkBytes([]).watermarked).toBe(false);
  });

  it('scans RNFS base64 bodies and fails closed on bad input', () => {
    expect(scanRiveWatermarkBase64(base64Of('made with rive'))).toEqual({
      watermarked: true,
      markers: ['made with rive'],
    });
    expect(scanRiveWatermarkBase64('')).toBeNull();
    expect(scanRiveWatermarkBase64(null)).toBeNull();
  });

  it('merges per-file answers: markers de-duplicated, any unreadable = fail closed', () => {
    expect(
      mergeRiveWatermarkScans([
        { watermarked: true, markers: ['watermark'] },
        { watermarked: true, markers: ['trial version', 'watermark'] },
      ]),
    ).toEqual({ status: 'done', markers: ['watermark', 'trial version'] });
    expect(
      mergeRiveWatermarkScans([
        { watermarked: false, markers: [] },
        null,
      ]),
    ).toEqual({ status: 'unreadable', markers: [] });
  });

  it('detects .riv filenames case-insensitively', () => {
    expect(isRiveFilename('hero.riv')).toBe(true);
    expect(isRiveFilename('HERO.RIV')).toBe(true);
    expect(isRiveFilename('hero.riv  ')).toBe(true);
    expect(isRiveFilename('hero.png')).toBe(false);
    expect(isRiveFilename(null)).toBe(false);
  });
});

describe('the watermark gate blocks until the explicit override', () => {
  it('blocks a watermarked rig', () => {
    expect(resolveWatermarkGate({ hasRiveFile: true, watermarked: true })).toEqual(
      {
        showPanel: true,
        mustOverride: true,
        blocked: true,
        canSubmit: false,
        reason: 'blocked',
      },
    );
  });

  it('allows submit only after the override', () => {
    const overridden = resolveWatermarkGate({
      hasRiveFile: true,
      watermarked: true,
      override: true,
    });
    expect(overridden).toEqual({
      showPanel: true,
      mustOverride: true,
      blocked: false,
      canSubmit: true,
      reason: 'override',
    });
  });

  it('handles a clean rig, no rive selection and a scan in flight', () => {
    expect(
      resolveWatermarkGate({ hasRiveFile: true, watermarked: false }).canSubmit,
    ).toBe(true);
    expect(resolveWatermarkGate({ hasRiveFile: true }).reason).toBe('clean');
    expect(resolveWatermarkGate({ hasRiveFile: false }).canSubmit).toBe(true);
    expect(resolveWatermarkGate({ hasRiveFile: false }).reason).toBe('no_rive');

    const scanning = resolveWatermarkGate({ hasRiveFile: true, scanning: true });
    expect(scanning.canSubmit).toBe(false);
    expect(scanning.showPanel).toBe(false);

    const unreadable = resolveWatermarkGate({
      hasRiveFile: true,
      scanFailed: true,
    });
    expect(unreadable.canSubmit).toBe(false);
    expect(unreadable.showPanel).toBe(true);
    expect(unreadable.reason).toBe('unreadable');
  });

  it('ignores an override when the scan found no marker', () => {
    const cleanButChecked = resolveWatermarkGate({
      hasRiveFile: true,
      watermarked: false,
      override: true,
    });
    expect(cleanButChecked.showPanel).toBe(false);
    expect(cleanButChecked.canSubmit).toBe(true);
    expect(cleanButChecked.reason).toBe('clean');
  });
});

describe('badge visibility reads provenance AND the engine asset flags', () => {
  it('reads provenance first and assets second', () => {
    expect(isWatermarkedItem({ provenance: { watermarked: true } })).toBe(true);
    expect(isWatermarkedItem({ provenance: { source: 'import' } })).toBe(false);
    expect(isWatermarkedItem(null)).toBe(false);
    expect(isWatermarkedItem({ assets: [{ flags: { watermarked: true } }] })).toBe(
      true,
    );
    expect(
      isWatermarkedItem({ assets: [{ warnings: ['watermark_detected'] }] }),
    ).toBe(true);
    expect(isWatermarkedManifest({ provenance: { watermarked: true } })).toBe(
      true,
    );
    expect(isWatermarkedManifest({ assets: [{ flags: {} }] })).toBe(false);
    expect(assetIsWatermarked({ flags: { watermarked: false } })).toBe(false);
    expect(assetIsWatermarked(null)).toBe(false);
  });

  it('collects markers from the engine flags, de-duplicated', () => {
    expect(
      watermarkMarkersOf({
        assets: [
          { flags: { watermark_markers: ['watermark', 'trial version'] } },
          { flags: { watermark_markers: ['watermark'] } },
        ],
      }),
    ).toEqual(['watermark', 'trial version']);
    expect(watermarkMarkersOf({ assets: [] })).toEqual([]);
  });
});

describe('import provenance carries the override flag only when asked', () => {
  it('builds the provenance bag', () => {
    expect(
      importProvenance({ author: ' Studio ', licence: 'CC-BY-4.0' }, false),
    ).toEqual({
      source: 'import',
      author: 'Studio',
      licence: 'CC-BY-4.0',
    });
    expect(importProvenance({ rightsUrl: 'https://x.test/r' }, true)).toEqual({
      source: 'import',
      rights_url: 'https://x.test/r',
      watermarked: true,
    });
  });

  it('reconciliation preserves the other fields', () => {
    expect(withWatermarkProvenance({ source: 'import', author: 'A' })).toEqual({
      source: 'import',
      author: 'A',
      watermarked: true,
    });
    expect(withWatermarkProvenance(null)).toEqual({
      source: 'import',
      watermarked: true,
    });
  });
});
