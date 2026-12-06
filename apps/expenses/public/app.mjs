import { language, t, setLanguage } from './i18n.mjs';
import { drafts } from './drafts.mjs';
import { newDraft, localDate, validateExpense, MAX_PHOTOS } from './expense.mjs';
import { compressPhoto } from './photos.mjs';
import { submitDraft } from './submission.mjs';

const $ = selector => document.querySelector(selector);
let identity, choices = { objects: [], budgets: [] }, current, expenses = [], busy = false, onlineSession = false;
let saveQueue = Promise.resolve();
let unsaved = false;
let photoUrls = [];
let statusKey = '';
function notice(key, error = false) { statusKey = key; $('#notice').textContent = key ? t(key) : ''; $('#notice').classList.toggle('error', error); }
function remember(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} }
function remembered(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function fail(error) {
  if (error.message === 'expense_already_submitted') { current = undefined; renderEditor(); }
  notice(error.message || 'error', true);
}
async function api(path, options = {}) {
  let response;
  try { response = await fetch(path, options); } catch { throw new Error('network_error'); }
  const result = await response.json().catch(() => ({ error: 'storage_unavailable' }));
  if (!response.ok) {
    if (response.status === 401) { onlineSession = false; $('#login').hidden = false; await prepareLogin(); }
    throw new Error(result.error || 'storage_unavailable');
  }
  return result;
}
function theme(value) {
  if (value === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = value;
  remember('eedf-theme', value);
}
function translate() {
  document.documentElement.lang = language;
  document.title = `EEDF · ${t('title')}`;
  document.querySelectorAll('[data-text]').forEach(element => { element.textContent = t(element.dataset.text); });
  $('#language').value = language;
  $('#connection').textContent = t(navigator.onLine ? 'online' : 'offline');
  if (statusKey) $('#notice').textContent = t(statusKey);
  if (current) renderEditor();
  if (identity) renderDrafts().catch(fail);
  renderExpenses();
}
async function persist() {
  if (!current) return;
  const snapshot = structuredClone(current);
  snapshot.updatedAt = Date.now();
  unsaved = true;
  // A failed write must not poison subsequent save attempts.
  const write = saveQueue.catch(() => {}).then(() => drafts.save(snapshot));
  saveQueue = write;
  const saved = await write;
  if (write === saveQueue) unsaved = false;
  if (saved.ticket && current?.id === saved.id && current?.subject === saved.subject) {
    const becamePending = !current.ticket;
    current = saved;
    if (becamePending) renderEditor();
  }
  return saved;
}
function readForm() {
  if (!current || current.ticket) return;
  current.amount = $('#amount').value.replace(',', '.');
  current.currency = $('#currency').value.toUpperCase();
  current.date = $('#date').value; current.object = $('#object').value; current.budget = $('#budget').value;
  current.reimbursement = $('#reimbursement').checked;
}
function optionList(element, values, selected) {
  element.replaceChildren(new Option(t('choose'), ''));
  for (const value of values.filter(value => value.active || value.id === selected)) element.add(new Option(value[language], value.id));
  element.value = selected;
}
function renderEditor() {
  $('#new').disabled = busy;
  $('#logout').disabled = busy;
  $('#editor').hidden = !current;
  if (!current) return;
  $('#expense-id').textContent = current.id;
  for (const key of ['amount', 'currency', 'date']) $(`#${key}`).value = current[key];
  $('#date').max = localDate();
  optionList($('#object'), choices.objects, current.object); optionList($('#budget'), choices.budgets, current.budget);
  $('#reimbursement').checked = current.reimbursement;
  $('#fields').disabled = busy || !!current.ticket;
  $('#pending').hidden = !current.ticket;
  $('#submit').textContent = t(current.ticket ? 'retry' : 'submit');
  $('#submit').disabled = busy || !navigator.onLine;
  $('#save').disabled = busy;
  $('#delete').disabled = busy || !!current.ticket;
  $('#new').disabled = busy;
  $('#logout').disabled = busy;
  $('#photo-count').textContent = `${current.photos.length} / 10`;
  photoUrls.forEach(url => URL.revokeObjectURL(url)); photoUrls = [];
  $('#photos').replaceChildren();
  current.photos.forEach((photo, index) => {
    const figure = document.createElement('figure'); figure.className = 'photo';
    const url = URL.createObjectURL(photo.blob); photoUrls.push(url);
    const preview = document.createElement('button'); preview.type = 'button'; preview.className = 'quiet'; preview.setAttribute('aria-label', `${t('preview')} ${index + 1}`);
    const image = document.createElement('img'); image.src = url; image.alt = `${t('receipts')} ${index + 1}`; preview.append(image);
    preview.addEventListener('click', () => { $('#full-photo').src = url; $('#photo-dialog').showModal(); });
    const caption = document.createElement('figcaption'); caption.className = 'photo-controls';
    for (const [key, change, disabled] of [
      ['earlier', () => { [current.photos[index - 1], current.photos[index]] = [current.photos[index], current.photos[index - 1]]; }, index === 0],
      ['later', () => { [current.photos[index], current.photos[index + 1]] = [current.photos[index + 1], current.photos[index]]; }, index === current.photos.length - 1],
      ['remove', () => current.photos.splice(index, 1), false],
    ]) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'quiet'; button.textContent = t(key); button.disabled = disabled || busy || !!current.ticket;
      button.addEventListener('click', async () => { change(); renderEditor(); try { await persist(); notice('saved'); } catch (error) { fail(error); } }); caption.append(button);
    }
    figure.append(preview, caption); $('#photos').append(figure);
  });
}
async function renderDrafts() {
  const subject = identity?.sub;
  if (!subject) return;
  const saved = await drafts.list(subject);
  if (identity?.sub !== subject) return;
  $('#draft-list').replaceChildren();
  if (!saved.length) { const empty = document.createElement('p'); empty.className = 'hint'; empty.textContent = t('emptyDrafts'); $('#draft-list').append(empty); }
  for (const draft of saved) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'draft-button'; button.disabled = busy;
    button.setAttribute('aria-current', String(draft.id === current?.id));
    button.textContent = `${draft.date} · ${draft.amount || '—'} ${draft.currency}`;
    const meta = document.createElement('small'); meta.textContent = `${draft.photos.length} / 10 · ${draft.id.slice(0, 8)}`; button.append(meta);
    button.addEventListener('click', async () => { try { readForm(); await persist(); current = await drafts.get(subject, draft.id); renderEditor(); await renderDrafts(); } catch (error) { fail(error); } });
    $('#draft-list').append(button);
  }
}
function renderExpenses() {
  const visible = expenses.filter(expense => $('#filter').value === 'all' || expense.submitter?.toLowerCase() === identity?.email.toLowerCase());
  $('#expenses').replaceChildren();
  if (!visible.length) { const empty = document.createElement('p'); empty.className = 'hint'; empty.textContent = t('emptyExpenses'); $('#expenses').append(empty); }
  for (const expense of visible.slice().reverse()) {
    const row = document.createElement('article'); row.className = 'expense-row';
    const detail = document.createElement('div'); const title = document.createElement('p'); title.textContent = expense.object;
    const meta = document.createElement('small'); meta.textContent = `${expense.date} · ${expense.budget} · ${expense.submitter}`;
    const links = document.createElement('div');
    expense.receipts.forEach((id, index) => { if (!/^[\w-]+$/.test(id)) return; const link = document.createElement('a'); link.href = `https://drive.google.com/file/d/${id}/view`; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = `${t('receipts')} ${index + 1} `; links.append(link); });
    detail.append(title, meta, links);
    const amount = document.createElement('div'); amount.className = 'expense-total';
    amount.textContent = `${expense.amount} ${expense.currency}`;
    if (expense.reimbursement) { const label = document.createElement('small'); label.textContent = t('reimbursement'); amount.append(label); }
    row.append(detail, amount); $('#expenses').append(row);
  }
}
async function refreshExpenses() {
  if (!navigator.onLine || !onlineSession) return;
  expenses = (await api('/api/expenses')).expenses; renderExpenses();
}
async function openWorkspace(member, availableChoices, authenticated) {
  if (identity?.sub !== member.sub) $('#filter').value = 'mine';
  identity = member; choices = availableChoices; onlineSession = authenticated; expenses = []; current = undefined;
  $('#login').hidden = authenticated || !navigator.onLine; $('#workspace').hidden = false;
  $('#account').textContent = `${authenticated ? '' : t('offlineAccount') + ' · '}${member.email}`;
  remember('eedf-last-account', { member, choices });
  const saved = await drafts.list(member.sub); current = saved[0];
  renderEditor(); await renderDrafts(); renderExpenses();
  if (authenticated) await refreshExpenses();
  else notice(navigator.onLine ? 'sign_in_required' : 'offline');
}
async function loadContext() {
  const result = await api('/api/context');
  await openWorkspace(result.member, result.choices, true);
}
let loginPromise;
async function prepareLogin() {
  if (!navigator.onLine) return;
  if (loginPromise) return loginPromise;
  loginPromise = (async () => {
    const response = await fetch('/api/auth/challenge'); const challenge = await response.json();
    if (!response.ok) throw new Error(challenge.error);
    if (!window.google?.accounts?.id) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script'); script.src = 'https://accounts.google.com/gsi/client'; script.async = true;
        script.onload = resolve; script.onerror = () => { script.remove(); reject(new Error('network_error')); }; document.head.append(script);
      });
    }
    google.accounts.id.initialize({ client_id: challenge.clientId, nonce: challenge.nonce, auto_select: false,
      callback: async ({ credential }) => {
        try {
          readForm(); await persist();
          // Clear the visible account before loading a different verified identity.
          identity = undefined; current = undefined; expenses = []; $('#workspace').hidden = true;
          const response = await fetch('/api/auth/session', { method: 'POST', headers: { Authorization: `Bearer ${credential}` } });
          const result = await response.json();
          if (!response.ok) { await prepareLogin(); throw new Error(result.error); }
          await loadContext(); notice('');
        } catch (error) { fail(error); }
      },
    });
    $('#google-button').replaceChildren(); google.accounts.id.renderButton($('#google-button'), { theme: 'outline', size: 'large', locale: language });
  })();
  try { await loginPromise; } finally { loginPromise = undefined; }
}
async function addPhotos(event) {
  if (!current || current.ticket || busy) return;
  const files = [...event.target.files]; event.target.value = '';
  if (current.photos.length + files.length > MAX_PHOTOS) { notice('invalid_photos', true); return; }
  readForm(); busy = true; renderEditor();
  try {
    for (const file of files) current.photos.push(await compressPhoto(file));
    await persist(); notice('saved'); await renderDrafts();
  } catch (error) { fail(error); }
  finally { busy = false; renderEditor(); await renderDrafts(); }
}
$('#gallery').addEventListener('change', addPhotos); $('#camera').addEventListener('change', addPhotos);
$('#expense-form').addEventListener('input', async event => {
  if (event.target.type === 'file' || busy) return;
  if (event.target.id === 'currency') event.target.value = event.target.value.toUpperCase();
  readForm(); notice('saving'); try { await persist(); notice('saved'); await renderDrafts(); } catch (error) { fail(error); }
});
$('#save').addEventListener('click', async () => { readForm(); try { await persist(); notice('saved'); await renderDrafts(); } catch (error) { fail(error); } });
$('#new').addEventListener('click', async () => {
  try { readForm(); await persist(); current = newDraft(identity.sub); await persist(); renderEditor(); await renderDrafts(); notice('saved'); } catch (error) { fail(error); }
});
$('#delete').addEventListener('click', async () => {
  if (!current || current.ticket || !confirm(t('confirmDelete'))) return;
  try { await saveQueue.catch(() => {}); await drafts.delete(identity.sub, current.id); current = undefined; renderEditor(); await renderDrafts(); notice(''); } catch (error) { fail(error); }
});
$('#expense-form').addEventListener('submit', async event => {
  event.preventDefault(); if (busy || !current) return;
  readForm();
  try {
    if (!navigator.onLine) throw new Error('offline');
    if (!onlineSession) { await prepareLogin(); $('#login').hidden = false; throw new Error('sign_in_required'); }
    if (!current.ticket) validateExpense(current, choices);
    busy = true; renderEditor(); await renderDrafts(); notice('submitting');
    await persist();
    const run = () => submitDraft(current, async () => persist(), api);
    if (navigator.locks) await navigator.locks.request(`expense-${current.subject}-${current.id}`, async () => {
      const stored = await drafts.get(current.subject, current.id);
      if (stored?.completed) throw new Error('expense_already_submitted');
      if (stored?.ticket) current = stored;
      return run();
    });
    else await run();
    await drafts.complete(identity.sub, current.id);
    current = undefined; notice('submitted'); await refreshExpenses();
  } catch (error) { fail(error); }
  finally { busy = false; renderEditor(); await renderDrafts(); }
});
$('#logout').addEventListener('click', async () => {
  try {
    readForm(); await persist();
    // Sign-out is online: an HttpOnly cookie cannot be removed safely by browser JavaScript.
    await api('/api/auth/logout', { method: 'POST' });
    window.google?.accounts?.id?.disableAutoSelect();
    identity = undefined; current = undefined; expenses = []; onlineSession = false;
    remember('eedf-last-account', null); $('#workspace').hidden = true; $('#login').hidden = false;
    $('#draft-list').replaceChildren(); $('#photos').replaceChildren(); notice(''); await prepareLogin();
  } catch (error) { fail(error); }
});
$('#refresh').addEventListener('click', () => refreshExpenses().catch(fail)); $('#filter').addEventListener('change', renderExpenses);
$('#language').addEventListener('change', () => { readForm(); setLanguage($('#language').value); translate(); });
$('#theme').addEventListener('change', () => theme($('#theme').value));
$('#close-photo').addEventListener('click', () => $('#photo-dialog').close());
window.addEventListener('online', () => { translate(); (async () => { readForm(); await persist(); await loadContext(); })().catch(fail); });
window.addEventListener('offline', () => { translate(); notice('offline'); });
window.addEventListener('beforeunload', event => { if (busy || unsaved) { event.preventDefault(); event.returnValue = ''; } });
$('#theme').value = remembered('eedf-theme') || 'system'; theme($('#theme').value); translate();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
try {
  if (navigator.onLine) await loadContext();
  else { const saved = remembered('eedf-last-account'); if (saved) await openWorkspace(saved.member, saved.choices, false); else notice('offline'); }
} catch (error) {
  if (error.message === 'network_error') {
    const saved = remembered('eedf-last-account');
    if (saved) await openWorkspace(saved.member, saved.choices, false).catch(fail);
  }
  fail(error);
  if (error.message !== 'sign_in_required') prepareLogin().catch(fail);
}
