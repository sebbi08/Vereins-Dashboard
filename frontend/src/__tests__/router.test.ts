import { describe, expect, it } from 'vitest';
import router from '../router';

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
});
