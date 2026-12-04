import supertest from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultCollectionDate } from '../../../../shared/src/sepa';
import { initializeApp } from '../../init';
import { prisma } from '../../prismaClient';
import { todayAsCalendarDayString } from '../../services/requestParsing';
import { buildDirectDebitXml } from '../../services/sepaDirectDebit';
import { createTestApp, signedInAgent } from './authHelpers';
import { useCleanDatabase } from './helpers';

vi.mock('../../services/sepaDirectDebit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/sepaDirectDebit')>();
  return { ...actual, buildDirectDebitXml: vi.fn(actual.buildDirectDebitXml) };
});

let request: ReturnType<typeof supertest>;

beforeAll(async () => {
  await initializeApp();
  request = await signedInAgent(createTestApp());
});

useCleanDatabase();

const creditor = {
  name: 'Musikverein Beispielstadt e.V.',
  iban: 'DE02120300000000202051',
  bic: '',
  creditorId: 'DE98ZZZ09999999999',
};

const completeBank = {
  accountHolder: 'Anna Mueller',
  iban: 'DE89370400440532013000',
  bic: 'COBADEFFXXX',
  mandateReference: 'MV-007',
  mandateSignatureDate: '2024-03-01',
};

const today = todayAsCalendarDayString();
const collectionDate = defaultCollectionDate(today);

async function seedCreditor(value: Record<string, string> = creditor) {
  await prisma.systemSetting.upsert({
    where: { key: 'directDebitCreditor' },
    create: { key: 'directDebitCreditor', value: JSON.stringify(value) },
    update: { value: JSON.stringify(value) },
  });
}

async function seedTemplate() {
  return (
    (await prisma.template.findFirst()) ??
    prisma.template.create({
      data: {
        type: 'RECHNUNG',
        version: 1,
        fileName: 'template.docx',
        filePath: 'templates/template.docx',
        active: true,
      },
    })
  );
}

let nextRunningNumber = 1;

interface SeedOptions {
  name?: string;
  year?: number;
  runningNumber?: number;
  title?: string;
  netCents?: number;
  status?: string;
  paid?: boolean;
  directDebit?: boolean;
  bank?: Partial<typeof completeBank>;
  recipientId?: number;
}

async function seedInvoice(options: SeedOptions = {}) {
  const template = await seedTemplate();
  const year = options.year ?? 2026;
  const runningNumber = options.runningNumber ?? nextRunningNumber++;
  const name = options.name ?? 'Anna Müller';
  const invoiceDate = new Date(`${year}-11-01T00:00:00.000Z`);
  const recipientId =
    options.recipientId ??
    (
      await prisma.invoiceRecipient.create({
        data: { name, street: 'Weg 1', city: 'Ulm', ...completeBank, ...options.bank },
      })
    ).id;
  const invoice = await prisma.invoice.create({
    data: {
      number: `${runningNumber} / ${year}`,
      year,
      runningNumber,
      recipientId,
      invoiceDate,
      status: options.status ?? 'AKTIV',
      paid: options.paid ?? false,
    },
  });
  await prisma.invoiceRevision.create({
    data: {
      invoiceId: invoice.id,
      revisionNumber: 1,
      salutation: '',
      name,
      street: 'Weg 1',
      city: 'Ulm',
      invoiceDate,
      title: options.title ?? 'Raummiete Dezember',
      positions: JSON.stringify([{ text: 'Miete', priceInCents: options.netCents ?? 10000 }]),
      vat: 19,
      directDebit: options.directDebit ?? true,
      email: '',
      emailSalutation: '',
      templateId: template.id,
      pdfStatus: 'OK',
    },
  });
  return invoice;
}

function exportInvoices(invoiceIds: number[], date = collectionDate) {
  return request
    .post('/api/direct-debit/export')
    .send({ invoiceIds, collectionDate: date })
    .buffer(true)
    .parse((res, done) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => done(null, body));
    });
}

function errorOf(res: { body: unknown }) {
  return (JSON.parse(res.body as string) as { error: string }).error;
}

async function openIds() {
  const res = await request.get('/api/direct-debit/open');
  expect(res.status).toBe(200);
  return (res.body as { invoiceId: number }[]).map((item) => item.invoiceId);
}

describe('GET /api/direct-debit/open', () => {
  it('lists active unpaid direct debit invoices of any age', async () => {
    await seedCreditor();
    const recent = await seedInvoice({ year: 2026, runningNumber: 3 });
    const old = await seedInvoice({ year: 2025, runningNumber: 40, netCents: 5000 });

    const res = await request.get('/api/direct-debit/open');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body[0]).toEqual({
      invoiceId: old.id,
      invoiceNumber: '40 / 2025',
      title: 'Raummiete Dezember',
      invoiceDate: '2025-11-01',
      amountCents: 5950,
      recipient: expect.objectContaining({
        name: 'Anna Müller',
        iban: 'DE89370400440532013000',
        mandateReference: 'MV-007',
      }),
      bankDetailsComplete: true,
    });
    expect(res.body[1]).toMatchObject({ invoiceId: recent.id, amountCents: 11900 });
    expect(res.body[0].recipient).not.toHaveProperty('createdAt');
  });

  it('leaves out paid, cancelled, bank transfer and exported invoices', async () => {
    await seedCreditor();
    const open = await seedInvoice();
    await seedInvoice({ paid: true });
    await seedInvoice({ status: 'STORNIERT' });
    await seedInvoice({ directDebit: false });
    const exported = await seedInvoice();
    expect((await exportInvoices([exported.id])).status).toBe(200);

    expect(await openIds()).toEqual([open.id]);
  });

  it('decides by the active revision, not by an older replaced one', async () => {
    const template = await seedTemplate();
    const addRevision = (
      invoiceId: number,
      revisionNumber: number,
      status: string,
      directDebit: boolean,
    ) =>
      prisma.invoiceRevision.create({
        data: {
          invoiceId,
          revisionNumber,
          status,
          salutation: '',
          name: 'Anna Müller',
          street: 'Weg 1',
          city: 'Ulm',
          invoiceDate: new Date('2026-11-01T00:00:00.000Z'),
          title: 'Raummiete Dezember',
          positions: JSON.stringify([{ text: 'Miete', priceInCents: 10000 }]),
          vat: 19,
          directDebit,
          email: '',
          emailSalutation: '',
          templateId: template.id,
          pdfStatus: 'OK',
        },
      });
    // seedInvoice creates revision 1 (AKTIV); mark it replaced and add the new active one
    const switchedOff = await seedInvoice({ directDebit: true });
    await prisma.invoiceRevision.updateMany({
      where: { invoiceId: switchedOff.id },
      data: { status: 'ERSETZT' },
    });
    await addRevision(switchedOff.id, 2, 'AKTIV', false);
    const switchedOn = await seedInvoice({ directDebit: false });
    await prisma.invoiceRevision.updateMany({
      where: { invoiceId: switchedOn.id },
      data: { status: 'ERSETZT' },
    });
    await addRevision(switchedOn.id, 2, 'AKTIV', true);

    expect(await openIds()).toEqual([switchedOn.id]);
  });

  it('leaves out invoices without a positive amount', async () => {
    const open = await seedInvoice();
    await seedInvoice({ netCents: 0 });
    expect(await openIds()).toEqual([open.id]);
  });

  it('marks invoices without complete bank details', async () => {
    const invoice = await seedInvoice({ bank: { mandateReference: '' } });
    const res = await request.get('/api/direct-debit/open');
    expect(res.body).toEqual([
      expect.objectContaining({ invoiceId: invoice.id, bankDetailsComplete: false }),
    ]);
  });
});

describe('POST /api/direct-debit/export', () => {
  it('exports the selected invoices', async () => {
    await seedCreditor();
    const first = await seedInvoice({ netCents: 10000 });
    const second = await seedInvoice({ netCents: 20000 });
    const left = await seedInvoice();

    const res = await exportInvoices([first.id, second.id]);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/xml; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="sepa-lastschrift-${collectionDate}.xml"`,
    );
    const xml = res.body as string;
    expect(xml).toContain('<NbOfTxs>2</NbOfTxs>');
    expect(xml).toContain(`<ReqdColltnDt>${collectionDate}</ReqdColltnDt>`);
    expect(xml).toContain(`<Ustrd>RE ${first.number} Raummiete Dezember</Ustrd>`);
    expect(xml).toContain(`<EndToEndId>${first.number.replace(/ /g, '')}</EndToEndId>`);

    const exportRow = await prisma.directDebitExport.findFirstOrThrow();
    expect(xml).toContain(`<MsgId>${exportRow.messageId}</MsgId>`);
    expect(exportRow.messageId).toMatch(new RegExp(`^MVD-DD-${exportRow.id}-\\d{14}$`));
    expect(exportRow.collectionDate.toISOString()).toBe(`${collectionDate}T00:00:00.000Z`);

    const marked = await prisma.invoice.findMany({
      where: { id: { in: [first.id, second.id] } },
      orderBy: { id: 'asc' },
    });
    expect(marked.map((i) => [i.directDebitExportId, i.directDebitAmountCents, i.paid])).toEqual([
      [exportRow.id, 11900, false],
      [exportRow.id, 23800, false],
    ]);
    expect(await openIds()).toEqual([left.id]);
  });

  it('lists the export with its invoices', async () => {
    await seedCreditor();
    const first = await seedInvoice({ netCents: 10000 });
    const second = await seedInvoice({ netCents: 20000, name: 'Bernd Bauer' });
    await exportInvoices([second.id, first.id]);

    const res = await request.get('/api/direct-debit/exports');
    expect(res.status).toBe(200);
    const row = await prisma.directDebitExport.findFirstOrThrow();
    expect(res.body).toEqual([
      {
        id: row.id,
        messageId: row.messageId,
        collectionDate,
        createdAt: row.createdAt.toISOString(),
        totalCents: 35700,
        invoices: [
          {
            invoiceId: first.id,
            invoiceNumber: first.number,
            recipientName: 'Anna Müller',
            amountCents: 11900,
            paid: false,
          },
          {
            invoiceId: second.id,
            invoiceNumber: second.number,
            recipientName: 'Bernd Bauer',
            amountCents: 23800,
            paid: false,
          },
        ],
      },
    ]);
  });

  it('lists exports newest first', async () => {
    await seedCreditor();
    const first = await seedInvoice();
    const second = await seedInvoice();
    await exportInvoices([first.id]);
    await exportInvoices([second.id]);
    const res = await request.get('/api/direct-debit/exports');
    expect(
      res.body.map((e: { invoices: { invoiceId: number }[] }) => e.invoices[0].invoiceId),
    ).toEqual([second.id, first.id]);
  });

  it('refuses an invoice that is already exported', async () => {
    await seedCreditor();
    const invoice = await seedInvoice();
    expect((await exportInvoices([invoice.id])).status).toBe(200);

    const res = await exportInvoices([invoice.id]);
    expect(res.status).toBe(409);
    expect(errorOf(res)).toBe(`Invoice ${invoice.number} is no longer open`);
    expect(await prisma.directDebitExport.count()).toBe(1);
  });

  it('puts an invoice into only one of two simultaneous exports', async () => {
    await seedCreditor();
    const invoice = await seedInvoice();
    const results = await Promise.all([exportInvoices([invoice.id]), exportInvoices([invoice.id])]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.directDebitExport.count()).toBe(1);
  });

  it('refuses the whole request when one invoice is no longer open', async () => {
    await seedCreditor();
    const open = await seedInvoice();
    const paid = await seedInvoice({ paid: true });
    const res = await exportInvoices([open.id, paid.id]);
    expect(res.status).toBe(409);
    expect(errorOf(res)).toBe(`Invoice ${paid.number} is no longer open`);
    expect(await prisma.directDebitExport.count()).toBe(0);
    expect(await openIds()).toEqual([open.id]);
  });

  it('refuses an unknown invoice', async () => {
    await seedCreditor();
    const res = await exportInvoices([99999]);
    expect(res.status).toBe(404);
    expect(await prisma.directDebitExport.count()).toBe(0);
  });

  it('refuses a collection date of today', async () => {
    await seedCreditor();
    const invoice = await seedInvoice();
    const res = await exportInvoices([invoice.id], today);
    expect(res.status).toBe(400);
    expect(errorOf(res)).toBe('Collection date must be after today');
  });

  it('refuses to export without creditor settings', async () => {
    const invoice = await seedInvoice();
    const res = await exportInvoices([invoice.id]);
    expect(res.status).toBe(400);
    expect(errorOf(res)).toBe('Direct debit settings are incomplete');
  });

  it('refuses a club name that SEPA cannot write', async () => {
    await seedCreditor({ ...creditor, name: '音楽協会' });
    const invoice = await seedInvoice();
    const res = await exportInvoices([invoice.id]);
    expect(res.status).toBe(400);
    expect(errorOf(res)).toBe('Club name cannot be written in a SEPA file');
  });

  it('refuses invoices with incomplete bank details', async () => {
    await seedCreditor();
    const complete = await seedInvoice();
    const incomplete = await seedInvoice({ name: 'Bernd Bauer', bank: { iban: '' } });
    const res = await exportInvoices([complete.id, incomplete.id]);
    expect(res.status).toBe(400);
    expect(errorOf(res)).toBe('Bank details of Bernd Bauer are incomplete');
    expect(await prisma.directDebitExport.count()).toBe(0);
    expect(await openIds()).toEqual([complete.id, incomplete.id]);
  });

  it('refuses an invoice without a positive amount', async () => {
    await seedCreditor();
    const open = await seedInvoice();
    const free = await seedInvoice({ netCents: 0 });
    const res = await exportInvoices([open.id, free.id]);
    expect(res.status).toBe(400);
    expect(errorOf(res)).toBe(`Amount of invoice ${free.number} must be greater than 0`);
    expect(await prisma.directDebitExport.count()).toBe(0);
    expect(await openIds()).toEqual([open.id]);
  });

  it('refuses an account holder that SEPA cannot write', async () => {
    await seedCreditor();
    const invoice = await seedInvoice({ name: 'Anna Petrova', bank: { accountHolder: 'Анна' } });
    const res = await exportInvoices([invoice.id]);
    expect(res.status).toBe(400);
    expect(errorOf(res)).toBe('Account holder of Anna Petrova cannot be written in a SEPA file');
    expect(await prisma.directDebitExport.count()).toBe(0);
  });

  it('rolls everything back when the file cannot be built', async () => {
    await seedCreditor();
    const invoice = await seedInvoice();
    vi.mocked(buildDirectDebitXml).mockImplementationOnce(() => {
      throw new Error('broken library');
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await exportInvoices([invoice.id]);
      expect(res.status).toBe(500);
    } finally {
      consoleError.mockRestore();
    }
    expect(await prisma.directDebitExport.count()).toBe(0);
    expect(await openIds()).toEqual([invoice.id]);
  });

  it.each([
    [{}, 'Invalid request body'],
    [{ invoiceIds: 'x', collectionDate }, 'Invalid request body'],
    [{ invoiceIds: [1.5], collectionDate }, 'Invalid request body'],
    [{ invoiceIds: [1, 1], collectionDate }, 'Invalid request body'],
    [{ invoiceIds: [1] }, 'Invalid request body'],
    [{ invoiceIds: [1], collectionDate: '05.12.2026' }, 'Invalid request body'],
    [{ invoiceIds: [1], collectionDate: '2026-02-30' }, 'Invalid request body'],
    [{ invoiceIds: [], collectionDate }, 'Select at least one invoice'],
  ])('rejects the body %j', async (body, error) => {
    await seedCreditor();
    const res = await request.post('/api/direct-debit/export').send(body);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
  });
});

describe('DELETE /api/direct-debit/exports/:id', () => {
  it('undoes an export', async () => {
    await seedCreditor();
    const first = await seedInvoice();
    const second = await seedInvoice();
    await exportInvoices([first.id, second.id]);
    const row = await prisma.directDebitExport.findFirstOrThrow();

    const res = await request.delete(`/api/direct-debit/exports/${row.id}`);
    expect(res.status).toBe(204);
    expect(await prisma.directDebitExport.count()).toBe(0);
    const invoices = await prisma.invoice.findMany({ orderBy: { id: 'asc' } });
    expect(invoices.map((i) => [i.directDebitExportId, i.directDebitAmountCents])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(await openIds()).toEqual([first.id, second.id]);
  });

  it('refuses to undo an export with a paid invoice', async () => {
    await seedCreditor();
    const first = await seedInvoice();
    const second = await seedInvoice();
    await exportInvoices([first.id, second.id]);
    const row = await prisma.directDebitExport.findFirstOrThrow();
    await request.patch(`/api/invoice/${first.id}/paid`).send({ paid: true }).expect(200);

    const res = await request.delete(`/api/direct-debit/exports/${row.id}`);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Exports with paid invoices cannot be undone' });
    expect(await prisma.invoice.count({ where: { directDebitExportId: row.id } })).toBe(2);
  });

  it('answers 404 for an unknown export', async () => {
    expect((await request.delete('/api/direct-debit/exports/99999')).status).toBe(404);
    expect((await request.delete('/api/direct-debit/exports/abc')).status).toBe(400);
  });
});

describe('DELETE /api/direct-debit/invoice/:invoiceId', () => {
  it('removes a single invoice from its export', async () => {
    await seedCreditor();
    const first = await seedInvoice();
    const second = await seedInvoice();
    await exportInvoices([first.id, second.id]);
    const row = await prisma.directDebitExport.findFirstOrThrow();

    const res = await request.delete(`/api/direct-debit/invoice/${first.id}`);
    expect(res.status).toBe(204);
    const [removed, kept] = await prisma.invoice.findMany({ orderBy: { id: 'asc' } });
    expect([removed.directDebitExportId, removed.directDebitAmountCents]).toEqual([null, null]);
    expect([kept.directDebitExportId, kept.directDebitAmountCents]).toEqual([row.id, 11900]);
    expect(await openIds()).toEqual([first.id]);
  });

  it('deletes an export left without invoices', async () => {
    await seedCreditor();
    const invoice = await seedInvoice();
    await exportInvoices([invoice.id]);

    expect((await request.delete(`/api/direct-debit/invoice/${invoice.id}`)).status).toBe(204);
    const res = await request.get('/api/direct-debit/exports');
    expect(res.body).toEqual([]);
  });

  it('answers 404 for an invoice in no export', async () => {
    const invoice = await seedInvoice();
    expect((await request.delete(`/api/direct-debit/invoice/${invoice.id}`)).status).toBe(404);
    expect((await request.delete('/api/direct-debit/invoice/99999')).status).toBe(404);
  });
});

describe('exported invoices', () => {
  const revisionInputs = {
    salutation: '',
    name: 'Anna Müller',
    street: 'Weg 1',
    city: 'Ulm',
    invoiceDate: '2026-11-01',
    title: 'Raummiete Dezember',
    lineItems: [{ text: 'Miete', priceInCents: 10000 }],
    vat: 19,
    directDebit: true,
    email: '',
    emailSalutation: '',
  };

  it('keeps an exported invoice exported after cancel, revision without direct debit, or new amount', async () => {
    await seedCreditor();
    const cancelled = await seedInvoice();
    const switchedOff = await seedInvoice();
    const repriced = await seedInvoice();
    await exportInvoices([cancelled.id, switchedOff.id, repriced.id]);
    const row = await prisma.directDebitExport.findFirstOrThrow();

    await request.patch(`/api/invoice/${cancelled.id}/cancel`).expect(200);
    await request
      .post(`/api/invoice/${switchedOff.id}/revision`)
      .send({ inputs: { ...revisionInputs, directDebit: false } })
      .expect(201);
    await request
      .post(`/api/invoice/${repriced.id}/revision`)
      .send({
        inputs: { ...revisionInputs, lineItems: [{ text: 'Miete', priceInCents: 20000 }] },
        bankDetails: completeBank,
      })
      .expect(201);

    expect(await openIds()).toEqual([]);
    expect(await prisma.invoice.count({ where: { directDebitExportId: row.id } })).toBe(3);
    const detail = await request.get(`/api/invoice/${repriced.id}`);
    expect(detail.body.directDebitExport).toEqual({
      id: row.id,
      collectionDate,
      createdAt: row.createdAt.toISOString(),
      amountCents: 11900,
    });
    expect(detail.body.activeRevision.revisionNumber).toBe(2);
  });

  it('shows no export on an invoice detail outside of exports', async () => {
    const invoice = await seedInvoice();
    const detail = await request.get(`/api/invoice/${invoice.id}`);
    expect(detail.body.directDebitExport).toBeNull();
  });

  it('does not touch past exports when the recipient clears the IBAN', async () => {
    await seedCreditor();
    const invoice = await seedInvoice();
    await exportInvoices([invoice.id]);
    const before = (await request.get('/api/direct-debit/exports')).body;

    await request
      .patch(`/api/invoice-recipient/${invoice.recipientId}`)
      .send({ bankDetails: { ...completeBank, iban: '' } })
      .expect(200);

    expect((await request.get('/api/direct-debit/exports')).body).toEqual(before);
    const next = await seedInvoice({ recipientId: invoice.recipientId });
    const res = await request.get('/api/direct-debit/open');
    expect(res.body).toEqual([
      expect.objectContaining({ invoiceId: next.id, bankDetailsComplete: false }),
    ]);
  });

  it('lets the booking import match a collected debit confidently', async () => {
    await seedCreditor();
    const invoice = await seedInvoice({
      runningNumber: 12,
      name: 'Familie Schmidt',
      title: 'Raummiete Dezember',
      netCents: 10000,
    });
    await exportInvoices([invoice.id]);
    const amountCents = 11900;

    const res = await request.post('/api/invoice-payment/match').send({
      bookings: [
        {
          row: 1,
          date: collectionDate,
          payer: 'Anna Mueller',
          purpose: 'RE 12 / 2026 Raummiete Dezember',
          amountCents,
        },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0].level).toBe('CONFIDENT');
    expect(res.body.matches[0].candidates[0]).toMatchObject({ invoiceId: invoice.id, amountCents });
  });
});
