/**
 * AvatarStageWebView — the app's single WebView avatar stage (avatar feature
 * 3-3 step 2 + 5-1 step 4).
 *
 * Lifecycle (mode contract §2/§5, hosted in React Native):
 *
 *   - The component renders **nothing at all** unless the resolved mode is a
 *     stage mode AND the entity has an appearance AND avatars are on
 *     (`shouldMountStage`). RN unmount destroys the WebView, which is the
 *     contract's `destroy()`: no WebGL context, no decoder, no frame loop.
 *   - Mount is **snapshot-replay**: the snapshot (`GET …/state`) and the bound
 *     appearance's resolved manifest are fetched BEFORE the WebView is created,
 *     then handed to the bootstrap through its init payload. A poster
 *     placeholder covers the hydration window.
 *   - stage-mode → stage-mode is a layout change only: the WebView is not
 *     re-created and never re-seeded (the shared transition table says `none`).
 *   - Backgrounding the app tears the stage down (step 6; the snapshot-restore
 *     optimisation is phase 9-1). Foregrounding re-creates it from a fresh seed.
 *   - Fail-open: every failure path leaves the poster (or nothing) and NEVER
 *     blocks chat rendering.
 *
 * Bridge (2-1): all envelopes come from `stageBridge` (host) and the bundled
 * `stage-web/stage.js` (stage side) — both use the shared package's codec, so
 * the app never re-implements the wire format.
 */

import React from 'react';
import { AppState, Image, Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';
import * as RNFS from 'react-native-fs';
import type { AvatarStageState, StageEvent, StageHandle, StageMode } from '@soulbitsai/avatar-stage';

import {
  avatarStageActions,
  useAvatarStageStore,
  STAGE_STATUS,
  type StageStatus,
} from '../../store/avatarStageStore';
import { appearanceCountOf, absoluteAvatarUrl } from '../../store/avatarStageUtils';
import { loadAvatarStageSeed, type AvatarStageSeed } from '../../services/avatar/avatarService';
import { createStageBridge, injectScriptForEnvelope, type StageBridge } from '../../services/avatar/stageBridge';
import { isLipSyncDriving, registerLipSyncStage } from '../../services/avatar/lipSyncApp';
import { isWatermarkedManifest } from '../../utils/avatarRiveWatermark';
import { WatermarkBadge } from './WatermarkBadge';
import { createLogger } from '../../utils/logger';

const log = createLogger('[avatarStage]');

/**
 * `react-native-webview` v14's props type is an intersection of the iOS/Android/
 * Windows prop sets; under React 19 + RN 0.86 typings that intersection
 * degenerates to `never`, so JSX rejects every prop. The runtime component is
 * fine — alias it to a permissive component type so the call site stays typed
 * for `ref`/`onMessage` while the rest of the surface is documented inline.
 */
const WebView = RNWebView as unknown as React.ComponentType<{
  ref?: any;
  [prop: string]: unknown;
}>;

/** How long a mount may take before the poster is treated as the presentation. */
const MOUNT_TIMEOUT_MS = 12_000;

/** Bundled stage page location, per platform (see scripts/build-stage-assets.cjs). */
export function stageAssetUri(platform: string = Platform.OS, mainBundlePath?: string): string {
  if (platform === 'android') return 'file:///android_asset/stage/index.html';
  const bundle = mainBundlePath ?? (typeof RNFS.MainBundlePath === 'string' ? RNFS.MainBundlePath : '');
  return `file://${bundle}/StageAssets/index.html`;
}

/**
 * The init payload injected before content load. Kept a pure function so the
 * escaping rule (JSON inside a JS string, `</` guarded) is unit-testable.
 */
export function buildStageInitScript(seed: AvatarStageSeed, transitionMs = 200): string {
  const init = {
    v: 1,
    entityId: seed.entityId,
    variant: seed.manifest?.variant ?? 'sheet',
    manifest: seed.manifest,
    snapshot: seed.snapshot,
    posterUrl: absoluteAvatarUrl(seed.connection.baseUrl, seed.posterUrl),
    baseUrl: seed.connection.baseUrl,
    token: seed.connection.token,
    transitionMs,
  };
  const json = JSON.stringify(init).replace(/</g, '\\u003c');
  return `window.__AVATAR_STAGE_INIT__ = ${json};true;`;
}

export interface AvatarStageWebViewProps {
  /** The entity whose avatar is rendered. */
  entityId: string;
  /** The resolved mode (never the raw preference). */
  mode: StageMode;
  /** Hosting surface; only `chat` ever mounts a stage. */
  surface?: 'chat' | 'floating-chat' | 'chat-only-locked';
  /** Poster to show while hydrating (absolute URL or data URI). */
  posterUrl?: string | null;
  /** Background teardown override (tests). Defaults to the real AppState. */
  backgrounded?: boolean;
  /** Cross-fade budget handed to the stage core (phone class = 200 ms). */
  transitionMs?: number;
  style?: ViewStyle;
  testID?: string;
}

/**
 * The stage host. Renders nothing when the lazy-lifecycle guard says so.
 */
export const AvatarStageWebView: React.FC<AvatarStageWebViewProps> = ({
  entityId,
  mode,
  surface = 'chat',
  posterUrl = null,
  backgrounded = false,
  transitionMs = 200,
  style,
  testID = 'avatar-stage-webview',
}) => {
  const avatarsOff = useAvatarStageStore(state => state.avatarsOff);
  const snapshot = useAvatarStageStore(state => state.snapshotCache[entityId]);
  const appearanceCount = appearanceCountOf(snapshot);

  const allowed =
    !!entityId &&
    surface === 'chat' &&
    !avatarsOff &&
    appearanceCount > 0 &&
    (mode === 'side-by-side' || mode === 'fullscreen');

  const webviewRef = React.useRef<any>(null);
  const bridgeRef = React.useRef<StageBridge | null>(null);
  const handleRef = React.useRef<StageHandle | null>(null);
  /** Lip-sync stage membership (registered only once the handle is live). */
  const lipSyncUnregisterRef = React.useRef<(() => void) | null>(null);
  /** Last `stage/state` telemetry (the host-side readback for `snapshot()`). */
  const lastWireStateRef = React.useRef<unknown>(null);
  const [seed, setSeed] = React.useState<AvatarStageSeed | null>(null);
  const [status, setStatus] = React.useState<StageStatus>(STAGE_STATUS.IDLE);
  const [seedError, setSeedError] = React.useState<string | null>(null);
  const [appActive, setAppActive] = React.useState(!backgrounded);

  // ── AppState: background tears the stage down (step 6) ──────────────────
  React.useEffect(() => {
    if (backgrounded) {
      setAppActive(false);
      return undefined;
    }
    // `backgrounded` is also the manual override used above; when it flips to
    // false the stage may mount again (foreground re-mount per mode).
    setAppActive(state => state || AppState.currentState !== 'background');
    const subscription = AppState.addEventListener('change', next => {
      setAppActive(next === 'active');
    });
    return () => subscription.remove();
  }, [backgrounded]);

  // ── Seed (snapshot + manifest) before the first paint ───────────────────
  React.useEffect(() => {
    if (!allowed || !appActive) {
      setSeed(null);
      return undefined;
    }
    let cancelled = false;
    setStatus(STAGE_STATUS.HYDRATING);
    setSeedError(null);
    avatarStageActions.setStageStatus(STAGE_STATUS.HYDRATING, null);

    loadAvatarStageSeed(entityId)
      .then(loaded => {
        if (cancelled) return;
        avatarStageActions.setEntityAvatarState(entityId, loaded.snapshot);
        if (!loaded.manifest) {
          // Nothing to render: a valid answer (no appearance), not an error.
          setStatus(STAGE_STATUS.IDLE);
          avatarStageActions.setStageStatus(STAGE_STATUS.IDLE, null);
          return;
        }
        setSeed(loaded);
      })
      .catch(error => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error);
        log.warn(`stage seed failed for ${entityId}: ${message}`);
        setSeedError(message);
        setStatus(STAGE_STATUS.ERROR);
        avatarStageActions.setStageStatus(STAGE_STATUS.ERROR, message);
      });

    return () => {
      cancelled = true;
    };
  }, [allowed, appActive, entityId]);

  // ── Bridge + handle registry + teardown ────────────────────────────────
  React.useEffect(() => {
    if (!seed) return undefined;

    const bridge = createStageBridge({
      post: encoded => {
        webviewRef.current?.injectJavaScript(injectScriptForEnvelope(encoded));
      },
      onReady: () => {
        setStatus(STAGE_STATUS.READY);
        avatarStageActions.setStageStatus(STAGE_STATUS.READY, null);
        const handle: StageHandle = {
          dispatch: (event: StageEvent) => {
            bridge.sendEvent(event);
          },
          // The authoritative reducer state lives INSIDE the WebView; this
          // host handle exposes the last telemetry projection it reported (the
          // readback seam the mode contract names `snapshot()`), never a
          // second reducer.
          snapshot: () => lastWireStateRef.current as unknown as AvatarStageState,
          destroy: () => {
            bridge.dispose();
          },
        };
        handleRef.current = handle;
        avatarStageActions.registerStageHandle(entityId, handle);
        // Lip sync (5-3) joins only now: dispatching 30 Hz frames during
        // hydration would crowd the bounded pending-event queue. Registering
        // also seeds an already-open speaking window.
        lipSyncUnregisterRef.current?.();
        lipSyncUnregisterRef.current = registerLipSyncStage(entityId);
      },
      onState: wire => {
        lastWireStateRef.current = wire;
        // While lip sync owns the feed (5-3), its per-frame envelope is
        // authoritative; telemetry would overwrite it with the amplitude of
        // the last viseme transition. Telemetry still seeds the mirror when
        // no host audio is driving the stage.
        if (isLipSyncDriving(entityId)) return;
        avatarStageActions.setEntitySpeaking(entityId, {
          active: wire.speaking.active,
          viseme: wire.speaking.viseme,
          amplitude: wire.speaking.amplitude,
          t: Date.now(),
        });
      },
      onWarning: message => log.warn(message),
    });
    bridgeRef.current = bridge;

    const timeout = setTimeout(() => {
      if (handleRef.current) return;
      log.warn(`stage did not report ready within ${MOUNT_TIMEOUT_MS}ms; keeping the poster`);
      setStatus(STAGE_STATUS.ERROR);
      avatarStageActions.setStageStatus(
        STAGE_STATUS.ERROR,
        'stage did not report ready',
      );
    }, MOUNT_TIMEOUT_MS);

    return () => {
      clearTimeout(timeout);
      if (lipSyncUnregisterRef.current) {
        lipSyncUnregisterRef.current();
        lipSyncUnregisterRef.current = null;
      }
      if (handleRef.current) {
        avatarStageActions.unregisterStageHandle(entityId, handleRef.current);
        handleRef.current = null;
      }
      bridge.dispose();
      bridgeRef.current = null;
      avatarStageActions.clearEntitySpeaking(entityId);
      avatarStageActions.setStageStatus(STAGE_STATUS.IDLE, null);
    };
  }, [seed, entityId]);

  const handleMessage = React.useCallback((event: WebViewMessageEvent) => {
    bridgeRef.current?.handleMessage(event.nativeEvent.data);
  }, []);

  if (!allowed) return null;

  const placeholderUri = posterUrl ?? seed?.posterUrl ?? null;
  const showPoster = status !== STAGE_STATUS.READY;
  const assetUri = stageAssetUri();
  const watermarked = isWatermarkedManifest(seed?.resolved ?? null);

  return (
    <View style={[styles.container, style]} testID={testID}>
      {showPoster && placeholderUri ? (
        <Image
          source={{ uri: placeholderUri }}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          testID={`${testID}-poster`}
        />
      ) : null}

      {seed && appActive ? (
        <WebView
          ref={webviewRef}
          testID={`${testID}-webview`}
          style={styles.webview}
          originWhitelist={['*']}
          source={{ uri: assetUri }}
          // R4-verified props: muted inline playback for clips, opaque canvas.
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          opaque
          javaScriptEnabled
          domStorageEnabled
          allowFileAccess
          allowFileAccessFromFileURLs
          allowUniversalAccessFromFileURLs
          mixedContentMode="always"
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          androidLayerType="hardware"
          injectedJavaScriptBeforeContentLoaded={buildStageInitScript(seed, transitionMs)}
          onMessage={handleMessage}
          onError={(synthetic: any) => {
            log.warn(`stage load error: ${synthetic.nativeEvent?.description ?? 'unknown'}`);
            setStatus(STAGE_STATUS.ERROR);
          }}
          onHttpError={() => setStatus(STAGE_STATUS.ERROR)}
        />
      ) : null}

      {seedError && showPoster ? (
        <View style={styles.errorOverlay} pointerEvents="none" testID={`${testID}-unavailable`} />
      ) : null}

      {watermarked ? (
        <WatermarkBadge
          variant="inline"
          style={styles.watermarkBadge}
          testID={`${testID}-watermark`}
        />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  webview: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  errorOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'transparent',
  },
  watermarkBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
  },
});
