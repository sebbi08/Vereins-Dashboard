import * as client from 'openid-client';
import type { AuthConfig } from './config.js';
import type { SessionUser } from './sessions.js';

const SCOPES = 'openid profile email groups offline_access';

export interface PendingLogin {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
  /** Set on the one automatic retry after a failed callback; a second failure stops. */
  retry?: boolean;
}

export interface LoginResult {
  user: SessionUser;
  refreshToken?: string;
  idToken?: string;
}

/**
 * The provider answered, and the answer was a refusal or failed validation (e.g. `invalid_grant`,
 * a reused code, a wrong state or nonce). Network failures and provider outages stay ordinary
 * errors, so callers can tell "the provider says no" from "the provider is unreachable".
 */
export class OidcResponseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'OidcResponseError';
  }
}

export interface OidcClient {
  startLogin(returnTo: string): Promise<{ url: URL; pending: PendingLogin }>;
  finishLogin(callbackUrl: URL, pending: PendingLogin): Promise<LoginResult>;
  refresh(refreshToken: string): Promise<{ groups: string[]; refreshToken: string | null }>;
  endSessionUrl(idToken: string | null, postLogoutRedirect: URL): Promise<URL | null>;
}

/** openid-client codes for a provider answer that failed validation. */
const VALIDATION_CODES = new Set([
  'OAUTH_INVALID_RESPONSE',
  'OAUTH_JWT_CLAIM_COMPARISON_FAILED',
  'OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED',
  'OAUTH_JWT_TIMESTAMP_CHECK_FAILED',
]);

/** OAuth error codes that mean "try again later", not "no". */
const OUTAGE_ERRORS = new Set(['server_error', 'temporarily_unavailable']);

/** 4xx means the provider refused the request; 5xx (e.g. a proxy's error page), 408, 429 do not. */
function isRefusalStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function isRejection(err: unknown): boolean {
  if (err instanceof client.ResponseBodyError) {
    return isRefusalStatus(err.status) && !OUTAGE_ERRORS.has(err.error);
  }
  if (err instanceof client.AuthorizationResponseError) return !OUTAGE_ERRORS.has(err.error);
  if (err instanceof client.WWWAuthenticateChallengeError) return isRefusalStatus(err.status);
  if (!(err instanceof client.ClientError)) return false;
  if (err.code !== undefined && VALIDATION_CODES.has(err.code)) return true;
  // A refusal without a standard OAuth error body (e.g. problem+json)
  return err.cause instanceof Response && isRefusalStatus(err.cause.status);
}

function describeRejection(err: unknown): string {
  if (err instanceof client.ResponseBodyError || err instanceof client.AuthorizationResponseError) {
    return err.error_description ? `${err.error}: ${err.error_description}` : err.error;
  }
  if (!(err instanceof Error)) return String(err);
  // openid-client's own messages are generic; the cause names the failed check.
  return err.cause instanceof Error ? `${err.message} (${err.cause.message})` : err.message;
}

async function classified<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    if (isRejection(err)) throw new OidcResponseError(describeRejection(err), { cause: err });
    throw err;
  }
}

function groupsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((g): g is string => typeof g === 'string') : [];
}

/**
 * The claims a session needs besides `sub`. Nextcloud's OIDC app (2.x) returns them only from
 * UserInfo in the code flow unless "Always Include Scope Claims" is on, so a missing one is
 * fetched from there.
 */
const USER_CLAIMS = ['preferred_username', 'name', 'groups'] as const;

function userFrom(subject: string, claims: Record<string, unknown>): SessionUser {
  const username =
    typeof claims.preferred_username === 'string' && claims.preferred_username
      ? claims.preferred_username
      : subject;
  const displayName = typeof claims.name === 'string' && claims.name ? claims.name : username;
  return { subject, username, displayName, groups: groupsOf(claims.groups) };
}

const DISCOVERY_PATH = '.well-known/openid-configuration';
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_DISCOVERY_REDIRECTS = 5;

/**
 * openid-client sends every request with `redirect: 'manual'`. Nextcloud behind its sample nginx
 * config answers the discovery document with a 301 to `/index.php/.well-known/…`, so this fetch
 * follows redirects for that one request: only for a GET of the issuer's discovery URL, only to
 * the issuer's own origin, at most a few hops. The metadata's `issuer` is still checked against
 * the configured issuer; token, UserInfo and other requests are passed through unchanged.
 */
export function discoveryFetch(
  issuer: URL,
  // What openid-client does without a custom fetch; its body type (Uint8Array) is wider than
  // the DOM typings' BodyInit, though fetch accepts it.
  fetchImpl: client.CustomFetch = (url, options) => fetch(url, options as RequestInit),
): client.CustomFetch {
  // The URL openid-client derives from the issuer (path kept, trailing slash dropped)
  const discoveryUrl = new URL(issuer.href);
  discoveryUrl.pathname = `${discoveryUrl.pathname.replace(/\/$/, '')}/${DISCOVERY_PATH}`;

  return async (url, options) => {
    let response = await fetchImpl(url, options);
    if (options.method !== 'GET' || url !== discoveryUrl.href) return response;
    let current = new URL(url);
    for (let hop = 0; hop < MAX_DISCOVERY_REDIRECTS; hop++) {
      const location = response.headers.get('location');
      if (!REDIRECT_STATUSES.has(response.status) || !location) break;
      const next = new URL(location, current);
      if (next.origin !== discoveryUrl.origin) break;
      await response.body?.cancel();
      current = next;
      response = await fetchImpl(current.href, options);
    }
    return response;
  };
}

export function createOidcClient(config: AuthConfig): OidcClient {
  const redirectUri = new URL('/api/auth/callback', config.appBaseUrl).href;
  let discovered: Promise<client.Configuration> | null = null;

  /** Discovers the provider on first use; a failed discovery is retried on the next call. */
  function provider(): Promise<client.Configuration> {
    discovered ??= client
      .discovery(config.issuer, config.clientId, config.clientSecret, undefined, {
        // Only for a local http provider; readAuthConfig requires https in production.
        execute: config.issuer.protocol === 'http:' ? [client.allowInsecureRequests] : [],
        [client.customFetch]: discoveryFetch(config.issuer),
      })
      .catch((err: unknown) => {
        discovered = null;
        throw err;
      });
    return discovered;
  }

  return {
    async startLogin(returnTo) {
      const configuration = await provider();
      const pending: PendingLogin = {
        state: client.randomState(),
        nonce: client.randomNonce(),
        codeVerifier: client.randomPKCECodeVerifier(),
        returnTo,
      };
      const url = client.buildAuthorizationUrl(configuration, {
        redirect_uri: redirectUri,
        scope: SCOPES,
        code_challenge: await client.calculatePKCECodeChallenge(pending.codeVerifier),
        code_challenge_method: 'S256',
        state: pending.state,
        nonce: pending.nonce,
      });
      return { url, pending };
    },

    async finishLogin(callbackUrl, pending) {
      const configuration = await provider();
      return classified(async () => {
        const tokens = await client.authorizationCodeGrant(configuration, callbackUrl, {
          pkceCodeVerifier: pending.codeVerifier,
          expectedState: pending.state,
          expectedNonce: pending.nonce,
        });
        const claims = tokens.claims();
        if (!claims) throw new OidcResponseError('The provider returned no ID token');
        let userClaims: Record<string, unknown> = claims;
        if (USER_CLAIMS.some((name) => claims[name] === undefined)) {
          const userInfo = await client.fetchUserInfo(
            configuration,
            tokens.access_token,
            claims.sub,
          );
          // The ID token wins; UserInfo only fills in what it lacks
          userClaims = { ...userInfo, ...claims };
        }
        return {
          user: userFrom(claims.sub, userClaims),
          refreshToken: tokens.refresh_token,
          idToken: tokens.id_token,
        };
      });
    },

    async refresh(refreshToken) {
      const configuration = await provider();
      return classified(async () => {
        const tokens = await client.refreshTokenGrant(configuration, refreshToken);
        const claims = tokens.claims();
        let groups: string[];
        if (claims && 'groups' in claims) {
          groups = groupsOf(claims.groups);
        } else {
          const userInfo = await client.fetchUserInfo(
            configuration,
            tokens.access_token,
            claims?.sub ?? client.skipSubjectCheck,
          );
          groups = groupsOf(userInfo.groups);
        }
        return { groups, refreshToken: tokens.refresh_token ?? null };
      });
    },

    async endSessionUrl(idToken, postLogoutRedirect) {
      const configuration = await provider();
      if (!configuration.serverMetadata().end_session_endpoint) return null;
      const parameters: Record<string, string> = {
        post_logout_redirect_uri: postLogoutRedirect.href,
      };
      if (idToken) parameters.id_token_hint = idToken;
      return client.buildEndSessionUrl(configuration, parameters);
    },
  };
}
