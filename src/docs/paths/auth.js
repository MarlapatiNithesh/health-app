import { bool, int, obj, op, pathParam, ref, str, withStatus } from '../spec-helpers.js';

const T = ['Auth'];
const email = str({ format: 'email', example: 'anna@example.com' });
const session = withStatus({
  accessToken: str({ description: 'Short-lived JWT. Send as `Authorization: Bearer <token>`.' }),
  refreshToken: str({ description: 'Long-lived. Exchange it at `/auth/refresh` for a new access token. `/auth/logout-all` revokes every refresh token.' }),
  expiresIn: int({ description: 'Access-token lifetime in seconds' }),
  member: ref('Member'),
});
const provider = pathParam('provider', str({ enum: ['google', 'facebook'] }));
const codeBody = obj({
  code: str(), state: str({ description: 'The `state` returned by `/auth/oauth/{provider}/url`. Required (CSRF protection).' }),
  redirectUri: str({ format: 'uri' }), acceptTerms: bool(),
}, ['code', 'state']);

export const authPaths = {
  '/auth/signup': { post: op({
    summary: 'Create an account with email and password', tags: T, auth: false, status: 201, errors: [409, 429],
    description: 'Sends a verification email. `acceptTerms` must be `true`; it records consent for clinical data access.',
    body: obj({ email, password: str({ minLength: 8, maxLength: 128 }), fullName: str(), acceptTerms: bool() }, ['email', 'password', 'acceptTerms']),
    ok: session,
  }) },
  '/auth/login': { post: op({
    summary: 'Log in with email and password', tags: T, auth: false, errors: [429],
    body: obj({ email, password: str() }, ['email', 'password']), ok: session,
  }) },
  '/auth/refresh': { post: op({
    summary: 'Exchange a refresh token for a new session', tags: T, auth: false, errors: [429],
    body: obj({ refreshToken: str() }, ['refreshToken']), ok: session,
  }) },
  '/auth/logout': { post: op({ summary: 'Sign out this device (the app discards its tokens)', tags: T, auth: false }) },
  '/auth/logout-all': { post: op({ summary: 'Sign out of every device', tags: T }) },
  '/auth/verify-email': { post: op({ summary: 'Confirm an email address with the emailed token', tags: T, auth: false, body: obj({ token: str() }, ['token']) }) },
  '/auth/resend-verification': { post: op({ summary: 'Resend the verification email', tags: T, auth: false, errors: [429], body: obj({ email }, ['email']), description: 'Always answers the same way, so it cannot be used to discover registered emails.' }) },
  '/auth/forgot-password': { post: op({ summary: 'Email a 6-digit password-reset code', tags: T, auth: false, errors: [429], body: obj({ email }, ['email']), description: 'Always answers the same way, so it cannot be used to discover registered emails. The code expires in 10 minutes.' }) },
  '/auth/verify-reset-code': { post: op({ summary: 'Check the emailed code and get a short-lived reset token', tags: T, auth: false, errors: [400, 429], body: obj({ email, code: str({ pattern: '^[0-9]{6}$' }) }, ['email', 'code']), ok: withStatus({ resetToken: str(), expiresInSeconds: int() }), description: 'Five wrong guesses lock the code. A correct code works once.' }) },
  '/auth/reset-password': { post: op({ summary: 'Set a new password with the reset token', tags: T, auth: false, errors: [400, 429], body: obj({ resetToken: str(), newPassword: str({ minLength: 8 }) }, ['resetToken', 'newPassword']), description: 'Signs the member out of every device. The reset token works once.' }) },
  '/auth/oauth/config': { get: op({ summary: 'Public Google and Facebook client ids for the sign-in buttons', tags: T, auth: false, ok: withStatus({ googleClientId: str(), facebookAppId: str() }) }) },
  '/auth/oauth/{provider}/url': { get: op({
    summary: 'Web flow step 1: where to send the browser', tags: T, auth: false, errors: [404, 429], params: [provider],
    description: 'Returns the provider consent-screen URL and a signed `state` (valid 10 minutes).',
    ok: withStatus({ url: str({ format: 'uri' }), state: str() }),
  }) },
  '/auth/oauth/{provider}/callback': { post: op({
    summary: 'Web flow step 2: exchange the authorization code', tags: T, auth: false, errors: [429], params: [provider], body: codeBody, ok: session,
    description: 'New accounts must send `acceptTerms: true`.',
  }) },
  '/auth/oauth/google': { post: op({ summary: 'Mobile: log in with a Google ID token', tags: T, auth: false, errors: [429], body: obj({ idToken: str(), acceptTerms: bool() }, ['idToken']), ok: session }) },
  '/auth/oauth/facebook': { post: op({ summary: 'Mobile: log in with a Facebook access token', tags: T, auth: false, errors: [429], body: obj({ accessToken: str(), acceptTerms: bool() }, ['accessToken']), ok: session }) },
};

export const authSchemas = {
  Member: obj({
    id: str({ format: 'uuid' }), email, fullName: str(), avatarUrl: str(), emailVerified: bool(), status: str({ example: 'active' }),
  }),
};
