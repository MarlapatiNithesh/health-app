import { oauthStateBody, parse } from '../../validation/schemas.js';

export class AuthController {
  constructor(authService) {
    this.svc = authService;
  }

  #meta(req) {
    return { userAgent: req.get?.('user-agent') ?? null, ip: req.ip ?? null };
  }

  signup = async (req, res) => {
    const { email, password, fullName, acceptTerms, termsAccepted, terms, agreed, phone, goal, primaryHealthGoal, healthConnectEnabled, primaryRole, accountType } = req.body ?? {};
    const isTermsAccepted = acceptTerms === true || termsAccepted === true || terms === true || agreed === true;
    const effectiveGoal = primaryHealthGoal || goal || null;
    const requestedRole = primaryRole || accountType || 'patient';
    const result = await this.svc.signup(
      { email, password, fullName, acceptTerms: isTermsAccepted, phone, goal: effectiveGoal, primaryRole: requestedRole },
      this.#meta(req)
    );
    res.status(201).json({ status: 'ok', ...result, healthConnectEnabled: Boolean(healthConnectEnabled) });
  };

  login = async (req, res) => {
    const { email, password } = req.body ?? {};
    const result = await this.svc.login({ email, password }, this.#meta(req));
    res.json({ status: 'ok', ...result });
  };

  refresh = async (req, res) => {
    const { refreshToken } = req.body ?? {};
    const result = await this.svc.refreshSession(refreshToken, this.#meta(req));
    res.json({ status: 'ok', ...result });
  };

  logout = async (_req, res) => {
    const result = await this.svc.logout();
    res.json({ status: 'ok', ...result });
  };

  logoutAll = async (req, res) => {
    const result = await this.svc.logoutAll(req.memberId);
    res.json({ status: 'ok', ...result });
  };

  verifyEmail = async (req, res) => {
    const token = req.body?.token ?? req.query?.token;
    const result = await this.svc.verifyEmail(token);
    res.json({ status: 'ok', ...result });
  };

  resendVerification = async (req, res) => {
    const { email } = req.body ?? {};
    const result = await this.svc.resendVerification(email);
    res.json({ status: 'ok', ...result });
  };

  sendMyVerification = async (req, res) => {
    const result = await this.svc.sendMyVerification(req.memberId);
    res.json({ status: 'ok', ...result });
  };

  forgotPassword = async (req, res) => {
    const { email } = req.body ?? {};
    const result = await this.svc.requestPasswordReset(email);
    res.json({ status: 'ok', ...result });
  };

  verifyResetCode = async (req, res) => {
    const { email, code } = req.body ?? {};
    const result = await this.svc.verifyResetCode({ email, code });
    res.json({ status: 'ok', ...result });
  };

  resetPassword = async (req, res) => {
    const { resetToken, newPassword } = req.body ?? {};
    const result = await this.svc.resetPassword({ resetToken, newPassword });
    res.json({ status: 'ok', ...result });
  };

  oauthConfig = async (_req, res) => {
    res.json({ status: 'ok', ...this.svc.oauthConfig() });
  };

  // Web flow step 1: where to send the browser (also returns the signed state).
  oauthUrl = async (req, res) => {
    const provider = req.params.provider;
    if (!['google', 'facebook'].includes(provider)) {
      return res.status(404).json({ error: { code: 'not_found', message: 'Unknown provider' } });
    }
    return res.json({ status: 'ok', ...this.svc.oauthAuthorizationUrl(provider) });
  };

  // SDK-token flow (mobile): client posts the provider token
  googleLogin = async (req, res) => {
    const { idToken, acceptTerms } = req.body ?? {};
    const result = await this.svc.loginWithGoogle(idToken, this.#meta(req), { acceptTerms });
    res.json({ status: 'ok', ...result });
  };

  facebookLogin = async (req, res) => {
    const { accessToken, acceptTerms } = req.body ?? {};
    const result = await this.svc.loginWithFacebook(accessToken, this.#meta(req), { acceptTerms });
    res.json({ status: 'ok', ...result });
  };

  // Authorization-code flow (web): client posts ?code=... (+ optional redirectUri)
  googleCodeLogin = async (req, res) => {
    const { code, redirectUri, state, acceptTerms } = parse(oauthStateBody, req.body);
    const result = await this.svc.loginWithGoogleCode(code, redirectUri, this.#meta(req), { state, acceptTerms });
    res.json({ status: 'ok', ...result });
  };

  facebookCodeLogin = async (req, res) => {
    const { code, redirectUri, state, acceptTerms } = parse(oauthStateBody, req.body);
    const result = await this.svc.loginWithFacebookCode(code, redirectUri, this.#meta(req), { state, acceptTerms });
    res.json({ status: 'ok', ...result });
  };

}
