import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, inflateSync } from 'node:zlib';
import { GoogleProbe, hasMembership, columns } from './google.mjs';

const identity = { sub: 'google-subject', email: 'member@gmail.com', email_verified: true };
const permission = {
  id: 'drive-permission', type: 'user', role: 'reader', emailAddress: identity.email,
  permissionDetails: [{ inherited: false }],
};

test('Viewer membership works; removed, public, expired and non-Gmail access does not', () => {
  assert.equal(hasMembership(identity, [permission]), true);
  assert.equal(hasMembership(identity, []), false);
  for (const change of [
    { type: 'anyone' }, { type: 'group' }, { role: 'commenter' },
    { deleted: true }, { view: 'metadata' },
    { expirationTime: '2020-01-01T00:00:00Z' },
    { permissionDetails: [{ inherited: true }] }, { permissionDetails: undefined },
    { emailAddress: 'someone-else@gmail.com' },
  ]) assert.equal(hasMembership(identity, [{ ...permission, ...change }]), false);
  assert.equal(hasMembership({ ...identity, email: 'member@outlook.com' }, [permission]), false);
  assert.equal(hasMembership({ ...identity, email_verified: false }, [permission]), false);
});

test('owner verification rejects a token granted by a different account', async () => {
  const google = new GoogleProbe({}, async (url, options) => {
    assert.equal(new URL(url).pathname, '/drive/v3/about');
    assert.equal(options.headers.get('Authorization'), 'Bearer owner-access');
    return Response.json({ user: { emailAddress: 'association@gmail.com' } });
  });
  google.token = 'owner-access';
  await google.verifyOwner('Association@gmail.com');
  await assert.rejects(google.verifyOwner(identity.email), /Google authorized a different account/);
});

test('the uploaded synthetic receipt contains a valid PNG', async () => {
  const google = new GoogleProbe({}, async (_url, options) => {
    const body = Buffer.from(await options.body.arrayBuffer());
    const marker = 'Content-Type: image/png\r\n\r\n';
    const imageOffset = body.indexOf(marker);
    assert.notEqual(imageOffset, -1);
    const png = body.subarray(imageOffset + marker.length);
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const chunkTypes = [];
    let offset = 8;
    while (offset + 12 <= png.length) {
      const size = png.readUInt32BE(offset);
      const end = offset + 8 + size;
      const type = png.toString('ascii', offset + 4, offset + 8);
      assert.equal(crc32(png.subarray(offset + 4, end)), png.readUInt32BE(end));
      chunkTypes.push(type);
      if (type === 'IDAT') assert.equal(inflateSync(png.subarray(offset + 8, end)).length, 2);
      if (type === 'IEND') break;
      offset = end + 4;
    }
    assert.deepEqual(chunkTypes, ['IHDR', 'IDAT', 'IEND']);
    return Response.json({ id: 'fixture-photo' });
  });
  google.token = 'owner-access';
  assert.deepEqual(await google.uploadFixture('probe-folder'), { id: 'fixture-photo' });
});

test('checks all ACL pages and re-reads permissions after revocation', async () => {
  let revoked = false;
  let requests = 0;
  const google = new GoogleProbe({}, async (url, options) => {
    requests++;
    assert.equal(options.headers.get('Authorization'), 'Bearer owner-access');
    const query = new URL(url).searchParams;
    return Response.json(query.has('pageToken')
      ? { permissions: revoked ? [] : [permission] }
      : { permissions: [], nextPageToken: 'second-page' });
  });
  google.token = 'owner-access';
  assert.equal(hasMembership(identity, await google.permissions('folder')), true);
  revoked = true;
  assert.equal(hasMembership(identity, await google.permissions('folder')), false);
  assert.equal(requests, 4);
});

test('Google permission lookup failures fail closed', async () => {
  const google = new GoogleProbe({}, async () => new Response('private upstream error', { status: 403 }));
  google.token = 'owner-access';
  await assert.rejects(google.permissions('folder'), /Google API request failed \(403\)/);
});

test('refresh credentials stay in the token endpoint body and failures do not expose them', async () => {
  const credentials = { clientId: 'client', clientSecret: 'secret-value', refreshToken: 'refresh-value' };
  const google = new GoogleProbe(credentials, async (url, options) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.equal(options.body.get('refresh_token'), credentials.refreshToken);
    return new Response('secret-value refresh-value', { status: 400 });
  });
  await assert.rejects(google.refresh(), error => !/secret-value|refresh-value/.test(error.message));
});

test('ambiguous append failure is never retried; values use RAW and the agreed column order', async () => {
  let attempts = 0;
  const google = new GoogleProbe({}, async (url, options) => {
    attempts++;
    assert.equal(new URL(url).searchParams.get('valueInputOption'), 'RAW');
    const row = JSON.parse(options.body).values[0];
    assert.equal(row.length, columns.length);
    assert.equal(row[5], '2026-01-15');
    assert.deepEqual(row.slice(7, 10), [2026, 1, 15]);
    assert.equal(row[12], false);
    // Simulates Google committing a row and the response being lost.
    throw new TypeError('Connection lost after commit');
  });
  google.token = 'owner-access';
  await assert.rejects(google.appendFixture({ spreadsheetId: 'sheet', sheetTitle: "L'association" }, 'photo'), /Connection lost/);
  assert.equal(attempts, 1);
});
