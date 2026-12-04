import { randomUUID } from 'crypto';
import type { Express } from 'express';
import http from 'http';
import type { AddressInfo } from 'net';
import { Events, OAuth2Server } from 'oauth2-mock-server';
import supertest from 'supertest';
import { createApp } from '../../app';
import type { AuthConfig } from '../../auth/config';
import { createSession } from '../../auth/sessions';

const HOUR = 60 * 60 * 1000;

/**
 * A real OpenID provider on a random local port: it signs ID tokens with an RS256 key, echoes the
 * nonce and checks PKCE, so the login code under test runs every check it runs in production.
 * The claims set with `setClaims` go into every token and the userinfo response; those set with
 * `setUserinfoOnlyClaims` only into the userinfo response (as Nextcloud's OIDC app 2.x does with
 * `groups`, `preferred_username` and `name` in the code flow).
 *
 * With `behindRedirectingFront` the issuer is a front server that answers
 * `/.well-known/openid-configuration` with a 301 to `/index.php/.well-known/…` and proxies
 * everything else to the provider, like Nextcloud behind its sample nginx config.
 */
export async function startMockProvider(
  options: { behindRedirectingFront?: boolean } = {},
): Promise<{
  issuer: string;
  setClaims(claims: Record<string, unknown>): void;
  setUserinfoOnlyClaims(claims: Record<string, unknown>): void;
  stop(): Promise<void>;
}> {
  const server = new OAuth2Server();
  await server.issuer.keys.generate('RS256');
  let claims: Record<string, unknown> = {};
  let userinfoOnlyClaims: Record<string, unknown> = {};
  server.service.on(Events.BeforeTokenSigning, (token) => {
    Object.assign(token.payload, claims);
    for (const name of Object.keys(userinfoOnlyClaims)) delete token.payload[name];
  });
  server.service.on(Events.BeforeUserinfo, (response) => {
    Object.assign(response.body, claims, userinfoOnlyClaims);
  });
  const front = options.behindRedirectingFront ? await startRedirectingFront() : null;
  // Metadata and tokens name the front as issuer, so every request goes through it
  if (front) server.issuer.url = front.url;
  await server.start(0, '127.0.0.1');
  front?.proxyTo(server.address().port);
  const issuer = server.issuer.url;
  if (!issuer) throw new Error('The mock provider has no issuer URL');
  return {
    issuer,
    setClaims(next) {
      claims = { ...next };
    },
    setUserinfoOnlyClaims(next) {
      userinfoOnlyClaims = { ...next };
    },
    async stop() {
      await server.stop();
      await front?.stop();
    },
  };
}

const WELL_KNOWN = '/.well-known/openid-configuration';
const INDEX_PREFIX = '/index.php';

/** A same-origin 301 for the discovery document, a plain proxy for everything else. */
async function startRedirectingFront(): Promise<{
  url: string;
  proxyTo(port: number): void;
  stop(): Promise<void>;
}> {
  let targetPort = 0;
  const front = http.createServer((req, res) => {
    const path = req.url ?? '/';
    if (path === WELL_KNOWN) {
      res.writeHead(301, { Location: `${INDEX_PREFIX}${WELL_KNOWN}` });
      res.end();
      return;
    }
    const upstream = http.request(
      {
        host: '127.0.0.1',
        port: targetPort,
        path: path.startsWith(`${INDEX_PREFIX}/`) ? path.slice(INDEX_PREFIX.length) : path,
        method: req.method,
        headers: req.headers,
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on('error', () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });
  await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve));
  const { port } = front.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    proxyTo(port) {
      targetPort = port;
    },
    stop: () => new Promise<void>((resolve) => front.close(() => resolve())),
  };
}

export function testAuthConfig(issuer: string, overrides: Partial<AuthConfig> = {}): AuthConfig {
  return {
    issuer: new URL(issuer),
    clientId: 'mv-dashboard',
    clientSecret: 'test-secret',
    appBaseUrl: new URL('http://app.test'),
    adminGroup: 'admin',
    secureCookie: false,
    cookieName: 'mv_session',
    idleMs: 8 * HOUR,
    maxMs: 7 * 24 * HOUR,
    groupsRecheckMs: 15 * 60 * 1000,
    ...overrides,
  };
}

/** The app as integration tests use it: login configured, no provider (sessions are seeded). */
export function createTestApp(): Express {
  return createApp({ auth: { config: testAuthConfig('http://oidc.invalid'), oidc: null } });
}

/**
 * An agent that sends the cookie of a real session row for a user in `groups` (default: the
 * admin group, i.e. every area) with every request.
 */
export async function signedInAgent(
  app: Express,
  groups: string[] = ['admin'],
): Promise<ReturnType<typeof supertest.agent>> {
  const { token } = await createSession(
    { subject: `test-${randomUUID()}`, username: 'tester', displayName: 'Test User', groups },
    {},
  );
  const { cookieName } = testAuthConfig('http://oidc.invalid');
  return supertest.agent(app).set('Cookie', `${cookieName}=${token}`);
}
