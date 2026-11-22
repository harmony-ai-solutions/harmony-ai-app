/**
 * Phase 6-2 — Rive import side effects.
 *
 * Pins the pre-submit URI scan (RNFS base64 → marker scan, fail closed) and the
 * post-install reconciliation that promotes the engine's asset flag into
 * `provenance.watermarked` (the durable badge signal for LIST reads).
 */

import RNFS from 'react-native-fs';

import {
  readableUri,
  reconcileWatermarkProvenance,
  scanRiveWatermarkUri,
  scanRiveWatermarkUris,
} from '../riveImport';

function base64Of(text: string): string {
  return Buffer.from(text, 'latin1').toString('base64');
}

describe('scanRiveWatermarkUri', () => {
  it('reads a picked .riv and scans its markers', async () => {
    const read = jest.fn(async () => base64Of('RIVE\x07Made With Rive'));
    await expect(
      scanRiveWatermarkUri('file:///tmp/hero.riv', read),
    ).resolves.toEqual({ watermarked: true, markers: ['made with rive'] });
    expect(read).toHaveBeenCalledWith('/tmp/hero.riv');
  });

  it('fails closed when the byte read throws', async () => {
    const read = jest.fn(async () => {
      throw new Error('gone');
    });
    await expect(scanRiveWatermarkUri('file:///x.riv', read)).resolves.toBeNull();
  });

  it('strips file:// but leaves content:// untouched', () => {
    expect(readableUri('file:///a/b%20c.riv')).toBe('/a/b c.riv');
    expect(readableUri('content://media/1')).toBe('content://media/1');
  });

  it('aggregates multiple files, unreadable = fail closed', async () => {
    const read = jest
      .fn<Promise<string>, [string]>()
      .mockResolvedValueOnce(base64Of('clean rig'))
      .mockRejectedValueOnce(new Error('nope'));
    await expect(
      scanRiveWatermarkUris(
        [
          { uri: 'file:///a.riv', name: 'a.riv' },
          { uri: 'file:///b.riv', name: 'b.riv' },
        ],
        read,
      ),
    ).resolves.toEqual({ status: 'unreadable', markers: [] });
  });

  it('uses RNFS as the default reader (the app file helper)', async () => {
    (RNFS.readFile as jest.Mock).mockResolvedValueOnce(base64Of('watermark'));
    await expect(scanRiveWatermarkUri('file:///hero.riv')).resolves.toEqual({
      watermarked: true,
      markers: ['watermark'],
    });
  });
});

describe('reconcileWatermarkProvenance', () => {
  const deps = (resolved: unknown) => ({
    getManifest: jest.fn(async () => resolved),
    updateItem: jest.fn(async () => ({})),
  });

  it('promotes the engine flag into provenance, preserving other fields', async () => {
    const d = deps({
      variant: 'rive',
      assets: [{ id: 'r', flags: { watermarked: true } }],
    });
    await expect(
      reconcileWatermarkProvenance(
        'lib-1',
        { source: 'import', author: 'A' },
        d,
      ),
    ).resolves.toBe(true);
    expect(d.updateItem).toHaveBeenCalledWith('lib-1', {
      provenance: { source: 'import', author: 'A', watermarked: true },
    });
  });

  it('accepts the engine warning form too', async () => {
    const d = deps({ assets: [{ warnings: ['watermark_detected'] }] });
    await expect(
      reconcileWatermarkProvenance('lib-1', null, d),
    ).resolves.toBe(true);
    expect(d.updateItem).toHaveBeenCalledWith('lib-1', {
      provenance: { source: 'import', watermarked: true },
    });
  });

  it('does nothing when already flagged, clean, or the id is empty', async () => {
    const already = deps({ assets: [{ flags: { watermarked: true } }] });
    await expect(
      reconcileWatermarkProvenance('lib-1', { watermarked: true }, already),
    ).resolves.toBe(false);
    expect(already.getManifest).not.toHaveBeenCalled();

    const clean = deps({ assets: [{ flags: { watermarked: false } }] });
    await expect(
      reconcileWatermarkProvenance('lib-1', null, clean),
    ).resolves.toBe(false);
    expect(clean.updateItem).not.toHaveBeenCalled();

    const empty = deps({ assets: [] });
    await expect(
      reconcileWatermarkProvenance('', null, empty),
    ).resolves.toBe(false);
  });

  it('never fails the import when reconciliation throws', async () => {
    const d = {
      getManifest: jest.fn(async () => {
        throw new Error('engine down');
      }),
      updateItem: jest.fn(),
    };
    await expect(
      reconcileWatermarkProvenance('lib-1', null, d),
    ).resolves.toBe(false);
  });
});
