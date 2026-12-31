/**
 * localVadModelService — status cache, download progress/failure, older-engine
 * 404 handling and the remembered prompt choice (local Silero VAD, 1.23.0).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

let mockConnection: any = { adminBaseUrl: 'http://127.0.0.1:1234' };
let mockConnectionListener: ((connection: any) => void) | null = null;
jest.mock('../../engine/EngineService', () => ({
  getEngineConnection: () => mockConnection,
  onEngineConnectionChange: (listener: (connection: any) => void) => {
    mockConnectionListener = listener;
    return () => {
      mockConnectionListener = null;
    };
  },
}));

import {
  LOCAL_VAD_MODEL_PROMPT_CHOICE_KEY,
  downloadLocalVadModel,
  formatLocalVadModelSize,
  getLocalVadModelState,
  getLocalVadPromptChoice,
  refreshLocalVadModelStatus,
  resetLocalVadModelServiceForTests,
  setLocalVadModelClientForTests,
  setLocalVadModelPollIntervalForTests,
  setLocalVadPromptChoice,
  shouldShowLocalVadModelPrompt,
  startLocalVadModelService,
  subscribeLocalVadModel,
  type LocalVadModelState,
} from '../localVadModelService';

const absentDto = {
  status: 'absent',
  version: '6.3',
  size: 1250932,
  sha256: '59892301a48e373121ff29ef512598b4e5ff7ebba1a461e05d490fb3c21b354b',
};
const readyDto = { ...absentDto, status: 'ready' };
const downloadingDto = { ...absentDto, status: 'downloading' };

function notFoundError() {
  return Object.assign(new Error('not found'), { status: 404 });
}

describe('localVadModelService — status cache', () => {
  let getStatus: jest.Mock;
  let download: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    resetLocalVadModelServiceForTests();
    getStatus = jest.fn();
    download = jest.fn();
    setLocalVadModelClientForTests({ getVadModelStatus: getStatus, downloadVadModel: download });
    setLocalVadModelPollIntervalForTests(0);
  });

  it('asks once when started and refreshes on later engine connections', async () => {
    mockConnection = { adminBaseUrl: 'http://127.0.0.1:1234' };
    getStatus.mockResolvedValue(absentDto);

    startLocalVadModelService();
    await Promise.resolve();
    await Promise.resolve();
    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(getLocalVadModelState().status).toBe('absent');

    mockConnection = { adminBaseUrl: 'http://127.0.0.1:4321' };
    mockConnectionListener?.(mockConnection);
    await Promise.resolve();
    await Promise.resolve();
    expect(getStatus).toHaveBeenCalledTimes(2);

    // Idempotent start does not add another listener/probe.
    startLocalVadModelService();
    expect(getStatus).toHaveBeenCalledTimes(2);
  });

  it('caches the state between refreshes and shares concurrent requests', async () => {
    getStatus.mockResolvedValue(absentDto);
    const seen: LocalVadModelState[] = [];
    const unsubscribe = subscribeLocalVadModel((next) => seen.push(next));

    const [a, b] = await Promise.all([
      refreshLocalVadModelStatus(),
      refreshLocalVadModelStatus(),
    ]);
    expect(a.status).toBe('absent');
    expect(b.status).toBe('absent');
    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(getLocalVadModelState().status).toBe('absent');
    expect(getLocalVadModelState().size).toBe(1250932);
    expect(seen.length).toBeGreaterThan(0);

    // Cached read does not hit the engine; an explicit refresh picks up ready.
    expect(getLocalVadModelState().status).toBe('absent');
    getStatus.mockResolvedValue(readyDto);
    const next = await refreshLocalVadModelStatus();
    expect(next.status).toBe('ready');
    expect(getStatus).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('treats a 404 from an older engine as unknown and never prompts for it', async () => {
    getStatus.mockRejectedValue(notFoundError());
    const next = await refreshLocalVadModelStatus();
    expect(next.status).toBe('unknown');
    expect(getLocalVadModelState().status).toBe('unknown');
    expect(shouldShowLocalVadModelPrompt(next, null)).toBe(false);
  });
});

describe('localVadModelService — download', () => {
  let getStatus: jest.Mock;
  let download: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    resetLocalVadModelServiceForTests();
    getStatus = jest.fn();
    download = jest.fn();
    setLocalVadModelClientForTests({ getVadModelStatus: getStatus, downloadVadModel: download });
    setLocalVadModelPollIntervalForTests(0);
  });

  it('shows downloading progress and polls the status until ready', async () => {
    download.mockResolvedValue(downloadingDto);
    getStatus
      .mockResolvedValueOnce(downloadingDto)
      .mockResolvedValueOnce(readyDto);

    const statuses: string[] = [];
    const unsubscribe = subscribeLocalVadModel((next) => statuses.push(next.status));

    const final = await downloadLocalVadModel();
    unsubscribe();

    expect(final.status).toBe('ready');
    expect(getLocalVadModelState().status).toBe('ready');
    expect(download).toHaveBeenCalledTimes(1);
    expect(getStatus).toHaveBeenCalledTimes(2);
    expect(statuses).toContain('downloading');
    expect(statuses[statuses.length - 1]).toBe('ready');
  });

  it('asks the status after a download that already reports ready', async () => {
    download.mockResolvedValue(readyDto);
    getStatus.mockResolvedValue(readyDto);
    const final = await downloadLocalVadModel();
    expect(final.status).toBe('ready');
    expect(download).toHaveBeenCalledTimes(1);
    expect(getStatus).toHaveBeenCalledTimes(1);
  });

  it('explains a failed download with its engine error and allows retry', async () => {
    download.mockResolvedValue({ ...absentDto, status: 'failed', error: 'hash mismatch' });
    getStatus.mockResolvedValue({ ...absentDto, status: 'failed', error: 'hash mismatch' });
    const final = await downloadLocalVadModel();
    expect(final.status).toBe('failed');
    expect(final.error).toBe('hash mismatch');
    expect(shouldShowLocalVadModelPrompt(final, 'accepted')).toBe(true);

    // Retry asks the download endpoint again.
    download.mockResolvedValue(downloadingDto);
    getStatus.mockResolvedValue(readyDto);
    const retried = await downloadLocalVadModel();
    expect(retried.status).toBe('ready');
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('captures a rejected download request as failed with the error message', async () => {
    download.mockRejectedValue(new Error('network down'));
    const final = await downloadLocalVadModel();
    expect(final.status).toBe('failed');
    expect(final.error).toContain('network down');
  });

  it('treats a 404 on download as unknown (older engine, no prompt loop)', async () => {
    download.mockRejectedValue(notFoundError());
    const final = await downloadLocalVadModel();
    expect(final.status).toBe('unknown');
    expect(shouldShowLocalVadModelPrompt(final, null)).toBe(false);
  });
});

describe('localVadModelService — prompt choice and helpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetLocalVadModelServiceForTests();
  });

  it('remembers the user choice across service resets (AsyncStorage)', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    expect(await getLocalVadPromptChoice()).toBeNull();

    await setLocalVadPromptChoice('dismissed');
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      LOCAL_VAD_MODEL_PROMPT_CHOICE_KEY,
      'dismissed',
    );
    expect(await getLocalVadPromptChoice()).toBe('dismissed');
    expect(shouldShowLocalVadModelPrompt(
      { status: 'absent', version: null, size: null, sha256: null, error: null },
      'dismissed',
    )).toBe(false);

    // A fresh service reads the persisted value back.
    resetLocalVadModelServiceForTests();
    (AsyncStorage.getItem as jest.Mock).mockResolvedValue('accepted');
    expect(await getLocalVadPromptChoice()).toBe('accepted');
    expect(shouldShowLocalVadModelPrompt(
      { status: 'absent', version: null, size: null, sha256: null, error: null },
      'accepted',
    )).toBe(false);
    // A failure still offers the retry unless the user declined.
    expect(shouldShowLocalVadModelPrompt(
      { status: 'failed', version: null, size: null, sha256: null, error: 'x' },
      'accepted',
    )).toBe(true);
    expect(shouldShowLocalVadModelPrompt(
      { status: 'failed', version: null, size: null, sha256: null, error: 'x' },
      'dismissed',
    )).toBe(false);
  });

  it('formats the model size as about 1.3 MB', () => {
    expect(formatLocalVadModelSize(1250932)).toBe('1.3 MB');
    expect(formatLocalVadModelSize(null)).toBe('1.3 MB');
  });
});
