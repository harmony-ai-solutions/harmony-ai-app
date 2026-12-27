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
import {
  AppState,
  Image,
  Platform,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';
import * as RNFS from 'react-native-fs';
import Config from 'react-native-config';
import { useTranslation } from 'react-i18next';
import type {
  AppearanceDocument,
  AvatarStageState,
  StageEvent,
  StageHandle,
  StageMode,
} from '@soulbitsai/avatar-stage';

import {
  avatarStageActions,
  useAvatarStageStore,
  STAGE_STATUS,
  type StageStatus,
} from '../../store/avatarStageStore';
import { appearanceCountOf, absoluteAvatarUrl } from '../../store/avatarStageUtils';
import {
  dispatchStageEventWithStanceReseed,
  fetchStageStanceDocument,
  loadAvatarStageSeed,
  snapshotStanceKey,
  type AvatarStageSeed,
} from '../../services/avatar/avatarService';
import { createStageBridge, injectScriptForEnvelope, type StageBridge } from '../../services/avatar/stageBridge';
import {
  buildStageConsoleScript,
  forwardStageConsoleFrame,
  logStageConsole,
  stageConsoleEnabled,
} from '../../services/avatar/stageConsole';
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

/**
 * Mount reliability budgets (step 3): the first-mount handshake budget, the
 * bounded number of attempts (initial + retries), and the exponential backoff
 * base between attempts. Exported so tests and the record cite exact values.
 */
export const MOUNT_TIMEOUT_MS = 12_000;
export const MAX_MOUNT_ATTEMPTS = 3;
export const MOUNT_RETRY_BACKOFF_MS = 1_000;

/** Backoff before retrying attempt `attempt` (0-based): 1 s, 2 s, … */
export function mountRetryDelayMs(attempt: number): number {
  const safe = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  return MOUNT_RETRY_BACKOFF_MS * Math.pow(2, safe);
}

/** Bundled stage page location, per platform (see scripts/build-stage-assets.cjs). */
export function stageAssetUri(platform: string = Platform.OS, mainBundlePath?: string): string {
  if (platform === 'android') return 'file:///android_asset/stage/index.html';
  const bundle = mainBundlePath ?? (typeof RNFS.MainBundlePath === 'string' ? RNFS.MainBundlePath : '');
  return `file://${bundle}/StageAssets/index.html`;
}

/** The variant of the look an appearance document mounts (`''` when unknown). */
function stageDocumentVariant(document: AppearanceDocument | null | undefined): string {
  if (!document) return '';
  const mounted = document.look ?? document.body ?? null;
  return mounted && typeof mounted.variant === 'string' ? mounted.variant : '';
}

/**
 * The init payload injected before content load. Kept a pure function so the
 * escaping rule (JSON inside a JS string, `</` guarded) is unit-testable.
 *
 * The stage takes the appearance-level document as fetched (§10): no wrapper
 * with `id`/`variant`; `stage.js` reads the variant from the mounted look.
 */
export function buildStageInitScript(seed: AvatarStageSeed, transitionMs = 200): string {
  const init = {
    v: 1,
    entityId: seed.entityId,
    variant: stageDocumentVariant(seed.document) || 'sheet',
    document: seed.document,
    profileId: seed.profileId,
    appearanceId: seed.appearanceId,
    snapshot: seed.snapshot,
    posterUrl: absoluteAvatarUrl(seed.connection.baseUrl, seed.posterUrl),
    baseUrl: seed.connection.baseUrl,
    token: seed.connection.token,
    transitionMs,
  };
  const json = JSON.stringify(init).replace(/</g, '\\u003c');
  const entityJson = JSON.stringify(seed.entityId).replace(/</g, '\\u003c');
  // Assign the payload and notify the page: before content load this is a
  // plain assignment (stage.js has not run yet); when the same script runs as
  // the post-load fallback (a warm WebView can load the local page before the
  // Android pre-load injection is evaluated), `__avatarStageAcceptInit` starts
  // the boot idempotently. The reseed-failed hook surfaces a failed live
  // re-seed (0.3.3 clears the picture on failure) so the host can show the
  // unavailable state instead of an empty stage.
  return (
    `window.__AVATAR_STAGE_INIT__ = ${json};` +
    `if (typeof window.__avatarStageAcceptInit === 'function') {` +
    `try { window.__avatarStageAcceptInit(window.__AVATAR_STAGE_INIT__); } catch (e) {}` +
    `}` +
    `window.__avatarStageReseedFailed = function (message) {` +
    `window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'avatar-stage/reseed-failed', entityId: ${entityJson}, message: String(message) }));` +
    `};` +
    `window.__avatarStageReseedSucceeded = function () {` +
    `window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'avatar-stage/reseed-ok', entityId: ${entityJson} }));` +
    `};` +
    `true;`
  );
}

/** Script that hands a resolved appearance document to the stage for re-seed. */
export function buildStageLoadAppearanceScript(document: AppearanceDocument): string {
  const json = JSON.stringify(document).replace(/</g, '\\u003c');
  return (
    `if (typeof window.__avatarStageLoadAppearance === 'function') {` +
    `var __avatarStageReportReseedError = function (error) {` +
    `var message = error && error.message ? error.message : String(error);` +
    `if (typeof window.__avatarStageReseedFailed === 'function') {` +
    `window.__avatarStageReseedFailed(String(message));` +
    `}` +
    `};` +
    `var __avatarStageReportReseedSuccess = function () {` +
    `if (typeof window.__avatarStageReseedSucceeded === 'function') {` +
    `window.__avatarStageReseedSucceeded();` +
    `}` +
    `};` +
    `try {` +
    `var __avatarStageReseedResult = window.__avatarStageLoadAppearance(${json});` +
    `if (__avatarStageReseedResult && typeof __avatarStageReseedResult.then === 'function') {` +
    `__avatarStageReseedResult.then(` +
    `__avatarStageReportReseedSuccess,` +
    `__avatarStageReportReseedError` +
    `);` +
    `} else {` +
    `__avatarStageReportReseedSuccess();` +
    `}` +
    `} catch (error) { __avatarStageReportReseedError(error); }` +
    `}true;`
  );
}

/**
 * Should the mounted-look label render? Dev / beta builds and E2E builds
 * (which inject the engine-peer override) show it; release builds hide it.
 */
export function mountedLookLabelEnabled(): boolean {
  if (typeof __DEV__ !== 'undefined' && __DEV__ === true) return true;
  const config = Config as unknown as
    | { APP_ENV?: unknown; IS_BETA?: unknown; E2E_ENGINE_PEER_WS_URL?: unknown }
    | undefined;
  if (config?.APP_ENV === 'dev' || config?.IS_BETA === true || config?.IS_BETA === 'true') {
    return true;
  }
  return (
    typeof config?.E2E_ENGINE_PEER_WS_URL === 'string' &&
    config.E2E_ENGINE_PEER_WS_URL.trim() !== ''
  );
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
  const { t } = useTranslation('avatar');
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
  const [mountedLookId, setMountedLookId] = React.useState<string | null>(null);
  const mountedLookIdRef = React.useRef<string | null>(null);
  const mountedAppearanceIdRef = React.useRef<string | null>(null);
  const mountedStanceRef = React.useRef<string>('');
  /** True when the current ERROR state came from a failed live re-seed. */
  const reseedFailureRef = React.useRef(false);
  const dispatchChainRef = React.useRef<Promise<void>>(Promise.resolve());
  const [status, setStatus] = React.useState<StageStatus>(STAGE_STATUS.IDLE);
  const [seedError, setSeedError] = React.useState<string | null>(null);
  const [mountError, setMountError] = React.useState<string | null>(null);
  const [mountAttempt, setMountAttempt] = React.useState(0);
  const [appActive, setAppActive] = React.useState(!backgrounded);
  /** Retry/failure entry point owned by the active mount effect (load errors). */
  const failAttemptRef = React.useRef<((reason: string) => void) | null>(null);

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
    return () => subscription?.remove?.();
  }, [backgrounded]);

  // ── Seed (snapshot + manifest) before the first paint ───────────────────
  React.useEffect(() => {
    if (!allowed || !appActive) {
      setSeed(null);
      setMountError(null);
      return undefined;
    }
    let cancelled = false;
    // A fresh seed always starts a fresh mount-attempt budget.
    setMountAttempt(0);
    setStatus(STAGE_STATUS.HYDRATING);
    setSeedError(null);
    setMountError(null);
    avatarStageActions.setStageStatus(STAGE_STATUS.HYDRATING, null);

    loadAvatarStageSeed(entityId)
      .then(loaded => {
        if (cancelled) return;
        avatarStageActions.setEntityAvatarState(entityId, loaded.snapshot);
        if (!loaded.document) {
          // Nothing to render: a valid answer (no appearance), not an error.
          setMountedLookId(null);
          mountedLookIdRef.current = null;
          setStatus(STAGE_STATUS.IDLE);
          avatarStageActions.setStageStatus(STAGE_STATUS.IDLE, null);
          return;
        }
        mountedLookIdRef.current = loaded.mountedLookId;
        mountedStanceRef.current = loaded.document.stance ?? snapshotStanceKey(loaded.snapshot);
        setMountedLookId(loaded.mountedLookId);
        log.info(
          `stage seed for ${entityId}: appearance ${loaded.appearanceId ?? '-'} ` +
            `stance "${loaded.document.stance || 'default'}" look ${loaded.mountedLookId ?? '-'}`,
        );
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
    mountedAppearanceIdRef.current = seed.appearanceId;
    reseedFailureRef.current = false;

    let cancelled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let retryHandle: ReturnType<typeof setTimeout> | null = null;

    const clearMountTimers = () => {
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      if (retryHandle !== null) {
        clearTimeout(retryHandle);
        retryHandle = null;
      }
    };

    // New attempt (initial mount or a retry): hydrate from the poster again.
    setMountError(null);
    setStatus(STAGE_STATUS.HYDRATING);
    avatarStageActions.setStageStatus(STAGE_STATUS.HYDRATING, null);
    if (stageConsoleEnabled()) {
      logStageConsole('info', `stage mount attempt ${mountAttempt + 1}/${MAX_MOUNT_ATTEMPTS} for ${entityId}`);
    }

    /**
     * One attempt failed: bounded retry with exponential backoff, then a
     * visible failure state. Never retries without a limit.
     */
    const scheduleRetryOrFail = (reason: string) => {
      if (cancelled || handleRef.current) return;
      clearMountTimers();
      const failedAttempt = mountAttempt + 1;
      if (failedAttempt < MAX_MOUNT_ATTEMPTS) {
        const delay = mountRetryDelayMs(mountAttempt);
        const retryMessage =
          `stage mount attempt ${failedAttempt}/${MAX_MOUNT_ATTEMPTS} failed (${reason}); ` +
          `retrying in ${delay}ms`;
        log.warn(retryMessage);
        if (stageConsoleEnabled()) logStageConsole('warn', retryMessage);
        retryHandle = setTimeout(() => {
          if (cancelled) return;
          retryHandle = null;
          setMountAttempt(previous => previous + 1);
        }, delay);
        return;
      }
      const failMessage =
        `stage mount failed after ${MAX_MOUNT_ATTEMPTS} attempts (${reason}); ` +
        'keeping the poster and showing the unavailable state';
      log.warn(failMessage);
      if (stageConsoleEnabled()) logStageConsole('error', failMessage);
      reseedFailureRef.current = false;
      setMountError(reason);
      setStatus(STAGE_STATUS.ERROR);
      avatarStageActions.setStageStatus(STAGE_STATUS.ERROR, reason);
    };
    failAttemptRef.current = scheduleRetryOrFail;

    const bridge = createStageBridge({
      post: encoded => {
        webviewRef.current?.injectJavaScript(injectScriptForEnvelope(encoded));
      },
      onReady: () => {
        if (cancelled || handleRef.current) return;
        clearMountTimers();
        failAttemptRef.current = null;
        if (stageConsoleEnabled()) logStageConsole('info', `stage ready for ${entityId}`);
        reseedFailureRef.current = false;
        setMountError(null);
        setStatus(STAGE_STATUS.READY);
        avatarStageActions.setStageStatus(STAGE_STATUS.READY, null);
        const handle: StageHandle = {
          dispatch: (event: StageEvent) => {
            dispatchChainRef.current = dispatchChainRef.current
              .then(async () => {
                if (cancelled) return;
                await dispatchStageEventWithStanceReseed(event, {
                  entityId,
                  profileId: seed.profileId,
                  appearanceId: mountedAppearanceIdRef.current,
                  mountedLookId: mountedLookIdRef.current,
                  currentStance: mountedStanceRef.current,
                  onSnapshotRefreshed: refreshed => {
                    avatarStageActions.setEntityAvatarState(entityId, refreshed);
                  },
                  fetchDocument: fetchStageStanceDocument,
                  loadAppearance: document => {
                    const script = buildStageLoadAppearanceScript(document);
                    webviewRef.current?.injectJavaScript(script);
                  },
                  sendEvent: nextEvent => {
                    bridge.sendEvent(nextEvent);
                  },
                  onResolved: plan => {
                    mountedStanceRef.current = plan.stance;
                    if (plan.reseed && plan.lookId) {
                      mountedLookIdRef.current = plan.lookId;
                      setMountedLookId(plan.lookId);
                      log.info(
                        `stage re-seed for ${entityId}: stance "${plan.stance || 'default'}" ` +
                          `look ${plan.lookId}`,
                      );
                    }
                  },
                  onAppearanceResolved: plan => {
                    mountedAppearanceIdRef.current = plan.appearanceId;
                    mountedLookIdRef.current = plan.lookId;
                    setMountedLookId(plan.lookId);
                    mountedStanceRef.current = plan.document.stance ?? '';
                    log.info(
                      `stage re-seed for ${entityId}: appearance ${plan.appearanceId} look ${plan.lookId}`,
                    );
                  },
                });
              })
              .catch(error => {
                log.warn(`stage event dispatch failed for ${entityId}: ${String(error)}`);
              });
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
        // The global blink switch applies to every mounted stage (13-3):
        // send the current value once ready, without re-seeding the document.
        bridge.sendEvent({
          type: 'setBlink',
          payload: { enabled: avatarStageActions.getState().blinkEnabled },
        });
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

    timeoutHandle = setTimeout(
      () => scheduleRetryOrFail(`stage did not report ready within ${MOUNT_TIMEOUT_MS}ms`),
      MOUNT_TIMEOUT_MS,
    );

    return () => {
      cancelled = true;
      reseedFailureRef.current = false;
      if (failAttemptRef.current === scheduleRetryOrFail) failAttemptRef.current = null;
      clearMountTimers();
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
      webviewRef.current = null;
      avatarStageActions.clearEntitySpeaking(entityId);
      avatarStageActions.setStageStatus(STAGE_STATUS.IDLE, null);
    };
  }, [seed, entityId, mountAttempt]);

  const handleMessage = React.useCallback((event: WebViewMessageEvent) => {
    const raw = event?.nativeEvent?.data;
    // Live re-seed outcomes come from the page hooks: a failure surfaces the
    // unavailable state directly (retrying would re-create the stage from the
    // old seed), and a later success clears only that re-seed failure state.
    if (
      typeof raw === 'string' &&
      (raw.indexOf('avatar-stage/reseed-failed') !== -1 ||
        raw.indexOf('avatar-stage/reseed-ok') !== -1)
    ) {
      try {
        const frame = JSON.parse(raw) as {
          type?: unknown;
          entityId?: unknown;
          message?: unknown;
        };
        if (frame && frame.type === 'avatar-stage/reseed-failed') {
          if (frame.entityId !== entityId) return;
          const message =
            frame.message === undefined || frame.message === null
              ? ''
              : String(frame.message);
          log.warn(`stage re-seed failed for ${entityId}: ${message}`);
          reseedFailureRef.current = true;
          setMountError(message);
          setStatus(STAGE_STATUS.ERROR);
          avatarStageActions.setStageStatus(STAGE_STATUS.ERROR, message);
          return;
        }
        if (frame && frame.type === 'avatar-stage/reseed-ok') {
          if (frame.entityId !== entityId) return;
          if (
            status === STAGE_STATUS.ERROR &&
            mountError !== null &&
            reseedFailureRef.current
          ) {
            reseedFailureRef.current = false;
            setMountError(null);
            setStatus(STAGE_STATUS.READY);
            avatarStageActions.setStageStatus(STAGE_STATUS.READY, null);
            log.info(`stage re-seed recovered for ${entityId}`);
          }
          return;
        }
      } catch {
        // Not a JSON frame; fall through to the console/bridge handling.
      }
    }
    // Dev-only stage console frames travel outside the bridge codec; consume
    // them before the bridge sees them (release builds swallow + drop).
    if (forwardStageConsoleFrame(raw)) return;
    bridgeRef.current?.handleMessage(raw);
  }, [entityId, mountError, status]);

  const handleLoadError = React.useCallback((reason: string) => {
    log.warn(`stage load error: ${reason}`);
    failAttemptRef.current?.(reason);
  }, []);

  if (!allowed) return null;

  const placeholderUri =
    posterUrl ??
    absoluteAvatarUrl(seed?.connection.baseUrl ?? '', seed?.posterUrl ?? null) ??
    null;
  const showPoster = status !== STAGE_STATUS.READY;
  const assetUri = stageAssetUri();
  const watermarked = isWatermarkedManifest(
    seed?.document?.look ?? seed?.document?.body ?? null,
  );
  const showMountedLook = mountedLookLabelEnabled();
  const showFailure = status === STAGE_STATUS.ERROR && (seedError !== null || mountError !== null);
  const injectedStageScript = seed
    ? [
        buildStageConsoleScript(stageConsoleEnabled()),
        buildStageInitScript(seed, transitionMs),
      ]
        .filter(Boolean)
        .join('\n')
    : '';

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
          key={`${entityId}:${mountAttempt}`}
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
          injectedJavaScriptBeforeContentLoaded={injectedStageScript}
          // Post-load fallback for the same init payload: warm WebViews can
          // finish the local page before the pre-load injection is evaluated.
          injectedJavaScript={injectedStageScript}
          onLoadStart={() => {
            if (stageConsoleEnabled()) logStageConsole('info', 'stage webview load start');
          }}
          onLoadEnd={() => {
            if (stageConsoleEnabled()) logStageConsole('info', 'stage webview load end');
          }}
          onMessage={handleMessage}
          onError={(synthetic: any) => {
            const description = synthetic?.nativeEvent?.description ?? 'unknown';
            handleLoadError(`stage load error: ${description}`);
          }}
          onHttpError={(synthetic: any) => {
            const statusCode = synthetic?.nativeEvent?.statusCode;
            handleLoadError(`stage http error${statusCode ? ` ${statusCode}` : ''}`);
          }}
        />
      ) : null}

      {showFailure ? (
        <View
          style={styles.errorOverlay}
          pointerEvents="none"
          accessibilityRole="text"
          testID={`${testID}-unavailable`}
        >
          <Text style={styles.errorText}>{t('stage.unavailable')}</Text>
        </View>
      ) : null}

      {watermarked ? (
        <WatermarkBadge
          variant="inline"
          style={styles.watermarkBadge}
          testID={`${testID}-watermark`}
        />
      ) : null}

      {showMountedLook ? (
        <Text
          style={styles.mountedLookLabel}
          pointerEvents="none"
          accessibilityRole="text"
          testID="avatar-stage-mounted-look"
        >
          {t('stage.mountedLook', {
            lookId: mountedLookId ?? '—',
          })}
        </Text>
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
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    backgroundColor: 'rgba(10, 12, 20, 0.72)',
  },
  errorText: {
    color: '#e5e7eb',
    fontSize: 14,
    fontWeight: '600',
  },
  watermarkBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
  },
  mountedLookLabel: {
    position: 'absolute',
    bottom: 4,
    left: 8,
    right: 8,
    color: '#e5e7eb',
    fontSize: 10,
    opacity: 0.75,
  },
});
