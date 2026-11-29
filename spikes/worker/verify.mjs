import { readFile } from 'node:fs/promises';
import { DRIVE, GoogleProbe } from '../google-storage/google.mjs';
import { verifySyntheticRow, verifySyntheticSpreadsheet } from '../google-storage/probe-context.mjs';
import { verifyUploadedReceipt } from '../google-storage/upload-retry.mjs';

try {
  const file = new URL('../../.local/worker-probe-secrets.json', import.meta.url);
  const config = JSON.parse(JSON.parse(await readFile(file, 'utf8')).PROBE_CONFIG);
  const google = new GoogleProbe(config);
  await google.refresh();
  await google.verifyOwner(config.ownerEmail);
  const submission = config.submission;
  const sheet = await verifySyntheticSpreadsheet(google, submission);
  if (sheet.sheetId !== submission.sheetId) throw new Error('The saved probe tab ID has changed.');
  await verifyUploadedReceipt(google, submission);
  const row = submission.row.slice();
  row[1] = config.testMemberEmail.toLowerCase();
  await verifySyntheticRow(google, submission.spreadsheetId, sheet.title, row);
  const query = new URLSearchParams({
    q: `'${submission.folderId}' in parents and name = 'synthetic-receipt-${submission.expenseId}.png' and trashed = false`,
    fields: 'nextPageToken,files(id)', pageSize: '100',
  });
  const { files, nextPageToken } = await google.request(`${DRIVE}/files?${query}`);
  if (nextPageToken || files?.length !== 1 || files[0].id !== submission.photoId) {
    throw new Error('Drive did not return exactly one matching synthetic receipt.');
  }
  console.log('PASS: verified owner, probe file and tab, one matching receipt with the expected checksum, and one expense row.');
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Could not parse the saved local Worker configuration.' : error.message);
  process.exitCode = 1;
}
