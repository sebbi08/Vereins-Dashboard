import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import AutoComplete from 'primevue/autocomplete';
import type {
  BankDetails,
  InstructorInvoicePrefillDto,
  InvoiceDraftDto,
  InvoiceInputs,
  InvoiceRecipientDto,
} from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRoute, useRouter } from 'vue-router';
import { useAppStore } from '../stores/app';
import { toIsoDate } from '../utils/format';
import InvoiceFormView from '../views/InvoiceFormView.vue';
import { withPrimeVue } from './helpers/primeVue';

const { notify, confirmAction } = vi.hoisted(() => ({
  notify: { success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  confirmAction: vi.fn(),
}));

const { leaveGuards } = vi.hoisted(() => ({ leaveGuards: [] as Array<() => unknown> }));
vi.mock('vue-router', () => ({
  useRoute: vi.fn(),
  useRouter: vi.fn(),
  onBeforeRouteLeave: (guard: () => unknown) => leaveGuards.push(guard),
}));
vi.mock('../composables/useNotify', () => ({ useNotify: () => notify }));
vi.mock('../composables/useConfirmAction', () => ({
  useConfirmAction: () => ({ confirmAction }),
}));

/** Runs the leave guard the form registered, as the router would on navigation. */
function tryLeave(): unknown {
  return leaveGuards[leaveGuards.length - 1]();
}

const mockPush = vi.fn();
const mockReplace = vi.fn();

interface FormVM {
  inputs: InvoiceInputs;
  recipient: InvoiceRecipientDto | null;
  loadError: string;
  bankDetails: BankDetails;
}

function vm(wrapper: VueWrapper): FormVM {
  return wrapper.vm as unknown as FormVM;
}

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

function calls(): string[] {
  return fetchMock.mock.calls.map(
    ([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url}`,
  );
}

function bodyOf(key: string): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(
    ([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url}` === key,
  );
  return JSON.parse(String((call?.[1] as RequestInit).body));
}

const anna: InvoiceRecipientDto = {
  id: 7,
  name: 'Anna Alt',
  street: 'Hauptstr. 1',
  city: '12345 Berlin',
  email: 'anna@example.org',
  salutation: 'Frau',
  accountHolder: null,
  iban: null,
  bic: null,
  mandateReference: null,
  mandateSignatureDate: null,
};

const draftDto: InvoiceDraftDto = {
  id: 42,
  recipient: {
    id: 5,
    name: 'Draft Firma',
    street: 'Weg 1',
    city: 'Stadt',
    email: 'd@example.com',
    salutation: null,
    accountHolder: null,
    iban: null,
    bic: null,
    mandateReference: null,
    mandateSignatureDate: null,
  },
  inputs: {
    salutation: '',
    name: 'Draft Firma',
    street: 'Weg 1',
    city: 'Stadt',
    title: 'Draft Titel',
    lineItems: [{ text: 'Pos', priceInCents: 5000 }],
    vat: 19,
    directDebit: false,
    email: 'd@example.com',
    emailSalutation: 'Hallo',
  },
  emailSubject: 'Ihre Rechnung {number}',
  emailBody: 'Hallo\n\nanbei Ihre Rechnung {number}.',
  createdAt: '2026-10-01T10:00:00Z',
  updatedAt: '2026-10-01T10:00:00Z',
};

const today = toIsoDate(new Date());

function setRoute(params: Record<string, string>, query: Record<string, string> = {}) {
  vi.mocked(useRoute).mockReturnValue({ params, query } as unknown as ReturnType<typeof useRoute>);
}

async function mountForm() {
  const wrapper = mount(InvoiceFormView, { attachTo: document.body, global: withPrimeVue() });
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  leaveGuards.length = 0;
  replies = {};
  fetchMock.mockClear();
  mockPush.mockClear();
  mockReplace.mockClear();
  confirmAction.mockReset().mockResolvedValue(true);
  Object.values(notify).forEach((fn) => fn.mockReset());
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(useRouter).mockReturnValue({
    push: mockPush,
    replace: mockReplace,
    back: vi.fn(),
  } as unknown as ReturnType<typeof useRouter>);
  setActivePinia(createPinia());
  useAppStore().invoiceTemplateAvailable = true;
  setRoute({});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('InvoiceFormView — new invoice', () => {
  it('shows neither the email text nor a preview for a new invoice', async () => {
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="email-subject"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="preview-draft"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="email-text-kept-hint"]').exists()).toBe(false);
  });

  it('redirects to the list without an invoice template', async () => {
    useAppStore().invoiceTemplateAvailable = false;
    await mountForm();
    expect(mockReplace).toHaveBeenCalledWith('/invoice');
  });

  it('shows date field, "Save as Draft" (plain button) and "Create Invoice"', async () => {
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="invoice-date"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="save-draft"]').attributes('type')).toBe('button');
    expect(wrapper.find('[data-testid="submit"]').text()).toContain('Create Invoice');
    expect(wrapper.find('form').attributes('novalidate')).toBeUndefined();
    expect(wrapper.find('[data-testid="activate-draft"]').exists()).toBe(false);
  });

  it('"Save as Draft" posts to the draft endpoint and returns to the list', async () => {
    replies['POST /api/invoice-draft'] = { status: 201, body: { draftId: 1 } };
    const wrapper = await mountForm();
    vm(wrapper).inputs.name = 'Neue Firma';

    await wrapper.find('[data-testid="save-draft"]').trigger('click');
    await flushPromises();

    expect(calls()).toEqual(['POST /api/invoice-draft']);
    expect(bodyOf('POST /api/invoice-draft').recipientData).toMatchObject({ name: 'Neue Firma' });
    expect(mockPush).toHaveBeenCalledWith('/invoice');
  });

  it('defaults the invoice date to the local day shortly after midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 10, 0, 30));
    try {
      const wrapper = await mountForm();
      expect(vm(wrapper).inputs.invoiceDate).toBe('2026-03-10');
    } finally {
      vi.useRealTimers();
    }
  });

  it('"Save as Draft" requires a name', async () => {
    const wrapper = await mountForm();
    await wrapper.find('[data-testid="save-draft"]').trigger('click');
    await flushPromises();
    expect(calls()).toEqual([]);
    expect(wrapper.find('[data-testid="error-name"]').text()).toBe('Name is required');
  });

  it('creating requires title and line item texts', async () => {
    const wrapper = await mountForm();
    vm(wrapper).inputs.name = 'Neue Firma';
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(calls()).toEqual([]);
    expect(wrapper.find('[data-testid="error-title"]').text()).toBe('Title is required');
    expect(wrapper.find('[data-testid="error-line-items"]').text()).toBe(
      'All line items need text',
    );
  });

  it('creates the invoice and opens it', async () => {
    replies['POST /api/invoice'] = { status: 201, body: { invoiceId: 77, pdfStatus: 'OK' } };
    const wrapper = await mountForm();
    await fillValidInvoice(wrapper);

    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(calls()).toEqual(['POST /api/invoice']);
    expect(notify.success).toHaveBeenCalledWith('Invoice saved successfully.');
    expect(mockPush).toHaveBeenCalledWith('/invoice/77');
  });

  async function fillValidInvoice(wrapper: VueWrapper) {
    Object.assign(vm(wrapper).inputs, {
      name: 'Bernd Bach',
      street: 'Weg 2',
      city: '54321 Bonn',
      title: 'Miete',
    });
    vm(wrapper).inputs.lineItems[0] = { text: 'Raum', priceInCents: 1000 };
    await flushPromises();
  }

  async function submitForm(wrapper: VueWrapper) {
    await wrapper.find('form').trigger('submit');
    await flushPromises();
  }

  function posts(): string[] {
    return calls().filter((c) => c.startsWith('POST'));
  }

  it('requires an invoice date', async () => {
    const wrapper = await mountForm();
    await fillValidInvoice(wrapper);
    vm(wrapper).inputs.invoiceDate = '';
    await submitForm(wrapper);

    expect(wrapper.find('[data-testid="error-invoice-date"]').text()).toBe(
      'Invoice Date is required',
    );
    expect(posts()).toEqual([]);
  });

  it('requires street and city with its own messages', async () => {
    const wrapper = await mountForm();
    await fillValidInvoice(wrapper);
    Object.assign(vm(wrapper).inputs, { street: ' ', city: '' });
    await submitForm(wrapper);

    expect(wrapper.find('[data-testid="error-street"]').text()).toBe('Street is required');
    expect(wrapper.find('[data-testid="error-city"]').text()).toBe('City is required');
    expect(posts()).toEqual([]);
  });

  it('requires a price above 0 for every line item', async () => {
    const wrapper = await mountForm();
    await fillValidInvoice(wrapper);
    vm(wrapper).inputs.lineItems[0].priceInCents = 0;
    await submitForm(wrapper);

    expect(wrapper.find('[data-testid="error-line-items"]').text()).toBe(
      'Every line item needs a price above 0',
    );
    expect(posts()).toEqual([]);
  });

  it('stays where the user went when the invoice is created after leaving the form', async () => {
    let answer!: (value: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)));
    const wrapper = await mountForm();
    await fillValidInvoice(wrapper);
    await wrapper.find('form').trigger('submit');

    wrapper.unmount();
    answer({
      ok: true,
      status: 201,
      json: () => Promise.resolve({ invoiceId: 9, pdfStatus: 'PENDING' }),
    } as unknown as Response);
    await flushPromises();

    expect(mockPush).not.toHaveBeenCalled();
  });

  it('reports a server error page as a server error, not a network error', async () => {
    const wrapper = await mountForm();
    await fillValidInvoice(wrapper);
    fetchMock.mockImplementationOnce(
      async () =>
        ({
          ok: false,
          status: 504,
          json: () => Promise.reject(new SyntaxError('Unexpected token <')),
        }) as Response,
    );
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(notify.error).toHaveBeenCalledWith('Server error (504)');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('warns that the invoice may exist when the server does not answer', async () => {
    const wrapper = await mountForm();
    await fillValidInvoice(wrapper);
    fetchMock.mockImplementationOnce(async () => {
      throw new TypeError('Failed to fetch');
    });
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('check the list'));
  });

  it('warns when the PDF failed after saving', async () => {
    replies['POST /api/invoice'] = {
      status: 201,
      body: { invoiceId: 77, pdfStatus: 'FAILED', pdfError: 'LibreOffice missing' },
    };
    const wrapper = await mountForm();
    await fillValidInvoice(wrapper);
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(notify.warn).toHaveBeenCalledWith('LibreOffice missing');
  });

  it('edits line item text in a textarea and keeps line breaks', async () => {
    replies['POST /api/invoice-draft'] = { status: 201, body: { draftId: 1 } };
    const wrapper = await mountForm();
    vm(wrapper).inputs.name = 'Neue Firma';

    const textarea = wrapper.find('[data-testid="line-item-text"]');
    expect(textarea.element.tagName).toBe('TEXTAREA');
    await textarea.setValue('Zeile 1\nZeile 2');
    await wrapper.find('[data-testid="save-draft"]').trigger('click');
    await flushPromises();

    const inputs = bodyOf('POST /api/invoice-draft').inputs as InvoiceInputs;
    expect(inputs.lineItems[0].text).toBe('Zeile 1\nZeile 2');
  });

  it('stores euro prices as cents and computes the gross amount', async () => {
    const wrapper = await mountForm();
    const price = wrapper.find('[data-testid="line-item-price"] input');
    await price.setValue('12.50');
    await flushPromises();
    expect(vm(wrapper).inputs.lineItems[0].priceInCents).toBe(1250);
    expect(wrapper.find('[data-testid="gross"]').text()).toContain('14,88');

    vm(wrapper).inputs.vat = 7;
    await flushPromises();
    expect(wrapper.find('[data-testid="gross"]').text()).toContain('13,38');

    await price.setValue('');
    await flushPromises();
    expect(vm(wrapper).inputs.lineItems[0].priceInCents).toBe(0);
  });

  it('updates the gross amount live while typing, without a blur', async () => {
    const wrapper = await mountForm();
    await wrapper.find('[data-testid="line-item-price"] input').setValue('12,50');
    await flushPromises();
    expect(wrapper.find('[data-testid="gross"]').text()).toContain('14,88');
  });

  describe('invalid price text', () => {
    async function typeBadPrice(wrapper: VueWrapper) {
      vm(wrapper).inputs.name = 'Neue Firma';
      vm(wrapper).inputs.title = 'Titel';
      vm(wrapper).inputs.lineItems[0].text = 'Leistung';
      await wrapper.find('[data-testid="line-item-price"] input').setValue('abc');
      await flushPromises();
    }

    it('blocks creating and shows the message', async () => {
      const wrapper = await mountForm();
      await typeBadPrice(wrapper);
      await wrapper.find('form').trigger('submit');
      await flushPromises();
      expect(calls()).toEqual([]);
      expect(wrapper.find('[data-testid="error-line-items"]').text()).toBe(
        'Fix the highlighted prices',
      );
    });

    it('blocks saving a draft and shows the message', async () => {
      const wrapper = await mountForm();
      await typeBadPrice(wrapper);
      await wrapper.find('[data-testid="save-draft"]').trigger('click');
      await flushPromises();
      expect(calls()).toEqual([]);
      expect(wrapper.find('[data-testid="error-line-items"]').text()).toBe(
        'Fix the highlighted prices',
      );
    });

    it('is unblocked by removing that line item', async () => {
      replies['POST /api/invoice-draft'] = { status: 201, body: { draftId: 1 } };
      const wrapper = await mountForm();
      const add = wrapper.findAll('button').find((b) => b.text() === 'Add Line Item')!;
      await add.trigger('click');
      await flushPromises();
      expect(wrapper.findAll('[data-testid="line-item-price"]')).toHaveLength(2);
      vm(wrapper).inputs.name = 'Neue Firma';
      await wrapper.findAll('[data-testid="line-item-price"] input')[0].setValue('abc');
      await flushPromises();
      await wrapper.find('[data-testid="save-draft"]').trigger('click');
      await flushPromises();
      expect(calls()).toEqual([]);

      await wrapper.find('button[aria-label="Remove line item 1"]').trigger('click');
      await flushPromises();
      expect(wrapper.findAll('[data-testid="line-item-price"]')).toHaveLength(1);
      await wrapper.find('[data-testid="save-draft"]').trigger('click');
      await flushPromises();
      expect(calls()).toEqual(['POST /api/invoice-draft']);
    });
  });

  it('searches recipients and fills the fields on selection, keeping them editable', async () => {
    replies['GET /api/invoice-recipient?search=An'] = { status: 200, body: [anna] };
    const wrapper = await mountForm();
    const autocomplete = wrapper.findComponent(AutoComplete);

    autocomplete.vm.$emit('complete', { originalEvent: new Event('input'), query: 'An' });
    await flushPromises();
    expect(calls()).toEqual(['GET /api/invoice-recipient?search=An']);

    autocomplete.vm.$emit('option-select', { originalEvent: new Event('click'), value: anna });
    await flushPromises();

    expect(vm(wrapper).recipient?.id).toBe(7);
    expect(vm(wrapper).inputs).toMatchObject({
      name: 'Anna Alt',
      street: 'Hauptstr. 1',
      city: '12345 Berlin',
      email: 'anna@example.org',
      salutation: 'Frau',
    });
    // Linked fields stay editable; saving updates that recipient (docs/RECIPIENT_MANAGEMENT.md)
    expect(wrapper.find('#name').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('#street').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('[data-testid="recipient-linked-hint"]').exists()).toBe(true);
  });

  it('ignores a recipient search response that arrives after a newer one', async () => {
    let answerFirst!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () => new Promise<Response>((resolve) => (answerFirst = resolve)),
    );
    replies['GET /api/invoice-recipient?search=Ann'] = { status: 200, body: [anna] };
    const wrapper = await mountForm();
    const autocomplete = wrapper.findComponent(AutoComplete);

    autocomplete.vm.$emit('complete', { originalEvent: new Event('input'), query: 'An' });
    autocomplete.vm.$emit('complete', { originalEvent: new Event('input'), query: 'Ann' });
    await flushPromises();
    answerFirst({ ok: true, status: 200, json: () => Promise.resolve([]) } as unknown as Response);
    await flushPromises();

    expect(autocomplete.props('suggestions')).toEqual([anna]);
  });

  async function selectAnna(wrapper: VueWrapper) {
    const autocomplete = wrapper.findComponent(AutoComplete);
    autocomplete.vm.$emit('option-select', { originalEvent: new Event('click'), value: anna });
    await flushPromises();
  }

  it('"New recipient" unlinks the selected recipient and empties the address', async () => {
    const wrapper = await mountForm();
    await selectAnna(wrapper);

    await wrapper.find('[data-testid="recipient-new"]').trigger('click');

    expect(vm(wrapper).recipient).toBeNull();
    expect(vm(wrapper).inputs).toMatchObject({
      name: '',
      street: '',
      city: '',
      email: '',
      salutation: '',
    });
    expect(wrapper.find('[data-testid="recipient-linked-hint"]').exists()).toBe(false);
  });

  it('creates the invoice for a new recipient after "New recipient"', async () => {
    replies['POST /api/invoice'] = { status: 201, body: { invoiceId: 9, pdfStatus: 'PENDING' } };
    const wrapper = await mountForm();
    await selectAnna(wrapper);
    await wrapper.find('[data-testid="recipient-new"]').trigger('click');
    Object.assign(vm(wrapper).inputs, {
      name: 'Bernd Bach',
      street: 'Weg 2',
      city: '54321 Bonn',
      title: 'Miete',
    });
    vm(wrapper).inputs.lineItems[0] = { text: 'Raum', priceInCents: 1000 };
    await flushPromises();

    await wrapper.find('form').trigger('submit');
    await flushPromises();

    const body = bodyOf('POST /api/invoice');
    expect(body.recipientId).toBeUndefined();
    expect(body.recipientData).toMatchObject({ name: 'Bernd Bach', street: 'Weg 2' });
  });
});

describe('InvoiceFormView — copy and revision', () => {
  const invoiceDto = {
    id: 3,
    recipient: anna,
    activeRevision: {
      inputs: { ...draftDto.inputs, invoiceDate: '2026-01-15T00:00:00.000Z', name: 'Anna Alt' },
    },
  };

  it('says that a new revision does not change the email text', async () => {
    setRoute({ id: '3' });
    replies['GET /api/invoice/3'] = { status: 200, body: invoiceDto };
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="email-text-kept-hint"]').text()).toBe(
      'A new revision does not change the email text. Check it on the invoice page.',
    );
  });

  it('copies an invoice with today as date', async () => {
    setRoute({}, { copyFrom: '3' });
    replies['GET /api/invoice/3'] = { status: 200, body: invoiceDto };
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="page-title"]').text()).toBe('Duplicate Invoice');
    expect(vm(wrapper).inputs.title).toBe('Draft Titel');
    expect(vm(wrapper).inputs.invoiceDate).toBe(today);
    expect(vm(wrapper).recipient?.id).toBe(7);
  });

  // The source invoice was issued before the recipient moved: the revision snapshot is stale.
  const movedInvoiceDto = {
    ...invoiceDto,
    activeRevision: {
      inputs: {
        ...invoiceDto.activeRevision.inputs,
        street: 'Alte Str. 9',
        city: '99999 Altstadt',
        email: 'old@example.org',
        salutation: 'Herr',
      },
    },
  };

  function recipientFields(wrapper: VueWrapper) {
    const { inputs } = vm(wrapper);
    return [inputs.name, inputs.street, inputs.city, inputs.email, inputs.salutation];
  }

  it('copies the recipient’s current master data, not the archived address', async () => {
    setRoute({}, { copyFrom: '3' });
    replies['GET /api/invoice/3'] = { status: 200, body: movedInvoiceDto };
    const wrapper = await mountForm();
    expect(recipientFields(wrapper)).toEqual([
      'Anna Alt',
      'Hauptstr. 1',
      '12345 Berlin',
      'anna@example.org',
      'Frau',
    ]);
    expect(vm(wrapper).inputs.title).toBe('Draft Titel');
    expect(wrapper.find('[data-testid="defaults-hint"]').exists()).toBe(false);
  });

  it('pre-fills a revision with the current master data and says so', async () => {
    setRoute({ id: '3' });
    replies['GET /api/invoice/3'] = { status: 200, body: movedInvoiceDto };
    const wrapper = await mountForm();
    expect(recipientFields(wrapper)).toEqual([
      'Anna Alt',
      'Hauptstr. 1',
      '12345 Berlin',
      'anna@example.org',
      'Frau',
    ]);
    expect(wrapper.find('[data-testid="defaults-hint"]').text()).toContain(
      'current recipient master data',
    );
  });

  it('shows no hint when the revision snapshot matches the master data', async () => {
    setRoute({ id: '3' });
    const unchangedInvoiceDto = {
      ...invoiceDto,
      activeRevision: {
        inputs: {
          ...invoiceDto.activeRevision.inputs,
          name: anna.name,
          street: anna.street,
          city: anna.city,
          email: anna.email,
          salutation: anna.salutation,
        },
      },
    };
    replies['GET /api/invoice/3'] = { status: 200, body: unchangedInvoiceDto };
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="defaults-hint"]').exists()).toBe(false);
  });

  it('shows an error when the copy source cannot be loaded', async () => {
    setRoute({}, { copyFrom: '3' });
    replies['GET /api/invoice/3'] = { status: 404, body: { error: 'Not found' } };
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="load-error"]').text()).toContain('could not be loaded');
  });

  it('shows an error when the revision source cannot be loaded', async () => {
    setRoute({ id: '3' });
    replies['GET /api/invoice/3'] = { status: 500, body: {} };
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="load-error"]').text()).toContain('could not be loaded');
  });

  it('blocks submitting a revision after the source failed to load', async () => {
    setRoute({ id: '3' });
    replies['GET /api/invoice/3'] = { status: 500, body: {} };
    replies['POST /api/invoice/3/revision'] = { status: 201, body: { pdfStatus: 'OK' } };
    const wrapper = await mountForm();
    vm(wrapper).inputs.name = 'Typed';
    vm(wrapper).inputs.title = 'Typed';
    vm(wrapper).inputs.lineItems[0].text = 'Typed';
    await flushPromises();

    expect(wrapper.find('[data-testid="submit"]').attributes('disabled')).toBeDefined();
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('blocks saving a draft of a copy whose source failed to load', async () => {
    setRoute({}, { copyFrom: '3' });
    replies['GET /api/invoice/3'] = { status: 404, body: {} };
    replies['POST /api/invoice-draft'] = { status: 201, body: { draftId: 1 } };
    const wrapper = await mountForm();
    vm(wrapper).inputs.name = 'Typed';
    await flushPromises();

    const save = wrapper.find('[data-testid="save-draft"]');
    expect(save.attributes('disabled')).toBeDefined();
    (wrapper.vm as unknown as { onSaveDraft: () => Promise<void> }).onSaveDraft();
    await flushPromises();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('creates a revision with the revision date and posts only the inputs', async () => {
    setRoute({ id: '3' });
    replies['GET /api/invoice/3'] = { status: 200, body: invoiceDto };
    replies['POST /api/invoice/3/revision'] = { status: 201, body: { pdfStatus: 'OK' } };
    const wrapper = await mountForm();

    expect(wrapper.find('[data-testid="page-title"]').text()).toBe('Create New Revision');
    expect(vm(wrapper).inputs.invoiceDate).toBe('2026-01-15');
    expect(wrapper.find('[data-testid="recipient-search"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="save-draft"]').exists()).toBe(false);

    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(Object.keys(bodyOf('POST /api/invoice/3/revision'))).toEqual(['inputs']);
    expect(mockPush).toHaveBeenCalledWith('/invoice/3');
  });
});

describe('InvoiceFormView — draft mode', () => {
  beforeEach(() => {
    setRoute({ draftId: '42' });
    replies['GET /api/invoice-draft/42'] = { status: 200, body: draftDto };
  });

  it('loads the draft, hides the date field and shows draft actions', async () => {
    const wrapper = await mountForm();

    expect(vm(wrapper).inputs.title).toBe('Draft Titel');
    expect(vm(wrapper).inputs.name).toBe('Draft Firma');
    expect(wrapper.find('[data-testid="invoice-date"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="draft-date-hint"]').text()).toContain(
      'Invoice date is set on activation',
    );
    expect(wrapper.find('[data-testid="save-draft"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="activate-draft"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="delete-draft"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="submit"]').exists()).toBe(false);
  });

  it('keeps recipient fields editable', async () => {
    const wrapper = await mountForm();
    expect(wrapper.findAll('input[disabled]')).toHaveLength(0);
  });

  it('shows the stored email text of a saved draft and sends edits with the save', async () => {
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    const wrapper = await mountForm();
    const subject = wrapper.find('[data-testid="email-subject"]');
    expect((subject.element as HTMLInputElement).value).toBe(draftDto.emailSubject);

    await subject.setValue('Mein Betreff {number}');
    await wrapper.find('[data-testid="email-body"]').setValue('Mein Text');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(bodyOf('PUT /api/invoice-draft/42').emailText).toEqual({
      emailSubject: 'Mein Betreff {number}',
      emailBody: 'Mein Text',
    });
  });

  it('counts an edited email text as unsaved changes', async () => {
    const wrapper = await mountForm();
    confirmAction.mockResolvedValue(false);
    expect(await tryLeave()).toBe(true);

    await wrapper.find('[data-testid="email-body"]').setValue('Geändert');
    expect(await tryLeave()).toBe(false);
  });

  it('says that the email text is not updated automatically', async () => {
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="email-text-kept-hint"]').text()).toBe(
      'The email text below is not updated automatically. Use "Reset from template" to rebuild it.',
    );
  });

  it('does not save a draft whose email subject is blank', async () => {
    const wrapper = await mountForm();
    await wrapper.find('[data-testid="email-subject"]').setValue(' ');
    await flushPromises();
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(calls()).not.toContain('PUT /api/invoice-draft/42');
    expect(notify.error).toHaveBeenCalledWith('Email subject is required');
  });

  it('does not activate a draft whose email subject is blank', async () => {
    const wrapper = await mountForm();
    await wrapper.find('[data-testid="email-subject"]').setValue(' ');
    await flushPromises();
    await wrapper.find('[data-testid="activate-draft"]').trigger('click');
    await flushPromises();
    expect(calls()).toEqual(['GET /api/invoice-draft/42']);
    expect(notify.error).toHaveBeenCalledWith('Email subject is required');
  });

  it('keeps the preview open after the activation failed', async () => {
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    replies['POST /api/invoice-draft/42/activate'] = {
      status: 400,
      body: { error: 'Street is required' },
    };
    const wrapper = await mountForm();
    vm(wrapper).inputs.title = 'Geändert';
    await flushPromises();

    await wrapper.find('[data-testid="activate-draft"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="preview-draft"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.find('[data-testid="preview-draft-hint"]').exists()).toBe(false);
  });

  it('opens the preview of the saved draft in a new tab', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const wrapper = await mountForm();

    await wrapper.find('[data-testid="preview-draft"]').trigger('click');

    expect(open).toHaveBeenCalledWith('/api/invoice-draft/42/preview', '_blank');
    open.mockRestore();
  });

  it('locks the preview while the form has unsaved changes', async () => {
    const wrapper = await mountForm();
    const preview = () => wrapper.find('[data-testid="preview-draft"]');
    const hint = () => wrapper.find('[data-testid="preview-draft-hint"]');
    expect(preview().attributes('disabled')).toBeUndefined();
    expect(hint().exists()).toBe(false);

    vm(wrapper).inputs.title = 'Neuer Titel';
    await flushPromises();

    expect(hint().text()).toBe('Save the draft to preview it');
    expect(preview().attributes('disabled')).toBeDefined();
    expect(preview().attributes('title')).toBe('Save the draft to preview it');
  });

  it('save-draft is the submit button in draft mode and saves exactly once', async () => {
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    const wrapper = await mountForm();
    const button = wrapper.find('[data-testid="save-draft"]');
    expect(button.attributes('type')).toBe('submit');

    await button.trigger('click');
    await flushPromises();

    expect(calls().filter((c) => c.startsWith('PUT'))).toHaveLength(1);
  });

  it('incomplete draft: form has novalidate and save-draft PUTs exactly once', async () => {
    replies['GET /api/invoice-draft/42'] = {
      status: 200,
      body: {
        ...draftDto,
        recipient: { ...draftDto.recipient, street: '', city: '' },
        inputs: { ...draftDto.inputs, street: '', city: '', title: '' },
      },
    };
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    const wrapper = await mountForm();

    expect(wrapper.find('form').attributes('novalidate')).toBeDefined();
    await wrapper.find('[data-testid="save-draft"]').trigger('click');
    await flushPromises();

    expect(calls().filter((c) => c.startsWith('PUT'))).toHaveLength(1);
  });

  it('shows an error when the draft does not exist', async () => {
    replies['GET /api/invoice-draft/42'] = { status: 404, body: { error: 'Draft not found' } };
    const wrapper = await mountForm();

    expect(wrapper.find('[data-testid="load-error"]').text()).toContain('Draft not found');
    expect(wrapper.find('[data-testid="activate-draft"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="save-draft"]').exists()).toBe(false);
  });

  it('shows an error when loading the draft fails on the network', async () => {
    delete replies['GET /api/invoice-draft/42'];
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="load-error"]').text()).toContain('Network error');
    expect(wrapper.find('[data-testid="save-draft"]').exists()).toBe(false);
  });

  it('Enter in a draft that failed to load saves nothing', async () => {
    replies['GET /api/invoice-draft/42'] = { status: 404, body: { error: 'Draft not found' } };
    const wrapper = await mountForm();
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(calls()).toEqual(['GET /api/invoice-draft/42']);
  });

  it('"Save Draft" PUTs with the linked recipient id and stays on the page', async () => {
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    const wrapper = await mountForm();

    await wrapper.find('[data-testid="save-draft"]').trigger('click');
    await flushPromises();

    expect(calls()).toEqual(['GET /api/invoice-draft/42', 'PUT /api/invoice-draft/42']);
    expect(bodyOf('PUT /api/invoice-draft/42').recipientId).toBe(5);
    expect(notify.success).toHaveBeenCalledWith('Draft saved.');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('form submit (Enter) in draft mode saves the draft instead of creating an invoice', async () => {
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    const wrapper = await mountForm();

    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(calls()).toEqual(['GET /api/invoice-draft/42', 'PUT /api/invoice-draft/42']);
  });

  it('Activate saves first, then activates and opens the new invoice', async () => {
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    replies['POST /api/invoice-draft/42/activate'] = { status: 201, body: { invoiceId: 99 } };
    const wrapper = await mountForm();
    vm(wrapper).inputs.title = 'Geändert';

    await wrapper.find('[data-testid="activate-draft"]').trigger('click');
    await flushPromises();

    expect(confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({ header: 'Activate draft', acceptLabel: 'Activate' }),
    );
    expect(calls()).toEqual([
      'GET /api/invoice-draft/42',
      'PUT /api/invoice-draft/42',
      'POST /api/invoice-draft/42/activate',
    ]);
    expect((bodyOf('PUT /api/invoice-draft/42').inputs as InvoiceInputs).title).toBe('Geändert');
    expect(notify.success).toHaveBeenCalledWith('Invoice created.');
    expect(mockPush).toHaveBeenCalledWith('/invoice/99');
  });

  it('shows the activation date as dd.mm.yyyy', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 5, 12, 0));
    try {
      const wrapper = await mountForm();
      await wrapper.find('[data-testid="activate-draft"]').trigger('click');
      await flushPromises();
      expect(confirmAction).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('(05.10.2026)') }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('Activate does nothing when the confirmation is cancelled', async () => {
    confirmAction.mockResolvedValue(false);
    const wrapper = await mountForm();

    await wrapper.find('[data-testid="activate-draft"]').trigger('click');
    await flushPromises();

    expect(calls()).toEqual(['GET /api/invoice-draft/42']);
  });

  it('Activate shows the server validation error and stays on the draft', async () => {
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    replies['POST /api/invoice-draft/42/activate'] = {
      status: 400,
      body: { error: 'Street is required' },
    };
    const wrapper = await mountForm();

    await wrapper.find('[data-testid="activate-draft"]').trigger('click');
    await flushPromises();

    expect(notify.error).toHaveBeenCalledWith('Street is required');
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('Delete asks, removes the draft and returns to the list', async () => {
    replies['DELETE /api/invoice-draft/42'] = { status: 204 };
    const wrapper = await mountForm();

    await wrapper.find('[data-testid="delete-draft"]').trigger('click');
    await flushPromises();

    expect(confirmAction).toHaveBeenCalledWith(expect.objectContaining({ danger: true }));
    expect(calls()).toContain('DELETE /api/invoice-draft/42');
    expect(notify.success).toHaveBeenCalledWith('Draft deleted.');
    expect(mockPush).toHaveBeenCalledWith('/invoice');
  });
});

describe('InvoiceFormView — prefill from instructor', () => {
  const prefill: InstructorInvoicePrefillDto = {
    recipient: anna,
    title: 'Raummiete',
    lineItems: [{ text: 'Raummiete 6 Monate\n7,5 h/Woche', priceInCents: 175500 }],
  };

  beforeEach(() => {
    setRoute({}, { fromInstructor: '5' });
  });

  it('fills recipient, title, line item and today as invoice date', async () => {
    replies['GET /api/instructor/5/invoice-prefill'] = { status: 200, body: prefill };
    const wrapper = await mountForm();

    expect(vm(wrapper).recipient?.id).toBe(7);
    expect(vm(wrapper).inputs.name).toBe('Anna Alt');
    expect(vm(wrapper).inputs.title).toBe('Raummiete');
    expect(vm(wrapper).inputs.lineItems).toEqual(prefill.lineItems);
    expect(vm(wrapper).inputs.invoiceDate).toBe(today);
    expect(wrapper.find('[data-testid="save-draft"]').exists()).toBe(true);
  });

  it('lets the user add a street the instructor recipient is missing', async () => {
    replies['GET /api/instructor/5/invoice-prefill'] = {
      status: 200,
      body: { ...prefill, recipient: { ...anna, street: '' } },
    };
    const wrapper = await mountForm();
    expect(wrapper.find('#street').attributes('disabled')).toBeUndefined();
  });

  it('reports a failed prefill', async () => {
    replies['GET /api/instructor/5/invoice-prefill'] = { status: 404, body: {} };
    await mountForm();
    expect(notify.error).toHaveBeenCalledWith('Could not load instructor data');
  });
});

describe('InvoiceFormView — unsaved changes', () => {
  it('leaves an untouched new invoice without asking', async () => {
    await mountForm();
    expect(await tryLeave()).toBe(true);
    expect(confirmAction).not.toHaveBeenCalled();
  });

  it('asks before discarding typed changes', async () => {
    confirmAction.mockResolvedValue(false);
    const wrapper = await mountForm();
    vm(wrapper).inputs.title = 'Halbfertig';
    await flushPromises();

    expect(await tryLeave()).toBe(false);
    expect(confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({ header: 'Unsaved changes' }),
    );
  });

  it('does not count a loaded revision as a change', async () => {
    setRoute({ id: '3' });
    replies['GET /api/invoice/3'] = {
      status: 200,
      body: {
        id: 3,
        recipient: anna,
        activeRevision: { inputs: { ...draftDto.inputs, invoiceDate: '2026-01-15' } },
      },
    };
    await mountForm();
    expect(await tryLeave()).toBe(true);
    expect(confirmAction).not.toHaveBeenCalled();
  });

  it('leaves without asking once the invoice was created', async () => {
    replies['POST /api/invoice'] = { status: 201, body: { invoiceId: 9, pdfStatus: 'PENDING' } };
    const wrapper = await mountForm();
    Object.assign(vm(wrapper).inputs, {
      name: 'Bernd Bach',
      street: 'Weg 2',
      city: '54321 Bonn',
      title: 'Miete',
    });
    vm(wrapper).inputs.lineItems[0] = { text: 'Raum', priceInCents: 1000 };
    await flushPromises();
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(mockPush).toHaveBeenCalledWith('/invoice/9');
    expect(await tryLeave()).toBe(true);
    expect(confirmAction).not.toHaveBeenCalled();
  });

  it('treats a draft saved in place as unchanged', async () => {
    setRoute({ draftId: '42' });
    replies['GET /api/invoice-draft/42'] = { status: 200, body: draftDto };
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    const wrapper = await mountForm();
    vm(wrapper).inputs.title = 'Geändert';
    await flushPromises();

    await wrapper.find('[data-testid="save-draft"]').trigger('click');
    await flushPromises();

    expect(await tryLeave()).toBe(true);
    expect(confirmAction).not.toHaveBeenCalled();
  });
});

describe('InvoiceFormView — bank details', () => {
  const bank: BankDetails = {
    accountHolder: 'Anna Alt',
    iban: 'DE89370400440532013000',
    bic: 'COBADEFFXXX',
    mandateReference: 'MV-7',
    mandateSignatureDate: '2026-03-01',
  };
  const annaWithBank: InvoiceRecipientDto = { ...anna, ...bank };

  async function fillValid(wrapper: VueWrapper) {
    Object.assign(vm(wrapper).inputs, {
      name: 'Bernd Bach',
      street: 'Weg 2',
      city: '54321 Bonn',
      title: 'Miete',
    });
    vm(wrapper).inputs.lineItems[0] = { text: 'Raum', priceInCents: 1000 };
    await flushPromises();
  }

  async function turnOnDirectDebit(wrapper: VueWrapper) {
    vm(wrapper).inputs.directDebit = true;
    await flushPromises();
  }

  it('shows bank details only when direct debit is on', async () => {
    const wrapper = await mountForm();
    expect(wrapper.find('[data-testid="bank-iban"]').exists()).toBe(false);
    await turnOnDirectDebit(wrapper);
    expect(wrapper.find('[data-testid="bank-iban"]').exists()).toBe(true);
    vm(wrapper).inputs.directDebit = false;
    await flushPromises();
    expect(wrapper.find('[data-testid="bank-iban"]').exists()).toBe(false);
  });

  it('prefills bank details from the selected recipient', async () => {
    const wrapper = await mountForm();
    wrapper.findComponent(AutoComplete).vm.$emit('option-select', { value: annaWithBank });
    await turnOnDirectDebit(wrapper);
    expect(vm(wrapper).bankDetails).toEqual(bank);
    expect((wrapper.find('[data-testid="bank-iban"]').element as HTMLInputElement).value).toBe(
      bank.iban,
    );
  });

  it('prefills bank details for an instructor invoice', async () => {
    setRoute({}, { fromInstructor: '5' });
    replies['GET /api/instructor/5/invoice-prefill'] = {
      status: 200,
      body: { recipient: annaWithBank, title: 'T', lineItems: [{ text: 'x', priceInCents: 100 }] },
    };
    const wrapper = await mountForm();
    expect(vm(wrapper).bankDetails).toEqual(bank);
  });

  it('clears bank details on "New recipient"', async () => {
    const wrapper = await mountForm();
    wrapper.findComponent(AutoComplete).vm.$emit('option-select', { value: annaWithBank });
    await flushPromises();
    await wrapper.find('[data-testid="recipient-new"]').trigger('click');
    expect(vm(wrapper).bankDetails.iban).toBe('');
  });

  it('sends bank details with the invoice when direct debit is on', async () => {
    replies['POST /api/invoice'] = { status: 201, body: { invoiceId: 77, pdfStatus: 'OK' } };
    const wrapper = await mountForm();
    await fillValid(wrapper);
    await turnOnDirectDebit(wrapper);
    vm(wrapper).bankDetails = bank;
    await flushPromises();
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(bodyOf('POST /api/invoice').bankDetails).toEqual(bank);
  });

  it('does not send bank details for bank transfer', async () => {
    replies['POST /api/invoice'] = { status: 201, body: { invoiceId: 77, pdfStatus: 'OK' } };
    const wrapper = await mountForm();
    await fillValid(wrapper);
    vm(wrapper).bankDetails = bank;
    await flushPromises();
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(bodyOf('POST /api/invoice')).not.toHaveProperty('bankDetails');
  });

  it('sends bank details with a revision', async () => {
    setRoute({ id: '3' });
    replies['GET /api/invoice/3'] = {
      status: 200,
      body: {
        id: 3,
        recipient: annaWithBank,
        activeRevision: {
          inputs: {
            ...draftDto.inputs,
            directDebit: true,
            invoiceDate: '2026-01-15T00:00:00.000Z',
            name: 'Anna Alt',
          },
        },
      },
    };
    replies['POST /api/invoice/3/revision'] = { status: 201, body: { pdfStatus: 'OK' } };
    const wrapper = await mountForm();
    expect(vm(wrapper).bankDetails).toEqual(bank);
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    const body = bodyOf('POST /api/invoice/3/revision');
    expect(body.bankDetails).toEqual(bank);
    expect(Object.keys(body).sort()).toEqual(['bankDetails', 'inputs']);
  });

  it('sends bank details with a draft, even incomplete', async () => {
    setRoute({ draftId: '42' });
    replies['GET /api/invoice-draft/42'] = {
      status: 200,
      body: {
        ...draftDto,
        inputs: { ...draftDto.inputs, directDebit: true },
        recipient: { ...draftDto.recipient, iban: bank.iban },
      },
    };
    replies['PUT /api/invoice-draft/42'] = { status: 200, body: { draftId: 42 } };
    const wrapper = await mountForm();
    expect(vm(wrapper).bankDetails.iban).toBe(bank.iban);
    await wrapper.find('[data-testid="save-draft"]').trigger('click');
    await flushPromises();
    expect(bodyOf('PUT /api/invoice-draft/42').bankDetails).toEqual({
      ...vm(wrapper).bankDetails,
      iban: bank.iban,
    });
  });

  it('counts edited bank details as unsaved changes', async () => {
    confirmAction.mockResolvedValue(false);
    setRoute({ draftId: '42' });
    replies['GET /api/invoice-draft/42'] = {
      status: 200,
      body: { ...draftDto, inputs: { ...draftDto.inputs, directDebit: true } },
    };
    const wrapper = await mountForm();
    expect(await tryLeave()).toBe(true);
    vm(wrapper).bankDetails = { ...bank };
    await flushPromises();
    expect(await tryLeave()).toBe(false);
  });

  it('shows the server message for incomplete bank details', async () => {
    replies['POST /api/invoice'] = {
      status: 400,
      body: { error: 'Mandate reference is required' },
    };
    const wrapper = await mountForm();
    await fillValid(wrapper);
    await turnOnDirectDebit(wrapper);
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(notify.error).toHaveBeenCalledWith('Mandate reference is required');
    expect(mockPush).not.toHaveBeenCalled();
  });
});
