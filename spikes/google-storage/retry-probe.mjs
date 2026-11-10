import { readFile, writeFile } from 'node:fs/promises';
import { GoogleProbe, SHEETS, syntheticExpenseRow } from './google.mjs';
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

  const fileId = encodeURIComponent(state.spreadsheetId);
  const file = await google.request(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,parents,trashed`);
  if (file.name !== 'Technical probe — not real expenses' || file.trashed || !file.parents?.includes(state.folderId)) {
    throw new Error('The saved spreadsheet is no longer the designated synthetic probe file.');
  }

  const spreadsheet = `${SHEETS}/${fileId}`;
  const metadata = await google.request(`${spreadsheet}?fields=sheets.properties`);
  const sheet = metadata.sheets.find(({ properties }) => properties.title === state.sheetTitle)?.properties;
  if (!sheet) throw new Error('The synthetic probe tab could not be found.');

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
  const range = `'${sheet.title.replaceAll("'", "''")}'!A:M`;
  const { values } = await google.request(`${spreadsheet}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`);
  const matches = values?.filter(row => row[0] === submission.row[0]) ?? [];
  if (matches.length !== 1 || JSON.stringify(matches[0]) !== JSON.stringify(submission.row)) {
    throw new Error('Sheets did not return exactly one matching synthetic expense row.');
  }
  console.log('PASS: two concurrent attempts and a retry left exactly one matching row in the synthetic spreadsheet.');
  console.log(lostAcknowledgement
    ? 'PASS: recovered after deliberately discarding the successful Sheets response.'
    : 'PASS: the saved submission was already present and was not written again.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
