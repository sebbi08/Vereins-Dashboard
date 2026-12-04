import fs from 'fs';
import path from 'path';

// same defaults as wdio.conf.ts; set E2E_BACKEND_URL / E2E_FRONTEND_URL to run against other servers
export const BACKEND_URL = process.env.E2E_BACKEND_URL ?? 'http://localhost:3000';
export const FRONTEND_URL = process.env.E2E_FRONTEND_URL ?? 'http://localhost:5173';

const SESSION_COOKIE = 'mv_session';

/**
 * Signs in through the mock OIDC provider (docker-compose `oidc-mock`, CI `oidc-mock` container):
 * the app sends a browser without a session to the provider, whose login page takes any username
 * and the claims of the ID token. Call it without a session (fresh browser or after `logout`).
 */
export async function loginAs(username: string, groups: string[]): Promise<void> {
  await browser.url('/');
  await signInAtProvider(username, groups);
}

/** Fills and submits the mock provider's login form, then waits until the app has signed in. */
export async function signInAtProvider(username: string, groups: string[]): Promise<void> {
  const usernameInput = await $('input[name="username"]');
  await usernameInput.waitForDisplayed({ timeoutMsg: "The provider's login form did not appear" });
  await usernameInput.setValue(username);
  await $('textarea[name="claims"]').setValue(
    JSON.stringify({ preferred_username: username, name: username, groups }),
  );
  await $('input[type="submit"]').click();
  await browser.waitUntil(async () => (await browser.getUrl()).startsWith(FRONTEND_URL), {
    timeoutMsg: 'The login did not return to the app',
  });
  await $('[data-testid="sign-out"]').waitForExist({ timeoutMsg: 'The app did not sign in' });
}

/** Signs out with the sidebar button and waits for the signed-out page. */
export async function logout(): Promise<void> {
  await $('[data-testid="sign-out"]').click();
  await $('p=You are signed out.').waitForDisplayed();
}

/**
 * `fetch` against the backend with the browser's session cookie (cookies are scoped to the host,
 * not the port, so the frontend's cookie is valid for the backend too).
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const cookies = await browser.getCookies({ name: SESSION_COOKIE });
  const headers = new Headers(init.headers);
  if (cookies.length > 0) {
    headers.set('Cookie', cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '));
  }
  return fetch(BACKEND_URL + path, { ...init, headers });
}

const FIXTURES_DIR = path.resolve(__dirname, '..', 'fixture');

/**
 * Upload a template file via the API (bypasses the UI for speed).
 * Uses Node.js FormData + apiFetch — call from test context (Node.js process, not browser.execute).
 */
export async function uploadTemplateViaApi(
  type: 'QUITTUNG' | 'ANSCHREIBEN' | 'RECHNUNG',
  fixtureFilename: string,
): Promise<number> {
  const filePath = path.join(FIXTURES_DIR, fixtureFilename);
  const fileBuffer = await fs.promises.readFile(filePath);

  const formData = new FormData();
  formData.append(
    'template',
    new Blob([fileBuffer], { type: 'application/octet-stream' }),
    fixtureFilename,
  );

  const res = await apiFetch(`/api/templates/${type}/upload`, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(`Template upload failed (${res.status}): ${JSON.stringify(body)}`);
  }

  const json = await res.json();
  return json.id as number;
}

/**
 * Upload the donation receipt template (PDF) needed for creating receipts.
 */
export async function uploadReceiptTemplate(): Promise<void> {
  await uploadTemplateViaApi('QUITTUNG', 'geldspende_verein.pdf');
}

/**
 * Upload the invoice template (DOCX) needed for creating invoices.
 */
export async function uploadInvoiceTemplate(): Promise<void> {
  await uploadTemplateViaApi('RECHNUNG', 'Rechnung.docx');
}
