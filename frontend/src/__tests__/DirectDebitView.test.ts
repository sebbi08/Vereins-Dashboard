import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import DatePicker from 'primevue/datepicker';
import type {
  DirectDebitCreditor,
  DirectDebitExportDto,
  DirectDebitOpenItem,
  InvoiceRecipientDto,
} from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRouter } from 'vue-router';
import RecipientEditDialog from '../components/RecipientEditDialog.vue';
import DirectDebitView from '../views/DirectDebitView.vue';
import { withPrimeVue } from './helpers/primeVue';

const { notify, confirmAction } = vi.hoisted(() => ({
  notify: { success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  confirmAction: vi.fn(),
}));

vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRouter: vi.fn(),
}));
vi.mock('../composables/useNotify', () => ({ useNotify: () => notify }));
vi.mock('../composables/useConfirmAction', () => ({
  useConfirmAction: () => ({ confirmAction }),
}));

const CREDITOR: DirectDebitCreditor = {
  name: 'Musikverein Test e.V.',
  iban: 'DE89370400440532013000',
  bic: '',
  creditorId: 'DE98ZZZ09999999999',
};

function recipient(id: number, name: string, complete: boolean): InvoiceRecipientDto {
  return {
    id,
    name,
    street: 'Hauptstr. 1',
    city: '12345 Berlin',
    email: null,
    salutation: null,
    accountHolder: complete ? name : null,
    iban: complete ? 'DE89370400440532013000' : null,
    bic: null,
    mandateReference: complete ? `M-${id}` : null,
    mandateSignatureDate: complete ? '2026-01-01' : null,
  };
}

function item(
  invoiceId: number,
  name: string,
  amountCents: number,
  complete = true,
): DirectDebitOpenItem {
  return {
    invoiceId,
    invoiceNumber: `${invoiceId} / 2026`,
    title: 'Raummiete Dezember',
    invoiceDate: '2026-12-01',
    amountCents,
    recipient: recipient(invoiceId, name, complete),
    bankDetailsComplete: complete,
  };
}

const OPEN: DirectDebitOpenItem[] = [
  item(31, 'Müller', 31200),
  item(32, 'Schmidt', 20800),
  item(33, 'Weber', 15600, false),
];

function exportDto(paid = false): DirectDebitExportDto {
  return {
    id: 5,
    messageId: 'MVD-DD-5-20261202100000',
    collectionDate: '2026-12-05',
    createdAt: '2026-12-02T10:00:00.000Z',
    totalCents: 52000,
    invoices: [
      { invoiceId: 1, invoiceNumber: '1 / 2026', recipientName: 'Anna', amountCents: 20000, paid },
      {
        invoiceId: 2,
        invoiceNumber: '2 / 2026',
        recipientName: 'Bernd',
        amountCents: 32000,
        paid: false,
      },
    ],
  };
}

type Reply = { status: number; body?: unknown };
let replies: Record<string, Reply>;
const push = vi.fn();
let savedNames: string[];

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const key = `${init?.method ?? 'GET'} ${url}`;
  const reply = replies[key];
  if (!reply) throw new Error(`Unexpected fetch: ${key}`);
  return {
    ok: reply.status < 400,
    status: reply.status,
    json: () => Promise.resolve(reply.body),
    blob: () => Promise.resolve(new Blob(['<xml/>'])),
    headers: new Headers(
      reply.status < 400
        ? { 'Content-Disposition': 'attachment; filename="sepa-lastschrift-2026-12-07.xml"' }
        : {},
    ),
  } as Response;
});

function calls(): string[] {
  return fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`);
}

function bodyOf(key: string): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(
    ([url, init]) => `${init?.method ?? 'GET'} ${url}` === key,
  );
  return JSON.parse(String(call?.[1]?.body));
}

async function mountView(): Promise<VueWrapper> {
  const wrapper = mount(DirectDebitView, {
    attachTo: document.body,
    global: withPrimeVue({
      stubs: { RouterLink: { props: ['to'], template: '<a :data-to="to"><slot /></a>' } },
    }),
  });
  await flushPromises();
  return wrapper;
}

function checkbox(wrapper: VueWrapper, invoiceId: number) {
  return wrapper.find(`[data-testid="select-${invoiceId}"] input`);
}

function downloadButton(wrapper: VueWrapper) {
  return wrapper.find('[data-testid="download-sepa"]');
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 3, 12, 0));
  replies = {
    'GET /api/direct-debit/open': { status: 200, body: OPEN },
    'GET /api/direct-debit/exports': { status: 200, body: [] },
    'GET /api/settings/direct-debit': { status: 200, body: CREDITOR },
  };
  savedNames = [];
  fetchMock.mockClear();
  push.mockReset();
  confirmAction.mockReset().mockResolvedValue(true);
  Object.values(notify).forEach((fn) => fn.mockReset());
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:xml');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    savedNames.push(this.download);
  });
  vi.mocked(useRouter).mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('DirectDebitView', () => {
  it('preselects all invoices with complete bank details and shows the total', async () => {
    const wrapper = await mountView();
    expect((checkbox(wrapper, 31).element as HTMLInputElement).checked).toBe(true);
    expect((checkbox(wrapper, 32).element as HTMLInputElement).checked).toBe(true);
    expect((checkbox(wrapper, 33).element as HTMLInputElement).checked).toBe(false);
    const summary = wrapper.find('[data-testid="selection-summary"]').text();
    expect(summary).toContain('2 selected');
    expect(summary).toContain('520,00');
    expect(downloadButton(wrapper).attributes('disabled')).toBeUndefined();
  });

  it('updates the total when an invoice is deselected', async () => {
    const wrapper = await mountView();
    await checkbox(wrapper, 32).setValue(false);
    const summary = wrapper.find('[data-testid="selection-summary"]').text();
    expect(summary).toContain('1 selected');
    expect(summary).toContain('312,00');
  });

  it('disables invoices without bank details and opens the recipient dialog', async () => {
    const wrapper = await mountView();
    expect(checkbox(wrapper, 33).attributes('disabled')).toBeDefined();
    await wrapper.find('[data-testid="bank-missing-33"]').trigger('click');
    const dialog = wrapper.findComponent(RecipientEditDialog);
    expect(dialog.props('visible')).toBe(true);
    expect(dialog.props('recipient')).toMatchObject({ id: 33, name: 'Weber' });

    replies['GET /api/direct-debit/open'] = {
      status: 200,
      body: [OPEN[0], OPEN[1], item(33, 'Weber', 15600, true)],
    };
    dialog.vm.$emit('saved', recipient(33, 'Weber', true));
    await flushPromises();
    expect(calls().filter((c) => c === 'GET /api/direct-debit/open')).toHaveLength(2);
    expect((checkbox(wrapper, 33).element as HTMLInputElement).checked).toBe(true);
    expect(wrapper.find('[data-testid="selection-summary"]').text()).toContain('3 selected');
  });

  it('defaults the collection date', async () => {
    const wrapper = await mountView();
    const picker = wrapper.findComponent(DatePicker);
    // Thursday 03.12.2026 + 3 days is Sunday, moved to Monday
    expect(picker.props('modelValue')).toEqual(new Date(2026, 11, 7));
    expect((picker.find('input').element as HTMLInputElement).value).toBe('07.12.2026');
    expect(picker.props('minDate')).toEqual(new Date(2026, 11, 4));
  });

  it('downloads the file and reloads the lists', async () => {
    replies['POST /api/direct-debit/export'] = { status: 200 };
    const wrapper = await mountView();
    await checkbox(wrapper, 32).setValue(false);
    await downloadButton(wrapper).trigger('click');
    await flushPromises();
    expect(bodyOf('POST /api/direct-debit/export')).toEqual({
      invoiceIds: [31],
      collectionDate: '2026-12-07',
    });
    expect(savedNames).toEqual(['sepa-lastschrift-2026-12-07.xml']);
    expect(notify.success).toHaveBeenCalled();
    expect(calls().filter((c) => c === 'GET /api/direct-debit/open')).toHaveLength(2);
    expect(calls().filter((c) => c === 'GET /api/direct-debit/exports')).toHaveLength(2);
  });

  it('reloads and reports when an invoice is no longer open', async () => {
    replies['POST /api/direct-debit/export'] = {
      status: 409,
      body: { error: 'Invoice 31 / 2026 is no longer open' },
    };
    const wrapper = await mountView();
    await downloadButton(wrapper).trigger('click');
    await flushPromises();
    expect(notify.error).toHaveBeenCalledWith('Invoice 31 / 2026 is no longer open');
    expect(savedNames).toEqual([]);
    expect(calls().filter((c) => c === 'GET /api/direct-debit/open')).toHaveLength(2);
  });

  it('reports a network error and reloads the lists', async () => {
    const wrapper = await mountView();
    replies['POST /api/direct-debit/export'] = { status: 200 };
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await downloadButton(wrapper).trigger('click');
    await flushPromises();
    expect(notify.error).toHaveBeenCalledWith('Network error');
    expect(calls().filter((c) => c === 'GET /api/direct-debit/open')).toHaveLength(2);
    expect(calls().filter((c) => c === 'GET /api/direct-debit/exports')).toHaveLength(2);
  });

  it('links to the direct debit tab of the settings', async () => {
    replies['GET /api/settings/direct-debit'] = {
      status: 200,
      body: { name: '', iban: '', bic: '', creditorId: '' },
    };
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="creditor-missing"] a').attributes('data-to')).toBe(
      '/invoice/settings?tab=direct-debit',
    );
  });

  it('blocks the download until the club details are set', async () => {
    replies['GET /api/settings/direct-debit'] = {
      status: 200,
      body: { name: '', iban: '', bic: '', creditorId: '' },
    };
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="creditor-missing"]').text()).toContain(
      "Set up the club's direct debit details first.",
    );
    expect(downloadButton(wrapper).attributes('disabled')).toBeDefined();
  });

  it('undoes an export after confirming', async () => {
    replies['GET /api/direct-debit/exports'] = { status: 200, body: [exportDto()] };
    replies['DELETE /api/direct-debit/exports/5'] = { status: 204 };
    const wrapper = await mountView();
    const row = wrapper.find('[data-testid="export-5"]');
    expect(row.text()).toContain('02.12.2026');
    expect(row.text()).toContain('05.12.2026');
    expect(row.text()).toContain('2 invoices');
    expect(row.text()).toContain('520,00');

    await wrapper.find('[data-testid="undo-5"]').trigger('click');
    await flushPromises();
    expect(confirmAction).toHaveBeenCalledTimes(1);
    expect(confirmAction.mock.calls[0][0].message).toBe(
      'Only undo this file if it was not uploaded or the bank rejected it. Otherwise its invoices will be collected again with the next file.',
    );
    expect(calls()).toContain('DELETE /api/direct-debit/exports/5');
    expect(notify.success).toHaveBeenCalled();
    expect(calls().filter((c) => c === 'GET /api/direct-debit/open')).toHaveLength(2);
  });

  it('does not undo when the confirm is declined', async () => {
    replies['GET /api/direct-debit/exports'] = { status: 200, body: [exportDto()] };
    confirmAction.mockResolvedValue(false);
    const wrapper = await mountView();
    await wrapper.find('[data-testid="undo-5"]').trigger('click');
    await flushPromises();
    expect(calls().some((c) => c.startsWith('DELETE'))).toBe(false);
  });

  it('disables undo for exports with paid invoices', async () => {
    replies['GET /api/direct-debit/exports'] = { status: 200, body: [exportDto(true)] };
    const wrapper = await mountView();
    const undo = wrapper.find('[data-testid="undo-5"]');
    expect(undo.attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="undo-5-wrap"]').attributes('title')).toBe(
      'Contains paid invoices',
    );
  });
});
