import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import { loginUrl } from '../stores/auth';
import SignedOutView from '../views/SignedOutView.vue';
import { withPrimeVue } from './helpers/primeVue';

async function mountAt(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/signed-out', component: SignedOutView }],
  });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(SignedOutView, { global: withPrimeVue({ plugins: [router] }) });
  await flushPromises();
  return wrapper;
}

describe('SignedOutView', () => {
  const assign = vi.fn();

  beforeEach(() => {
    assign.mockReset();
    vi.stubGlobal('location', { ...window.location, assign });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says the user is signed out', async () => {
    const wrapper = await mountAt('/signed-out');
    expect(wrapper.text()).toContain('You are signed out.');
    expect(wrapper.text()).not.toContain('Sign-in failed');
  });

  it('says the sign-in failed after a failed login', async () => {
    const wrapper = await mountAt('/signed-out?error=login-failed');
    expect(wrapper.text()).toContain('Sign-in failed. Try again later or tell an admin.');
    expect(wrapper.text()).not.toContain('You are signed out.');
  });

  it.each(['/signed-out', '/signed-out?error=login-failed'])(
    'signs in again from %s',
    async (path) => {
      const wrapper = await mountAt(path);
      await wrapper.find('[data-testid="sign-in-again"]').trigger('click');
      expect(assign).toHaveBeenCalledWith(loginUrl('/'));
    },
  );
});
