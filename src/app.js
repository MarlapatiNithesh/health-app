import express from 'express';
import { loadConfig } from './config/env.js';
import { pingDatabase } from './database/pool.js';
import { buildContainer } from './composition/build-container.js';
import { startWorkers } from './composition/start-workers.js';
import { mountRoutes } from './routes/index.js';
import { requestContext } from './middleware/request-context.js';
import { cors, rejectUnsafeInput, securityHeaders } from './middleware/http-safety.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { mountStaticApp } from './middleware/static-app.js';
import { MEAL_PHOTO_URL_PREFIX, mealPhotoDir } from './modules/nutrition/meal-photo.store.js';
import { globalCache } from './cache/cache-manager.js';
import { setupSwaggerDocs } from './docs/openapi.js';
import { verifyAccessToken } from './security/tokens.js';

export function createApp(config = loadConfig()) {
  if (!config.jwtSecret) throw new Error('JWT_SECRET is required');

  const container = buildContainer(config);
  const { pool, repositories } = container;

  const app = express();
  app.disable('x-powered-by');
  // Only trust X-Forwarded-For when explicitly configured; otherwise any client
  // could spoof its IP and walk around every per-IP rate limit.
  app.set('trust proxy', config.trustProxy ?? false);

  app.use(securityHeaders);
  app.use(cors({ allowedOrigins: config.corsOrigins, isProduction: config.isProduction }));
  app.use(requestContext);
  app.use(express.json({
    limit: '1mb',
    verify: (request, _response, buffer) => { request.rawBody = buffer; },
  }));
  app.use(rejectUnsafeInput);

  // Public liveness probe: registered before the authenticated routers.
  app.get('/health', async (_request, response) => {
    try {
      if (pool) await pingDatabase(pool);
      response.json({ status: 'ok', database: 'ok' });
    } catch {
      response.status(503).json({ status: 'degraded', database: 'unavailable' });
    }
  });

  // Per-member GET read-through L1 cache (<5ms) + targeted write invalidation.
  const cacheableGet = (req) => {
    if (req.method !== 'GET') return false;
    if (config.enableApiCache === false || process.env.NODE_ENV === 'test') return false;
    const p = req.path || '';
    if (p === '/notifications/stream' || p.endsWith('/file') || p.includes('/verify-email')) return false;
    return p.startsWith('/me/') || p === '/me/records' || p.startsWith('/notifications') || p.startsWith('/medibot/patients/me') || p.startsWith('/medibot/documents');
  };

  const invalidateForMutation = (actorId, path = '') => {
    const p = String(path || '');
    if (p.startsWith('/me/guardians') || p.startsWith('/me/emergency')) {
      globalCache.invalidatePrefix('api:');
      globalCache.invalidate(`settings:${actorId}`);
      return;
    }
    const invalidateRoutes = (...prefixes) => {
      for (const prefix of prefixes) {
        globalCache.invalidatePrefix(`api:${actorId}:${prefix}`);
      }
    };
    if (p.startsWith('/notifications')) {
      invalidateRoutes('/notifications');
      return;
    }
    if (p.startsWith('/me/vitals')) {
      invalidateRoutes('/me/vitals', '/me/today', '/me/identity', '/me/nutrition');
      return;
    }
    if (p.startsWith('/me/nutrition')) {
      invalidateRoutes('/me/nutrition', '/me/today', '/me/vitals', '/me/care');
      return;
    }
    if (p.startsWith('/me/care')) {
      invalidateRoutes('/me/care', '/me/today', '/me/identity', '/me/records', '/notifications');
      if (!p.includes('/doses/') && !p.includes('/meals/')) {
        globalCache.invalidatePrefix(`doses_ensured:${actorId}`);
      }
      return;
    }
    if (p.startsWith('/me/records') || p.startsWith('/medibot/')) {
      invalidateRoutes('/me/records', '/me/care', '/me/today', '/me/identity', '/medibot/');
      globalCache.invalidate(`settings:${actorId}`);
      globalCache.invalidatePrefix(`doses_ensured:${actorId}`);
      return;
    }
    globalCache.invalidate(`settings:${actorId}`);
    globalCache.invalidate(`auth:status:${actorId}`);
    globalCache.invalidatePrefix(`doses_ensured:${actorId}`);
    globalCache.invalidatePrefix(`api:${actorId}`);
  };

  app.use((req, res, next) => {
    const startNs = process.hrtime.bigint();
    const origJson = res.json.bind(res);
    const bearer = req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const tokenMemberId = bearer ? verifyAccessToken(bearer, config.jwtSecret)?.sub : null;

    if (tokenMemberId && cacheableGet(req)) {
      const cacheKey = `api:${tokenMemberId}:${req.originalUrl}`;
      const hit = globalCache.get(cacheKey);
      if (hit !== undefined) {
        res.setHeader('X-Cache', 'HIT');
        res.setHeader('X-Response-Time-Ms', (Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
        return origJson(hit);
      }
      res.setHeader('X-Cache', 'MISS');
      res.json = (payload) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          const ttlMs = (req.path || '').startsWith('/notifications') ? 30_000 : 120_000;
          globalCache.set(cacheKey, payload, ttlMs);
        }
        res.setHeader('X-Response-Time-Ms', (Number(process.hrtime.bigint() - startNs) / 1e6).toFixed(2));
        return origJson(payload);
      };
    }

    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      res.on('finish', () => {
        const actorId = req.memberId || tokenMemberId;
        if (actorId && res.statusCode >= 200 && res.statusCode < 400) {
          invalidateForMutation(actorId, req.path || '');
        }
      });
    }
    next();
  });

  mountRoutes(app, container, config);
  startWorkers(app, container, config);
  // Meal photos: random file names, so a link only works for whoever was given it
  app.use(MEAL_PHOTO_URL_PREFIX.replace(/\/$/, ''), express.static(mealPhotoDir(), { index: false, maxAge: '30d', immutable: true }));
  mountStaticApp(app);
  app.get('/', (_request, response) => response.redirect('/docs'));
  setupSwaggerDocs(app);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, pool, repositories };
}
