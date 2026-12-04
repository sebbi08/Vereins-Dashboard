import supertest from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { initializeApp } from '../../init';
import { prisma } from '../../prismaClient';
import { createTestApp, signedInAgent } from './authHelpers';
import { useCleanDatabase } from './helpers';

beforeAll(async () => {
  await initializeApp();
});

useCleanDatabase();

afterEach(() => {
  vi.unstubAllEnvs();
});

async function createRecipient() {
  return prisma.invoiceRecipient.create({
    data: {
      name: 'Anna Alt',
      street: 'Hauptstr. 1',
      city: '12345 Berlin',
      email: null,
      salutation: null,
    },
  });
}

describe('POST /api/e2e/reset', () => {
  it('does not exist unless E2E_RESET_ENABLED is "true"', async () => {
    vi.stubEnv('E2E_RESET_ENABLED', '');
    await createRecipient();

    // Signed in, so the 404 is the missing route and not the missing session
    const agent = await signedInAgent(createTestApp());
    const res = await agent.post('/api/e2e/reset');

    expect(res.status).toBe(404);
    expect(await prisma.invoiceRecipient.count()).toBe(1);
  });

  it('does not exist in production even when the flag is set', async () => {
    vi.stubEnv('E2E_RESET_ENABLED', 'true');
    vi.stubEnv('NODE_ENV', 'production');
    await createRecipient();

    // createApp() alone would refuse production without the OIDC settings. Signed in, so the
    // 404 is the missing route and not the missing session.
    const agent = await signedInAgent(createTestApp());
    const res = await agent.post('/api/e2e/reset');

    expect(res.status).toBe(404);
    expect(await prisma.invoiceRecipient.count()).toBe(1);
  });

  it('wipes the data when the flag is set outside production', async () => {
    vi.stubEnv('E2E_RESET_ENABLED', 'true');
    await createRecipient();

    const res = await supertest(createApp()).post('/api/e2e/reset');

    expect(res.status).toBe(200);
    expect(await prisma.invoiceRecipient.count()).toBe(0);
  });

  it('also deletes sessions, groups and grants', async () => {
    vi.stubEnv('E2E_RESET_ENABLED', 'true');
    await prisma.session.create({
      data: {
        tokenHash: 'h',
        subject: 's',
        username: 'u',
        displayName: 'U',
        groups: '[]',
        groupsCheckedAt: new Date(),
      },
    });
    await prisma.authGroup.create({ data: { name: 'Vorstand' } });
    await prisma.areaGrant.create({ data: { groupName: 'Vorstand', area: 'invoice' } });

    const res = await supertest(createApp()).post('/api/e2e/reset');

    expect(res.status).toBe(200);
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.authGroup.count()).toBe(0);
    expect(await prisma.areaGrant.count()).toBe(0);
  });
});
