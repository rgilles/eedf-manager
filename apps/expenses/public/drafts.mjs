const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('eedf-expenses', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('drafts', { keyPath: ['subject', 'id'] });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(new Error('draft_storage_failed'));
  request.onblocked = () => reject(new Error('draft_storage_failed'));
});

async function operation(mode, action) {
  let db; try { db = await database; } catch { throw new Error('draft_storage_failed'); }
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('drafts', mode);
    let result;
    try { result = action(transaction.objectStore('drafts')); }
    catch { transaction.abort(); reject(new Error('draft_storage_failed')); return; }
    transaction.oncomplete = () => resolve(result?.result);
    transaction.onabort = transaction.onerror = () => reject(new Error('draft_storage_failed'));
  });
}
export const drafts = {
  async save(draft) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('drafts', 'readwrite');
      const store = transaction.objectStore('drafts');
      let saved;
      let failure;
      const request = store.get([draft.subject, draft.id]);
      request.onsuccess = () => {
        const existing = request.result;
        if (existing?.completed) { failure = 'expense_already_submitted'; transaction.abort(); return; }
        // This read and write share one transaction: a stale tab can never replace a frozen plan.
        saved = existing?.ticket ? existing : draft;
        store.put(saved);
      };
      transaction.oncomplete = () => resolve(saved);
      transaction.onabort = transaction.onerror = () => reject(new Error(failure || 'draft_storage_failed'));
    });
  },
  get(subject, id) { return operation('readonly', store => store.get([subject, id])); },
  async list(subject) {
    const all = await operation('readonly', store => store.getAll(IDBKeyRange.bound([subject, ''], [subject, '\uffff'])));
    return all.filter(draft => !draft.completed).sort((a, b) => b.updatedAt - a.updatedAt);
  },
  complete(subject, id) {
    // Retain only an acknowledgement, so stale tabs cannot resurrect a submitted UUID.
    return operation('readwrite', store => store.put({ subject, id, completed: true, photos: [], updatedAt: Date.now() }));
  },
  async delete(subject, id) {
    const db = await database;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('drafts', 'readwrite'); const store = transaction.objectStore('drafts');
      let pending = false;
      const request = store.get([subject, id]);
      request.onsuccess = () => {
        if (request.result?.ticket) { pending = true; transaction.abort(); return; }
        if (!request.result?.completed) store.delete([subject, id]);
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () => reject(new Error(pending ? 'submission_in_progress' : 'draft_storage_failed'));
    });
  },
};
