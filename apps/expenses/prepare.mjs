import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { GoogleStorage, DRIVE, SHEETS } from './server/google.mjs';
import { columns } from '../../packages/google-storage/commit.mjs';

const local = new URL('../../.local/', import.meta.url);
async function read(name) {
  try { return JSON.parse(await readFile(new URL(name, local), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
async function save(name, value) {
  const path = new URL(name, local);
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 }); await chmod(path, 0o600);
}
try {
  await mkdir(local, { recursive: true, mode: 0o700 });
  const owner = await read('google-probe.json');
  if (!owner?.clientId || !owner.clientSecret || !owner.refreshToken || !owner.ownerEmail) throw new Error('Complete the existing Google owner authorization helper first.');
  const google = new GoogleStorage(owner); await google.refresh();
  const { user } = await google.request(`${DRIVE}/about?fields=user(emailAddress)`);
  if (user?.emailAddress?.toLowerCase() !== owner.ownerEmail.toLowerCase()) throw new Error('The authorization belongs to a different association owner.');
  const state = await read('expense-app-state.json') || { setupId: crypto.randomUUID() };
  if (state.ownerEmail && state.ownerEmail !== owner.ownerEmail.toLowerCase() || state.clientId && state.clientId !== owner.clientId) throw new Error('This app storage belongs to another owner or OAuth client. Restore the original configuration.');
  state.ownerEmail = owner.ownerEmail.toLowerCase(); state.clientId = owner.clientId;
  await save('expense-app-state.json', state);
  async function artifact(kind, name, mimeType, parent, expectedId) {
    const query = new URLSearchParams({ q: `trashed = false and appProperties has { key='eedfSetup' and value='${state.setupId}' } and appProperties has { key='kind' and value='${kind}' }`, fields: 'files(id,parents,ownedByMe)', pageSize: '100' });
    const { files } = await google.request(`${DRIVE}/files?${query}`);
    if (files.length > 1) throw new Error('Multiple setup artifacts found. Resolve them before retrying.');
    if (files[0]) {
      if (expectedId && files[0].id !== expectedId) throw new Error('The saved setup identifier does not match the existing artifact.');
      if (!files[0].ownedByMe || parent && !files[0].parents?.includes(parent)) throw new Error('The setup artifact has moved or belongs to another account.');
      return files[0].id;
    }
    if (expectedId) throw new Error('A saved setup artifact is missing or inaccessible. Restore access before preparing again.');
    // The saved setup ID permits recovery if Google creates the file but its response is lost.
    const result = await google.json(`${DRIVE}/files?fields=id`, 'POST', { name, mimeType,
      ...(parent ? { parents: [parent] } : {}), appProperties: { eedfSetup: state.setupId, kind } });
    return result.id;
  }
  state.folderId = await artifact('folder', 'EEDF — Expenses', 'application/vnd.google-apps.folder', undefined, state.folderId); await save('expense-app-state.json', state);
  state.spreadsheetId = await artifact('spreadsheet', 'EEDF — Association expenses', 'application/vnd.google-apps.spreadsheet', state.folderId, state.spreadsheetId); await save('expense-app-state.json', state);
  const spreadsheet = `${SHEETS}/${state.spreadsheetId}`;
  const { sheets } = await google.request(`${spreadsheet}?fields=sheets.properties`);
  const updates = [];
  const existing = new Map(sheets.map(sheet => [sheet.properties.title, sheet.properties.sheetId]));
  if (!existing.has('Expenses')) {
    updates.push({ updateSheetProperties: { properties: { sheetId: sheets[0].properties.sheetId, title: 'Expenses', gridProperties: { frozenRowCount: 1 } }, fields: 'title,gridProperties.frozenRowCount' } });
    existing.set('Expenses', sheets[0].properties.sheetId);
  }
  for (const title of ['Objects', 'Budgets']) if (!existing.has(title)) updates.push({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } });
  if (updates.length) await google.json(`${spreadsheet}:batchUpdate`, 'POST', { requests: updates });
  const seeds = {
    Expenses: [columns],
    Objects: [['id', 'en', 'fr', 'active'], ['travel', 'Transport and travel, business trips, receptions', 'Transports et déplacements, missions et réceptions', true], ['food', 'Food purchases', 'Achats alimentaires', true], ['maintenance', 'Maintenance and repairs', 'Entretien et réparations', true]],
    Budgets: [['id', 'en', 'fr', 'active'], ['weekend', 'Weekend', 'Weekend', true], ['expense-report', 'Expense report', 'Note de frais', true], ['july-camp', 'July camp', 'Camp de juillet', true]],
  };
  for (const [title, values] of Object.entries(seeds)) {
    const existing = await google.request(`${spreadsheet}/values/${title}!A1:M1`);
    if (!existing.values?.length) await google.json(`${spreadsheet}/values/${title}!A1?valueInputOption=RAW`, 'PUT', { values });
    else if (JSON.stringify(existing.values[0]) !== JSON.stringify(values[0])) throw new Error(`Unexpected headers in ${title}; no existing rows were replaced.`);
  }
  state.sheetId = existing.get('Expenses'); await save('expense-app-state.json', state);
  const keyPath = new URL('expense-app-session-key', local);
  try { await writeFile(keyPath, randomBytes(32).toString('base64url') + '\n', { mode: 0o600, flag: 'wx' }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  await chmod(keyPath, 0o600);
  const sessionKey = (await readFile(keyPath, 'utf8')).trim();
  if (!/^[\w-]{43}$/.test(sessionKey)) throw new Error('The saved signing key is invalid.');
  const { clientId, clientSecret, refreshToken, ownerEmail } = owner;
  const config = { clientId, clientSecret, refreshToken, ownerEmail, folderId: state.folderId, spreadsheetId: state.spreadsheetId, sheetId: state.sheetId };
  await save('expense-app-secrets.json', { APP_CONFIG: JSON.stringify(config), SESSION_KEY: sessionKey });
  const variables = new URL('.dev.vars', import.meta.url);
  // Dotenv preserves escaped double quotes, so encode JSON inside single quotes.
  const localConfig = JSON.stringify(config).replaceAll("'", '\\u0027');
  await writeFile(variables, `APP_CONFIG='${localConfig}'\nSESSION_KEY=${sessionKey}\n`, { mode: 0o600 }); await chmod(variables, 0o600);
  console.log('Prepared the application storage and ignored private Worker configuration. No token is printed.');
  console.log(`Owner: share this folder directly with approved Gmail members as Viewer: https://drive.google.com/drive/folders/${state.folderId}`);
  console.log(`Administrators maintain choices here: https://docs.google.com/spreadsheets/d/${state.spreadsheetId}/edit`);
} catch (error) {
  console.error(error.code || (error instanceof SyntaxError ? 'Saved configuration could not be parsed.' : error.message)); process.exitCode = 1;
}
