/**
 * Stage console → native log seam (dev-build gating).
 *
 * Pins the gate (dev builds on; production release off), the injected capture
 * script's presence/absence, the marker-frame parser and the native forwarding
 * path.
 */

import { NativeModules } from 'react-native';

import {
  STAGE_CONSOLE_MARKER,
  buildStageConsoleScript,
  forwardStageConsoleFrame,
  isStageConsoleEnabled,
  logStageConsole,
  parseStageConsoleFrame,
  readStageConsoleEnvironment,
  setStageConsoleEnabledForTests,
} from '../stageConsole';

describe('stage console gate', () => {
  it('enables the seam for dev builds only', () => {
    expect(isStageConsoleEnabled({ dev: true, appEnv: 'prod', isBeta: false })).toBe(true);
    expect(isStageConsoleEnabled({ dev: false, appEnv: 'dev', isBeta: false })).toBe(true);
    expect(isStageConsoleEnabled({ dev: false, appEnv: 'prod', isBeta: true })).toBe(true);
    expect(isStageConsoleEnabled({ dev: false, appEnv: 'prod', isBeta: false })).toBe(false);
    expect(isStageConsoleEnabled({ dev: false, appEnv: undefined, isBeta: false })).toBe(false);
    expect(isStageConsoleEnabled({})).toBe(false);
  });

  it('reads the runtime environment (jest setup is a dev flavour)', () => {
    const env = readStageConsoleEnvironment();
    expect(typeof env.dev).toBe('boolean');
    expect(isStageConsoleEnabled(env)).toBe(true);
  });

  it('injects nothing when disabled and the full shell when enabled', () => {
    expect(buildStageConsoleScript(false)).toBe('');
    const script = buildStageConsoleScript(true);
    expect(script).toContain(STAGE_CONSOLE_MARKER);
    expect(script).toContain('ReactNativeWebView');
    expect(script).toContain('unhandledrejection');
    expect(script.endsWith(';true;')).toBe(true);
  });
});

describe('stage console frames', () => {
  const frame = (level: string, message: string) =>
    `${STAGE_CONSOLE_MARKER}${JSON.stringify({ level, message })}`;

  afterEach(() => {
    setStageConsoleEnabledForTests(null);
    delete (NativeModules as Record<string, unknown>).StageConsole;
  });

  it('parses marker frames and ignores everything else', () => {
    expect(parseStageConsoleFrame('{"v":1,"type":"stage/ready"}')).toBeNull();
    expect(parseStageConsoleFrame(null)).toBeNull();
    expect(parseStageConsoleFrame(frame('warn', 'hello'))).toEqual({
      level: 'warn',
      message: 'hello',
    });
    expect(parseStageConsoleFrame(frame('verbose', 'm'))).toEqual({
      level: 'log',
      message: 'm',
    });
    expect(parseStageConsoleFrame(`${STAGE_CONSOLE_MARKER}not-json`)).toEqual({
      level: 'log',
      message: 'not-json',
    });
  });

  it('forwards to NativeModules.StageConsole when enabled', () => {
    const log = jest.fn();
    (NativeModules as Record<string, unknown>).StageConsole = { log };
    expect(forwardStageConsoleFrame(frame('error', 'boom'), true)).toBe(true);
    expect(log).toHaveBeenCalledWith('error', 'boom');
  });

  it('does nothing (and still swallows the frame) when disabled', () => {
    const log = jest.fn();
    (NativeModules as Record<string, unknown>).StageConsole = { log };
    expect(forwardStageConsoleFrame(frame('error', 'boom'), false)).toBe(true);
    expect(log).not.toHaveBeenCalled();
    // Non-marker frames are never treated as console frames.
    expect(forwardStageConsoleFrame('{"v":1,"type":"stage/ready"}', false)).toBe(false);
  });

  it('logStageConsole uses the native module when available', () => {
    const log = jest.fn();
    (NativeModules as Record<string, unknown>).StageConsole = { log };
    setStageConsoleEnabledForTests(true);
    logStageConsole('info', 'hello');
    expect(log).toHaveBeenCalledWith('info', 'hello');
  });
});
