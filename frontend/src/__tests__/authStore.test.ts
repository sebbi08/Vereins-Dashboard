import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginUrl, useAuthStore } from '../stores/auth';

const me = {
  user: { username: 'anna', name: 'Anna Beispiel', groups: ['vorstand'] },
  areas: ['invoice'],
};

function reply(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

describe('useAuthStore', () => {
  const assign = vi.fn();

  beforeEach(() => {
    setActivePinia(createPinia());
    assign.mockReset();
    vi.stubGlobal('location', { ...window.location, assign });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('builds the login url with the encoded return path', () => {
    expect(loginUrl('/invoice/3?x=1')).toBe('/api/auth/login?returnTo=%2Finvoice%2F3%3Fx%3D1');
  });

  it('loads the user and areas from a 200', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, me)));
    const store = useAuthStore();
    expect(await store.load()).toBe('ok');
    expect(fetch).toHaveBeenCalledWith('/api/auth/me');
    expect(store.user).toEqual(me.user);
    expect(store.areas).toEqual(['invoice']);
  });

  it('reports signed-out on a 401', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(401, { error: 'Not signed in' })));
    const store = useAuthStore();
    expect(await store.load()).toBe('signed-out');
    expect(store.user).toBeNull();
  });

  it('throws on any other failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(500, {})));
    await expect(useAuthStore().load()).rejects.toThrow();
  });

  it('knows its areas', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, me)));
    const store = useAuthStore();
    await store.load();
    expect(store.hasArea('invoice')).toBe(true);
    expect(store.hasArea('admin')).toBe(false);
  });

  it('posts the logout and follows the redirect', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200, { redirectTo: '/signed-out' })));
    await useAuthStore().logout();
    expect(fetch).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
    expect(assign).toHaveBeenCalledWith('/signed-out');
  });
});
