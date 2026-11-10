import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { GoogleProbe } from './google.mjs';

// Run locally by the association owner. Never run an authorization flow for
// an arbitrary account already signed in on the agent's machine.
const configPath = new URL('../../.local/google-probe.json', import.meta.url);
const redirectUri = 'http://127.0.0.1:8765/oauth/callback';
let config;
let ownerEmail;
try {
  const raw = await readFile(configPath, 'utf8');
  try { config = JSON.parse(raw); }
  catch { throw new Error('Local configuration is not valid JSON.'); }
  if (!config.clientId || !config.clientSecret) throw new Error('Set clientId and clientSecret in .local/google-probe.json first.');
  ownerEmail = process.env.EEDF_OWNER_EMAIL || config.ownerEmail;
  if (!/^[^@\s]+@[^@\s]+$/.test(ownerEmail ?? '')) {
    throw new Error('Set ownerEmail to the association Google account address in .local/google-probe.json.');
  }
} catch (error) {
  console.error(error.code === 'ENOENT' ? 'Create .local/google-probe.json first; see the probe README.' : error.message);
  process.exit(1);
}

const state = randomBytes(32).toString('hex');
let exchanging = false;
const server = createServer(async (request, response) => {
  const url = new URL(request.url, redirectUri);
  if (request.method !== 'GET' || url.pathname !== '/oauth/callback') {
    response.writeHead(404).end();
    return;
  }
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'text/plain; charset=utf-8');
  response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  response.setHeader('Referrer-Policy', 'no-referrer');
  if (url.searchParams.get('state') !== state) {
    response.writeHead(400).end('Authorization state did not match.');
    return;
  }
  if (exchanging) { response.writeHead(409).end('Authorization already in progress.'); return; }
  exchanging = true;
  try {
    if (url.searchParams.has('error') || !url.searchParams.get('code')) throw new Error('Owner authorization was not granted.');
    const result = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: config.clientId, client_secret: config.clientSecret,
        code: url.searchParams.get('code'), redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!result.ok) throw new Error('Google rejected the authorization code. Check OAuth client settings.');
    let tokens;
    try { tokens = await result.json(); }
    catch { throw new Error('Google returned an invalid authorization response.'); }
    if (!tokens.access_token || !tokens.refresh_token) throw new Error('Google did not return both tokens. Retry with owner consent.');
    if (tokens.scope && tokens.scope.split(' ').some(scope => scope !== 'https://www.googleapis.com/auth/drive.file')) {
      throw new Error('The grant includes unexpected scopes. Revoke it and use a dedicated OAuth client.');
    }
    const google = new GoogleProbe(config);
    google.token = tokens.access_token;
    await google.verifyOwner(ownerEmail);
    await chmod(new URL('../../.local/', import.meta.url), 0o700);
    await chmod(configPath, 0o600);
    await writeFile(configPath, `${JSON.stringify({ ...config, ownerEmail, refreshToken: tokens.refresh_token }, null, 2)}\n`, { mode: 0o600 });
    response.end('Association authorization saved locally. You may close this tab.');
    console.log('Owner authorization saved in ignored .local/google-probe.json. No token is printed.');
  } catch (error) {
    response.writeHead(400).end('Authorization failed. See the local terminal.');
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    clearTimeout(timer);
    server.close();
  }
});
server.on('error', () => {
  console.error('Cannot open local callback port 8765. Close any other listener and retry.');
  process.exitCode = 1;
  clearTimeout(timer);
});
const timer = setTimeout(() => {
  console.error('Authorization timed out after five minutes. Run the helper again.');
  process.exitCode = 1;
  server.close();
}, 5 * 60_000);
server.listen(8765, '127.0.0.1', () => {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: redirectUri, response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive.file',
    access_type: 'offline', prompt: 'consent select_account', state,
  });
  console.log('Open this URL locally and sign in as the ASSOCIATION OWNER:');
  console.log(url.href);
});
