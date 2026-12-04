import { flushPromises, mount } from '@vue/test-utils';
import type { AreaKey } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import AppSidebar from '../components/AppSidebar.vue';
import { activeNavKey, NAV_ITEMS, visibleNavItems } from '../components/navItems';
import { useThemeMode } from '../composables/useThemeMode';
import { useAuthStore } from '../stores/auth';
import { ALL_AREAS, authPinia } from './helpers/auth';
import { withPrimeVue } from './helpers/primeVue';

const { confirmAction, hasUnsavedChanges, discardUnsavedChanges } = vi.hoisted(() => ({
  confirmAction: vi.fn(),
  hasUnsavedChanges: vi.fn(() => false),
  discardUnsavedChanges: vi.fn(),
}));
vi.mock('../composables/useConfirmAction', () => ({
  useConfirmAction: () => ({ confirmAction }),
}));
vi.mock('../composables/useUnsavedChangesGuard', () => ({
  hasUnsavedChanges,
  discardUnsavedChanges,
}));

const Blank = { template: '<div />' };

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      ...NAV_ITEMS.map((item) => ({ path: item.route, component: Blank })),
      { path: '/invoice/:id', component: Blank },
      { path: '/invoice/draft/:draftId', component: Blank },
      { path: '/signed-out', component: Blank },
    ],
  });
}

async function mountAt(
  path: string,
  props: Record<string, unknown> = {},
  areas: AreaKey[] = ALL_AREAS,
  signedIn = true,
) {
  const pinia = authPinia(areas);
  if (!signedIn) useAuthStore().user = null;
  const router = makeRouter();
  await router.push(path);
  await router.isReady();
  const wrapper = mount(AppSidebar, { props, global: withPrimeVue({ plugins: [router, pinia] }) });
  await flushPromises();
  return { wrapper, router };
}

describe('activeNavKey', () => {
  it.each([
    ['/', 'dashboard'],
    ['/invoice', 'invoice'],
    ['/invoice/12', 'invoice'],
    ['/invoice/draft/5', 'invoice'],
    ['/invoice/settings', 'invoice-settings'],
    ['/donation-receipt/settings', 'donation-receipt-settings'],
    ['/donation-receipt/3/revision', 'donation-receipt'],
    ['/instructor/new', 'instructor'],
    ['/unknown', null],
  ])('maps %s to %s', (path, key) => {
    expect(activeNavKey(path)).toBe(key);
  });

  it('does not treat /invoices as /invoice', () => {
    expect(activeNavKey('/invoices')).toBeNull();
  });
});

describe('visibleNavItems', () => {
  it('keeps entries without an area and those of the given areas', () => {
    const keys = visibleNavItems(['instructor']).map((item) => item.key);
    expect(keys).toEqual(['dashboard', 'instructor']);
  });
});

describe('AppSidebar', () => {
  beforeEach(() => {
    localStorage.clear();
    confirmAction.mockReset();
    hasUnsavedChanges.mockReset().mockReturnValue(false);
    discardUnsavedChanges.mockReset();
  });

  afterEach(() => {
    useThemeMode().setMode('system');
    document.documentElement.classList.remove('app-dark');
  });

  it('renders a link for every entry with its route as href', async () => {
    const { wrapper } = await mountAt('/');
    for (const item of NAV_ITEMS) {
      const link = wrapper.find(`[data-testid="nav-${item.key}"]`);
      expect(link.exists()).toBe(true);
      expect(link.attributes('href')).toBe(item.route);
      expect(link.text()).toContain(item.label);
    }
  });

  it('highlights only the most specific entry', async () => {
    const { wrapper } = await mountAt('/invoice/settings');
    const active = wrapper.findAll('.app-nav__link--active');
    expect(active).toHaveLength(1);
    expect(active[0].attributes('data-testid')).toBe('nav-invoice-settings');
  });

  it('navigates when a link is clicked', async () => {
    const { wrapper, router } = await mountAt('/');
    await wrapper.find('[data-testid="nav-instructor"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/instructor');
    expect(wrapper.emitted('navigate')).toBeUndefined();
  });

  it('wraps the menu in a labelled nav landmark', async () => {
    const { wrapper } = await mountAt('/');
    const nav = wrapper.find('nav');
    expect(nav.attributes('aria-label')).toBe('Main navigation');
    expect(nav.find('[data-testid="nav-invoice"]').exists()).toBe(true);
  });

  it('marks exactly the active link with aria-current=page', async () => {
    const { wrapper } = await mountAt('/invoice/settings');
    const current = wrapper.findAll('[aria-current]');
    expect(current).toHaveLength(1);
    expect(current[0].attributes('data-testid')).toBe('nav-invoice-settings');
    expect(current[0].attributes('aria-current')).toBe('page');
  });

  it('switches the color mode with the theme toggle', async () => {
    const { wrapper } = await mountAt('/');
    const toggle = wrapper.find('[data-testid="theme-toggle"]');
    const dark = toggle.findAll('button').find((b) => b.text().includes('Dark'))!;

    await dark.trigger('click');

    expect(document.documentElement.classList.contains('app-dark')).toBe(true);
    expect(localStorage.getItem('mv-theme')).toBe('dark');
  });

  it('shows brand and version', async () => {
    const { wrapper } = await mountAt('/');
    expect(wrapper.text()).toContain('MV Dashboard');
    expect(wrapper.find('p.app-nav__version').text()).toContain('Version');
  });

  it('shows only the entries of the allowed areas', async () => {
    const { wrapper } = await mountAt('/', {}, ['invoice']);
    expect(wrapper.find('[data-testid="nav-invoice"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="nav-invoice-settings"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="nav-dashboard"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="nav-donation-receipt"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="nav-instructor"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="nav-admin"]').exists()).toBe(false);
  });

  it('shows the administration entry only to admins', async () => {
    const { wrapper } = await mountAt('/');
    expect(wrapper.find('[data-testid="nav-admin"]').text()).toContain('Administration');
  });

  it('shows the user name and signs out', async () => {
    const { wrapper } = await mountAt('/');
    const logout = vi.spyOn(useAuthStore(), 'logout').mockResolvedValue();
    expect(wrapper.text()).toContain('Anna Beispiel');
    await wrapper.find('[data-testid="sign-out"]').trigger('click');
    expect(logout).toHaveBeenCalled();
  });

  it('asks before signing out with unsaved changes and stays when the user keeps editing', async () => {
    const { wrapper } = await mountAt('/');
    const logout = vi.spyOn(useAuthStore(), 'logout').mockResolvedValue();
    hasUnsavedChanges.mockReturnValue(true);
    confirmAction.mockResolvedValue(false);

    await wrapper.find('[data-testid="sign-out"]').trigger('click');
    await flushPromises();

    expect(confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('unsaved changes') }),
    );
    expect(discardUnsavedChanges).not.toHaveBeenCalled();
    expect(logout).not.toHaveBeenCalled();
  });

  it('signs out with unsaved changes once the user discards them', async () => {
    const { wrapper } = await mountAt('/');
    const logout = vi.spyOn(useAuthStore(), 'logout').mockResolvedValue();
    hasUnsavedChanges.mockReturnValue(true);
    confirmAction.mockResolvedValue(true);

    await wrapper.find('[data-testid="sign-out"]').trigger('click');
    await flushPromises();

    expect(discardUnsavedChanges).toHaveBeenCalled();
    expect(logout).toHaveBeenCalled();
  });

  it('signs out without asking when nothing is unsaved', async () => {
    const { wrapper } = await mountAt('/');
    const logout = vi.spyOn(useAuthStore(), 'logout').mockResolvedValue();

    await wrapper.find('[data-testid="sign-out"]').trigger('click');
    await flushPromises();

    expect(confirmAction).not.toHaveBeenCalled();
    expect(logout).toHaveBeenCalled();
  });

  it('hides the navigation without a signed-in user', async () => {
    const { wrapper } = await mountAt('/signed-out', {}, [], false);
    expect(wrapper.find('nav').exists()).toBe(false);
    expect(wrapper.find('[data-testid="nav-dashboard"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="sign-out"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="theme-toggle"]').exists()).toBe(true);
  });

  it('can hide the brand', async () => {
    const { wrapper } = await mountAt('/', { showBrand: false });
    expect(wrapper.find('.app-nav__brand').exists()).toBe(false);
  });
});
