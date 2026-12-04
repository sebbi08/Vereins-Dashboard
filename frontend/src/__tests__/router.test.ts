import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import router from '../router';
import { loginUrl } from '../stores/auth';
import { authPinia } from './helpers/auth';

describe('router', () => {
  it('shows the not-found page for an unknown address', () => {
    const resolved = router.resolve('/no/such/page');
    expect(resolved.name).toBe('not-found');
  });

  it('still resolves the known pages', () => {
    expect(router.resolve('/invoice/new').name).not.toBe('not-found');
    expect(router.resolve('/settings').name).not.toBe('not-found');
  });

  it('loads every page except the start page only when it is opened', () => {
    const lazy = router
      .getRoutes()
      .filter((route) => route.name !== 'home' && route.components?.default)
      .map((route) => [route.path, typeof route.components!.default]);
    expect(lazy.length).toBeGreaterThan(5);
    expect(lazy.filter(([, kind]) => kind !== 'function')).toEqual([]);
  });

  it('opens the booking import, not an invoice called "payment-import"', () => {
    expect(router.resolve('/invoice/payment-import').name).toBe('invoice-payment-import');
  });

  it('opens the direct debit page, not an invoice called "direct-debit"', () => {
    expect(router.resolve('/invoice/direct-debit').name).toBe('invoice-direct-debit');
  });

  describe('area guard', () => {
    it('sends a user without the area to the start page with a notice', async () => {
      authPinia(['invoice']);
      await router.push('/');
      await router.push('/donation-receipt');
      expect(router.currentRoute.value.name).toBe('home');
      expect(router.currentRoute.value.query).toEqual({ denied: '1' });
    });

    it('lets a user with the area in', async () => {
      authPinia(['invoice']);
      await router.push('/invoice/new');
      expect(router.currentRoute.value.name).toBe('invoice-new');
    });

    it('opens /signed-out without any area', async () => {
      authPinia([]);
      await router.push('/signed-out');
      expect(router.currentRoute.value.name).toBe('signed-out');
    });

    describe('without a session', () => {
      const assign = vi.fn();

      afterEach(() => {
        assign.mockReset();
        vi.unstubAllGlobals();
      });

      it('sends the browser to the login with the target as return address', async () => {
        authPinia([]);
        await router.push('/signed-out');
        setActivePinia(createPinia());
        vi.stubGlobal('location', { ...window.location, assign });

        await router.push('/invoice/new?x=1');

        expect(assign).toHaveBeenCalledWith(loginUrl('/invoice/new?x=1'));
        expect(router.currentRoute.value.name).toBe('signed-out');
      });

      it('sends the dashboard to the login too', async () => {
        authPinia([]);
        await router.push('/signed-out');
        setActivePinia(createPinia());
        vi.stubGlobal('location', { ...window.location, assign });

        await router.push('/');

        expect(assign).toHaveBeenCalledWith(loginUrl('/'));
        expect(router.currentRoute.value.name).toBe('signed-out');
      });

      it('opens /signed-out', async () => {
        authPinia(['invoice']);
        await router.push('/invoice');
        setActivePinia(createPinia());
        vi.stubGlobal('location', { ...window.location, assign });

        await router.push('/signed-out?error=login-failed');

        expect(assign).not.toHaveBeenCalled();
        expect(router.currentRoute.value.name).toBe('signed-out');
      });
    });

    it('gives every route except home, not-found and signed-out an area', () => {
      const open = ['home', 'not-found', 'signed-out'];
      const missing = router
        .getRoutes()
        .filter((route) => !route.redirect && !open.includes(String(route.name)))
        .filter((route) => !route.meta.area)
        .map((route) => route.path);
      expect(missing).toEqual([]);
    });
  });
});
