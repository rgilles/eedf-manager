import { GoogleStorage, AppError } from './google.mjs';
import { cookies, cookieName, cookie, googleIdentity, member, sign, verify } from './auth.mjs';
import { prepareSubmission, uploadReceipt, commitSubmission } from './submissions.mjs';
import { MAX_PHOTO_BYTES } from '../public/expense.mjs';

const json = (value, status = 200, headers = {}) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
async function boundedBody(request, limit) {
  if (Number(request.headers.get('Content-Length')) > limit) throw new AppError('request_too_large', 413);
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = []; let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new AppError('request_too_large', 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
function configuration(env) {
  try {
    const config = JSON.parse(env.APP_CONFIG);
    if (!config.clientId || !config.clientSecret || !config.refreshToken || !config.folderId || !config.spreadsheetId || !Number.isInteger(config.sheetId) || !env.SESSION_KEY) throw new Error();
    return config;
  } catch { throw new AppError('configuration_required', 503); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      const config = configuration(env);
      if (!['GET', 'POST'].includes(request.method)) throw new AppError('method_not_allowed', 405);
      if (request.method === 'POST' && request.headers.get('Origin') !== url.origin) throw new AppError('invalid_origin', 403);
      if (url.pathname === '/api/auth/challenge' && request.method === 'GET') {
        const nonce = crypto.randomUUID();
        return json({ nonce, clientId: config.clientId }, 200, { 'Set-Cookie': cookie(url, 'nonce', nonce, 3600) });
      }
      if (url.pathname === '/api/auth/session' && request.method === 'POST') {
        const authorization = request.headers.get('Authorization') || '';
        if (!authorization.startsWith('Bearer ')) throw new AppError('sign_in_required', 401);
        const identity = await googleIdentity(authorization.slice(7), cookies(request)[cookieName(url, 'nonce')], config.clientId);
        const expires = Math.min(identity.exp, Math.floor(Date.now() / 1000) + 3600);
        const value = await sign({ email: identity.email, email_verified: true }, 'session', config, url.origin, env.SESSION_KEY, identity.sub, expires);
        return json({ signedIn: true }, 200, { 'Set-Cookie': cookie(url, 'session', value, expires - Math.floor(Date.now() / 1000)) });
      }
      if (url.pathname === '/api/auth/logout' && request.method === 'POST') return json({ signedIn: false }, 200, { 'Set-Cookie': cookie(url, 'session', '', 0) });
      const identity = await member(request, config, env.SESSION_KEY);
      const google = new GoogleStorage(config);
      await google.authorize(identity);
      if (url.pathname === '/api/context' && request.method === 'GET') return json({ member: { sub: identity.sub, email: identity.email }, choices: await google.choices() });
      if (url.pathname === '/api/expenses' && request.method === 'GET') return json({ expenses: await google.expenses() });
      if (url.pathname === '/api/submissions' && request.method === 'POST') {
        let input; try { input = JSON.parse(new TextDecoder().decode(await boundedBody(request, 20000))); }
        catch (error) { if (error instanceof AppError) throw error; throw new AppError('invalid_expense'); }
        const plan = await prepareSubmission(google, identity, input);
        // This is an immutable submission description, never an authorization credential.
        // Every use requires a fresh member session and current folder membership.
        const ticket = await sign({ plan }, 'submission', config, url.origin, env.SESSION_KEY, identity.sub);
        return json({ ticket });
      }
      if (request.method === 'POST' && (url.pathname === '/api/submissions/commit' || /^\/api\/receipts\/[a-f0-9-]{36}$/.test(url.pathname))) {
        const signed = await verify(request.headers.get('X-Submission'), 'submission', config, url.origin, env.SESSION_KEY);
        const plan = signed.plan;
        if (signed.sub !== identity.sub || plan.folderId !== config.folderId || plan.spreadsheetId !== config.spreadsheetId || plan.sheetId !== config.sheetId) throw new AppError('invalid_submission', 403);
        if (url.pathname === '/api/submissions/commit') {
          await commitSubmission(google, plan, identity.sub);
          return json({ id: plan.expenseId, submittedAt: plan.row[6] });
        }
        const bytes = await boundedBody(request, MAX_PHOTO_BYTES);
        await uploadReceipt(google, plan, url.pathname.split('/').at(-1), bytes, identity.sub);
        return json({ uploaded: true });
      }
      throw new AppError('not_found', 404);
    } catch (error) {
      return json({ error: error instanceof AppError ? error.code : 'storage_unavailable' }, error instanceof AppError ? error.status : 502);
    }
  },
};
