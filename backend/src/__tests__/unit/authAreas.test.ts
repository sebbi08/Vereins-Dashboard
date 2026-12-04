import { describe, expect, it } from 'vitest';
import { resolveAreas, templateArea } from '../../auth/areas.js';

describe('resolveAreas', () => {
  it('gives the admin group every area', () => {
    expect(resolveAreas(['admin'], [], 'admin')).toEqual([
      'invoice',
      'donation-receipt',
      'instructor',
      'admin',
    ]);
  });
  it('honours a custom admin group name', () => {
    expect(resolveAreas(['vorstand'], [], 'vorstand')).toHaveLength(4);
    expect(resolveAreas(['admin'], [], 'vorstand')).toEqual([]);
  });
  it('unions the grants of all groups, once each, in AREAS order', () => {
    const grants = [
      { groupName: 'kasse', area: 'instructor' },
      { groupName: 'kasse', area: 'invoice' },
      { groupName: 'trainer', area: 'invoice' },
    ];
    expect(resolveAreas(['kasse', 'trainer'], grants, 'admin')).toEqual(['invoice', 'instructor']);
  });
  it('matches group names case-sensitively and ignores unknown areas', () => {
    expect(resolveAreas(['Kasse'], [{ groupName: 'kasse', area: 'invoice' }], 'admin')).toEqual([]);
    expect(resolveAreas(['kasse'], [{ groupName: 'kasse', area: 'payroll' }], 'admin')).toEqual([]);
  });
});

describe('templateArea', () => {
  it('maps template types to areas', () => {
    expect(templateArea('RECHNUNG')).toBe('invoice');
    expect(templateArea('QUITTUNG')).toBe('donation-receipt');
    expect(templateArea('ANSCHREIBEN')).toBe('donation-receipt');
  });
});
