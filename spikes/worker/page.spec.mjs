import { expect, test } from '@playwright/test';
import { signInPage } from './page.mjs';

const origin = 'https://probe.example';

test('a returned Google credential enables submission without refreshing', async ({ page }) => {
  let pageLoads = 0;
  await page.route(`${origin}/`, async route => {
    pageLoads++;
    const signedIn = route.request().headers().cookie?.includes('__Host-eedf-probe-session=fixture-session') ?? false;
    const response = signInPage('fixture.apps.googleusercontent.com', `fixture-nonce-${pageLoads}`,
      `__Host-eedf-probe-nonce=fixture-nonce-${pageLoads}; Path=/; Max-Age=3600; HttpOnly; SameSite=Strict; Secure`, signedIn);
    await route.fulfill({ body: await response.text(), headers: Object.fromEntries(response.headers) });
  });
  await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      window.google = { accounts: { id: {
        initialize(options) { window.testGoogleCallback = options.callback; },
        renderButton(container) {
          const button = document.createElement('button');
          button.textContent = 'Continue with Google';
          button.addEventListener('click', () => window.testGoogleCallback({ credential: 'fixture-token' }));
          container.append(button);
        },
      } } };
    `,
  }));
  let submissions = 0;
  let logins = 0;
  let ownerAuthorizationExpired = false;
  let sessionExpired = false;
  await page.route(`${origin}/api/session`, route => {
    expect(route.request().headers().authorization).toBe('Bearer fixture-token');
    expect(route.request().headers().cookie).toContain(`__Host-eedf-probe-nonce=fixture-nonce-${pageLoads}`);
    logins++;
    sessionExpired = false;
    return route.fulfill({
      json: { signedIn: true },
      headers: { 'Set-Cookie': '__Host-eedf-probe-session=fixture-session; Path=/; Max-Age=3600; HttpOnly; SameSite=Strict; Secure' },
    });
  });
  await page.route(`${origin}/api/submit`, route => {
    expect(route.request().headers().authorization).toBeUndefined();
    submissions++;
    if (sessionExpired) return route.fulfill({ status: 401, json: { error: 'Please sign in again.' } });
    expect(route.request().headers().cookie).toContain('__Host-eedf-probe-session=fixture-session');
    if (ownerAuthorizationExpired) {
      return route.fulfill({ status: 503, json: {
        code: 'owner_reconnect_required',
        error: 'The association owner must reconnect Google Drive before expenses can be submitted. Please contact the owner.',
      } });
    }
    return route.fulfill({ json: { photo: 'already uploaded', row: 'already committed', googleRequests: 7 } });
  });

  await page.goto(origin);
  const submit = page.getByRole('button', { name: 'Submit test expense' });
  const repeat = page.getByRole('button', { name: 'Run 5 submission checks' });
  await expect(submit).toBeDisabled();
  await expect(repeat).toBeDisabled();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(submit).toBeEnabled();
  await expect(page.getByRole('status')).toContainText('Signed in.');
  await expect(page.locator('#sign-in')).toBeHidden();
  await submit.click();
  await expect(page.getByRole('status')).toContainText('Expense row already committed.');
  expect(submissions).toBe(1);

  await repeat.click();
  await expect(page.getByRole('status')).toContainText('5 of 5 checks completed.');
  await expect(page.getByRole('status')).toContainText('Total Google API requests: 35.');
  expect(submissions).toBe(6);

  ownerAuthorizationExpired = true;
  await repeat.click();
  await expect(page.getByRole('status')).toContainText('association owner must reconnect Google Drive');
  await expect(submit).toBeEnabled();
  await expect(repeat).toBeEnabled();
  expect(submissions).toBe(7);

  await page.reload();
  await expect(submit).toBeEnabled();
  await expect(page.locator('#sign-in')).toBeHidden();
  expect(logins).toBe(1);

  sessionExpired = true;
  await page.context().clearCookies();
  await submit.click();
  await expect.poll(() => pageLoads).toBe(3);
  await expect(submit).toBeDisabled();
  await expect(repeat).toBeDisabled();
  await expect(page.locator('#sign-in')).toBeVisible();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(submit).toBeEnabled();
  expect(logins).toBe(2);
  ownerAuthorizationExpired = false;
  await submit.click();
  await expect(page.getByRole('status')).toContainText('Expense row already committed.');
});
