import { expect, test } from '@playwright/test';
import { signInPage } from './page.mjs';

const origin = 'https://probe.example';

test('a returned Google credential enables submission without refreshing', async ({ page }) => {
  const response = signInPage('fixture.apps.googleusercontent.com', 'fixture-nonce', '');
  const body = await response.text();
  await page.route(`${origin}/`, route => route.fulfill({
    body, headers: Object.fromEntries(response.headers),
  }));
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
  let ownerAuthorizationExpired = false;
  await page.route(`${origin}/api/submit`, route => {
    expect(route.request().headers().authorization).toBe('Bearer fixture-token');
    submissions++;
    if (ownerAuthorizationExpired) {
      return route.fulfill({ status: 503, json: {
        code: 'owner_reconnect_required',
        error: 'The association owner must reconnect Google Drive before expenses can be submitted. Please contact the owner.',
      } });
    }
    return route.fulfill({ json: { photo: 'already uploaded', row: 'already committed', googleRequests: 10 } });
  });

  await page.goto(origin);
  const submit = page.getByRole('button', { name: 'Submit test expense' });
  await expect(submit).toBeDisabled();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(submit).toBeEnabled();
  await expect(page.getByRole('status')).toContainText('Signed in.');
  await expect(page.locator('#sign-in')).toBeHidden();
  await submit.click();
  await expect(page.getByRole('status')).toContainText('Expense row already committed.');
  expect(submissions).toBe(1);

  ownerAuthorizationExpired = true;
  await submit.click();
  await expect(page.getByRole('status')).toContainText('association owner must reconnect Google Drive');
  await expect(submit).toBeEnabled();
});
