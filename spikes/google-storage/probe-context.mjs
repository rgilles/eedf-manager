import { DRIVE, SHEETS } from './google.mjs';

export async function verifySyntheticFile(google, { folderId, spreadsheetId }) {
  const id = encodeURIComponent(spreadsheetId);
  const file = await google.request(`${DRIVE}/files/${id}?fields=name,parents,trashed,ownedByMe`);
  if (file.name !== 'Technical probe — not real expenses' || file.trashed ||
      file.ownedByMe !== true || !file.parents?.includes(folderId)) {
    throw new Error('The saved spreadsheet is no longer the designated synthetic probe file.');
  }
}

export async function verifySyntheticSpreadsheet(google, state) {
  await verifySyntheticFile(google, state);
  const { spreadsheetId, sheetTitle } = state;
  const id = encodeURIComponent(spreadsheetId);
  const { sheets } = await google.request(`${SHEETS}/${id}?fields=sheets.properties`);
  const sheet = sheets.find(({ properties }) => properties.title === sheetTitle)?.properties;
  if (!sheet) throw new Error('The synthetic probe tab could not be found.');
  return sheet;
}

export async function verifySyntheticRow(google, spreadsheetId, sheetTitle, expectedRow) {
  const range = `'${sheetTitle.replaceAll("'", "''")}'!A:M`;
  const spreadsheet = `${SHEETS}/${encodeURIComponent(spreadsheetId)}`;
  const { values } = await google.request(`${spreadsheet}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`);
  const matches = values?.filter(row => row[0] === expectedRow[0]) ?? [];
  if (matches.length !== 1 || JSON.stringify(matches[0]) !== JSON.stringify(expectedRow)) {
    throw new Error('Sheets did not return exactly one matching synthetic expense row.');
  }
}
