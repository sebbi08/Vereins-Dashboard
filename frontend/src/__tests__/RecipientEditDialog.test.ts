import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { InvoiceRecipientDto } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RecipientEditDialog from '../components/RecipientEditDialog.vue';
import { withPrimeVue } from './helpers/primeVue';

const { confirmAction } = vi.hoisted(() => ({ confirmAction: vi.fn() }));
vi.mock('../composables/useConfirmAction', () => ({
  useConfirmAction: () => ({ confirmAction }),
}));

const recipient: InvoiceRecipientDto = {
  id: 7,
  name: 'Anna Alt',
  street: 'Hauptstr. 1',
  city: 'Berlin',
  email: 'anna@x.de',
  salutation: 'Frau',
  accountHolder: 'Anna A.',
  iban: 'DE89370400440532013000',
  bic: '',
  mandateReference: 'MV-1',
  mandateSignatureDate: '2024-03-01',
};
const bare: InvoiceRecipientDto = {
  ...recipient,
  accountHolder: null,
  iban: null,
  bic: null,
  mandateReference: null,
  mandateSignatureDate: null,
};

let reply: { status: number; body: unknown };
const fetchMock = vi.fn(async () => ({
  ok: reply.status < 400,
  status: reply.status,
  json: () => Promise.resolve(reply.body),
}));

let wrapper: VueWrapper;

async function mountDialog(r: InvoiceRecipientDto = recipient) {
  wrapper = mount(RecipientEditDialog, {
    props: { visible: true, recipient: r },
    attachTo: document.body,
    global: withPrimeVue(),
  });
  await flushPromises();
}

function input(selector: string): HTMLInputElement {
  const el = document.body.querySelector<HTMLInputElement>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
}

async function type(selector: string, value: string) {
  const el = input(selector);
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  await flushPromises();
}

function button(testid: string): HTMLButtonElement {
  return input(`[data-testid="${testid}"]`) as unknown as HTMLButtonElement;
}

beforeEach(() => {
  reply = { status: 200, body: recipient };
  fetchMock.mockClear();
  confirmAction.mockReset().mockResolvedValue(true);
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  wrapper.unmount();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('RecipientEditDialog', () => {
  it('prefills all fields including bank details', async () => {
    await mountDialog();
    expect(input('#recipient-name').value).toBe('Anna Alt');
    expect(input('#recipient-street').value).toBe('Hauptstr. 1');
    expect(input('#recipient-city').value).toBe('Berlin');
    expect(input('#recipient-email').value).toBe('anna@x.de');
    expect(input('#recipient-salutation').value).toBe('Frau');
    expect(input('#recipient-bank-holder').value).toBe('Anna A.');
    expect(input('#recipient-bank-iban').value).toBe('DE89370400440532013000');
    expect(input('#recipient-bank-bic').value).toBe('');
    expect(input('#recipient-bank-mandate').value).toBe('MV-1');
    expect(input('#recipient-bank-signed').value).toBe('01.03.2024');
  });

  it('saves via PATCH with bank details and emits saved', async () => {
    reply = { status: 200, body: { ...recipient, city: 'Bremen' } };
    await mountDialog();
    await type('#recipient-city', 'Bremen');
    await type('#recipient-bank-bic', 'COBADEFFXXX');

    button('recipient-save').click();
    await flushPromises();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/invoice-recipient/7');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({
      name: 'Anna Alt',
      street: 'Hauptstr. 1',
      city: 'Bremen',
      email: 'anna@x.de',
      salutation: 'Frau',
      bankDetails: {
        accountHolder: 'Anna A.',
        iban: 'DE89370400440532013000',
        bic: 'COBADEFFXXX',
        mandateReference: 'MV-1',
        mandateSignatureDate: '2024-03-01',
      },
    });
    expect(wrapper.emitted('saved')?.[0]).toEqual([{ ...recipient, city: 'Bremen' }]);
    expect(wrapper.emitted('update:visible')?.[0]).toEqual([false]);
  });

  it('shows the server error and stays open', async () => {
    reply = { status: 400, body: { error: 'IBAN is invalid' } };
    await mountDialog();
    button('recipient-save').click();
    await flushPromises();

    expect(input('[data-testid="recipient-dialog-error"]').textContent).toContain(
      'IBAN is invalid',
    );
    expect(wrapper.emitted('saved')).toBeUndefined();
    expect(wrapper.emitted('update:visible')).toBeUndefined();
  });

  it('asks before discarding changes', async () => {
    await mountDialog();
    button('recipient-cancel').click();
    await flushPromises();
    expect(confirmAction).not.toHaveBeenCalled();
    expect(wrapper.emitted('update:visible')?.[0]).toEqual([false]);

    await type('#recipient-name', 'Anna Neu');
    confirmAction.mockResolvedValueOnce(false);
    button('recipient-cancel').click();
    await flushPromises();
    expect(confirmAction).toHaveBeenCalledWith(
      expect.objectContaining({ header: 'Discard changes?' }),
    );
    expect(wrapper.emitted('update:visible')).toHaveLength(1);

    button('recipient-cancel').click();
    await flushPromises();
    expect(wrapper.emitted('update:visible')).toHaveLength(2);
  });

  it('fills the account holder from the name when bank details are started', async () => {
    await mountDialog(bare);
    expect(input('#recipient-bank-holder').value).toBe('');
    await type('#recipient-bank-iban', 'DE89');
    expect(input('#recipient-bank-holder').value).toBe('Anna Alt');

    await type('#recipient-bank-holder', 'Anna Konto');
    await type('#recipient-bank-mandate', 'M-1');
    expect(input('#recipient-bank-holder').value).toBe('Anna Konto');
  });

  it('validates a field on blur, under that field', async () => {
    await mountDialog(bare);
    await type('#recipient-bank-iban', 'DE00');
    expect(document.body.querySelector('[data-testid="bank-iban-error"]')).toBeNull();
    input('#recipient-bank-iban').dispatchEvent(new Event('blur'));
    await flushPromises();
    expect(input('[data-testid="bank-iban-error"]').textContent).toContain('IBAN is invalid');
  });
});
