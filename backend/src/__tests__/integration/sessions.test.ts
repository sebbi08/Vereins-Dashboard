import { afterEach, describe, expect, it } from 'vitest';
import {
  createSession,
  deleteExpiredSessions,
  findSession,
  isExpired,
  touchSession,
} from '../../auth/sessions';
import { prisma } from '../../prismaClient';

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const limits = { idleMs: 8 * HOUR, maxMs: 7 * 24 * HOUR };
const user = {
  subject: 'sub-1',
  username: 'anna',
  displayName: 'Anna Alt',
  groups: ['Vorstand', 'Kasse'],
};

afterEach(async () => {
  await prisma.session.deleteMany();
  await prisma.areaGrant.deleteMany();
  await prisma.authGroup.deleteMany();
});

describe('sessions', () => {
  it('stores only the hash of the token', async () => {
    const { token } = await createSession(user, { refreshToken: 'r', idToken: 'i' });

    const rows = await prisma.session.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).not.toBe(token);
    const found = await findSession(token);
    expect(found).toMatchObject({ username: 'anna', groups: ['Vorstand', 'Kasse'] });
  });

  it('findSession returns null for an unknown token', async () => {
    expect(await findSession('nope')).toBeNull();
  });

  it('isExpired applies the idle and absolute limits', async () => {
    const start = new Date('2026-12-01T08:00:00Z');
    const { session } = await createSession(user, {}, start);

    expect(isExpired(session, new Date(start.getTime() + 8 * HOUR - MINUTE), limits)).toBe(false);
    expect(isExpired(session, new Date(start.getTime() + 8 * HOUR + MINUTE), limits)).toBe(true);

    const fresh = { ...session, lastSeenAt: new Date(start.getTime() + 7 * 24 * HOUR) };
    expect(isExpired(fresh, new Date(start.getTime() + 7 * 24 * HOUR + MINUTE), limits)).toBe(true);
  });

  it('touchSession skips writes within 60 s', async () => {
    const start = new Date('2026-12-01T08:00:00Z');
    const { session } = await createSession(user, {}, start);

    await touchSession(session.id, new Date(start.getTime() + 30_000));
    let row = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(row.lastSeenAt.getTime()).toBe(start.getTime());

    await touchSession(session.id, new Date(start.getTime() + 90_000));
    row = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(row.lastSeenAt.getTime()).toBe(start.getTime() + 90_000);
  });

  it("createSession remembers the user's groups", async () => {
    const now = new Date('2026-12-01T08:00:00Z');
    await createSession(user, {}, now);

    const groups = await prisma.authGroup.findMany({ orderBy: { name: 'asc' } });
    expect(groups.map((g) => g.name)).toEqual(['Kasse', 'Vorstand']);
    expect(groups.every((g) => g.lastSeenAt?.getTime() === now.getTime())).toBe(true);
  });

  it('deleteExpiredSessions removes only expired sessions', async () => {
    const now = new Date('2026-12-02T08:00:00Z');
    await createSession(user, {}, new Date(now.getTime() - 10 * HOUR));
    const { token } = await createSession({ ...user, subject: 'sub-2' }, {}, now);

    expect(await deleteExpiredSessions(now, limits)).toBe(1);
    expect(await prisma.session.count()).toBe(1);
    expect(await findSession(token)).not.toBeNull();
  });
});
