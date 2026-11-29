import { readFile, writeFile } from 'node:fs/promises';
import { DRIVE, GoogleProbe, syntheticExpenseRow } from './google.mjs';
import { verifySyntheticRow, verifySyntheticSpreadsheet } from './probe-context.mjs';
import { appendExpenseOnce } from './retry.mjs';
import { reservePhotoId, uploadReceiptOnce } from './upload-retry.mjs';

const local = new URL('../../.local/', import.meta.url);
const saved = new URL('google-photo-probe.json', local);

try {
  const config = JSON.parse(await readFile(new URL('google-probe.json', local), 'utf8'));
  const state = JSON.parse(await readFile(new URL('google-probe-state.json', local), 'utf8'));
  if (!state.appendAcknowledged) throw new Error('Finish the synthetic Google storage probe first.');

  let lostAcknowledgement = false;
  let duplicateResponse = false;
  const google = new GoogleProbe(config, async (url, options) => {
    const response = await fetch(url, options);
    if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?')) {
      if (response.status === 409) duplicateResponse = true;
      if (response.ok && !lostAcknowledgement) {
        lostAcknowledgement = true;
        await response.arrayBuffer();
        throw new Error('Simulated loss of a successful Drive response.');
      }
    }
    return response;
  });
  await google.refresh();
  await google.verifyOwner(config.ownerEmail);
  const sheet = await verifySyntheticSpreadsheet(google, state);

  let submission;
  try {
    submission = JSON.parse(await readFile(saved, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const photoId = await reservePhotoId(google);
    const expenseId = crypto.randomUUID();
    submission = {
      folderId: state.folderId, spreadsheetId: state.spreadsheetId, sheetId: sheet.sheetId, photoId, expenseId,
      row: syntheticExpenseRow(photoId, expenseId),
    };
    try {
      await writeFile(saved, JSON.stringify(submission, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    } catch (writeError) {
      if (writeError.code !== 'EEXIST') throw writeError;
      submission = JSON.parse(await readFile(saved, 'utf8'));
    }
  }
  const { folderId, photoId, expenseId } = submission;
  if (folderId !== state.folderId || submission.spreadsheetId !== state.spreadsheetId ||
      submission.sheetId !== sheet.sheetId || submission.row?.[4] !== photoId ||
      submission.row?.[0] !== expenseId || submission.row?.[1] !== 'synthetic@example.invalid' ||
      !/^[a-zA-Z0-9_-]+$/.test(folderId) || !/^[a-f0-9-]{36}$/.test(expenseId)) {
    throw new Error('The saved upload inputs do not belong to the current synthetic probe.');
  }

  await uploadReceiptOnce(google, submission);
  await uploadReceiptOnce(google, submission);
  const query = new URLSearchParams({
    q: `'${folderId}' in parents and name = 'synthetic-receipt-${expenseId}.png' and trashed = false`,
    fields: 'nextPageToken,files(id)', pageSize: '100',
  });
  const { files, nextPageToken } = await google.request(`${DRIVE}/files?${query}`);
  if (!duplicateResponse || nextPageToken || files?.length !== 1 || files[0].id !== photoId) {
    throw new Error('Drive did not confirm one photo and a conflict on retry.');
  }

  await appendExpenseOnce(google, submission);
  await appendExpenseOnce(google, submission);
  await verifySyntheticRow(google, submission.spreadsheetId, sheet.title, submission.row);
  console.log('PASS: repeated Drive uploads used one file ID, with the receipt checksum verified.');
  console.log('PASS: exactly one matching expense row refers to that photo.');
  console.log(lostAcknowledgement
    ? 'PASS: recovered after deliberately discarding the successful Drive response.'
    : 'PASS: reused the saved upload without creating a new file.');
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Could not parse the saved local probe configuration.' : error.message);
  process.exitCode = 1;
}
