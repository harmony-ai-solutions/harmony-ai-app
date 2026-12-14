import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { CharacterProfileCard } from '../../characters/CharacterProfileCard';
import { CharacterListRow } from '../CharacterListRow';
import { CharacterPortrait } from '../CharacterPortrait';
import { CharacterTagChips } from '../CharacterTagChips';

const THEME = {
  colors: {
    accent: {
      primary: '#b84fd0',
      secondary: '#4a5fcf',
      primaryHover: '#cf6be5',
      secondaryHover: '#6b7de8',
    },
    background: { base: '#0b0f19', surface: '#0f1525', elevated: '#151d30', hover: '#1e2842' },
    border: { default: '#2e2355', focus: '#b84fd0', hover: '#3e2a6b', accent: '#b84fd0' },
    text: { primary: '#f0edf6', secondary: '#d2cde3', muted: '#9692b0', disabled: '#6b6780' },
    status: { error: '#ef5350', success: '#4caf82', warning: '#f0a23b', info: '#4d9bf0' },
    gradients: { primary: '', secondary: '', surface: '' },
    glass: {
      cardOpacity: 0.48,
      glowOpacity: 0.25,
      glowRadius: 24,
      borderGradientStart: 'rgba(255,255,255,0.45)',
      borderGradientEnd: 'rgba(184,79,208,0.30)',
    },
    typography: { headerOpacity: 1, subtextOpacity: 0.7, captionOpacity: 0.5 },
  },
} as any;

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({ theme: THEME }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: any) => {
      switch (key) {
        case 'byCreator':
          return `by ${opts.creator}`;
        case 'cardTaglineA11y':
          return `${opts.name} tagline`;
        case 'portraitPlaceholderA11y':
          return `Portrait placeholder for ${opts.name}`;
        case 'filterByTag':
          return 'Filter by tag';
        default:
          return key;
      }
    },
  }),
}));

jest.mock('../../../utils/haptics', () => ({
  hapticLightPress: jest.fn(),
}));

const PROFILE = {
  id: 'p1',
  name: 'Draconia Malfoy',
  description:
    "Draconia Malfoy is Lucius and Narcissa Malfoy's only child, born 5 June 1980 and raised at Malfoy Manor in Wiltshire. She grew up wealthy.",
  personality: '',
  voice_characteristics: '',
  base_prompt: '',
  scenario: '',
  typing_speed_wpm: 0,
  audio_response_chance_percent: 0,
  vision_config_id: null,
  lifecycle_config: '{}',
  creator: 'Aria',
  character_version: '1',
  tags: JSON.stringify([
    'Enemies to Lovers',
    'Female Draco',
    'Harry Potter',
    'Hogwarts',
    'Rivalry',
    'Slytherin',
  ]),
  created_at: new Date(),
  updated_at: new Date(),
  deleted_at: null,
} as any;

describe('CharacterProfileCard (collectible mini)', () => {
  it('keeps its testIDs, renders the name plate, derived tagline, chips and creator', async () => {
    const onPress = jest.fn();
    const utils = await render(
      <CharacterProfileCard
        profile={PROFILE}
        imageUri={null}
        onPress={onPress}
        onLongPress={jest.fn()}
        onChatPress={jest.fn()}
        onCreatorPress={jest.fn()}
      />,
    );

    expect(utils.getByTestId('character-profile-card')).toBeTruthy();
    expect(utils.getByTestId('character-card-name').props.children).toBe(
      'Draconia Malfoy',
    );
    // Leading "{Name} is " stripped from the first sentence.
    expect(utils.getByTestId('character-card-tagline').props.children).toBe(
      "Lucius and Narcissa Malfoy's only child, born 5 June 1980 and raised at Malfoy Manor in Wiltshire.",
    );
    // Squared compact chips: max 2 visible + "+4" overflow.
    expect(utils.getByTestId('character-card-chip-0')).toBeTruthy();
    expect(utils.getByTestId('character-card-chip-1')).toBeTruthy();
    expect(utils.queryByTestId('character-card-chip-2')).toBeNull();
    expect(utils.getByTestId('character-card-chip-more').props.children).toBeTruthy();
    // No portrait → monogram placeholder initials.
    expect(utils.getByText('DM')).toBeTruthy();
    expect(utils.getByTestId('creator-attribution-p1')).toBeTruthy();
  });

  it('routes chat, favorite and creator taps to their handlers', async () => {
    const onPress = jest.fn();
    const onChatPress = jest.fn();
    const onFavoriteToggle = jest.fn();
    const onCreatorPress = jest.fn();
    const utils = await render(
      <CharacterProfileCard
        profile={PROFILE}
        imageUri="data:image/png;base64,AAAA"
        isFavorite={false}
        priceSouls={12}
        onPress={onPress}
        onLongPress={jest.fn()}
        onChatPress={onChatPress}
        onFavoriteToggle={onFavoriteToggle}
        onCreatorPress={onCreatorPress}
      />,
    );

    await fireEvent.press(utils.getByTestId('character-chat-button'));
    expect(onChatPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();

    const fav = utils.getByTestId('character-favorite-button');
    expect(fav.props.accessibilityLabel).toBe(
      'Add Draconia Malfoy to favorites',
    );
    await fireEvent.press(fav);
    expect(onFavoriteToggle).toHaveBeenCalledTimes(1);

    await fireEvent.press(utils.getByTestId('creator-attribution-p1'));
    expect(onCreatorPress).toHaveBeenCalledWith('Aria');

    await fireEvent.press(utils.getByTestId('character-profile-card'));
    expect(onPress).toHaveBeenCalledTimes(1);
    // Price pill for marketplace listings.
    expect(utils.getByText('12')).toBeTruthy();
  });

  it('hides the tagline when the description is empty', async () => {
    const utils = await render(
      <CharacterProfileCard
        profile={{ ...PROFILE, description: '' }}
        imageUri={null}
        onPress={jest.fn()}
        onLongPress={jest.fn()}
        onChatPress={jest.fn()}
      />,
    );
    expect(utils.queryByTestId('character-card-tagline')).toBeNull();
    expect(utils.getByTestId('character-card-name')).toBeTruthy();
  });
});

describe('CharacterListRow (ticket row)', () => {
  it('renders name, derived tagline, max 2 chips + overflow and a chat circle', async () => {
    const onPress = jest.fn();
    const onChatPress = jest.fn();
    const utils = await render(
      <CharacterListRow
        profile={PROFILE}
        imageUri={null}
        onPress={onPress}
        onChatPress={onChatPress}
      />,
    );

    expect(utils.getByTestId('character-list-row')).toBeTruthy();
    expect(utils.getByText('Draconia Malfoy')).toBeTruthy();
    expect(utils.getByTestId('character-list-row-tagline').props.children).toBe(
      "Lucius and Narcissa Malfoy's only child, born 5 June 1980 and raised at Malfoy Manor in Wiltshire.",
    );
    expect(utils.getByTestId('character-list-row-chip-0')).toBeTruthy();
    expect(utils.getByTestId('character-list-row-chip-1')).toBeTruthy();
    expect(utils.getByTestId('character-list-row-chip-more')).toBeTruthy();

    await fireEvent.press(utils.getByTestId('character-list-row-chat-button'));
    expect(onChatPress).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();

    await fireEvent.press(utils.getByTestId('character-list-row'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('CharacterPortrait', () => {
  it('renders the same box with a monogram placeholder when no uri is given', async () => {
    const utils = await render(
      <CharacterPortrait name="Claire" testID="portrait" />,
    );
    const box = utils.getByTestId('portrait');
    expect(box.props.accessibilityLabel).toBe('Portrait placeholder for Claire');
    expect(utils.getByText('CL')).toBeTruthy();
  });

  it('renders an image with a "Portrait of" label when a uri is given', async () => {
    const utils = await render(
      <CharacterPortrait
        name="Claire"
        uri="data:image/png;base64,AAAA"
        testID="portrait"
      />,
    );
    expect(utils.getByTestId('portrait').props.accessibilityLabel).toBe(
      'Portrait of Claire',
    );
  });
});

describe('CharacterTagChips', () => {
  it('caps visible tags and appends +N', async () => {
    const utils = await render(
      <CharacterTagChips
        tags={['One', 'Two', 'Three', 'Four']}
        variant="label"
        max={2}
      />,
    );
    expect(utils.getByText('One')).toBeTruthy();
    expect(utils.getByText('Two')).toBeTruthy();
    expect(utils.queryByText('Three')).toBeNull();
    expect(utils.getByText('+2')).toBeTruthy();
  });

  it('makes chips pressable when onTagPress is given', async () => {
    const onTagPress = jest.fn();
    const utils = await render(
      <CharacterTagChips
        tags={['One', 'Two']}
        variant="pill"
        onTagPress={onTagPress}
      />,
    );
    await fireEvent.press(utils.getByTestId('tag-chip-1'));
    expect(onTagPress).toHaveBeenCalledWith('Two');
  });

  it('renders nothing for an empty tag list', async () => {
    const utils = await render(<CharacterTagChips tags={[]} />);
    expect(utils.toJSON()).toBeNull();
  });
});
