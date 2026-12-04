import { createHash, randomBytes } from 'crypto';
import type { Session } from '../../prisma/generated/client.js';
import { prisma } from '../prismaClient.js';

export interface SessionUser {
  subject: string;
  username: string;
  displayName: string;
  groups: string[];
}

export interface StoredSession extends SessionUser {
  id: number;
  refreshToken: string | null;
  idToken: string | null;
  groupsCheckedAt: Date;
  createdAt: Date;
  lastSeenAt: Date;
}

export interface SessionLimits {
  idleMs: number;
  maxMs: number;
}

const TOUCH_INTERVAL_MS = 60_000;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function parseGroups(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((g): g is string => typeof g === 'string') : [];
  } catch {
    return [];
  }
}

function toStored(row: Session): StoredSession {
  return {
    id: row.id,
    subject: row.subject,
    username: row.username,
    displayName: row.displayName,
    groups: parseGroups(row.groups),
    refreshToken: row.refreshToken,
    idToken: row.idToken,
    groupsCheckedAt: row.groupsCheckedAt,
    createdAt: row.createdAt,
    lastSeenAt: row.lastSeenAt,
  };
}

/** Records the groups so the permission settings can offer them. */
export async function rememberGroups(groups: string[], now: Date): Promise<void> {
  for (const name of new Set(groups)) {
    await prisma.authGroup.upsert({
      where: { name },
      create: { name, lastSeenAt: now },
      update: { lastSeenAt: now },
    });
  }
}

export async function createSession(
  user: SessionUser,
  tokens: { refreshToken?: string; idToken?: string },
  now: Date = new Date(),
): Promise<{ token: string; session: StoredSession }> {
  const token = randomBytes(32).toString('base64url');
  await rememberGroups(user.groups, now);
  const row = await prisma.session.create({
    data: {
      tokenHash: hashToken(token),
      subject: user.subject,
      username: user.username,
      displayName: user.displayName,
      groups: JSON.stringify(user.groups),
      refreshToken: tokens.refreshToken ?? null,
      idToken: tokens.idToken ?? null,
      groupsCheckedAt: now,
      createdAt: now,
      lastSeenAt: now,
    },
  });
  return { token, session: toStored(row) };
}

export async function findSession(token: string): Promise<StoredSession | null> {
  const row = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) } });
  return row ? toStored(row) : null;
}

export function isExpired(session: StoredSession, now: Date, limits: SessionLimits): boolean {
  return (
    now.getTime() - session.lastSeenAt.getTime() > limits.idleMs ||
    now.getTime() - session.createdAt.getTime() > limits.maxMs
  );
}

/** Extends the idle window; skips the write when the last one is recent. */
export async function touchSession(id: number, now: Date): Promise<void> {
  await prisma.session.updateMany({
    where: { id, lastSeenAt: { lt: new Date(now.getTime() - TOUCH_INTERVAL_MS) } },
    data: { lastSeenAt: now },
  });
}

export async function updateSessionGroups(
  id: number,
  groups: string[],
  refreshToken: string | null,
  now: Date,
): Promise<void> {
  await prisma.session.updateMany({
    where: { id },
    data: { groups: JSON.stringify(groups), refreshToken, groupsCheckedAt: now },
  });
  await rememberGroups(groups, now);
}

export async function markGroupsChecked(id: number, now: Date): Promise<void> {
  await prisma.session.updateMany({ where: { id }, data: { groupsCheckedAt: now } });
}

export async function deleteSessionByToken(token: string): Promise<StoredSession | null> {
  const found = await findSession(token);
  if (!found) return null;
  await prisma.session.deleteMany({ where: { id: found.id } });
  return found;
}

export async function deleteSession(id: number): Promise<void> {
  await prisma.session.deleteMany({ where: { id } });
}

export async function deleteExpiredSessions(now: Date, limits: SessionLimits): Promise<number> {
  const result = await prisma.session.deleteMany({
    where: {
      OR: [
        { lastSeenAt: { lt: new Date(now.getTime() - limits.idleMs) } },
        { createdAt: { lt: new Date(now.getTime() - limits.maxMs) } },
      ],
    },
  });
  return result.count;
}
