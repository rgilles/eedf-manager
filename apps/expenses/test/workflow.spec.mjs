import { expect, test } from '@playwright/test';

const member = { sub: 'member-one', email: 'one@gmail.com' };
const choices = { objects: [{ id: 'food', en: 'Food purchases', fr: 'Achats alimentaires', active: true }], budgets: [{ id: 'camp', en: 'July camp', fr: 'Camp de juillet', active: true }] };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64');

test('offline draft, French and dark preferences, retry recovery, cleanup, and account isolation', async ({ page, context }) => {
  let identity = member, signedIn = true, ownerExpired = false, commitLost = true, commits = 0, uploads = 0;
  const rows = [];
  await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({ contentType: 'application/javascript', body: `window.google = { accounts: { id: { initialize(options) { window.googleCallback = options.callback; }, renderButton(container) { const button = document.createElement('button'); button.textContent = 'Google fixture'; button.onclick = () => window.googleCallback({credential:'fixture'}); container.append(button); }, disableAutoSelect() {} } } };` }));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/challenge') return route.fulfill({ json: { clientId: 'fixture', nonce: 'nonce' } });
    if (path === '/api/auth/session') { signedIn = true; return route.fulfill({ json: { signedIn: true } }); }
    if (path === '/api/auth/logout') { signedIn = false; return route.fulfill({ json: { signedIn: false } }); }
    if (!signedIn) return route.fulfill({ status: 401, json: { error: 'sign_in_required' } });
    if (path === '/api/context') return route.fulfill({ json: { member: identity, choices } });
    if (path === '/api/expenses') return route.fulfill({ json: { expenses: rows } });
    if (ownerExpired) return route.fulfill({ status: 503, json: { error: 'owner_reconnect_required' } });
    if (path === '/api/submissions') return route.fulfill({ json: { ticket: 'immutable-ticket' } });
    if (path.startsWith('/api/receipts/')) { uploads++; expect(route.request().headers()['x-submission']).toBe('immutable-ticket'); return route.fulfill({ json: { uploaded: true } }); }
    if (path === '/api/submissions/commit') {
      commits++; if (!rows.length) rows.push({ id: 'expense', submitter: member.email, amount: 12.5, currency: 'EUR', date: '2026-01-15', object: 'Achats alimentaires', budget: 'Camp de juillet', receipts: ['photo'], reimbursement: false });
      if (commitLost) { commitLost = false; return route.abort('failed'); }
      return route.fulfill({ json: { id: 'expense' } });
    }
    throw new Error(`Unexpected route ${path}`);
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'New expense', exact: true }).click();
  await page.locator('#amount').fill('12.50'); await page.locator('#object').selectOption('food'); await page.locator('#budget').selectOption('camp');
  await page.locator('#date').fill('2026-01-15');
  await page.locator('#gallery').setInputFiles([{ name: 'receipt.png', mimeType: 'image/png', buffer: png }, { name: 'receipt-2.png', mimeType: 'image/png', buffer: png }]);
  await expect(page.locator('#photo-count')).toHaveText('2 / 10'); await expect(page.locator('#notice')).toContainText('Draft saved');
  await page.locator('#photos').getByRole('button', { name: 'Move later', exact: true }).first().click();
  await page.locator('#language').selectOption('fr'); await page.locator('#theme').selectOption('dark');
  await expect(page.locator('h1')).toHaveText('Dépenses de l’association');
  await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
  await page.screenshot({ path: '../../.local/expense-app-dark.png', fullPage: true });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true); await page.reload();
  await expect(page.locator('#amount')).toHaveValue('12.50'); await expect(page.locator('#photo-count')).toHaveText('2 / 10');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#submit')).toBeDisabled();
  await context.setOffline(false); await expect(page.locator('#submit')).toBeEnabled();
  ownerExpired = true;
  await page.locator('#submit').click(); await expect(page.locator('#notice')).toContainText('reconnecter Google Drive');
  await expect(page.locator('#photo-count')).toHaveText('2 / 10');
  ownerExpired = false;
  await page.locator('#submit').click(); await expect(page.locator('#notice')).toContainText('Connexion impossible');
  await expect(page.locator('#photo-count')).toHaveText('2 / 10'); await expect(page.locator('#pending')).toBeVisible();
  await page.reload(); await page.locator('#submit').click(); await expect(page.locator('#notice')).toContainText('Dépense envoyée');
  expect(commits).toBe(2); expect(uploads).toBe(4); expect(rows).toHaveLength(1);
  const stored = await page.evaluate(async () => { const { drafts } = await import('/drafts.mjs'); return drafts.list('member-one'); });
  expect(stored).toHaveLength(0);
  await page.locator('#new').click(); await page.locator('#amount').fill('99'); await page.locator('#save').click();
  await page.locator('#logout').click(); identity = { sub: 'member-two', email: 'two@gmail.com' };
  await page.getByRole('button', { name: 'Google fixture' }).click();
  await expect(page.locator('#account')).toContainText('two@gmail.com'); await expect(page.locator('#editor')).toBeHidden();
  await expect(page.locator('#draft-list')).not.toContainText('99');
});

test('stale tabs cannot replace or delete frozen retry plans or resurrect confirmed expenses', async ({ page, context }) => {
  await page.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'configuration_required' } }));
  await page.goto('/');
  const other = await context.newPage();
  await other.route('**/api/**', route => route.fulfill({ status: 503, json: { error: 'configuration_required' } }));
  await other.goto('/');
  const original = { subject: 'member-one', id: 'draft-id', photos: [], amount: '12.50', updatedAt: 1 };
  await page.evaluate(async draft => { const { drafts } = await import('/drafts.mjs'); await drafts.save(draft); }, original);
  await other.evaluate(async () => { const { drafts } = await import('/drafts.mjs'); window.staleDraft = await drafts.get('member-one', 'draft-id'); });
  await page.evaluate(async () => {
    const { drafts } = await import('/drafts.mjs'); const draft = await drafts.get('member-one', 'draft-id');
    draft.ticket = 'original-frozen-ticket'; draft.photos = [{ id: 'photo', blob: new Blob(['receipt'], { type: 'image/jpeg' }) }]; await drafts.save(draft);
  });
  const saved = await other.evaluate(async () => { const { drafts } = await import('/drafts.mjs'); window.staleDraft.amount = '99'; const result = await drafts.save(window.staleDraft); return { ticket: result.ticket, amount: result.amount, photos: result.photos.length }; });
  expect(saved).toEqual({ ticket: 'original-frozen-ticket', amount: '12.50', photos: 1 });
  expect(await other.evaluate(async () => { const { drafts } = await import('/drafts.mjs'); try { await drafts.delete('member-one', 'draft-id'); } catch (error) { return error.message; } })).toBe('submission_in_progress');
  await page.evaluate(async () => { const { drafts } = await import('/drafts.mjs'); await drafts.complete('member-one', 'draft-id'); });
  expect(await other.evaluate(async () => { const { drafts } = await import('/drafts.mjs'); try { await drafts.save(window.staleDraft); } catch (error) { return error.message; } })).toBe('expense_already_submitted');
  expect(await page.evaluate(async () => { const { drafts } = await import('/drafts.mjs'); return drafts.list('member-one'); })).toEqual([]);
});

test('cached drafts remain editable when the browser reports online but internet requests fail', async ({ page }) => {
  let disconnected = false;
  await page.route('**/api/**', route => {
    if (disconnected) return route.abort('failed');
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === '/api/context' ? { member, choices } : { expenses: [] } });
  });
  await page.goto('/'); await page.locator('#new').click(); await page.locator('#amount').fill('42');
  await expect(page.locator('#notice')).toContainText('Draft saved');
  disconnected = true; await page.reload();
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await expect(page.locator('#workspace')).toBeVisible(); await expect(page.locator('#amount')).toHaveValue('42');
  await page.locator('#amount').fill('43'); await expect(page.locator('#notice')).toContainText('Draft saved');
});

test('a persistence failure prevents starting an upload and preserves the in-memory draft', async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/context') return route.fulfill({ json: { member, choices } });
    if (path === '/api/expenses') return route.fulfill({ json: { expenses: [] } });
    throw new Error('No submission should start after local persistence fails.');
  });
  await page.goto('/'); await page.locator('#new').click();
  await page.locator('#amount').fill('25'); await page.locator('#object').selectOption('food'); await page.locator('#budget').selectOption('camp');
  await page.locator('#gallery').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('#notice')).toContainText('Draft saved');
  await page.evaluate(async () => { const { drafts } = await import('/drafts.mjs'); drafts.save = async () => { throw new Error('draft_storage_failed'); }; });
  await page.locator('#submit').click();
  await expect(page.locator('#notice')).toContainText('could not be saved'); await expect(page.locator('#photo-count')).toHaveText('1 / 10');
});

test('mobile capture uses the browser language, device dark mode and a fitting layout', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => Object.defineProperty(navigator, 'languages', { get: () => ['fr-FR', 'en'] }));
  await page.route('**/api/**', route => route.fulfill({ json: new URL(route.request().url()).pathname === '/api/context' ? { member, choices } : { expenses: [] } }));
  await page.goto('/'); await page.locator('#new').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('#reimbursement')).not.toBeChecked();
  await expect(page.locator('#currency')).toHaveValue('EUR');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '../../.local/expense-app-mobile.png', fullPage: true });
  const photo = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 3000; canvas.height = 4000;
    const drawing = canvas.getContext('2d'); drawing.fillStyle = 'white'; drawing.fillRect(0, 0, canvas.width, canvas.height); drawing.fillStyle = 'black'; drawing.font = '100px sans-serif'; drawing.fillText('Association receipt — EUR 12.50', 100, 200);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const { compressPhoto } = await import('/photos.mjs'); const result = await compressPhoto(new File([blob], 'receipt.png', { type: 'image/png' }));
    const bitmap = await createImageBitmap(result.blob); const size = { width: bitmap.width, height: bitmap.height, bytes: result.blob.size, mime: result.blob.type }; bitmap.close(); return size;
  });
  expect(photo).toMatchObject({ width: 1800, height: 2400, mime: 'image/jpeg' }); expect(photo.bytes).toBeLessThanOrEqual(2_000_000);
});
