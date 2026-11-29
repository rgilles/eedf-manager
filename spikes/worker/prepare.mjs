import { randomBytes } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { GoogleProbe, syntheticExpenseRow } from '../google-storage/google.mjs';
import { verifySyntheticSpreadsheet } from '../google-storage/probe-context.mjs';
import { reservePhotoId } from '../google-storage/upload-retry.mjs';

const local = new URL('../../.local/', import.meta.url);
const stateUrl = new URL('worker-probe-state.json', local);

try {
  const config = JSON.parse(await readFile(new URL('google-probe.json', local), 'utf8'));
  const state = JSON.parse(await readFile(new URL('google-probe-state.json', local), 'utf8'));
  if (!state.appendAcknowledged || !/^[^@\s]+@gmail\.com$/i.test(config.testMemberEmail ?? '') ||
      config.testMemberEmail.toLowerCase() === config.ownerEmail?.toLowerCase()) {
    throw new Error('Finish Google probe setup with a separate Gmail test account first.');
  }

  const google = new GoogleProbe(config);
  await google.refresh();
  await google.verifyOwner(config.ownerEmail);
  const sheet = await verifySyntheticSpreadsheet(google, state);

  let submission;
  try {
    submission = JSON.parse(await readFile(stateUrl, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const photoId = await reservePhotoId(google);
    const expenseId = crypto.randomUUID();
    submission = {
      folderId: state.folderId, spreadsheetId: state.spreadsheetId, sheetId: sheet.sheetId,
      sheetTitle: sheet.title, testMemberEmail: config.testMemberEmail.toLowerCase(),
      expenseId, photoId, row: syntheticExpenseRow(photoId, expenseId),
    };
    try {
      await writeFile(stateUrl, JSON.stringify(submission, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    } catch (writeError) {
      if (writeError.code !== 'EEXIST') throw writeError;
      submission = JSON.parse(await readFile(stateUrl, 'utf8'));
    }
  }
  if (submission.folderId !== state.folderId || submission.spreadsheetId !== state.spreadsheetId ||
      submission.sheetId !== sheet.sheetId || submission.testMemberEmail !== config.testMemberEmail.toLowerCase()) {
    throw new Error('The saved Worker probe uses a different spreadsheet, tab, or test account.');
  }
  const { clientId, clientSecret, refreshToken, ownerEmail, testMemberEmail } = config;
  const value = JSON.stringify({ clientId, clientSecret, refreshToken, ownerEmail, testMemberEmail, submission });
  const keyPath = new URL('worker-probe-session-key', local);
  try {
    await writeFile(keyPath, randomBytes(32).toString('base64url') + '\n', { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const sessionKey = (await readFile(keyPath, 'utf8')).trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(sessionKey)) throw new Error('The saved application session key is invalid.');
  await chmod(keyPath, 0o600);
  const secrets = new URL('worker-probe-secrets.json', local);
  await writeFile(secrets, JSON.stringify({ PROBE_CONFIG: value, PROBE_SESSION_KEY: sessionKey }) + '\n', { mode: 0o600 });
  console.log('Prepared the fixed synthetic expense and ignored .local/worker-probe-secrets.json.');
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Could not parse the saved local probe configuration.' : error.message);
  process.exitCode = 1;
}
