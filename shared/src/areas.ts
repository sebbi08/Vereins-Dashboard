export const AREAS = [
  { key: 'invoice', label: 'Invoices' },
  { key: 'donation-receipt', label: 'Donation receipts' },
  { key: 'instructor', label: 'Instructor rent' },
  { key: 'admin', label: 'Administration' },
] as const;

export type AreaKey = (typeof AREAS)[number]['key'];

export function isAreaKey(value: unknown): value is AreaKey {
  return AREAS.some((area) => area.key === value);
}

export interface AuthMeDto {
  user: { username: string; name: string; groups: string[] };
  areas: AreaKey[];
}

export interface AdminAccessDto {
  adminGroup: string;
  groups: { name: string; lastSeenAt: string | null; areas: AreaKey[] }[];
}
