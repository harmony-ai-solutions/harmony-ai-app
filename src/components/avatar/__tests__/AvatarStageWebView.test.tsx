/**
 * AvatarStageWebView — lazy lifecycle + bridge plumbing (avatar feature 3-3
 * step 2 / 5-1 step 4).
 *
 * The contract's integration half (no shared table covers it):
 *
 *   1. **chat-only / no appearance / avatars off ⇒ nothing mounted** (the
 *      zero-rendering guarantee — not `display:none`, no WebView at all);
 *   2. entering a stage mode mounts exactly ONE WebView and seeds it from
 *      `GET …/state` + the resolved manifest (poster placeholder meanwhile);
 *   3. `stage/ready` from the bridge drops the poster and registers the handle;
 *   4. backgrounding tears the stage down; foregrounding re-mounts it;
 *   5. the init payload escapes `<` and absolutizes the poster URL;
 *   6. the bundled asset URI is the platform contract.
 */

import { runInNewContext } from 'node:vm';
import React from 'react';
import { AppState, NativeModules } from 'react-native';
import { render, fireEvent, act } from '@testing-library/react-native';

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const mockLoadSeed = jest.fn();
const mockFetchStageStanceDocument = jest.fn();
const mockInjectJavaScript = jest.fn();
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const WebView = React.forwardRef((props: unknown, ref: unknown) => {
    React.useImperativeHandle(ref, () => ({
      injectJavaScript: mockInjectJavaScript,
      reload: jest.fn(),
      stopLoading: jest.fn(),
    }));
    return React.createElement(View, props as object);
  });
  WebView.displayName = 'MockWebView';
  return { __esModule: true, WebView, default: WebView };
});
jest.mock('../../../services/avatar/avatarService', () => ({
  loadAvatarStageSeed: (entityId: string) => mockLoadSeed(entityId),
  snapshotStanceKey: (snapshot: { current_expression?: { stance_key?: string } } | null) =>
    snapshot?.current_expression?.stance_key?.trim() ?? '',
  fetchStageStanceDocument: (...args: unknown[]) =>
    mockFetchStageStanceDocument(...args),
  dispatchStageEventWithStanceReseed: async (
    event: unknown,
    options: {
      sendEvent: (event: unknown) => void;
      loadAppearance: (doc: unknown) => void;
      onResolved?: (plan: unknown) => void;
    },
  ) => {
    options.sendEvent(event);
    return false;
  },
}));

import {
  AvatarStageWebView,
  MAX_MOUNT_ATTEMPTS,
  MOUNT_RETRY_BACKOFF_MS,
  MOUNT_TIMEOUT_MS,
  buildStageInitScript,
  buildStageLoadAppearanceScript,
  mountRetryDelayMs,
  stageAssetUri,
} from '../AvatarStageWebView';
import type { AvatarStageSeed } from '../../../services/avatar/avatarService';
import {
  STAGE_CONSOLE_MARKER,
  setStageConsoleEnabledForTests,
} from '../../../services/avatar/stageConsole';
import {
  avatarStageActions,
  resetAvatarStageStore,
  STAGE_STATUS,
} from '../../../store/avatarStageStore';

const appearance = {
  id: 'avap-1',
  character_profile_id: 'prof-1',
  library_item_id: 'avli-1',
  label: 'Default',
  gating_text: '',
  visibility: 'public',
  expression_keys_json: 'null',
  stance_keys_json: 'null',
  is_active: 1,
  sort_order: 0,
  created_at: '2026-11-22T10:00:00Z',
  updated_at: '2026-11-22T10:00:00Z',
  deleted_at: null,
};

const seed = (entityId: string): AvatarStageSeed => ({
  entityId,
  snapshot: {
    entity_id: entityId,
    current_expression: null,
    active_appearance: appearance,
    available_appearances: [appearance],
    expression_set_ref: { set: 'character', registry: true, presences: [] },
  },
  document: {
    appearance_id: 'avap-1',
    set_id: 'soulbits.draconia.default',
    outfit_id: 'default',
    stance: '',
    nsfw: false,
    disabled: false,
    look: {
      library_item_id: 'avli-1',
      name: 'Mika',
      variant: 'sheet',
      manifest: { expressions: { neutral: 'neutral.png' } },
      poster_asset_id: 'avat-1',
      assets: [
        {
          id: 'avat-1',
          url: '/api/avatar/assets/avat-1',
          poster_url: '/api/avatar/assets/avat-1/poster',
        },
      ],
    },
    body: null,
    garments: [],
    garments_off: [],
    state: null,
  },
  mountedLookId: 'avli-1',
  profileId: 'prof-1',
  appearanceId: 'avap-1',
  posterUrl: '/api/avatar/assets/avat-1/poster',
  connection: { baseUrl: 'http://127.0.0.1:28081', token: 'tok' },
});

const withAppearances = (entityId: string) => {
  avatarStageActions.setEntityAvatarState(entityId, {
    entity_id: entityId,
    current_expression: null,
    active_appearance: appearance,
    available_appearances: [appearance],
    expression_set_ref: { set: 'character', registry: true, presences: [] },
  });
};

function injectedBridgeEnvelopes(): Array<Record<string, unknown>> {
  return mockInjectJavaScript.mock.calls
    .map(call => String(call[0] ?? ''))
    .filter(script => script.startsWith('window.__avatarStageReceive('))
    .map(script => {
      const start = script.indexOf('(') + 1;
      const end = script.lastIndexOf(');true;');
      if (end < start) return null;
      try {
        return JSON.parse(JSON.parse(script.slice(start, end))) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter((entry): entry is Record<string, unknown> => entry !== null);
}

function injectedStageEvents(): Array<Record<string, unknown>> {
  return injectedBridgeEnvelopes()
    .filter(envelope => envelope.type === 'stage/event')
    .map(envelope => envelope.event as Record<string, unknown>);
}

beforeEach(() => {
  jest.clearAllMocks();
  resetAvatarStageStore();
  setStageConsoleEnabledForTests(null);
  delete (NativeModules as Record<string, unknown>).StageConsole;
  mockLoadSeed.mockImplementation(async (entityId: string) => seed(entityId));
});

// ── Pure helpers ────────────────────────────────────────────────────────────

describe('stage asset URI', () => {
  it('android loads the bundled asset folder', () => {
    expect(stageAssetUri('android')).toBe('file:///android_asset/stage/index.html');
  });

  it('ios loads the StageAssets folder from the app bundle', () => {
    expect(stageAssetUri('ios', '/var/app')).toBe('file:///var/app/StageAssets/index.html');
  });
});

describe('init payload', () => {
  it('absolutizes the poster against the loopback base and carries the seed', () => {
    const script = buildStageInitScript(seed('ent-1'), 200);
    expect(script).toContain('window.__AVATAR_STAGE_INIT__ =');
    expect(script).toContain('window.__avatarStageAcceptInit');
    const json = JSON.parse(
      script
        .slice('window.__AVATAR_STAGE_INIT__ = '.length)
        .replace(/;if \(typeof window\.__avatarStageAcceptInit[\s\S]*$/,''),
    );
    expect(json).toMatchObject({
      v: 1,
      entityId: 'ent-1',
      variant: 'sheet',
      profileId: 'prof-1',
      appearanceId: 'avap-1',
      posterUrl: 'http://127.0.0.1:28081/api/avatar/assets/avat-1/poster',
      baseUrl: 'http://127.0.0.1:28081',
      token: 'tok',
      transitionMs: 200,
    });
    expect(json.document.look.library_item_id).toBe('avli-1');
    expect(json.snapshot.active_appearance.id).toBe('avap-1');
  });

  it('escapes "<" so a hostile manifest cannot break out of the injected script', () => {
    const base = seed('ent-1');
    const hostile = {
      ...base,
      document: {
        ...base.document,
        look: {
          ...base.document!.look,
          manifest: { x: '</script>' },
        },
      },
    } as never;
    const script = buildStageInitScript(hostile);
    expect(script).not.toContain('</script>');
    expect(script).toContain('\\u003c');
  });

  it('installs the reseed-failed and reseed-succeeded hooks for this entity', () => {
    const postMessage = jest.fn();
    const win: {
      ReactNativeWebView: { postMessage: jest.Mock };
      __avatarStageReseedFailed?: (message: string) => void;
      __avatarStageReseedSucceeded?: () => void;
    } = { ReactNativeWebView: { postMessage } };
    const script = buildStageInitScript(seed('ent-42'));
    runInNewContext(script, { window: win });
    expect(typeof win.__avatarStageReseedFailed).toBe('function');
    expect(typeof win.__avatarStageReseedSucceeded).toBe('function');
    win.__avatarStageReseedFailed?.('garment failed');
    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({
        type: 'avatar-stage/reseed-failed',
        entityId: 'ent-42',
        message: 'garment failed',
      }),
    );
    win.__avatarStageReseedSucceeded?.();
    expect(postMessage).toHaveBeenLastCalledWith(
      JSON.stringify({
        type: 'avatar-stage/reseed-ok',
        entityId: 'ent-42',
      }),
    );
  });
});

describe('load appearance script', () => {
  it('reports rejected and synchronously thrown failures with the message', async () => {
    const document = seed('ent-1').document!;
    const script = buildStageLoadAppearanceScript(document);

    const asyncHook = jest.fn();
    const asyncSuccessHook = jest.fn();
    const asyncWin = {
      __avatarStageReseedFailed: asyncHook,
      __avatarStageReseedSucceeded: asyncSuccessHook,
      __avatarStageLoadAppearance: jest.fn(() =>
        Promise.reject(new Error('garment 404')),
      ),
    };
    expect(runInNewContext(script, { window: asyncWin })).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(asyncHook).toHaveBeenCalledWith('garment 404');
    expect(asyncSuccessHook).not.toHaveBeenCalled();

    const syncHook = jest.fn();
    const syncSuccessHook = jest.fn();
    const syncWin = {
      __avatarStageReseedFailed: syncHook,
      __avatarStageReseedSucceeded: syncSuccessHook,
      __avatarStageLoadAppearance: jest.fn(() => {
        throw new Error('sync boom');
      }),
    };
    expect(runInNewContext(script, { window: syncWin })).toBe(true);
    expect(syncHook).toHaveBeenCalledWith('sync boom');
    expect(syncSuccessHook).not.toHaveBeenCalled();
  });

  it('calls the success hook and not the failure hook on success', async () => {
    const document = seed('ent-1').document!;
    const script = buildStageLoadAppearanceScript(document);
    const successHook = jest.fn();
    const failureHook = jest.fn();
    const win = {
      __avatarStageReseedSucceeded: successHook,
      __avatarStageReseedFailed: failureHook,
      __avatarStageLoadAppearance: jest.fn(async () => ({})),
    };
    expect(runInNewContext(script, { window: win })).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(successHook).toHaveBeenCalledTimes(1);
    expect(failureHook).not.toHaveBeenCalled();

    const syncSuccessHook = jest.fn();
    const syncFailureHook = jest.fn();
    const syncWin = {
      __avatarStageReseedSucceeded: syncSuccessHook,
      __avatarStageReseedFailed: syncFailureHook,
      __avatarStageLoadAppearance: jest.fn(() => ({})),
    };
    expect(runInNewContext(script, { window: syncWin })).toBe(true);
    expect(syncSuccessHook).toHaveBeenCalledTimes(1);
    expect(syncFailureHook).not.toHaveBeenCalled();
  });
});

// ── Lazy lifecycle ──────────────────────────────────────────────────────────

describe('lazy mount (zero-rendering guarantee)', () => {
  it('renders nothing in chat-only mode, even with an appearance', async () => {
    withAppearances('ent-1');
    const view = await render(<AvatarStageWebView entityId="ent-1" mode="chat-only" />);
    expect(view.queryByTestId('avatar-stage-webview')).toBeNull();
    expect(mockLoadSeed).not.toHaveBeenCalled();
  });

  it('renders nothing when the entity has no appearance', async () => {
    const view = await render(<AvatarStageWebView entityId="ent-1" mode="side-by-side" />);
    expect(view.queryByTestId('avatar-stage-webview')).toBeNull();
    expect(mockLoadSeed).not.toHaveBeenCalled();
  });

  it('renders nothing under avatarsOff', async () => {
    withAppearances('ent-1');
    avatarStageActions.setAvatarsOff(true);
    const view = await render(<AvatarStageWebView entityId="ent-1" mode="fullscreen" />);
    expect(view.queryByTestId('avatar-stage-webview')).toBeNull();
  });

  it('mounts one WebView in a stage mode and seeds from the state endpoint', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await act(async () => {});

    expect(mockLoadSeed).toHaveBeenCalledWith('ent-1');
    expect(view.getByTestId('avatar-stage-webview-webview')).toBeTruthy();
    // The poster placeholder is up until the stage reports ready.
    expect(view.getByTestId('avatar-stage-webview-poster')).toBeTruthy();
    // The WebView gets the R4 props.
    const webview = view.getByTestId('avatar-stage-webview-webview');
    expect(webview.props.allowsInlineMediaPlayback).toBe(true);
    expect(webview.props.mediaPlaybackRequiresUserAction).toBe(false);
    // Bundled page URI (platform-specific: Android asset folder / iOS bundle).
    expect(webview.props.source.uri).toMatch(/(android_asset\/stage|StageAssets)\/index\.html$/);
    // The init payload is injected both before load and as a post-load fallback
    // (warm WebViews can execute the local page before the pre-load script lands).
    expect(webview.props.injectedJavaScriptBeforeContentLoaded).toContain(
      'window.__AVATAR_STAGE_INIT__ =',
    );
    expect(webview.props.injectedJavaScript).toBe(
      webview.props.injectedJavaScriptBeforeContentLoaded,
    );
  });

  it('a seed failure keeps the poster and never throws (fail-open)', async () => {
    withAppearances('ent-1');
    mockLoadSeed.mockRejectedValueOnce(new Error('engine offline'));
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await act(async () => {});
    expect(view.queryByTestId('avatar-stage-webview-webview')).toBeNull();
    expect(view.getByTestId('avatar-stage-webview-poster')).toBeTruthy();
  });
});

// ── Ready + teardown ────────────────────────────────────────────────────────

describe('stage ready + handle registration', () => {
  it('drops the poster and registers the dispatch handle on stage/ready', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await act(async () => {});
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(false);

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({ v: 1, type: 'stage/ready', variant: 'sheet', manifestId: 'avap-1', transitionMs: 200 }),
        },
      });
    });

    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(true);
    expect(view.queryByTestId('avatar-stage-webview-poster')).toBeNull();
  });

  it('sends the current blink setting when a stage mounts', async () => {
    withAppearances('ent-1');
    avatarStageActions.setBlinkEnabled(false);
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await act(async () => {});
    mockInjectJavaScript.mockClear();

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            v: 1,
            type: 'stage/ready',
            variant: 'sheet',
            manifestId: 'avap-1',
            transitionMs: 200,
          }),
        },
      });
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
    });

    expect(injectedStageEvents()).toContainEqual({
      type: 'setBlink',
      payload: { enabled: false },
    });
    expect(
      mockInjectJavaScript.mock.calls.some(call =>
        String(call[0]).includes('__avatarStageLoadAppearance'),
      ),
    ).toBe(false);
  });

  it('broadcasts setBlink when the setting changes while a stage is live', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await act(async () => {});
    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            v: 1,
            type: 'stage/ready',
            variant: 'sheet',
            manifestId: 'avap-1',
            transitionMs: 200,
          }),
        },
      });
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    mockInjectJavaScript.mockClear();

    await act(async () => {
      avatarStageActions.setBlinkEnabled(false);
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    expect(injectedStageEvents()).toContainEqual({
      type: 'setBlink',
      payload: { enabled: false },
    });
    expect(
      mockInjectJavaScript.mock.calls.some(call =>
        String(call[0]).includes('__avatarStageLoadAppearance'),
      ),
    ).toBe(false);

    mockInjectJavaScript.mockClear();
    await act(async () => {
      avatarStageActions.setBlinkEnabled(true);
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    expect(injectedStageEvents()).toContainEqual({
      type: 'setBlink',
      payload: { enabled: true },
    });
    expect(
      mockInjectJavaScript.mock.calls.some(call =>
        String(call[0]).includes('__avatarStageLoadAppearance'),
      ),
    ).toBe(false);
  });

  it('mirrors stage/state speaking telemetry into the store', async () => {
    withAppearances('ent-1');
    const view = await render(<AvatarStageWebView entityId="ent-1" mode="side-by-side" />);
    await act(async () => {});

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            v: 1,
            type: 'stage/state',
            state: {
              entity_id: 'ent-1',
              expression_key: 'joy',
              expression_set: null,
              expression_source: null,
              stance_key: null,
              appearance_binding_id: null,
              speaking: { active: true, amplitude: 0.6, viseme: 'aa' },
              listening: false,
              thinking: false,
              last_event_at: null,
              warnings: 0,
            },
          }),
        },
      });
    });

    expect(avatarStageActions.currentSpeakingFor('ent-1')).toMatchObject({
      active: true,
      viseme: 'aa',
      amplitude: 0.6,
    });
  });

  it('malformed onMessage frames are ignored (log-and-drop)', async () => {
    withAppearances('ent-1');
    const view = await render(<AvatarStageWebView entityId="ent-1" mode="side-by-side" />);
    await act(async () => {});

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: { data: '{not json' },
      });
    });
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(false);
  });

  it('a reseed-failed frame for this entity puts the stage into the unavailable state', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await act(async () => {});
    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            v: 1,
            type: 'stage/ready',
            variant: 'sheet',
            manifestId: null,
            transitionMs: 0,
          }),
        },
      });
    });
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.READY);

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            type: 'avatar-stage/reseed-failed',
            entityId: 'ent-1',
            message: 'garment 404',
          }),
        },
      });
    });

    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.ERROR);
    expect(avatarStageActions.getState().stageError).toBe('garment 404');
    expect(view.getByTestId('avatar-stage-webview-unavailable')).toBeTruthy();
    expect(mockLoadSeed).toHaveBeenCalledTimes(1);
  });

  it('a reseed-ok frame clears a re-seed failure state', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await act(async () => {});
    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            v: 1,
            type: 'stage/ready',
            variant: 'sheet',
            manifestId: null,
            transitionMs: 0,
          }),
        },
      });
    });
    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            type: 'avatar-stage/reseed-failed',
            entityId: 'ent-1',
            message: 'garment 404',
          }),
        },
      });
    });
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.ERROR);
    expect(view.getByTestId('avatar-stage-webview-unavailable')).toBeTruthy();

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            type: 'avatar-stage/reseed-ok',
            entityId: 'ent-1',
          }),
        },
      });
    });

    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.READY);
    expect(avatarStageActions.getState().stageError).toBeNull();
    expect(view.queryByTestId('avatar-stage-webview-unavailable')).toBeNull();
    expect(view.queryByTestId('avatar-stage-webview-poster')).toBeNull();
  });

  it('ignores a reseed-ok frame for another entity during a re-seed failure', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await act(async () => {});
    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            v: 1,
            type: 'stage/ready',
            variant: 'sheet',
            manifestId: null,
            transitionMs: 0,
          }),
        },
      });
    });
    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            type: 'avatar-stage/reseed-failed',
            entityId: 'ent-1',
            message: 'garment 404',
          }),
        },
      });
    });

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            type: 'avatar-stage/reseed-ok',
            entityId: 'ent-2',
          }),
        },
      });
    });

    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.ERROR);
    expect(view.getByTestId('avatar-stage-webview-unavailable')).toBeTruthy();
  });

  it('ignores a reseed-failed frame for another entity', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await act(async () => {});
    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            v: 1,
            type: 'stage/ready',
            variant: 'sheet',
            manifestId: null,
            transitionMs: 0,
          }),
        },
      });
    });

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            type: 'avatar-stage/reseed-failed',
            entityId: 'ent-2',
            message: 'garment 404',
          }),
        },
      });
    });

    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.READY);
    expect(view.queryByTestId('avatar-stage-webview-unavailable')).toBeNull();
  });

  it('unmounting tears the stage down and unregisters the handle', async () => {
    withAppearances('ent-1');
    const view = await render(<AvatarStageWebView entityId="ent-1" mode="side-by-side" />);
    await act(async () => {});
    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({ v: 1, type: 'stage/ready', variant: 'sheet', manifestId: null, transitionMs: 0 }),
        },
      });
    });
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(true);

    await act(async () => {
      view.unmount();
    });
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(false);
  });

  it('backgrounding destroys the WebView; foreground prop restores it', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="fullscreen" backgrounded />,
    );
    await act(async () => {});
    expect(view.queryByTestId('avatar-stage-webview-webview')).toBeNull();

    await act(async () => {
      view.rerender(<AvatarStageWebView entityId="ent-1" mode="fullscreen" backgrounded={false} />);
    });
    await act(async () => {});
    expect(view.getByTestId('avatar-stage-webview-webview')).toBeTruthy();
  });
});

// ── Mount reliability (bounded retry + visible failure + cleanup) ──────────

describe('mount reliability (fake timers)', () => {
  const flushMicrotasks = async () => {
    await act(async () => {});
    await act(async () => {});
  };
  const advance = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
      await Promise.resolve();
    });
  };
  const readyFrame = () =>
    JSON.stringify({
      v: 1,
      type: 'stage/ready',
      variant: 'sheet',
      manifestId: 'avap-1',
      transitionMs: 200,
    });

  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('the retry budget is defined and exponential', () => {
    expect(MOUNT_TIMEOUT_MS).toBe(12_000);
    expect(MAX_MOUNT_ATTEMPTS).toBe(3);
    expect(MOUNT_RETRY_BACKOFF_MS).toBe(1_000);
    expect(mountRetryDelayMs(0)).toBe(1_000);
    expect(mountRetryDelayMs(1)).toBe(2_000);
    expect(mountRetryDelayMs(-1)).toBe(1_000);
  });

  it('first mount ok: ready clears the watchdog and reports ready', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await flushMicrotasks();
    expect(view.getByTestId('avatar-stage-webview-webview')).toBeTruthy();

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: { data: readyFrame() },
      });
    });
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(true);
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.READY);

    // Past the first-mount budget: no retry, no failure, still ready.
    await advance(MOUNT_TIMEOUT_MS + MOUNT_RETRY_BACKOFF_MS * 4);
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(true);
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.READY);
    expect(view.queryByTestId('avatar-stage-webview-unavailable')).toBeNull();
    await act(async () => {
      view.unmount();
    });
  });

  it('timeout then success: retries with backoff and mounts on the next attempt', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await flushMicrotasks();

    // First attempt times out: bounded retry is scheduled, failure not shown.
    await advance(MOUNT_TIMEOUT_MS);
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.HYDRATING);
    expect(view.queryByTestId('avatar-stage-webview-unavailable')).toBeNull();
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(false);

    // Still inside the backoff window: no retry yet.
    await advance(MOUNT_RETRY_BACKOFF_MS - 1);
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.HYDRATING);
    expect(view.queryByTestId('avatar-stage-webview-unavailable')).toBeNull();

    // Backoff elapses: retry attempt starts, then reports ready.
    await advance(1);
    await flushMicrotasks();
    expect(view.queryByTestId('avatar-stage-webview-unavailable')).toBeNull();
    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: { data: readyFrame() },
      });
    });
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(true);
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.READY);

    // The retry budget is finished once ready: no later timeout/failure.
    await advance(MOUNT_TIMEOUT_MS * 2);
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.READY);
    expect(view.queryByTestId('avatar-stage-webview-unavailable')).toBeNull();
    await act(async () => {
      view.unmount();
    });
  });

  it('timeout until failure: stops at the bounded attempts and shows a visible failure', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await flushMicrotasks();

    for (let attempt = 0; attempt < MAX_MOUNT_ATTEMPTS; attempt += 1) {
      await advance(MOUNT_TIMEOUT_MS);
      if (attempt < MAX_MOUNT_ATTEMPTS - 1) {
        expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.HYDRATING);
        expect(view.queryByTestId('avatar-stage-webview-unavailable')).toBeNull();
        await advance(mountRetryDelayMs(attempt));
        await flushMicrotasks();
      }
    }

    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.ERROR);
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(false);
    expect(view.getByTestId('avatar-stage-webview-unavailable')).toBeTruthy();
    expect(view.getByTestId('avatar-stage-webview-poster')).toBeTruthy();

    // No infinite retry loop: time keeps passing, state stays failed.
    await advance(MOUNT_TIMEOUT_MS * 4 + MOUNT_RETRY_BACKOFF_MS * 16);
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.ERROR);
    expect(avatarStageActions.hasStageHandle('ent-1')).toBe(false);
    await act(async () => {
      view.unmount();
    });
  });

  it('a reseed-ok frame does not clear a mount failure state', async () => {
    withAppearances('ent-1');
    const view = await render(
      <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
    );
    await flushMicrotasks();
    for (let attempt = 0; attempt < MAX_MOUNT_ATTEMPTS; attempt += 1) {
      await advance(MOUNT_TIMEOUT_MS);
      if (attempt < MAX_MOUNT_ATTEMPTS - 1) {
        await advance(mountRetryDelayMs(attempt));
        await flushMicrotasks();
      }
    }
    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.ERROR);
    expect(avatarStageActions.getState().stageError).not.toBeNull();

    await act(async () => {
      fireEvent(view.getByTestId('avatar-stage-webview-webview'), 'message', {
        nativeEvent: {
          data: JSON.stringify({
            type: 'avatar-stage/reseed-ok',
            entityId: 'ent-1',
          }),
        },
      });
    });

    expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.ERROR);
    expect(view.getByTestId('avatar-stage-webview-unavailable')).toBeTruthy();
    await act(async () => {
      view.unmount();
    });
  });

  it('removes listeners and timers cleanly on unmount', async () => {
    const removeSpy = jest.fn();
    const originalAdd = AppState.addEventListener;
    (AppState as unknown as { addEventListener: unknown }).addEventListener = jest.fn(() => ({
      remove: removeSpy,
    }));
    const clearSpy = jest.spyOn(globalThis, 'clearTimeout');
    try {
      const timersBefore = jest.getTimerCount();
      withAppearances('ent-1');
      const view = await render(
        <AvatarStageWebView entityId="ent-1" mode="side-by-side" posterUrl="https://p/x.png" />,
      );
      await flushMicrotasks();
      // The mount watchdog is armed.
      expect(jest.getTimerCount()).toBeGreaterThan(timersBefore);
      const clearsBeforeUnmount = clearSpy.mock.calls.length;

      await act(async () => {
        view.unmount();
      });
      expect(removeSpy).toHaveBeenCalled();
      // The watchdog timer was cleared on teardown (not left to fire later).
      expect(clearSpy.mock.calls.length).toBeGreaterThan(clearsBeforeUnmount);

      // Nothing fires after teardown even if time advances.
      await advance(MOUNT_TIMEOUT_MS + MOUNT_RETRY_BACKOFF_MS * 4);
      expect(avatarStageActions.getState().stageStatus).toBe(STAGE_STATUS.IDLE);
      expect(avatarStageActions.hasStageHandle('ent-1')).toBe(false);
    } finally {
      (AppState as unknown as { addEventListener: unknown }).addEventListener = originalAdd;
      clearSpy.mockRestore();
    }
  });
});

// ── Stage console → native log seam (dev-build gating) ─────────────────────

describe('stage console seam (gating)', () => {
  it('injects the capture script in dev and forwards frames to StageConsole', async () => {
    const log = jest.fn();
    (NativeModules as Record<string, unknown>).StageConsole = { log };
    setStageConsoleEnabledForTests(true);
    withAppearances('ent-1');
    const view = await render(<AvatarStageWebView entityId="ent-1" mode="side-by-side" />);
    await act(async () => {});

    const webview = view.getByTestId('avatar-stage-webview-webview');
    expect(String(webview.props.injectedJavaScriptBeforeContentLoaded)).toContain(
      STAGE_CONSOLE_MARKER,
    );
    await act(async () => {
      fireEvent(webview, 'message', {
        nativeEvent: {
          data: `${STAGE_CONSOLE_MARKER}${JSON.stringify({ level: 'warn', message: 'stage says hi' })}`,
        },
      });
    });
    expect(log).toHaveBeenCalledWith('warn', 'stage says hi');
    await act(async () => {
      view.unmount();
    });
  });

  it('production gate: injects nothing and drops frames without logging', async () => {
    const log = jest.fn();
    (NativeModules as Record<string, unknown>).StageConsole = { log };
    setStageConsoleEnabledForTests(false);
    withAppearances('ent-1');
    const view = await render(<AvatarStageWebView entityId="ent-1" mode="side-by-side" />);
    await act(async () => {});

    const webview = view.getByTestId('avatar-stage-webview-webview');
    expect(String(webview.props.injectedJavaScriptBeforeContentLoaded)).not.toContain(
      STAGE_CONSOLE_MARKER,
    );
    await act(async () => {
      fireEvent(webview, 'message', {
        nativeEvent: {
          data: `${STAGE_CONSOLE_MARKER}${JSON.stringify({ level: 'error', message: 'secret' })}`,
        },
      });
    });
    expect(log).not.toHaveBeenCalled();
    await act(async () => {
      view.unmount();
    });
  });
});
