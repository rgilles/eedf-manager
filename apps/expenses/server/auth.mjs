import { createRemoteJWKSet, jwtVerify, SignJWT, base64url } from 'jose';
import { AppError } from './google.mjs';

const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
let signingSecret;
let signingKey;
function key(secret) {
  if (!secret || !/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new AppError('configuration_required', 503);
  if (secret !== signingSecret) {
    signingSecret = secret;
    signingKey = crypto.subtle.importKey('raw', base64url.decode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }
  return signingKey;
}

export function cookies(request) {
  return Object.fromEntries((request.headers.get('Cookie') || '').split(';').map(value => value.trim().split(/=(.*)/s)).filter(parts => parts[0]).map(parts => [parts[0], parts[1]]));
}
export function cookieName(url, purpose) { return `${url.protocol === 'https:' ? '__Host-' : ''}eedf-${purpose}`; }
export function cookie(url, purpose, value, maxAge) {
  return `${cookieName(url, purpose)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${url.protocol === 'https:' ? '; Secure' : ''}`;
}
function gmail(identity) {
  if (!identity.sub || identity.email_verified !== true || !/^[^@\s]+@gmail\.com$/i.test(identity.email || '')) throw new AppError('gmail_required', 403);
  return identity;
}
export async function googleIdentity(token, nonce, clientId, signingKeys = keys) {
  if (!nonce || typeof token !== 'string' || token.length > 8192) throw new AppError('sign_in_required', 401);
  try {
    const { payload } = await jwtVerify(token, signingKeys, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: clientId,
      algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub', 'nonce'] });
    if (payload.nonce !== nonce) throw new Error();
    return gmail(payload);
  } catch (error) { if (error instanceof AppError) throw error; throw new AppError('sign_in_required', 401); }
}
export async function sign(payload, purpose, config, origin, secret, subject, expires) {
  let token = new SignJWT({ ...payload, purpose }).setProtectedHeader({ alg: 'HS256' }).setIssuer(origin).setAudience(config.clientId).setSubject(subject).setIssuedAt();
  if (expires) token = token.setExpirationTime(expires);
  return token.sign(await key(secret));
}
export async function verify(value, purpose, config, origin, secret) {
  try {
    if (typeof value !== 'string' || value.length > 20000) throw new Error();
    const { payload } = await jwtVerify(value, await key(secret), { issuer: origin, audience: config.clientId, algorithms: ['HS256'],
      requiredClaims: purpose === 'session' ? ['exp', 'iat', 'sub'] : ['iat', 'sub'] });
    if (payload.purpose !== purpose) throw new Error();
    return payload;
  } catch { throw new AppError(purpose === 'session' ? 'sign_in_required' : 'invalid_submission', purpose === 'session' ? 401 : 400); }
}
export async function member(request, config, secret) {
  const url = new URL(request.url);
  return gmail(await verify(cookies(request)[cookieName(url, 'session')], 'session', config, url.origin, secret));
}
