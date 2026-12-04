import { describe, expect, it } from 'vitest';
import { safeReturnTo } from '../../auth/returnTo';

describe('safeReturnTo', () => {
  it('keeps a path inside the app', () => {
    expect(safeReturnTo('/invoice/3?tab=x')).toBe('/invoice/3?tab=x');
  });

  it.each([
    ['a protocol-relative URL', '//evil.example'],
    ['a backslash after the slash', '/\\evil.example'],
    ['an absolute URL', 'https://evil.example'],
    ['a tab that browsers strip', '/\t/evil.example'],
    ['a dot segment before //', '/.//evil.example'],
    ['a parent segment before //', '/a/..//evil.example'],
    ['an encoded dot segment before //', '/%2e//evil.example'],
    ['an API path', '/api/invoice'],
    ['an API path in other case', '/API/invoice'],
    ['the API root', '/api'],
    ['an empty string', ''],
    ['a missing value', undefined],
    ['a number', 42],
    ['a list of values', ['/invoice']],
  ])('falls back to / for %s', (_label, value) => {
    expect(safeReturnTo(value)).toBe('/');
  });
});
