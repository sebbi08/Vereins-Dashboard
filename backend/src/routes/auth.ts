import { parse as parseCookies, serialize, type SerializeOptions } from 'cookie';
import { Router, type Request, type Response } from 'express';
import type { AuthMeDto } from 'shared';
import { resolveAreas } from '../auth/areas.js';
import type { AuthConfig } from '../auth/config.js';
import type { PendingLogin } from '../auth/oidc.js';
import { safeReturnTo } from '../auth/returnTo.js';
import { createSession, deleteSessionByToken, findSession, isExpired } from '../auth/sessions.js';
import type { AuthContext, AuthDeps } from '../auth/types.js';
import { prisma } from '../prismaClient.js';

const LOGIN_COOKIE = 'mv_login';
const LOGIN_COOKIE_PATH = '/api/auth';
const LOGIN_COOKIE_MAX_AGE_S = 600;
const SIGNED_OUT_PATH = '/signed-out';
const LOGIN_FAILED_PATH = '/signed-out?error=login-failed';

/** The login URL for the one automatic retry after a failed callback. */
function retryLoginPath(returnTo?: string): string {
  const query = new URLSearchParams({ retry: '1' });
  if (returnTo && returnTo !== '/') query.set('returnTo', returnTo);
  return `/api/auth/login?${query.toString()}`;
}

function loginCookieOptions(config: AuthConfig): SerializeOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.secureCookie,
    path: LOGIN_COOKIE_PATH,
  };
}

function sessionCookieOptions(config: AuthConfig): SerializeOptions {
  return { httpOnly: true, sameSite: 'lax', secure: config.secureCookie, path: '/' };
}

function cookiesOf(req: Request): Record<string, string | undefined> {
  return parseCookies(req.get('Cookie') ?? '');
}

function encodePending(pending: PendingLogin): string {
  return Buffer.from(JSON.stringify(pending)).toString('base64url');
}

function decodePending(raw: string | undefined): PendingLogin | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { state, nonce, codeVerifier, returnTo, retry } = parsed as Record<string, unknown>;
    if (
      typeof state !== 'string' ||
      typeof nonce !== 'string' ||
      typeof codeVerifier !== 'string' ||
      typeof returnTo !== 'string'
    ) {
      return null;
    }
    const pending: PendingLogin = { state, nonce, codeVerifier, returnTo: safeReturnTo(returnTo) };
    if (retry === true) pending.retry = true;
    return pending;
  } catch {
    return null;
  }
}

/**
 * The signed-in user of the request, or null. Task 4 replaces this with the `authenticate`
 * middleware (group re-check, touching the session).
 */
async function currentAuth(req: Request, deps: AuthDeps, now: Date): Promise<AuthContext | null> {
  const { config } = deps;
  if (!config) return null;
  const token = cookiesOf(req)[config.cookieName];
  if (!token) return null;
  const session = await findSession(token);
  if (!session || isExpired(session, now, config)) return null;
  const grants = await prisma.areaGrant.findMany();
  return {
    sessionId: session.id,
    username: session.username,
    name: session.displayName,
    groups: session.groups,
    areas: resolveAreas(session.groups, grants, config.adminGroup),
  };
}

export function createAuthRouter(deps: AuthDeps): Router {
  const router = Router();
  const clock = deps.clock ?? (() => new Date());

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  function clearLoginCookie(res: Response, config: AuthConfig) {
    res.append(
      'Set-Cookie',
      serialize(LOGIN_COOKIE, '', { ...loginCookieOptions(config), maxAge: 0 }),
    );
  }

  router.get('/login', async (req, res) => {
    const { config, oidc } = deps;
    if (!config || !oidc) {
      res.status(503).json({ error: 'Login is not configured' });
      return;
    }
    const started = await oidc.startLogin(safeReturnTo(req.query.returnTo));
    const { url } = started;
    const pending: PendingLogin =
      req.query.retry === '1' ? { ...started.pending, retry: true } : started.pending;
    res.append(
      'Set-Cookie',
      serialize(LOGIN_COOKIE, encodePending(pending), {
        ...loginCookieOptions(config),
        maxAge: LOGIN_COOKIE_MAX_AGE_S,
      }),
    );
    res.redirect(302, url.href);
  });

  router.get('/callback', async (req, res) => {
    const { config, oidc } = deps;
    if (!config || !oidc) {
      res.status(503).json({ error: 'Login is not configured' });
      return;
    }
    const pending = decodePending(cookiesOf(req)[LOGIN_COOKIE]);
    clearLoginCookie(res, config);
    if (req.query.error !== undefined) {
      // The user declined at the provider (or it refused); do not start over automatically.
      res.redirect(302, SIGNED_OUT_PATH);
      return;
    }
    if (!pending) {
      // A stale, replayed or second-tab callback: start over (once, see below).
      res.redirect(302, retryLoginPath());
      return;
    }

    // The URL the provider redirected to, built from the configured base URL (not Host headers).
    const callbackUrl = new URL('/api/auth/callback', config.appBaseUrl);
    const queryStart = req.originalUrl.indexOf('?');
    if (queryStart >= 0) callbackUrl.search = req.originalUrl.slice(queryStart);

    let result;
    try {
      result = await oidc.finishLogin(callbackUrl, pending);
    } catch (err) {
      // Retry once (a reused code after the back button, a hiccup); a second failure stops, so a
      // permanent error (e.g. a wrong client secret) cannot bounce between app and provider.
      if (!pending.retry) {
        res.redirect(302, retryLoginPath(pending.returnTo));
        return;
      }
      console.warn('Login failed after a retry:', err instanceof Error ? err.message : err);
      res.redirect(302, LOGIN_FAILED_PATH);
      return;
    }

    const { token } = await createSession(
      result.user,
      { refreshToken: result.refreshToken, idToken: result.idToken },
      clock(),
    );
    res.append(
      'Set-Cookie',
      serialize(config.cookieName, token, {
        ...sessionCookieOptions(config),
        maxAge: Math.floor(config.maxMs / 1000),
      }),
    );
    res.redirect(302, pending.returnTo);
  });

  router.get('/me', async (req, res) => {
    const auth = await currentAuth(req, deps, clock());
    if (!auth) {
      res.status(401).json({ error: 'Not signed in' });
      return;
    }
    const body: AuthMeDto = {
      user: { username: auth.username, name: auth.name, groups: auth.groups },
      areas: auth.areas,
    };
    res.json(body);
  });

  router.post('/logout', async (req, res) => {
    const { config, oidc } = deps;
    let redirectTo = SIGNED_OUT_PATH;
    if (config) {
      const token = cookiesOf(req)[config.cookieName];
      const session = token ? await deleteSessionByToken(token) : null;
      res.append(
        'Set-Cookie',
        serialize(config.cookieName, '', { ...sessionCookieOptions(config), maxAge: 0 }),
      );
      if (oidc) {
        try {
          const endSession = await oidc.endSessionUrl(
            session?.idToken ?? null,
            new URL(SIGNED_OUT_PATH, config.appBaseUrl),
          );
          if (endSession) redirectTo = endSession.href;
        } catch (err) {
          // Signed out here either way; the provider session just stays.
          console.warn('Could not build the provider logout URL:', err);
        }
      }
    }
    res.json({ redirectTo });
  });

  return router;
}
