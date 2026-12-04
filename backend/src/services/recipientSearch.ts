import { prisma } from '../prismaClient.js';

const SEARCH_LIMIT = 20;

/** Invoice recipients whose name contains `search`, by name; at most 20 unless `all`. */
export function searchRecipients(search: string, options: { all?: boolean } = {}) {
  return prisma.invoiceRecipient.findMany({
    where: search ? { name: { contains: search } } : {},
    orderBy: { name: 'asc' },
    take: options.all ? undefined : SEARCH_LIMIT,
  });
}
