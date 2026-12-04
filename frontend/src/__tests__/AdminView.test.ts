import { flushPromises, mount } from '@vue/test-utils';
import type { AdminAccessDto, SmtpSettings } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminView from '../views/AdminView.vue';
import { withPrimeVue } from './helpers/primeVue';

const { notify } = vi.hoisted(() => ({
  notify: { success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('vue-router', () => ({ onBeforeRouteLeave: vi.fn() }));
vi.mock('../composables/useNotify', () => ({ useNotify: () => notify }));

const access: AdminAccessDto = {
  adminGroup: 'admin',
  groups: [
    {
      name: 'admin',
      lastSeenAt: null,
      areas: ['invoice', 'donation-receipt', 'instructor', 'admin'],
    },
    { name: 'kasse', lastSeenAt: null, areas: [] },
  ],
};
const smtp: SmtpSettings = {
  smtpHost: 'smtp.example.org',
  smtpPort: '587',
  smtpUser: 'user',
  smtpPassword: 'secret',
  smtpSecure: 'true',
};

type Reply = { status: number; body?: unknown };
let replies: Record<string, Reply>;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const key = `${init?.method ?? 'GET'} ${url}`;
  const reply = replies[key];
  if (!reply) throw new Error(`Unexpected fetch: ${key}`);
  return {
    ok: reply.status < 400,
    status: reply.status,
    json: () => Promise.resolve(reply.body),
  } as Response;
});

function bodyOf(key: string): unknown {
  const call = fetchMock.mock.calls.find(
    ([url, init]) => `${init?.method ?? 'GET'} ${url}` === key,
  );
  return JSON.parse(String(call?.[1]?.body));
}

async function mountView() {
  const wrapper = mount(AdminView, { global: withPrimeVue() });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  replies = {
    'GET /api/admin/access': { status: 200, body: access },
    'GET /api/admin/smtp': { status: 200, body: smtp },
  };
  fetchMock.mockClear();
  Object.values(notify).forEach((fn) => fn.mockReset());
  vi.stubGlobal('fetch', fetchMock);
});

describe('AdminView', () => {
  it('loads the access table and the SMTP settings', async () => {
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="page-title"]').text()).toBe('Administration');
    expect(wrapper.text()).toContain('Group access');
    expect(wrapper.text()).toContain('Email server (SMTP)');
    expect(wrapper.find('[data-testid="grant-kasse-invoice"]').exists()).toBe(true);
    expect((wrapper.find('#smtp-host').element as HTMLInputElement).value).toBe('smtp.example.org');
  });

  it('saves the table with PUT and shows a toast', async () => {
    replies['PUT /api/admin/access'] = {
      status: 200,
      body: {
        ...access,
        groups: [access.groups[0], { name: 'kasse', lastSeenAt: null, areas: ['invoice'] }],
      },
    };
    const wrapper = await mountView();
    await wrapper.find('[data-testid="grant-kasse-invoice"] input').setValue(true);
    await wrapper.find('[data-testid="save-access"]').trigger('click');
    await flushPromises();
    expect(bodyOf('PUT /api/admin/access')).toEqual({
      groups: [{ name: 'kasse', areas: ['invoice'] }],
    });
    expect(notify.success).toHaveBeenCalledWith('Access saved');
    expect(wrapper.find('[data-testid="save-access"]').attributes('disabled')).toBeDefined();
  });

  it('shows the server error on a 400', async () => {
    replies['PUT /api/admin/access'] = { status: 400, body: { error: 'Invalid group name' } };
    const wrapper = await mountView();
    await wrapper.find('[data-testid="grant-kasse-invoice"] input').setValue(true);
    await wrapper.find('[data-testid="save-access"]').trigger('click');
    await flushPromises();
    expect(notify.error).toHaveBeenCalledWith('Invalid group name');
    expect(notify.success).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="save-access"]').attributes('disabled')).toBeUndefined();
  });

  it('reports a failed access load', async () => {
    replies['GET /api/admin/access'] = { status: 500, body: {} };
    const wrapper = await mountView();
    expect(notify.error).toHaveBeenCalledWith('Error loading group access');
    expect(wrapper.find('[data-testid="access-load-error"]').exists()).toBe(true);
  });

  it('saves the SMTP settings', async () => {
    replies['PUT /api/admin/smtp'] = { status: 200, body: smtp };
    const wrapper = await mountView();
    const save = wrapper.find('[data-testid="save-smtp"]');
    expect(save.attributes('disabled')).toBeDefined();
    await wrapper.find('#smtp-host').setValue('mail.example.org');
    await save.trigger('click');
    await flushPromises();
    expect(bodyOf('PUT /api/admin/smtp')).toEqual({ ...smtp, smtpHost: 'mail.example.org' });
    expect(notify.success).toHaveBeenCalledWith('SMTP settings saved');
  });

  it('shows the server error when saving SMTP settings fails', async () => {
    replies['PUT /api/admin/smtp'] = { status: 400, body: { error: 'Invalid port' } };
    const wrapper = await mountView();
    await wrapper.find('#smtp-port').setValue('x');
    await wrapper.find('[data-testid="save-smtp"]').trigger('click');
    await flushPromises();
    expect(notify.error).toHaveBeenCalledWith('Invalid port');
  });
});
