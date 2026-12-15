/**
 * BondCard — the State sheet's Bond card (phases 8-5 / 8-6).
 *
 * Pins the contract the engine projection feeds:
 *   - effective trust/affection when `effective_baselines` is present, and the
 *     raw-meter fallback (visible provenance) when an older engine omits it;
 *   - the recomputed tier badge can step down (a `trusted` badge with low
 *     effective values stays `trusted`, never promoted by stale raw baselines);
 *   - `familiar` and `close` are labelled as never falling, the higher tiers
 *     carry the "can step down" note;
 *   - the permanent unlock gallery lists names/descriptions and the plain
 *     never-re-lock sentence;
 *   - wrapping text carries no `numberOfLines` (200 % font scale friendly).
 */

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { BondRelationship } from '../../../services/avatar/avatarBond';
import { getEntityRelationship } from '../../../services/avatar/avatarService';
import { listLibrary } from '../../../services/avatar/avatarClient';
import { BondCard } from '../BondCard';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (!options) return key;
      if (key === 'bond.unlocksTitle') return `${key}:${String(options.count)}`;
      if (key === 'bond.error') return `${key}:${String(options.message)}`;
      if (key === 'bond.meterValue') {
        return `${String(options.value)}/${String(options.max)}`;
      }
      return key;
    },
  }),
}));

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#b84fd0', secondary: '#4a5fcf' },
        background: { base: '#0b0f19', surface: '#0f1525', elevated: '#151d30' },
        border: { default: '#2a3350' },
        text: { primary: '#f0edf6', secondary: '#c9c5da', muted: '#9692b0' },
        status: { error: '#ef4444', success: '#22c55e', warning: '#f59e0b' },
      },
    },
  }),
}));

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

jest.mock('../../themed/ThemedText', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    ThemedText: ({ children, style, ...props }: Record<string, unknown>) =>
      React.createElement(Text, { style, ...props }, children as never),
  };
});

jest.mock('../../avatar/AvatarThumb', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    AvatarThumb: (props: Record<string, unknown>) =>
      React.createElement(View, props),
  };
});

jest.mock('../../../services/avatar/avatarService', () => ({
  getEntityRelationship: jest.fn(),
}));

jest.mock('../../../services/avatar/avatarClient', () => ({
  listLibrary: jest.fn(),
}));

const mockGetRelationship = getEntityRelationship as jest.Mock;
const mockListLibrary = listLibrary as jest.Mock;

const baseRelationship = (
  overrides: Partial<BondRelationship> = {},
): BondRelationship => ({
  entityId: 'char-1',
  partnerId: 'user-1',
  hasHistory: true,
  unlocks: ['avli-2'],
  tierBadge: 'trusted',
  meters: {
    interactionsCount: 25,
    voiceMinutes: 12.5,
    activeDays: 4,
    messagesCount: 120,
    trust: 2.75,
    affection: 3.5,
    missing: 1.25,
    missingElapsedDays: 0.5,
  },
  achievements: { appearanceUnlocks: ['avli-2'], milestones: [] },
  effectiveBaselines: { trust: 2.75, affection: 3.5 },
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockListLibrary.mockResolvedValue([
    {
      id: 'avli-2',
      name: 'Moon Gown',
      description: 'Silver silk, moonlit hem',
      variant: 'sheet',
      thumbAssetId: null,
      posterAssetId: null,
    },
  ]);
});

describe('BondCard', () => {
  it('shows effective trust/affection when effective_baselines is present', async () => {
    mockGetRelationship.mockResolvedValue(baseRelationship());

    const screen = await render(
      <BondCard entityId="char-1" partnerEntityId="user-1" />,
    );

    expect(await screen.findByTestId('bond-card')).toBeTruthy();
    expect(screen.getByTestId('bond-axes-effective')).toBeTruthy();
    expect(screen.queryByTestId('bond-axes-raw')).toBeNull();
    expect(screen.getByTestId('bond-trust-value').props.children).toBe('2.75/5.0');
    expect(screen.getByTestId('bond-affection-value').props.children).toBe(
      '3.50/5.0',
    );
    expect(screen.getByTestId('bond-stat-messages-value').props.children).toBe(
      '120',
    );
    expect(screen.getByTestId('bond-stat-voice-value').props.children).toBe(
      '12.5',
    );
  });

  it('falls back to the served raw meters when effective_baselines is absent', async () => {
    const raw = baseRelationship({
      meters: {
        ...baseRelationship().meters,
        trust: 4.1,
        affection: 0.4,
      },
    });
    delete raw.effectiveBaselines;
    mockGetRelationship.mockResolvedValue(raw);

    const screen = await render(
      <BondCard entityId="char-1" partnerEntityId="user-1" />,
    );

    expect(await screen.findByTestId('bond-axes-raw')).toBeTruthy();
    expect(screen.queryByTestId('bond-axes-effective')).toBeNull();
    expect(screen.getByTestId('bond-trust-value').props.children).toBe('4.10/5.0');
    expect(screen.getByTestId('bond-affection-value').props.children).toBe(
      '0.40/5.0',
    );
  });

  it('renders the recomputed tier badge (a tier that can step down)', async () => {
    mockGetRelationship.mockResolvedValue(
      baseRelationship({
        tierBadge: 'trusted',
        effectiveBaselines: { trust: 0.2, affection: 0.1 },
      }),
    );

    const screen = await render(
      <BondCard entityId="char-1" partnerEntityId="user-1" />,
    );

    const badge = await screen.findByTestId('bond-tier-badge');
    expect(badge.props.children.props.children).toBe('bond.tiers.trusted');
    expect(screen.getByTestId('bond-tier-note').props.children).toBe(
      'bond.tierCanFall',
    );
    // The full ladder is shown; familiar/close are the never-falling tiers.
    expect(screen.getByTestId('bond-tier-never-falls-familiar')).toBeTruthy();
    expect(screen.getByTestId('bond-tier-never-falls-close')).toBeTruthy();
    expect(screen.queryByTestId('bond-tier-never-falls-trusted')).toBeNull();
  });

  it('labels a familiar/close badge with the never-falls note', async () => {
    mockGetRelationship.mockResolvedValue(
      baseRelationship({ tierBadge: 'familiar' }),
    );

    const screen = await render(
      <BondCard entityId="char-1" partnerEntityId="user-1" />,
    );

    expect(await screen.findByTestId('bond-tier-badge')).toBeTruthy();
    expect(screen.getByTestId('bond-tier-note').props.children).toBe(
      'bond.tierNeverFalls',
    );
  });

  it('shows the no-tier state when tier_badge is empty', async () => {
    mockGetRelationship.mockResolvedValue(
      baseRelationship({ tierBadge: '', unlocks: [], hasHistory: false }),
    );

    const screen = await render(
      <BondCard entityId="char-1" partnerEntityId="user-1" />,
    );

    expect(await screen.findByTestId('bond-tier-badge-none')).toBeTruthy();
    expect(screen.getByTestId('bond-tier-note').props.children).toBe(
      'bond.tierNone',
    );
    expect(screen.getByTestId('bond-no-history')).toBeTruthy();
    expect(screen.getByTestId('bond-unlocks-empty')).toBeTruthy();
    // The permanent-unlock promise stays visible even when nothing is unlocked.
    expect(screen.getByTestId('bond-never-relock')).toBeTruthy();
  });

  it('renders the permanent unlock gallery with names, descriptions and never-relock copy', async () => {
    mockGetRelationship.mockResolvedValue(
      baseRelationship({ unlocks: ['avli-2', 'avli-missing'] }),
    );

    const screen = await render(
      <BondCard entityId="char-1" partnerEntityId="user-1" />,
    );

    const tile = await screen.findByTestId('bond-unlock-avli-2');
    expect(tile).toBeTruthy();
    expect(await screen.findByText('Moon Gown')).toBeTruthy();
    const description = screen.getByText('Silver silk, moonlit hem');
    expect(description.props.numberOfLines).toBeUndefined();
    // An unlock id the library no longer lists still renders by id.
    expect(screen.getByTestId('bond-unlock-avli-missing')).toBeTruthy();
    expect(screen.getByTestId('bond-never-relock').props.children).toBe(
      'bond.neverRelock',
    );
    expect(screen.getByText('bond.unlocksTitle:2')).toBeTruthy();
  });

  it('does not fetch for an invalid pair and says so', async () => {
    const screen = await render(
      <BondCard entityId="same" partnerEntityId="same" />,
    );
    expect(screen.getByTestId('bond-unavailable')).toBeTruthy();
    expect(mockGetRelationship).not.toHaveBeenCalled();
  });

  it('shows an error with retry when the read fails', async () => {
    mockGetRelationship.mockRejectedValueOnce(new Error('engine down'));
    mockGetRelationship.mockResolvedValueOnce(baseRelationship());

    const screen = await render(
      <BondCard entityId="char-1" partnerEntityId="user-1" />,
    );

    expect(await screen.findByTestId('bond-error')).toBeTruthy();
    expect(screen.getByText('bond.error:engine down')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('bond-retry'));
    expect(await screen.findByTestId('bond-card')).toBeTruthy();
    expect(mockGetRelationship).toHaveBeenCalledTimes(2);
  });

  it('keeps labels wrapping at 200 % font scale (no numberOfLines)', async () => {
    mockGetRelationship.mockResolvedValue(baseRelationship());

    const screen = await render(
      <BondCard entityId="char-1" partnerEntityId="user-1" />,
    );
    await screen.findByTestId('bond-card');

    for (const id of [
      'bond-tier-note',
      'bond-never-relock',
      'bond-trust-value',
      'bond-affection-value',
    ]) {
      expect(screen.getByTestId(id).props.numberOfLines).toBeUndefined();
    }
  });
});
