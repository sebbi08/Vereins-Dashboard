import supertest from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AREAS } from 'shared';
import { createApp } from '../../app';
import { createOidcClient, OidcResponseError } from '../../auth/oidc';
import { prisma } from '../../prismaClient';
import { startMockProvider, testAuthConfig } from './authHelpers';

let provider: Awaited<ReturnType<typeof startMockProvider>>;
let request: ReturnType<typeof supertest>;

beforeAll(async () => {
  // Other files leave the sessions of their signed-in agents behind.
  await prisma.session.deleteMany();
  provider = await startMockProvider();
  const config = testAuthConfig(provider.issuer);
  request = supertest(createApp({ auth: { config, oidc: createOidcClient(config) } }));
});

afterAll(async () => {
  await provider.stop();
});

afterEach(async () => {
  vi.restoreAllMocks();
  provider.setClaims({});
  provider.setUserinfoOnlyClaims({});
  await prisma.session.deleteMany();
  await prisma.areaGrant.deleteMany();
  await prisma.authGroup.deleteMany();
});

function setCookies(res: supertest.Response): string[] {
  const header = res.headers['set-cookie'] as unknown;
  if (Array.isArray(header)) return header.filter((c): c is string => typeof c === 'string');
  return typeof header === 'string' ? [header] : [];
}

/** The full Set-Cookie line for `name`, or undefined. */
function setCookie(res: supertest.Response, name: string): string | undefined {
  return setCookies(res).find((c) => c.startsWith(`${name}=`));
}

/** The value of cookie `name` as set by the response. */
function cookieValue(res: supertest.Response, name: string): string {
  const line = setCookie(res, name);
  if (!line) throw new Error(`No ${name} cookie set`);
  return line.slice(name.length + 1).split(';')[0];
}

/** Runs the browser's part of a login: app → provider → app callback. */
async function login(returnTo: string, app = request) {
  return loginFrom(`/api/auth/login?${new URLSearchParams({ returnTo }).toString()}`, app);
}

/** Like login(), starting at a given login URL (e.g. the retry Location of a callback). */
async function loginFrom(loginPath: string, app = request) {
  const start = await app.get(loginPath);
  expect(start.status).toBe(302);
  const loginCookie = `mv_login=${cookieValue(start, 'mv_login')}`;
  const authorize = await fetch(start.headers.location, { redirect: 'manual' });
  expect(authorize.status).toBe(302);
  const callbackUrl = new URL(authorize.headers.get('location') ?? '');
  const callbackPath = `/api/auth/callback${callbackUrl.search}`;
  const callback = await app.get(callbackPath).set('Cookie', loginCookie);
  return { callback, callbackUrl, callbackPath, loginCookie };
}

async function signIn(claims: Record<string, unknown>, returnTo = '/'): Promise<string> {
  provider.setClaims(claims);
  const { callback } = await login(returnTo);
  expect(callback.status).toBe(302);
  return `mv_session=${cookieValue(callback, 'mv_session')}`;
}

describe('login with the OpenID provider', () => {
  it('login redirects to the provider with PKCE, state, nonce and the groups scope', async () => {
    const res = await request.get('/api/auth/login').query({ returnTo: '/invoice' });

    expect(res.status).toBe(302);
    const location = new URL(res.headers.location);
    expect(location.href.startsWith(`${provider.issuer}/authorize`)).toBe(true);
    const query = location.searchParams;
    expect(query.get('response_type')).toBe('code');
    expect(query.get('client_id')).toBe('mv-dashboard');
    expect(query.get('code_challenge_method')).toBe('S256');
    expect(query.get('code_challenge')).toBeTruthy();
    expect(query.get('state')).toBeTruthy();
    expect(query.get('nonce')).toBeTruthy();
    expect(query.get('scope')?.split(' ')).toEqual(
      expect.arrayContaining(['openid', 'groups', 'offline_access']),
    );
    expect(query.get('redirect_uri')).toBe('http://app.test/api/auth/callback');

    const cookie = setCookie(res, 'mv_login');
    expect(cookie).toMatch(/; HttpOnly/i);
    expect(cookie).toMatch(/; SameSite=Lax/i);
    expect(cookie).toMatch(/; Path=\/api\/auth/);
    expect(cookie).toMatch(/; Max-Age=600/);
  });

  it('a full login creates a session and returns to returnTo', async () => {
    provider.setClaims({ preferred_username: 'anna', name: 'Anna', groups: ['kasse'] });

    const { callback, callbackUrl } = await login('/invoice');

    expect(callbackUrl.origin + callbackUrl.pathname).toBe('http://app.test/api/auth/callback');
    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe('/invoice');
    const sessionCookie = setCookie(callback, 'mv_session');
    expect(sessionCookie).toMatch(/; HttpOnly/i);
    expect(sessionCookie).toMatch(/; SameSite=Lax/i);
    expect(sessionCookie).toMatch(/; Path=\/(;|$)/);
    expect(setCookie(callback, 'mv_login')).toMatch(/; Max-Age=0/);

    const me = await request
      .get('/api/auth/me')
      .set('Cookie', `mv_session=${cookieValue(callback, 'mv_session')}`);
    expect(me.status).toBe(200);
    expect(me.body).toEqual({
      user: { username: 'anna', name: 'Anna', groups: ['kasse'] },
      areas: [],
    });
  });

  it('takes the groups and names from UserInfo when the ID token lacks them', async () => {
    // Nextcloud's OIDC app 2.x puts these claims only into UserInfo in the code flow
    await prisma.areaGrant.create({ data: { groupName: 'kasse', area: 'invoice' } });
    provider.setUserinfoOnlyClaims({ preferred_username: 'anna', name: 'Anna', groups: ['kasse'] });

    const { callback } = await login('/invoice');

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe('/invoice');
    const me = await request
      .get('/api/auth/me')
      .set('Cookie', `mv_session=${cookieValue(callback, 'mv_session')}`);
    expect(me.body).toEqual({
      user: { username: 'anna', name: 'Anna', groups: ['kasse'] },
      areas: ['invoice'],
    });
  });

  it('fills only the claims the ID token lacks from UserInfo', async () => {
    provider.setClaims({ preferred_username: 'anna', groups: ['kasse'] });
    provider.setUserinfoOnlyClaims({ name: 'Anna Example' });

    const cookie = (await login('/')).callback;
    const me = await request
      .get('/api/auth/me')
      .set('Cookie', `mv_session=${cookieValue(cookie, 'mv_session')}`);

    expect(me.body.user).toEqual({ username: 'anna', name: 'Anna Example', groups: ['kasse'] });
  });

  it('areas come from the grants of the user’s groups', async () => {
    await prisma.areaGrant.create({ data: { groupName: 'kasse', area: 'invoice' } });
    const cookie = await signIn({ preferred_username: 'anna', groups: ['kasse'] });

    const me = await request.get('/api/auth/me').set('Cookie', cookie);

    expect(me.body.areas).toEqual(['invoice']);
  });

  it('a member of the admin group gets every area', async () => {
    const cookie = await signIn({ preferred_username: 'root', name: 'Root', groups: ['admin'] });

    const me = await request.get('/api/auth/me').set('Cookie', cookie);

    expect(me.status).toBe(200);
    expect(me.body.areas).toEqual(AREAS.map((area) => area.key));
  });

  it('the callback without the login cookie restarts the login', async () => {
    const { callbackPath } = await login('/invoice');

    const res = await request.get(callbackPath);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/api/auth/login?retry=1');
  });

  it('a garbled login cookie restarts the login', async () => {
    const res = await request
      .get('/api/auth/callback?code=x&state=y')
      .set('Cookie', 'mv_login=not-base64-json');

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/api/auth/login?retry=1');
  });

  it('a replayed callback restarts the login', async () => {
    provider.setClaims({ preferred_username: 'anna' });
    const first = await login('/invoice');
    expect(first.callback.headers.location).toBe('/invoice');

    const replay = await request.get(first.callbackPath).set('Cookie', first.loginCookie);

    expect(replay.status).toBe(302);
    expect(replay.headers.location).toBe('/api/auth/login?retry=1&returnTo=%2Finvoice');
    expect(await prisma.session.count()).toBe(1);
  });

  it('a callback from another login attempt restarts the login', async () => {
    const first = await login('/invoice');
    const second = await request.get('/api/auth/login');

    const res = await request
      .get(first.callbackPath)
      .set('Cookie', `mv_login=${cookieValue(second, 'mv_login')}`);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/api/auth/login?retry=1');
  });

  it('a failing first attempt retries once and keeps returnTo', async () => {
    provider.setClaims({ preferred_username: 'anna' });
    const first = await login('/invoice');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failed = await request.get(first.callbackPath).set('Cookie', first.loginCookie);
    expect(failed.headers.location).toBe('/api/auth/login?retry=1&returnTo=%2Finvoice');
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith('Login failed, retrying once:', expect.any(String));

    const retried = await loginFrom(failed.headers.location);

    expect(retried.callback.status).toBe(302);
    expect(retried.callback.headers.location).toBe('/invoice');
    expect(setCookie(retried.callback, 'mv_session')).toBeTruthy();
  });

  it('a failing login after a retry stops at the signed-out page', async () => {
    provider.setClaims({ preferred_username: 'anna' });
    const retried = await loginFrom('/api/auth/login?retry=1&returnTo=%2Finvoice');
    expect(retried.callback.headers.location).toBe('/invoice');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const replay = await request.get(retried.callbackPath).set('Cookie', retried.loginCookie);

    expect(replay.status).toBe(302);
    expect(replay.headers.location).toBe('/signed-out?error=login-failed');
    expect(setCookie(replay, 'mv_login')).toMatch(/; Max-Age=0/);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith('Login failed after a retry:', expect.any(String));
  });

  it('a denied login goes to the signed-out page', async () => {
    const start = await request.get('/api/auth/login');

    const res = await request
      .get('/api/auth/callback?error=access_denied&state=x')
      .set('Cookie', `mv_login=${cookieValue(start, 'mv_login')}`);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/signed-out');
    expect(await prisma.session.count()).toBe(0);
  });

  it('returnTo cannot leave the app', async () => {
    const { callback } = await login('//evil.example');

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe('/');
  });

  it('returnTo cannot leave the app through dot segments', async () => {
    const { callback } = await login('/.//evil.example');

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe('/');
  });

  it('me answers 401 without a session', async () => {
    const res = await request.get('/api/auth/me');

    expect(res.status).toBe(401);
  });

  it('logout deletes the session', async () => {
    const cookie = await signIn({ preferred_username: 'anna' });

    const res = await request.post('/api/auth/logout').set('Cookie', cookie);

    expect(res.status).toBe(200);
    const redirectTo = new URL(res.body.redirectTo);
    expect(redirectTo.href.startsWith(`${provider.issuer}/endsession`)).toBe(true);
    expect(redirectTo.searchParams.get('post_logout_redirect_uri')).toBe(
      'http://app.test/signed-out',
    );
    expect(redirectTo.searchParams.get('id_token_hint')).toBeTruthy();
    expect(setCookie(res, 'mv_session')).toMatch(/; Max-Age=0/);
    expect(await prisma.session.count()).toBe(0);
    const me = await request.get('/api/auth/me').set('Cookie', cookie);
    expect(me.status).toBe(401);
  });

  it('login goes to the login-failed page when the provider cannot be reached', async () => {
    const config = testAuthConfig('http://127.0.0.1:9');
    const unreachable = supertest(createApp({ auth: { config, oidc: createOidcClient(config) } }));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await unreachable.get('/api/auth/login').query({ returnTo: '/invoice' });

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/signed-out?error=login-failed');
    expect(setCookie(res, 'mv_login')).toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith('Could not start the login:', expect.any(Error));
  });

  it('login answers 503 when login is not configured', async () => {
    const unconfigured = supertest(createApp({ auth: { config: null, oidc: null } }));

    const res = await unconfigured.get('/api/auth/login');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: 'Login is not configured' });
  });
});

describe('OIDC client', () => {
  it('refresh reads the groups from the refreshed ID token', async () => {
    await signIn({ preferred_username: 'anna', groups: ['kasse'] });
    const session = await prisma.session.findFirstOrThrow();
    expect(session.refreshToken).toBeTruthy();
    provider.setClaims({ preferred_username: 'anna', groups: ['kasse', 'vorstand'] });

    const result = await createOidcClient(testAuthConfig(provider.issuer)).refresh(
      session.refreshToken ?? '',
    );

    expect(result.groups).toEqual(['kasse', 'vorstand']);
    expect(result.refreshToken).toEqual(expect.any(String));
  });

  it('an unreachable provider is not reported as a refusal', async () => {
    const unreachable = createOidcClient(testAuthConfig('http://127.0.0.1:9'));

    const error = await unreachable.refresh('token').catch((err: unknown) => err);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(OidcResponseError);
  });
});

describe('provider behind a redirecting web server', () => {
  // Nextcloud's sample nginx config answers /.well-known/openid-configuration with a 301 to
  // /index.php/.well-known/openid-configuration on the same host.
  let redirected: Awaited<ReturnType<typeof startMockProvider>>;

  beforeAll(async () => {
    redirected = await startMockProvider({ behindRedirectingFront: true });
  });

  afterAll(async () => {
    await redirected.stop();
  });

  it('discovery follows the redirect and the login works', async () => {
    redirected.setClaims({ preferred_username: 'root', name: 'Root', groups: ['admin'] });
    const config = testAuthConfig(redirected.issuer);
    const app = supertest(createApp({ auth: { config, oidc: createOidcClient(config) } }));

    const { callback } = await login('/', app);

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe('/');
    const me = await app
      .get('/api/auth/me')
      .set('Cookie', `mv_session=${cookieValue(callback, 'mv_session')}`);
    expect(me.body.user).toEqual({ username: 'root', name: 'Root', groups: ['admin'] });
  });
});
