/**
 * Marketplace kind honesty — the six-kind render matrix BEYOND kind routing.
 *
 * ── Why this file exists ─────────────────────────────────────────────────
 *
 * `ContentAssetScreen.test.tsx` proves the KIND reaches the detail body through
 * the real route. It does not prove what the USER sees on the other surfaces:
 * the library row's chip + badge, the body's empty/missing-field states, and —
 * most importantly — what happens when a kind cannot be resolved at all.
 *
 * That last one is where a real defect lived. `toKind()` and every screen that
 * consumed it answered "I don't know" with `'character_card'`, so an
 * unresolvable library entry rendered the Characters icon and label, an
 * absent listing status rendered as "Active", and a detail screen with no kind
 * claimed to be a character card. These tests pin the HONEST behaviour:
 *
 *   • six kinds render six distinct icons, labels and badges in a library row
 *   • an unresolved kind renders NO family label/icon — never a guessed card
 *   • an absent listing status never claims the listing is live
 *   • the backend mapping never invents a kind (toKind → null)
 *   • a moderation reason outside the vocabulary is never echoed to the user
 *
 * Every assertion here is a RENDER/return-value assertion, not a prop shape.
 * (`render` is ASYNC in this RNTL version — it is awaited everywhere.)
 */

import React from 'react';
import { cleanup, render } from '@testing-library/react-native';

import { LibraryItemRow } from '../LibraryItemRow';
import { ListingManageRow } from '../ListingManageRow';
import {
  MARKETPLACE_LISTING_KINDS,
  contentKindIcon,
  kindToLegacyItemType,
  listingKindLabelKey,
  moderationReasonLabelKey,
  MODERATION_REASON_CODES,
  type MarketplaceListingKind,
} from '../../../utils/marketTypes';

// ── Shared harness ────────────────────────────────────────────────────────

/**
 * A translate double that returns the KEY plus any interpolated values, so a
 * missing key is visible AND the reason-line's `{{reason}}` substitution is
 * observable (real i18next would splice it in; dropping it would hide the
 * difference between "rendered the label" and "rendered nothing").
 */
const t = (key: string, opts?: Record<string, unknown>) =>
  opts ? [key, ...Object.values(opts).map(String)].join(' ') : key;

jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        background: { base: '#0f0f1a', surface: '#151d30', elevated: '#1e1e2e', hover: '#26263a' },
        accent: { primary: '#7c3aed', secondary: '#a78bfa' },
        text: { primary: '#ffffff', secondary: '#cccccc', muted: '#aaaaaa', disabled: '#555555' },
        status: {
          success: '#22c55e',
          warning: '#f59e0b',
          error: '#ef4444',
          info: '#3b82f6',
        },
      },
    },
  }),
}));

jest.mock('../../../utils/colorUtils', () => ({
  hexToRgba: (hex: string) => hex,
}));

// Keep the icon component queryable: render it as a host component carrying
// its `name` prop so the assertions can read WHICH glyph was chosen.
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => React2.createElement(View, { testID: `icon:${name}` }),
  };
});

afterEach(cleanup);

// ── 1. Six-kind library row matrix ────────────────────────────────────────

describe('LibraryItemRow — six-kind render matrix', () => {
  it.each(MARKETPLACE_LISTING_KINDS as readonly MarketplaceListingKind[])(
    '%s: renders its own icon chip (never the generic package glyph)',
    async kind => {
      const view = await render(
        <LibraryItemRow title="A title" kind={kind} acquiredKind="purchase" t={t} />,
      );

      expect(view.getByTestId(`icon:${contentKindIcon(kind)}`)).toBeTruthy();
      // The neutral "unknown" glyph must NOT be what a KNOWN kind renders.
      expect(view.queryByTestId('icon:package-variant-closed')).toBeNull();
      // And the kind label is the six-kind label key, not a legacy one.
      expect(view.getByText(listingKindLabelKey(kind))).toBeTruthy();
    },
  );

  it('renders the right acquisition badge for every acquisition kind', async () => {
    // purchase → the bordered "Purchased" pill
    const purchased = await render(
      <LibraryItemRow title="T" kind="theme" acquiredKind="purchase" t={t} />,
    );
    expect(purchased.getByText('purchaseBadge')).toBeTruthy();

    // own → the bordered "Owned" pill
    const owned = await render(
      <LibraryItemRow title="T" kind="theme" acquiredKind="own" t={t} />,
    );
    expect(owned.getByText('ownedBadge')).toBeTruthy();
  });

  it('renders the green FreeBadge component for a free acquisition', async () => {
    const free = await render(
      <LibraryItemRow title="T" kind="theme" acquiredKind="free" t={t} />,
    );
    // The free branch renders the shared FreeBadge (literal "FREE"), not a
    // "freeBadge" key pill — and never the purchase/owned pills.
    expect(free.queryByText('purchaseBadge')).toBeNull();
    expect(free.queryByText('ownedBadge')).toBeNull();
    expect(free.getByText('FREE')).toBeTruthy();
  });

  it('the legacy persisted "text" value still renders as a text pack', async () => {
    const view = await render(
      <LibraryItemRow
        title="Old row"
        kind={'text' as unknown as MarketplaceListingKind}
        t={t}
      />,
    );
    // Tolerated legacy value → text-pack glyph + label (a REAL equivalence).
    expect(view.getByTestId(`icon:${contentKindIcon('text_pack')}`)).toBeTruthy();
    expect(view.getByText(listingKindLabelKey('text_pack'))).toBeTruthy();
  });

  it('an UNRESOLVED kind renders NO family label and the neutral glyph — never a card', async () => {
    const view = await render(
      <LibraryItemRow title="Mystery" acquiredKind="purchase" t={t} />,
    );

    // No six-kind label leaked onto the row…
    for (const kind of MARKETPLACE_LISTING_KINDS) {
      expect(view.queryByText(listingKindLabelKey(kind))).toBeNull();
    }
    // …and specifically not the character label (the old fallback).
    expect(view.queryByText(listingKindLabelKey('character_card'))).toBeNull();

    // The neutral package glyph is used, and the character heart is not.
    expect(view.getByTestId('icon:package-variant-closed')).toBeTruthy();
    expect(view.queryByTestId(`icon:${contentKindIcon('character_card')}`)).toBeNull();
  });

  it('a missing optional field does not collapse the row into a blank section', async () => {
    // No acquiredLabel at all: the meta line still shows the kind label alone.
    const view = await render(<LibraryItemRow title="Bare" kind="voice_design" t={t} />);
    expect(view.getByText(listingKindLabelKey('voice_design'))).toBeTruthy();
    // The title is always rendered, so the row is never empty.
    expect(view.getByText('Bare')).toBeTruthy();
  });
});

// ── 2. My Listings row — status honesty + kind honesty ────────────────────

describe('ListingManageRow — honest status and kind', () => {
  it('an ABSENT status is never rendered as Active (the fake-live bug)', async () => {
    const view = await render(
      <ListingManageRow
        title="Unmoderated"
        itemType="character"
        priceCoins={0}
        // status deliberately omitted — the wire carried none.
        t={t}
      />,
    );

    // The neutral line is shown…
    expect(view.getByText('statusUnknown')).toBeTruthy();
    // …and the live claim is NOT made anywhere in the row.
    expect(view.queryByText(/statusActive/)).toBeNull();
  });

  it('an explicit active status still renders Active', async () => {
    const view = await render(
      <ListingManageRow
        title="Live"
        itemType="character"
        priceCoins={0}
        status="active"
        t={t}
      />,
    );
    expect(view.getByText(/statusActive/)).toBeTruthy();
  });

  it('an UNRESOLVED kind renders the neutral glyph, never the character icon', async () => {
    const view = await render(
      <ListingManageRow
        title="Who knows"
        itemType={null}
        priceCoins={0}
        status="active"
        t={t}
      />,
    );
    expect(view.getByTestId('icon:package-variant-closed')).toBeTruthy();
    // itemTypeIcon('character') is the account-heart glyph.
    expect(view.queryByTestId('icon:account-heart')).toBeNull();
  });

  it('an UNKNOWN moderation code is never echoed; the neutral fallback is shown', async () => {
    const view = await render(
      <ListingManageRow
        title="Removed thing"
        itemType="character"
        priceCoins={0}
        status="removed"
        removalReason={{ code: 'some_future_code_we_do_not_know', note: 'A note' }}
        t={t}
      />,
    );

    // The raw machine code must never reach the creator's screen.
    expect(view.queryByText(/some_future_code_we_do_not_know/)).toBeNull();
    // The neutral fallback + the moderator note ARE shown.
    expect(view.getByText(/reasonUnavailable/)).toBeTruthy();
    expect(view.getByText('A note')).toBeTruthy();
  });

  it('a known moderation code renders its localized label (not the raw code)', async () => {
    const view = await render(
      <ListingManageRow
        title="Removed thing"
        itemType="character"
        priceCoins={0}
        status="removed"
        removalReason={{ code: 'copyright' }}
        t={t}
      />,
    );
    expect(view.getByText(/reasonCopyright/)).toBeTruthy();
    expect(view.queryByText(/copyright$/)).toBeNull();
  });

  it('a pending listing says it is awaiting review, never that it is live', async () => {
    const view = await render(
      <ListingManageRow
        title="In review"
        itemType="character"
        priceCoins={0}
        status="pending"
        t={t}
      />,
    );
    expect(view.getByText(/reasoningForPending/)).toBeTruthy();
    expect(view.queryByText(/statusActive/)).toBeNull();
  });
});

// ── 3. The seam mapping itself ────────────────────────────────────────────

describe('kindToLegacyItemType — no silent family guess', () => {
  it('maps the six kinds to a legacy surface', () => {
    expect(kindToLegacyItemType('character_card')).toBe('character');
    expect(kindToLegacyItemType('theme')).toBe('theme');
    expect(kindToLegacyItemType('text_pack')).toBe('backstory');
    expect(kindToLegacyItemType('image_pack')).toBe('backstory');
    expect(kindToLegacyItemType('voice_design')).toBe('backstory');
    expect(kindToLegacyItemType('inference_preset')).toBe('backstory');
  });

  it('returns null for an unresolvable / absent kind instead of character', () => {
    expect(kindToLegacyItemType(undefined)).toBeNull();
    expect(kindToLegacyItemType(null)).toBeNull();
    // A wire value from a future taxonomy.
    expect(
      kindToLegacyItemType('holo_deck' as unknown as MarketplaceListingKind),
    ).toBeNull();
  });
});

describe('moderationReasonLabelKey — closed vocabulary', () => {
  it('resolves every known code to a non-null key', () => {
    for (const code of MODERATION_REASON_CODES) {
      expect(moderationReasonLabelKey(code)).not.toBeNull();
    }
  });

  it('returns null for an unrecognised code (so the caller shows neutral copy)', () => {
    expect(moderationReasonLabelKey('never_seen_before')).toBeNull();
    expect(moderationReasonLabelKey('')).toBeNull();
    expect(moderationReasonLabelKey(undefined)).toBeNull();
  });
});
