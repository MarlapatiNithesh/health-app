// Tiny builders so each path file stays short and readable.

export const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
export const json = (schema) => ({ 'application/json': { schema } });
export const obj = (properties = {}, required = []) => ({
  type: 'object', properties, ...(required.length ? { required } : {}),
});
export const str = (extra = {}) => ({ type: 'string', ...extra });
export const int = (extra = {}) => ({ type: 'integer', ...extra });
export const num = (extra = {}) => ({ type: 'number', ...extra });
export const bool = () => ({ type: 'boolean' });
export const arr = (items) => ({ type: 'array', items });
export const uuid = () => ({ type: 'string', format: 'uuid' });
export const dateTime = () => ({ type: 'string', format: 'date-time' });

export const pathParam = (name, schema = uuid()) => ({ name, in: 'path', required: true, schema });
export const query = (name, schema, description) => ({ name, in: 'query', required: false, schema, ...(description ? { description } : {}) });

const ERROR_TEXT = {
  400: 'Malformed request',
  401: 'Missing, invalid or expired access token',
  403: 'Consent required (`consent_required`)',
  404: 'Not found, or it belongs to someone else',
  409: 'Conflict with current state',
  410: 'Link no longer available',
  422: 'Validation failed. `error.details` lists each problem',
  429: 'Rate limit exceeded. See the `Retry-After` header',
  503: 'A dependency is unavailable',
};

/**
 * One operation.
 * @param {object} o  summary, tags, body, ok (schema or description), status, errors[], params[], auth, description
 */
export function op({
  summary, description, tags, body, ok, status = 200, errors = [], params = [], auth = true, noBody = false,
}) {
  const responses = {
    [status]: {
      description: typeof ok === 'string' ? ok : 'Success',
      ...(noBody ? {} : { content: json(typeof ok === 'object' && ok ? ok : ref('Ok')) }),
    },
  };
  const all = new Set([...errors, ...(auth ? [401] : []), ...(body || params.some((p) => p.in === 'query') ? [422] : [])]);
  for (const code of all) responses[code] = { description: ERROR_TEXT[code], content: json(ref('Error')) };
  return {
    summary,
    ...(description ? { description } : {}),
    tags,
    ...(auth ? { security: [{ bearerAuth: [] }] } : { security: [] }),
    ...(params.length ? { parameters: params } : {}),
    ...(body ? { requestBody: { required: true, content: json(body) } } : {}),
    responses,
  };
}

/** Same shape as `op` but for the many endpoints that return a documented wrapper like { status, ...data }. */
export const withStatus = (properties) => obj({ status: str({ example: 'ok' }), ...properties });
