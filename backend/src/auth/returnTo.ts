const PROBE_ORIGIN = 'http://app.invalid';

/**
 * The path to go back to after login. Only a path of this app's frontend is accepted; anything
 * that could lead to another site (`//host`, `/\host`, absolute URLs, characters browsers strip)
 * or into the API falls back to `/`.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return '/';
  // Browsers treat `\` like `/` and drop tabs and newlines, which can turn `/\x` into `//x`.
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (char === '\\' || code < 0x20 || code === 0x7f) return '/';
  }
  let url: URL;
  try {
    url = new URL(value, PROBE_ORIGIN);
  } catch {
    return '/';
  }
  if (url.origin !== PROBE_ORIGIN) return '/';
  // Express matches paths case-insensitively, so /API/… is the API as well.
  const path = url.pathname.toLowerCase();
  if (path === '/api' || path.startsWith('/api/')) return '/';
  const result = url.pathname + url.search + url.hash;
  // Dot segments can normalize to a leading `//` (`/.//host`), which is another host again.
  return result.startsWith('//') ? '/' : result;
}
