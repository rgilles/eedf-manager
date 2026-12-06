import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateExpense } from '../public/expense.mjs';
import { GoogleStorage } from '../server/google.mjs';
import { prepareSubmission, uploadReceipt, commitSubmission, sha256 } from '../server/submissions.mjs';
import { sign, verify } from '../server/auth.mjs';
import worker from '../server/worker.mjs';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { googleIdentity } from '../server/auth.mjs';

const config = { clientId: 'fixture.apps.googleusercontent.com', clientSecret: 'fixture-secret', refreshToken: 'fixture-grant', folderId: 'folder', spreadsheetId: 'sheet', sheetId: 0 };
const identity = { sub: 'google-sub', email: 'member@gmail.com', email_verified: true };
const choices = { objects: [{ id: 'food', en: 'Food', fr: 'Achats alimentaires', active: true }], budgets: [{ id: 'camp', en: 'Camp', fr: 'Camp de juillet', active: true }] };
const key = Buffer.alloc(32, 7).toString('base64url');
const origin = 'https://expenses.example';
const bytes = new Uint8Array([255, 216, 255, 224, 1, 2, 3]);
async function input(count = 1) {
  return { id: crypto.randomUUID(), subject: identity.sub, amount: '12.50', currency: 'EUR', date: '2026-01-15', object: 'food', budget: 'camp', reimbursement: false, timezoneOffset: 0,
    photos: await Promise.all(Array.from({ length: count }, async () => ({ id: crypto.randomUUID(), size: bytes.length, mime: 'image/jpeg', sha256: await sha256(bytes) }))) };
}
function fixture() {
  const files = new Map(), markers = new Map(), rows = [];
  let shared = true, loseUpload = true, loseCommit = true, calls = 0;
  const fetcher = async (url, options = {}) => {
    calls++;
    const target = new URL(url);
    if (target.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'fixture-access' });
    if (target.pathname.endsWith('/permissions')) return Response.json({ permissions: shared ? [{ type: 'user', emailAddress: identity.email, role: 'reader', permissionDetails: [{ inherited: false }] }] : [] });
    if (target.pathname === '/drive/v3/files/sheet') return Response.json({ parents: ['folder'], ownedByMe: true });
    if (target.pathname.endsWith('/values:batchGet')) return Response.json({ valueRanges: [choices.objects, choices.budgets].map(values => ({ values: values.map(value => [value.id, value.en, value.fr, value.active]) })) });
    if (target.pathname.endsWith('/generateIds')) return Response.json({ ids: Array.from({ length: Number(target.searchParams.get('count')) }, () => crypto.randomUUID()) });
    if (target.pathname === '/upload/drive/v3/files') {
      const body = await options.body.text(); const metadata = JSON.parse(body.split('\r\n\r\n')[1].split('\r\n')[0]);
      if (files.has(metadata.id)) return new Response(null, { status: 409 });
      files.set(metadata.id, { ...metadata, ownedByMe: true, size: bytes.length, sha256Checksum: await sha256(bytes) });
      if (loseUpload) { loseUpload = false; throw new Error('Acknowledgement lost'); }
      return Response.json({ id: metadata.id });
    }
    if (target.pathname.startsWith('/drive/v3/files/')) {
      const file = files.get(decodeURIComponent(target.pathname.split('/').at(-1)));
      return file ? Response.json(file) : new Response(null, { status: 404 });
    }
    if (target.pathname.endsWith(':batchUpdate')) {
      const [create, append] = JSON.parse(options.body).requests; const marker = create.createDeveloperMetadata.developerMetadata;
      if (markers.has(marker.metadataId)) return new Response(null, { status: 400 });
      markers.set(marker.metadataId, marker); rows.push(append.appendCells.rows[0].values.map(cell => Object.values(cell.userEnteredValue)[0]));
      if (loseCommit) { loseCommit = false; throw new Error('Acknowledgement lost'); }
      return Response.json({});
    }
    if (target.pathname.includes('/developerMetadata/')) {
      const marker = markers.get(Number(target.pathname.split('/').at(-1)));
      return marker ? Response.json(marker) : new Response(null, { status: 404 });
    }
    throw new Error(`Unexpected fixture path: ${target.pathname}`);
  };
  return { files, rows, fetcher, revoke: () => { shared = false; }, get calls() { return calls; }, google: new GoogleStorage(config, fetcher) };
}

test('ten photos and lost upload/commit acknowledgements recover with one immutable row', async () => {
  const storage = fixture(); await storage.google.authorize(identity);
  const draft = await input(10); const plan = await prepareSubmission(storage.google, identity, draft);
  for (const photo of plan.photos) await uploadReceipt(storage.google, plan, photo.id, bytes, identity.sub);
  await Promise.all([commitSubmission(storage.google, plan, identity.sub), commitSubmission(storage.google, plan, identity.sub)]);
  for (const photo of plan.photos) await uploadReceipt(storage.google, plan, photo.id, bytes, identity.sub);
  assert.equal(await commitSubmission(storage.google, plan, identity.sub), 'already committed');
  assert.equal(storage.files.size, 10); assert.equal(storage.rows.length, 1);
  assert.deepEqual(storage.rows[0].slice(7, 10), [2026, 1, 15]); assert.equal(storage.rows[0][10], 'Achats alimentaires');
  assert.equal(storage.rows[0][4], plan.photos.map(photo => photo.driveId).join(','));
  const changed = structuredClone(plan); changed.row[2] = 90;
  await assert.rejects(commitSubmission(storage.google, changed, identity.sub), /different data/);
});

test('receipts from another member, folder, plan, checksum or missing upload cannot commit', async () => {
  const storage = fixture(); await storage.google.authorize(identity);
  const plan = await prepareSubmission(storage.google, identity, await input()); const photo = plan.photos[0];
  await assert.rejects(commitSubmission(storage.google, plan, identity.sub));
  await uploadReceipt(storage.google, plan, photo.id, bytes, identity.sub);
  for (const change of [file => { file.parents = ['other']; }, file => { file.appProperties.memberSub = 'other'; }, file => { file.appProperties.submissionId = 'other'; }, file => { file.sha256Checksum = 'bad'; }, file => { file.trashed = true; }]) {
    const original = structuredClone(storage.files.get(photo.driveId)); change(storage.files.get(photo.driveId));
    await assert.rejects(commitSubmission(storage.google, plan, identity.sub), /receipt_mismatch/); storage.files.set(photo.driveId, original);
  }
  assert.equal(storage.rows.length, 0);
});

test('validation rejects invalid amounts, future dates, retired choices and photo limits', async () => {
  const draft = await input();
  for (const change of [{ amount: '0' }, { amount: '-2' }, { amount: '1.001' }, { date: '2026-02-30' }, { date: '2999-01-01' }, { object: 'retired' }, { photos: [] }, { photos: Array(11).fill(draft.photos[0]) }, { currency: 'ZZZ' }]) {
    assert.throws(() => validateExpense({ ...draft, ...change }, choices, '2026-11-29'));
  }
  assert.doesNotThrow(() => validateExpense(draft, choices, '2026-11-29'));
});

test('a draft cannot be submitted after another tab switches the Google session', async () => {
  const storage = fixture();
  await assert.rejects(prepareSubmission(storage.google, { ...identity, sub: 'other-member', email: 'other@gmail.com' }, await input()), /account_changed/);
  assert.equal(storage.calls, 0);
});

test('sessions and submission tickets have distinct purposes and reject tampering', async () => {
  const ticket = await sign({ plan: { id: 'fixture' } }, 'submission', config, origin, key, identity.sub);
  assert.equal((await verify(ticket, 'submission', config, origin, key)).sub, identity.sub);
  await assert.rejects(verify(ticket, 'session', config, origin, key));
  await assert.rejects(verify(ticket + 'x', 'submission', config, origin, key));
  await assert.rejects(verify(ticket, 'submission', config, 'https://other.example', key));
});

test('Google sign-in verifies signature, audience, expiry and browser nonce', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const keys = createLocalJWKSet({ keys: [{ ...await exportJWK(publicKey), kid: 'fixture-key', alg: 'RS256' }] });
  const credential = (audience, expiration = '5m') => new SignJWT({ ...identity, nonce: 'challenge' }).setProtectedHeader({ alg: 'RS256', kid: 'fixture-key' })
    .setAudience(audience).setIssuer('https://accounts.google.com').setIssuedAt().setExpirationTime(expiration).sign(privateKey);
  const valid = await credential(config.clientId);
  assert.equal((await googleIdentity(valid, 'challenge', config.clientId, keys)).sub, identity.sub);
  for (const [value, nonce] of [[valid, 'wrong-challenge'], [await credential('other-client'), 'challenge'], [await credential(config.clientId, Math.floor(Date.now() / 1000) - 60), 'challenge'], [valid + 'x', 'challenge']]) {
    await assert.rejects(googleIdentity(value, nonce, config.clientId, keys), /sign_in_required/);
  }
});

test('every protected operation rejects revoked membership before writing', async t => {
  const storage = fixture(); t.mock.method(globalThis, 'fetch', storage.fetcher);
  const env = { APP_CONFIG: JSON.stringify(config), SESSION_KEY: key };
  const value = await sign(identity, 'session', config, origin, key, identity.sub, Math.floor(Date.now() / 1000) + 3600);
  const headers = { Origin: origin, Cookie: `__Host-eedf-session=${value}` };
  assert.equal((await worker.fetch(new Request(origin + '/api/context', { headers }), env)).status, 200);
  storage.revoke();
  for (const [path, method] of [['/api/context', 'GET'], ['/api/expenses', 'GET'], ['/api/submissions', 'POST'], ['/api/submissions/commit', 'POST'], [`/api/receipts/${crypto.randomUUID()}`, 'POST']]) {
    assert.equal((await worker.fetch(new Request(origin + path, { method, headers }), env)).status, 403);
  }
  assert.equal(storage.rows.length, 0); assert.equal(storage.files.size, 0);
  const before = storage.calls;
  assert.equal((await worker.fetch(new Request(origin + '/api/context'), env)).status, 401);
  assert.equal((await worker.fetch(new Request(origin + '/api/submissions', { method: 'POST', headers: { ...headers, Origin: 'https://evil.example' } }), env)).status, 403);
  assert.equal(storage.calls, before);
});
