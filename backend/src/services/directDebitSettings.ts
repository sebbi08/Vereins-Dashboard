import type { Prisma, PrismaClient } from '../../prisma/generated/client.js';
import type { DirectDebitCreditor } from 'shared';
import { parseCreditor } from './requestParsing.js';

export const DIRECT_DEBIT_CREDITOR_KEY = 'directDebitCreditor';

export const EMPTY_CREDITOR: DirectDebitCreditor = { name: '', iban: '', bic: '', creditorId: '' };

/** The stored creditor; all fields empty when none is stored or the value cannot be read. */
export async function readCreditor(
  db: PrismaClient | Prisma.TransactionClient,
): Promise<DirectDebitCreditor> {
  const row = await db.systemSetting.findUnique({ where: { key: DIRECT_DEBIT_CREDITOR_KEY } });
  if (row) {
    try {
      const parsed = parseCreditor(JSON.parse(row.value));
      if ('value' in parsed) return parsed.value;
    } catch {
      // unreadable JSON: treat as not configured
    }
  }
  return { ...EMPTY_CREDITOR };
}
