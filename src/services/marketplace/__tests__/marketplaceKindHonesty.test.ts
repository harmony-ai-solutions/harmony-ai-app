/**
 * marketplaceCloudBackend — kind honesty at the wire boundary.
 *
 * ── The defect these tests pin ───────────────────────────────────────────
 *
 * `toKind()` used to answer an unrecognised `listingKind` with
 * `'character_card'`. That is the exact class of bug that made every library
 * item decode as a character card: the boundary invented a family, so the
 * detail screen rendered the wrong body and "apply" created a junk profile.
 *
 * The column is pinned by a DB CHECK and the OpenAPI enum today, so the default
 * is LATENT — but a latent guess on a seam that just failed this way is a
 * trapdoor, not a safety net. These tests pin the honest contract:
 *
 *   • every real kind (and the real legacy `'text'` equivalence) passes through
 *   • an unresolvable kind yields NO kind (`undefined`) at every read path
 *   • that absence is what lets ContentAssetScreen / LibraryItemRow dead-end
 *     honestly instead of rendering a guessed card
 *
 * The client is mocked at `buildSoulbitsClient`, so this exercises the real
 * mapping code with no network.
 */

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('../../auth/AuthService', () => ({
  __esModule: true,
  default: { getToken: jest.fn(async () => 'v4.local.test-token') },
}));

jest.mock('../../cloud/soulbitsClient', () => ({ buildSoulbitsClient: jest.fn() }));

import { buildSoulbitsClient } from '../../cloud/soulbitsClient';
import * as MarketplaceService from '../MarketplaceService';
import { MARKETPLACE_LISTING_KINDS, type MarketplaceListingKind } from '../../../utils/marketTypes';

const mockedBuildClient = buildSoulbitsClient as unknown as jest.Mock;

function installClient(facade: Record<string, jest.Mock>): void {
  mockedBuildClient.mockReturnValue({ marketplace: facade });
}

function wire(overrides: Record<string, unknown> = {}) {
  return {
    id: 'listing-1',
    kind: 'character_card',
    title: 'Luna',
    tags: [],
    priceCoins: 25,
    visibility: 'marketplace',
    status: 'active',
    creatorName: 'Wren Vale',
    salesCount: 3,
    createdAt: '2026-11-01T10:00:00Z',
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('toKind (via getListing) — never invents a family', () => {
  it.each(MARKETPLACE_LISTING_KINDS as readonly MarketplaceListingKind[])(
    '%s: passes a real kind through unchanged',
    async kind => {
      installClient({ getListingOrThrow: jest.fn(async () => wire({ kind })) });
      const detail = await MarketplaceService.getListing('listing-1');
      expect(detail.kind).toBe(kind);
    },
  );

  it("maps the real legacy wire value 'text' onto text_pack", async () => {
    installClient({ getListingOrThrow: jest.fn(async () => wire({ kind: 'text' })) });
    const detail = await MarketplaceService.getListing('listing-1');
    expect(detail.kind).toBe('text_pack');
  });

  it('an UNRECOGNISED kind yields undefined — NOT character_card', async () => {
    installClient({
      getListingOrThrow: jest.fn(async () => wire({ kind: 'holo_deck_from_the_future' })),
    });
    const detail = await MarketplaceService.getListing('listing-1');
    expect(detail.kind).toBeUndefined();
    // The whole point: it must not pretend to be a character card.
    expect(detail.kind).not.toBe('character_card');
  });

  it('an ABSENT kind yields undefined — NOT character_card', async () => {
    installClient({ getListingOrThrow: jest.fn(async () => wire({ kind: undefined })) });
    const detail = await MarketplaceService.getListing('listing-1');
    expect(detail.kind).toBeUndefined();
  });
});

describe('toKind (via getListings) — the Discover feed', () => {
  it('an unrecognised summary kind is absent, never guessed', async () => {
    installClient({
      discoverListingsOrThrow: jest.fn(async () => ({
        items: [wire({ id: 'a', kind: 'text_pack' }), wire({ id: 'b', kind: 'what_is_this' })],
        total: 2,
        page: 1,
        page_size: 50,
      })),
    });
    const listings = await MarketplaceService.getListings();
    expect(listings[0].kind).toBe('text_pack');
    expect(listings[1].kind).toBeUndefined();
  });
});

describe('toKind (via getLibrary) — the library rows', () => {
  function libraryRow(listingKind: string) {
    return {
      entryId: 'entry-1',
      listingId: 'listing-1',
      kind: 'purchase',
      listingKind,
      title: 'A thing',
      pricePaid: 0,
      payloadVersion: 1,
      acquiredAt: '2026-11-02T09:00:00Z',
    };
  }

  it.each(MARKETPLACE_LISTING_KINDS as readonly MarketplaceListingKind[])(
    '%s: the delivered asset carries the real kind (→ correct detail body)',
    async kind => {
      installClient({ getLibraryOrThrow: jest.fn(async () => [libraryRow(kind)]) });
      const library = await MarketplaceService.getLibrary();
      expect(library[0].asset.kind).toBe(kind);
    },
  );

  it('an UNRESOLVABLE listingKind leaves asset.kind undefined (→ honest dead end)', async () => {
    installClient({
      getLibraryOrThrow: jest.fn(async () => [libraryRow('mystery_kind')]),
    });
    const library = await MarketplaceService.getLibrary();
    // This is what makes ContentAssetScreen show its unknown-kind state and
    // LibraryItemRow drop its family label — instead of a guessed card.
    expect(library[0].asset.kind).toBeUndefined();
    expect(library[0].asset.kind).not.toBe('character_card');
  });
});

describe('toStatus — an unexpected status is pending, never active', () => {
  it('an unknown status is treated as pending (fail-safe)', async () => {
    installClient({ getListingOrThrow: jest.fn(async () => wire({ status: 'archived' })) });
    const detail = await MarketplaceService.getListing('listing-1');
    expect(detail.status).toBe('pending');
    expect(detail.status).not.toBe('active');
  });
});
