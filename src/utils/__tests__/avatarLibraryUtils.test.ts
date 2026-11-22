/**
 * Avatar library helpers (avatar feature 5-2; desktop 4-2 parity).
 *
 * Pins the filter/badge rules the grid and the appearance picker share, so the
 * two surfaces can never disagree about what "matching" or "bindable" means.
 */

import {
  AVATAR_VARIANTS,
  PROVENANCE_SOURCES,
  assetStateBadge,
  filterLibraryItems,
  isBindableLibraryItem,
  libraryItemPreviewAssetId,
  manifestAssetCounts,
  provenanceRightsLine,
  provenanceRightsUrl,
  provenanceSourceOf,
} from '../avatarLibraryUtils';

interface Row {
  id: string;
  name: string;
  variant: string;
  provenance: unknown;
  thumbAssetId: string | null;
  posterAssetId: string | null;
  deletedAt: string | null;
}

const row = (overrides: Partial<Row> = {}): Row => ({
  id: 'avli-1',
  name: 'Auri',
  variant: 'sheet',
  provenance: { source: 'import', author: 'Nova', licence: 'CC-BY-4.0' },
  thumbAssetId: 'asset-thumb',
  posterAssetId: 'asset-poster',
  deletedAt: null,
  ...overrides,
});

describe('library constants', () => {
  it('ships the three engine variants and the two provenance badges', () => {
    expect([...AVATAR_VARIANTS]).toEqual(['sheet', 'vrm', 'rive']);
    expect([...PROVENANCE_SOURCES]).toEqual(['import', 'marketplace']);
  });
});

describe('libraryItemPreviewAssetId', () => {
  it('prefers the thumbnail, falls back to the poster, else null', () => {
    expect(libraryItemPreviewAssetId(row())).toBe('asset-thumb');
    expect(libraryItemPreviewAssetId(row({ thumbAssetId: null }))).toBe(
      'asset-poster',
    );
    expect(
      libraryItemPreviewAssetId(
        row({ thumbAssetId: null, posterAssetId: null }),
      ),
    ).toBeNull();
    expect(libraryItemPreviewAssetId(null)).toBeNull();
  });
});

describe('provenance', () => {
  it('only an explicit marketplace source shows the marketplace badge', () => {
    expect(provenanceSourceOf(row())).toBe('import');
    expect(
      provenanceSourceOf(row({ provenance: { source: 'marketplace' } })),
    ).toBe('marketplace');
    expect(provenanceSourceOf(row({ provenance: null }))).toBe('import');
  });

  it('renders the author · licence rights line', () => {
    expect(provenanceRightsLine(row())).toBe('Nova · CC-BY-4.0');
    expect(provenanceRightsLine(row({ provenance: {} }))).toBe('');
  });

  it('reads either rights URL spelling', () => {
    expect(
      provenanceRightsUrl(row({ provenance: { rights_url: 'https://x/y' } })),
    ).toBe('https://x/y');
    expect(
      provenanceRightsUrl(row({ provenance: { rightsUrl: 'https://z' } })),
    ).toBe('https://z');
    expect(provenanceRightsUrl(row())).toBeNull();
  });
});

describe('filterLibraryItems', () => {
  const items = [
    row({ id: 'a', name: 'Auri', variant: 'sheet' }),
    row({
      id: 'b',
      name: 'bramble',
      variant: 'vrm',
      provenance: { source: 'marketplace' },
    }),
    row({ id: 'c', name: 'Cinder', variant: 'rive' }),
  ];

  it('filters by case-insensitive name substring', () => {
    expect(
      filterLibraryItems(items, { query: 'BRA' }).map(item => item.id),
    ).toEqual(['b']);
    expect(filterLibraryItems(items, { query: '  ' })).toHaveLength(3);
  });

  it('filters by variant and by provenance source', () => {
    expect(
      filterLibraryItems(items, { variant: 'vrm' }).map(item => item.id),
    ).toEqual(['b']);
    expect(filterLibraryItems(items, { variant: 'all' })).toHaveLength(3);
    expect(
      filterLibraryItems(items, { source: 'marketplace' }).map(item => item.id),
    ).toEqual(['b']);
  });

  it('never mutates the input array', () => {
    const copy = [...items];
    filterLibraryItems(items, { query: 'a', variant: 'sheet' });
    expect(items).toEqual(copy);
  });

  it('tolerates a non-array input', () => {
    expect(filterLibraryItems(null)).toEqual([]);
  });
});

describe('isBindableLibraryItem', () => {
  it('requires an id and no tombstone', () => {
    expect(isBindableLibraryItem(row())).toBe(true);
    expect(isBindableLibraryItem(row({ deletedAt: '2026-01-01' }))).toBe(false);
    expect(isBindableLibraryItem(null)).toBe(false);
  });
});

describe('manifest asset helpers', () => {
  it('counts usable vs unusable assets', () => {
    const manifest = {
      assets: [
        { id: '1', usable: true },
        { id: '2', usable: false },
        { id: '3' },
      ],
    };
    expect(manifestAssetCounts(manifest)).toEqual({
      total: 3,
      usable: 2,
      unusable: 1,
    });
    expect(manifestAssetCounts(null)).toEqual({
      total: 0,
      usable: 0,
      unusable: 0,
    });
  });

  it('badges a rejected asset with its first engine code', () => {
    expect(assetStateBadge({ usable: true })).toEqual({
      tone: 'ok',
      code: null,
    });
    expect(
      assetStateBadge({
        usable: false,
        rejectReasons: ['too_long', 'audio_track'],
      }),
    ).toEqual({ tone: 'warn', code: 'too_long' });
    expect(assetStateBadge({ usable: false })).toEqual({
      tone: 'warn',
      code: null,
    });
  });
});
