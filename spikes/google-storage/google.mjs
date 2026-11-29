// Diagnostic integration code, not a production submission backend.
export const DRIVE = 'https://www.googleapis.com/drive/v3';
export const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';

export const columns = [
  'expense_id', 'submitter', 'amount', 'currency', 'receipt_photo_ids',
  'expense_date', 'submitted_at', 'expense_year', 'expense_month',
  'expense_day', 'object', 'budget_type', 'reimbursement_required',
];

export function syntheticExpenseRow(photoId, expenseId = `probe-${crypto.randomUUID()}`) {
  return [expenseId, 'synthetic@example.invalid', 12.5, 'EUR', photoId,
    '2026-01-15', new Date().toISOString(), 2026, 1, 15, 'Achats alimentaires', 'Weekend', false];
}

export function syntheticReceiptBytes() {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';
  return Uint8Array.from(atob(png), c => c.charCodeAt(0));
}

export class GoogleProbe {
  constructor(credentials, fetcher = fetch) {
    this.credentials = credentials;
    this.fetcher = fetcher;
  }

  async refresh() {
    this.token = undefined;
    const response = await this.fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: this.credentials.clientId,
        client_secret: this.credentials.clientSecret,
        refresh_token: this.credentials.refreshToken,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      const error = new Error(`Owner authorization failed (${response.status}); reconnect the association account.`);
      error.status = response.status;
      error.code = result?.error === 'invalid_grant' ? 'owner_reconnect_required' : 'owner_authorization_failed';
      throw error;
    }
    let result;
    try { result = await response.json(); }
    catch { throw new Error('Google returned an invalid token response.'); }
    if (!result.access_token) throw new Error('Google returned no owner access token.');
    // This deliberately refreshes each run so a stale cached access token cannot
    // make the live probe appear to validate refresh-token access.
    this.token = result.access_token;
  }

  async request(url, options = {}) {
    if (!this.token) throw new Error('Refresh owner authorization first.');
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${this.token}`);
    const response = await this.fetcher(url, {
      ...options, headers, signal: AbortSignal.timeout(30_000),
    });
    // Never include Google error bodies, credentials, or authenticated URLs in logs.
    if (!response.ok) {
      const error = new Error(`Google API request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    try { return await response.json(); }
    catch { throw new Error('Google returned an invalid API response. No write was retried.'); }
  }

  json(url, method, value) {
    return this.request(url, {
      method, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    });
  }

  async verifyOwner(expectedEmail) {
    const { user } = await this.request(`${DRIVE}/about?fields=user(emailAddress)`);
    if (user?.emailAddress?.toLowerCase() !== expectedEmail.toLowerCase()) {
      throw new Error('Google authorized a different account. Sign in as the association owner and try again.');
    }
  }

  async permissions(folderId) {
    const all = [];
    let pageToken;
    do {
      const query = new URLSearchParams({
        fields: 'nextPageToken,permissions(id,type,emailAddress,role,deleted,view,expirationTime,permissionDetails(inherited))',
        pageSize: '100',
      });
      if (pageToken) query.set('pageToken', pageToken);
      const result = await this.request(`${DRIVE}/files/${encodeURIComponent(folderId)}/permissions?${query}`);
      all.push(...(result.permissions ?? []));
      pageToken = result.nextPageToken;
    } while (pageToken);
    return all;
  }

  async createArtifacts(parentFolderId) {
    const folder = await this.json(`${DRIVE}/files?fields=id`, 'POST', {
      name: `EEDF technical probe ${new Date().toISOString()}`,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentFolderId ? { parents: [parentFolderId] } : {}),
    });
    // Child IDs are returned to the caller as soon as possible for recovery.
    const state = { folderId: folder.id };
    try {
      const sheet = await this.json(`${DRIVE}/files?fields=id`, 'POST', {
        name: 'Technical probe — not real expenses',
        mimeType: 'application/vnd.google-apps.spreadsheet', parents: [folder.id],
      });
      state.spreadsheetId = sheet.id;
      const metadata = await this.request(`${SHEETS}/${sheet.id}?fields=sheets.properties.title`);
      state.sheetTitle = metadata.sheets[0].properties.title;
      const range = `'${state.sheetTitle.replaceAll("'", "''")}'!A1:M1`;
      await this.json(`${SHEETS}/${sheet.id}/values/${encodeURIComponent(range)}?valueInputOption=RAW`, 'PUT', {
        values: [columns],
      });
      return state;
    } catch (error) {
      // The live runner saves partial IDs without exposing credentials.
      error.artifacts = state;
      throw error;
    }
  }

  async uploadFixture(folderId, { fileId, name = 'synthetic-receipt.png' } = {}) {
    const boundary = `probe_${crypto.randomUUID()}`;
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify({ id: fileId, name, parents: [folderId] }),
      `\r\n--${boundary}\r\nContent-Type: image/png\r\n\r\n`,
      syntheticReceiptBytes(), `\r\n--${boundary}--\r\n`,
    ]);
    return this.request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
    });
  }

  appendFixture(state, photoId) {
    const range = `'${state.sheetTitle.replaceAll("'", "''")}'!A:M`;
    return this.json(`${SHEETS}/${state.spreadsheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, 'POST', {
      values: [syntheticExpenseRow(photoId)],
    });
  }
}

export function memberPermission(email, permissions, now = Date.now()) {
  return permissions.find(p => p.type === 'user' && !p.deleted && !p.view &&
    (!p.expirationTime || Date.parse(p.expirationTime) > now) &&
    p.emailAddress?.toLowerCase() === email.toLowerCase());
}

export function isDirectGrant(permission) {
  return permission?.role === 'owner' ||
    permission?.permissionDetails?.some(detail => detail.inherited === false) === true;
}

// Call only with identity claims from a verified Google ID token.
export function hasMembership(verifiedIdentity, permissions, now = Date.now()) {
  if (verifiedIdentity.email_verified !== true || !verifiedIdentity.sub ||
      !/^[^@\s]+@gmail\.com$/i.test(verifiedIdentity.email ?? '')) return false;
  const permission = memberPermission(verifiedIdentity.email, permissions, now);
  return ['reader', 'writer', 'owner'].includes(permission?.role) && isDirectGrant(permission);
}
