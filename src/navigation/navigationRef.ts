/**
 * navigationRef — the ONE module-level bridge between the FCM social tap
 * handler and the navigator (phase 09.4, defect D6).
 *
 * ## Why this module exists
 *
 * `FirebaseMessaging.handleOpened()` resolves a FIXED per-type route and calls
 * `emitSocialOpened` → `onSocialOpened?.(payload, routeForType(payload))`. Until
 * this module existed, `setSocialOpenedHandler` had no call site, so the tap was
 * silently swallowed. `FirebaseMessaging` cannot import the navigator (that
 * would be an import cycle: `App → AppNavigator → screens → … → FirebaseMessaging`),
 * so the navigator is published HERE instead, and both sides meet in a leaf
 * module.
 *
 * ## Dependency-free by design
 *
 * The only imports are TYPE-only (`import type`) and are erased at compile
 * time, so this module pulls nothing into the bundle and cannot create a runtime
 * cycle. `AppNavigator` never imports this module; only boot code (`index.js`)
 * and `App.tsx` do.
 *
 * ## Cold-start taps are queued, never dropped
 *
 * A tap can arrive before `NavigationContainer` has produced its first state
 * (cold start from a quit state). `navigateToSocialRoute` therefore checks
 * `isReady()`: when the container is not ready the route is stored and flushed
 * from `flushPendingNavigation()`, which the navigator's `onReady` calls. It
 * never throws — a missing/not-ready container is an expected early-lifecycle
 * condition, not an error.
 *
 * ## Routes are verified against the real navigator
 *
 * `MarketplaceItemDetail: { listingId }` and `Notifications` are BOTH root-stack
 * screens in `AppNavigator.tsx` (not tabs), so `Notifications` is reached with
 * the flat `navigate('Notifications')` form. The `switch` below is exhaustive
 * over `SocialRoute` and type-checked against `RootStackParamList`, so a route
 * that does not exist fails `tsc` rather than failing silently at runtime.
 */

import type { NavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from './AppNavigator';
import type { SocialRoute } from '../services/push/fcmHandler';

type NavRef = NavigationContainerRef<RootStackParamList>;

/**
 * The minimal shape this module needs. Accepting the ref OBJECT (rather than its
 * `.current` value) is what makes the deferred flush work: `App.tsx` publishes
 * its long-lived `useRef` once, and readiness is re-read at dispatch time.
 */
export interface NavigationRefLike {
  readonly current: NavRef | null;
}

let navRef: NavigationRefLike | null = null;
/** A route that arrived before the container was ready. At most one is kept. */
let pendingRoute: SocialRoute | null = null;

/**
 * Publish the app's navigation container ref. Called once from `App.tsx` with
 * the SAME ref object already handed to `<AppNavigator navigationRef=…>` — this
 * module never creates a second container.
 */
export function setNavigationRef(ref: NavigationRefLike): void {
  navRef = ref;
}

/** Drop the ref and any pending route (teardown / test reset). */
export function clearNavigationRef(): void {
  navRef = null;
  pendingRoute = null;
}

/** True when a container is attached AND has finished its initial state load. */
function isReady(): boolean {
  const current = navRef?.current;
  if (!current) return false;
  try {
    return current.isReady();
  } catch {
    // A container torn down mid-check must be treated as "not ready", never as
    // a crash — the route simply stays queued.
    return false;
  }
}

/**
 * Perform the navigation for a resolved route. Each branch is a real registered
 * root-stack screen (`AppNavigator.tsx`), so the literal names are type-checked.
 */
function dispatchRoute(current: NavRef, route: SocialRoute): void {
  switch (route.name) {
    case 'MarketplaceItemDetail':
      current.navigate('MarketplaceItemDetail', {
        listingId: route.params.listingId,
      });
      return;
    case 'Notifications':
      // `Notifications` is a ROOT-STACK screen (`AppNavigator.tsx:284`), not a
      // tab, so the flat form is the real route — there is no `MainTabs` nesting
      // for it. Navigating to self from the feed is prevented by the caller.
      current.navigate('Notifications');
      return;
  }
}

/**
 * Navigate to a resolved social route, queueing it when the container is not
 * ready yet.
 *
 * @returns `true` when navigation happened immediately, `false` when the route
 *          was queued for `flushPendingNavigation()`.
 */
export function navigateToSocialRoute(route: SocialRoute): boolean {
  const current = navRef?.current;
  if (!current || !isReady()) {
    pendingRoute = route;
    return false;
  }
  dispatchRoute(current, route);
  return true;
}

/**
 * Flush a queued cold-start route once the container is ready. Safe to call at
 * any time; a no-op when nothing is pending or readiness has not arrived. Wired
 * to `<NavigationContainer onReady>`.
 */
export function flushPendingNavigation(): void {
  if (!pendingRoute) return;
  const current = navRef?.current;
  if (!current || !isReady()) return;
  const route = pendingRoute;
  pendingRoute = null;
  dispatchRoute(current, route);
}

/** True while a route is waiting for the navigator to become ready (tests). */
export function hasPendingNavigation(): boolean {
  return pendingRoute !== null;
}

/** Test-only: reset module state between cases. */
export function __resetNavigationRefForTests(): void {
  navRef = null;
  pendingRoute = null;
}
