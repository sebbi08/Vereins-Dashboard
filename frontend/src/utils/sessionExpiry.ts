import { loginUrl } from '../stores/auth';

let installed = false;

function requestUrl(input: RequestInfo | URL): URL {
  const raw = input instanceof Request ? input.url : String(input);
  return new URL(raw, window.location.href);
}

/**
 * Sends the user to the login when the session has expired: a 401 from the app's own API
 * (other than the auth endpoints) redirects once per page load. Installs itself only once.
 */
export function installSessionExpiryHandler(
  redirect: (url: string) => void = (url) => window.location.assign(url),
): void {
  if (installed) return;
  installed = true;
  const originalFetch = window.fetch.bind(window);
  let redirected = false;

  window.fetch = async (input, init) => {
    const response = await originalFetch(input, init);
    if (response.status === 401 && !redirected) {
      const url = requestUrl(input);
      const sameOriginApi =
        url.origin === window.location.origin &&
        url.pathname.startsWith('/api/') &&
        !url.pathname.startsWith('/api/auth/');
      if (sameOriginApi) {
        redirected = true;
        redirect(loginUrl(window.location.pathname + window.location.search));
      }
    }
    return response;
  };
}
