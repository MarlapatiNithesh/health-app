import { ApplicationError } from '../errors/application-error.js';

/**
 * Lightweight in-process fixed-window rate limiter.
 *
 * Good enough for a single node and for protecting auth endpoints from
 * brute-force / email-bombing. For multi-node deployments, back it with Redis
 * by swapping the `store` — the limiter logic stays the same.
 */
export function rateLimit({ windowMs = 60_000, max = 10, keyPrefix = 'rl', keyFn } = {}) {
  const buckets = new Map(); // key -> { count, resetAt }

  // Periodic sweep so the map doesn't grow unbounded.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }, windowMs);
  if (typeof sweep.unref === 'function') sweep.unref();

  return (request, response, next) => {
    // In local development, bypass rate limiting so developer testing is never locked out
    if (process.env.NODE_ENV === 'development') return next();

    const id = keyFn ? keyFn(request) : (request.ip || request.socket?.remoteAddress || 'unknown');
    const key = `${keyPrefix}:${id}`;
    const now = Date.now();

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    const remaining = Math.max(0, max - bucket.count);
    response.setHeader('X-RateLimit-Limit', String(max));
    response.setHeader('X-RateLimit-Remaining', String(remaining));
    response.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > max) {
      const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
      response.setHeader('Retry-After', String(retryAfter));
      return next(new ApplicationError(
        'Too many requests. Please slow down and try again shortly.',
        429,
        'rate_limited',
      ));
    }
    next();
  };
}
