/**
 * Stage WebView console → native log seam (dev builds only).
 *
 * The stage page is a `file://` WebView whose `console.*` output and uncaught
 * errors are invisible in an ordinary Android build (no devtools, no automatic
 * console forwarding). For dev builds we inject a small capture shim before
 * content load that posts each console line / uncaught error back through
 * `ReactNativeWebView.postMessage`, and the RN host forwards it to the native
 * `StageConsole` log tag (Android `Log.*("StageConsole", …)`), so device
 * evidence can be collected with `adb logcat -s StageConsole`.
 *
 * Gating: only dev builds are enabled (`__DEV__` / Metro dev, or the app's
 * `dev` flavour via `APP_ENV=dev` / `IS_BETA=true`). Production release builds
 * (`APP_ENV=prod`, `IS_BETA=false`, not `__DEV__`) inject NOTHING and drop any
 * stray console frame without logging — zero cost in release.
 *
 * The frame format is a private marker-prefixed string, not a bridge envelope:
 * it never crosses the stage bridge codec and is intercepted in `onMessage`
 * BEFORE `stageBridge.handleMessage`.
 */

import { NativeModules } from 'react-native';
import Config from 'react-native-config';

/** Prefix that distinguishes a stage-console frame from a bridge envelope. */
export const STAGE_CONSOLE_MARKER = '__SOULBITS_STAGE_CONSOLE__';

export type StageConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug';

export interface StageConsoleEnvironment {
  dev?: boolean;
  appEnv?: string;
  isBeta?: boolean;
}

export interface StageConsoleFrame {
  level: StageConsoleLevel;
  message: string;
}

/** Read the build/runtime signals that decide whether the seam is active. */
export function readStageConsoleEnvironment(): StageConsoleEnvironment {
  const dev = typeof __DEV__ !== 'undefined' && __DEV__ === true;
  const config = Config as unknown as { APP_ENV?: unknown; IS_BETA?: unknown } | undefined;
  const appEnv = typeof config?.APP_ENV === 'string' ? config.APP_ENV : undefined;
  const isBeta = config?.IS_BETA === true || config?.IS_BETA === 'true';
  return { dev, appEnv, isBeta };
}

/**
 * Pure gate (unit-tested): true for dev builds only. A Metro/dev bundle
 * (`__DEV__`) or a dev-flavour native build (`APP_ENV=dev` / `IS_BETA=true`)
 * enables the seam; production release builds return false.
 */
export function isStageConsoleEnabled(env: StageConsoleEnvironment): boolean {
  if (env.dev === true) return true;
  return env.appEnv === 'dev' || env.isBeta === true;
}

/** Test-only override (`null` restores the real gate). */
let testOverride: boolean | null = null;

export function setStageConsoleEnabledForTests(value: boolean | null): void {
  testOverride = value;
}

/** The active gate (honours the test override). */
export function stageConsoleEnabled(): boolean {
  return testOverride === null ? isStageConsoleEnabled(readStageConsoleEnvironment()) : testOverride;
}

/**
 * The capture shim injected into the stage page before content load. Kept as
 * a self-contained function serialized with `toString()` so it runs in the
 * WebView's own JS realm.
 */
function stageConsoleBootstrap(marker: string): void {
  // Runs inside the WebView page: `globalThis` is the page window, typed via a
  // local structural cast so this host module does not depend on DOM typings.
  const w = globalThis as unknown as {
    __avatarStageConsoleInstalled?: boolean;
    ReactNativeWebView?: { postMessage?: (raw: string) => void };
    parent?: { postMessage?: (raw: string, target: string) => void };
    addEventListener?: (name: string, handler: (event: any) => void) => void;
  };
  if (w.__avatarStageConsoleInstalled) return;
  w.__avatarStageConsoleInstalled = true;

  const post = (level: string, args: unknown[]): void => {
    try {
      const parts: string[] = [];
      for (let i = 0; i < args.length; i += 1) {
        const value = args[i];
        if (typeof value === 'string') {
          parts.push(value);
        } else if (
          value &&
          typeof value === 'object' &&
          typeof (value as { message?: unknown }).message === 'string'
        ) {
          const error = value as { message: string; stack?: string };
          parts.push(error.stack ? `${error.message}\n${error.stack}` : error.message);
        } else {
          try {
            parts.push(JSON.stringify(value));
          } catch {
            parts.push(String(value));
          }
        }
      }
      const raw = marker + JSON.stringify({ level, message: parts.join(' ') });
      if (w.ReactNativeWebView && typeof w.ReactNativeWebView.postMessage === 'function') {
        w.ReactNativeWebView.postMessage(raw);
      } else if (w.parent && w.parent !== (w as unknown) && typeof w.parent.postMessage === 'function') {
        w.parent.postMessage(raw, '*');
      }
    } catch {
      /* logging must never break the page */
    }
  };

  const levels = ['log', 'info', 'warn', 'error', 'debug'];
  for (let i = 0; i < levels.length; i += 1) {
    const level = levels[i];
    const consoleRecord = console as unknown as Record<string, (...args: unknown[]) => unknown>;
    const original = consoleRecord[level];
    consoleRecord[level] = function patchedConsole(...args: unknown[]) {
      post(level, args);
      if (typeof original === 'function') {
        try {
          return original.apply(console, args);
        } catch {
          /* ignore */
        }
      }
      return undefined;
    };
  }

  if (typeof w.addEventListener === 'function') {
    w.addEventListener('error', (event: any) => {
      const message = `uncaught error: ${event && event.message ? event.message : 'unknown'}`;
      if (event && event.filename) {
        post('error', [`${message} (${event.filename}:${event.lineno || 0}:${event.colno || 0})`]);
      } else {
        post('error', [message]);
      }
    });

    w.addEventListener('unhandledrejection', (event: any) => {
      const reason = event && event.reason;
      const described =
        reason &&
        typeof reason === 'object' &&
        typeof (reason as { message?: unknown }).message === 'string'
          ? `${(reason as { message: string }).message}${
              (reason as { stack?: string }).stack ? `\n${(reason as { stack: string }).stack}` : ''
            }`
          : String(reason);
      post('error', [`unhandled rejection: ${described}`]);
    });
  }
}

/**
 * Build the injected console-capture script, or `''` when the seam is
 * disabled (release builds inject nothing).
 */
export function buildStageConsoleScript(
  enabled: boolean = stageConsoleEnabled(),
): string {
  if (!enabled) return '';
  return `(${stageConsoleBootstrap.toString()})(${JSON.stringify(STAGE_CONSOLE_MARKER)});true;`;
}

function normalizeLevel(raw: unknown): StageConsoleLevel {
  switch (raw) {
    case 'info':
      return 'info';
    case 'warn':
      return 'warn';
    case 'error':
      return 'error';
    case 'debug':
      return 'debug';
    default:
      return 'log';
  }
}

/** Parse one marker-prefixed console frame (`null` for anything else). */
export function parseStageConsoleFrame(raw: unknown): StageConsoleFrame | null {
  if (typeof raw !== 'string' || !raw.startsWith(STAGE_CONSOLE_MARKER)) return null;
  const body = raw.slice(STAGE_CONSOLE_MARKER.length);
  try {
    const parsed = JSON.parse(body) as { level?: unknown; message?: unknown };
    return {
      level: normalizeLevel(parsed?.level),
      message: typeof parsed?.message === 'string' ? parsed.message : String(parsed?.message ?? ''),
    };
  } catch {
    return { level: 'log', message: body };
  }
}

/** Send one line to the native `StageConsole` log tag (best effort). */
export function logStageConsole(level: StageConsoleLevel, message: string): void {
  try {
    const native = (NativeModules as Record<string, unknown>).StageConsole as
      | { log?: (level: string, message: string) => void }
      | undefined;
    if (native && typeof native.log === 'function') {
      native.log(level, message);
      return;
    }
    // Non-Android / no native bridge: keep a visible fallback in dev only.
    if (stageConsoleEnabled() && typeof console !== 'undefined') {
      console.log(`[StageConsole] ${level}: ${message}`);
    }
  } catch {
    /* logging must never throw into the WebView message loop */
  }
}

/**
 * Route one raw `onMessage` frame. Returns `true` when the frame was a stage
 * console frame (handled or deliberately swallowed while disabled), so the
 * caller knows NOT to hand it to the bridge codec.
 */
export function forwardStageConsoleFrame(
  raw: unknown,
  enabled: boolean = stageConsoleEnabled(),
): boolean {
  if (typeof raw !== 'string' || !raw.startsWith(STAGE_CONSOLE_MARKER)) return false;
  if (!enabled) return true;
  const frame = parseStageConsoleFrame(raw);
  if (frame) logStageConsole(frame.level, frame.message);
  return true;
}
