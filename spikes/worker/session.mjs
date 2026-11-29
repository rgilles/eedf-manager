import { base64url, jwtVerify, SignJWT } from 'jose';

let cachedSecret;
let cachedKey;

function sessionKey(secret) {
  if (secret !== cachedSecret) {
    const bytes = base64url.decode(secret);
    if (bytes.length !== 32) throw new Error('The session signing key must contain 32 bytes.');
    cachedSecret = secret;
    cachedKey = crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }
  return cachedKey;
}

export async function createProbeSession(identity, secret, origin, audience) {
  const now = Math.floor(Date.now() / 1000);
  const expires = Math.min(identity.exp, now + 3600);
  if (expires <= now) throw new Error('Google sign-in has expired.');
  const value = await new SignJWT({ email: identity.email, email_verified: identity.email_verified })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(origin)
    .setAudience(audience)
    .setSubject(identity.sub)
    .setIssuedAt(now)
    .setExpirationTime(expires)
    .sign(await sessionKey(secret));
  return { value, maxAge: expires - now };
}

export async function verifyProbeSession(value, secret, origin, audience) {
  if (typeof value !== 'string' || value.length > 4096) throw new Error('Invalid application session.');
  const { payload } = await jwtVerify(value, await sessionKey(secret), {
    issuer: origin, audience, algorithms: ['HS256'], maxTokenAge: '1h',
    requiredClaims: ['exp', 'iat', 'sub', 'email', 'email_verified'],
  });
  return payload;
}
