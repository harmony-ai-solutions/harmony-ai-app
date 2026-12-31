import {
  isLocalVadProvider,
  resolveEntityVadProvider,
} from '../voiceInput/entityVadProvider';
import {
  getEntityModuleMapping,
  getSTTConfig,
} from '../../database/repositories';

jest.mock('../../database/repositories', () => ({
  getEntityModuleMapping: jest.fn(),
  getSTTConfig: jest.fn(),
}));

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

const mockGetMapping = getEntityModuleMapping as jest.Mock;
const mockGetSTTConfig = getSTTConfig as jest.Mock;

describe('resolveEntityVadProvider', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports local from the entity STT slot config', async () => {
    mockGetMapping.mockResolvedValue({ stt_config_id: 'stt-1' });
    mockGetSTTConfig.mockResolvedValue({ id: 'stt-1', vad_provider: 'local' });

    await expect(resolveEntityVadProvider('char-1')).resolves.toBe('local');
    expect(mockGetMapping).toHaveBeenCalledWith('char-1');
    expect(mockGetSTTConfig).toHaveBeenCalledWith('stt-1');
  });

  it('reports other for another provider, no STT slot, or a missing config', async () => {
    mockGetMapping.mockResolvedValue({ stt_config_id: 'stt-2' });
    mockGetSTTConfig.mockResolvedValue({ id: 'stt-2', vad_provider: 'soulbitscloud' });
    await expect(resolveEntityVadProvider('char-1')).resolves.toBe('other');

    mockGetMapping.mockResolvedValue(null);
    await expect(resolveEntityVadProvider('char-1')).resolves.toBe('other');

    mockGetMapping.mockResolvedValue({ stt_config_id: 'stt-gone' });
    mockGetSTTConfig.mockResolvedValue(null);
    await expect(resolveEntityVadProvider('char-1')).resolves.toBe('other');
  });

  it('reports unknown when the mapping read fails or the id is empty', async () => {
    mockGetMapping.mockRejectedValue(new Error('engine offline'));
    await expect(resolveEntityVadProvider('char-1')).resolves.toBe('unknown');
    await expect(resolveEntityVadProvider('')).resolves.toBe('unknown');
  });

  it('matches the local provider id regardless of case or whitespace', () => {
    expect(isLocalVadProvider({ vad_provider: 'local' })).toBe(true);
    expect(isLocalVadProvider({ vad_provider: ' Local ' })).toBe(true);
    expect(isLocalVadProvider({ vad_provider: 'soulvoice' })).toBe(false);
    expect(isLocalVadProvider(null)).toBe(false);
  });
});
