import { Router } from 'express';
import { asyncHandler } from '../middleware/async-handler.js';
import { requireAuthentication } from '../middleware/authentication.js';
import { rateLimit } from '../middleware/rate-limit.js';

export function createAuthRouter(authController, { jwtSecret = null, memberRepo = null } = {}) {
  const router = Router();

  // Per-endpoint throttles (by client IP) to blunt brute-force & email-bombing.
  const loginLimit   = rateLimit({ keyPrefix: 'login',   windowMs: 60_000,  max: 10 });
  const signupLimit  = rateLimit({ keyPrefix: 'signup',  windowMs: 60_000,  max: 5 });
  const forgotLimit  = rateLimit({ keyPrefix: 'forgot',  windowMs: 300_000, max: 5 });
  const refreshLimit = rateLimit({ keyPrefix: 'refresh', windowMs: 60_000,  max: 30 });
  const oauthLimit   = rateLimit({ keyPrefix: 'oauth',   windowMs: 60_000,  max: 20 });

  // ── Email / password ──────────────────────────────────────────
  router.post(['/signup', '/register'], signupLimit, asyncHandler(authController.signup));
  router.post('/login',           loginLimit,  asyncHandler(authController.login));
  router.post('/verify-email',    asyncHandler(authController.verifyEmail));
  router.post('/resend-verification', forgotLimit, asyncHandler(authController.resendVerification));
  router.post('/forgot-password', forgotLimit, asyncHandler(authController.forgotPassword));
  router.post('/reset-password',  forgotLimit, asyncHandler(authController.resetPassword));

  // ── Sessions ──────────────────────────────────────────────────
  router.post('/refresh', refreshLimit, asyncHandler(authController.refresh));
  router.post('/logout',  asyncHandler(authController.logout));
  // logout-all requires a valid access token (acts on the authenticated member)
  if (jwtSecret) {
    router.post('/logout-all', requireAuthentication(jwtSecret, memberRepo), asyncHandler(authController.logoutAll));
  }

  // ── Social / OAuth ────────────────────────────────────────────
  router.get('/oauth/:provider/url', oauthLimit, asyncHandler(authController.oauthUrl));
  // SDK-token flow (mobile apps post the provider id/access token)
  router.post('/oauth/google',   oauthLimit, asyncHandler(authController.googleLogin));
  router.post(['/google', '/auth/google'], oauthLimit, asyncHandler(authController.googleLogin));
  router.post(['/oauth/google/complete-profile', '/google/complete-profile'], oauthLimit, asyncHandler(authController.completeGoogleProfile));
  router.post('/oauth/facebook', oauthLimit, asyncHandler(authController.facebookLogin));
  router.post('/social',         oauthLimit, asyncHandler(authController.socialLogin));
  // Authorization-code flow (web redirect posts the ?code=...)
  router.post('/oauth/google/callback',   oauthLimit, asyncHandler(authController.googleCodeLogin));
  router.post('/oauth/facebook/callback', oauthLimit, asyncHandler(authController.facebookCodeLogin));

  return router;
}
