const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
export const columns = ['expense_id', 'submitter', 'amount', 'currency', 'receipt_photo_ids', 'expense_date', 'submitted_at', 'expense_year', 'expense_month', 'expense_day', 'object', 'budget_type', 'reimbursement_required'];

const metadataKey = 'eedf.expense-submission';
const maxMetadataId = 2_147_483_647;

function cell(value) {
  if (typeof value === 'string') return { userEnteredValue: { stringValue: value } };
  if (typeof value === 'boolean') return { userEnteredValue: { boolValue: value } };
  if (Number.isFinite(value)) return { userEnteredValue: { numberValue: value } };
  throw new Error('The expense row contains an unsupported cell value.');
}

// Keep the ID and row fixed throughout retries. The unique marker and row
// are written in one atomic Sheets batch, including when requests overlap.
export async function appendExpenseOnce(google, { spreadsheetId, sheetId, row }) {
  const expenseId = row[0];
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(expenseId) || row.length !== columns.length) {
    throw new Error('Expected an expense UUID and the complete expense row.');
  }
  const cells = row.map(cell);
  const input = new TextEncoder().encode(JSON.stringify({ sheetId, row }));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  const metadataValue = `${expenseId}:${Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')}`;
  const firstSlot = Number.parseInt(expenseId.slice(0, 8), 16) % maxMetadataId;
  const spreadsheet = `${SHEETS}/${encodeURIComponent(spreadsheetId)}`;

  // Only move to another slot when a different marker is confirmed there.
  for (let offset = 0; offset < 8; offset++) {
    const metadataId = (firstSlot + offset) % maxMetadataId + 1;
    try {
      await google.json(`${spreadsheet}:batchUpdate`, 'POST', {
        requests: [
          { createDeveloperMetadata: { developerMetadata: {
            metadataId, metadataKey, metadataValue,
            location: { spreadsheet: true }, visibility: 'PROJECT',
          } } },
          { appendCells: { sheetId, rows: [{ values: cells }], fields: 'userEnteredValue' } },
        ],
      });
      return 'created';
    } catch (writeError) {
      let marker;
      try {
        marker = await google.request(`${spreadsheet}/developerMetadata/${metadataId}`);
      } catch (readError) {
        if ((readError.googleStatus ?? readError.status) === 404) throw writeError;
        throw readError;
      }
      if (marker.metadataKey === metadataKey && marker.metadataValue?.startsWith(`${expenseId}:`)) {
        if (marker.metadataValue !== metadataValue) {
          throw new Error('This expense ID was already submitted with different data.');
        }
        return 'already committed';
      }
    }
  }
  throw new Error('Could not reserve a metadata ID for the expense.');
}
