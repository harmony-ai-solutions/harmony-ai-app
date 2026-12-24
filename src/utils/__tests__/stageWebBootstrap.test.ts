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
  loadAppearance: jest.fn(async () => {}),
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

jest.mock('@soulbitsai/avatar-stage/adapters/sheet', () => ({}));
jest.mock('@soulbitsai/avatar-stage/adapters/vrm', () => ({}));

describe('stage-web bootstrap', () => {
  it('boots with a document init and reaches createStage with that document', async () => {
    const avatarStage = require('@soulbitsai/avatar-stage');
    const init = {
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
          variant: 'sheet',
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

    const previousWindow = (globalThis as Record<string, unknown>).window;
    const previousDocument = (globalThis as Record<string, unknown>).document;
    (globalThis as Record<string, unknown>).window = {
      __AVATAR_STAGE_INIT__: init,
      addEventListener: jest.fn((name: string, listener: (...args: unknown[]) => void) => {
        if (name === 'message') mockWindowListeners.push(listener);
      }),
      postMessage: mockPostMessage,
      devicePixelRatio: 1,
    };
    (globalThis as Record<string, unknown>).document = mockDocument;

    try {
      jest.isolateModules(() => {
        require('../../../stage-web/stage.js');
      });
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(avatarStage.createStage).toHaveBeenCalledTimes(1);
      const options = avatarStage.createStage.mock.calls[0][0];
      expect(options.variant).toBe('sheet');
      expect(options.canvas).toBe(mockRoot);
      expect(options.manifest.look.library_item_id).toBe('avli-1');
      expect(options.manifest.look.assets[0].url).toBe(
        'http://127.0.0.1:28081/api/avatar/assets/avat-1',
      );
    } finally {
      (globalThis as Record<string, unknown>).window = previousWindow;
      (globalThis as Record<string, unknown>).document = previousDocument;
    }
  });
});
