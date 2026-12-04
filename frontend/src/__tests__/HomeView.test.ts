import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { useAuthStore } from '../stores/auth';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { AreaKey } from 'shared';
import { NAV_ITEMS } from '../components/navItems';
import HomeView from '../views/HomeView.vue';
import { ALL_AREAS, authPinia } from './helpers/auth';
import { withPrimeVue } from './helpers/primeVue';

async function mountHome(areas: AreaKey[] = ALL_AREAS, query = '', signedIn = true) {
  const pinia = authPinia(areas);
  if (!signedIn) useAuthStore().user = null;
  const router = createRouter({
    history: createMemoryHistory(),
    routes: NAV_ITEMS.map((item) => ({ path: item.route, component: { template: '<div />' } })),
  });
  await router.push(`/${query}`);
  await router.isReady();
  const wrapper = mount(HomeView, { global: withPrimeVue({ plugins: [router, pinia] }) });
  await flushPromises();
  return wrapper;
}

describe('HomeView', () => {
  it('shows the page title', async () => {
    const wrapper = await mountHome();
    expect(wrapper.find('[data-testid="page-title"]').text()).toBe('Dashboard');
  });

  it.each([
    ['invoice', 'Invoice', ['/invoice']],
    ['donation-receipt', 'Donation Receipt', ['/donation-receipt']],
    ['instructor', 'Instructor Rent', ['/instructor']],
    ['settings', 'Settings', ['/invoice/settings', '/donation-receipt/settings']],
  ])('has a %s tile linking to its pages', async (key, title, hrefs) => {
    const wrapper = await mountHome();
    const tile = wrapper.find(`[data-testid="tile-${key}"]`);
    expect(tile.exists()).toBe(true);
    expect(tile.text()).toContain(title);
    expect(tile.findAll('a').map((a) => a.attributes('href'))).toEqual(hrefs);
  });

  it.each([
    ['/invoice', 'Invoice'],
    ['/donation-receipt', 'Donation Receipt'],
    ['/instructor', 'Instructor Rent'],
  ])('has a link to %s with text containing "%s"', async (href, sectionName) => {
    const wrapper = await mountHome();
    const link = wrapper.find(`a[href="${href}"]`);
    expect(link.text()).toContain(sectionName);
  });

  it('renders each tile title as an h3', async () => {
    const wrapper = await mountHome();
    const titles = wrapper.findAll('h3.tile__title').map((h) => h.text());
    expect(titles).toEqual([
      'Invoice',
      'Donation Receipt',
      'Instructor Rent',
      'Settings',
      'Administration',
    ]);
  });

  it('shows only the tiles of the allowed areas', async () => {
    const wrapper = await mountHome(['invoice']);
    const titles = wrapper.findAll('h3.tile__title').map((h) => h.text());
    expect(titles).toEqual(['Invoice', 'Settings']);
    const links = wrapper.find('[data-testid="tile-settings"]').findAll('a');
    expect(links.map((a) => a.attributes('href'))).toEqual(['/invoice/settings']);
    expect(wrapper.find('[data-testid="no-access"]').exists()).toBe(false);
  });

  it('links the administration tile to /admin', async () => {
    const wrapper = await mountHome(['admin']);
    const tile = wrapper.find('[data-testid="tile-admin"]');
    expect(tile.findAll('a').map((a) => a.attributes('href'))).toEqual(['/admin']);
  });

  it('warns when a page was denied', async () => {
    const wrapper = await mountHome(['invoice'], '?denied=1');
    expect(wrapper.text()).toContain("You don't have access to that page.");
  });

  it('does not warn otherwise', async () => {
    const wrapper = await mountHome(['invoice']);
    expect(wrapper.text()).not.toContain("You don't have access to that page.");
  });

  it('explains a missing access with name, username and groups', async () => {
    const wrapper = await mountHome([]);
    const box = wrapper.find('[data-testid="no-access"]');
    expect(box.text()).toContain("You don't have access to any area yet — ask an admin.");
    expect(box.text()).toContain('Signed in as Anna Beispiel (anna). Your groups: vorstand');
    expect(wrapper.findAll('h3.tile__title')).toHaveLength(0);
  });

  it('shows no access notice without a signed-in user', async () => {
    const wrapper = await mountHome([], '', false);
    expect(wrapper.find('[data-testid="no-access"]').exists()).toBe(false);
  });
});
