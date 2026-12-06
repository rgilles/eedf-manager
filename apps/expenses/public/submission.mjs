export async function submitDraft(draft, save, api) {
  if (!draft.ticket) {
    const photos = [];
    for (const photo of draft.photos) {
      const bytes = await photo.blob.arrayBuffer();
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      photos.push({ id: photo.id, size: bytes.byteLength, mime: photo.blob.type,
        sha256: Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('') });
    }
    const result = await api('/api/submissions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...draft, photos, timezoneOffset: new Date().getTimezoneOffset() }) });
    draft.ticket = result.ticket;
    // Do not upload anything until the immutable retry description is durable.
    draft = await save(draft);
  }
  for (const photo of draft.photos) {
    await api(`/api/receipts/${photo.id}`, { method: 'POST', headers: { 'X-Submission': draft.ticket, 'Content-Type': photo.blob.type }, body: photo.blob });
  }
  return api('/api/submissions/commit', { method: 'POST', headers: { 'X-Submission': draft.ticket } });
}
