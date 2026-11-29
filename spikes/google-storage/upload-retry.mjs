import { DRIVE, syntheticReceiptBytes } from './google.mjs';

export async function reservePhotoId(google) {
  const { ids } = await google.request(`${DRIVE}/files/generateIds?count=1&space=drive`);
  if (!ids?.[0]) throw new Error('Google Drive returned no reserved photo ID.');
  return ids[0];
}

export async function uploadReceiptOnce(google, { folderId, photoId, expenseId }) {
  const name = `synthetic-receipt-${expenseId}.png`;
  try {
    const file = await google.uploadFixture(folderId, { fileId: photoId, name });
    if (file.id !== photoId) throw new Error('Drive returned an unexpected photo ID.');
    return 'uploaded';
  } catch (writeError) {
    try {
      await verifyUploadedReceipt(google, { folderId, photoId, expenseId });
    } catch (readError) {
      if (readError.status === 404) throw writeError;
      throw readError;
    }
    return 'already uploaded';
  }
}

export async function verifyUploadedReceipt(google, { folderId, photoId, expenseId }) {
  const id = encodeURIComponent(photoId);
  const file = await google.request(`${DRIVE}/files/${id}?fields=id,name,parents,trashed,mimeType,sha256Checksum`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', syntheticReceiptBytes()));
  const checksum = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
  if (file.id !== photoId || file.name !== `synthetic-receipt-${expenseId}.png` ||
      file.trashed || !file.parents?.includes(folderId) || file.mimeType !== 'image/png' ||
      file.sha256Checksum !== checksum) {
    throw new Error('The reserved Drive ID contains a different receipt.');
  }
}
