/**
 * Stage WebView bootstrap guard (avatar bundle phase 4-2 follow-up).
 *
 * The bundled bootstrap runs in browser globals. It must reach `createStage`
 * with the appearance document without hitting a temporal-dead-zone error from
 * a local that shadows `document`.
 */

const mockRoot = {
  clientWidth: 320,
  clientHeight: 480,
  querySelector: jest.fn(() => null),
};

const mockPostMessage = jest.fn();
const mockWindowListeners: Array<(...args: unknown[]) => void> = [];
const mockDocument = {
  readyState: 'complete',
  baseURI: 'http://localhost/',
  addEventListener: jest.fn(),
  getElementById: jest.fn((id: string) =>
    id === 'stage-root' ? mockRoot : null,
  ),
};

const mockStage = {
  variant: 'sheet',
  transitionMs: 0,
  applySnapshot: jest.fn(),
  start: jest.fn(),
  dispatch: jest.fn(),
  loadAppearance: jest.fn(async (_document: Record<string, any>) => {}),
  getManifest: jest.fn(() => null),
};

jest.mock('@soulbitsai/avatar-stage', () => ({
  BRIDGE_ENVELOPE_VERSION: 1,
  BRIDGE_MESSAGE_TYPE: {
    HOST_CLOCK: 'host/clock',
    STAGE_EVENT: 'stage/event',
    STAGE_READY: 'stage/ready',
    STAGE_STATE: 'stage/state',
  },
  STAGE_LOCAL_EVENT_TYPE: { SNAPSHOT: 'snapshot' },
  channelOf: jest.fn(),
  createBridgeBatcher: () => ({
    enqueue: jest.fn(),
    flush: () => [],
    pendingCount: () => 0,
  }),
  createHostClock: () => ({ apply: jest.fn() }),
  createStage: jest.fn(async () => mockStage),
  decodeEnvelope: () => ({ ok: false, error: 'test' }),
  encodeEnvelope: () => '{}',
  toWireState: (state: unknown) => state,
}));

const mockRiveModuleState = {
  failWith: null as Error | null,
  issues: [] as Array<{ code: string; message: string; path?: string }>,
  imports: 0,
};
const mockValidateRiveManifest = jest.fn((_manifest: unknown) => ({
  issues: mockRiveModuleState.issues,
}));
const mockLoadRiveAdapterModule = jest.fn(async () => {
  if (mockRiveModuleState.failWith) {
    throw mockRiveModuleState.failWith;
  }
  mockRiveModuleState.imports += 1;
  return { validateRiveManifest: mockValidateRiveManifest };
});

jest.mock('@soulbitsai/avatar-stage/adapters/sheet', () => ({}));
jest.mock('../../../stage-web/rive-adapter-loader.js', () => ({
  loadRiveAdapterModule: mockLoadRiveAdapterModule,
}));
jest.mock('@soulbitsai/avatar-stage/adapters/vrm', () => ({}));

function initWithVariant(variant: string) {
  return {
    v: 1,
    entityId: 'ent-1',
    document: {
      appearance_id: 'avap-1',
      set_id: 'set-1',
      outfit_id: 'default',
      stance: '',
      nsfw: false,
      disabled: false,
      look: {
        library_item_id: 'avli-1',
        name: 'Front',
        variant,
        manifest: {},
        assets: [
          {
            id: 'avat-1',
            kind: 'still',
            url: '/api/avatar/assets/avat-1',
          },
        ],
      },
      body: null,
      garments: [],
    },
    baseUrl: 'http://127.0.0.1:28081',
    token: 'tok',
    snapshot: {},
  };
}

async function withBoot<T>(
  init: Record<string, unknown>,
  body: (
    avatarStage: Record<string, any>,
    win: Record<string, any>,
  ) => Promise<T> | T,
): Promise<T> {
  const avatarStage = require('@soulbitsai/avatar-stage');
  const previousWindow = (globalThis as Record<string, unknown>).window;
  const previousDocument = (globalThis as Record<string, unknown>).document;
  const win: Record<string, any> = {
    __AVATAR_STAGE_INIT__: init,
    addEventListener: jest.fn((name: string, listener: (...args: unknown[]) => void) => {
      if (name === 'message') mockWindowListeners.push(listener);
    }),
    postMessage: mockPostMessage,
    devicePixelRatio: 1,
  };
  (globalThis as Record<string, unknown>).window = win;
  (globalThis as Record<string, unknown>).document = mockDocument;

  try {
    jest.isolateModules(() => {
      require('../../../stage-web/stage.js');
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    return await body(avatarStage, win);
  } finally {
    (globalThis as Record<string, unknown>).window = previousWindow;
    (globalThis as Record<string, unknown>).document = previousDocument;
  }
}

describe('stage-web bootstrap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRiveModuleState.failWith = null;
    mockRiveModuleState.issues = [];
    mockRiveModuleState.imports = 0;
    mockWindowListeners.length = 0;
  });

  it('boots with a document init and reaches createStage with that document', async () => {
    await withBoot(initWithVariant('sheet'), avatarStage => {
      expect(avatarStage.createStage).toHaveBeenCalledTimes(1);
      const options = avatarStage.createStage.mock.calls[0][0];
      expect(options.variant).toBe('sheet');
      expect(options.canvas).toBe(mockRoot);
      expect(options.manifest.look.library_item_id).toBe('avli-1');
      expect(options.manifest.look.assets[0].url).toBe(
        'http://127.0.0.1:28081/api/avatar/assets/avat-1',
      );
      expect(options.adapterOptions).toBeUndefined();
    });
  });

  it('gives the VRM adapter the authenticated bytes fetch and the Rive extras', async () => {
    await withBoot(initWithVariant('vrm'), avatarStage => {
      const options = avatarStage.createStage.mock.calls[0][0];
      expect(options.variant).toBe('vrm');
      expect(typeof options.adapterOptions.fetchBytes).toBe('function');
      expect(typeof options.adapterOptions.locateFile).toBe('function');
      expect(options.adapterOptions.devicePixelRatio).toBe(1);
    });
  });

  it('still gives the Rive adapter its Rive options', async () => {
    await withBoot(initWithVariant('rive'), avatarStage => {
      const options = avatarStage.createStage.mock.calls[0][0];
      expect(options.variant).toBe('rive');
      expect(typeof options.adapterOptions.fetchBytes).toBe('function');
      expect(typeof options.adapterOptions.locateFile).toBe('function');
      expect(options.adapterOptions.devicePixelRatio).toBe(1);
    });
  });

  it('forwards stage 0.8.0 host events and typed error codes to the host', async () => {
    await withBoot(initWithVariant('vrm'), avatarStage => {
      const options = avatarStage.createStage.mock.calls[0][0];
      const event = {
        type: 'texture_quality',
        payload: {
          quality: 'auto',
          cap: 1024,
          shrunk: 25,
          estimated_bytes: 186297030,
          reason: 'auto',
        },
      };
      options.onEvent(event);
      options.onError(
        Object.assign(new Error('texture memory exhausted at the 256px floor'), {
          code: 'texture_memory_exhausted',
        }),
      );

      expect(mockPostMessage).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'avatar-stage/host-event',
          entityId: 'ent-1',
          event,
        }),
        '*',
      );
      expect(mockPostMessage).toHaveBeenCalledWith(
        JSON.stringify({
          type: 'avatar-stage/error',
          entityId: 'ent-1',
          code: 'texture_memory_exhausted',
          message: 'texture memory exhausted at the 256px floor',
        }),
        '*',
      );
    });
  });

  it('rejects and reports a failed live re-seed', async () => {
    await withBoot(initWithVariant('sheet'), async (_avatarStage, win) => {
      const hook = jest.fn();
      win.__avatarStageReseedFailed = hook;
      mockStage.loadAppearance.mockRejectedValueOnce(new Error('garment 404'));
      const errorSpy = jest
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      try {
        const document = initWithVariant('sheet').document;
        const result = win.__avatarStageLoadAppearance(document);
        await expect(result).rejects.toThrow('garment 404');
        expect(hook).toHaveBeenCalledWith('garment 404');
        expect(errorSpy).toHaveBeenCalledWith(
          '[avatar-stage] re-seed failed garment 404',
        );
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  it('resolves without reporting when the live re-seed succeeds', async () => {
    await withBoot(initWithVariant('sheet'), async (_avatarStage, win) => {
      const hook = jest.fn();
      win.__avatarStageReseedFailed = hook;
      mockStage.loadAppearance.mockResolvedValueOnce(undefined);
      const document = initWithVariant('sheet').document;
      await expect(win.__avatarStageLoadAppearance(document)).resolves.toBeUndefined();
      expect(hook).not.toHaveBeenCalled();
    });
  });

  it('imports the Rive adapter when a VRM boot re-seeds to a Rive outfit', async () => {
    await withBoot(initWithVariant('vrm'), async (_avatarStage, win) => {
      const riveDocument = initWithVariant('rive').document;
      await expect(win.__avatarStageLoadAppearance(riveDocument)).resolves.toBeUndefined();
      expect(mockLoadRiveAdapterModule).toHaveBeenCalledTimes(1);
      expect(mockRiveModuleState.imports).toBe(1);
      expect(mockValidateRiveManifest).toHaveBeenCalledTimes(1);
      expect(mockStage.loadAppearance).toHaveBeenCalledTimes(1);
      const loaded = mockStage.loadAppearance.mock.calls[0][0];
      expect(loaded.look.variant).toBe('rive');
      expect(loaded.look.assets[0].url).toBe(
        'http://127.0.0.1:28081/api/avatar/assets/avat-1',
      );
    });
  });

  it('does not import the Rive adapter again on a second Rive re-seed', async () => {
    await withBoot(initWithVariant('vrm'), async (_avatarStage, win) => {
      await win.__avatarStageLoadAppearance(initWithVariant('rive').document);
      await win.__avatarStageLoadAppearance(initWithVariant('rive').document);
      expect(mockLoadRiveAdapterModule).toHaveBeenCalledTimes(1);
      expect(mockRiveModuleState.imports).toBe(1);
      expect(mockValidateRiveManifest).toHaveBeenCalledTimes(1);
      expect(mockStage.loadAppearance).toHaveBeenCalledTimes(2);
    });
  });

  it('rejects the live re-seed when the Rive import fails', async () => {
    await withBoot(initWithVariant('vrm'), async (_avatarStage, win) => {
      mockRiveModuleState.failWith = new Error('rive chunk failed');
      const hook = jest.fn();
      win.__avatarStageReseedFailed = hook;
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(
          win.__avatarStageLoadAppearance(initWithVariant('rive').document),
        ).rejects.toThrow('rive chunk failed');
        expect(hook).toHaveBeenCalledWith('rive chunk failed');
        expect(mockStage.loadAppearance).not.toHaveBeenCalled();
        expect(errorSpy).toHaveBeenCalledWith(
          '[avatar-stage] re-seed failed rive chunk failed',
        );
      } finally {
        warnSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });
  });

  it('still validates the manifest and logs its issues on a Rive boot', async () => {
    mockRiveModuleState.issues = [
      { code: 'missing_asset', message: 'asset missing', path: 'assets[0]' },
    ];
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await withBoot(initWithVariant('rive'), async avatarStage => {
        expect(mockLoadRiveAdapterModule).toHaveBeenCalledTimes(1);
        expect(mockValidateRiveManifest).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledWith(
          '[avatar-stage] rive_manifest_missing_asset',
          'assets[0]: asset missing',
        );
        const options = avatarStage.createStage.mock.calls[0][0];
        expect(options.variant).toBe('rive');
        expect(typeof options.adapterOptions.fetchBytes).toBe('function');
      });
    } finally {
      warnSpy.mockRestore();
    }
  });
});
