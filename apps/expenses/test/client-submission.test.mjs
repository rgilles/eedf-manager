import assert from 'node:assert/strict';
import { test } from 'node:test';
import { submitDraft } from '../public/submission.mjs';

test('concurrent submission fallback uploads only the canonical plan returned by persistence', async () => {
  const stale = { id: 'same-expense', subject: 'member', photos: [{ id: 'stale-photo', blob: new Blob(['stale'], { type: 'image/jpeg' }) }] };
  const winner = { ...stale, ticket: 'durable-winning-plan', photos: [{ id: 'winning-photo', blob: new Blob(['winner'], { type: 'image/jpeg' }) }] };
  const calls = [];
  const result = await submitDraft(stale, async () => winner, async (path, options) => {
    calls.push({ path, ticket: options.headers?.['X-Submission'] });
    if (path === '/api/submissions') return { ticket: 'losing-plan' };
    if (path === '/api/submissions/commit') return { id: 'same-expense' };
    return { uploaded: true };
  });
  assert.equal(result.id, 'same-expense');
  assert.deepEqual(calls.slice(1), [{ path: '/api/receipts/winning-photo', ticket: 'durable-winning-plan' }, { path: '/api/submissions/commit', ticket: 'durable-winning-plan' }]);
});

test('failed plan persistence prevents every photo upload', async () => {
  const paths = [];
  await assert.rejects(submitDraft({ id: 'expense', photos: [{ id: 'photo', blob: new Blob(['receipt']) }] },
    async () => { throw new Error('draft_storage_failed'); }, async path => { paths.push(path); return { ticket: 'plan' }; }), /draft_storage_failed/);
  assert.deepEqual(paths, ['/api/submissions']);
});
