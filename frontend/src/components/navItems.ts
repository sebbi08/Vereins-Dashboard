import type { AreaKey } from 'shared';

export interface NavItem {
  key: string;
  label: string;
  icon: string;
  route: string;
  sub?: boolean;
  area?: AreaKey;
}

export const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Dashboard', icon: 'pi pi-home', route: '/' },
  { key: 'invoice', label: 'Invoice', icon: 'pi pi-file', route: '/invoice', area: 'invoice' },
  {
    key: 'invoice-settings',
    label: 'Invoice settings',
    icon: 'pi pi-cog',
    route: '/invoice/settings',
    sub: true,
    area: 'invoice',
  },
  {
    key: 'donation-receipt',
    label: 'Donation Receipt',
    icon: 'pi pi-heart',
    route: '/donation-receipt',
    area: 'donation-receipt',
  },
  {
    key: 'donation-receipt-settings',
    label: 'Receipt settings',
    icon: 'pi pi-cog',
    route: '/donation-receipt/settings',
    sub: true,
    area: 'donation-receipt',
  },
  {
    key: 'instructor',
    label: 'Instructor Rent',
    icon: 'pi pi-users',
    route: '/instructor',
    area: 'instructor',
  },
  { key: 'admin', label: 'Administration', icon: 'pi pi-shield', route: '/admin', area: 'admin' },
];

/** The entries a user with the given areas may see. */
export function visibleNavItems(
  areas: readonly AreaKey[],
  items: NavItem[] = NAV_ITEMS,
): NavItem[] {
  return items.filter((item) => !item.area || areas.includes(item.area));
}

/** Key of the most specific entry whose route is the path or a parent of it. */
export function activeNavKey(path: string, items: NavItem[] = NAV_ITEMS): string | null {
  let best: NavItem | null = null;
  for (const item of items) {
    const matches =
      item.route === '/' ? path === '/' : path === item.route || path.startsWith(`${item.route}/`);
    if (matches && (!best || item.route.length > best.route.length)) best = item;
  }
  return best?.key ?? null;
}
