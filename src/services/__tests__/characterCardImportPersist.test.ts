/**
 * CharacterCardImportService.persistMappedCharacterCard — regression cover for
 * O-2 (draconia pilot 1-1 / 2-6).
 *
 * The ENGINE mints the profile id on create, so the mapper's client-side id is
 * dead the moment the create returns. The review-sheet path used to upload the
 * embedded portrait with that stale id, the engine rejected the nested image
 * route, and the user saw "Could not read this character card" with the profile
 * row left portrait-less (and, before the fix, orphaned).
 *
 * These tests pin the single seam both the service and CharactersScreen use:
 *  - the portrait is uploaded under the ENGINE-minted id (never the mapper's),
 *  - a card without an embedded image uploads nothing,
 *  - a failed portrait upload rolls the fresh profile back and rethrows.
 */

import { persistMappedCharacterCard } from '../CharacterCardImportService';
import {
  createCharacterProfile,
  createCharacterImage,
  deleteCharacterProfile,
} from '../../database/repositories';
import { setCharacterCreator } from '../social/SocialService';

jest.mock('../../database/repositories', () => ({
  createCharacterProfile: jest.fn(),
  createCharacterImage: jest.fn(),
  deleteCharacterProfile: jest.fn(),
}));

jest.mock('../social/SocialService', () => ({
  setCharacterCreator: jest.fn(),
}));

const mockCreateProfile = createCharacterProfile as jest.Mock;
const mockCreateImage = createCharacterImage as jest.Mock;
const mockDeleteProfile = deleteCharacterProfile as jest.Mock;
const mockSetCreator = setCharacterCreator as jest.Mock;

/** Minimal mapped-card fixture: mapper's client id is deliberately different
 *  from the engine id so the remap is observable. */
function mappedCard(overrides: { withImage?: boolean } = {}) {
  const { withImage = true } = overrides;
  return {
    profile: { id: 'client-side-profile-id', name: 'Draconia Malfoy' },
    image: withImage
      ? {
          character_profile_id: 'client-side-profile-id',
          image_data: 'AAAA',
          mime_type: 'image/png',
          description: '',
          is_primary: true,
          display_order: 0,
          vl_model_interpretation: '',
          vl_model: '',
          updated_at: new Date(0),
        }
      : null,
  } as any;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateProfile.mockResolvedValue({
    id: 'engine-minted-id',
    name: 'Draconia Malfoy',
  });
  mockCreateImage.mockResolvedValue('image-1');
  mockDeleteProfile.mockResolvedValue(undefined);
});

describe('persistMappedCharacterCard (O-2)', () => {
  it('uploads the embedded portrait under the ENGINE-minted profile id', async () => {
    const result = await persistMappedCharacterCard(mappedCard());

    expect(mockCreateImage).toHaveBeenCalledTimes(1);
    expect(mockCreateImage).toHaveBeenCalledWith(
      expect.objectContaining({
        character_profile_id: 'engine-minted-id',
        image_data: 'AAAA',
        is_primary: true,
      }),
    );
    expect(mockDeleteProfile).not.toHaveBeenCalled();
    expect(result).toEqual({
      profileId: 'engine-minted-id',
      name: 'Draconia Malfoy',
      hadImage: true,
    });
  });

  it('returns the engine id so the editor deep-link never uses the client id', async () => {
    const result = await persistMappedCharacterCard(mappedCard());

    expect(result.profileId).toBe('engine-minted-id');
    expect(result.profileId).not.toBe('client-side-profile-id');
  });

  it('uploads nothing for a JSON card without an embedded image', async () => {
    const result = await persistMappedCharacterCard(
      mappedCard({ withImage: false }),
    );

    expect(mockCreateImage).not.toHaveBeenCalled();
    expect(result).toEqual({
      profileId: 'engine-minted-id',
      name: 'Draconia Malfoy',
      hadImage: false,
    });
  });

  it('records the creator on the engine id and keeps a creator failure non-fatal', async () => {
    mockSetCreator.mockRejectedValueOnce(new Error('social offline'));

    const result = await persistMappedCharacterCard(mappedCard(), {
      creatorUserId: 'cloud-user-1',
      creatorDisplayName: 'Someone',
      creatorAvatarUrl: null,
    });

    expect(mockSetCreator).toHaveBeenCalledWith({
      profileId: 'engine-minted-id',
      userId: 'cloud-user-1',
    });
    expect(mockCreateImage).toHaveBeenCalledWith(
      expect.objectContaining({ character_profile_id: 'engine-minted-id' }),
    );
    expect(result.profileId).toBe('engine-minted-id');
  });

  it('rolls the fresh profile back and rethrows when the portrait upload fails', async () => {
    const uploadError = new Error('image upload rejected');
    mockCreateImage.mockRejectedValueOnce(uploadError);

    await expect(persistMappedCharacterCard(mappedCard())).rejects.toBe(
      uploadError,
    );

    expect(mockDeleteProfile).toHaveBeenCalledWith('engine-minted-id');
  });
});
