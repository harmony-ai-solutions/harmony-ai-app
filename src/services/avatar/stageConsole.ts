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
 * Build the injected console-capture script, or `''` when the seam is
 * disabled (release builds inject nothing).
 *
 * The script is a STATIC source string (never a function's `toString()`):
 * release JS runs as Hermes bytecode, where `Function.prototype.toString()`
 * does not reliably return re-evaluable source — a serialized function would
 * break the whole injected script (including the stage init payload).
 */
export function buildStageConsoleScript(
  enabled: boolean = stageConsoleEnabled(),
): string {
  if (!enabled) return '';
  const markerLiteral = JSON.stringify(STAGE_CONSOLE_MARKER);
  return `(function () {
  var marker = ${markerLiteral};
  var w = globalThis;
  if (w.__avatarStageConsoleInstalled) return;
  w.__avatarStageConsoleInstalled = true;
  var post = function (level, args) {
    try {
      var parts = [];
      for (var i = 0; i < args.length; i += 1) {
        var value = args[i];
        if (typeof value === 'string') {
          parts.push(value);
        } else if (value && typeof value === 'object' && typeof value.message === 'string') {
          parts.push(value.stack ? value.message + '\\n' + value.stack : value.message);
        } else {
          try { parts.push(JSON.stringify(value)); } catch (e) { parts.push(String(value)); }
        }
      }
      var raw = marker + JSON.stringify({ level: level, message: parts.join(' ') });
      if (w.ReactNativeWebView && typeof w.ReactNativeWebView.postMessage === 'function') {
        w.ReactNativeWebView.postMessage(raw);
      } else if (w.parent && w.parent !== w && typeof w.parent.postMessage === 'function') {
        w.parent.postMessage(raw, '*');
      }
    } catch (e) {}
  };
  var levels = ['log', 'info', 'warn', 'error', 'debug'];
  for (var i = 0; i < levels.length; i += 1) {
    (function (level) {
      var original = console[level];
      console[level] = function () {
        post(level, arguments);
        if (typeof original === 'function') {
          try { return original.apply(console, arguments); } catch (e) {}
        }
      };
    })(levels[i]);
  }
  if (typeof w.addEventListener === 'function') {
    w.addEventListener('error', function (event) {
      var message = 'uncaught error: ' + (event && event.message ? event.message : 'unknown');
      if (event && event.filename) {
        message += ' (' + event.filename + ':' + (event.lineno || 0) + ':' + (event.colno || 0) + ')';
      }
      post('error', [message]);
    });
    w.addEventListener('unhandledrejection', function (event) {
      var reason = event && event.reason;
      var described = reason && typeof reason === 'object' && typeof reason.message === 'string'
        ? reason.message + (reason.stack ? '\\n' + reason.stack : '')
        : String(reason);
      post('error', ['unhandled rejection: ' + described]);
    });
  }
  try {
    setTimeout(function () { post('log', ['[stage-console] installed']); }, 0);
  } catch (e) {}
})();true;`;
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
