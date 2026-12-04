import supertest from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { OidcResponseError, type OidcClient } from '../../auth/oidc';
import { createSession, updateSessionGroups } from '../../auth/sessions';
import { prisma } from '../../prismaClient';
import { testAuthConfig } from './authHelpers';

// The real store, wrapped so a test can make one write fail.
vi.mock('../../auth/sessions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../auth/sessions')>();
  return { ...actual, updateSessionGroups: vi.fn(actual.updateSessionGroups) };
});

const MINUTE = 60 * 1000;
const NOW = new Date('2026-12-04T10:00:00Z');
const user = { subject: 'sub-1', username: 'anna', displayName: 'Anna', groups: ['kasse'] };

type Refresh = OidcClient['refresh'];

afterEach(async () => {
  vi.restoreAllMocks();
  await prisma.session.deleteMany();
  await prisma.areaGrant.deleteMany();
  await prisma.authGroup.deleteMany();
});

function fakeOidc(refresh: Refresh): OidcClient {
  return {
    startLogin: () => Promise.reject(new Error('not used')),
    finishLogin: () => Promise.reject(new Error('not used')),
    refresh,
    endSessionUrl: () => Promise.resolve(null),
  };
}

function appWith(refresh: Refresh) {
  return supertest(
    createApp({
      auth: {
        config: testAuthConfig('http://oidc.invalid'),
        oidc: fakeOidc(refresh),
        clock: () => NOW,
      },
    }),
  );
}

/** A session whose groups were last checked `minutesAgo` minutes before NOW. */
async function sessionCheckedAgo(minutesAgo: number, refreshToken: string | null = 'r1') {
  const { token, session } = await createSession(
    user,
    refreshToken === null ? {} : { refreshToken },
    new Date(NOW.getTime() - minutesAgo * MINUTE),
  );
  return { cookie: `mv_session=${token}`, id: session.id };
}

describe('group re-check', () => {
  it('does not re-check groups within 15 minutes', async () => {
    const refresh = vi.fn<Refresh>();
    const { cookie } = await sessionCheckedAgo(14);

    const res = await appWith(refresh).get('/api/auth/me').set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('re-checks groups after 15 minutes', async () => {
    const refresh = vi
      .fn<Refresh>()
      .mockResolvedValue({ groups: ['kasse', 'vorstand'], refreshToken: 'r2' });
    const { cookie, id } = await sessionCheckedAgo(16);

    const res = await appWith(refresh).get('/api/auth/me').set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(res.body.user.groups).toEqual(['kasse', 'vorstand']);
    expect(refresh).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledWith('r1');
    const row = await prisma.session.findUniqueOrThrow({ where: { id } });
    expect(row.refreshToken).toBe('r2');
    expect(row.groupsCheckedAt).toEqual(NOW);
    expect(JSON.parse(row.groups)).toEqual(['kasse', 'vorstand']);
  });

  it('new groups change the areas of the same request', async () => {
    await prisma.areaGrant.create({ data: { groupName: 'vorstand', area: 'invoice' } });
    const refresh = vi
      .fn<Refresh>()
      .mockResolvedValue({ groups: ['kasse', 'vorstand'], refreshToken: 'r2' });
    const { cookie } = await sessionCheckedAgo(16);

    const res = await appWith(refresh).get('/api/invoice').set('Cookie', cookie);

    expect(res.status).toBe(200);
  });

  it('keeps the stored refresh token when the provider does not rotate it', async () => {
    const refresh = vi.fn<Refresh>().mockResolvedValue({ groups: ['kasse'], refreshToken: null });
    const { cookie, id } = await sessionCheckedAgo(16);

    const res = await appWith(refresh).get('/api/auth/me').set('Cookie', cookie);

    expect(res.status).toBe(200);
    const row = await prisma.session.findUniqueOrThrow({ where: { id } });
    expect(row.refreshToken).toBe('r1');
    expect(row.groupsCheckedAt).toEqual(NOW);
  });

  it('a session without a refresh token keeps its groups', async () => {
    const refresh = vi.fn<Refresh>();
    const { cookie } = await sessionCheckedAgo(16, null);

    const res = await appWith(refresh).get('/api/auth/me').set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(res.body.user.groups).toEqual(['kasse']);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('parallel requests share one refresh', async () => {
    const refresh = vi.fn<Refresh>(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ groups: ['kasse', 'vorstand'], refreshToken: 'r2' }), 50);
        }),
    );
    const { cookie, id } = await sessionCheckedAgo(16);
    const request = appWith(refresh);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => request.get('/api/auth/me').set('Cookie', cookie)),
    );

    expect(refresh).toHaveBeenCalledOnce();
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.body.user.groups).toEqual(['kasse', 'vorstand']);
    }
    const row = await prisma.session.findUniqueOrThrow({ where: { id } });
    expect(row.refreshToken).toBe('r2');

    const later = await request.get('/api/auth/me').set('Cookie', cookie);
    expect(later.status).toBe(200);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('an OIDC error ends the session', async () => {
    const refresh = vi.fn<Refresh>(
      () =>
        new Promise((_resolve, reject) => {
          setTimeout(() => reject(new OidcResponseError('invalid_grant')), 50);
        }),
    );
    const { cookie, id } = await sessionCheckedAgo(16);
    const request = appWith(refresh);

    const responses = await Promise.all(
      Array.from({ length: 3 }, () => request.get('/api/auth/me').set('Cookie', cookie)),
    );

    expect(refresh).toHaveBeenCalledOnce();
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'Not signed in' });
    }
    expect(await prisma.session.findUnique({ where: { id } })).toBeNull();
  });

  it('an unreachable provider keeps the last groups', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refresh = vi.fn<Refresh>().mockRejectedValue(new TypeError('fetch failed'));
    const { cookie, id } = await sessionCheckedAgo(16);
    const request = appWith(refresh);

    const res = await request.get('/api/auth/me').set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(res.body.user.groups).toEqual(['kasse']);
    const row = await prisma.session.findUniqueOrThrow({ where: { id } });
    expect(row.groupsCheckedAt).toEqual(NOW);
    expect(row.refreshToken).toBe('r1');
    expect(warn).toHaveBeenCalledOnce();

    const next = await request.get('/api/auth/me').set('Cookie', cookie);
    expect(next.status).toBe(200);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('a failed store write after a refresh is an error, not an unreachable provider', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(updateSessionGroups).mockRejectedValueOnce(new Error('database is locked'));
    const refresh = vi
      .fn<Refresh>()
      .mockResolvedValue({ groups: ['vorstand'], refreshToken: 'r2' });
    const { cookie, id } = await sessionCheckedAgo(16);
    const request = appWith(refresh);

    const res = await request.get('/api/auth/me').set('Cookie', cookie);

    expect(res.status).toBe(500);
    expect(warn).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'database is locked' }));
    const row = await prisma.session.findUniqueOrThrow({ where: { id } });
    expect(row.groupsCheckedAt).toEqual(new Date(NOW.getTime() - 16 * MINUTE));

    const next = await request.get('/api/auth/me').set('Cookie', cookie);
    expect(next.status).toBe(200);
    expect(next.body.user.groups).toEqual(['vorstand']);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('a later re-check runs again after the previous one settled', async () => {
    let now = NOW;
    const refresh = vi
      .fn<Refresh>()
      .mockResolvedValueOnce({ groups: ['kasse'], refreshToken: 'r2' })
      .mockResolvedValueOnce({ groups: ['vorstand'], refreshToken: 'r3' });
    const { cookie } = await sessionCheckedAgo(16);
    const request = supertest(
      createApp({
        auth: {
          config: testAuthConfig('http://oidc.invalid'),
          oidc: fakeOidc(refresh),
          clock: () => now,
        },
      }),
    );

    await request.get('/api/auth/me').set('Cookie', cookie);
    now = new Date(NOW.getTime() + 16 * MINUTE);
    const res = await request.get('/api/auth/me').set('Cookie', cookie);

    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenLastCalledWith('r2');
    expect(res.body.user.groups).toEqual(['vorstand']);
  });
});
