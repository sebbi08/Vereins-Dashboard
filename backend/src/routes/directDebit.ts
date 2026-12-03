import { Router, type Response } from 'express';
import { prisma } from '../prismaClient.js';
import {
  createDirectDebitExport,
  DirectDebitError,
  listDirectDebitExports,
  listOpenDirectDebits,
  removeInvoiceFromExport,
  undoDirectDebitExport,
} from '../services/directDebit.js';
import {
  parseDirectDebitExportBody,
  todayAsCalendarDayString,
} from '../services/requestParsing.js';

export const directDebitRouter = Router();

function parseId(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Runs `action`; a refused business rule answers with its status and message. */
async function answering<T>(res: Response, action: () => Promise<T>): Promise<T | undefined> {
  try {
    return await action();
  } catch (err) {
    if (!(err instanceof DirectDebitError)) throw err;
    res.status(err.status).json({ error: err.message });
    return undefined;
  }
}

// GET /api/direct-debit/open
directDebitRouter.get('/open', async (_req, res) => {
  res.json(await listOpenDirectDebits(prisma));
});

// POST /api/direct-debit/export — creates the export and answers with its SEPA file
directDebitRouter.post('/export', async (req, res) => {
  const parsed = parseDirectDebitExportBody(req.body);
  if ('error' in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const body = parsed.value;
  const xml = await answering(res, () =>
    createDirectDebitExport(prisma, body, todayAsCalendarDayString()),
  );
  if (xml === undefined) return;
  res
    .status(200)
    .set('Content-Type', 'application/xml; charset=utf-8')
    .set(
      'Content-Disposition',
      `attachment; filename="sepa-lastschrift-${body.collectionDate}.xml"`,
    )
    .send(xml);
});

// GET /api/direct-debit/exports
directDebitRouter.get('/exports', async (_req, res) => {
  res.json(await listDirectDebitExports(prisma));
});

// DELETE /api/direct-debit/exports/:id — undo: releases the invoices of the export
directDebitRouter.delete('/exports/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (id === null) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  const done = await answering(res, async () => {
    await undoDirectDebitExport(prisma, id);
    return true;
  });
  if (done) res.status(204).end();
});

// DELETE /api/direct-debit/invoice/:invoiceId — takes one invoice out of its export
directDebitRouter.delete('/invoice/:invoiceId', async (req, res) => {
  const id = parseId(req.params.invoiceId);
  if (id === null) {
    res.status(400).json({ error: 'Invalid ID' });
    return;
  }
  const done = await answering(res, async () => {
    await removeInvoiceFromExport(prisma, id);
    return true;
  });
  if (done) res.status(204).end();
});
