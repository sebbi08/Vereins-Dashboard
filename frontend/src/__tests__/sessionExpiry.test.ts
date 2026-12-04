import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('installSessionExpiryHandler', () => {
  let status = 200;
  const redirect = vi.fn();
  const original = window.fetch;
  let install: typeof import('../utils/sessionExpiry').installSessionExpiryHandler;

  beforeEach(async () => {
    vi.resetModules();
    redirect.mockReset();
    status = 200;
    window.fetch = vi.fn(() => Promise.resolve({ status } as Response)) as typeof fetch;
    window.history.pushState({}, '', '/invoice/3');
    ({ installSessionExpiryHandler: install } = await import('../utils/sessionExpiry'));
    install(redirect);
  });

  afterEach(() => {
    window.fetch = original;
    window.history.pushState({}, '', '/');
  });

  it('sends the user to the login on a 401 from the API, once', async () => {
    status = 401;
    await fetch('/api/invoice');
    await fetch('/api/invoice');
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith('/api/auth/login?returnTo=%2Finvoice%2F3');
  });

  it('still returns the response to the caller', async () => {
    status = 401;
    expect((await fetch('/api/invoice')).status).toBe(401);
  });

  it('ignores the auth endpoints', async () => {
    status = 401;
    await fetch('/api/auth/me');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('ignores a 403', async () => {
    status = 403;
    await fetch('/api/invoice');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('ignores other hosts', async () => {
    status = 401;
    await fetch('https://example.org/api/invoice');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('wraps fetch only once', () => {
    const wrapped = window.fetch;
    install(redirect);
    expect(window.fetch).toBe(wrapped);
  });
});
