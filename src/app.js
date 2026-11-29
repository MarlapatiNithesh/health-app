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

  // Public liveness probe: registered before the authenticated routers that are also mounted under /health.
  app.get(['/health', '/v1/health'], async (_request, response) => {
    try {
      if (pool) await pingDatabase(pool);
      response.json({ status: 'ok', database: 'ok' });
    } catch {
      response.status(503).json({ status: 'degraded', database: 'unavailable' });
    }
  });

  // Per-member GET cache is cleared after every successful change.
  app.use((req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      res.on('finish', () => {
        if (req.memberId && res.statusCode >= 200 && res.statusCode < 400) globalCache.invalidatePrefix(`api:${req.memberId}`);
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
