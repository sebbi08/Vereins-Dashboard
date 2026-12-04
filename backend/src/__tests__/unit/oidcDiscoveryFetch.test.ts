import { describe, expect, it, vi } from 'vitest';
import type { CustomFetch } from 'openid-client';
import { discoveryFetch } from '../../auth/oidc';

const ISSUER = new URL('https://cloud.example.org');
const DISCOVERY = 'https://cloud.example.org/.well-known/openid-configuration';
const OPTIONS = {
  body: undefined,
  headers: { accept: 'application/json' },
  method: 'GET',
  redirect: 'manual' as const,
  signal: undefined,
};

function redirect(location: string, status = 301): Response {
  return new Response(null, { status, headers: { Location: location } });
}

function ok(): Response {
  return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
}

describe('discoveryFetch', () => {
  it('follows a same-origin redirect of the discovery document', async () => {
    const fetchImpl = vi
      .fn<CustomFetch>()
      .mockResolvedValueOnce(redirect('/index.php/.well-known/openid-configuration'))
      .mockResolvedValueOnce(ok());

    const res = await discoveryFetch(ISSUER, fetchImpl)(DISCOVERY, OPTIONS);

    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenLastCalledWith(
      'https://cloud.example.org/index.php/.well-known/openid-configuration',
      OPTIONS,
    );
  });

  it('uses the issuer path for the discovery document', async () => {
    const issuer = new URL('https://example.org/nextcloud');
    const fetchImpl = vi
      .fn<CustomFetch>()
      .mockResolvedValueOnce(redirect('/nextcloud/index.php/.well-known/openid-configuration', 308))
      .mockResolvedValueOnce(ok());

    const res = await discoveryFetch(issuer, fetchImpl)(
      'https://example.org/nextcloud/.well-known/openid-configuration',
      OPTIONS,
    );

    expect(res.status).toBe(200);
  });

  it('does not follow redirects of other requests', async () => {
    const fetchImpl = vi.fn<CustomFetch>().mockResolvedValue(redirect('/elsewhere'));

    const res = await discoveryFetch(ISSUER, fetchImpl)(
      'https://cloud.example.org/index.php/apps/oidc/token',
      { ...OPTIONS, method: 'POST' },
    );

    expect(res.status).toBe(301);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not follow a redirect to another origin', async () => {
    const fetchImpl = vi
      .fn<CustomFetch>()
      .mockResolvedValue(redirect('https://evil.example/.well-known/openid-configuration'));

    const res = await discoveryFetch(ISSUER, fetchImpl)(DISCOVERY, OPTIONS);

    expect(res.status).toBe(301);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('gives up after a few redirects', async () => {
    const fetchImpl = vi
      .fn<CustomFetch>()
      .mockImplementation(() => Promise.resolve(redirect('/.well-known/openid-configuration')));

    const res = await discoveryFetch(ISSUER, fetchImpl)(DISCOVERY, OPTIONS);

    expect(res.status).toBe(301);
    expect(fetchImpl).toHaveBeenCalledTimes(6);
  });
});
