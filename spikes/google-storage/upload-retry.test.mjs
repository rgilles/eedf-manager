import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { GoogleProbe, syntheticReceiptBytes } from './google.mjs';
import { uploadReceiptOnce } from './upload-retry.mjs';

const submission = { folderId: 'probe-folder', photoId: 'reserved-photo', expenseId: 'synthetic-expense' };
const expectedFile = {
  id: submission.photoId, name: 'synthetic-receipt-synthetic-expense.png', parents: [submission.folderId],
  mimeType: 'image/png', sha256Checksum: createHash('sha256').update(syntheticReceiptBytes()).digest('hex'),
};

test('a lost response and retry reconcile to the same reserved Drive file', async () => {
  let uploads = 0;
  const google = new GoogleProbe({}, async (url, options) => {
    if (options.method === 'POST') {
      assert.match(await options.body.text(), /"id":"reserved-photo"/);
      if (uploads++ === 0) throw new Error('Response lost after upload');
      return new Response(null, { status: 409 });
    }
    assert.equal(new URL(url).pathname, '/drive/v3/files/reserved-photo');
    return Response.json(expectedFile);
  });
  google.token = 'fixture-token';
  assert.equal(await uploadReceiptOnce(google, submission), 'already uploaded');
  assert.equal(await uploadReceiptOnce(google, submission), 'already uploaded');
  assert.equal(uploads, 2);
});

test('a conflicting Drive ID with different bytes does not confirm the upload', async () => {
  const google = new GoogleProbe({}, async (_url, options) => options.method === 'POST'
    ? new Response(null, { status: 409 })
    : Response.json({ ...expectedFile, sha256Checksum: 'wrong-content' }));
  google.token = 'fixture-token';
  await assert.rejects(uploadReceiptOnce(google, submission), /contains a different receipt/);
});

test('a failed upload with no file stays retryable', async () => {
  const google = new GoogleProbe({}, async (_url, options) => options.method === 'POST'
    ? new Response(null, { status: 503 })
    : new Response(null, { status: 404 }));
  google.token = 'fixture-token';
  await assert.rejects(uploadReceiptOnce(google, submission), /503/);
});
