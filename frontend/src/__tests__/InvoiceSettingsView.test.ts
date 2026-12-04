import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type { InvoiceEmailSettings, InvoiceRecipientDto, TemplateDto } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRoute, useRouter } from 'vue-router';
import RecipientEditDialog from '../components/RecipientEditDialog.vue';
import TemplateCard from '../components/TemplateCard.vue';
import { useAppStore } from '../stores/app';
import InvoiceSettingsView from '../views/InvoiceSettingsView.vue';
import { withPrimeVue } from './helpers/primeVue';

const { notify } = vi.hoisted(() => ({
  notify: { success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('vue-router', () => ({ useRoute: vi.fn(), useRouter: vi.fn() }));
vi.mock('../composables/useNotify', () => ({ useNotify: () => notify }));
const { confirmAction } = vi.hoisted(() => ({ confirmAction: vi.fn() }));
vi.mock('../composables/useConfirmAction', () => ({
  useConfirmAction: () => ({ confirmAction }),
}));

interface ViewVM {
  emailSettings: InvoiceEmailSettings;
  recipients: InvoiceRecipientDto[];
}

const template: TemplateDto = {
  id: 1,
  type: 'RECHNUNG',
  version: 2,
  fileName: 'r.docx',
  active: true,
  uploadedAt: '2026-10-01T10:00:00.000Z',
};

const recipients: InvoiceRecipientDto[] = [
  {
    id: 1,
    name: 'Anna Alt',
    street: 'Hauptstr. 1',
    city: 'Berlin',
    email: 'anna@x.de',
    salutation: null,
    accountHolder: null,
    iban: null,
    bic: null,
    mandateReference: null,
    mandateSignatureDate: null,
  },
  {
    id: 2,
    name: 'Bernd Bach',
    street: 'Weg 2',
    city: 'Hamburg',
    email: null,
    salutation: 'Herr',
    accountHolder: null,
    iban: null,
    bic: null,
    mandateReference: null,
    mandateSignatureDate: null,
  },
];

const emailSettings: InvoiceEmailSettings = {
  emailSubject: 'Rechnung {number}',
  emailBody: 'Hallo',
  emailTestAddress: 'test@example.org',
};

const creditor = {
  name: 'Musikverein Test e.V.',
  iban: 'DE89370400440532013000',
  bic: '',
  creditorId: 'DE98ZZZ09999999999',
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

function bodyOf(key: string): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(
    ([url, init]) => `${init?.method ?? 'GET'} ${url}` === key,
  );
  return JSON.parse(String(call?.[1]?.body));
}

async function mountView(): Promise<VueWrapper> {
  const wrapper = mount(InvoiceSettingsView, { attachTo: document.body, global: withPrimeVue() });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  replies = {
    'GET /api/templates': { status: 200, body: [template] },
    'GET /api/email-settings': { status: 200, body: emailSettings },
    'GET /api/email-settings/mode': { status: 200, body: { mode: 'development' } },
    'GET /api/invoice-recipient?all=true': { status: 200, body: recipients },
    'GET /api/settings/direct-debit': { status: 200, body: creditor },
  };
  fetchMock.mockClear();
  confirmAction.mockReset().mockResolvedValue(true);
  Object.values(notify).forEach((fn) => fn.mockReset());
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(useRoute).mockReturnValue({ query: {} } as unknown as ReturnType<typeof useRoute>);
  vi.mocked(useRouter).mockReturnValue({ back: vi.fn() } as unknown as ReturnType<
    typeof useRouter
  >);
  setActivePinia(createPinia());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('InvoiceSettingsView', () => {
  it('shows heading, tabs and the invoice template card', async () => {
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="page-title"]').text()).toBe('Invoice Settings');
    expect(wrapper.text()).toContain('Template & preview');
    expect(wrapper.text()).toContain('Email');
    expect(wrapper.text()).toContain('Recipients');
    const card = wrapper.findComponent(TemplateCard);
    expect(card.props()).toMatchObject({
      type: 'RECHNUNG',
      label: 'Invoice (.docx)',
      accept: '.docx',
    });
    expect(card.props('template')).toEqual(template);
  });

  it('reloads templates and the store after an upload', async () => {
    const wrapper = await mountView();
    const checkTemplates = vi.spyOn(useAppStore(), 'checkTemplates').mockResolvedValue();
    fetchMock.mockClear();

    wrapper.findComponent(TemplateCard).vm.$emit('uploaded');
    await flushPromises();

    expect(fetchMock.mock.calls.map(([url]) => url)).toContain('/api/templates');
    expect(checkTemplates).toHaveBeenCalled();
  });

  it('still refreshes the store when reloading the template fails after an upload', async () => {
    const wrapper = await mountView();
    const checkTemplates = vi.spyOn(useAppStore(), 'checkTemplates').mockResolvedValue();
    delete replies['GET /api/templates'];
    notify.error.mockReset();

    wrapper.findComponent(TemplateCard).vm.$emit('uploaded');
    await flushPromises();

    expect(notify.error).toHaveBeenCalledWith('Error loading template');
    expect(checkTemplates).toHaveBeenCalled();
  });

  it('reports a rejected template list', async () => {
    replies['GET /api/templates'] = { status: 500, body: {} };
    await mountView();
    expect(notify.error).toHaveBeenCalledWith('Error loading template');
  });

  it('loads and saves the email settings', async () => {
    replies['PUT /api/email-settings'] = { status: 200, body: {} };
    const wrapper = await mountView();
    expect((wrapper.vm as unknown as ViewVM).emailSettings.emailSubject).toBe('Rechnung {number}');
    expect(wrapper.find('[data-testid="env-mode"]').text()).toBe('DEV');

    await wrapper.find('#email-subject').setValue('Neu {number}');
    await wrapper.find('[data-testid="save-email"]').trigger('click');
    await flushPromises();

    expect(bodyOf('PUT /api/email-settings')).toEqual({
      emailSubject: 'Neu {number}',
      emailBody: 'Hallo',
      emailTestAddress: 'test@example.org',
    });
    expect(notify.success).toHaveBeenCalledWith('Email settings saved');
  });

  it('has no SMTP fields on the email tab', async () => {
    const wrapper = await mountView();
    expect(wrapper.find('#smtp-host').exists()).toBe(false);
    expect(wrapper.find('#smtp-password').exists()).toBe(false);
    expect(wrapper.find('#smtp-secure').exists()).toBe(false);
  });

  it('reports a failed save', async () => {
    replies['PUT /api/email-settings'] = { status: 500, body: {} };
    const wrapper = await mountView();
    await wrapper.find('[data-testid="save-email"]').trigger('click');
    await flushPromises();
    expect(notify.error).toHaveBeenCalledWith('Error saving email settings');
  });

  it.each([
    ['a failed response', { status: 500, body: {} }],
    ['a network error', undefined],
  ] as const)('blocks saving email settings after %s on load', async (_name, reply) => {
    if (reply) replies['GET /api/email-settings'] = reply;
    else delete replies['GET /api/email-settings'];
    replies['PUT /api/email-settings'] = { status: 200, body: {} };
    replies['POST /api/email-settings/test'] = { status: 200, body: { message: 'Sent' } };
    const wrapper = await mountView();

    expect(notify.error).toHaveBeenCalledWith('Error loading email settings');
    expect(wrapper.find('[data-testid="email-load-error"]').text()).toContain(
      'Email settings could not be loaded. Reload the page to try again.',
    );
    const save = wrapper.find('[data-testid="save-email"]');
    expect(save.attributes('disabled')).toBeDefined();
    await save.trigger('click');
    await wrapper.vm.$nextTick();
    (wrapper.vm as unknown as { saveEmailSettings: () => Promise<void> }).saveEmailSettings();
    await flushPromises();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);

    const test = wrapper.find('[data-testid="test-email"]');
    expect(test.attributes('disabled')).toBeUndefined();
    await test.trigger('click');
    await flushPromises();
    expect(notify.success).toHaveBeenCalledWith('Sent');
  });

  it('shows no email load error after a successful load', async () => {
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="email-load-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="save-email"]').attributes('disabled')).toBeUndefined();
  });

  it.each([
    [
      { status: 200, body: { message: 'Sent to test@example.org' } },
      'success',
      'Sent to test@example.org',
    ],
    [{ status: 500, body: { error: 'Auth failed' } }, 'error', 'Auth failed'],
  ] as const)('sends a test email (%#)', async (reply, kind, message) => {
    replies['POST /api/email-settings/test'] = reply;
    const wrapper = await mountView();
    await wrapper.find('[data-testid="test-email"]').trigger('click');
    await flushPromises();
    expect(notify[kind]).toHaveBeenCalledWith(message);
  });

  it('uses the singular for a single recipient', async () => {
    replies['GET /api/invoice-recipient?all=true'] = { status: 200, body: [recipients[0]] };
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="recipient-count"]').text()).toBe('1 recipient');
    expect(wrapper.find('[data-testid="recipient-search"]').attributes('placeholder')).toBe(
      'Search recipients…',
    );
  });

  it('lists and searches recipients', async () => {
    const wrapper = await mountView();
    expect(wrapper.findAll('.recipient-row')).toHaveLength(2);
    expect(wrapper.find('[data-testid="recipient-count"]').text()).toBe('2 recipients');

    await wrapper.find('[data-testid="recipient-search"]').setValue('hamburg');
    await flushPromises();

    expect(wrapper.findAll('.recipient-row')).toHaveLength(1);
    expect(wrapper.find('[data-testid="recipient-count"]').text()).toBe('1 of 2 recipients');
  });

  it('opens the edit dialog from a row click and the edit button', async () => {
    const wrapper = await mountView();
    const dialog = () => wrapper.findComponent(RecipientEditDialog);
    expect(dialog().props('visible')).toBe(false);

    await wrapper.findAll('.recipient-row')[1].trigger('click');
    expect(dialog().props('visible')).toBe(true);
    expect(dialog().props('recipient')).toEqual(recipients[1]);

    dialog().vm.$emit('update:visible', false);
    await flushPromises();
    expect(dialog().props('visible')).toBe(false);

    await wrapper.find('[data-testid="edit-recipient-1"]').trigger('click');
    expect(dialog().props('visible')).toBe(true);
    expect(dialog().props('recipient')).toEqual(recipients[0]);
  });

  it('replaces the row with the saved recipient', async () => {
    const wrapper = await mountView();
    await wrapper.find('[data-testid="edit-recipient-2"]').trigger('click');
    wrapper
      .findComponent(RecipientEditDialog)
      .vm.$emit('saved', { ...recipients[1], city: 'Bremen' });
    await flushPromises();

    expect((wrapper.vm as unknown as ViewVM).recipients[1].city).toBe('Bremen');
    expect(wrapper.text()).toContain('Bremen');
    expect(notify.success).toHaveBeenCalledWith('Recipient saved');
  });

  it('does not open the dialog when deleting', async () => {
    replies['DELETE /api/invoice-recipient/2'] = { status: 204 };
    const wrapper = await mountView();
    await wrapper.find('[data-testid="delete-recipient-2"]').trigger('click');
    await flushPromises();
    expect(wrapper.findComponent(RecipientEditDialog).props('visible')).toBe(false);
  });

  it('shows a direct debit check for recipients with complete bank details', async () => {
    replies['GET /api/invoice-recipient?all=true'] = {
      status: 200,
      body: [
        {
          ...recipients[0],
          accountHolder: 'Anna Alt',
          iban: 'DE89370400440532013000',
          mandateReference: 'MV-1',
          mandateSignatureDate: '2024-03-01',
        },
        recipients[1],
      ],
    };
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="direct-debit-ok-1"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="direct-debit-ok-2"]').exists()).toBe(false);
  });

  it('no longer offers inline row editing', async () => {
    const wrapper = await mountView();
    const table = wrapper.find('[data-testid="recipients-table"]');
    expect(table.find('.p-datatable-row-editor-init').exists()).toBe(false);
    const headers = table.findAll('th').map((th) => th.text());
    expect(headers).toEqual(['Name', 'City', 'Email', 'Direct debit', '']);
  });

  it('says what a template change affects', async () => {
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="email-template-hint"]').text()).toBe(
      'Changes apply to new drafts and invoices. Existing ones keep their text until it is reset from the template.',
    );
  });

  it('asks to save edited email settings before sending a test email', async () => {
    replies['PUT /api/email-settings'] = { status: 200, body: {} };
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="test-email"]').attributes('disabled')).toBeUndefined();

    await wrapper.find('#email-subject').setValue('Neu {number}');
    expect(wrapper.find('[data-testid="test-email"]').attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="test-email-hint"]').text()).toBe(
      'Save the settings to test them.',
    );

    await wrapper.find('[data-testid="save-email"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="test-email"]').attributes('disabled')).toBeUndefined();
  });

  describe('deleting a recipient', () => {
    it('deletes a recipient after confirmation and removes the row', async () => {
      replies['DELETE /api/invoice-recipient/2'] = { status: 204 };
      const wrapper = await mountView();
      const name = recipients[1].name;

      await wrapper.find('[data-testid="delete-recipient-2"]').trigger('click');
      await flushPromises();

      expect(confirmAction).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining(name) }),
      );
      expect(wrapper.findAll('.recipient-row')).toHaveLength(1);
      expect(notify.success).toHaveBeenCalledWith('Recipient deleted');
    });

    it('explains why a recipient in use is kept', async () => {
      replies['DELETE /api/invoice-recipient/1'] = {
        status: 409,
        body: { error: 'This recipient has invoices and cannot be deleted' },
      };
      const wrapper = await mountView();

      await wrapper.find('[data-testid="delete-recipient-1"]').trigger('click');
      await flushPromises();

      expect(notify.error).toHaveBeenCalledWith(
        'This recipient has invoices and cannot be deleted',
      );
      expect(wrapper.findAll('.recipient-row')).toHaveLength(2);
    });
  });

  describe('initial tab', () => {
    function activeTab(wrapper: VueWrapper) {
      return wrapper.find('[role="tab"][aria-selected="true"]').text();
    }

    it('opens the template tab by default', async () => {
      expect(activeTab(await mountView())).toContain('Template');
    });

    it('opens the tab named in the query', async () => {
      vi.mocked(useRoute).mockReturnValue({
        query: { tab: 'direct-debit' },
      } as unknown as ReturnType<typeof useRoute>);
      expect(activeTab(await mountView())).toBe('Direct debit');
    });

    it('falls back to the template tab for an unknown value', async () => {
      vi.mocked(useRoute).mockReturnValue({
        query: { tab: 'nope' },
      } as unknown as ReturnType<typeof useRoute>);
      expect(activeTab(await mountView())).toContain('Template');
    });
  });

  describe('direct debit settings', () => {
    function input(wrapper: VueWrapper, id: string) {
      return wrapper.find(`#${id}`);
    }

    it('loads and saves the direct debit settings', async () => {
      replies['PUT /api/settings/direct-debit'] = { status: 200, body: creditor };
      const wrapper = await mountView();
      expect((input(wrapper, 'dd-name').element as HTMLInputElement).value).toBe(creditor.name);
      expect((input(wrapper, 'dd-iban').element as HTMLInputElement).value).toBe(creditor.iban);
      expect((input(wrapper, 'dd-creditor-id').element as HTMLInputElement).value).toBe(
        creditor.creditorId,
      );

      await input(wrapper, 'dd-bic').setValue('COBADEFFXXX');
      await wrapper.find('[data-testid="save-direct-debit"]').trigger('click');
      await flushPromises();

      expect(bodyOf('PUT /api/settings/direct-debit')).toEqual({
        ...creditor,
        bic: 'COBADEFFXXX',
      });
      expect(notify.success).toHaveBeenCalledWith('Direct debit settings saved');
    });

    it('shows the server message when the settings are rejected', async () => {
      replies['PUT /api/settings/direct-debit'] = {
        status: 400,
        body: { error: 'Club IBAN is invalid' },
      };
      const wrapper = await mountView();
      await wrapper.find('[data-testid="save-direct-debit"]').trigger('click');
      await flushPromises();
      expect(notify.error).toHaveBeenCalledWith('Club IBAN is invalid');
      expect(notify.success).not.toHaveBeenCalled();
    });
  });
});
