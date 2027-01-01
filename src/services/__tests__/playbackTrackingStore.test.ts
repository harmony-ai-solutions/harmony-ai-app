/**
 * Local playback tracking table (2-2c / 2-5).
 *
 * Pins the marker written on started and kept across a store reload, the
 * tracked-only-for-this-version boundary, and the reported marker.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  PLAYBACK_TRACKING_STORAGE_KEY,
  getPlaybackTrackingEntry,
  hasPlaybackStarted,
  isMessageTracked,
  markMessageTracked,
  markPlaybackReported,
  markPlaybackStarted,
  observeStoredMessages,
  resetPlaybackTrackingForTests,
  wasPlaybackReported,
} from '../playbackTrackingStore';

const storage = new Map<string, string>();

beforeEach(() => {
  jest.clearAllMocks();
  storage.clear();
  (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) =>
    storage.has(key) ? storage.get(key)! : null,
  );
  (AsyncStorage.setItem as jest.Mock).mockImplementation(async (key: string, value: string) => {
    storage.set(key, value);
  });
  (AsyncStorage.removeItem as jest.Mock).mockImplementation(async (key: string) => {
    storage.delete(key);
  });
  resetPlaybackTrackingForTests();
});

describe('playbackTrackingStore', () => {
  it('records the started marker durably and keeps it across a store reload', async () => {
    await markPlaybackStarted('m-started');

    expect(await hasPlaybackStarted('m-started')).toBe(true);
    const raw = storage.get(PLAYBACK_TRACKING_STORAGE_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!).messages['m-started']).toMatchObject({ started: true });

    // Simulate an app restart: drop the in-memory mirror, reload storage.
    resetPlaybackTrackingForTests();
    expect(await hasPlaybackStarted('m-started')).toBe(true);
  });

  it('tracks rows arriving from this version on and never tracks older rows', async () => {
    const oldCreated = new Date(0);
    const newCreated = new Date(Date.now() + 60_000);

    const newlyTracked = await observeStoredMessages([
      { id: 'old-row', created_at: oldCreated },
      { id: 'new-row', created_at: newCreated },
      { id: 'deleted-row', created_at: newCreated, deleted_at: newCreated },
      { id: 'bad-date', created_at: 'not-a-date' },
    ]);

    expect(newlyTracked).toEqual(['new-row']);
    expect(await isMessageTracked('old-row')).toBe(false);
    expect(await isMessageTracked('new-row')).toBe(true);
    expect(await isMessageTracked('deleted-row')).toBe(false);
    expect(await isMessageTracked('bad-date')).toBe(false);

    // Explicit timestamp path enforces the same boundary; live utterances
    // (force) mark a message tracked by arrival.
    expect(await markMessageTracked('old-explicit', { createdAt: oldCreated })).toBe(false);
    expect(await isMessageTracked('old-explicit')).toBe(false);
    expect(
      await markMessageTracked('live-row', { force: true }),
    ).toBe(true);
    expect(await isMessageTracked('live-row')).toBe(true);
  });

  it('marks reported only for tracked messages and persists it', async () => {
    await markMessageTracked('untracked-old', { createdAt: new Date(0) });
    expect(await markPlaybackReported('untracked-old')).toBe(false);
    expect((await getPlaybackTrackingEntry('untracked-old'))?.reported).toBeUndefined();

    await markMessageTracked('m-tracked', { force: true });
    expect(await markPlaybackReported('m-tracked')).toBe(true);
    expect(await wasPlaybackReported('m-tracked')).toBe(true);

    resetPlaybackTrackingForTests();
    expect(await wasPlaybackReported('m-tracked')).toBe(true);
  });
});
