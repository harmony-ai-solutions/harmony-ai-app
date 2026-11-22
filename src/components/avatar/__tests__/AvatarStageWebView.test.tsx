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

import React from 'react';
import { render, fireEvent, act } from '@testing-library/react-native';

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

const mockLoadSeed = jest.fn();
jest.mock('../../../services/avatar/avatarService', () => ({
  loadAvatarStageSeed: (entityId: string) => mockLoadSeed(entityId),
}));

import {
  AvatarStageWebView,
  buildStageInitScript,
  stageAssetUri,
} from '../AvatarStageWebView';
import type { AvatarStageSeed } from '../../../services/avatar/avatarService';
import {
  avatarStageActions,
  resetAvatarStageStore,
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
  resolved: {
    library_item_id: 'avli-1',
    name: 'Mika',
    variant: 'sheet',
    manifest: { expressions: { neutral: 'neutral.png' } },
    assets: [
      {
        id: 'avat-1',
        url: '/api/avatar/assets/avat-1',
        poster_url: '/api/avatar/assets/avat-1/poster',
      },
    ],
    poster_asset_id: 'avat-1',
  },
  manifest: {
    id: 'avap-1',
    variant: 'sheet',
    library_item_id: 'avli-1',
    manifest: { expressions: { neutral: 'neutral.png' } },
  },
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

beforeEach(() => {
  jest.clearAllMocks();
  resetAvatarStageStore();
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
    const json = JSON.parse(
      script.slice('window.__AVATAR_STAGE_INIT__ = '.length).replace(/;true;$/, ''),
    );
    expect(json).toMatchObject({
      v: 1,
      entityId: 'ent-1',
      variant: 'sheet',
      posterUrl: 'http://127.0.0.1:28081/api/avatar/assets/avat-1/poster',
      baseUrl: 'http://127.0.0.1:28081',
      token: 'tok',
      transitionMs: 200,
    });
    expect(json.snapshot.active_appearance.id).toBe('avap-1');
  });

  it('escapes "<" so a hostile manifest cannot break out of the injected script', () => {
    const hostile = {
      ...seed('ent-1'),
      manifest: { id: 'a', variant: 'sheet', library_item_id: 'l', manifest: { x: '</script>' } },
    } as never;
    const script = buildStageInitScript(hostile);
    expect(script).not.toContain('</script>');
    expect(script).toContain('\\u003c');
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
