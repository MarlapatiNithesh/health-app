import { ApplicationError } from '../errors/application-error.js';
import { verifyAccessToken } from '../security/tokens.js';
import { globalCache } from '../cache/cache-manager.js';

export function requireAuthentication(jwtSecret, memberRepo = null) {
  return async (request, response, next) => {
    const authorization = request.headers.authorization;
    const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const claims = verifyAccessToken(token, jwtSecret);

    if (!claims) {
      return next(new ApplicationError('Authentication required', 401, 'unauthorized'));
    }

    if (memberRepo?.getStatus) {
      try {
        const useCache = process.env.NODE_ENV !== 'test';
        const status = useCache
          ? await globalCache.coalesce(`auth:status:${claims.sub}`, () => memberRepo.getStatus(claims.sub), 30_000)
          : await memberRepo.getStatus(claims.sub);
        if (!status) return next(new ApplicationError('Authentication required', 401, 'unauthorized'));
        if (['deleted', 'suspended', 'deletion_requested'].includes(status)) {
          return next(new ApplicationError(`Member account is ${status}`, 403, 'member_inactive'));
        }
      } catch (err) {
        return next(err);
      }
    }

    request.memberId = claims.sub;
    request.memberRole = claims.role ?? 'patient';
    return next();
  };
}
