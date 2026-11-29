/**
 * MarketplaceService + cloud backend seam tests (Phase 09.1, D-MKT-16).
 *
 * The stub-backed suite that previously lived here (45 tests over an in-memory
 * store) was retired with the stub itself: `MarketplaceService` now delegates to
 * `marketplaceCloudBackend`, so testing the old fixture semantics would assert
 * behaviour the app no longer has.
 *
 * This suite instead pins the properties the swap must preserve or newly honour:
 *
 *   - the 14-function PUBLIC SURFACE is intact (no screen was rewritten)
 *   - the CLOUD BACKEND is the runtime path (the stub is not consulted)
 *   - wire mapping: the `DiscoverPage` envelope → summary[], and the ABSENT
 *     owner-only `snapshot` → `null` (never a fabricated card)
 *   - honest failure: a network error THROWS (no fallback to fixtures)
 *   - acquire 402 → `InsufficientCreditsError` preserving `coins_available`
 *     (read from the RAW body — the JS `APIError` drops that field)
 *   - publish returns the SERVER's status so the UI can split live vs in-review
 *
 * The Soulbits client is mocked at the `buildSoulbitsClient` boundary, so these
 * tests exercise the mapping/error logic for real without any network.
 */

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

// AuthService.getToken() is the only auth surface the cloud backend touches.
jest.mock('../../auth/AuthService', () => ({
  __esModule: true,
  default: {
    getToken: jest.fn(async () => 'v4.local.test-token'),
  },
}));

import AuthService from '../../auth/AuthService';
import { buildSoulbitsClient } from '../../cloud/soulbitsClient';
import * as MarketplaceService from '../MarketplaceService';
import * as CloudBackend from '../marketplaceCloudBackend';
import * as StubBackend from '../marketplaceStubBackend';
import { InsufficientCreditsError, MarketplaceError } from '../../stub/StubServiceError';

jest.mock('../../cloud/soulbitsClient', () => ({
  buildSoulbitsClient: jest.fn(),
}));

const mockedBuildClient = buildSoulbitsClient as unknown as jest.Mock;
const mockedGetToken = AuthService.getToken as unknown as jest.Mock;

/** A marketplace sub-API double; each test overrides only what it needs. */
type MarketplaceFacade = Record<string, jest.Mock>;

function installClient(marketplace: Partial<MarketplaceFacade>): MarketplaceFacade {
  const facade: MarketplaceFacade = {
    discoverListingsOrThrow: jest.fn(),
    getListingOrThrow: jest.fn(),
    getMyListingsOrThrow: jest.fn(),
    getListingForProfileOrThrow: jest.fn(),
    publishListingOrThrow: jest.fn(),
    updateListingOrThrow: jest.fn(),
    delistListingOrThrow: jest.fn(),
    relistListingOrThrow: jest.fn(),
    acquireListing: jest.fn(),
    getLibraryOrThrow: jest.fn(),
    removeLibraryEntryOrThrow: jest.fn(),
    getContentAssetOrThrow: jest.fn(),
    ...marketplace,
  };
  mockedBuildClient.mockReturnValue({ marketplace: facade });
  return facade;
}

/** A wire summary row (the `DiscoverPage.items[]` shape). */
function wireSummary(overrides: Record<string, unknown> = {}) {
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
  mockedGetToken.mockResolvedValue('v4.local.test-token');
  installClient({});
});

// ── Public surface ───────────────────────────────────────────────────────

describe('MarketplaceService — preserved public surface', () => {
  it('exports all 14 seam functions', () => {
    const expected = [
      'getListings',
      'getListing',
      'publishListing',
      'delistListing',
      'updateListing',
      'relistListing',
      'removeLibraryEntry',
      'getListingForProfile',
      'isChatLocked',
      'acquire',
      'getMyListings',
      'getLibrary',
      'getContentAsset',
      'refresh',
    ];
    for (const name of expected) {
      expect(typeof (MarketplaceService as unknown as Record<string, unknown>)[name]).toBe(
        'function',
      );
    }
  });

  it('does NOT consult the stub backend at runtime (import graph)', () => {
    // The service module must not import the stub. Reading the source keeps this
    // assertion honest without depending on module-graph introspection.
    const source = require('fs').readFileSync(
      require('path').join(__dirname, '..', 'MarketplaceService.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/from '\.\/marketplaceStubBackend'/);
    expect(source).toMatch(/from '\.\/marketplaceCloudBackend'/);
  });

  it('exposes the live backend kind as cloud', () => {
    expect(CloudBackend.BACKEND_KIND).toBe('cloud');
  });

  it('the stub remains importable as a test fixture only', () => {
    expect(typeof StubBackend.__resetForTests).toBe('function');
  });
});

// ── Wire mapping ─────────────────────────────────────────────────────────

describe('cloud backend — wire mapping', () => {
  it('maps the DiscoverPage envelope items onto summaries', async () => {
    installClient({
      discoverListingsOrThrow: jest.fn(async () => ({
        items: [
          wireSummary({ id: 'a', title: 'Luna' }),
          wireSummary({ id: 'b', title: 'Bramble', previewText: 'A teaser' }),
        ],
        total: 2,
        page: 1,
        page_size: 50,
      })),
    });

    const listings = await MarketplaceService.getListings({ search: 'lu', sort: 'recent' });
    expect(listings).toHaveLength(2);
    expect(listings[1]).toMatchObject({
      id: 'b',
      title: 'Bramble',
      creatorName: 'Wren Vale',
      priceCoins: 25,
      status: 'active',
      thumbnailText: 'A teaser',
    });
  });

  it('passes search/sort/kind straight through to the server query', async () => {
    const discover = jest.fn(async () => ({ items: [], total: 0, page: 1, page_size: 50 }));
    installClient({ discoverListingsOrThrow: discover });

    await MarketplaceService.getListings({
      search: '  luna  ',
      sort: 'price',
      kind: 'text_pack',
      page: 2,
    });

    expect(discover).toHaveBeenCalledWith(
      expect.objectContaining({ search: 'luna', sort: 'price', kind: 'text_pack', page: 2 }),
    );
  });

  it('yields snapshot:null when the wire OMITS it (non-creator)', async () => {
    installClient({
      getListingOrThrow: jest.fn(async () => wireSummary({ description: 'A card' })),
    });

    const detail = await MarketplaceService.getListing('listing-1');
    expect(detail.snapshot).toBeNull();
    expect(detail.kind).toBe('character_card');
  });

  it('maps a PRESENT creator snapshot onto the frozen card shape', async () => {
    installClient({
      getListingOrThrow: jest.fn(async () =>
        wireSummary({
          snapshot: {
            name: 'Luna',
            description: 'Moonlit',
            personality: 'Calm',
            base_prompt: 'Be Luna',
            scenario: null,
            mes_example: null,
            voice_characteristics: null,
            typing_speed_wpm: 40,
            audio_response_chance_percent: null,
            image_data: null,
            image_mime: null,
          },
        }),
      ),
    });

    const detail = await MarketplaceService.getListing('listing-1');
    expect(detail.snapshot?.name).toBe('Luna');
    expect(detail.snapshot?.typing_speed_wpm).toBe(40);
  });

  it('maps the legacy text kind onto text_pack', async () => {
    installClient({
      getListingOrThrow: jest.fn(async () => wireSummary({ kind: 'text' })),
    });
    const detail = await MarketplaceService.getListing('listing-1');
    expect(detail.kind).toBe('text_pack');
  });
});

// ── Honest failure ───────────────────────────────────────────────────────

describe('cloud backend — honest failure (no stub fallback)', () => {
  it('THROWS MarketplaceError on a transport failure', async () => {
    installClient({
      discoverListingsOrThrow: jest.fn(async () => {
        throw new Error('Network request failed');
      }),
    });

    await expect(MarketplaceService.getListings()).rejects.toBeInstanceOf(MarketplaceError);
  });

  it('maps a 404 to MarketplaceError with the not_found code', async () => {
    installClient({
      getListingOrThrow: jest.fn(async () => {
        throw Object.assign(new Error('listing not found'), {
          name: 'APIError',
          status: 404,
          code: 'not_found',
        });
      }),
    });

    await expect(MarketplaceService.getListing('nope')).rejects.toMatchObject({
      status: 404,
      code: 'not_found',
    });
  });

  it('resolves getListingForProfile to null on 404 (creator-scoped lookup)', async () => {
    installClient({
      getListingForProfileOrThrow: jest.fn(async () => {
        throw Object.assign(new Error('not found'), { name: 'APIError', status: 404 });
      }),
    });

    await expect(MarketplaceService.getListingForProfile('profile-x')).resolves.toBeNull();
  });

  it('isChatLocked is permanently false for a resolvable (own) listing', async () => {
    installClient({
      getListingForProfileOrThrow: jest.fn(async () => wireSummary({ kind: 'character_card' })),
    });

    await expect(MarketplaceService.isChatLocked('profile-x')).resolves.toBe(false);
  });

  it('isChatLocked is false when there is no listing', async () => {
    installClient({
      getListingForProfileOrThrow: jest.fn(async () => {
        throw Object.assign(new Error('not found'), { name: 'APIError', status: 404 });
      }),
    });

    await expect(MarketplaceService.isChatLocked('profile-y')).resolves.toBe(false);
  });

  /**
   * ARCHITECTURAL PROOF — a foreign listing is unrepresentable at this boundary.
   *
   * `getListingForProfile` hits a server query scoped to the caller
   * (`WHERE creator_user_id = ? AND source_profile_id = ?`), so asking about a
   * profile owned by another creator is a 404, which the seam maps to `null`.
   * A foreign listing therefore never becomes a non-null value on this side of
   * the wire, which is exactly why `isChatLocked` cannot answer `true`: the only
   * listings it can observe are the caller's own.
   */
  it('maps a FOREIGN profile to null, so no foreign listing can ever reach isChatLocked', async () => {
    const foreignLookup = jest.fn(async () => {
      // The server's creator-scoped miss — not a 403 (which would confirm the
      // listing exists under someone else's account).
      throw Object.assign(new Error('listing not found'), {
        name: 'APIError',
        status: 404,
        code: 'not_found',
      });
    });
    installClient({ getListingForProfileOrThrow: foreignLookup });

    await expect(MarketplaceService.getListingForProfile('someone-elses-profile')).resolves.toBeNull();

    // `isChatLocked` re-reads through the same scoped lookup; the foreign id is
    // a 404 again → null → false. There is no path that yields `true` here.
    await expect(MarketplaceService.isChatLocked('someone-elses-profile')).resolves.toBe(false);
    expect(foreignLookup).toHaveBeenCalledTimes(2);
  });
});

// ── Publish ──────────────────────────────────────────────────────────────

describe('publishListing — validation and honest outcome', () => {
  it('returns the SERVER status so the UI can split live vs in-review', async () => {
    installClient({
      publishListingOrThrow: jest.fn(async () => wireSummary({ status: 'pending' })),
    });

    const result = await MarketplaceService.publishListing({
      title: 'Luna',
      description: 'A card',
      priceCoins: 10,
      kind: 'character_card',
      cardSnapshot: {
        name: 'Luna',
        description: null,
        personality: null,
        base_prompt: null,
        scenario: null,
        mes_example: null,
        voice_characteristics: null,
        typing_speed_wpm: null,
        audio_response_chance_percent: null,
        image_data: null,
        image_mime: null,
      },
    });

    // The status is the HONEST outcome — 'pending' must reach the caller.
    expect(result.status).toBe('pending');
  });

  it('sends visibility and the character card payload verbatim', async () => {
    const publish = jest.fn(async () => wireSummary({ status: 'active' }));
    installClient({ publishListingOrThrow: publish });

    await MarketplaceService.publishListing({
      title: 'Luna',
      description: 'A card',
      priceCoins: 0,
      kind: 'character_card',
      visibility: 'private',
      cardSnapshot: {
        name: 'Luna',
        description: null,
        personality: null,
        base_prompt: null,
        scenario: null,
        mes_example: null,
        voice_characteristics: null,
        typing_speed_wpm: null,
        audio_response_chance_percent: null,
        image_data: null,
        image_mime: null,
      },
    });

    const firstCall = (publish.mock.calls as unknown as [Record<string, unknown>][])[0];
    const body = firstCall[0];
    expect(body.visibility).toBe('private');
    expect((body.payload as Record<string, unknown>).name).toBe('Luna');
  });

  it('rejects an empty title before any network call', async () => {
    const publish = jest.fn();
    installClient({ publishListingOrThrow: publish });

    await expect(
      MarketplaceService.publishListing({
        title: '   ',
        description: '',
        priceCoins: 0,
        kind: 'character_card',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_draft' });
    expect(publish).not.toHaveBeenCalled();
  });

  it('rejects a character_card draft without a snapshot', async () => {
    await expect(
      MarketplaceService.publishListing({
        title: 'No card',
        description: '',
        priceCoins: 0,
        kind: 'character_card',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_draft' });
  });

  it('rejects a structured kind without a payload', async () => {
    await expect(
      MarketplaceService.publishListing({
        title: 'No payload',
        description: '',
        priceCoins: 0,
        kind: 'text_pack',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_draft' });
  });

  it('rejects a negative price', async () => {
    await expect(
      MarketplaceService.publishListing({
        title: 'Luna',
        description: '',
        priceCoins: -5,
        kind: 'theme',
        payload: { name: 'T' },
      }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_draft' });
  });
});

// ── Acquire / 402 ────────────────────────────────────────────────────────

describe('acquire — 402 maps to InsufficientCreditsError with the balance', () => {
  it('preserves coins_available from the RAW body', async () => {
    installClient({
      acquireListing: jest.fn(async () => ({
        error: { error_code: 'quota_exceeded', message: 'not enough bits', coins_available: 7 },
        response: { status: 402 } as Response,
      })),
    });

    const promise = MarketplaceService.acquire('listing-1');
    await expect(promise).rejects.toBeInstanceOf(InsufficientCreditsError);
    await expect(promise).rejects.toMatchObject({
      status: 402,
      code: 'quota_exceeded',
      coinsAvailable: 7,
    });
  });

  it('preserves a balance of ZERO (a real value, not a missing one)', async () => {
    installClient({
      acquireListing: jest.fn(async () => ({
        error: { error_code: 'quota_exceeded', coins_available: 0 },
        response: { status: 402 } as Response,
      })),
    });

    await expect(MarketplaceService.acquire('listing-1')).rejects.toMatchObject({
      coinsAvailable: 0,
    });
  });

  it('returns the delivered entry/asset ids on success', async () => {
    installClient({
      acquireListing: jest.fn(async () => ({
        data: {
          ok: true,
          listingId: 'listing-1',
          deliveredEntryId: 'entry-9',
          deliveredAssetId: 'asset-9',
        },
        response: { status: 200 } as Response,
      })),
    });

    await expect(MarketplaceService.acquire('listing-1')).resolves.toEqual({
      ok: true,
      listingId: 'listing-1',
      deliveredEntryId: 'entry-9',
      deliveredAssetId: 'asset-9',
    });
  });

  it('maps a 404 to MarketplaceError not_found', async () => {
    installClient({
      acquireListing: jest.fn(async () => ({
        error: { error_code: 'not_found' },
        response: { status: 404 } as Response,
      })),
    });

    await expect(MarketplaceService.acquire('gone')).rejects.toMatchObject({ status: 404 });
  });
});

// ── Library ──────────────────────────────────────────────────────────────

describe('library', () => {
  it('maps ownership rows and uses the entry id as the asset id', async () => {
    installClient({
      getLibraryOrThrow: jest.fn(async () => [
        {
          entryId: 'entry-1',
          listingId: 'listing-1',
          kind: 'purchase',
          listingKind: 'image_pack',
          title: 'Six views',
          pricePaid: 12,
          payloadVersion: 2,
          acquiredAt: '2026-11-02T09:00:00Z',
          listingStatus: 'active',
          listingRemoved: false,
        },
      ]),
    });

    const library = await MarketplaceService.getLibrary();
    expect(library).toHaveLength(1);
    expect(library[0]).toMatchObject({
      id: 'entry-1',
      listingId: 'listing-1',
      kind: 'purchase',
    });
    expect(library[0].asset.kind).toBe('image_pack');
    // The presigned asset lookup addresses the OWNERSHIP row id.
    expect(library[0].asset.id).toBe('entry-1');
  });

  it('projects listingStatus verbatim and keeps listingRemoved independent of it', async () => {
    // The money policy: a creator self-delist is status 'removed' but MUST NOT
    // set the punitive label. A moderation takedown is the only true case.
    installClient({
      getLibraryOrThrow: jest.fn(async () => [
        {
          entryId: 'self-delist',
          listingId: 'listing-a',
          kind: 'purchase',
          listingKind: 'image_pack',
          title: 'Self delisted',
          pricePaid: 5,
          payloadVersion: 1,
          acquiredAt: '2026-11-02T09:00:00Z',
          listingStatus: 'removed',
          listingRemoved: false,
        },
        {
          entryId: 'takedown',
          listingId: 'listing-b',
          kind: 'purchase',
          listingKind: 'image_pack',
          title: 'Moderated',
          pricePaid: 5,
          payloadVersion: 1,
          acquiredAt: '2026-11-02T09:00:00Z',
          listingStatus: 'removed',
          listingRemoved: true,
        },
        {
          entryId: 'pending',
          listingId: 'listing-c',
          kind: 'purchase',
          listingKind: 'image_pack',
          title: 'Pending',
          pricePaid: 5,
          payloadVersion: 1,
          acquiredAt: '2026-11-02T09:00:00Z',
          listingStatus: 'pending',
          listingRemoved: false,
        },
      ]),
    });

    const [selfDelist, takedown, pending] = await MarketplaceService.getLibrary();
    // Raw status flows through unchanged on all three.
    expect(selfDelist.listingStatus).toBe('removed');
    expect(takedown.listingStatus).toBe('removed');
    expect(pending.listingStatus).toBe('pending');
    // Only the moderation takedown trips the label.
    expect(selfDelist.listingRemoved).toBe(false);
    expect(takedown.listingRemoved).toBe(true);
    expect(pending.listingRemoved).toBe(false);
  });

  it('removeLibraryEntry is a soft hide, not a revocation', async () => {
    const remove = jest.fn(async () => ({ ok: true, entitlementRevoked: false }));
    installClient({ removeLibraryEntryOrThrow: remove });

    await expect(MarketplaceService.removeLibraryEntry('entry-1')).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledWith('entry-1');
  });

  it('getContentAsset surfaces the presigned URL from the {url,expiresAt} body', async () => {
    installClient({
      getContentAssetOrThrow: jest.fn(async () => ({
        url: 'https://cdn.example/signed?x=1',
        expiresAt: '2026-11-02T09:05:00Z',
      })),
    });

    const asset = await MarketplaceService.getContentAsset('entry-1');
    expect(asset.text).toBe('https://cdn.example/signed?x=1');
    expect(asset.thumbnailText).toBe('2026-11-02T09:05:00Z');
    // No payload bytes are fabricated for a caller who has not fetched them.
    expect(asset.snapshot).toBeNull();
  });
});

// ── Auth gate ────────────────────────────────────────────────────────────

describe('auth gate', () => {
  it('throws 401 unauthorized when signed out (never a fake success)', async () => {
    mockedGetToken.mockResolvedValue('');

    await expect(MarketplaceService.getListings()).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
  });

  it('refresh() stays a safe no-op (no client cache to re-seed)', async () => {
    await expect(MarketplaceService.refresh()).resolves.toBeUndefined();
  });
});
