import type { AreaKey, TemplateType } from 'shared';
import { AREAS, isAreaKey } from '../../../shared/src/areas.js';

export function resolveAreas(
  groups: readonly string[],
  grants: readonly { groupName: string; area: string }[],
  adminGroup: string,
): AreaKey[] {
  const allKeys = AREAS.map((area) => area.key);
  if (groups.includes(adminGroup)) return allKeys;
  const granted = new Set<string>();
  for (const grant of grants) {
    if (groups.includes(grant.groupName) && isAreaKey(grant.area)) granted.add(grant.area);
  }
  return allKeys.filter((key) => granted.has(key));
}

export function templateArea(type: TemplateType): AreaKey {
  switch (type) {
    case 'RECHNUNG':
      return 'invoice';
    case 'ANSCHREIBEN':
    case 'QUITTUNG':
      return 'donation-receipt';
    default: {
      const unknownType: never = type;
      throw new Error(`No area for template type ${String(unknownType)}`);
    }
  }
}
