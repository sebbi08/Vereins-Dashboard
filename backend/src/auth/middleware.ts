import { parse as parseCookies } from 'cookie';
import type { Request, RequestHandler, Response } from 'express';
import type { AreaKey } from 'shared';
import { prisma } from '../prismaClient.js';
import { resolveAreas } from './areas.js';
import type { AuthConfig } from './config.js';
import { OidcResponseError, type OidcClient } from './oidc.js';
import {
  deleteSession,
  findSession,
  isExpired,
  markGroupsChecked,
  touchSession,
  updateSessionGroups,
  type StoredSession,
} from './sessions.js';
import type { AuthDeps } from './types.js';

/**
 * The areas a route needs: all of them are required, `[]` means signed in only. A resolver picks
 * them from the request path (relative to the mount); `null` lets the request through to the
 * router, which answers 404 for paths it does not know.
 */
export type AreaRule = readonly AreaKey[] | ((req: Request) => readonly AreaKey[] | null);

function notSignedIn(res: Response) {
  res.status(401).json({ error: 'Not signed in' });
}

/**
 * The group re-check running for a session, by session id. Requests that arrive while it runs
 * await the same promise, so the refresh token is used (and rotated) exactly once.
 */
const recheckInFlight = new Map<number, Promise<string[] | null>>();

function isRecheckDue(session: StoredSession, now: Date, config: AuthConfig): boolean {
  return now.getTime() - session.groupsCheckedAt.getTime() >= config.groupsRecheckMs;
}

/**
 * Asks the provider for the current groups. Resolves to the groups to use, or `null` when the
 * provider refused the refresh token and the session has ended.
 */
async function recheckGroups(
  token: string,
  oidc: OidcClient,
  config: AuthConfig,
  now: Date,
): Promise<string[] | null> {
  // Read again: a re-check that settled after this request loaded the session has already
  // rotated the refresh token, and using the old one would end the session.
  const session = await findSession(token);
  if (!session) return null;
  if (!session.refreshToken || !isRecheckDue(session, now, config)) return session.groups;

  try {
    const result = await oidc.refresh(session.refreshToken);
    await updateSessionGroups(
      session.id,
      result.groups,
      result.refreshToken ?? session.refreshToken,
      now,
    );
    return result.groups;
  } catch (err) {
    if (err instanceof OidcResponseError) {
      await deleteSession(session.id);
      return null;
    }
    // Provider unreachable: keep working with the last known groups until the next interval.
    console.warn(
      'Could not re-check the groups; keeping the last known ones:',
      err instanceof Error ? err.message : err,
    );
    await markGroupsChecked(session.id, now);
    return session.groups;
  }
}

function sharedRecheck(
  session: StoredSession,
  token: string,
  oidc: OidcClient,
  config: AuthConfig,
  now: Date,
): Promise<string[] | null> {
  let pending = recheckInFlight.get(session.id);
  if (!pending) {
    pending = recheckGroups(token, oidc, config, now).finally(() => {
      recheckInFlight.delete(session.id);
    });
    recheckInFlight.set(session.id, pending);
  }
  return pending;
}

/**
 * Requires a valid session and sets `req.auth`: ends expired sessions, re-checks the groups with
 * the provider every `groupsRecheckMs`, and resolves the areas from the current grants.
 */
export function authenticate(deps: AuthDeps): RequestHandler {
  const clock = deps.clock ?? (() => new Date());

  return async (req, res, next) => {
    const { config, oidc } = deps;
    if (!config) {
      notSignedIn(res);
      return;
    }
    const token = parseCookies(req.get('Cookie') ?? '')[config.cookieName];
    if (!token) {
      notSignedIn(res);
      return;
    }
    const session = await findSession(token);
    if (!session) {
      notSignedIn(res);
      return;
    }
    const now = clock();
    if (isExpired(session, now, config)) {
      await deleteSession(session.id);
      notSignedIn(res);
      return;
    }

    let groups = session.groups;
    if (oidc && session.refreshToken && isRecheckDue(session, now, config)) {
      const checked = await sharedRecheck(session, token, oidc, config, now);
      if (!checked) {
        notSignedIn(res);
        return;
      }
      groups = checked;
    }

    await touchSession(session.id, now);
    const grants = await prisma.areaGrant.findMany();
    req.auth = {
      sessionId: session.id,
      username: session.username,
      name: session.displayName,
      groups,
      areas: resolveAreas(groups, grants, config.adminGroup),
    };
    next();
  };
}

/** Lets the request through only when the signed-in user has every area the rule names. */
export function requireAreas(rule: AreaRule): RequestHandler {
  return (req, res, next) => {
    const auth = req.auth;
    if (!auth) {
      notSignedIn(res);
      return;
    }
    const required = typeof rule === 'function' ? rule(req) : rule;
    if (required === null || required.every((area) => auth.areas.includes(area))) {
      next();
      return;
    }
    res.status(403).json({ error: 'No access to this area' });
  };
}
