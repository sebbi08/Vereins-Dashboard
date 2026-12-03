import { flushPromises, mount } from '@vue/test-utils';
import { DEFAULT_INSTRUCTOR_INVOICE_TEMPLATE, type InstructorDto } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InvoiceTextSettings from '../components/InvoiceTextSettings.vue';
import { withPrimeVue } from './helpers/primeVue';

const { notify, confirmAction } = vi.hoisted(() => ({
  notify: { success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  confirmAction: vi.fn(),
}));
vi.mock('../composables/useNotify', () => ({ useNotify: () => notify }));
vi.mock('../composables/useConfirmAction', () => ({
  useConfirmAction: () => ({ confirmAction }),
}));

const instructor: InstructorDto = {
  id: 1,
  recipient: {
    id: 7,
    name: 'Bernd Bach',
    street: 'Weg 1',
    city: 'Stadt',
    email: null,
    salutation: null,
    accountHolder: null,
    iban: null,
    bic: null,
    mandateReference: null,
    mandateSignatureDate: null,
  },
  hourlyRateCents: 1200,
  months: 6,
  timeBlocks: [{ weekday: 'MO', start: '08:00', end: '15:30', breaks: [] }],
  calculation: { netMinutesPerWeek: 450, monthlyCents: 29250, totalCents: 175500 },
  createdAt: '2026-10-05T10:00:00Z',
  updatedAt: '2026-10-05T10:00:00Z',
};

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, json: () => Promise.resolve(body) } as Response;
}

let storedTemplate: string | null;
let fetchMock: ReturnType<typeof vi.fn>;

function mountCard(previewInstructorId: number | null = 1, weeksPerMonth = 3.25) {
  return mount(InvoiceTextSettings, {
    props: { previewInstructorId, weeksPerMonth },
    attachTo: document.body,
    global: withPrimeVue(),
  });
}

function textarea(wrapper: ReturnType<typeof mountCard>) {
  return wrapper.find('[data-testid="invoice-template"]').element as HTMLTextAreaElement;
}

function preview(wrapper: ReturnType<typeof mountCard>) {
  return wrapper.find('[data-testid="invoice-template-preview"]').element.textContent;
}

beforeEach(() => {
  storedTemplate = null;
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/instructor/settings' && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { invoiceTemplate: string | null };
      // Like the server: a blank template means "default".
      storedTemplate = body.invoiceTemplate?.trim() ? body.invoiceTemplate : null;
      return Promise.resolve(
        jsonResponse({ weeksPerMonth: 3.25, invoiceTemplate: storedTemplate }),
      );
    }
    if (url === '/api/instructor/settings') {
      return Promise.resolve(
        jsonResponse({ weeksPerMonth: 3.25, invoiceTemplate: storedTemplate }),
      );
    }
    if (url === '/api/instructor/1') return Promise.resolve(jsonResponse(instructor));
    return Promise.resolve(jsonResponse({}, false));
  });
  vi.stubGlobal('fetch', fetchMock);
  confirmAction.mockReset().mockResolvedValue(true);
  Object.values(notify).forEach((fn) => fn.mockReset());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('InvoiceTextSettings', () => {
  it('shows the default text with a hint when none is configured', async () => {
    const wrapper = mountCard();
    await flushPromises();

    expect(textarea(wrapper).tagName).toBe('TEXTAREA');
    expect(textarea(wrapper).value).toBe(DEFAULT_INSTRUCTOR_INVOICE_TEMPLATE);
    expect(wrapper.find('[data-testid="invoice-template-default-hint"]').text()).toBe(
      'Using the default text.',
    );
  });

  it('shows a configured template without the default hint', async () => {
    storedTemplate = 'Miete {name}';
    const wrapper = mountCard();
    await flushPromises();

    expect(textarea(wrapper).value).toBe('Miete {name}');
    expect(wrapper.find('[data-testid="invoice-template-default-hint"]').exists()).toBe(false);
  });

  it('previews the text with the first instructor', async () => {
    const wrapper = mountCard();
    await flushPromises();

    expect(preview(wrapper)).toBe(
      'Raummiete 6 Monate\n7,5 h/Woche × 3,25 Wochen × 6 Monate × 12,00 €',
    );
    expect(wrapper.find('[data-testid="invoice-template-example-caption"]').exists()).toBe(false);
  });

  it('previews the newest instructor when an older one finishes loading later', async () => {
    let answerFirst!: (value: Response) => void;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/instructor/1') {
        return new Promise<Response>((resolve) => (answerFirst = resolve));
      }
      if (url === '/api/instructor/2') {
        return Promise.resolve(jsonResponse({ ...instructor, id: 2, months: 3 }));
      }
      if (url === '/api/instructor/settings' && !init?.method) {
        return Promise.resolve(jsonResponse({ weeksPerMonth: 3.25, invoiceTemplate: null }));
      }
      return Promise.resolve(jsonResponse({}, false));
    });
    const wrapper = mountCard(1);
    await flushPromises();

    await wrapper.setProps({ previewInstructorId: 2 });
    await flushPromises();
    answerFirst(jsonResponse(instructor));
    await flushPromises();

    expect(preview(wrapper)).toContain('3 Monate');
  });

  it('previews with example values when there is no instructor', async () => {
    const wrapper = mountCard(null);
    await flushPromises();

    expect(preview(wrapper)).toBe(
      'Raummiete 6 Monate\n7,5 h/Woche × 3,25 Wochen × 6 Monate × 12,50 €',
    );
    expect(wrapper.find('[data-testid="invoice-template-example-caption"]').exists()).toBe(true);
  });

  it('falls back to the default weeks per month for an invalid value', async () => {
    const wrapper = mountCard(1, 0);
    await flushPromises();
    expect(preview(wrapper)).toContain('3,25 Wochen');
  });

  it('updates the preview while typing', async () => {
    const wrapper = mountCard();
    await flushPromises();

    await wrapper.find('[data-testid="invoice-template"]').setValue('Für {name}\n{zeiten}');

    expect(preview(wrapper)).toBe('Für Bernd Bach\nMo 08:00–15:30');
  });

  it('previews the default text when the textarea is blank', async () => {
    const wrapper = mountCard();
    await flushPromises();

    await wrapper.find('[data-testid="invoice-template"]').setValue('   ');

    expect(preview(wrapper)).toBe(
      'Raummiete 6 Monate\n7,5 h/Woche × 3,25 Wochen × 6 Monate × 12,00 €',
    );
  });

  it('flags unknown placeholders and disables save', async () => {
    const wrapper = mountCard();
    await flushPromises();

    await wrapper.find('[data-testid="invoice-template"]').setValue('Raummiete {monat}');

    expect(wrapper.find('[data-testid="invoice-template-error"]').text()).toBe(
      'Unknown placeholders: {monat}',
    );
    expect(
      wrapper.find('[data-testid="save-invoice-template"]').attributes('disabled'),
    ).toBeDefined();
  });

  it('inserts a placeholder at the cursor', async () => {
    const wrapper = mountCard();
    await flushPromises();
    await wrapper.find('[data-testid="invoice-template"]').setValue('AB');
    textarea(wrapper).setSelectionRange(1, 1);

    const button = wrapper.find('[data-testid="placeholder-name"]');
    expect(button.text()).toBe('{name}');
    await button.trigger('click');
    await flushPromises();

    expect(textarea(wrapper).value).toBe('A{name}B');
    expect(document.activeElement).toBe(textarea(wrapper));
  });

  it('saves the template', async () => {
    const wrapper = mountCard();
    await flushPromises();
    await wrapper.find('[data-testid="invoice-template"]').setValue('Miete {name}');

    await wrapper.find('[data-testid="save-invoice-template"]').trigger('click');
    await flushPromises();

    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ invoiceTemplate: 'Miete {name}' });
    expect(notify.success).toHaveBeenCalledWith('Invoice text saved');
    expect(wrapper.find('[data-testid="invoice-template-default-hint"]').exists()).toBe(false);
  });

  it('keeps save disabled for a freshly loaded template', async () => {
    storedTemplate = 'Miete {name}';
    const wrapper = mountCard();
    await flushPromises();

    expect(
      wrapper.find('[data-testid="save-invoice-template"]').attributes('disabled'),
    ).toBeDefined();
  });

  it('enables save when the text changes and disables it again after saving', async () => {
    const wrapper = mountCard();
    await flushPromises();
    const save = () => wrapper.find('[data-testid="save-invoice-template"]');

    await wrapper.find('[data-testid="invoice-template"]').setValue('Miete {name}');
    expect(save().attributes('disabled')).toBeUndefined();

    await save().trigger('click');
    await flushPromises();
    expect(save().attributes('disabled')).toBeDefined();
  });

  it('shows the default text after saving a blank template', async () => {
    storedTemplate = 'Miete {name}';
    const wrapper = mountCard();
    await flushPromises();
    await wrapper.find('[data-testid="invoice-template"]').setValue('   ');

    await wrapper.find('[data-testid="save-invoice-template"]').trigger('click');
    await flushPromises();

    expect(textarea(wrapper).value).toBe(DEFAULT_INSTRUCTOR_INVOICE_TEMPLATE);
    expect(wrapper.find('[data-testid="invoice-template-default-hint"]').exists()).toBe(true);
  });

  it('resets to the default after confirmation', async () => {
    storedTemplate = 'Miete {name}';
    const wrapper = mountCard();
    await flushPromises();

    await wrapper.find('[data-testid="reset-invoice-template"]').trigger('click');
    await flushPromises();

    expect(confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({ header: 'Reset invoice text', acceptLabel: 'Reset' }),
    );
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ invoiceTemplate: null });
    expect(textarea(wrapper).value).toBe(DEFAULT_INSTRUCTOR_INVOICE_TEMPLATE);
    expect(wrapper.find('[data-testid="invoice-template-default-hint"]').exists()).toBe(true);
    expect(notify.success).toHaveBeenCalledWith('Invoice text reset to the default');
  });

  it('does not reset when the confirmation is declined', async () => {
    storedTemplate = 'Miete {name}';
    confirmAction.mockResolvedValue(false);
    const wrapper = mountCard();
    await flushPromises();

    await wrapper.find('[data-testid="reset-invoice-template"]').trigger('click');
    await flushPromises();

    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    expect(textarea(wrapper).value).toBe('Miete {name}');
  });

  it('toasts the server error when saving fails', async () => {
    const wrapper = mountCard();
    await flushPromises();
    await wrapper.find('[data-testid="invoice-template"]').setValue('Miete {name}');
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(
        jsonResponse({ error: 'Invoice text must be at most 2000 characters' }, false),
      ),
    );

    await wrapper.find('[data-testid="save-invoice-template"]').trigger('click');
    await flushPromises();

    expect(notify.error).toHaveBeenCalledWith('Invoice text must be at most 2000 characters');
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('disables editing and saving when the settings cannot be loaded', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({}, false)));
    const wrapper = mountCard();
    await flushPromises();

    expect(wrapper.find('[data-testid="invoice-template-error"]').text()).toBe(
      'Could not load invoice text',
    );
    expect(textarea(wrapper).readOnly).toBe(true);
    expect(
      wrapper.find('[data-testid="save-invoice-template"]').attributes('disabled'),
    ).toBeDefined();
    expect(
      wrapper.find('[data-testid="reset-invoice-template"]').attributes('disabled'),
    ).toBeDefined();
  });
});
