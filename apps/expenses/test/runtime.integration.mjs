import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

test('the Worker runtime loads the signed-in storage flow using its native fetch', async () => {
  const operations = [];
  const storage = (await readFile(new URL('../server/google.mjs', import.meta.url), 'utf8')).replace(/^export /gm, '');
  const entry = (await readFile(new URL('./fixtures/storage-worker.mjs', import.meta.url), 'utf8'))
    .replace("import { GoogleStorage } from '../../server/google.mjs';", '');
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: `${storage}\n${entry}`,
    compatibilityDate: '2026-11-17',
    bindings: { CONFIG: JSON.stringify({ clientId: 'fixture-client', clientSecret: 'fixture-secret', refreshToken: 'fixture-grant', folderId: 'folder', spreadsheetId: 'sheet' }) },
    outboundService: async request => {
      const url = new URL(request.url); operations.push(url.pathname);
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'fixture-access' });
      assert.equal(request.headers.get('Authorization'), 'Bearer fixture-access');
      if (url.pathname.endsWith('/permissions')) return Response.json({ permissions: [{ type: 'user', emailAddress: 'member@gmail.com', role: 'reader', permissionDetails: [{ inherited: false }] }] });
      if (url.pathname === '/drive/v3/files/sheet') return Response.json({ parents: ['folder'], ownedByMe: true });
      if (url.pathname.endsWith('/values:batchGet')) return Response.json({ valueRanges: [
        { values: [['food', 'Food', 'Alimentation', true]] }, { values: [['camp', 'Camp', 'Camp', true]] },
      ] });
      if (url.pathname.includes('/values/')) return Response.json({ values: [] });
      throw new Error('Unexpected mocked storage request.');
    },
  }));
  try {
    const response = await runtime.dispatchFetch('https://fixture.example/');
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(body.choices.objects[0].id, 'food');
    assert.deepEqual(body.expenses, []);
    assert.equal(operations.length, 5);
  } finally { await runtime.dispose(); }
});
