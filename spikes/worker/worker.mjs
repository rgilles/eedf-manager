import { createRemoteJWKSet, jwtVerify } from 'jose';
import { GoogleProbe, hasMembership, memberPermission } from '../google-storage/google.mjs';
import { verifySyntheticRow, verifySyntheticSpreadsheet } from '../google-storage/probe-context.mjs';
import { appendExpenseOnce } from '../google-storage/retry.mjs';
import { uploadReceiptOnce } from '../google-storage/upload-retry.mjs';
import { signInPage } from './page.mjs';

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function verifyGoogleCredential(token, audience, nonce, keys = googleKeys) {
  const { payload } = await jwtVerify(token, keys, {
    audience, issuer: ['https://accounts.google.com', 'accounts.google.com'],
    algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'nonce', 'sub'],
  });
  if (payload.nonce !== nonce) throw new Error('Sign-in challenge did not match.');
  return payload;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const secure = url.protocol === 'https:';
    const cookieName = secure ? '__Host-eedf-probe-nonce' : 'eedf-probe-nonce';
    if (url.pathname !== '/' && url.pathname !== '/api/submit') return json({ error: 'Not found.' }, 404);

    let config;
    try {
      config = JSON.parse(env.PROBE_CONFIG);
      if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(config.clientId) ||
          !config.clientSecret || !config.refreshToken || !config.ownerEmail ||
          !/^[^@\s]+@gmail\.com$/i.test(config.testMemberEmail) || !config.submission) {
        throw new Error('Missing configuration');
      }
    } catch {
      return json({ error: 'The Worker probe configuration is missing or invalid.' }, 503);
    }

    if (url.pathname === '/' && request.method === 'GET') {
      const nonce = crypto.randomUUID();
      const cookie = `${cookieName}=${nonce}; Path=/; Max-Age=3600; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
      return signInPage(config.clientId, nonce, cookie);
    }
    if (url.pathname !== '/api/submit' || request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    if (request.headers.get('Origin') !== url.origin) return json({ error: 'Request origin does not match.' }, 403);

    const authorization = request.headers.get('Authorization') ?? '';
    const cookie = request.headers.get('Cookie')?.split('; ').find(part => part.startsWith(`${cookieName}=`));
    const nonce = cookie?.slice(cookieName.length + 1);
    if (!authorization.startsWith('Bearer ') || authorization.length > 8192 || !nonce) {
      return json({ error: 'Sign in with Google to submit.' }, 401);
    }
    let identity;
    try {
      identity = await verifyGoogleCredential(authorization.slice(7), config.clientId, nonce);
    } catch {
      return json({ error: 'Google sign-in could not be verified. Reload and sign in again.' }, 401);
    }
    if (identity.email_verified !== true || identity.email?.toLowerCase() !== config.testMemberEmail.toLowerCase()) {
      return json({ error: 'Use the Gmail account designated for this test.' }, 403);
    }

    const submission = config.submission;
    let googleRequests = 0;
    const google = new GoogleProbe(config, (url, options) => {
      googleRequests++;
      return fetch(url, options);
    });
    try {
      await google.refresh();
      await google.verifyOwner(config.ownerEmail);
      const permissions = await google.permissions(submission.folderId);
      if (!hasMembership(identity, permissions) || memberPermission(identity.email, permissions)?.role !== 'reader') {
        return json({ error: 'The test account needs a direct Viewer share on the probe folder.' }, 403);
      }

      const sheet = await verifySyntheticSpreadsheet(google, submission);
      if (sheet.sheetId !== submission.sheetId) throw new Error('The synthetic probe tab has changed.');
      const row = submission.row.slice();
      row[1] = identity.email.toLowerCase();
      const photo = await uploadReceiptOnce(google, submission);
      const result = await appendExpenseOnce(google, { ...submission, row });
      await verifySyntheticRow(google, submission.spreadsheetId, sheet.title, row);
      return json({ photo, row: result, googleRequests });
    } catch (error) {
      if (error.code === 'owner_reconnect_required') {
        return json({
          code: 'owner_reconnect_required',
          error: 'The association owner must reconnect Google Drive before expenses can be submitted. Please contact the owner.',
        }, 503);
      }
      const detail = Number.isInteger(error.status) ? ` Google API status ${error.status}.` : '';
      return json({ error: `The synthetic submission could not be verified.${detail} Retry the same test expense.` }, 502);
    }
  },
};
