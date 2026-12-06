export const DRIVE = 'https://www.googleapis.com/drive/v3';
export const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';

export class AppError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}

export class GoogleStorage {
  constructor(config, fetcher = (url, options) => fetch(url, options)) { this.config = config; this.fetcher = fetcher; }

  async refresh() {
    const response = await this.fetcher('https://oauth2.googleapis.com/token', {
      method: 'POST', signal: AbortSignal.timeout(30_000),
      body: new URLSearchParams({ client_id: this.config.clientId, client_secret: this.config.clientSecret,
        refresh_token: this.config.refreshToken, grant_type: 'refresh_token' }),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new AppError(result.error === 'invalid_grant' ? 'owner_reconnect_required' : 'storage_unavailable', 503);
    }
    const result = await response.json();
    if (!result.access_token) throw new AppError('storage_unavailable', 503);
    this.token = result.access_token;
  }

  async request(url, options = {}) {
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${this.token}`);
    const response = await this.fetcher(url, { ...options, headers, signal: AbortSignal.timeout(30_000) });
    if (!response.ok) { const error = new AppError('storage_unavailable', 502); error.googleStatus = response.status; throw error; }
    return response.status === 204 ? {} : response.json();
  }

  json(url, method, body) {
    return this.request(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  async authorize(identity) {
    await this.refresh();
    let pageToken;
    let admitted = false;
    do {
      const query = new URLSearchParams({ pageSize: '100', fields: 'nextPageToken,permissions(type,emailAddress,role,deleted,view,expirationTime,permissionDetails(inherited))' });
      if (pageToken) query.set('pageToken', pageToken);
      const result = await this.request(`${DRIVE}/files/${encodeURIComponent(this.config.folderId)}/permissions?${query}`);
      admitted ||= result.permissions?.some(p => p.type === 'user' && !p.deleted && !p.view &&
        (!p.expirationTime || Date.parse(p.expirationTime) > Date.now()) &&
        p.emailAddress?.toLowerCase() === identity.email.toLowerCase() &&
        ['reader', 'writer', 'owner'].includes(p.role) &&
        (p.role === 'owner' || p.permissionDetails?.some(detail => detail.inherited === false)));
      pageToken = result.nextPageToken;
    } while (pageToken);
    if (!admitted) throw new AppError('membership_required', 403);
    const file = await this.request(`${DRIVE}/files/${encodeURIComponent(this.config.spreadsheetId)}?fields=parents,ownedByMe,trashed`);
    if (!file.ownedByMe || file.trashed || !file.parents?.includes(this.config.folderId)) throw new AppError('storage_configuration_invalid', 503);
  }

  async choices() {
    const query = new URLSearchParams();
    query.append('ranges', 'Objects!A2:D'); query.append('ranges', 'Budgets!A2:D');
    const result = await this.request(`${SHEETS}/${this.config.spreadsheetId}/values:batchGet?${query}`);
    const choices = values => (values || []).filter(row => row[0] && row[1] && row[2]).map(([id, en, fr, active]) => ({ id, en, fr, active: active === true || String(active).toLowerCase() === 'true' }));
    return { objects: choices(result.valueRanges?.[0]?.values), budgets: choices(result.valueRanges?.[1]?.values) };
  }

  async expenses() {
    const result = await this.request(`${SHEETS}/${this.config.spreadsheetId}/values/Expenses!A2:M?valueRenderOption=UNFORMATTED_VALUE`);
    return (result.values || []).filter(row => row[0]).map(row => ({ id: row[0], submitter: row[1], amount: row[2], currency: row[3],
      receipts: String(row[4] || '').split(','), date: row[5], submittedAt: row[6], object: row[10], budget: row[11], reimbursement: row[12] === true }));
  }
}
