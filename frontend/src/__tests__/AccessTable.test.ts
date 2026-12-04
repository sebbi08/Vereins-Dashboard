import { mount } from '@vue/test-utils';
import type { AdminAccessDto } from 'shared';
import { describe, expect, it, vi } from 'vitest';
import AccessTable from '../components/admin/AccessTable.vue';
import { withPrimeVue } from './helpers/primeVue';

vi.mock('vue-router', () => ({ onBeforeRouteLeave: vi.fn() }));

const access: AdminAccessDto = {
  adminGroup: 'admin',
  groups: [
    {
      name: 'admin',
      lastSeenAt: null,
      areas: ['invoice', 'donation-receipt', 'instructor', 'admin'],
    },
    { name: 'kasse', lastSeenAt: '2026-12-01T10:00:00.000Z', areas: [] },
    { name: 'vorstand', lastSeenAt: null, areas: ['instructor'] },
  ],
};

function mountTable() {
  return mount(AccessTable, { props: { access }, global: withPrimeVue() });
}

async function addGroup(wrapper: ReturnType<typeof mountTable>, name: string) {
  await wrapper.find('[data-testid="new-group-name"]').setValue(name);
  await wrapper.find('[data-testid="add-group"]').trigger('click');
}

describe('AccessTable', () => {
  it('emits the edited table when saving', async () => {
    const wrapper = mountTable();
    await wrapper.find('[data-testid="grant-kasse-invoice"] input').setValue(true);
    await wrapper.find('[data-testid="save-access"]').trigger('click');
    expect(wrapper.emitted('save')).toEqual([
      [
        [
          { name: 'kasse', areas: ['invoice'] },
          { name: 'vorstand', areas: ['instructor'] },
        ],
      ],
    ]);
  });

  it('keeps Save disabled until something changes and again after reverting', async () => {
    const wrapper = mountTable();
    const save = wrapper.find('[data-testid="save-access"]');
    expect(save.attributes('disabled')).toBeDefined();
    const box = () => wrapper.find('[data-testid="grant-kasse-invoice"] input');
    await box().setValue(true);
    expect(save.attributes('disabled')).toBeUndefined();
    await box().setValue(false);
    expect(save.attributes('disabled')).toBeDefined();
  });

  it('shows the admin group first, labelled and locked with every area', () => {
    const wrapper = mountTable();
    expect(wrapper.find('[data-testid="access-table"]').text()).toContain(
      'admin (always all areas)',
    );
    for (const area of ['invoice', 'donation-receipt', 'instructor', 'admin']) {
      const box = wrapper.find(`[data-testid="grant-admin-${area}"] input`);
      expect(box.attributes('disabled')).toBeDefined();
      expect((box.element as HTMLInputElement).checked).toBe(true);
    }
    expect(wrapper.find('[data-testid="remove-admin"]').exists()).toBe(false);
  });

  it('adds a group without areas', async () => {
    const wrapper = mountTable();
    await addGroup(wrapper, ' trainer ');
    expect(wrapper.find('[data-testid="grant-trainer-invoice"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="add-group-error"]').exists()).toBe(false);
    await wrapper.find('[data-testid="save-access"]').trigger('click');
    expect(wrapper.emitted('save')?.[0][0]).toContainEqual({ name: 'trainer', areas: [] });
  });

  it.each([['   '], ['kasse'], ['admin']])('rejects the name "%s"', async (name) => {
    const wrapper = mountTable();
    await addGroup(wrapper, name);
    expect(wrapper.find('[data-testid="add-group-error"]').exists()).toBe(true);
    expect(wrapper.findAll('tbody tr')).toHaveLength(3);
    expect(wrapper.find('[data-testid="save-access"]').attributes('disabled')).toBeDefined();
  });

  it('removes a group', async () => {
    const wrapper = mountTable();
    await wrapper.find('[data-testid="remove-kasse"]').trigger('click');
    await wrapper.find('[data-testid="save-access"]').trigger('click');
    expect(wrapper.emitted('save')?.[0][0]).toEqual([{ name: 'vorstand', areas: ['instructor'] }]);
  });

  it('resets to a new access prop after saving', async () => {
    const wrapper = mountTable();
    await wrapper.find('[data-testid="remove-kasse"]').trigger('click');
    await wrapper.setProps({
      access: { ...access, groups: [access.groups[0], access.groups[2]] },
    });
    expect(wrapper.find('[data-testid="save-access"]').attributes('disabled')).toBeDefined();
  });
});
