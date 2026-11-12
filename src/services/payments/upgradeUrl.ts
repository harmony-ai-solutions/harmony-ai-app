/**
 * upgradeUrl — the one place an upgrade/buy destination is resolved (09.2-09,
 * D-ECO-13/14; 09.2-UI-SPEC Surface 5).
 *
 * ── THE RESOLUTION ORDER (do not reorder) ─────────────────────────────────
 *
 *   1. a SERVER-SUPPLIED `upgradeUrl` — from the 402 `quota_exceeded` body
 *      (`CoinShortfallError.upgradeUrl`) or from the wallet payload. The server
 *      is the authority on where this deployment sells things: a self-hosted or
 *      white-label host legitimately differs from the canonical one.
 *   2. ELSE the canonical `https://soulbits.app/upgrade` with
 *      `product={productId}&channel={declaredChannel}` appended.
 *   3. ELSE — no server value AND no product id — there is no URL to build, and
 *      the caller falls back to the in-app Buy Bits surface. Never a dead end,
 *      never a "coming soon" state.
 *
 * ── WHAT THIS MODULE REFUSES TO DO ────────────────────────────────────────
 *
 *  • It never invents a destination. There is no hardcoded fallback domain
 *    besides the canonical one exported below, and the previous placeholder
 *    (a never-implemented path on that same origin) is deleted at its source
 *    in `StubServiceError.ts`.
 *
 *  • It never branches on the URL's SHAPE to choose a billing path. The app
 *    opens the https URL and lets verified App Links / Universal Links route a
 *    store build to the native billing sheet; the CHANNEL DECLARATION (below)
 *    tells the destination which store to bill. Deciding billing from a string
 *    match would be a client-side trust decision the server never agreed to.
 *
 *  • It never blocks or punishes a build for declaring itself unofficial.
 *    D-PAY-15's open-client principle: sideloaders are first-class. A channel
 *    mismatch may feed fraud signals server-side (D-PAY-14) and must never
 *    surface as a blocking state here.
 *
 * ── CHANNEL DECLARATION ───────────────────────────────────────────────────
 *
 * The build declares its own channel. `getAppChannel()` already derives
 * `play | sideload` from `APP_VARIANT`; iOS store builds are `appstore`. The
 * server trusts the declaration (T-09.2-30: spoofing a channel may influence
 * fraud signals and nothing else — it is `accept`ed by design, never a control).
 */

import { Linking, Platform } from 'react-native';
import { createLogger } from '../../utils/logger';
import { getAppChannel } from '../../config/appChannel';
import { isStoreVariant } from '../../config/appVariant';

const log = createLogger('[UpgradeUrl]');

// ── Channel declaration ───────────────────────────────────────────────────

/**
 * The channels the universal upgrade URL understands (09.2-UI-SPEC Surface 1).
 * `web` is what an unrecognized or absent value resolves to server-side.
 */
export type UpgradeChannel = 'play' | 'appstore' | 'sideload' | 'web';

/**
 * The channel THIS build declares.
 *
 * Derived from the build, never from user input and never from a URL. A store
 * variant on iOS is `appstore`; a store variant elsewhere is `play`; a
 * non-store build is `sideload` (the self-built distribution).
 *
 * Synchronous by design — callers read it at call time, mirroring
 * `getAppChannel` / `isStoreVariant` so a test seam can flip it in place.
 */
export function getDeclaredUpgradeChannel(): UpgradeChannel {
  if (!isStoreVariant()) return 'sideload';
  if (Platform.OS === 'ios') return 'appstore';
  return getAppChannel() === 'play' ? 'play' : 'sideload';
}

// ── Canonical URL ─────────────────────────────────────────────────────────

/** The single canonical upgrade origin. The ONLY domain this module may emit. */
export const CANONICAL_UPGRADE_ORIGIN = 'https://soulbits.app';
/** The canonical upgrade path. `?product=…&channel=…` is appended to it. */
export const CANONICAL_UPGRADE_PATH = '/upgrade';

/**
 * Build the canonical universal upgrade URL for a product + channel.
 *
 * The URL is the wire (D-ECO-14): one link serves a store build (which App
 * Links route to the native sheet), a sideload build (which resolves it in-app
 * or to the hosted checkout), and a plain browser (which renders the portal
 * `/upgrade` page).
 *
 * @param productId  A catalog product id. Opaque string, never parsed.
 * @param channel    Defaults to this build's declaration.
 */
export function buildCanonicalUpgradeUrl(
  productId: string,
  channel: UpgradeChannel = getDeclaredUpgradeChannel(),
): string {
  const params = [
    `product=${encodeURIComponent(productId)}`,
    `channel=${encodeURIComponent(channel)}`,
  ].join('&');
  return `${CANONICAL_UPGRADE_ORIGIN}${CANONICAL_UPGRADE_PATH}?${params}`;
}

// ── Resolution ────────────────────────────────────────────────────────────

/** Where a resolved destination came from — useful for honest diagnostics. */
export type UpgradeUrlSource = 'server' | 'canonical' | 'unresolved';

export interface ResolvedUpgradeUrl {
  /** The URL to open, or `null` when nothing can be resolved. */
  url: string | null;
  source: UpgradeUrlSource;
  /** The channel appended to a canonical URL (absent for a server value). */
  channel?: UpgradeChannel;
}

/** Options for {@link resolveUpgradeUrl}. */
export interface ResolveUpgradeUrlOptions {
  /**
   * The server-supplied destination — from a 402 `quota_exceeded` body or the
   * wallet payload. An EMPTY STRING is the server's explicit "no upgrade
   * action" and is treated as absent, never as a URL.
   */
  serverUrl?: string | null;
  /** The catalog product id. Required to build the canonical fallback. */
  productId?: string | null;
  /** Override the declared channel (tests / an explicit caller). */
  channel?: UpgradeChannel;
}

/** True for an absolute http(s) URL — the only thing we will ever open. */
function isAbsoluteHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value);
}

/**
 * Resolve the destination for an upgrade/buy CTA.
 *
 * Server value first, canonical URL second, `unresolved` last. A server value
 * that is not an absolute http(s) URL is DISCARDED rather than opened — a
 * malformed destination must not become a broken deep link.
 */
export function resolveUpgradeUrl(
  opts: ResolveUpgradeUrlOptions = {},
): ResolvedUpgradeUrl {
  const serverUrl = typeof opts.serverUrl === 'string' ? opts.serverUrl.trim() : '';
  if (serverUrl && isAbsoluteHttpUrl(serverUrl)) {
    // The server is the authority. Do NOT append anything to its URL: it owns
    // its own query contract and a second `?` would corrupt it.
    return { url: serverUrl, source: 'server' };
  }

  const productId = typeof opts.productId === 'string' ? opts.productId.trim() : '';
  if (productId) {
    const channel = opts.channel ?? getDeclaredUpgradeChannel();
    return {
      url: buildCanonicalUpgradeUrl(productId, channel),
      source: 'canonical',
      channel,
    };
  }

  // No server value, no product id: there is nothing truthful to open. The
  // caller routes to the in-app Buy Bits surface instead.
  return { url: null, source: 'unresolved' };
}

/**
 * Resolve and OPEN the destination.
 *
 * Always opens the full https URL — never a `market://` or `itms-apps://`
 * shortcut. On a store build with a verified app link the OS re-enters the app
 * and the native sheet takes over; in a browser the same URL renders the portal
 * page. Opening it this way is what makes one link serve every channel.
 *
 * @returns `true` when the OS accepted the URL. `false` when there was nothing
 *   to open OR the handler rejected it — the caller then falls back to the
 *   in-app Buy Bits surface rather than leaving the user at a dead end.
 */
export async function openUpgradeUrl(
  opts: ResolveUpgradeUrlOptions = {},
): Promise<boolean> {
  const resolved = resolveUpgradeUrl(opts);
  if (!resolved.url) {
    log.debug('no upgrade destination resolvable — caller should open Buy Bits');
    return false;
  }
  try {
    // `canOpenURL` is unreliable for https without an LSApplicationQueriesSchemes
    // entry, so attempt the open directly and treat a rejection as failure.
    await Linking.openURL(resolved.url);
    return true;
  } catch (err) {
    log.warn(`failed to open upgrade URL (${resolved.source})`, err);
    return false;
  }
}

/**
 * The 402 `quota_exceeded` / wallet upgrade destination, resolved.
 *
 * Convenience wrapper for the two wire shapes the app already holds, so a
 * caller never has to remember the precedence rule.
 */
export function resolveQuotaUpgradeUrl(
  quota: { upgradeUrl?: string } | null | undefined,
  productId?: string | null,
): ResolvedUpgradeUrl {
  return resolveUpgradeUrl({ serverUrl: quota?.upgradeUrl, productId });
}

export const upgradeUrl = {
  getDeclaredUpgradeChannel,
  buildCanonicalUpgradeUrl,
  resolveUpgradeUrl,
  openUpgradeUrl,
  resolveQuotaUpgradeUrl,
};

export default upgradeUrl;
