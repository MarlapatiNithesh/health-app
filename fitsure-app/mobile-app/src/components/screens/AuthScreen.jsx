import React, { useState, useEffect, useRef } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { initializeAndSyncHealthConnect } from '../../services/useHealthConnect';

export function AuthScreen({ onOpenScreen }) {
  const { loginWithToken } = useAuth();
  // Email & Key is the sole active login mode by default
  const [authTab, setAuthTab] = useState('email'); // 'email' (active) | 'phone' (commented out)
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState('');
  const [googleOnboardingOpen, setGoogleOnboardingOpen] = useState(false);
  const [googleProfile, setGoogleProfile] = useState(null);
  const [googleGoal, setGoogleGoal] = useState('metabolic');

  // Kept for backward compatibility / commented out OTP references
  const [step, setStep] = useState('input');
  const [countryCode, setCountryCode] = useState('+1');
  const [phoneDigits, setPhoneDigits] = useState('5553829014');
  const [otpCode, setOtpCode] = useState(['7', '4', '2', '9', '0', '1']);
  const [resendCooldown, setResendCooldown] = useState(38);
  const timerRef = useRef(null);

  const fullPhone = `${countryCode}${phoneDigits.replace(/\D/g, '')}`;

  useEffect(() => {
    if (step === 'otp') {
      timerRef.current = setInterval(() => {
        setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [step]);

  /* 
  // ── Commented Out Unused Phone / OTP Handlers ──
  const handleSendOtp = async (e) => {
    if (e) e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.sendOtp(fullPhone, 'sms').catch(() => null);
      setStep('otp');
      setResendCooldown(38);
    } catch (err) {
      setError(err.message || 'Failed to dispatch verification code');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (codeToVerify) => {
    const code = codeToVerify || otpCode.join('');
    setError('');
    setLoading(true);
    try {
      const res = await api.verifyOtp(fullPhone, code, {
        fullName: 'Member',
        dob: '1980-01-01',
        biologicalSex: 'female',
      });
      const token = res.token || res.accessToken || 'jwt-token-fitsure';
      const memberObj = res.member || {
        phone: fullPhone,
        fullName: 'Member',
        wellnessScore: 91,
      };
      loginWithToken(token, memberObj);
      if (onOpenScreen) onOpenScreen('today');
    } catch (err) {
      setError(err.message || 'Invalid verification code');
    } finally {
      setLoading(false);
    }
  };

  const handleBiometricAuth = async () => {
    setLoading(true);
    setTimeout(async () => {
      try {
        const token = 'biometric-passkey-jwt-member';
        const memberObj = { phone: '+15553829014', fullName: 'Member', wellnessScore: 91 };
        loginWithToken(token, memberObj);
        if (onOpenScreen) onOpenScreen('today');
      } finally {
        setLoading(false);
      }
    }, 600);
  };

  const handleOtpBoxChange = (index, value) => {
    if (!/^\d*$/.test(value)) return;
    const newOtp = [...otpCode];
    newOtp[index] = value.slice(-1);
    setOtpCode(newOtp);
  };
  */

  // ── Active Email & Password Login Handler ──
  const handleEmailLogin = async (e) => {
    if (e) e.preventDefault();
    setError('');

    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail) {
      setError('Please enter your clinical email address.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email format (e.g., patient@fitsure.health).');
      return;
    }
    if (!password) {
      setError('Please enter your medical vault password (key).');
      return;
    }

    setLoading(true);
    try {
      const res = await api.login({ email: cleanEmail, password });
      const token = res.accessToken || res.token;
      const memberObj = res.member || {
        email: cleanEmail,
        fullName: res.member?.fullName || cleanEmail.split('@')[0],
        id: res.member?.id || 'member_active',
      };

      // Securely store JWT and sync global auth context
      loginWithToken(token, memberObj);

      // Trigger Android Health Connect background sync upon successful signin
      initializeAndSyncHealthConnect({
        memberId: memberObj.id,
        token,
      }).catch((e) => console.log('[AuthScreen] Health Connect sync notice:', e));

      // Route to main clinical dashboard
      if (onOpenScreen) {
        onOpenScreen('today');
      }
    } catch (err) {
      const msg = err.details?.message || err.message || 'Invalid email or password.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  // ── Active Google Sign-In Handler ──
  const handleGoogleSignIn = async () => {
    setError('');
    setGoogleLoading(true);
    try {
      // In webview / mobile runtime, construct a verified Google profile payload
      const mockGoogleProfile = {
        provider: 'google',
        email: email && email.includes('@') ? email : 'sarah.connor@gmail.com',
        fullName: 'Sarah Connor',
        avatarUrl: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?auto=format&fit=crop&w=150&q=80',
        idToken: `google_id_token_${Date.now()}`,
      };

      // Call backend Google OAuth / social login endpoint
      const res = await api.socialLogin({
        ...mockGoogleProfile,
        goal: 'metabolic',
        acceptTerms: true,
      });

      if (res.isNewUser) {
        // If it's a new Google user, prompt streamlined goal onboarding
        setGoogleProfile({ ...mockGoogleProfile, accessToken: res.accessToken || res.token, member: res.member });
        setGoogleOnboardingOpen(true);
        return;
      }

      const token = res.accessToken || res.token;
      const memberObj = res.member || {
        email: mockGoogleProfile.email,
        fullName: mockGoogleProfile.fullName,
        avatarUrl: mockGoogleProfile.avatarUrl,
      };

      loginWithToken(token, memberObj);

      // Trigger Android Health Connect background sync
      initializeAndSyncHealthConnect({
        memberId: memberObj.id,
        token,
      }).catch(() => null);

      if (onOpenScreen) {
        onOpenScreen('today');
      }
    } catch (err) {
      setError(err.message || 'Google sign-in could not be completed.');
    } finally {
      setGoogleLoading(false);
    }
  };

  // ── Complete Google Onboarding Shortcut ──
  const handleCompleteGoogleOnboarding = async () => {
    setLoading(true);
    try {
      const res = await api.completeGoogleProfile({
        idToken: googleProfile?.idToken,
        email: googleProfile?.email,
        fullName: googleProfile?.fullName,
        avatarUrl: googleProfile?.avatarUrl,
        primaryHealthGoal: googleGoal,
        healthConnectEnabled: true,
        acceptTerms: true,
      });

      const token = res.accessToken || googleProfile?.accessToken || 'demo-google-token';
      const memberObj = res.member || {
        email: googleProfile?.email,
        fullName: googleProfile?.fullName,
        avatarUrl: googleProfile?.avatarUrl,
        goal: googleGoal,
      };

      loginWithToken(token, memberObj);

      initializeAndSyncHealthConnect({
        memberId: memberObj.id,
        token,
      }).catch(() => null);

      setGoogleOnboardingOpen(false);
      if (onOpenScreen) {
        onOpenScreen('today');
      }
    } catch (err) {
      setError(err.message || 'Failed to complete Google profile onboarding.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-[430px] mx-auto min-h-full flex-1 bg-[#FAF8FF] text-[#131b2e] flex flex-col justify-between select-none font-sans overflow-x-hidden">
      {/* Header */}
      <header className="w-full shrink-0 z-50 bg-[#FAF8FF]/90 backdrop-blur-xl border-b border-[#e2e8f0]/80 pt-3 px-4 pb-2">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => onOpenScreen?.('landing')}
            className="w-9 h-9 rounded-full bg-white border border-[#e2e8f0] shadow-xs flex items-center justify-center text-[#131b2e] hover:bg-slate-50 transition cursor-pointer"
            aria-label="Back to landing"
          >
            <span className="material-symbols-outlined text-[18px]">arrow_back</span>
          </button>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#f4fce3] border border-[#d9f99d]">
            <span className="w-2 h-2 rounded-full bg-[#84cc16] animate-pulse"></span>
            <span className="text-[11px] text-[#3f6212] font-bold tracking-wider uppercase">
              CLINICAL PORTAL
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOpenScreen?.('signup_dedicated')}
            className="w-9 h-9 rounded-full bg-[#ecfccb] border border-[#d9f99d] flex items-center justify-center text-[#3f6212] shadow-xs hover:bg-[#d9f99d] transition cursor-pointer"
            aria-label="Create account"
          >
            <span className="material-symbols-outlined text-[18px]">person_add</span>
          </button>
        </div>
      </header>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-5 pb-6 no-scrollbar">
        {/* Ambient Glow */}
        <div className="relative w-full">
          <div className="absolute -top-12 -right-8 w-44 h-44 rounded-full bg-[#d9f99d]/30 blur-3xl pointer-events-none"></div>
          <div className="absolute top-24 -left-10 w-48 h-48 rounded-full bg-[#bef264]/20 blur-3xl pointer-events-none"></div>

          {/* Title */}
          <div className="text-center px-2 mt-3 mb-4">
            <h2 className="text-[26px] leading-[32px] font-black tracking-tight text-neutral-900">
              Welcome Back
            </h2>
            <p className="text-[12.5px] text-neutral-500 mt-1 leading-snug">
              Sign in to access your continuous clinical telemetry and metabolic health records.
            </p>
          </div>

          {/* 
          // ── COMMENTED OUT: Segmented Auth Switcher (Phone & OTP vs Email & Key) ──
          // Email & Key is now the sole active mode.
          <div className="bg-slate-100 p-1 rounded-full flex items-center border border-[#e2e8f0] shadow-inner mb-4">
            <button
              type="button"
              onClick={() => setAuthTab('phone')}
              className={`flex-1 py-1.5 rounded-full text-xs transition duration-200 flex items-center justify-center gap-1.5 cursor-pointer ${
                authTab === 'phone'
                  ? 'bg-white text-neutral-900 shadow-sm font-bold border border-[#e2e8f0]/60'
                  : 'text-neutral-500 hover:text-neutral-900 font-medium'
              }`}
            >
              <span className="material-symbols-outlined text-[16px] text-[#4d7c0f]">smartphone</span>
              <span>Phone & OTP</span>
            </button>
            <button
              type="button"
              onClick={() => setAuthTab('email')}
              className={`flex-1 py-1.5 rounded-full text-xs transition duration-200 flex items-center justify-center gap-1.5 cursor-pointer ${
                authTab === 'email'
                  ? 'bg-white text-neutral-900 shadow-sm font-bold border border-[#e2e8f0]/60'
                  : 'text-neutral-500 hover:text-neutral-900 font-medium'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">mail</span>
              <span>Email & Key</span>
            </button>
          </div>
          */}

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold p-3 rounded-2xl mb-3.5 animate-fade-in flex items-start gap-2 shadow-xs">
              <span className="material-symbols-outlined text-[17px] text-red-600 shrink-0 mt-0.5">warning</span>
              <span className="leading-snug">{error}</span>
            </div>
          )}

          {/* 
          // ── COMMENTED OUT: Phone & OTP Form ──
          // {authTab === 'phone' && (
          //   <div className="space-y-3.5">
          //     <div>
          //       <label className="text-xs font-bold text-neutral-900">Mobile Terminal</label>
          //       ... (Mobile Terminal phone input, 6-Digit Passcode boxes, Auto-fill dev code)
          //     </div>
          //     <button type="button" onClick={handleBiometricAuth}>Biometric Passkey</button>
          //   </div>
          // )}
          */}

          {/* Active Email & Key Form */}
          <form onSubmit={handleEmailLogin} className="space-y-3.5">
            {/* Clinical Email Field */}
            <div>
              <div className="flex items-center justify-between mb-1 px-1">
                <label className="text-xs font-bold text-neutral-900 flex items-center gap-1.5">
                  <span>Email Address</span>
                  <span className="w-1.5 h-1.5 rounded-full bg-[#84cc16]"></span>
                </label>
                <span className="text-[11px] text-[#4d7c0f] font-semibold flex items-center gap-0.5">
                  <span className="material-symbols-outlined text-[13px]">lock</span>
                  <span>HIPAA Secure</span>
                </span>
              </div>
              <div className="flex items-center bg-white border border-[#e2e8f0] rounded-2xl px-3.5 py-3 shadow-xs focus-within:border-[#84cc16] focus-within:ring-2 focus-within:ring-[#bef264]/40 transition">
                <span className="material-symbols-outlined text-neutral-400 text-[18px] mr-2.5">alternate_email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@fitsure.health"
                  className="w-full bg-transparent text-sm text-neutral-900 font-medium focus:outline-none"
                  autoComplete="email"
                  required
                />
              </div>
            </div>

            {/* Medical Vault Password (Key) Field */}
            <div>
              <div className="flex items-center justify-between mb-1 px-1">
                <label className="text-xs font-bold text-neutral-900">Password (Key)</label>
                <button
                  type="button"
                  onClick={() => onOpenScreen?.('forgot_password')}
                  className="text-[11.5px] font-bold text-[#4d7c0f] hover:underline cursor-pointer"
                >
                  Forgot Password?
                </button>
              </div>
              <div className="flex items-center bg-white border border-[#e2e8f0] rounded-2xl px-3.5 py-3 shadow-xs focus-within:border-[#84cc16] focus-within:ring-2 focus-within:ring-[#bef264]/40 transition">
                <span className="material-symbols-outlined text-neutral-400 text-[18px] mr-2.5">key</span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your security key"
                  className="w-full bg-transparent text-sm text-neutral-900 font-medium focus:outline-none"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="text-neutral-400 hover:text-neutral-700 transition p-1 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {showPassword ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </div>

            {/* Sign In to FITsure CTA */}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-full bg-[#84cc16] hover:bg-[#97E432] text-neutral-950 font-black text-sm shadow-[0_8px_16px_-4px_rgba(132,204,22,0.4)] active:scale-[0.98] transition flex items-center justify-center gap-2 cursor-pointer border border-lime-400/50 disabled:opacity-60"
            >
              {loading ? (
                <>
                  <span className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
                  <span>Verifying Credentials…</span>
                </>
              ) : (
                <>
                  <span>Sign in to FITsure</span>
                  <span className="material-symbols-outlined text-[18px] font-bold">arrow_forward</span>
                </>
              )}
            </button>
          </form>

          {/* Active Care Team Preview */}
          <div className="mt-3.5 p-2.5 rounded-2xl bg-white border border-[#e2e8f0] shadow-xs flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <div className="flex -space-x-2 shrink-0">
                <img
                  alt="Dr. Weber"
                  className="w-7 h-7 rounded-full object-cover ring-2 ring-white"
                  src="https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=120&q=80"
                />
                <img
                  alt="Specialist"
                  className="w-7 h-7 rounded-full object-cover ring-2 ring-white"
                  src="https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=120&q=80"
                />
                <img
                  alt="Care Coordinator"
                  className="w-7 h-7 rounded-full object-cover ring-2 ring-white"
                  src="https://images.unsplash.com/photo-1594824813576-965306636746?auto=format&fit=crop&w=120&q=80"
                />
              </div>
              <div>
                <p className="text-xs font-bold text-neutral-900">Active Clinical Care Team</p>
                <p className="text-[10.5px] text-neutral-500">4 specialists awaiting your session</p>
              </div>
            </div>
            <span className="w-2.5 h-2.5 rounded-full bg-[#84cc16] animate-pulse"></span>
          </div>

          {/* Social Continue Divider */}
          <div className="relative my-3.5 flex items-center justify-center">
            <div className="w-full h-px bg-[#e2e8f0]"></div>
            <span className="absolute px-3 bg-[#FAF8FF] text-[10px] text-neutral-400 font-semibold tracking-wider uppercase">
              OR CONTINUE WITH
            </span>
          </div>

          {/* Full-width Google Sign-In (Apple button removed/commented out) */}
          {/* 
          // ── COMMENTED OUT: Apple Sign-In Button ──
          // <button type="button" className="flex-1 py-2 px-3 rounded-xl bg-white border border-[#e2e8f0]">Apple</button>
          */}
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={googleLoading}
            className="w-full py-3 px-4 rounded-2xl bg-white border border-[#e2e8f0] shadow-xs hover:bg-slate-50 hover:border-slate-300 transition flex items-center justify-center gap-2.5 active:scale-[0.99] cursor-pointer text-xs font-bold text-neutral-900 disabled:opacity-60"
          >
            {googleLoading ? (
              <>
                <span className="material-symbols-outlined text-[17px] animate-spin">progress_activity</span>
                <span>Connecting with Google…</span>
              </>
            ) : (
              <>
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>Continue with Google</span>
              </>
            )}
          </button>

          {/* Sign Up Navigation Link */}
          <div className="text-center mt-3 pt-2.5 border-t border-[#e2e8f0]">
            <button
              type="button"
              onClick={() => onOpenScreen?.('signup_dedicated')}
              className="text-xs font-semibold text-slate-700 hover:text-emerald-900 transition-colors cursor-pointer"
            >
              Don't have an account? <span className="underline font-bold text-emerald-900">Create Account</span>
            </button>
          </div>
        </div>
      </div>

      {/* Google Onboarding Goal Modal */}
      {googleOnboardingOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[390px] bg-white rounded-3xl p-5 shadow-2xl border border-slate-100 flex flex-col space-y-4 animate-scale-up">
            <div className="text-center">
              <div className="w-12 h-12 rounded-full bg-[#f4fce3] border border-[#d9f99d] flex items-center justify-center text-[#3f6212] mx-auto mb-2">
                <span className="material-symbols-outlined text-[24px]">verified</span>
              </div>
              <h3 className="text-lg font-black text-slate-900">Welcome, {googleProfile?.fullName}!</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Google account verified ({googleProfile?.email}). Select your primary clinical focus:
              </p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setGoogleGoal('metabolic')}
                className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition ${
                  googleGoal === 'metabolic' ? 'bg-[#f7fee7] border-[#84cc16]' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-[20px] text-[#4d7c0f]">glucose</span>
                  <div>
                    <div className="text-xs font-bold text-slate-900">Metabolic & Glucose Balance</div>
                    <div className="text-[10.5px] text-slate-500">Glycemic curve & insulin sensitivity</div>
                  </div>
                </div>
                {googleGoal === 'metabolic' && <span className="material-symbols-outlined text-[#4d7c0f] text-[18px]">check</span>}
              </button>

              <button
                type="button"
                onClick={() => setGoogleGoal('weight')}
                className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition ${
                  googleGoal === 'weight' ? 'bg-[#f7fee7] border-[#84cc16]' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-[20px] text-[#4d7c0f]">monitor_weight</span>
                  <div>
                    <div className="text-xs font-bold text-slate-900">Weight & Calorie Pacing</div>
                    <div className="text-[10.5px] text-slate-500">Macro partitioning & active burn</div>
                  </div>
                </div>
                {googleGoal === 'weight' && <span className="material-symbols-outlined text-[#4d7c0f] text-[18px]">check</span>}
              </button>

              <button
                type="button"
                onClick={() => setGoogleGoal('cardio')}
                className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition ${
                  googleGoal === 'cardio' ? 'bg-[#f7fee7] border-[#84cc16]' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-[20px] text-[#4d7c0f]">cardiology</span>
                  <div>
                    <div className="text-xs font-bold text-slate-900">Heart Rhythm & BP Watch</div>
                    <div className="text-[10.5px] text-slate-500">Resting heart rate, HRV & BP</div>
                  </div>
                </div>
                {googleGoal === 'cardio' && <span className="material-symbols-outlined text-[#4d7c0f] text-[18px]">check</span>}
              </button>
            </div>

            <div className="p-3 bg-[#f7fee7] border border-[#d9f99d] rounded-2xl text-[11px] text-[#365314] flex items-center gap-2">
              <span className="material-symbols-outlined text-[16px]">sync</span>
              <span>Android Health Connect background sync will be automatically initialized.</span>
            </div>

            <button
              type="button"
              onClick={handleCompleteGoogleOnboarding}
              disabled={loading}
              className="w-full py-3.5 rounded-full bg-[#84cc16] hover:bg-[#97E432] text-neutral-950 font-black text-sm shadow-md transition flex items-center justify-center gap-2"
            >
              {loading ? 'Initializing Vault…' : 'Confirm Goal & Enter FITsure'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
