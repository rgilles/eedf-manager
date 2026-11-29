import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createLocalJWKSet, decodeJwt, exportJWK, generateKeyPair, SignJWT } from 'jose';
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
const env = { PROBE_SESSION_KEY: Buffer.alloc(32, 42).toString('base64url'), PROBE_CONFIG: JSON.stringify({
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
  let ownsProbeFile = true;
  let fileInProbeFolder = true;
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
    if (path.endsWith('/permissions')) return Response.json({ permissions: shared ? [{
      type: 'user', emailAddress: member, role: 'reader', permissionDetails: [{ inherited: false }],
    }] : [] });
    if (path === '/drive/v3/files/test-sheet') return Response.json({
      name: 'Technical probe — not real expenses', parents: fileInProbeFolder ? [draft.folderId] : [],
      ownedByMe: ownsProbeFile, trashed: false,
    });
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
    throw new Error(`Unexpected fixture request for ${path}`);
  });

  const page = await worker.fetch(new Request(origin), env);
  assert.equal(page.status, 200);
  const cookie = page.headers.get('Set-Cookie').split(';')[0];
  assert.match(cookie, /^__Host-eedf-probe-nonce=/);
  assert.doesNotMatch(await page.text(), /test-client-secret|test-refresh-token/);
  const signed = await token(cookie.split('=')[1]);
  const login = await worker.fetch(new Request(`${origin}/api/session`, {
    method: 'POST', headers: { Authorization: `Bearer ${signed}`, Cookie: cookie, Origin: origin },
  }), env);
  assert.equal(login.status, 200);
  const sessionCookie = login.headers.get('Set-Cookie').split(';')[0];
  assert.match(login.headers.get('Set-Cookie'), /HttpOnly; SameSite=Strict; Secure/);
  assert.ok(decodeJwt(sessionCookie.split('=')[1]).exp <= decodeJwt(signed).exp);
  const resumed = await worker.fetch(new Request(origin, { headers: { Cookie: sessionCookie } }), env);
  assert.match(await resumed.text(), /<button id="submit" type="button">/);
  const submit = () => worker.fetch(new Request(`${origin}/api/submit`, {
    method: 'POST', headers: { Cookie: sessionCookie, Origin: origin },
  }), env);

  const first = await submit();
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { photo: 'uploaded', row: 'created', googleRequests: 5 });
  const retry = await submit();
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { photo: 'already uploaded', row: 'already committed', googleRequests: 7 });
  assert.equal(rows.length, 1);
  assert.equal(rows[0][1], member);
  assert.equal(rows[0][4], file.id);

  ownsProbeFile = false;
  assert.equal((await submit()).status, 502);
  ownsProbeFile = true;
  fileInProbeFolder = false;
  assert.equal((await submit()).status, 502);
  fileInProbeFolder = true;
  assert.equal(uploadAttempts, 2);
  assert.equal(appendAttempts, 2);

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

  shared = true;
  const legacy = await worker.fetch(new Request(`${origin}/api/submit`, {
    method: 'POST', headers: { Authorization: `Bearer ${signed}`, Cookie: cookie, Origin: origin },
  }), env);
  assert.equal(legacy.status, 200);
  assert.equal(rows.length, 1);
});

test('expired, tampered, or mismatched application sessions cannot reach Google storage', async t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Invalid sessions must not contact Google.'); });
  const key = Buffer.from(env.PROBE_SESSION_KEY, 'base64url');
  const applicationToken = ({ issuer = origin, aud = audience, exp = '5m' } = {}) => new SignJWT({
    email: member, email_verified: true,
  }).setProtectedHeader({ alg: 'HS256' }).setIssuer(issuer).setAudience(aud)
    .setSubject('fixture-google-id').setIssuedAt().setExpirationTime(exp).sign(key);
  const valid = await applicationToken();
  const invalid = [
    'x'.repeat(4097),
    valid + 'tampered',
    await applicationToken({ exp: Math.floor(Date.now() / 1000) - 60 }),
    await applicationToken({ issuer: 'https://other.example' }),
    await applicationToken({ aud: 'other-client' }),
  ];
  for (const value of invalid) {
    const response = await worker.fetch(new Request(`${origin}/api/submit`, {
      method: 'POST', headers: { Cookie: `__Host-eedf-probe-session=${value}`, Origin: origin },
    }), env);
    assert.equal(response.status, 401);
  }
  const crossOrigin = await worker.fetch(new Request(`${origin}/api/submit`, {
    method: 'POST', headers: { Cookie: `__Host-eedf-probe-session=${valid}`, Origin: 'https://other.example' },
  }), env);
  assert.equal(crossOrigin.status, 403);
});
