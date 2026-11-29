import { readFile, writeFile } from 'node:fs/promises';
import { GoogleProbe, syntheticExpenseRow } from './google.mjs';
import { verifySyntheticRow, verifySyntheticSpreadsheet } from './probe-context.mjs';
import { appendExpenseOnce } from './retry.mjs';

const local = new URL('../../.local/', import.meta.url);
const retryState = new URL('google-retry-probe.json', local);

async function readLocal(name) {
  try {
    return JSON.parse(await readFile(new URL(name, local), 'utf8'));
  } catch {
    throw new Error(`Could not read the ignored .local/${name} file.`);
  }
}

try {
  const config = await readLocal('google-probe.json');
  const state = await readLocal('google-probe-state.json');
  if (!state.appendAcknowledged || !state.spreadsheetId || !state.folderId || !state.photoId) {
    throw new Error('Finish the synthetic Google storage probe first.');
  }

  let lostAcknowledgement = false;
  const google = new GoogleProbe(config, async (url, options) => {
    const response = await fetch(url, options);
    if (response.ok && url.endsWith(':batchUpdate') && !lostAcknowledgement) {
      lostAcknowledgement = true;
      await response.arrayBuffer();
      throw new Error('Simulated loss of a successful Sheets response.');
    }
    return response;
  });
  await google.refresh();
  await google.verifyOwner(config.ownerEmail);

  const sheet = await verifySyntheticSpreadsheet(google, state);

  let submission = {
    spreadsheetId: state.spreadsheetId, sheetId: sheet.sheetId,
    row: syntheticExpenseRow(state.photoId, crypto.randomUUID()),
  };
  try {
    await writeFile(retryState, `${JSON.stringify(submission, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    submission = await readLocal('google-retry-probe.json');
  }
  if (submission.spreadsheetId !== state.spreadsheetId || submission.sheetId !== sheet.sheetId ||
      submission.row?.[4] !== state.photoId || submission.row?.[1] !== 'synthetic@example.invalid') {
    throw new Error('The saved retry inputs do not belong to the current synthetic probe.');
  }

  await Promise.all([appendExpenseOnce(google, submission), appendExpenseOnce(google, submission)]);
  await appendExpenseOnce(google, submission);
  await verifySyntheticRow(google, submission.spreadsheetId, sheet.title, submission.row);
  console.log('PASS: two concurrent attempts and a retry left exactly one matching row in the synthetic spreadsheet.');
  console.log(lostAcknowledgement
    ? 'PASS: recovered after deliberately discarding the successful Sheets response.'
    : 'PASS: the saved submission was already present and was not written again.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
