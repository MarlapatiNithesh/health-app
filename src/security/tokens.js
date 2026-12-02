import { createHmac, timingSafeEqual } from 'node:crypto';

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decode(value) {
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
}

function sign(claims, secret) {
  if (!secret) throw new Error('JWT_SECRET is required');

  const header  = encode({ alg: 'HS256', typ: 'JWT' });
  const payload = encode(claims);

  const input     = `${header}.${payload}`;
  const signature = createHmac('sha256', secret).update(input).digest('base64url');

  return `${input}.${signature}`;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

export function createAccessToken(memberId, secret, expiresInSeconds = 3600, extraClaims = {}) {
  return sign({ ...extraClaims, sub: memberId, iat: nowSeconds(), exp: nowSeconds() + expiresInSeconds }, secret);
}

/** Long-lived token for getting new access tokens. `version` must match members.session_version. */
export function createRefreshToken(memberId, secret, expiresInSeconds, version) {
  return sign({ sub: memberId, typ: 'refresh', ver: version, iat: nowSeconds(), exp: nowSeconds() + expiresInSeconds }, secret);
}

/** Proves the email code was entered correctly. `fingerprint` ties it to the current password so it works once. */
export function createResetToken(memberId, secret, expiresInSeconds, fingerprint) {
  return sign({ sub: memberId, typ: 'reset', pwf: fingerprint, iat: nowSeconds(), exp: nowSeconds() + expiresInSeconds }, secret);
}

/** Checks the signature and shape of a token but not its expiry. Returns the claims or null. */
export function readToken(token, secret) {
  if (!secret || typeof token !== 'string') return null;

  const [header, payload, signature] = token.split('.');
  if (!header || !payload || !signature) return null;

  const expected = createHmac('sha256', secret).update(`${header}.${payload}`).digest();
  const actual   = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  try {
    const tokenHeader = decode(header);
    const claims      = decode(payload);

    if (tokenHeader.alg !== 'HS256' || tokenHeader.typ !== 'JWT') return null;
    if (typeof claims.sub !== 'string' || !Number.isFinite(claims.exp)) return null;

    return claims;
  } catch {
    return null;
  }
}

/** Valid, unexpired access token (refresh tokens are rejected here). */
export function verifyAccessToken(token, secret) {
  const claims = readToken(token, secret);
  if (!claims || claims.typ === 'refresh') return null;
  return claims.exp > nowSeconds() ? claims : null;
}
