import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  createSession,
  deleteExpiredSessions,
  deleteSession,
  deleteSessionByToken,
  findSession,
  isExpired,
  markGroupsChecked,
  touchSession,
  updateSessionGroups,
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

async function clearAuthTables() {
  await prisma.session.deleteMany();
  await prisma.areaGrant.deleteMany();
  await prisma.authGroup.deleteMany();
}

// Other files leave the sessions of their signed-in agents behind.
beforeAll(clearAuthTables);
afterEach(clearAuthTables);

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

  it('deleteExpiredSessions removes sessions past the absolute limit despite recent activity', async () => {
    const now = new Date('2026-12-10T08:00:00Z');
    const { session } = await createSession(user, {}, new Date(now.getTime() - 8 * 24 * HOUR));
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });

    expect(await deleteExpiredSessions(now, limits)).toBe(1);
    expect(await prisma.session.count()).toBe(0);
  });

  it('updateSessionGroups stores groups and refresh token and remembers the groups', async () => {
    const start = new Date('2026-12-01T08:00:00Z');
    const later = new Date(start.getTime() + HOUR);
    const { session, token } = await createSession(user, { refreshToken: 'old' }, start);

    await updateSessionGroups(session.id, ['Neu'], 'new', later);

    const found = await findSession(token);
    expect(found).toMatchObject({ groups: ['Neu'], refreshToken: 'new' });
    expect(found?.groupsCheckedAt.getTime()).toBe(later.getTime());
    const neu = await prisma.authGroup.findUniqueOrThrow({ where: { name: 'Neu' } });
    expect(neu.lastSeenAt?.getTime()).toBe(later.getTime());
  });

  it('deleteSessionByToken returns the deleted session, then null', async () => {
    const { token, session } = await createSession(user, {});

    expect((await deleteSessionByToken(token))?.id).toBe(session.id);
    expect(await deleteSessionByToken(token)).toBeNull();
    expect(await prisma.session.count()).toBe(0);
  });

  it('deleteSession removes the session', async () => {
    const { session } = await createSession(user, {});

    await deleteSession(session.id);

    expect(await prisma.session.count()).toBe(0);
  });

  it('group updates tolerate a concurrently deleted session', async () => {
    const { session } = await createSession(user, {});
    await deleteSession(session.id);
    const now = new Date();

    await expect(updateSessionGroups(session.id, ['X'], null, now)).resolves.toBeUndefined();
    await expect(markGroupsChecked(session.id, now)).resolves.toBeUndefined();
  });
});
