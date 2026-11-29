import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { syntheticExpenseRow, syntheticReceiptBytes } from '../google-storage/google.mjs';
import worker, { verifyGoogleCredential } from './worker.mjs';

const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
const jwks = { keys: [{ ...await exportJWK(publicKey), kid: 'test-key', alg: 'RS256' }] };
const audience = 'fixture.apps.googleusercontent.com';
const member = 'viewer@gmail.com';
const origin = 'https://probe.example';
const draft = {
  folderId: 'test-folder', spreadsheetId: 'test-sheet', sheetId: 0, sheetTitle: 'Sheet1', photoId: 'test-photo',
  expenseId: '00000000-0000-4000-8000-000000000001',
};
draft.row = syntheticExpenseRow(draft.photoId, draft.expenseId);
const env = { PROBE_CONFIG: JSON.stringify({
  clientId: audience, clientSecret: 'test-client-secret', refreshToken: 'test-refresh-token',
  ownerEmail: 'owner@gmail.com', testMemberEmail: member, submission: draft,
}) };

function token(nonce, { aud = audience, expired = false } = {}) {
  return new SignJWT({ email: member, email_verified: true, nonce })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer('https://accounts.google.com')
    .setAudience(aud)
    .setSubject('fixture-google-id')
    .setIssuedAt()
    .setExpirationTime(expired ? Math.floor(Date.now() / 1000) - 60 : '5m')
    .sign(privateKey);
}

test('the Worker verifies signature, audience, expiry, and browser challenge', async () => {
  const keys = createLocalJWKSet(jwks);
  const signed = await token('expected-nonce');
  assert.equal((await verifyGoogleCredential(signed, audience, 'expected-nonce', keys)).email, member);
  await assert.rejects(verifyGoogleCredential(signed, audience, 'different-nonce', keys), /challenge/);
  await assert.rejects(verifyGoogleCredential(await token('expected-nonce', { aud: 'other-client' }), audience, 'expected-nonce', keys), /aud/);
  await assert.rejects(verifyGoogleCredential(await token('expected-nonce', { expired: true }), audience, 'expected-nonce', keys), /exp/);
  await assert.rejects(verifyGoogleCredential(`${signed.slice(0, signed.lastIndexOf('.'))}.bad-signature`, audience, 'expected-nonce', keys));
});

test('Viewer submissions handle retries, expired owner authorization, and revoked access', async t => {
  let shared = true;
  let ownerAuthorizationExpired = false;
  let file;
  let marker;
  const rows = [];
  let uploadAttempts = 0;
  let appendAttempts = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    const path = target.pathname;
    if (path === '/oauth2/v3/certs') return Response.json(jwks);
    if (target.hostname === 'oauth2.googleapis.com') {
      return ownerAuthorizationExpired
        ? Response.json({ error: 'invalid_grant', error_description: 'private-upstream-details' }, { status: 400 })
        : Response.json({ access_token: 'owner-access' });
    }
    assert.equal(options.headers.get('Authorization'), 'Bearer owner-access');
    if (path === '/drive/v3/about') return Response.json({ user: { emailAddress: 'owner@gmail.com' } });
    if (path.endsWith('/permissions')) return Response.json({ permissions: shared ? [{
      type: 'user', emailAddress: member, role: 'reader', permissionDetails: [{ inherited: false }],
    }] : [] });
    if (path === '/drive/v3/files/test-sheet') return Response.json({
      name: 'Technical probe — not real expenses', parents: [draft.folderId], trashed: false,
    });
    if (path === '/v4/spreadsheets/test-sheet') return Response.json({ sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }] });
    if (path === '/upload/drive/v3/files') {
      uploadAttempts++;
      if (file) return new Response(null, { status: 409 });
      file = {
        id: draft.photoId, name: `synthetic-receipt-${draft.expenseId}.png`, parents: [draft.folderId],
        mimeType: 'image/png', sha256Checksum: createHash('sha256').update(syntheticReceiptBytes()).digest('hex'),
      };
      return Response.json({ id: file.id });
    }
    if (path === '/drive/v3/files/test-photo') return Response.json(file);
    if (path.endsWith(':batchUpdate')) {
      appendAttempts++;
      if (marker) return new Response(null, { status: 400 });
      const [create, append] = JSON.parse(options.body).requests;
      marker = create.createDeveloperMetadata.developerMetadata;
      rows.push(append.appendCells.rows[0].values.map(cell => Object.values(cell.userEnteredValue)[0]));
      return Response.json({});
    }
    if (path.includes('/developerMetadata/')) return Response.json(marker);
    if (path.includes('/values/')) return Response.json({ values: rows });
    throw new Error(`Unexpected fixture request for ${path}`);
  });

  const page = await worker.fetch(new Request(origin), env);
  assert.equal(page.status, 200);
  const cookie = page.headers.get('Set-Cookie').split(';')[0];
  assert.match(cookie, /^__Host-eedf-probe-nonce=/);
  assert.doesNotMatch(await page.text(), /test-client-secret|test-refresh-token/);
  const signed = await token(cookie.split('=')[1]);
  const submit = () => worker.fetch(new Request(`${origin}/api/submit`, {
    method: 'POST', headers: { Authorization: `Bearer ${signed}`, Cookie: cookie, Origin: origin },
  }), env);

  const first = await submit();
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { photo: 'uploaded', row: 'created', googleRequests: 8 });
  const retry = await submit();
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { photo: 'already uploaded', row: 'already committed', googleRequests: 10 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0][1], member);
  assert.equal(rows[0][4], file.id);

  ownerAuthorizationExpired = true;
  const expired = await submit();
  assert.equal(expired.status, 503);
  const failure = await expired.json();
  assert.equal(failure.code, 'owner_reconnect_required');
  assert.match(failure.error, /association owner must reconnect Google Drive/i);
  assert.doesNotMatch(failure.error, /private-upstream-details|test-refresh-token|test-client-secret/);
  assert.equal(uploadAttempts, 2);
  assert.equal(appendAttempts, 2);
  ownerAuthorizationExpired = false;

  shared = false;
  const revoked = await submit();
  assert.equal(revoked.status, 403);
  assert.equal(uploadAttempts, 2);
  assert.equal(appendAttempts, 2);
  assert.equal(rows.length, 1);
});
