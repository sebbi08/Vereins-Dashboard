import supertest from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createSession, findSession } from '../../auth/sessions';
import { initializeApp } from '../../init';
import { prisma } from '../../prismaClient';
import { apiMounts } from '../../routes/index';
import { createTestApp, signedInAgent } from './authHelpers';

const HOUR = 60 * 60 * 1000;
const SAME_ORIGIN = { 'Sec-Fetch-Site': 'same-origin' };

let request: ReturnType<typeof supertest>;

beforeAll(async () => {
  await initializeApp();
  request = supertest(createTestApp());
});

afterEach(async () => {
  await prisma.invoiceRecipient.deleteMany();
  await prisma.session.deleteMany();
  await prisma.areaGrant.deleteMany();
  await prisma.authGroup.deleteMany();
});

const methods = ['get', 'post', 'put', 'delete'] as const;
const API_MOUNTS = apiMounts('admin');
const mountPaths = API_MOUNTS.map((mount) => mount.path);
const anonymousCases: [(typeof methods)[number], string][] = mountPaths.flatMap((path) =>
  methods.flatMap((method): [(typeof methods)[number], string][] => [
    [method, `/api${path}`],
    [method, `/api${path}/1`],
  ]),
);
const areaMountPaths = API_MOUNTS.filter(
  (mount) => Array.isArray(mount.areas) && mount.areas.length > 0,
).map((mount) => mount.path);

describe('API access without a session', () => {
  it.each(anonymousCases)(
    'every mount answers 401 without a session: %s %s',
    async (method, url) => {
      const res = await request[method](url).set(SAME_ORIGIN);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Not signed in' });
    },
  );

  it('an unknown /api path answers 401 without a session', async () => {
    const res = await request.get('/api/does-not-exist');

    expect(res.status).toBe(401);
  });

  it('an unknown session token answers 401', async () => {
    const res = await request.get('/api/invoice').set('Cookie', 'mv_session=unknown');

    expect(res.status).toBe(401);
  });

  it('health and the e2e reset stay public', async () => {
    const health = await request.get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok' });

    const reset = await request.post('/api/e2e/reset');
    expect(reset.status).toBe(200);
  });

  it('an expired session answers 401 and is deleted', async () => {
    const { token } = await createSession(
      { subject: 's', username: 'anna', displayName: 'Anna', groups: ['admin'] },
      {},
      new Date(Date.now() - 9 * HOUR),
    );

    const res = await request.get('/api/invoice').set('Cookie', `mv_session=${token}`);

    expect(res.status).toBe(401);
    expect(await findSession(token)).toBeNull();
  });
});

/** A user whose group has every area except admin. */
async function agentWithEveryAreaButAdmin() {
  await prisma.areaGrant.createMany({
    data: ['invoice', 'donation-receipt', 'instructor'].map((area) => ({
      groupName: 'staff',
      area,
    })),
  });
  return signedInAgent(createTestApp(), ['staff']);
}

describe('API access by area', () => {
  it.each(areaMountPaths)('a session without areas gets 403 on %s', async (path) => {
    const agent = await signedInAgent(createTestApp(), ['nobody']);

    const res = await agent.get(`/api${path}`);

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'No access to this area' });
  });

  it('a signed-in user without areas may still read the template list', async () => {
    const agent = await signedInAgent(createTestApp(), ['nobody']);

    const res = await agent.get('/api/templates');

    expect(res.status).toBe(200);
  });

  it('instructor invoice prefill needs both areas', async () => {
    await prisma.areaGrant.create({ data: { groupName: 'trainer', area: 'instructor' } });
    const agent = await signedInAgent(createTestApp(), ['trainer']);

    expect((await agent.get('/api/instructor')).status).toBe(200);
    expect((await agent.get('/api/instructor/1/invoice-prefill')).status).toBe(403);
    expect((await agent.get('/api/instructor/1/INVOICE-PREFILL/')).status).toBe(403);

    await prisma.areaGrant.create({ data: { groupName: 'trainer', area: 'invoice' } });

    expect((await agent.get('/api/instructor/1/invoice-prefill')).status).not.toBe(403);
  });

  it('instructor users search recipients without the invoice area', async () => {
    await prisma.areaGrant.create({ data: { groupName: 'trainer', area: 'instructor' } });
    await prisma.invoiceRecipient.createMany({
      data: [
        { name: 'Anna Alt', street: 'Hauptstr. 1', city: '12345 Berlin' },
        { name: 'Bernd Bau', street: 'Nebenstr. 2', city: '12345 Berlin' },
      ],
    });
    const agent = await signedInAgent(createTestApp(), ['trainer']);

    const res = await agent.get('/api/instructor/recipients').query({ search: 'Anna' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual([expect.objectContaining({ name: 'Anna Alt' })]);
    const admin = await signedInAgent(createTestApp());
    const sameAsInvoice = await admin.get('/api/invoice-recipient').query({ search: 'Anna' });
    expect(res.body).toEqual(sameAsInvoice.body);
    expect((await agent.get('/api/invoice-recipient').query({ search: 'Anna' })).status).toBe(403);
  });

  it('settings follow the area they belong to', async () => {
    await prisma.areaGrant.create({ data: { groupName: 'kasse', area: 'invoice' } });
    const agent = await signedInAgent(createTestApp(), ['kasse']);

    expect((await agent.get('/api/settings')).status).toBe(403);
    expect((await agent.get('/api/settings/booking-import')).status).toBe(200);
    expect((await agent.get('/api/settings/direct-debit')).status).toBe(200);
  });

  it.each(['/api/settings/unknown', '/api/settings/booking-import/extra'])(
    'an unknown settings path needs the admin area: %s',
    async (path) => {
      const user = await agentWithEveryAreaButAdmin();
      const res = await user.get(path);
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'No access to this area' });

      const admin = await signedInAgent(createTestApp());
      expect((await admin.get(path)).status).toBe(404);
    },
  );

  it.each([
    '/api/templates/unknown',
    '/api/templates/RECHNUNG/unknown',
    '/api/templates/preview/RECHNUNG/extra',
    '/api/templates/NOPE/download',
  ])('an unknown templates path needs the admin area: %s', async (path) => {
    const user = await agentWithEveryAreaButAdmin();
    const res = await user.get(path);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'No access to this area' });

    const admin = await signedInAgent(createTestApp());
    expect((await admin.get(path)).status).not.toBe(403);
  });

  it('templates follow their document type', async () => {
    await prisma.areaGrant.create({ data: { groupName: 'kasse', area: 'invoice' } });
    const agent = await signedInAgent(createTestApp(), ['kasse']);

    expect((await agent.get('/api/templates/RECHNUNG/download')).status).not.toBe(403);
    expect((await agent.get('/api/templates/rechnung/download')).status).not.toBe(403);
    expect((await agent.get('/api/templates/preview/RECHNUNG')).status).not.toBe(403);
    expect((await agent.get('/api/templates/QUITTUNG/download')).status).toBe(403);
    expect((await agent.get('/api/templates/ANSCHREIBEN/download')).status).toBe(403);
    expect((await agent.get('/api/templates/PREVIEW/quittung')).status).toBe(403);
    expect((await agent.get('/api/templates/%51UITTUNG/download')).status).toBe(403);
    expect((await agent.get('/api/templates/QUITTUNG/upload')).status).toBe(403);
    expect((await agent.post('/api/templates/QUITTUNG/preview').set(SAME_ORIGIN)).status).toBe(403);
    expect((await agent.post('/api/templates/RECHNUNG/upload').set(SAME_ORIGIN)).status).not.toBe(
      403,
    );
  });

  it('an unknown /api path answers a JSON 404 for a signed-in user', async () => {
    const agent = await signedInAgent(createTestApp());

    for (const path of ['/api/does-not-exist', '/api/invoice/1/no-such-action']) {
      const res = await agent.get(path);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Not found' });
    }
  });

  it('a grant change applies to the next request', async () => {
    const agent = await signedInAgent(createTestApp(), ['kasse']);
    expect((await agent.get('/api/invoice')).status).toBe(403);

    await prisma.areaGrant.create({ data: { groupName: 'kasse', area: 'invoice' } });

    expect((await agent.get('/api/invoice')).status).not.toBe(403);
  });

  it('the admin group has every area', async () => {
    const agent = await signedInAgent(createTestApp(), ['admin']);

    expect((await agent.get('/api/invoice')).status).toBe(200);
    expect((await agent.get('/api/donor')).status).toBe(200);
    expect((await agent.get('/api/instructor')).status).toBe(200);
  });
});
