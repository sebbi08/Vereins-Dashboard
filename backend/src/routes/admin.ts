import { Router } from 'express';
import type { AdminAccessDto, SmtpSettings } from 'shared';
import { AREAS } from '../../../shared/src/areas.js';
import { prisma } from '../prismaClient.js';
import { parseAdminAccess, parseTextSettings } from '../services/requestParsing.js';

const SMTP_KEYS: (keyof SmtpSettings)[] = [
  'smtpHost',
  'smtpPort',
  'smtpUser',
  'smtpPassword',
  'smtpSecure',
];

export function createAdminRouter(adminGroup: string): Router {
  const adminRouter = Router();
  const allAreas = AREAS.map((area) => area.key);

  async function loadAccess(): Promise<AdminAccessDto> {
    const [groups, grants] = await Promise.all([
      prisma.authGroup.findMany(),
      prisma.areaGrant.findMany(),
    ]);
    const byName = new Map<string, { lastSeenAt: Date | null; areas: Set<string> }>();
    const entry = (name: string) => {
      let found = byName.get(name);
      if (!found) {
        found = { lastSeenAt: null, areas: new Set() };
        byName.set(name, found);
      }
      return found;
    };
    for (const group of groups) entry(group.name).lastSeenAt = group.lastSeenAt;
    for (const grant of grants) entry(grant.groupName).areas.add(grant.area);
    entry(adminGroup);

    const names = [...byName.keys()]
      .filter((name) => name !== adminGroup)
      .sort((a, b) => a.localeCompare(b));
    return {
      adminGroup,
      groups: [adminGroup, ...names].map((name) => {
        const { lastSeenAt, areas } = entry(name);
        return {
          name,
          lastSeenAt: lastSeenAt?.toISOString() ?? null,
          areas: name === adminGroup ? allAreas : allAreas.filter((key) => areas.has(key)),
        };
      }),
    };
  }

  adminRouter.get('/access', async (_req, res) => {
    res.json(await loadAccess());
  });

  adminRouter.put('/access', async (req, res) => {
    const parsed = parseAdminAccess(req.body);
    if ('error' in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    // The admin group always has every area; its entry is never stored.
    const groups = parsed.value.groups.filter((group) => group.name !== adminGroup);
    const names = groups.map((group) => group.name);

    await prisma.$transaction([
      prisma.areaGrant.deleteMany(),
      prisma.areaGrant.createMany({
        data: groups.flatMap((group) =>
          group.areas.map((area) => ({ groupName: group.name, area })),
        ),
      }),
      prisma.authGroup.deleteMany({ where: { name: { notIn: [...names, adminGroup] } } }),
      ...names.map((name) =>
        prisma.authGroup.upsert({ where: { name }, update: {}, create: { name } }),
      ),
    ]);
    res.json(await loadAccess());
  });

  adminRouter.get('/smtp', async (_req, res) => {
    const rows = await prisma.systemSetting.findMany({ where: { key: { in: SMTP_KEYS } } });
    res.json(Object.fromEntries(rows.map((row) => [row.key, row.value])));
  });

  adminRouter.put('/smtp', async (req, res) => {
    const parsed = parseTextSettings(req.body, SMTP_KEYS);
    if ('error' in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const body = parsed.value;
    const updates = SMTP_KEYS.filter((key) => body[key] !== undefined).map((key) =>
      prisma.systemSetting.upsert({
        where: { key },
        update: { value: body[key]! },
        create: { key, value: body[key]! },
      }),
    );
    // All or nothing: a failure must not leave the settings half saved
    await prisma.$transaction(updates);
    res.json({ message: 'SMTP settings saved' });
  });

  return adminRouter;
}
