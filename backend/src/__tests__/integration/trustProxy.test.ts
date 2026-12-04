import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';

/** The app without login (production would refuse to start without the OIDC variables). */
function appWithEnv(env: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return createApp({ auth: { config: null, oidc: null } });
}

describe('trust proxy', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('trusts one proxy in production by default', () => {
    const app = appWithEnv({ NODE_ENV: 'production', TRUST_PROXY: undefined });
    expect(app.get('trust proxy')).toBe(1);
  });

  it('keeps an explicit value in production', () => {
    expect(appWithEnv({ NODE_ENV: 'production', TRUST_PROXY: 'false' }).get('trust proxy')).toBe(
      false,
    );
    expect(appWithEnv({ NODE_ENV: 'production', TRUST_PROXY: '2' }).get('trust proxy')).toBe(2);
  });

  it('trusts no proxy outside production by default', () => {
    const app = appWithEnv({ NODE_ENV: 'development', TRUST_PROXY: undefined });
    expect(app.get('trust proxy')).toBe(false);
  });
});
