import { apiFetch, FRONTEND_URL, loginAs, logout, signInAtProvider } from './helpers';

// wdio.conf.ts signs in as e2e-admin (group "admin") before this file.

async function grantAreas(groups: { name: string; areas: string[] }[]) {
  const res = await apiFetch('/api/admin/access', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groups }),
  });
  expect(res.status).toBe(200);
}

describe('Sign-in with the OIDC provider', () => {
  it('signs out and back in', async () => {
    await logout();
    expect(new URL(await browser.getUrl()).pathname).toBe('/signed-out');
    expect((await apiFetch('/api/auth/me')).status).toBe(401);

    await loginAs('e2e-admin', ['admin']);
    await expect($('[data-testid="user-name"]')).toHaveText('e2e-admin');
    expect((await apiFetch('/api/auth/me')).status).toBe(200);
  });

  it('a user without groups sees the no-access dashboard', async () => {
    await logout();
    await loginAs('e2e-nobody', []);

    const noAccess = await $('[data-testid="no-access"]');
    await expect(noAccess).toBeDisplayed();
    await expect(noAccess).toHaveText(
      expect.stringContaining('Signed in as e2e-nobody (e2e-nobody)'),
    );
    await expect(noAccess).toHaveText(expect.stringContaining('Your groups: none'));
    await expect($('[data-testid="nav-invoice"]')).not.toBeExisting();
    await expect($('[data-testid="nav-admin"]')).not.toBeExisting();
  });

  it('a kasse user sees Invoices only', async () => {
    await logout();
    await loginAs('e2e-admin', ['admin']);
    await grantAreas([{ name: 'kasse', areas: ['invoice'] }]);
    await logout();
    await loginAs('e2e-kasse', ['kasse']);

    await expect($('[data-testid="nav-invoice"]')).toBeDisplayed();
    await expect($('[data-testid="nav-donation-receipt"]')).not.toBeExisting();
    await expect($('[data-testid="nav-instructor"]')).not.toBeExisting();
    await expect($('[data-testid="nav-admin"]')).not.toBeExisting();
    await expect($('[data-testid="no-access"]')).not.toBeExisting();

    await browser.url('/donation-receipt');
    await expect($('[data-testid="denied"]')).toHaveText("You don't have access to that page.");
    expect(new URL(await browser.getUrl()).pathname).toBe('/');

    expect((await apiFetch('/api/donor')).status).toBe(403);
    expect((await apiFetch('/api/invoice')).status).toBe(200);
  });

  it('the admin grants an area and the user gets it after signing in again', async () => {
    // Signing in makes the group known to the admin table
    await logout();
    await loginAs('e2e-trainer', ['trainer']);
    await expect($('[data-testid="no-access"]')).toBeDisplayed();

    await logout();
    await loginAs('e2e-admin', ['admin']);
    await browser.url('/admin');
    const grant = await $('[data-testid="grant-trainer-instructor"]');
    await grant.waitForDisplayed();
    await grant.click();
    await $('[data-testid="save-access"]').click();
    await browser.waitUntil(async () => (await $('body').getText()).includes('Access saved'), {
      timeoutMsg: 'The access table was not saved',
    });

    await logout();
    await loginAs('e2e-trainer', ['trainer']);
    await expect($('[data-testid="nav-instructor"]')).toBeDisplayed();
    await expect($('[data-testid="no-access"]')).not.toBeExisting();
    await $('[data-testid="nav-instructor"]').click();
    await expect($('h2=Instructor Rent')).toBeDisplayed();
  });

  it("a fresh browser without a session lands on the provider's login page", async () => {
    await browser.reloadSession();
    await browser.url('/invoice');

    await expect($('input[name="username"]')).toBeDisplayed();
    const url = new URL(await browser.getUrl());
    expect(url.origin).not.toBe(new URL(FRONTEND_URL).origin);
    expect(url.pathname).toBe('/nextcloud/authorize');

    // After the login the app opens the page that was asked for
    await signInAtProvider('e2e-admin', ['admin']);
    expect(await browser.getUrl()).toBe(`${FRONTEND_URL}/invoice`);
  });
});
