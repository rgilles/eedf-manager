import { createRemoteJWKSet, jwtVerify } from 'jose';
import { GoogleProbe, hasMembership, memberPermission } from '../google-storage/google.mjs';
import { verifySyntheticFile } from '../google-storage/probe-context.mjs';
import { appendExpenseOnce } from '../google-storage/retry.mjs';
import { uploadReceiptOnce } from '../google-storage/upload-retry.mjs';
import { signInPage } from './page.mjs';
import { createProbeSession, verifyProbeSession } from './session.mjs';

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

function cookieValue(request, name) {
  return request.headers.get('Cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(`${name}=`))?.slice(name.length + 1);
}

function isTestIdentity(identity, config) {
  return identity?.email_verified === true && typeof identity.email === 'string' &&
    identity.email.toLowerCase() === config.testMemberEmail.toLowerCase();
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
    const sessionCookieName = secure ? '__Host-eedf-probe-session' : 'eedf-probe-session';
    if (!['/', '/api/submit', '/api/session'].includes(url.pathname)) return json({ error: 'Not found.' }, 404);

    let config;
    try {
      config = JSON.parse(env.PROBE_CONFIG);
      if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(config.clientId) ||
          !config.clientSecret || !config.refreshToken || !config.ownerEmail ||
          !/^[^@\s]+@gmail\.com$/i.test(config.testMemberEmail) ||
          !Number.isInteger(config.submission?.sheetId) || config.submission.sheetId < 0 ||
          !/^[A-Za-z0-9_-]{43}$/.test(env.PROBE_SESSION_KEY)) {
        throw new Error('Missing configuration');
      }
    } catch {
      return json({ error: 'The Worker probe configuration is missing or invalid.' }, 503);
    }

    const sessionValue = cookieValue(request, sessionCookieName);
    if (url.pathname === '/' && request.method === 'GET') {
      let identity;
      if (sessionValue) {
        try {
          identity = await verifyProbeSession(sessionValue, env.PROBE_SESSION_KEY, url.origin, config.clientId);
        } catch {
          // Show Google sign-in again when the application session has expired.
        }
      }
      const nonce = crypto.randomUUID();
      const cookie = `${cookieName}=${nonce}; Path=/; Max-Age=3600; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
      return signInPage(config.clientId, nonce, cookie, isTestIdentity(identity, config));
    }
    if (url.pathname === '/' || request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    if (request.headers.get('Origin') !== url.origin) return json({ error: 'Request origin does not match.' }, 403);

    const authorization = request.headers.get('Authorization') ?? '';
    const nonce = cookieValue(request, cookieName);
    const signingIn = url.pathname === '/api/session';
    let identity;
    try {
      if (!signingIn && sessionValue) {
        identity = await verifyProbeSession(sessionValue, env.PROBE_SESSION_KEY, url.origin, config.clientId);
      } else {
        // Keep the original bearer flow working for previously opened probe pages.
        if (!authorization.startsWith('Bearer ') || authorization.length > 8192 || !nonce) {
          return json({ error: 'Sign in with Google to submit.' }, 401);
        }
        identity = await verifyGoogleCredential(authorization.slice(7), config.clientId, nonce);
      }
    } catch {
      return json({ error: 'Google sign-in could not be verified. Reload and sign in again.' }, 401);
    }
    if (!isTestIdentity(identity, config)) {
      return json({ error: 'Use the Gmail account designated for this test.' }, 403);
    }

    if (signingIn) {
      try {
        const session = await createProbeSession(identity, env.PROBE_SESSION_KEY, url.origin, config.clientId);
        const cookie = `${sessionCookieName}=${session.value}; Path=/; Max-Age=${session.maxAge}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
        return json({ signedIn: true }, 200, { 'Set-Cookie': cookie });
      } catch {
        return json({ error: 'The sign-in session could not be created. Reload and sign in again.' }, 401);
      }
    }

    const submission = config.submission;
    let googleRequests = 0;
    const google = new GoogleProbe(config, (url, options) => {
      googleRequests++;
      return fetch(url, options);
    });
    try {
      await google.refresh();
      const permissions = await google.permissions(submission.folderId);
      if (!hasMembership(identity, permissions) || memberPermission(identity.email, permissions)?.role !== 'reader') {
        return json({ error: 'The test account needs a direct Viewer share on the probe folder.' }, 403);
      }

      // Preparation verifies the owner identity and tab ID. Keep a live check
      // that the fixed spreadsheet is still owned by this account and in the probe folder.
      await verifySyntheticFile(google, submission);
      const row = submission.row.slice();
      row[1] = identity.email.toLowerCase();
      const photo = await uploadReceiptOnce(google, submission);
      const result = await appendExpenseOnce(google, { ...submission, row });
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
