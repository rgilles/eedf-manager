import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GoogleProbe, syntheticExpenseRow } from './google.mjs';
import { appendExpenseOnce } from './retry.mjs';

function syntheticSpreadsheet({ loseSuccessfulResponse = false, failBeforeCommit = false } = {}) {
  const markers = new Map();
  const rows = [];
  const google = new GoogleProbe({}, async (url, options) => {
    const path = new URL(url).pathname;
    if (path.endsWith(':batchUpdate')) {
      if (failBeforeCommit) {
        failBeforeCommit = false;
        throw new Error('Connection lost before commit');
      }
      const [create, append] = JSON.parse(options.body).requests;
      const marker = create.createDeveloperMetadata.developerMetadata;
      if (markers.has(marker.metadataId)) return new Response(null, { status: 400 });
      markers.set(marker.metadataId, marker);
      rows.push(append.appendCells.rows[0]);
      if (loseSuccessfulResponse) {
        loseSuccessfulResponse = false;
        throw new Error('Connection lost after commit');
      }
      return Response.json({});
    }
    const marker = markers.get(Number(path.split('/').at(-1)));
    return marker ? Response.json(marker) : new Response(null, { status: 404 });
  });
  google.token = 'fixture-token';
  return { google, rows };
}

const submission = expenseId => ({
  spreadsheetId: 'probe-sheet', sheetId: 0, row: syntheticExpenseRow('fixture-photo', expenseId),
});
const firstId = '12345678-0000-4000-8000-000000000001';
const collidingId = '12345678-0000-4000-8000-000000000002';

test('concurrent requests and a lost acknowledgement produce one expense row', async () => {
  const { google, rows } = syntheticSpreadsheet({ loseSuccessfulResponse: true });
  const expense = submission(firstId);
  const results = await Promise.all([appendExpenseOnce(google, expense), appendExpenseOnce(google, expense)]);
  assert.deepEqual(results, ['already committed', 'already committed']);
  assert.equal(await appendExpenseOnce(google, expense), 'already committed');
  assert.equal(rows.length, 1);
});

test('a confirmed collision does not confuse two expense IDs', async () => {
  const { google, rows } = syntheticSpreadsheet();
  const first = submission(firstId);
  const second = submission(collidingId);
  assert.equal(await appendExpenseOnce(google, first), 'created');
  assert.equal(await appendExpenseOnce(google, second), 'created');
  assert.equal(await appendExpenseOnce(google, second), 'already committed');
  assert.equal(rows.length, 2);
});

test('an expense ID cannot be retried with changed data', async () => {
  const { google, rows } = syntheticSpreadsheet();
  const expense = submission(firstId);
  await appendExpenseOnce(google, expense);
  const changed = { ...expense, row: expense.row.slice() };
  changed.row[2] = 20;
  await assert.rejects(appendExpenseOnce(google, changed), /already submitted with different data/);
  assert.equal(rows.length, 1);
});

test('a failed write with no marker stays retryable', async () => {
  const { google, rows } = syntheticSpreadsheet({ failBeforeCommit: true });
  const expense = submission(firstId);
  await assert.rejects(appendExpenseOnce(google, expense), /Connection lost before commit/);
  assert.equal(rows.length, 0);
  assert.equal(await appendExpenseOnce(google, expense), 'created');
  assert.equal(rows.length, 1);
});
