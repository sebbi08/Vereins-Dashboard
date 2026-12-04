import { randomUUID } from 'crypto';
import type { Express } from 'express';
import { Events, OAuth2Server } from 'oauth2-mock-server';
import supertest from 'supertest';
import { createApp } from '../../app';
import type { AuthConfig } from '../../auth/config';
import { createSession } from '../../auth/sessions';

const HOUR = 60 * 60 * 1000;

/**
 * A real OpenID provider on a random local port: it signs ID tokens with an RS256 key, echoes the
 * nonce and checks PKCE, so the login code under test runs every check it runs in production.
 * The claims set here go into every token and the userinfo response.
 */
export async function startMockProvider(): Promise<{
  issuer: string;
  setClaims(claims: Record<string, unknown>): void;
  stop(): Promise<void>;
}> {
  const server = new OAuth2Server();
  await server.issuer.keys.generate('RS256');
  let claims: Record<string, unknown> = {};
  server.service.on(Events.BeforeTokenSigning, (token) => {
    Object.assign(token.payload, claims);
  });
  server.service.on(Events.BeforeUserinfo, (response) => {
    Object.assign(response.body, claims);
  });
  await server.start(0, '127.0.0.1');
  const issuer = server.issuer.url;
  if (!issuer) throw new Error('The mock provider has no issuer URL');
  return {
    issuer,
    setClaims(next) {
      claims = { ...next };
    },
    stop: () => server.stop(),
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
