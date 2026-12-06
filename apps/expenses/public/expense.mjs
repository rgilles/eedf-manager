export const MAX_PHOTOS = 10;
export const MAX_PHOTO_BYTES = 2_000_000;
export function localDate(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
export function newDraft(subject) {
  return { id: crypto.randomUUID(), subject, amount: '', currency: 'EUR', date: localDate(), object: '', budget: '', reimbursement: false, photos: [], updatedAt: Date.now() };
}
export function validateExpense(draft, choices, today = localDate()) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(draft.amount)) || !Number.isFinite(Number(draft.amount)) || Number(draft.amount) <= 0 || Number(draft.amount) > 1e9) throw new Error('invalid_amount');
  if (!/^[A-Z]{3}$/.test(draft.currency) || !Intl.supportedValuesOf('currency').includes(draft.currency)) throw new Error('invalid_currency');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date) || !Number.isFinite(Date.parse(draft.date)) || new Date(draft.date).toISOString().slice(0, 10) !== draft.date || draft.date > today) throw new Error('invalid_date');
  if (typeof draft.reimbursement !== 'boolean') throw new Error('invalid_expense');
  if (!choices.objects.some(choice => choice.id === draft.object && choice.active) || !choices.budgets.some(choice => choice.id === draft.budget && choice.active)) throw new Error('invalid_choice');
  if (!Array.isArray(draft.photos) || draft.photos.length < 1 || draft.photos.length > MAX_PHOTOS || new Set(draft.photos.map(photo => photo.id)).size !== draft.photos.length) throw new Error('invalid_photos');
  return draft;
}
