import { ApplicationError } from '../errors/application-error.js';
import { logger } from '../logger.js';

/**
 * Bad client input that only the database notices (malformed id, number out of range, impossible date,
 * value too long, broken reference) is the client's mistake, not a server failure. Outages are not mapped.
 */
function databaseError(error) {
  const code = typeof error?.code === 'string' && error.code.length === 5 ? error.code : null;
  if (!code) return null;
  if (code === '23505') return new ApplicationError('This already exists', 409, 'conflict');
  if (code === '23503') return new ApplicationError('A referenced item does not exist', 422, 'invalid_reference');
  if (code.startsWith('22') || code === '23502' || code === '23514') return new ApplicationError('Invalid input', 422, 'invalid_input');
  return null;
}

// multer forwards busboy's plain parser errors (broken boundaries, malformed part headers, ...)
const MULTIPART_PARSE_ERROR = /^(Malformed part header|Malformed urlencoded form|Unexpected end of form|Multipart: |Part terminated early|Missing Content-Type|Unexpected end of file)/i;

/** Known app errors pass through; framework/parser errors become generic, coded responses so nothing internal is echoed. */
export function toApplicationError(error) {
  if (error instanceof ApplicationError || error?.name === 'ApplicationError') return error;
  switch (error?.type) {
    case 'entity.parse.failed': return new ApplicationError('Request body must be valid JSON', 400, 'invalid_json');
    case 'entity.too.large': return new ApplicationError('Request body is too large', 413, 'payload_too_large');
    case 'encoding.unsupported':
    case 'charset.unsupported': return new ApplicationError('Unsupported encoding', 415, 'unsupported_encoding');
    default:
  }
  if (error instanceof Error && MULTIPART_PARSE_ERROR.test(error.message)) {
    return new ApplicationError('Invalid file upload', 400, 'invalid_upload');
  }
  if (error?.name === 'MulterError') {
    return error.code === 'LIMIT_FILE_SIZE'
      ? new ApplicationError('File is too large', 413, 'file_too_large')
      : new ApplicationError('Invalid file upload', 400, 'invalid_upload');
  }
  const fromDatabase = databaseError(error);
  if (fromDatabase) return fromDatabase;
  if (error instanceof SyntaxError && error.status === 400) return new ApplicationError('Request body must be valid JSON', 400, 'invalid_json');
  if (typeof error?.status === 'number' && error.status >= 400 && error.status < 500) {
    return new ApplicationError('Bad request', error.status, 'bad_request');
  }
  return new ApplicationError('Unexpected server error', 500, 'internal_error');
}

export function notFoundHandler(request, response) {
  response.status(404).json({
    error: { code: 'not_found', message: 'The requested endpoint does not exist.' },
    requestId: request.requestId,
  });
}

// Express recognises an error handler by its four parameters, so `next` must stay.
export function errorHandler(error, request, response, next) {
  if (response.headersSent) return next(error);

  const applicationError = toApplicationError(error);
  if (applicationError.status >= 500) {
    logger.error('Unhandled server error', { err: error.message, stack: error.stack, requestId: request.requestId });
  }

  return response.status(applicationError.status).json({
    error: {
      code: applicationError.code,
      message: applicationError.message,
      ...(applicationError.details ? { details: applicationError.details } : {}),
    },
    requestId: request.requestId,
  });
}
