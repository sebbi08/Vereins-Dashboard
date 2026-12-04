import { describe, expect, it } from 'vitest';
import { readAuthConfig } from '../../auth/config';

const oidcEnv = {
  OIDC_ISSUER: 'https://cloud.example.org',
  OIDC_CLIENT_ID: 'mv-dashboard',
  OIDC_CLIENT_SECRET: 'secret',
  APP_BASE_URL: 'https://mv.example.org',
};

describe('readAuthConfig', () => {
  it('returns null in development without OIDC variables', () => {
    expect(readAuthConfig({ NODE_ENV: 'development' })).toBeNull();
  });

  it('refuses to run in production without OIDC variables', () => {
    expect(() => readAuthConfig({ NODE_ENV: 'production' })).toThrow(/OIDC_ISSUER/);
  });

  it('refuses an issuer without https in production', () => {
    expect(() =>
      readAuthConfig({
        ...oidcEnv,
        NODE_ENV: 'production',
        OIDC_ISSUER: 'http://cloud.example.org',
      }),
    ).toThrow(/https/);
  });

  it('refuses an app URL without https in production', () => {
    expect(() =>
      readAuthConfig({ ...oidcEnv, NODE_ENV: 'production', APP_BASE_URL: 'http://mv.example.org' }),
    ).toThrow(/APP_BASE_URL must use https/);
  });

  it('accepts an http app URL outside production', () => {
    const config = readAuthConfig({ ...oidcEnv, APP_BASE_URL: 'http://localhost:5179' });
    expect(config?.appBaseUrl.href).toBe('http://localhost:5179/');
  });

  it.each(['https://example.org/dashboard', 'https://example.org/dashboard/'])(
    'refuses an app URL with a path: %s',
    (url) => {
      expect(() => readAuthConfig({ ...oidcEnv, APP_BASE_URL: url })).toThrow(
        /APP_BASE_URL must not have a path/,
      );
    },
  );

  it('accepts an app URL with a trailing slash', () => {
    const config = readAuthConfig({ ...oidcEnv, APP_BASE_URL: 'https://mv.example.org/' });
    expect(config?.appBaseUrl.href).toBe('https://mv.example.org/');
  });

  it('uses a __Host- secure cookie when the app is served over https', () => {
    const config = readAuthConfig({ ...oidcEnv, NODE_ENV: 'production' });
    expect(config).toMatchObject({ cookieName: '__Host-mv_session', secureCookie: true });
  });

  it('uses a plain cookie when the app is served over http', () => {
    const config = readAuthConfig({ ...oidcEnv, APP_BASE_URL: 'http://localhost:5173' });
    expect(config).toMatchObject({ cookieName: 'mv_session', secureCookie: false });
  });

  it('reads the URLs, the client and the defaults', () => {
    const config = readAuthConfig(oidcEnv);
    expect(config?.issuer.href).toBe('https://cloud.example.org/');
    expect(config?.appBaseUrl.href).toBe('https://mv.example.org/');
    expect(config).toMatchObject({
      clientId: 'mv-dashboard',
      clientSecret: 'secret',
      adminGroup: 'admin',
      idleMs: 8 * 60 * 60 * 1000,
      maxMs: 7 * 24 * 60 * 60 * 1000,
      groupsRecheckMs: 15 * 60 * 1000,
    });
  });

  it('reads the admin group and the session limits', () => {
    const config = readAuthConfig({
      ...oidcEnv,
      ADMIN_GROUP: 'vorstand',
      SESSION_IDLE_HOURS: '2',
      SESSION_MAX_DAYS: '1',
    });
    expect(config).toMatchObject({ adminGroup: 'vorstand', idleMs: 7_200_000, maxMs: 86_400_000 });
  });

  it.each([
    ['an invalid issuer URL', { OIDC_ISSUER: 'not a url' }, /OIDC_ISSUER/],
    ['an invalid session limit', { SESSION_IDLE_HOURS: 'eight' }, /SESSION_IDLE_HOURS/],
    ['a zero session limit', { SESSION_MAX_DAYS: '0' }, /SESSION_MAX_DAYS/],
  ])('rejects %s', (_label, overrides, message) => {
    expect(() => readAuthConfig({ ...oidcEnv, ...overrides })).toThrow(message);
  });
});
