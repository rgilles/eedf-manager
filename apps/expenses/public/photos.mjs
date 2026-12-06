import { MAX_PHOTO_BYTES } from './expense.mjs';

export async function compressPhoto(file) {
  if (!file.type.startsWith('image/') || file.size > 30_000_000) throw new Error('invalid_image');
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error('invalid_image'); }
  try {
    let edge = 2400;
    for (let attempt = 0; attempt < 4; attempt++) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .86));
      if (blob && blob.size <= MAX_PHOTO_BYTES) return { id: crypto.randomUUID(), blob, name: file.name };
      edge = Math.floor(edge * .8);
    }
    throw new Error('invalid_image');
  } finally { bitmap.close(); }
}
