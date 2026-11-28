import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { facebookAccessToken, renderGoogleButton } from '../../services/social';

/**
 * "Continue with Google / Facebook". One button works for both sign-in and sign-up:
 * the server signs the member in, or creates the account using the name and photo from the provider.
 * `onSession` receives the server response (tokens, member, isNewUser).
 */
export function SocialButtons({ onSession, onError, disabled = false }) {
  const googleRef = useRef(null);
  const [config, setConfig] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.oauthConfig().then((c) => { if (!cancelled) setConfig(c); }).catch(() => { if (!cancelled) setConfig({}); });
    return () => { cancelled = true; };
  }, []);

  const finish = async (call) => {
    setBusy(true);
    try {
      onSession(await call());
    } catch (err) {
      onError(err.message || 'Sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!config?.googleClientId || !googleRef.current) return;
    renderGoogleButton(
      googleRef.current,
      config.googleClientId,
      (idToken) => finish(() => api.googleLogin({ idToken, acceptTerms: true })),
      (err) => onError(err.message),
    ).catch((err) => onError(err.message));
    // finish/onError are stable enough for a button that is drawn once per config load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config]);

  const facebook = () => finish(async () => api.facebookLogin({
    accessToken: await facebookAccessToken(config.facebookAppId),
    acceptTerms: true,
  }));

  if (!config) return <p className="text-center text-xs text-slate-400">Loading sign-in options…</p>;

  const inactive = disabled || busy;
  return (
    <div className="space-y-3" aria-busy={busy}>
      {config.googleClientId ? (
        <div ref={googleRef} className={`flex justify-center min-h-[44px] ${inactive ? 'pointer-events-none opacity-60' : ''}`} />
      ) : (
        <p className="text-center text-xs text-slate-400">Google sign-in is not set up on this server.</p>
      )}
      {config.facebookAppId ? (
        <button
          type="button"
          onClick={facebook}
          disabled={inactive}
          className="w-full h-11 rounded-full bg-[#1877F2] text-white font-semibold text-sm disabled:opacity-60"
        >
          Continue with Facebook
        </button>
      ) : (
        <p className="text-center text-xs text-slate-400">Facebook sign-in is not set up on this server.</p>
      )}
      <p className="text-center text-[11px] text-slate-400 leading-snug">
        By continuing with Google or Facebook you accept the Terms and Privacy Policy. We use your name and photo from your account.
      </p>
    </div>
  );
}
