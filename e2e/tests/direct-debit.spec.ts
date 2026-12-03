import { BACKEND_URL, uploadInvoiceTemplate } from './helpers';

async function acceptConfirm(label: string) {
  const accept = await $('.p-confirmdialog').$(`button=${label}`);
  await accept.waitForClickable({ timeout: 5000 });
  await accept.click();
}

async function saveCreditor() {
  const res = await fetch(`${BACKEND_URL}/api/settings/direct-debit`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'E2E Verein e.V.',
      iban: 'DE02120300000000202051',
      bic: 'BYLADEM1001',
      creditorId: 'DE98ZZZ09999999999',
    }),
  });
  expect(res.status).toBe(200);
}

/** A direct debit invoice with complete bank details; answers its id. */
async function createDirectDebitInvoice(): Promise<number> {
  const res = await fetch(`${BACKEND_URL}/api/invoice`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      inputs: {
        salutation: '',
        name: 'E2E Zahler GmbH',
        street: 'Zahlweg 1',
        city: 'Zahlstadt',
        invoiceDate: '2025-06-01',
        title: 'E2E Raummiete Juni',
        lineItems: [{ text: 'Raummiete Juni', priceInCents: 5000 }],
        vat: 19,
        directDebit: true,
        email: '',
        emailSalutation: '',
      },
      recipientData: { name: 'E2E Zahler GmbH', street: 'Zahlweg 1', city: 'Zahlstadt' },
      bankDetails: {
        accountHolder: 'E2E Zahler GmbH',
        iban: 'DE89370400440532013000',
        bic: '',
        mandateReference: 'MV-E2E-001',
        mandateSignatureDate: '2024-03-01',
      },
    }),
  });
  expect([200, 201, 202]).toContain(res.status);
  const id: number = (await res.json()).invoiceId;
  expect(id).toBeGreaterThan(0);
  return id;
}

const undoButton = '[data-testid^="undo-"]:not([data-testid$="-wrap"])';

describe('Direct debits', () => {
  let invoiceId = 0;

  before(async function () {
    this.timeout(60000);
    await uploadInvoiceTemplate();
    await saveCreditor();
    invoiceId = await createDirectDebitInvoice();
  });

  it('opens the page from the invoices page with the invoice preselected', async function () {
    this.timeout(30000);
    await browser.url('/invoice');
    await $('[data-testid="direct-debits"]').click();
    await (await $('h2=Direct debits')).waitForDisplayed({ timeout: 10000 });

    const row = await $('[data-testid="open-table"] tbody tr');
    await row.waitForDisplayed({ timeout: 10000 });
    await expect(row).toHaveText(expect.stringContaining('E2E Zahler GmbH'));
    await expect($('[data-testid="creditor-missing"]')).not.toBeExisting();
    await expect($('[data-testid="selection-summary"]')).toHaveText(
      expect.stringContaining('1 selected'),
    );
    await expect($('[data-testid="download-sepa"]')).toBeEnabled();
  });

  it('downloads the SEPA file and moves the invoice to Exported', async function () {
    this.timeout(30000);
    // record the response of the page's own download request
    await browser.execute(() => {
      const w = window as unknown as {
        __download?: { status: number; type: string | null; body: string };
      };
      const original = window.fetch.bind(window);
      window.fetch = async (...args: Parameters<typeof fetch>) => {
        const res = await original(...args);
        if (String(args[0]).endsWith('/api/direct-debit/export')) {
          const copy = res.clone();
          void copy.text().then((body) => {
            w.__download = { status: res.status, type: res.headers.get('Content-Type'), body };
          });
        }
        return res;
      };
    });

    await $('[data-testid="download-sepa"]').click();

    const exported = await $('[data-testid^="export-"]');
    await exported.waitForDisplayed({ timeout: 10000 });
    await expect(exported).toHaveText(expect.stringContaining('1 invoice'));
    await expect($('[data-testid="open-table"] tbody td[colspan]')).toBeDisplayed();

    await browser.waitUntil(async () => browser.execute(() => '__download' in window), {
      timeout: 5000,
    });
    const download = await browser.execute(
      () =>
        (window as unknown as { __download: { status: number; type: string; body: string } })
          .__download,
    );
    expect(download.status).toBe(200);
    expect(download.type).toContain('application/xml');
    expect(download.body).toContain('pain.008.001.08');
    expect(download.body).toContain('MV-E2E-001');
    expect(download.body).toContain('DE89370400440532013000');
  });

  it('undoes the export so the invoice is open again and not paid', async function () {
    this.timeout(30000);
    await $(undoButton).click();
    await acceptConfirm('Undo');
    await $('[data-testid^="export-"]').waitForExist({ reverse: true, timeout: 10000 });

    const row = await $('[data-testid="open-table"] tbody tr');
    await expect(row).toHaveText(expect.stringContaining('E2E Zahler GmbH'));
    await expect($('[data-testid="selection-summary"]')).toHaveText(
      expect.stringContaining('1 selected'),
    );

    await browser.url(`/invoice/${invoiceId}`);
    await expect($('[data-testid="payment-status"]')).toHaveText('Open');
  });
});
