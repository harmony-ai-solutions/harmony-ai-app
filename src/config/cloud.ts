/**
 * Cloud Environment Configuration
 *
 * Single source of truth for cloud-host endpoints, OAuth identifiers, and
 * auth-service URLs.  Build-flavor injection (Phase 8-1) sets IS_BETA,
 * GOOGLE_WEB_CLIENT_ID, and APPLE_SERVICES_ID via native BuildConfig /
 * xcconfig, surfaced to JS by react-native-config.
 *
 * Type pinning contract (resolves 5-1 review concern):
 *   IS_BETA is declared as `string | boolean` to handle the Android/iOS
 *   asymmetry — Android's buildConfigField "boolean" produces a JS boolean
 *   at runtime; iOS xcconfig produces a string.  The `=== true` comparison
 *   below handles both forms because React Native's bridge coerces iOS
 *   boolean Info.plist keys to strings for xcconfig values.
 *   Phase 8-1c (iOS xcconfig) must ensure the Info.plist IS_BETA key is
 *   typed Boolean so react-native-config surfaces a JS boolean, or the
 *   expression must be updated to `Config?.IS_BETA === true || Config?.IS_BETA === 'true'`.
 *   For now the `=== true` arm fires on Android (real boolean) and is
 *   a no-op on iOS until 8-1c resolves the type story.
 *
 * Local backend override:
 *   Set USE_LOCAL_BACKEND = true to route all cloud traffic to a local
 *   soulbits-cloud-backend docker-compose stack for end-to-end debugging.
 *   See the "Local backend override" section below.
 */

import Config from 'react-native-config';
import { Platform } from 'react-native';

// ── Local backend override ─────────────────────────────────────────────
// Flip to true in __DEV__ to route all cloud traffic to a local
// soulbits-cloud-backend docker-compose stack instead of the beta cloud.
// Only effective in __DEV__ builds — production always uses cloud hosts.
//
// Prerequisites:
//   cd soulbits-cloud-backend
//   docker compose --profile services up
//   docker compose ps   # wait for all services to report "healthy"
//
// The Android emulator reaches the host machine's localhost via 10.0.2.2
// (QEMU loopback alias).  iOS Simulator uses localhost directly.
//
// Service ports (matching soulbits-cloud-backend/docker-compose.yml):
//   auth-service       :8083   /v1/auth/*
//   session-broker     :8080   /v1/session/*
//   conduct-proxy      :8085   /ws/sync, /ws/worker  (WebSocket)
//   inference-gateway  :8082   /v1/inference/*
const USE_LOCAL_BACKEND = false;

const LOCAL_HOST = Platform.OS === 'android' ? '10.0.2.2' : 'localhost';
const LOCAL_PORTS = {
  auth: 8083,
  sessionBroker: 8080,
  conductProxy: 8085,
  inference: 8082,
  syncRelay: 8093,
};

// ── Flavour detection ──────────────────────────────────────────────────
// __DEV__ fallback so local Metro (no native flavour) resolves to beta.*.
// IS_BETA is pinned to a real boolean — never a string ambiguity.
const IS_BETA: boolean = __DEV__
  ? true
  : (Config?.IS_BETA === true || Config?.IS_BETA === 'true');

/**
 * Active build environment ('dev' | 'prod').
 *
 * Injected per-flavour by scripts/oauth-secrets.cjs:
 *   - iOS/Metro → APP_ENV written into the generated .env
 *   - Android   → APP_ENV written into gradle-secrets.<flavor>.properties
 * Falls back to 'dev' (__DEV__) so local Metro resolves to the dev flavour
 * even when the native build hasn't regenerated config yet.
 */
const APP_ENV: string = Config?.APP_ENV || (__DEV__ ? 'dev' : 'prod');

// OAuth identifiers are injected at build time from the gitignored GCP
// client_secret_*.json files (see scripts/oauth-secrets.cjs) — never
// hardcoded in this repo.
const GOOGLE_WEB_CLIENT_ID: string = Config?.GOOGLE_WEB_CLIENT_ID ?? '';
const APPLE_SERVICES_ID: string = Config?.APPLE_SERVICES_ID ?? '';

const SUFFIX = IS_BETA ? 'beta.' : '';

// ── Host resolution ────────────────────────────────────────────────────
// Cloud: a single hostname per subdomain; an API gateway / ALB routes by
//        path prefix (/v1/auth/* → auth-service, /v1/session/* → broker).
// Local: no API gateway in docker-compose — each service is on its own
//        port, so auth and session endpoints need separate base URLs.
const useLocal = __DEV__ && USE_LOCAL_BACKEND;

const AUTH_HOST = useLocal
  ? `http://${LOCAL_HOST}:${LOCAL_PORTS.auth}`
  : `https://${SUFFIX}cloud.soulbits.app`;

const SESSION_HOST = useLocal
  ? `http://${LOCAL_HOST}:${LOCAL_PORTS.sessionBroker}`
  : `https://${SUFFIX}cloud.soulbits.app`;

const WS_HOST = useLocal
  ? `ws://${LOCAL_HOST}:${LOCAL_PORTS.conductProxy}`
  : `wss://${SUFFIX}connect.soulbits.app`;

const INFERENCE_HOST = useLocal
  ? `http://${LOCAL_HOST}:${LOCAL_PORTS.inference}`
  : `https://${SUFFIX}api.soulbits.app`;

// The SoulbitsCloud sync-relay WS endpoint (plan 7-1/7-3). The app normally
// learns `relay_url` from the portal QR payload (7-4); this is only the
// build-flavour default for the manual-entry fallback. The relay service is
// distinct from the retired conduct proxy, hence its own host.
const SYNC_RELAY_HOST = useLocal
  ? `ws://${LOCAL_HOST}:${LOCAL_PORTS.syncRelay}`
  : `wss://${SUFFIX}sync.soulbits.app`;

// ── External hosts (backward-compatible export) ────────────────────────
// `session` is the session-broker host — used as the Soulbits client's
// `cloudURL` base for the `session.*` sub-API (POST /v1/session/connect &
// /disconnect). In cloud mode it equals `auth` (API gateway routes by path);
// in local dev the broker runs on its own port (see LOCAL_PORTS).
export const CLOUD_HOSTS = {
  auth: AUTH_HOST,
  session: SESSION_HOST,
  inference: INFERENCE_HOST,
  conductProxyWs: WS_HOST,
};

// ── WebSocket paths on the conduct proxy ───────────────────────────────
// True mirror of HL paths (Phase 1-3).
export const WS_PATHS = {
  sync: '/ws/sync',
  worker: '/ws/worker',
};

// ── Sync relay (SoulbitsCloud, plan 7-1/7-3) ───────────────────────────
// The relay WS path is fixed; the URL normally arrives in the portal QR payload.
export const SYNC_RELAY = {
  wsPath: '/v1/sync/ws',
  /** Build-flavour default for the manual-entry fallback. */
  defaultRelayUrl: `${SYNC_RELAY_HOST}/v1/sync/ws`,
  /**
   * The hosted-backup REST base (plan 7-5): the same sync-relay service that
   * serves `/v1/sync/ws` also serves the backup blob routes
   * (`/v1/backup/objects/{sha256}`, `/v1/backup/manifest/{device}`) and
   * `/v1/sync/status`. Derived from the relay host (wss→https).
   */
  backupBaseUrl: SYNC_RELAY_HOST.replace(/^ws/, 'http'),
};

// ── OAuth identifiers ──────────────────────────────────────────────────
export const OAUTH = {
  googleWebClientId: GOOGLE_WEB_CLIENT_ID,
  appleServicesId: APPLE_SERVICES_ID,
};

// ── Release manifests (plan 7-10 §1; per-channel since 2026-10-17) ─────
// Static JSON on the existing CloudFront download hosts (no new service). The
// engine workflow writes `engine/latest.json`; the app's `publish-manifest` job
// writes one manifest PER CHANNEL — `app/dev/latest.json` and
// `app/prod/latest.json` — so a dev dispatch is never visible to prod installs.
// A build reads ONLY its own channel's file, derived from APP_ENV (identical to
// {@link APP_ENVIRONMENT.env}); absolute URLs become a de-facto public contract
// (owner sign-off).
export const RELEASES = {
  baseUrl: 'https://download.soulbits.app',
  engineManifestUrl: 'https://download.soulbits.app/engine/latest.json',
  appManifestUrl: `https://download.soulbits.app/app/${
    APP_ENV === 'dev' ? 'dev' : 'prod'
  }/latest.json`,
};

// ── Environment metadata ───────────────────────────────────────────────
// Consumer-visible label for the active build environment. `env` is the
// value injected by the OAuth secrets loader (APP_ENV); `label` is the
// human-facing name (useful for DEV badges / settings screens).
export const APP_ENVIRONMENT = {
  env: APP_ENV as 'dev' | 'prod',
  label: APP_ENV === 'prod' ? 'Production' : 'Development',
};

// ── Dev-mode convenience alias ─────────────────────────────────────────
export const IS_DEV = IS_BETA;

// ── Endpoint URLs ──────────────────────────────────────────────────────
// Auth routes → auth-service; Session routes → session-broker.
// In cloud both share the same hostname (API gateway routes by path).
// In local dev they use separate ports.

// NOTE: Session-broker routes (/v1/session/connect, /disconnect) are no longer
// listed here — they are reached via the first-party Soulbits API client
// (createClient({ cloudURL: CLOUD_HOSTS.session })), which builds the URL from
// its baseUrl. The provisioning poll budget lives in the client's
// session.connectPoll (see src/services/cloud/CloudSessionService.ts).
export const AUTH_ENDPOINTS = {
  login: `${AUTH_HOST}/v1/auth/login`,
  register: `${AUTH_HOST}/v1/auth/register`,
  refresh: `${AUTH_HOST}/v1/auth/refresh`,
  logout: `${AUTH_HOST}/v1/auth/logout`,
  google: `${AUTH_HOST}/v1/auth/google`,
  apple: `${AUTH_HOST}/v1/auth/apple`,
  me: `${AUTH_HOST}/v1/auth/me`,
  /**
   * Phase 09.3 profile picture (`D-SOC-13`). POST uploads a base64 data URL and
   * answers the SERVED url; DELETE removes the caller's picture (204, no body,
   * idempotent). The old `PATCH { avatar_url }` write is RETIRED and refuses
   * unconditionally with `400 avatar_url_not_accepted`.
   */
  avatar: `${AUTH_HOST}/v1/auth/me/avatar`,
  /**
   * Phase 09.3 Terms-of-Use acceptance (`D-SOC-19`): 204, bodyless, idempotent.
   * Not subject to the social-ban freeze — acceptance is the remedy.
   */
  touAcceptance: `${AUTH_HOST}/v1/auth/me/tou-acceptance`,
  resendVerification: `${AUTH_HOST}/v1/auth/resend-verification`,
  /**
   * Delegated device enrollment (plan 7-15 E2): exchange a single-use desktop-
   * issued grant for this device's OWN cloud session. Returns exactly the login
   * `TokenResponse` shape (401 `enrollment_grant_invalid` on replay/expiry).
   */
  deviceEnroll: `${AUTH_HOST}/v1/auth/device/enroll`,
};
