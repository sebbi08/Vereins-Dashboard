import { randomUUID } from 'crypto';
import type { DirectDebitExportDto, DirectDebitOpenItem, InvoiceDirectDebitExport } from 'shared';
import type { Prisma, PrismaClient } from '../../prisma/generated/client.js';
import {
  bankDetailsComplete,
  MAX_SEPA_NAME_LENGTH,
  toSepaText,
  validateCreditor,
} from '../../../shared/src/sepa.js';
import { readCreditor } from './directDebitSettings.js';
import { toRecipientDto } from './instructorRent.js';
import { calculateGross } from './invoiceCreation.js';
import { parseCalendarDay, type DirectDebitExportBody } from './requestParsing.js';
import {
  buildDirectDebitXml,
  directDebitMessageId,
  type DirectDebitLine,
} from './sepaDirectDebit.js';

/** A business rule refused the request; `status` and `message` are the answer. */
export class DirectDebitError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Active, unpaid, in no export, and the active revision is paid by direct debit. */
const OPEN_DIRECT_DEBIT = {
  status: 'AKTIV',
  paid: false,
  directDebitExportId: null,
  revisions: { some: { status: 'AKTIV', directDebit: true } },
} satisfies Prisma.InvoiceWhereInput;

const WITH_ACTIVE_REVISION = {
  recipient: true,
  revisions: { where: { status: 'AKTIV' }, orderBy: { revisionNumber: 'desc' }, take: 1 },
} satisfies Prisma.InvoiceInclude;

// number is text ("9 / 2026"); sort by its parts so 9 comes before 10
const BY_NUMBER = [
  { year: 'asc' },
  { runningNumber: 'asc' },
] satisfies Prisma.InvoiceOrderByWithRelationInput[];

type InvoiceWithActiveRevision = Prisma.InvoiceGetPayload<{
  include: typeof WITH_ACTIVE_REVISION;
}>;

function calendarDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isOpen(invoice: InvoiceWithActiveRevision): boolean {
  return (
    invoice.status === 'AKTIV' &&
    !invoice.paid &&
    invoice.directDebitExportId === null &&
    invoice.revisions[0]?.directDebit === true
  );
}

/** The invoices that can go into the next file, by invoice number. */
export async function listOpenDirectDebits(db: PrismaClient): Promise<DirectDebitOpenItem[]> {
  const invoices = await db.invoice.findMany({
    where: OPEN_DIRECT_DEBIT,
    include: WITH_ACTIVE_REVISION,
    orderBy: BY_NUMBER,
  });
  return invoices.flatMap((invoice) => {
    const revision = invoice.revisions[0];
    if (!revision) return [];
    const amountCents = calculateGross(revision.positions, revision.vat);
    // A debit of nothing cannot be collected (only old or odd data, new invoices need prices > 0)
    if (amountCents <= 0) return [];
    const recipient = toRecipientDto(invoice.recipient);
    return [
      {
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        title: revision.title,
        invoiceDate: calendarDay(invoice.invoiceDate),
        amountCents,
        recipient,
        bankDetailsComplete: bankDetailsComplete(recipient),
      },
    ];
  });
}

/** One debit of the file; refuses bank details the file cannot carry. */
function toLine(invoice: InvoiceWithActiveRevision, amountCents: number): DirectDebitLine {
  const { recipient } = invoice;
  const revision = invoice.revisions[0];
  if (!bankDetailsComplete(recipient)) {
    throw new DirectDebitError(400, `Bank details of ${recipient.name} are incomplete`);
  }
  const accountHolder = recipient.accountHolder ?? '';
  if (!toSepaText(accountHolder, MAX_SEPA_NAME_LENGTH)) {
    throw new DirectDebitError(
      400,
      `Account holder of ${recipient.name} cannot be written in a SEPA file`,
    );
  }
  return {
    invoiceNumber: invoice.number,
    title: revision.title,
    amountCents,
    accountHolder,
    iban: recipient.iban ?? '',
    bic: recipient.bic,
    mandateReference: recipient.mandateReference ?? '',
    mandateSignatureDate: recipient.mandateSignatureDate ?? '',
  };
}

/**
 * Creates the export of the given invoices and returns its XML. Everything happens in one
 * transaction: the invoices are re-read and marked only while still open, and an error while
 * building the file rolls the export back.
 */
export async function createDirectDebitExport(
  db: PrismaClient,
  body: DirectDebitExportBody,
  today: string,
): Promise<string> {
  const creditor = await readCreditor(db);
  if (validateCreditor(creditor)) {
    throw new DirectDebitError(400, 'Direct debit settings are incomplete');
  }
  if (!toSepaText(creditor.name, MAX_SEPA_NAME_LENGTH)) {
    throw new DirectDebitError(400, 'Club name cannot be written in a SEPA file');
  }
  const collectionDay = parseCalendarDay(body.collectionDate);
  if (!collectionDay || body.collectionDate <= today) {
    throw new DirectDebitError(400, 'Collection date must be after today');
  }

  return db.$transaction(async (tx) => {
    const invoices = await tx.invoice.findMany({
      where: { id: { in: body.invoiceIds } },
      include: WITH_ACTIVE_REVISION,
      orderBy: BY_NUMBER,
    });
    if (invoices.length !== body.invoiceIds.length) {
      throw new DirectDebitError(404, 'Invoice not found');
    }
    const closed = invoices.find((invoice) => !isOpen(invoice));
    if (closed) throw new DirectDebitError(409, `Invoice ${closed.number} is no longer open`);

    const debits = invoices.map((invoice) => {
      const revision = invoice.revisions[0];
      const amountCents = calculateGross(revision.positions, revision.vat);
      if (amountCents <= 0) {
        throw new DirectDebitError(
          400,
          `Amount of invoice ${invoice.number} must be greater than 0`,
        );
      }
      return { invoice, line: toLine(invoice, amountCents) };
    });

    const createdAt = new Date();
    // The message id contains the export id, which exists only once the row is created
    const created = await tx.directDebitExport.create({
      data: { messageId: `pending-${randomUUID()}`, collectionDate: collectionDay, createdAt },
    });
    const messageId = directDebitMessageId(created.id, createdAt);
    await tx.directDebitExport.update({ where: { id: created.id }, data: { messageId } });

    for (const { invoice, line } of debits) {
      // Conditional, so an invoice taken by a concurrent request is never in two exports
      const { count } = await tx.invoice.updateMany({
        where: { id: invoice.id, ...OPEN_DIRECT_DEBIT },
        data: { directDebitExportId: created.id, directDebitAmountCents: line.amountCents },
      });
      if (count !== 1) {
        throw new DirectDebitError(409, `Invoice ${invoice.number} is no longer open`);
      }
    }

    return buildDirectDebitXml({
      messageId,
      createdAt,
      collectionDate: body.collectionDate,
      creditor,
      lines: debits.map((debit) => debit.line),
    });
  });
}

/** Past exports, newest first, with their invoices by number. */
export async function listDirectDebitExports(db: PrismaClient): Promise<DirectDebitExportDto[]> {
  const exports = await db.directDebitExport.findMany({
    include: { invoices: { include: { recipient: true }, orderBy: BY_NUMBER } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  return exports.map((row) => {
    const invoices = row.invoices.map((invoice) => ({
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      recipientName: invoice.recipient.name,
      amountCents: invoice.directDebitAmountCents ?? 0,
      paid: invoice.paid,
    }));
    return {
      id: row.id,
      messageId: row.messageId,
      collectionDate: calendarDay(row.collectionDate),
      createdAt: row.createdAt.toISOString(),
      totalCents: invoices.reduce((sum, invoice) => sum + invoice.amountCents, 0),
      invoices,
    };
  });
}

/** Deletes an export and releases its invoices; refused while one of them is paid. */
export async function undoDirectDebitExport(db: PrismaClient, id: number): Promise<void> {
  await db.$transaction(async (tx) => {
    const row = await tx.directDebitExport.findUnique({
      where: { id },
      include: { invoices: { select: { paid: true } } },
    });
    if (!row) throw new DirectDebitError(404, 'Export not found');
    if (row.invoices.some((invoice) => invoice.paid)) {
      throw new DirectDebitError(409, 'Exports with paid invoices cannot be undone');
    }
    await tx.invoice.updateMany({
      where: { directDebitExportId: id },
      data: { directDebitExportId: null, directDebitAmountCents: null },
    });
    await tx.directDebitExport.delete({ where: { id } });
  });
}

/** Takes one invoice out of its export; an export left without invoices is deleted. */
export async function removeInvoiceFromExport(db: PrismaClient, invoiceId: number): Promise<void> {
  await db.$transaction(async (tx) => {
    const invoice = await tx.invoice.findUnique({
      where: { id: invoiceId },
      select: { directDebitExportId: true },
    });
    const exportId = invoice?.directDebitExportId;
    if (!exportId) throw new DirectDebitError(404, 'Invoice is in no SEPA file');
    await tx.invoice.update({
      where: { id: invoiceId },
      data: { directDebitExportId: null, directDebitAmountCents: null },
    });
    if ((await tx.invoice.count({ where: { directDebitExportId: exportId } })) === 0) {
      await tx.directDebitExport.delete({ where: { id: exportId } });
    }
  });
}

/** The export an invoice is in, for the invoice detail. */
export function invoiceDirectDebitExport(invoice: {
  directDebitAmountCents: number | null;
  directDebitExport: { id: number; collectionDate: Date; createdAt: Date } | null;
}): InvoiceDirectDebitExport | null {
  const row = invoice.directDebitExport;
  if (!row) return null;
  return {
    id: row.id,
    collectionDate: calendarDay(row.collectionDate),
    createdAt: row.createdAt.toISOString(),
    amountCents: invoice.directDebitAmountCents ?? 0,
  };
}
