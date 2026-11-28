import swaggerUi from 'swagger-ui-express';
import { arr, obj, str } from './spec-helpers.js';
import { authPaths, authSchemas } from './paths/auth.js';
import { carePaths, careSchemas } from './paths/care.js';
import { recordsPaths } from './paths/records.js';
import { wellbeingPaths, wellbeingTags } from './paths/wellbeing.js';
import { emergencyPaths, todayPaths, vitalsPaths } from './paths/vitals-emergency-today.js';

export const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'FitSure API',
    version: '1.0.0',
    description: [
      'Backend for the FitSure health companion: Today, Care, Records, Vitals and Emergency screens.',
      '',
      '**Authenticating:** `POST /auth/login`, then press **Authorize** and paste the `accessToken`. Everything under `/v1/me` needs it.',
      '',
      '**Errors** always look like `{ "error": { "code": "...", "message": "...", "details": [...] } }`. Internal details never appear.',
      '',
      '**Consent:** Care, Records and Vitals return 403 `consent_required` until the member has granted data access (done by accepting the terms at sign-up). Emergency never requires it.',
      '',
      '**Times** are ISO 8601 instants. Day boundaries use the member\'s time zone. Auth routes are also mounted under `/v1/auth`.',
      '',
      'Medibot and webhook endpoints are not described here.',
    ].join('\n'),
  },
  servers: [{ url: '/', description: 'This server' }],
  tags: ['Auth', 'Today', 'Care', 'Records', 'Vitals', 'Emergency', ...wellbeingTags].map((name) => ({ name })),
  paths: {
    ...authPaths, ...todayPaths, ...carePaths, ...recordsPaths, ...vitalsPaths, ...emergencyPaths, ...wellbeingPaths,
    '/health': { get: { summary: 'Liveness and database check', tags: ['System'], security: [], responses: { 200: { description: 'ok' }, 503: { description: 'database unavailable' } } } },
  },
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      ...authSchemas,
      ...careSchemas,
      Ok: { type: 'object', description: 'Success wrapper: `{ "status": "ok", ...data }`', properties: { status: str({ example: 'ok' }) }, additionalProperties: true },
      Error: obj({
        error: obj({
          code: str({ example: 'validation_error' }),
          message: str(),
          details: arr(obj({ path: str(), message: str(), reason: str() })),
        }, ['code', 'message']),
      }, ['error']),
    },
  },
};

export function setupSwaggerDocs(app) {
  const options = {
    customSiteTitle: 'FitSure API',
    customCss: '.swagger-ui .topbar { display: none }',
    swaggerOptions: { persistAuthorization: true, displayRequestDuration: true, filter: true, tagsSorter: 'alpha' },
  };
  app.get('/openapi.json', (_req, res) => res.json(openapi));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi, options));
  return openapi;
}
