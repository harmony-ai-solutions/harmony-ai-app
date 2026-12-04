/**
 * navigationRef — the social-tap bridge (phase 09.4, defect D6).
 *
 * These lock the two properties that make the tap reliable:
 *   1. a READY container gets the exact root-stack `navigate()` call, and
 *   2. a NOT-READY container queues the route (no throw) and flushes it once
 *      `isReady()` flips — the cold-start path.
 *
 * The ref is a hand-rolled fake, so no React Navigation runtime is involved.
 */

import type { NavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from '../AppNavigator';
import {
  navigateToSocialRoute,
  flushPendingNavigation,
  setNavigationRef,
  clearNavigationRef,
  hasPendingNavigation,
  __resetNavigationRefForTests,
} from '../navigationRef';

type NavRef = NavigationContainerRef<RootStackParamList>;

interface FakeRef {
  ref: { readonly current: NavRef | null };
  navigate: jest.Mock;
  isReady: jest.Mock;
}

function makeRef(ready: boolean): FakeRef {
  const navigate = jest.fn();
  const isReady = jest.fn(() => ready);
  const current = { navigate, isReady } as unknown as NavRef;
  return { ref: { current }, navigate, isReady };
}

beforeEach(() => {
  __resetNavigationRefForTests();
});

// ── Ready container ───────────────────────────────────────────────────────

describe('navigateToSocialRoute — ready container', () => {
  it('navigates to MarketplaceItemDetail with the listingId param', () => {
    const fake = makeRef(true);
    setNavigationRef(fake.ref);

    const immediate = navigateToSocialRoute({
      name: 'MarketplaceItemDetail',
      params: { listingId: 'listing-42' },
    });

    expect(immediate).toBe(true);
    expect(fake.navigate).toHaveBeenCalledTimes(1);
    expect(fake.navigate).toHaveBeenCalledWith('MarketplaceItemDetail', {
      listingId: 'listing-42',
    });
    expect(hasPendingNavigation()).toBe(false);
  });

  it('navigates to the Notifications root-stack screen by its flat name', () => {
    const fake = makeRef(true);
    setNavigationRef(fake.ref);

    const immediate = navigateToSocialRoute({ name: 'Notifications' });

    expect(immediate).toBe(true);
    // `Notifications` is a ROOT-STACK screen (AppNavigator.tsx:284), NOT a tab —
    // so the flat form is correct and a MainTabs nesting would be wrong.
    expect(fake.navigate).toHaveBeenCalledWith('Notifications');
    expect(fake.navigate).not.toHaveBeenCalledWith(
      'MainTabs',
      expect.anything(),
    );
  });
});

// ── Not-ready container (cold start) ──────────────────────────────────────

describe('navigateToSocialRoute — not-ready container', () => {
  it('queues the route without throwing and without navigating', () => {
    const fake = makeRef(false);
    setNavigationRef(fake.ref);

    let immediate: boolean | undefined;
    expect(() => {
      immediate = navigateToSocialRoute({
        name: 'MarketplaceItemDetail',
        params: { listingId: 'listing-cold' },
      });
    }).not.toThrow();

    expect(immediate).toBe(false);
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(hasPendingNavigation()).toBe(true);
  });

  it('flushes the queued route once the container becomes ready', () => {
    const fake = makeRef(false);
    setNavigationRef(fake.ref);

    navigateToSocialRoute({
      name: 'MarketplaceItemDetail',
      params: { listingId: 'listing-cold' },
    });

    // Nothing lands while not ready — a flush attempt is a harmless no-op.
    flushPendingNavigation();
    expect(fake.navigate).not.toHaveBeenCalled();
    expect(hasPendingNavigation()).toBe(true);

    // Container finishes loading.
    fake.isReady.mockReturnValue(true);
    flushPendingNavigation();

    expect(fake.navigate).toHaveBeenCalledTimes(1);
    expect(fake.navigate).toHaveBeenCalledWith('MarketplaceItemDetail', {
      listingId: 'listing-cold',
    });
    expect(hasPendingNavigation()).toBe(false);
  });

  it('clears the queue after a flush (a second flush is a no-op)', () => {
    const fake = makeRef(false);
    setNavigationRef(fake.ref);

    navigateToSocialRoute({ name: 'Notifications' });
    fake.isReady.mockReturnValue(true);

    flushPendingNavigation();
    flushPendingNavigation();

    expect(fake.navigate).toHaveBeenCalledTimes(1);
  });

  it('flushes the Notifications route to the flat root-stack name', () => {
    const fake = makeRef(false);
    setNavigationRef(fake.ref);

    navigateToSocialRoute({ name: 'Notifications' });
    fake.isReady.mockReturnValue(true);
    flushPendingNavigation();

    expect(fake.navigate).toHaveBeenCalledWith('Notifications');
  });
});

// ── No container at all ───────────────────────────────────────────────────

describe('navigateToSocialRoute — no container attached', () => {
  it('queues instead of throwing (the container may mount later)', () => {
    let immediate: boolean | undefined;
    expect(() => {
      immediate = navigateToSocialRoute({ name: 'Notifications' });
    }).not.toThrow();
    expect(immediate).toBe(false);
    expect(hasPendingNavigation()).toBe(true);
  });

  it('flushes once a ref is attached and ready (late-mount path)', () => {
    navigateToSocialRoute({ name: 'Notifications' });

    const fake = makeRef(true);
    setNavigationRef(fake.ref);
    flushPendingNavigation();

    expect(fake.navigate).toHaveBeenCalledWith('Notifications');
  });

  it('treats a throwing isReady() as not-ready rather than crashing', () => {
    const navigate = jest.fn();
    const isReady = jest.fn(() => {
      throw new Error('container disposed');
    });
    setNavigationRef({
      current: { navigate, isReady } as unknown as NavRef,
    });

    expect(() => navigateToSocialRoute({ name: 'Notifications' })).not.toThrow();
    expect(navigate).not.toHaveBeenCalled();
    expect(hasPendingNavigation()).toBe(true);
  });
});

describe('clearNavigationRef', () => {
  it('drops the ref and any queued route', () => {
    const fake = makeRef(false);
    setNavigationRef(fake.ref);
    navigateToSocialRoute({ name: 'Notifications' });

    clearNavigationRef();

    expect(hasPendingNavigation()).toBe(false);
    fake.isReady.mockReturnValue(true);
    flushPendingNavigation();
    expect(fake.navigate).not.toHaveBeenCalled();
  });
});
