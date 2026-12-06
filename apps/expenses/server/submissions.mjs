import { appendExpenseOnce } from '../../../packages/google-storage/commit.mjs';
import { MAX_PHOTO_BYTES, validateExpense } from '../public/expense.mjs';
import { AppError, DRIVE } from './google.mjs';

export async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function prepareSubmission(google, identity, input) {
  if (!input || input.subject !== identity.sub) throw new AppError('account_changed', 403);
  const offset = input.timezoneOffset;
  if (!Number.isInteger(offset) || Math.abs(offset) > 840 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(input.id)) throw new AppError('invalid_expense');
  const today = new Date(Date.now() - offset * 60_000).toISOString().slice(0, 10);
  const choices = await google.choices();
  try { validateExpense(input, choices, today); } catch (error) { throw new AppError(error.message); }
  for (const photo of input.photos) {
    if (!/^[0-9a-f-]{36}$/.test(photo.id) || !/^[a-f0-9]{64}$/.test(photo.sha256) || photo.mime !== 'image/jpeg' || !Number.isInteger(photo.size) || photo.size < 1 || photo.size > MAX_PHOTO_BYTES) throw new AppError('invalid_photos');
  }
  const result = await google.request(`${DRIVE}/files/generateIds?count=${input.photos.length}&space=drive`);
  if (result.ids?.length !== input.photos.length) throw new AppError('storage_unavailable', 502);
  const photos = input.photos.map((photo, index) => ({ ...photo, driveId: result.ids[index] }));
  const [year, month, day] = input.date.split('-').map(Number);
  const row = [input.id, identity.email.toLowerCase(), Number(input.amount), input.currency, photos.map(photo => photo.driveId).join(','), input.date,
    new Date().toISOString(), year, month, day, choices.objects.find(choice => choice.id === input.object).fr,
    choices.budgets.find(choice => choice.id === input.budget).fr, input.reimbursement];
  return { id: crypto.randomUUID(), expenseId: input.id, photos, row, folderId: google.config.folderId, spreadsheetId: google.config.spreadsheetId, sheetId: google.config.sheetId };
}

function metadata(plan, photo, subject) {
  return { id: photo.driveId, name: `receipt-${plan.expenseId}-${photo.id}.jpg`, parents: [plan.folderId], mimeType: 'image/jpeg',
    appProperties: { expenseId: plan.expenseId, memberSub: subject, submissionId: plan.id, sha256: photo.sha256 } };
}
export async function verifyReceipt(google, plan, photo, subject) {
  const file = await google.request(`${DRIVE}/files/${encodeURIComponent(photo.driveId)}?fields=id,name,parents,ownedByMe,trashed,mimeType,size,sha256Checksum,appProperties`);
  const expected = metadata(plan, photo, subject);
  if (file.id !== photo.driveId || !file.ownedByMe || file.trashed || !file.parents?.includes(plan.folderId) ||
      file.mimeType !== photo.mime || Number(file.size) !== photo.size || file.sha256Checksum !== photo.sha256 ||
      Object.entries(expected.appProperties).some(([key, value]) => file.appProperties?.[key] !== value)) throw new AppError('receipt_mismatch', 409);
}
export async function uploadReceipt(google, plan, photoId, bytes, subject) {
  const photo = plan.photos.find(photo => photo.id === photoId);
  if (!photo || bytes.byteLength !== photo.size || await sha256(bytes) !== photo.sha256 ||
      new Uint8Array(bytes)[0] !== 0xff || new Uint8Array(bytes)[1] !== 0xd8) throw new AppError('receipt_mismatch', 400);
  const boundary = `receipt_${crypto.randomUUID()}`;
  const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, JSON.stringify(metadata(plan, photo, subject)),
    `\r\n--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`, bytes, `\r\n--${boundary}--\r\n`]);
  try {
    const result = await google.request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
    });
    if (result.id !== photo.driveId) throw new AppError('receipt_mismatch', 409);
  } catch (error) {
    // An upload can succeed even when its acknowledgement is lost. Never allocate a replacement ID.
    try { await verifyReceipt(google, plan, photo, subject); }
    catch (readError) { if (readError.googleStatus === 404) throw error; throw readError; }
  }
}
export async function commitSubmission(google, plan, subject) {
  for (const photo of plan.photos) await verifyReceipt(google, plan, photo, subject);
  return appendExpenseOnce(google, plan);
}
