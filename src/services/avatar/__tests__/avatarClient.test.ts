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
  AVATAR_PROFILE_EXTENSIONS_KEY,
  buildAvatarFormData,
  clearAvatarAssetCache,
  createAvatarProfileClient,
  createAvatarTransport,
  fetchAvatarAssetBytes,
  expressionNamespaceOf,
  importLibraryAssets,
  installLibraryBundle,
  loadAvatarAssetDataUrl,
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

  it('installs a .sba bundle with its source and never auto-binds', async () => {
    const installBundle = jest.fn().mockResolvedValue({
      alreadyInstalled: false,
      bundleSha256: 'abc',
      assetsImported: 2,
      assetsReused: 0,
      warnings: [],
    });
    setAvatarClientForTests({ installBundle } as unknown as AvatarClient);

    await installLibraryBundle(
      {
        uri: 'file:///avatar.sba',
        name: 'avatar.sba',
        type: 'application/zip',
      },
      { source: 'import' },
    );

    expect(installBundle).toHaveBeenCalledWith({
      bundle: {
        filename: 'avatar.sba',
        data: expect.objectContaining({ uri: 'file:///avatar.sba' }),
        contentType: 'application/zip',
      },
      source: 'import',
    });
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
