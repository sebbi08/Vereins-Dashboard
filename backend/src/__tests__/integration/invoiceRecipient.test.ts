import supertest from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { initializeApp } from '../../init';
import { prisma } from '../../prismaClient';
import { createTestApp, signedInAgent } from './authHelpers';
import { useCleanDatabase } from './helpers';

let request: ReturnType<typeof supertest>;

beforeAll(async () => {
  await initializeApp();
  request = await signedInAgent(createTestApp());
});

useCleanDatabase();

function createRecipient(data: Record<string, string> = {}) {
  return prisma.invoiceRecipient.create({
    data: { name: 'Anna Müller', street: 'Weg 1', city: 'Ulm', ...data },
  });
}

const bankColumns = [
  'accountHolder',
  'iban',
  'bic',
  'mandateReference',
  'mandateSignatureDate',
] as const;

describe('PATCH /api/invoice-recipient/:id bank details', () => {
  it('stores normalized bank details', async () => {
    const recipient = await createRecipient();
    const res = await request.patch(`/api/invoice-recipient/${recipient.id}`).send({
      bankDetails: {
        accountHolder: ' Anna Müller ',
        iban: 'de89 3704 0044 0532 0130 00',
        bic: '',
        mandateReference: 'MV-UL-007',
        mandateSignatureDate: '2024-03-01',
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.iban).toBe('DE89370400440532013000');
    expect(res.body.bic).toBeNull();
    expect(res.body.accountHolder).toBe('Anna Müller');
    expect(res.body.mandateReference).toBe('MV-UL-007');
    expect(res.body.mandateSignatureDate).toBe('2024-03-01');
  });

  it('accepts incomplete bank details', async () => {
    const recipient = await createRecipient();
    const res = await request
      .patch(`/api/invoice-recipient/${recipient.id}`)
      .send({ bankDetails: { iban: 'DE89370400440532013000' } });
    expect(res.status).toBe(200);
    expect(res.body.iban).toBe('DE89370400440532013000');
    expect(res.body.mandateReference).toBeNull();
  });

  it('clears bank details', async () => {
    const recipient = await createRecipient({
      accountHolder: 'Anna',
      iban: 'DE89370400440532013000',
      bic: 'COBADEFFXXX',
      mandateReference: 'M1',
      mandateSignatureDate: '2024-03-01',
    });
    const res = await request.patch(`/api/invoice-recipient/${recipient.id}`).send({
      bankDetails: {
        accountHolder: '',
        iban: '',
        bic: '',
        mandateReference: '',
        mandateSignatureDate: '',
      },
    });
    expect(res.status).toBe(200);
    for (const column of bankColumns) expect(res.body[column]).toBeNull();
  });

  it('rejects a wrong IBAN checksum and stores nothing', async () => {
    const recipient = await createRecipient();
    const res = await request
      .patch(`/api/invoice-recipient/${recipient.id}`)
      .send({ bankDetails: { iban: 'DE89370400440532013001' }, city: 'Berlin' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'IBAN is invalid' });
    const stored = await prisma.invoiceRecipient.findUniqueOrThrow({ where: { id: recipient.id } });
    expect(stored.iban).toBeNull();
    expect(stored.city).toBe('Ulm');
  });

  it('rejects an IBAN with dashes', async () => {
    const recipient = await createRecipient();
    const res = await request
      .patch(`/api/invoice-recipient/${recipient.id}`)
      .send({ bankDetails: { iban: 'DE89-3704-0044-0532-0130-00' } });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'IBAN is invalid' });
  });

  it('rejects a signature date in the future', async () => {
    const recipient = await createRecipient();
    const res = await request
      .patch(`/api/invoice-recipient/${recipient.id}`)
      .send({ bankDetails: { mandateSignatureDate: '2999-01-01' } });
    expect(res.status).toBe(400);
  });

  it('rejects bank details of the wrong shape', async () => {
    const recipient = await createRecipient();
    const res = await request
      .patch(`/api/invoice-recipient/${recipient.id}`)
      .send({ bankDetails: { iban: 5 } });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid request body' });
  });

  it('keeps bank details when the patch has none', async () => {
    const recipient = await createRecipient({
      iban: 'DE89370400440532013000',
      mandateReference: 'M1',
    });
    const res = await request
      .patch(`/api/invoice-recipient/${recipient.id}`)
      .send({ city: 'Berlin' });
    expect(res.status).toBe(200);
    expect(res.body.city).toBe('Berlin');
    expect(res.body.iban).toBe('DE89370400440532013000');
    expect(res.body.mandateReference).toBe('M1');
  });
});
