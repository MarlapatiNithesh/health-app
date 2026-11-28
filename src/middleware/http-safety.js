import { ApplicationError } from '../errors/application-error.js';

export function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.removeHeader('X-Powered-By');
  next();
}

/**
 * Cross-origin policy. Same-origin and native apps need no CORS at all, so:
 * - CORS_ORIGINS set  -> only those origins are allowed
 * - not set, dev      -> any origin (local frontend on another port)
 * - not set, prod     -> no cross-origin access
 */
export function cors({ allowedOrigins = [], isProduction = false } = {}) {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const { origin } = req.headers;
    const permitted = origin && (allowed.size ? allowed.has(origin) : !isProduction);
    if (permitted) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, X-Requested-With, x-request-id');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    return next();
  };
}

const NUL = '\u0000';

/** Postgres cannot store NUL bytes (it would surface as a 500), so refuse them up front. Iterative to survive deep nesting. */
function containsNul(root) {
  const stack = [root];
  let visited = 0;
  while (stack.length) {
    const node = stack.pop();
    if (typeof node === 'string') { if (node.includes(NUL)) return true; continue; }
    if (node && typeof node === 'object') {
      if (++visited > 50_000) return true;
      for (const [key, value] of Object.entries(node)) {
        if (key.includes(NUL)) return true;
        stack.push(value);
      }
    }
  }
  return false;
}

export function rejectUnsafeInput(req, _res, next) {
  if (containsNul(req.body) || containsNul(req.query) || containsNul(req.params)) {
    return next(new ApplicationError('Request contains invalid characters', 400, 'invalid_input'));
  }
  return next();
}
