/**
 * AudioPlayer playback notifications (avatar 5-3).
 *
 * The lip-sync tap binds to these events instead of polling the UI: they are
 * the only reliable source of `end` / `error` / audio-focus `pause` when no
 * bubble is mounted (a FlatList unmount while the entity is still speaking).
 *
 * Pinned here:
 *   - `loaded` carries the bytes + the `drivesAvatar` role (only the entity's
 *     TTS may move a mouth; user recordings and config previews must not);
 *   - transport states map onto the lip-sync vocabulary, with the pre-start
 *     transients (`loading`/`ready`/`buffering`) deliberately non-terminal;
 *   - a throwing subscriber cannot break playback;
 *   - `stop()` clears the loaded audio after announcing the end.
 */

import TrackPlayer from 'react-native-track-player';
import RNFS from 'react-native-fs';
import { AudioPlayer, type AudioPlaybackEvent } from '../AudioPlayer';

jest.mock('react-native-track-player', () => ({
  __esModule: true,
  default: {
    setupPlayer: jest.fn().mockResolvedValue(undefined),
    updateOptions: jest.fn().mockResolvedValue(undefined),
    reset: jest.fn().mockResolvedValue(undefined),
    add: jest.fn().mockResolvedValue(undefined),
    play: jest.fn().mockResolvedValue(undefined),
    stop: jest.fn().mockResolvedValue(undefined),
    pause: jest.fn().mockResolvedValue(undefined),
    getProgress: jest.fn().mockResolvedValue({ position: 0, duration: 12, buffered: 0 }),
    addEventListener: jest.fn(),
  },
  State: {
    None: 'none',
    Ready: 'ready',
    Playing: 'playing',
    Paused: 'paused',
    Stopped: 'stopped',
    Buffering: 'buffering',
    Loading: 'loading',
    Ended: 'ended',
    Error: 'error',
  },
  Capability: { Play: 'play', Pause: 'pause', Stop: 'stop' },
}));

jest.mock('react-native-fs', () => ({
  __esModule: true,
  default: {
    CachesDirectoryPath: '/mock/caches',
    exists: jest.fn().mockResolvedValue(true),
    mkdir: jest.fn().mockResolvedValue(undefined),
    writeFile: jest.fn().mockResolvedValue(undefined),
    readDir: jest.fn().mockResolvedValue([]),
    unlink: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

const mockTrackPlayer = TrackPlayer as unknown as Record<string, jest.Mock>;
const WAV_BASE64 = 'UklGRiQAAABXQVZF';

/** The handlers AudioPlayer registered on RNTP, keyed by wire event name. */
function playerHandlers(): Map<string, (payload: any) => void> {
  const handlers = new Map<string, (payload: any) => void>();
  for (const call of mockTrackPlayer.addEventListener.mock.calls) {
    handlers.set(call[0], call[1]);
  }
  return handlers;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockTrackPlayer.setupPlayer.mockResolvedValue(undefined);
  mockTrackPlayer.reset.mockResolvedValue(undefined);
  mockTrackPlayer.add.mockResolvedValue(undefined);
  mockTrackPlayer.play.mockResolvedValue(undefined);
  mockTrackPlayer.getProgress.mockResolvedValue({ position: 0, duration: 12, buffered: 0 });
  (RNFS as any).exists.mockResolvedValue(true);
});

describe('AudioPlayer playback notifications', () => {
  it('emits loaded with the bytes and the driving role, then playing on resume', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));

    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-1',
      drivesAvatar: true,
    });
    await player.resume();

    expect(events[0]).toMatchObject({
      kind: 'loaded',
      playing: false,
      reason: 'loaded',
      messageId: 'm1',
      entityId: 'ent-1',
      drivesAvatar: true,
      base64: WAV_BASE64,
      mimeType: 'audio/wav',
    });
    expect(events[1]).toMatchObject({
      kind: 'state',
      playing: true,
      reason: 'playing',
      messageId: 'm1',
      entityId: 'ent-1',
      drivesAvatar: true,
    });
    expect(player.getLoadedAudio()).toEqual({
      base64: WAV_BASE64,
      mimeType: 'audio/wav',
      entityId: 'ent-1',
      drivesAvatar: true,
    });
  });

  it('defaults the role off for previews (playAudio) and user-loaded audio', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));

    await player.loadAudioForMessage('user-note', WAV_BASE64, 'audio/wav');
    expect(events[0]).toMatchObject({ drivesAvatar: false, entityId: null });

    await player.playAudio(WAV_BASE64, 'audio/wav');
    expect(events.at(-2)).toMatchObject({
      kind: 'loaded',
      drivesAvatar: false,
      entityId: null,
    });
    // A preview is never primed for a late binder either.
    expect(player.getLoadedAudio()).toBeNull();
  });

  it('maps transport states onto the lip-sync window vocabulary', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));
    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-1',
      drivesAvatar: true,
    });
    const handlers = playerHandlers();
    expect([...handlers.keys()]).toEqual([
      'playback-state',
      'playback-error',
      'playback-queue-ended',
    ]);

    const state = handlers.get('playback-state')!;
    state({ state: 'loading' });
    state({ state: 'ready' });
    state({ state: 'buffering' });
    expect(events.filter(event => event.kind === 'state').length).toBe(0);

    state({ state: 'playing' });
    state({ state: 'paused' }); // audio-focus interruption / user pause
    state({ state: 'ended' });
    state({ state: 'none' });
    state({ state: 'error' });

    expect(events.filter(event => event.kind === 'state')).toEqual([
      expect.objectContaining({ playing: true, reason: 'playing' }),
      expect.objectContaining({ playing: false, reason: 'paused' }),
      expect.objectContaining({ playing: false, reason: 'ended' }),
      expect.objectContaining({ playing: false, reason: 'stopped' }),
      expect.objectContaining({ playing: false, reason: 'error' }),
    ]);
  });

  it('turns player and queue-ended errors into terminal events', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));
    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', { drivesAvatar: true });
    const handlers = playerHandlers();

    handlers.get('playback-error')!({ code: 'x', message: 'decoder' });
    handlers.get('playback-queue-ended')!({ track: 0, position: 1 });

    expect(events.filter(event => event.kind === 'state')).toEqual([
      expect.objectContaining({ reason: 'error', playing: false }),
      expect.objectContaining({ reason: 'ended', playing: false }),
    ]);
  });

  it('never lets a throwing subscriber break playback and unsubscribes cleanly', async () => {
    const player = new AudioPlayer();
    const seen: AudioPlaybackEvent[] = [];
    const unsubscribe = player.subscribePlayback(() => {
      throw new Error('subscriber boom');
    });
    player.subscribePlayback(event => seen.push(event));

    await expect(
      player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav'),
    ).resolves.toBeUndefined();
    expect(seen.length).toBeGreaterThan(0);

    unsubscribe();
    const before = seen.length;
    await player.resume();
    expect(seen.length).toBe(before + 1); // only the surviving subscriber
  });

  it('stop announces the end before clearing the loaded audio', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));
    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-1',
      drivesAvatar: true,
    });

    await player.stop();
    const end = events.at(-1)!;
    expect(end).toMatchObject({
      kind: 'state',
      playing: false,
      reason: 'stopped',
      messageId: 'm1',
      entityId: 'ent-1',
      drivesAvatar: true,
      cause: 'other',
    });
    expect(player.getLoadedAudio()).toBeNull();
    expect(player.getCurrentMessageId()).toBeNull();
  });

  it('refreshes the cached duration after a load for the speaking-window bound', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));
    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', { drivesAvatar: true });
    // Duration is fetched fire-and-forget; drain the microtask queue.
    await Promise.resolve();
    await Promise.resolve();
    expect(mockTrackPlayer.getProgress).toHaveBeenCalled();

    await player.resume();
    expect(events.at(-1)).toMatchObject({ durationSeconds: 12 });
  });

  it('captures the player position before stop at mid-play and at zero', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));
    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-1',
      drivesAvatar: true,
    });
    await player.resume();

    mockTrackPlayer.getProgress.mockResolvedValue({
      position: 1.234,
      duration: 12,
      buffered: 0,
    });
    await player.stop();
    expect(events.at(-1)).toMatchObject({
      kind: 'state',
      playing: false,
      reason: 'stopped',
      messageId: 'm1',
      entityId: 'ent-1',
      drivesAvatar: true,
      positionSeconds: 1.234,
    });

    await player.loadAudioForMessage('m2', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-2',
      drivesAvatar: true,
    });
    await player.resume();
    mockTrackPlayer.getProgress.mockResolvedValue({
      position: 0,
      duration: 12,
      buffered: 0,
    });
    await player.stop();
    expect(events.at(-1)).toMatchObject({
      reason: 'stopped',
      messageId: 'm2',
      positionSeconds: 0,
    });
  });

  it('emits a stopped event for the previous reply when another bubble takes the player', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));

    await player.loadAudioForMessage('reply-a', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-a',
      drivesAvatar: true,
    });
    await player.resume();
    mockTrackPlayer.getProgress.mockResolvedValue({
      position: 2.5,
      duration: 12,
      buffered: 0,
    });

    await player.loadAudioForMessage('reply-b', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-b',
      drivesAvatar: true,
    });

    const stoppedForA = events.find(
      event =>
        event.kind === 'state' &&
        event.reason === 'stopped' &&
        event.messageId === 'reply-a',
    );
    expect(stoppedForA).toMatchObject({
      messageId: 'reply-a',
      entityId: 'ent-a',
      drivesAvatar: true,
      positionSeconds: 2.5,
      cause: 'replaced',
    });
    expect(player.getCurrentMessageId()).toBe('reply-b');
  });

  it('gives a native stopped event during stop the pending cause and emits one stopped', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));
    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-1',
      drivesAvatar: true,
    });
    await player.resume();
    mockTrackPlayer.getProgress.mockResolvedValue({
      position: 2.5,
      duration: 12,
      buffered: 0,
    });
    const handlers = playerHandlers();
    let releaseStop!: () => void;
    mockTrackPlayer.stop.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          releaseStop = resolve;
        }),
    );

    const stopPromise = player.stop('hangup');
    while (mockTrackPlayer.stop.mock.calls.length === 0) {
      await Promise.resolve();
    }
    handlers.get('playback-state')!({ state: 'stopped' });
    releaseStop();
    await stopPromise;

    const stoppedEvents = events.filter(
      event => event.kind === 'state' && event.reason === 'stopped',
    );
    expect(stoppedEvents).toHaveLength(1);
    expect(stoppedEvents[0]).toMatchObject({
      messageId: 'm1',
      entityId: 'ent-1',
      drivesAvatar: true,
      positionSeconds: 2.5,
      cause: 'hangup',
    });
  });

  it('tags stopSessionAudio with the requested cut cause', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));
    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-1',
      drivesAvatar: true,
    });
    await player.resume();

    await player.stopSessionAudio('left');
    expect(events.at(-1)).toMatchObject({
      kind: 'state',
      playing: false,
      reason: 'stopped',
      messageId: 'm1',
      cause: 'left',
    });
  });

  it('pause then stop keeps the paused position for the stopped event', async () => {
    const player = new AudioPlayer();
    const events: AudioPlaybackEvent[] = [];
    player.subscribePlayback(event => events.push(event));
    await player.loadAudioForMessage('m1', WAV_BASE64, 'audio/wav', {
      entityId: 'ent-1',
      drivesAvatar: true,
    });
    await player.resume();
    await player.pause();
    mockTrackPlayer.getProgress.mockResolvedValue({
      position: 1.5,
      duration: 12,
      buffered: 0,
    });
    await player.stop();
    expect(events.at(-1)).toMatchObject({
      reason: 'stopped',
      messageId: 'm1',
      positionSeconds: 1.5,
    });
  });
});
