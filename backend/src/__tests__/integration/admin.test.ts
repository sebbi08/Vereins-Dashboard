import supertest from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { initializeApp } from '../../init';
import { prisma } from '../../prismaClient';
import { createTestApp, signedInAgent } from './authHelpers';
import { useCleanDatabase } from './helpers';

let app: ReturnType<typeof createTestApp>;
let admin: ReturnType<typeof supertest.agent>;

beforeAll(async () => {
  await initializeApp();
  app = createTestApp();
  admin = await signedInAgent(app);
});

useCleanDatabase();

afterEach(async () => {
  await prisma.areaGrant.deleteMany();
  await prisma.authGroup.deleteMany();
});

const ALL_AREAS = ['invoice', 'donation-receipt', 'instructor', 'admin'];

async function groupsOf(): Promise<{ name: string; areas: string[] }[]> {
  const res = await admin.get('/api/admin/access');
  return res.body.groups.map((g: { name: string; areas: string[] }) => ({
    name: g.name,
    areas: g.areas,
  }));
}

describe('GET/PUT /api/admin/access', () => {
  it('lists known groups, granted groups and the admin group', async () => {
    await prisma.authGroup.create({ data: { name: 'kasse', lastSeenAt: new Date() } });
    await prisma.areaGrant.create({ data: { groupName: 'vorstand', area: 'invoice' } });

    const res = await admin.get('/api/admin/access');

    expect(res.status).toBe(200);
    expect(res.body.adminGroup).toBe('admin');
    expect(res.body.groups.map((g: { name: string }) => g.name)).toEqual([
      'admin',
      'kasse',
      'vorstand',
    ]);
    const [adminGroup, kasse, vorstand] = res.body.groups;
    expect(adminGroup.areas).toEqual(ALL_AREAS);
    expect(kasse.lastSeenAt).not.toBeNull();
    expect(kasse.areas).toEqual([]);
    expect(vorstand.lastSeenAt).toBeNull();
    expect(vorstand.areas).toEqual(['invoice']);
  });

  it('saving replaces the grants and adds typed-in groups', async () => {
    await prisma.areaGrant.create({ data: { groupName: 'vorstand', area: 'invoice' } });

    const res = await admin
      .put('/api/admin/access')
      .send({ groups: [{ name: 'trainer', areas: ['instructor'] }] });

    expect(res.status).toBe(200);
    expect(res.body.groups.map((g: { name: string }) => g.name)).toEqual(['admin', 'trainer']);
    expect(await groupsOf()).toEqual([
      { name: 'admin', areas: ALL_AREAS },
      { name: 'trainer', areas: ['instructor'] },
    ]);
    expect(await prisma.areaGrant.findMany()).toEqual([
      { groupName: 'trainer', area: 'instructor' },
    ]);
  });

  it('keeps lastSeenAt of a group that stays in the table', async () => {
    await prisma.authGroup.create({ data: { name: 'kasse', lastSeenAt: new Date() } });

    await admin.put('/api/admin/access').send({ groups: [{ name: 'kasse', areas: ['invoice'] }] });

    const row = await prisma.authGroup.findUnique({ where: { name: 'kasse' } });
    expect(row?.lastSeenAt).not.toBeNull();
  });

  it('the admin group keeps every area whatever is saved', async () => {
    const without = await admin.put('/api/admin/access').send({ groups: [] });
    expect(without.status).toBe(200);
    const unticked = await admin
      .put('/api/admin/access')
      .send({ groups: [{ name: 'admin', areas: [] }] });
    expect(unticked.status).toBe(200);

    expect(await groupsOf()).toEqual([{ name: 'admin', areas: ALL_AREAS }]);
    expect(await prisma.areaGrant.count()).toBe(0);
    expect(await prisma.authGroup.findUnique({ where: { name: 'admin' } })).toBeNull();
    expect((await admin.get('/api/admin/access')).status).toBe(200);
  });

  it.each([
    ['an unknown area', { groups: [{ name: 'a', areas: ['nope'] }] }],
    ['a blank name', { groups: [{ name: '  ', areas: [] }] }],
    [
      'a duplicate name',
      {
        groups: [
          { name: 'a', areas: [] },
          { name: ' a ', areas: [] },
        ],
      },
    ],
    ['a name that is too long', { groups: [{ name: 'x'.repeat(256), areas: [] }] }],
    ['no groups list', {}],
    ['areas that are not a list', { groups: [{ name: 'a', areas: 'invoice' }] }],
  ])('rejects %s and changes nothing', async (_label, body) => {
    await prisma.areaGrant.create({ data: { groupName: 'vorstand', area: 'invoice' } });

    const res = await admin.put('/api/admin/access').send(body);

    expect(res.status).toBe(400);
    expect(await prisma.areaGrant.findMany()).toEqual([{ groupName: 'vorstand', area: 'invoice' }]);
  });

  it('only admins reach the admin API', async () => {
    await prisma.areaGrant.create({ data: { groupName: 'kasse', area: 'invoice' } });
    const user = await signedInAgent(app, ['kasse']);

    expect((await user.get('/api/admin/access')).status).toBe(403);
    expect((await user.get('/api/admin/smtp')).status).toBe(403);
    expect((await user.put('/api/admin/smtp').send({ smtpHost: 'x' })).status).toBe(403);
  });
});

describe('SMTP settings', () => {
  it('SMTP settings are only in the admin API', async () => {
    const put = await admin.put('/api/admin/smtp').send({ smtpHost: 'smtp.test.com' });
    expect(put.status).toBe(200);

    expect((await admin.get('/api/admin/smtp')).body.smtpHost).toBe('smtp.test.com');
    expect((await admin.get('/api/email-settings')).body).not.toHaveProperty('smtpHost');

    const other = await admin
      .put('/api/email-settings')
      .send({ smtpHost: 'evil.example', emailSubject: 'Hi' });
    expect(other.status).toBe(200);
    expect((await admin.get('/api/admin/smtp')).body.smtpHost).toBe('smtp.test.com');
    expect((await admin.get('/api/admin/smtp')).body).not.toHaveProperty('emailSubject');
  });

  it('rejects a value that is not text', async () => {
    expect((await admin.put('/api/admin/smtp').send({ smtpPort: 587 })).status).toBe(400);
  });
});

describe('GET /api/templates', () => {
  it('the template list shows only the types of the user’s areas', async () => {
    await prisma.areaGrant.create({ data: { groupName: 'kasse', area: 'invoice' } });
    for (const type of ['ANSCHREIBEN', 'QUITTUNG', 'RECHNUNG']) {
      await prisma.template.create({
        data: { type, version: 1, fileName: `${type}.x`, filePath: type, active: true },
      });
    }
    const user = await signedInAgent(app, ['kasse']);

    const res = await user.get('/api/templates');

    expect(res.body.map((t: { type: string }) => t.type)).toEqual(['RECHNUNG']);
    expect((await admin.get('/api/templates')).body).toHaveLength(3);
  });
});
