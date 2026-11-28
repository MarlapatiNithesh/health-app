import { oauthStateBody, parse } from '../validation/schemas.js';

export class AuthController {
  constructor(authService) {
    this.svc = authService;
  }

  #meta(req) {
    return { userAgent: req.get?.('user-agent') ?? null, ip: req.ip ?? null };
  }

  signup = async (req, res) => {
    const { email, password, fullName, acceptTerms = true, phone, goal, primaryHealthGoal, healthConnectEnabled } = req.body ?? {};
    const effectiveGoal = primaryHealthGoal || goal || 'metabolic';
    const result = await this.svc.signup(
      { email, password, fullName, acceptTerms: acceptTerms !== false, phone, goal: effectiveGoal },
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

  logout = async (req, res) => {
    const { refreshToken } = req.body ?? {};
    const result = await this.svc.logout(refreshToken);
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

  forgotPassword = async (req, res) => {
    const { email } = req.body ?? {};
    const result = await this.svc.requestPasswordReset(email);
    res.json({ status: 'ok', ...result });
  };

  resetPassword = async (req, res) => {
    const { token, newPassword } = req.body ?? {};
    const result = await this.svc.resetPassword({ token, newPassword });
    res.json({ status: 'ok', ...result });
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

  completeGoogleProfile = async (req, res) => {
    const { idToken, email, fullName, avatarUrl, primaryHealthGoal, goal, healthConnectEnabled, acceptTerms = true } = req.body ?? {};
    const effectiveGoal = primaryHealthGoal || goal || 'metabolic';
    const result = await this.svc.socialLogin(
      { provider: 'google', email, fullName, avatarUrl, goal: effectiveGoal, acceptTerms: acceptTerms !== false, idToken },
      this.#meta(req)
    );
    res.json({ status: 'ok', ...result, healthConnectEnabled: Boolean(healthConnectEnabled) });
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

  socialLogin = async (req, res) => {
    const { provider, email, fullName, avatarUrl, goal, acceptTerms, idToken, accessToken } = req.body ?? {};
    const result = await this.svc.socialLogin(
      { provider, email, fullName, avatarUrl, goal, acceptTerms, idToken, accessToken },
      this.#meta(req)
    );
    res.json({ status: 'ok', ...result });
  };

  demoSession = async (req, res) => {
    const result = await this.svc.getOrCreateDemoSession();
    res.json({ status: 'ok', ...result });
  };
}
