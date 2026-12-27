/**
 * avatarClient — the app-side avatar data layer (avatar feature 5-2).
 *
 * Pins the wiring the screens rely on:
 *   - the loopback transport resolves the engine origin + `X-Loopback-Token`
 *     PER REQUEST (an engine restart re-issues the token);
 *   - multipart imports send one part per file plus `kind_<field>` (the engine's
 *     per-file kind convention), and RN file refs are appended as
 *     `{uri, name, type}` so the platform streams them from disk;
 *   - a 422 keeps the engine's typed code AND the per-file results;
 *   - an engine-less call fails as `network_error`, never a raw TypeError;
 *   - asset bytes become a cached `data:` URL (RN's Fabric image loader drops
 *     `source.headers`, so a URL source cannot work);
 *   - the expression-set write is isolated in `saveExpressionSet` and merges the
 *     `character.expressions` namespace instead of zeroing the profile.
 */

import type { AvatarClient } from '@soulbitsai/avatar-profile-client';

import {
  AVATAR_BUNDLE_UNSUPPORTED_FORMAT_MESSAGE,
  AVATAR_NSFW_GATE_MISSING_MESSAGE,
  AVATAR_PROFILE_EXTENSIONS_KEY,
  applySetCardAction,
  avatarBundleErrorKey,
  bindSet,
  buildAvatarFormData,
  clearAvatarAssetCache,
  createAppearance,
  createAvatarProfileClient,
  createAvatarTransport,
  fetchAppearanceDocument,
  fetchAvatarAssetBytes,
  expressionNamespaceOf,
  createLibraryItem,
  getLibraryItem,
  getSet,
  importLibraryAssets,
  inspectBundle,
  installLibraryBundle,
  listAppearances,
  listCardBackups,
  listLibrary,
  listSets,
  loadAvatarAssetDataUrl,
  restoreCardBackup,
  updateAppearance,
  updateLibraryItem,
  resetAvatarAssetCacheLifecycleForTests,
  saveExpressionSet,
  setAvatarClientForTests,
  setAvatarFetchForTests,
} from '../avatarClient';
import { getAvatarAssetConnection } from '../avatarService';
import {
  getCharacterProfile,
  updateCharacterProfile,
} from '../../engine/repositories/characters';

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../avatarService', () => ({
  getAvatarAssetConnection: jest.fn(),
}));

jest.mock('../../engine/EngineService', () => ({
  onEngineConnectionChange: jest.fn(() => () => {}),
}));

jest.mock('../../engine/repositories/characters', () => ({
  getCharacterProfile: jest.fn(),
  updateCharacterProfile: jest.fn(),
}));

const mockedConnection = getAvatarAssetConnection as jest.Mock;
const mockedGetProfile = getCharacterProfile as jest.Mock;
const mockedUpdateProfile = updateCharacterProfile as jest.Mock;

const CONNECTION = { baseUrl: 'http://127.0.0.1:28081', token: 'loop-token' };

interface FetchCall {
  url: string;
  init: RequestInit & { body?: unknown };
}

interface RecordedRequest {
  method: string;
  path: string;
  body?: Record<string, unknown>;
  multipart?: {
    fields?: Record<string, string>;
    files: Array<Record<string, unknown>>;
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  contentType = 'application/json',
): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? contentType : null,
    },
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as Response;
}

function recordingFetch(response: Response): {
  fetchImpl: jest.Mock;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const fetchImpl = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    return response;
  });
  return { fetchImpl, calls };
}

const wireItem = {
  id: 'avli-1',
  name: 'Auri',
  variant: 'sheet',
  manifest_json: '{"idle":"joy"}',
  provenance_json: '{"source":"import","author":"Nova"}',
  poster_asset_id: 'asset-poster',
  thumb_asset_id: 'asset-thumb',
  created_at: '2026-11-22T10:00:00Z',
  updated_at: '2026-11-22T10:00:00Z',
  deleted_at: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockedConnection.mockReturnValue(CONNECTION);
  setAvatarClientForTests(null);
  setAvatarFetchForTests(null);
  clearAvatarAssetCache();
  resetAvatarAssetCacheLifecycleForTests();
});

afterEach(() => {
  setAvatarClientForTests(null);
  setAvatarFetchForTests(null);
});

describe('loopback transport', () => {
  it('prefixes the engine origin and sends the loopback token', async () => {
    const { fetchImpl, calls } = recordingFetch(
      jsonResponse({ items: [wireItem] }),
    );
    const client = createAvatarProfileClient(
      createAvatarTransport({ getConnection: () => CONNECTION, fetchImpl }),
    );

    const items = await client.listLibrary();

    expect(calls[0].url).toBe(`${CONNECTION.baseUrl}/api/avatar/library`);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['X-Loopback-Token']).toBe('loop-token');
    // Wire → camelCase happens in the shared client, never in a screen.
    expect(items[0]).toMatchObject({
      id: 'avli-1',
      thumbAssetId: 'asset-thumb',
      posterAssetId: 'asset-poster',
    });
    expect(
      (items[0] as unknown as Record<string, unknown>).thumb_asset_id,
    ).toBeUndefined();
  });

  it('serializes a JSON body and reads text/JSON responses', async () => {
    const { fetchImpl, calls } = recordingFetch(
      jsonResponse({ status: 'deleted', id: 'avli-1' }),
    );
    const client = createAvatarProfileClient(
      createAvatarTransport({ getConnection: () => CONNECTION, fetchImpl }),
    );

    await client.deleteLibraryItem('avli-1');

    expect(calls[0].init.method).toBe('DELETE');
    expect(calls[0].url).toBe(
      `${CONNECTION.baseUrl}/api/avatar/library/avli-1`,
    );
  });

  it('fails as network_error when the engine is not connected', async () => {
    const { fetchImpl } = recordingFetch(jsonResponse({}));
    const client = createAvatarProfileClient(
      createAvatarTransport({
        getConnection: () => ({ baseUrl: '', token: '' }),
        fetchImpl,
      }),
    );

    await expect(client.listLibrary()).rejects.toMatchObject({
      code: 'network_error',
    });
  });

  it('keeps the engine typed code and per-file results on a 422', async () => {
    const { fetchImpl } = recordingFetch(
      jsonResponse(
        {
          error: 'clip too long',
          code: 'too_long',
          results: [
            {
              asset: null,
              filename: 'a.mp4',
              usable: false,
              reasons: ['too_long'],
              warnings: [],
              flags: {},
            },
          ],
          poster_asset_id: null,
          thumb_asset_id: null,
        },
        422,
      ),
    );
    const client = createAvatarProfileClient(
      createAvatarTransport({ getConnection: () => CONNECTION, fetchImpl }),
    );

    await expect(
      client.importLibraryAssets('avli-1', {
        files: [
          { field: 'file1', filename: 'a.mp4', data: new Uint8Array([1]) },
        ],
      }),
    ).rejects.toMatchObject({
      code: 'too_long',
      reason: 'clip too long',
      status: 422,
      fields: {
        results: [{ filename: 'a.mp4', usable: false, reasons: ['too_long'] }],
      },
    });
  });
});

describe('multipart import wiring', () => {
  it('sends one part per file and a kind_<field> per choice', async () => {
    const importLibraryAssetsFn = jest.fn().mockResolvedValue({
      results: [],
      posterAssetId: null,
      thumbAssetId: null,
      warnings: [],
    });
    setAvatarClientForTests({
      importLibraryAssets: importLibraryAssetsFn,
    } as unknown as AvatarClient);

    await importLibraryAssets('avli-1', [
      { uri: 'file:///a.mp4', name: 'a.mp4', type: 'video/mp4', kind: 'clip' },
      { uri: 'file:///b.png', name: 'b.png', type: 'image/png', kind: 'still' },
      { uri: 'file:///c.png', name: 'c.png' },
    ]);

    const [itemId, input] = importLibraryAssetsFn.mock.calls[0];
    expect(itemId).toBe('avli-1');
    expect(input.fields).toEqual({
      kind_file1: 'clip',
      kind_file2: 'still',
    });
    expect(input.files.map((file: { field: string }) => file.field)).toEqual([
      'file1',
      'file2',
      'file3',
    ]);
    // A URI part rides the RN file descriptor, not a JS string.
    expect((input.files[0].data as { uri: string }).uri).toBe('file:///a.mp4');
  });

  it('installs a .sba bundle with its source and maps the set result', async () => {
    const transport = jest.fn(async (_request: RecordedRequest) => ({
      status: 200,
      body: {
        already_installed: false,
        bundle_sha256: 'abc',
        set: {
          row_id: 'avset-1',
          id: 'soulbits.draconia.default',
          author: 'Soulbits',
          name: 'Draconia',
          licence: 'proprietary',
          version: 1,
        },
        character_card: { status: 'imported', profile_id: 'prof-1' },
        looks: [
          {
            id: 'front',
            role: 'look',
            library_item_id: 'avli-1',
            name: 'Front',
            created: true,
          },
        ],
        outfits: [
          {
            id: 'default',
            row_id: 'avout-1',
            label: 'Default outfit',
            appearance_id: 'avap-1',
            nsfw: false,
            disabled: false,
            bound: true,
            worn: true,
          },
        ],
        counts: {
          looks: 1,
          outfits: 1,
          assets_imported: 2,
          assets_reused: 0,
          nsfw: 0,
          disabled: 0,
        },
        warnings: [],
        code: null,
      },
    }));
    setAvatarClientForTests({ transport } as unknown as AvatarClient);

    const result = await installLibraryBundle(
      {
        uri: 'file:///avatar.sba',
        name: 'avatar.sba',
        type: 'application/zip',
      },
      { source: 'import' },
    );

    const request = transport.mock.calls[0][0];
    expect(request.method).toBe('POST');
    expect(request.path).toBe('/api/avatar/library/install-bundle');
    expect(request.multipart!.fields).toEqual({ source: 'import' });
    expect(request.multipart!.files).toHaveLength(1);
    expect(request.multipart!.files[0]).toMatchObject({
      field: 'bundle',
      filename: 'avatar.sba',
      contentType: 'application/zip',
      data: expect.objectContaining({ uri: 'file:///avatar.sba' }),
    });
    expect(result).toMatchObject({
      alreadyInstalled: false,
      bundleSha256: 'abc',
      set: { rowId: 'avset-1', id: 'soulbits.draconia.default' },
      characterCard: { status: 'imported', profileId: 'prof-1' },
      counts: { looks: 1, outfits: 1, assetsImported: 2, assetsReused: 0 },
    });
    expect(result.outfits[0]).toMatchObject({
      rowId: 'avout-1',
      bound: true,
      worn: true,
    });
    expect((result as unknown as { item?: unknown }).item).toBeUndefined();
  });

  it('builds a FormData with RN file descriptors and shared fields', () => {
    const append = jest.spyOn(
      FormData.prototype as unknown as { append: () => void },
      'append',
    );

    buildAvatarFormData({
      fields: { kind_file1: 'clip', source: 'import' },
      files: [
        {
          field: 'file1',
          filename: 'a.mp4',
          data: {
            uri: 'file:///a.mp4',
            name: 'a.mp4',
            type: 'video/mp4',
          } as never,
        },
      ],
    });

    const calls = append.mock.calls as unknown as Array<unknown[]>;
    expect(calls[0][0]).toBe('kind_file1');
    expect(calls[1][0]).toBe('source');
    expect(calls[2][0]).toBe('file1');
    expect(calls[2][1]).toEqual({
      uri: 'file:///a.mp4',
      name: 'a.mp4',
      type: 'video/mp4',
    });
    append.mockRestore();
  });
});

describe('library item description (engine phase 8-6)', () => {
  function transportFake(status: number, body: unknown) {
    const transport = jest.fn(async (_request: RecordedRequest) => ({
      status,
      body,
    }));
    setAvatarClientForTests({ transport } as unknown as AvatarClient);
    return transport;
  }

  const describedWire = {
    ...wireItem,
    description: 'Silver hair, moonlit gown',
  };

  it('maps description from list and detail responses, defaulting to empty', async () => {
    const transport = transportFake(200, {
      items: [describedWire, wireItem],
    });
    const items = await listLibrary();
    expect(items[0].description).toBe('Silver hair, moonlit gown');
    expect(items[1].description).toBe('');
    expect(transport.mock.calls[0][0]).toMatchObject({
      method: 'GET',
      path: '/api/avatar/library',
    });

    transport.mockResolvedValueOnce({ status: 200, body: describedWire });
    const detail = await getLibraryItem('avli-1');
    expect(detail.description).toBe('Silver hair, moonlit gown');
  });

  it('sends description on create only when provided', async () => {
    const transport = transportFake(200, describedWire);
    await createLibraryItem({
      name: 'Auri',
      description: 'Moonlight look',
      variant: 'sheet',
    });
    expect(transport.mock.calls[0][0].body).toEqual({
      name: 'Auri',
      variant: 'sheet',
      description: 'Moonlight look',
    });

    transport.mockResolvedValueOnce({ status: 200, body: wireItem });
    await createLibraryItem({ name: 'No desc', variant: 'sheet' });
    expect(transport.mock.calls[1][0].body).toEqual({
      name: 'No desc',
      variant: 'sheet',
    });
  });

  it('forwards description on update, including an empty string to clear', async () => {
    const transport = transportFake(200, {
      ...wireItem,
      description: '',
    });
    const cleared = await updateLibraryItem('avli-1', { description: '' });
    expect(transport.mock.calls[0][0]).toMatchObject({
      method: 'PUT',
      path: '/api/avatar/library/avli-1',
    });
    expect(transport.mock.calls[0][0].body).toEqual({ description: '' });
    expect(cleared.description).toBe('');

    transport.mockResolvedValueOnce({
      status: 200,
      body: { ...wireItem, description: 'New look' },
    });
    const updated = await updateLibraryItem('avli-1', {
      description: 'New look',
    });
    expect(transport.mock.calls[1][0].body).toEqual({
      description: 'New look',
    });
    expect(updated.description).toBe('New look');
  });

  it('keeps set-backed fields on library items and maps the install result', async () => {
    const transport = transportFake(200, {
      items: [{ ...describedWire, set_row_id: 'avset-1', look_id: 'front', role: 'look' }],
    });
    const items = await listLibrary();
    expect(items[0]).toMatchObject({
      description: 'Silver hair, moonlit gown',
      setRowId: 'avset-1',
      lookId: 'front',
      role: 'look',
    });

    transport.mockResolvedValueOnce({
      status: 200,
      body: {
        already_installed: true,
        bundle_sha256: 'sha',
        set: { row_id: 'avset-1', id: 'set', author: 'A', name: 'Set', licence: 'x', version: 1 },
        character_card: { status: 'changed', profile_id: 'prof-1' },
        looks: [],
        outfits: [],
        counts: { looks: 0, outfits: 0, assets_imported: 0, assets_reused: 3, nsfw: 0, disabled: 0 },
        warnings: ['nsfw_gate_missing'],
        code: null,
      },
    });
    const result = await installLibraryBundle({
      name: 'avatar.sba',
      type: 'application/zip',
      data: new Uint8Array([1, 2]),
    });
    expect(result.alreadyInstalled).toBe(true);
    expect(result.characterCard.status).toBe('changed');
    expect(result.warnings).toEqual(['nsfw_gate_missing']);
  });

  it('keeps the engine typed error code on a rejected description', async () => {
    transportFake(422, {
      error: 'description contains a control character',
      code: 'invalid_description',
    });
    await expect(
      createLibraryItem({
        name: 'Auri',
        description: 'bad',
        variant: 'sheet',
      }),
    ).rejects.toMatchObject({
      code: 'invalid_description',
      reason: 'description contains a control character',
      status: 422,
    });
  });
});

describe('authenticated asset previews', () => {
  const thumbPath = '/api/avatar/assets/asset-thumb/thumb';

  function imageResponse(
    bytes: number[],
    contentType = 'image/jpeg',
  ): Response {
    return {
      ok: true,
      status: 200,
      headers: {
        get: (name: string) =>
          name.toLowerCase() === 'content-type' ? contentType : null,
      },
      arrayBuffer: async () => new Uint8Array(bytes).buffer,
      text: async () => '',
      json: async () => null,
    } as unknown as Response;
  }

  it('fetches the bytes with the loopback token and builds a data URL', async () => {
    const { fetchImpl, calls } = recordingFetch(imageResponse([1, 2, 3]));
    setAvatarFetchForTests(fetchImpl);

    const bytes = await fetchAvatarAssetBytes(thumbPath);

    expect(bytes.data).toBe('AQID');
    expect(bytes.contentType).toBe('image/jpeg');
    expect(calls[0].url).toBe(`${CONNECTION.baseUrl}${thumbPath}`);
    expect(
      (calls[0].init.headers as Record<string, string>)['X-Loopback-Token'],
    ).toBe('loop-token');
  });

  it('caches the data URL and dedupes the fetch', async () => {
    const { fetchImpl, calls } = recordingFetch(imageResponse([1, 2, 3]));
    setAvatarFetchForTests(fetchImpl);

    const first = await loadAvatarAssetDataUrl(thumbPath);
    const second = await loadAvatarAssetDataUrl(thumbPath);

    expect(first).toBe('data:image/jpeg;base64,AQID');
    expect(second).toBe(first);
    expect(calls).toHaveLength(1);
  });

  it('remembers a 404 briefly instead of re-asking every render', async () => {
    const { fetchImpl, calls } = recordingFetch(
      jsonResponse({ error: 'nope' }, 404),
    );
    setAvatarFetchForTests(fetchImpl);

    await expect(loadAvatarAssetDataUrl(thumbPath)).resolves.toBeNull();
    await expect(loadAvatarAssetDataUrl(thumbPath)).resolves.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('returns null for an absent path', async () => {
    await expect(loadAvatarAssetDataUrl(null)).resolves.toBeNull();
  });
});

describe('authored expression set (profile extensions)', () => {
  it('reads the namespace out of a JSON string or an object', () => {
    expect(
      expressionNamespaceOf(
        JSON.stringify({
          [AVATAR_PROFILE_EXTENSIONS_KEY]: { version: 1, entries: [] },
        }),
      ),
    ).toEqual({ version: 1, entries: [] });
    expect(
      expressionNamespaceOf({ [AVATAR_PROFILE_EXTENSIONS_KEY]: { a: 1 } }),
    ).toEqual({ a: 1 });
    expect(expressionNamespaceOf('not json')).toBeNull();
    expect(expressionNamespaceOf('')).toBeNull();
    expect(expressionNamespaceOf(null)).toBeNull();
  });

  it('merges the namespace into the CURRENT profile on save', async () => {
    mockedGetProfile.mockResolvedValue({
      id: 'prof-1',
      name: 'Auri',
      extensions: JSON.stringify({ 'character.voice': { pitch: 2 } }),
    });
    mockedUpdateProfile.mockImplementation(async (profile: unknown) => profile);

    await saveExpressionSet(
      'prof-1',
      {} as never,
      JSON.stringify({ version: 1, entries: [], idle_rules: [] }),
    );

    const updated = mockedUpdateProfile.mock.calls[0][0];
    expect(updated.id).toBe('prof-1');
    expect(updated.name).toBe('Auri');
    expect(JSON.parse(updated.extensions)).toEqual({
      'character.voice': { pitch: 2 },
      [AVATAR_PROFILE_EXTENSIONS_KEY]: {
        version: 1,
        entries: [],
        idle_rules: [],
      },
    });
  });

  it('removes the namespace (and everything else survives) for a null doc', async () => {
    mockedGetProfile.mockResolvedValue({
      id: 'prof-1',
      name: 'Auri',
      extensions: JSON.stringify({
        'character.voice': { pitch: 2 },
        [AVATAR_PROFILE_EXTENSIONS_KEY]: { version: 1, entries: [] },
      }),
    });
    mockedUpdateProfile.mockImplementation(async (profile: unknown) => profile);

    await saveExpressionSet('prof-1', null, 'null');

    const updated = mockedUpdateProfile.mock.calls[0][0];
    expect(JSON.parse(updated.extensions)).toEqual({
      'character.voice': { pitch: 2 },
    });
  });

  it('fails with not_found when the profile is gone', async () => {
    mockedGetProfile.mockResolvedValue(null);
    await expect(
      saveExpressionSet('prof-x', null, 'null'),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('bundle format client (contract 1.21.0)', () => {
  function transportFake(status: number, body: unknown) {
    const transport = jest.fn(async (_request: RecordedRequest) => ({
      status,
      body,
    }));
    setAvatarClientForTests({ transport } as unknown as AvatarClient);
    return transport;
  }

  it('maps the inspect summary from the engine wire shape', async () => {
    const transport = transportFake(200, {
      set: {
        id: 'soulbits.draconia.default',
        name: 'Draconia',
        author: 'Soulbits',
        licence: 'proprietary',
      },
      character_card: true,
      looks: [{ id: 'front', role: 'look', name: 'Front', variant: 'rive' }],
      outfits: [
        {
          id: 'default',
          label: 'Default outfit',
          look_count: 1,
          stance_count: 0,
          nsfw: false,
          disabled: false,
        },
      ],
      worn_first: 'default',
      counts: { looks: 1, outfits: 1, nsfw: 0, disabled: 0 },
    });

    const summary = await inspectBundle({
      name: 'draconia.sba',
      type: 'application/zip',
      data: new Uint8Array([1]),
    });

    expect(transport.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      path: '/api/avatar/library/inspect-bundle',
    });
    expect(summary).toMatchObject({
      set: { id: 'soulbits.draconia.default', name: 'Draconia' },
      characterCard: true,
      wornFirst: 'default',
      outfits: [{ id: 'default', lookCount: 1, stanceCount: 0 }],
      counts: { looks: 1, outfits: 1, nsfw: 0, disabled: 0 },
    });
  });

  it('maps sets, the set detail, the appearance document and bind-set', async () => {
    const transport = transportFake(200, {
      items: [
        {
          id: 'avset-1',
          set_id: 'soulbits.draconia.default',
          author: 'Soulbits',
          name: 'Draconia',
          description: '',
          licence: 'proprietary',
          bundle_sha256: 'sha',
          version: 1,
          profile_id: 'prof-1',
        },
      ],
    });
    const sets = await listSets();
    expect(sets[0]).toMatchObject({
      id: 'avset-1',
      setId: 'soulbits.draconia.default',
      name: 'Draconia',
    });

    transport.mockResolvedValueOnce({
      status: 200,
      body: {
        id: 'avset-1',
        set_id: 'soulbits.draconia.default',
        name: 'Draconia',
        looks: [
          {
            id: 'avli-1',
            name: 'Front',
            variant: 'rive',
            role: 'look',
            set_row_id: 'avset-1',
            look_id: 'front',
          },
        ],
        outfits: [
          {
            id: 'avout-1',
            set_row_id: 'avset-1',
            outfit_id: 'default',
            label: 'Default outfit',
            form: 'r',
            look_item_id: 'avli-1',
            stance_looks_json: '{"seated":"avli-2"}',
            garment_item_ids_json: '[]',
            worn_first: 1,
          },
        ],
      },
    });
    const detail = await getSet('avset-1');
    expect(detail.looks[0]).toMatchObject({ id: 'avli-1', role: 'look' });
    expect(detail.outfits[0]).toMatchObject({
      id: 'avout-1',
      lookItemId: 'avli-1',
      stanceLooks: { seated: 'avli-2' },
      wornFirst: true,
    });

    transport.mockResolvedValueOnce({
      status: 200,
      body: {
        appearance_id: 'avap-1',
        set_id: 'soulbits.draconia.default',
        outfit_id: 'default',
        stance: 'seated',
        nsfw: false,
        disabled: false,
        look: {
          library_item_id: 'avli-2',
          variant: 'rive',
          assets: [{ id: 'a1', url: '/api/avatar/assets/a1' }],
        },
        body: null,
        garments: [],
        state: null,
      },
    });
    const doc = await fetchAppearanceDocument('prof-1', 'avap-1', 'seated');
    expect(transport.mock.calls[2][0]).toMatchObject({
      method: 'GET',
      path: '/api/avatar/characters/prof-1/appearances/avap-1/manifest?stance=seated',
    });
    expect(doc.look?.library_item_id).toBe('avli-2');

    transport.mockResolvedValueOnce({
      status: 200,
      body: {
        outfits: [
          {
            id: 'default',
            row_id: 'avout-1',
            label: 'Default outfit',
            appearance_id: 'avap-1',
            worn: true,
            created: true,
          },
        ],
      },
    });
    const bound = await bindSet('prof-1', 'avset-1');
    expect(transport.mock.calls[3][0]).toMatchObject({
      method: 'POST',
      path: '/api/avatar/characters/prof-1/appearances/bind-set',
      body: { set_row_id: 'avset-1' },
    });
    expect(bound.outfits[0]).toMatchObject({
      rowId: 'avout-1',
      appearanceId: 'avap-1',
      worn: true,
    });
  });

  it('creates an appearance from an outfit row id and keeps outfit fields on rows', async () => {
    const transport = transportFake(201, {
      id: 'avap-2',
      character_profile_id: 'prof-1',
      library_item_id: 'avli-1',
      outfit_row_id: 'avout-1',
      label: 'Outfit',
      is_active: 1,
    });
    const created = await createAppearance('prof-1', {
      outfitRowId: 'avout-1',
      label: 'Outfit',
    });
    expect(transport.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      path: '/api/avatar/characters/prof-1/appearances',
      body: { outfit_row_id: 'avout-1', label: 'Outfit' },
    });
    expect(created.outfitRowId).toBe('avout-1');

    transport.mockResolvedValueOnce({
      status: 200,
      body: { items: [{ id: 'avap-2', outfit_row_id: 'avout-1' }] },
    });
    const rows = await listAppearances('prof-1');
    expect(rows[0].outfitRowId).toBe('avout-1');
  });

  it('sends garments_off on appearance update and maps the returned off list', async () => {
    const transport = transportFake(200, {
      id: 'avap-2',
      character_profile_id: 'prof-1',
      library_item_id: 'avli-1',
      outfit_row_id: 'avout-1',
      label: 'Outfit',
      garments_off_json: '["gar-1","gar-2"]',
      is_active: 1,
    });
    const updated = await updateAppearance('prof-1', 'avap-2', {
      garmentsOff: ['gar-1', 'gar-2'],
    });
    expect(transport.mock.calls[0][0]).toMatchObject({
      method: 'PUT',
      path: '/api/avatar/characters/prof-1/appearances/avap-2',
      body: { garments_off: ['gar-1', 'gar-2'] },
    });
    expect(updated.garmentsOff).toEqual(['gar-1', 'gar-2']);

    transport.mockResolvedValueOnce({
      status: 200,
      body: {
        items: [
          {
            id: 'avap-2',
            outfit_row_id: 'avout-1',
            garments_off_json: '["gar-2"]',
          },
        ],
      },
    });
    const rows = await listAppearances('prof-1');
    expect(rows[0].garmentsOff).toEqual(['gar-2']);
  });

  it('maps the unsupported_format_version rejection to the newer-app message', async () => {
    transportFake(422, {
      error: 'bundle format version 2 is newer than this engine supports',
      code: 'unsupported_format_version',
    });

    await expect(
      inspectBundle({ name: 'future.sba', type: 'application/zip', data: new Uint8Array([1]) }),
    ).rejects.toMatchObject({
      code: 'unsupported_format_version',
      reason: AVATAR_BUNDLE_UNSUPPORTED_FORMAT_MESSAGE,
    });
  });

  it('maps bind-set 409 nsfw_gate_missing to the gate message and key', async () => {
    transportFake(409, {
      error: 'this set contains outfits that need the content gate, which this version does not have yet',
      code: 'nsfw_gate_missing',
    });

    let caught: unknown;
    try {
      await bindSet('prof-1', 'avset-1');
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: 'nsfw_gate_missing',
      reason: AVATAR_NSFW_GATE_MISSING_MESSAGE,
    });
    expect(avatarBundleErrorKey(caught)).toBe('bundle.errors.nsfw_gate_missing');
  });

  it('maps card actions and card backups', async () => {
    const transport = transportFake(200, {
      profiles: [{ profile_id: 'prof-1', backup_id: 'cbak-1' }],
    });
    const action = await applySetCardAction('avset-1', 'overwrite');
    expect(transport.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      path: '/api/avatar/sets/avset-1/card',
      body: { action: 'overwrite' },
    });
    expect(action.profiles[0]).toEqual({ profileId: 'prof-1', backupId: 'cbak-1' });

    transport.mockResolvedValueOnce({
      status: 200,
      body: {
        items: [
          {
            id: 'cbak-1',
            profile_id: 'prof-1',
            set_row_id: 'avset-1',
            mime: 'image/png',
            sha256: 's',
            reason: 'set_update',
            created_at: '2026-12-24T10:00:00Z',
          },
        ],
      },
    });
    const backups = await listCardBackups('prof-1');
    expect(backups[0]).toMatchObject({ id: 'cbak-1', setRowId: 'avset-1' });

    transport.mockResolvedValueOnce({
      status: 200,
      body: {
        profile_id: 'prof-1',
        backup_id: 'cbak-2',
        restored_backup_id: 'cbak-1',
      },
    });
    const restored = await restoreCardBackup('prof-1', 'cbak-1');
    expect(restored.restoredBackupId).toBe('cbak-1');
  });
});
