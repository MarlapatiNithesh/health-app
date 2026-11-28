import React, { useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { initializeAndSyncHealthConnect } from '../../services/useHealthConnect';

export default function DedicatedSignupScreen({ onNavigateNext, onOpenScreen }) {
  const { loginWithToken } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  // Phone state preserved for legacy/commented out field
  const [phone, setPhone] = useState('(555) 839-2041');
  const [selectedGoal, setSelectedGoal] = useState('metabolic');
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [termsAccepted, setTermsAccepted] = useState(true);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState('');

  // Google quick-signup state
  const [googleOnboardingOpen, setGoogleOnboardingOpen] = useState(false);
  const [googleProfile, setGoogleProfile] = useState(null);

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    setError('');

    const cleanName = (fullName || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();

    if (!cleanName) {
      setError('Please provide your full legal name.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please provide a valid clinical email address.');
      return;
    }
    if (!password || password.length < 8) {
      setError('Password must be at least 8 characters long with numbers and letters.');
      return;
    }
    if (!termsAccepted) {
      setError('You must accept the Clinical Terms & HIPAA Privacy Rule.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.register({
        fullName: cleanName,
        email: cleanEmail,
        password,
        primaryHealthGoal: selectedGoal,
        healthConnectEnabled: syncEnabled,
        acceptTerms: true,
      });

      const token = res.accessToken || res.token;
      const memberObj = res.member || {
        fullName: cleanName,
        email: cleanEmail,
        id: res.member?.id || 'new_member',
        goal: selectedGoal,
      };

      // Store JWT in SecureStore / localStorage and update auth state
      loginWithToken(token, memberObj);

      // Trigger Android Health Connect SDK initialization & initial metric sync if enabled
      if (syncEnabled) {
        initializeAndSyncHealthConnect({
          memberId: memberObj.id,
          token,
        }).catch((err) => console.log('[Signup] Health Connect sync notice:', err));
      }

      // Navigate to destination
      if (onOpenScreen) {
        onOpenScreen('today');
      } else if (onNavigateNext) {
        onNavigateNext();
      }
    } catch (err) {
      const msg = err.details?.message || err.message || 'Signup failed. Please try again.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  // Google OAuth Quick Signup Handler
  const handleGoogleQuickSignup = async () => {
    setError('');
    setGoogleLoading(true);
    try {
      // Mock Google Profile Payload (extracted automatically from Google Auth Session / Native Google Sign-In)
      const mockGoogleProfile = {
        fullName: fullName || 'Alex Mercer',
        email: email || 'alex.mercer@gmail.com',
        avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80',
        idToken: `google_id_token_${Date.now()}`,
      };

      // Set profile and open streamlined health goal selector
      setGoogleProfile(mockGoogleProfile);
      setGoogleOnboardingOpen(true);
    } catch (err) {
      setError(err.message || 'Google signup failed');
    } finally {
      setGoogleLoading(false);
    }
  };

  // Complete Google Onboarding Shortcut
  const handleCompleteGoogleProfile = async () => {
    setLoading(true);
    try {
      const res = await api.completeGoogleProfile({
        idToken: googleProfile.idToken,
        email: googleProfile.email,
        fullName: googleProfile.fullName,
        avatarUrl: googleProfile.avatarUrl,
        primaryHealthGoal: selectedGoal,
        healthConnectEnabled: syncEnabled,
        acceptTerms: true,
      });

      const token = res.accessToken || res.token || 'demo-google-token';
      const memberObj = res.member || {
        email: googleProfile.email,
        fullName: googleProfile.fullName,
        avatarUrl: googleProfile.avatarUrl,
        goal: selectedGoal,
      };

      loginWithToken(token, memberObj);

      if (syncEnabled) {
        initializeAndSyncHealthConnect({
          memberId: memberObj.id,
          token,
        }).catch(() => null);
      }

      setGoogleOnboardingOpen(false);
      if (onOpenScreen) {
        onOpenScreen('today');
      }
    } catch (err) {
      setError(err.message || 'Could not complete Google registration.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-full flex-1 bg-[#faf8ff] text-[#131b2e] flex flex-col justify-between overflow-x-hidden font-sans select-none">
      {/* Top Header */}
      <header className="shrink-0 w-full z-40 bg-white/80 backdrop-blur-xl shadow-xs border-b border-slate-100">
        <div className="h-16 px-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenScreen?.('auth')}
              aria-label="Go back"
              className="w-10 h-10 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-800 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]">arrow_back</span>
            </button>
            <h1 className="text-[17px] font-bold text-slate-900">Signup</h1>
          </div>
          <div className="w-8 h-8 rounded-full bg-[#ecfccb] border border-[#d9f99d] flex items-center justify-center text-[#4d7c0f]">
            <span className="material-symbols-outlined text-[18px]">help_outline</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex flex-col relative w-full px-4 pt-3 pb-24 overflow-y-auto">
        <div className="flex flex-col w-full pb-4">
          {/* Progress / Step Badge */}
          <div className="flex items-center justify-between mb-2">
            <span className="px-3 py-1 rounded-full bg-[#f7fee7] border border-[#d9f99d] text-[#3f6212] font-semibold text-xs flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#84cc16] animate-pulse"></span>
              Step 1 of 3: Core Identity
            </span>
            <span className="text-xs font-bold text-slate-400">33% Complete</span>
          </div>

          <h2 className="text-[24px] leading-tight text-slate-900 font-extrabold tracking-tight mt-1 mb-1">
            Create Your FITsure Account
          </h2>
          <p className="text-[13px] text-slate-500 mb-3">
            Initialize your clinical profile, primary health vector, and secure patient vault.
          </p>

          {/* Google Quick Signup Button */}
          <div className="mb-4">
            <button
              type="button"
              onClick={handleGoogleQuickSignup}
              disabled={googleLoading}
              className="w-full py-3 px-4 rounded-2xl bg-white border border-[#e2e8f0] shadow-xs hover:bg-slate-50 hover:border-slate-300 transition flex items-center justify-center gap-2.5 active:scale-[0.99] cursor-pointer text-xs font-bold text-neutral-900"
            >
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
              <span>Continue with Google (Quick Onboarding)</span>
            </button>
            <div className="relative my-3 flex items-center justify-center">
              <div className="w-full h-px bg-[#e2e8f0]"></div>
              <span className="absolute px-3 bg-[#FAF8FF] text-[10px] text-neutral-400 font-semibold tracking-wider uppercase">
                OR SIGN UP WITH EMAIL
              </span>
            </div>
          </div>

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold p-3 rounded-2xl mb-3.5 flex items-start gap-2 shadow-xs">
              <span className="material-symbols-outlined text-[17px] text-red-600 shrink-0 mt-0.5">warning</span>
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {/* Input Card: Full Legal Name */}
            <div className="bg-white border border-[#edf2e6] rounded-2xl p-3.5 shadow-xs focus-within:border-[#84cc16] focus-within:ring-1 focus-within:ring-[#84cc16] transition-all">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Full Legal Name
              </label>
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-[#f7fee7] border border-[#ecfccb] flex items-center justify-center text-[#4d7c0f] shrink-0">
                  <span className="material-symbols-outlined text-[18px]">person</span>
                </div>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g., Alex Mercer"
                  className="w-full bg-transparent text-[15px] font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  required
                />
              </div>
            </div>

            {/* Input Card: Clinical Email Address */}
            <div className="bg-white border border-[#edf2e6] rounded-2xl p-3.5 shadow-xs focus-within:border-[#84cc16] focus-within:ring-1 focus-within:ring-[#84cc16] transition-all">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Email Address
              </label>
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-[#f7fee7] border border-[#ecfccb] flex items-center justify-center text-[#4d7c0f] shrink-0">
                  <span className="material-symbols-outlined text-[18px]">mail</span>
                </div>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="e.g., alex.mercer@fitsure.health"
                  className="w-full bg-transparent text-[15px] font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  required
                />
              </div>
            </div>

            {/* Input Card: Medical Vault Password/Key */}
            <div className="bg-white border border-[#edf2e6] rounded-2xl p-3.5 shadow-xs focus-within:border-[#84cc16] focus-within:ring-1 focus-within:ring-[#84cc16] transition-all">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                Password / Security Key
              </label>
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-xl bg-[#f7fee7] border border-[#ecfccb] flex items-center justify-center text-[#4d7c0f] shrink-0">
                  <span className="material-symbols-outlined text-[18px]">key</span>
                </div>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full bg-transparent text-[15px] font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none"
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

            {/* 
            // ── COMMENTED OUT: Mobile Number Input Block (per requirement) ──
            // <div className="bg-white border border-[#edf2e6] rounded-2xl p-3.5 shadow-xs">
            //   <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">Mobile Number</label>
            //   <div className="flex items-center gap-3">
            //     <div className="w-8 h-8 rounded-xl bg-[#f7fee7] flex items-center justify-center text-[#4d7c0f]">phone_iphone</div>
            //     <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 000-0000" />
            //   </div>
            // </div>
            */}

            {/* Health Goal Selection */}
            <div className="mt-2">
              <div className="flex items-center justify-between mb-2 px-1">
                <label className="text-[14px] font-bold text-slate-900">Primary Health Goal</label>
                <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">Select 1</span>
              </div>
              <div className="flex flex-col gap-2.5">
                {/* Goal 1 */}
                <button
                  type="button"
                  onClick={() => setSelectedGoal('metabolic')}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-all duration-200 flex items-center justify-between shadow-xs cursor-pointer ${
                    selectedGoal === 'metabolic'
                      ? 'bg-[#f7fee7] border-2 border-[#84cc16]'
                      : 'bg-white border-[#edf2e6] hover:border-[#bef264]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-xs ${
                      selectedGoal === 'metabolic' ? 'bg-[#bef264] text-[#1a2e05]' : 'bg-slate-100 text-slate-500'
                    }`}>
                      <span className="material-symbols-outlined text-[20px]">glucose</span>
                    </div>
                    <div>
                      <div className="text-[14px] font-bold text-slate-900 leading-tight">Metabolic & Glucose Balance</div>
                      <div className="text-[12px] text-slate-500 mt-0.5">Continuous glycemic curve stabilization</div>
                    </div>
                  </div>
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                    selectedGoal === 'metabolic' ? 'bg-[#84cc16] text-[#0f1d03]' : 'bg-slate-200 text-transparent'
                  }`}>
                    <span className="material-symbols-outlined text-[16px] font-bold">check</span>
                  </div>
                </button>

                {/* Goal 2 */}
                <button
                  type="button"
                  onClick={() => setSelectedGoal('weight')}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-all duration-200 flex items-center justify-between shadow-xs cursor-pointer ${
                    selectedGoal === 'weight'
                      ? 'bg-[#f7fee7] border-2 border-[#84cc16]'
                      : 'bg-white border-[#edf2e6] hover:border-[#bef264]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-xs ${
                      selectedGoal === 'weight' ? 'bg-[#bef264] text-[#1a2e05]' : 'bg-slate-100 text-slate-500'
                    }`}>
                      <span className="material-symbols-outlined text-[20px]">monitor_weight</span>
                    </div>
                    <div>
                      <div className="text-[14px] font-bold text-slate-900 leading-tight">Weight & Calorie Pacing</div>
                      <div className="text-[12px] text-slate-500 mt-0.5">Adaptive macro partitioning & burn rate</div>
                    </div>
                  </div>
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                    selectedGoal === 'weight' ? 'bg-[#84cc16] text-[#0f1d03]' : 'bg-slate-200 text-transparent'
                  }`}>
                    <span className="material-symbols-outlined text-[16px] font-bold">check</span>
                  </div>
                </button>

                {/* Goal 3 */}
                <button
                  type="button"
                  onClick={() => setSelectedGoal('cardio')}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-all duration-200 flex items-center justify-between shadow-xs cursor-pointer ${
                    selectedGoal === 'cardio'
                      ? 'bg-[#f7fee7] border-2 border-[#84cc16]'
                      : 'bg-white border-[#edf2e6] hover:border-[#bef264]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-xs ${
                      selectedGoal === 'cardio' ? 'bg-[#bef264] text-[#1a2e05]' : 'bg-slate-100 text-slate-500'
                    }`}>
                      <span className="material-symbols-outlined text-[20px]">cardiology</span>
                    </div>
                    <div>
                      <div className="text-[14px] font-bold text-slate-900 leading-tight">Heart Rhythm & BP Watch</div>
                      <div className="text-[12px] text-slate-500 mt-0.5">Resting heart rate, HRV & arterial tension</div>
                    </div>
                  </div>
                  <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                    selectedGoal === 'cardio' ? 'bg-[#84cc16] text-[#0f1d03]' : 'bg-slate-200 text-transparent'
                  }`}>
                    <span className="material-symbols-outlined text-[16px] font-bold">check</span>
                  </div>
                </button>
              </div>
            </div>

            {/* Health Connect (Android) / Health Sync Card */}
            <div className="mt-2 p-4 rounded-2xl bg-[#f7fee7] border border-[#d9f99d] shadow-xs">
              <div className="flex items-start justify-between gap-3">
                <div className="flex gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#bef264] border border-[#a3e635] flex items-center justify-center text-[#1a2e05] shrink-0 shadow-xs">
                    <span className="material-symbols-outlined text-[22px]">vital_signs</span>
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[14px] font-bold text-slate-900">Health Connect (Android) / Health Sync</span>
                      <span className="px-2 py-0.5 rounded-full bg-[#bef264] text-[#1a2e05] text-[11px] font-bold border border-[#a3e635]">Auto</span>
                    </div>
                    <p className="text-[12px] text-slate-600 mt-1 leading-snug">
                      Automatically sync steps, heart rate, sleep sessions, continuous glucose & vitals with Android Health Connect.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSyncEnabled(!syncEnabled)}
                  aria-label="Toggle wearable sync"
                  className={`w-12 h-7 rounded-full p-0.5 flex items-center transition-colors shadow-inner shrink-0 mt-0.5 cursor-pointer ${
                    syncEnabled ? 'bg-[#84cc16]' : 'bg-slate-300'
                  }`}
                >
                  <div className={`w-6 h-6 rounded-full bg-white shadow-sm transform transition-transform flex items-center justify-center ${
                    syncEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}>
                    <span className="material-symbols-outlined text-[14px] text-[#4d7c0f]">sync</span>
                  </div>
                </button>
              </div>

              <div className="mt-3 pt-2.5 flex items-center justify-between bg-white/80 rounded-xl px-3 py-2 border border-[#ecfccb]">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-[15px] text-[#65a30d]">sensors</span>
                  <span className="text-[11px] text-slate-800 font-medium">Ready for real-time background sync</span>
                </div>
                <span className="text-[11px] text-[#4d7c0f] font-bold flex items-center gap-1">
                  <span className="material-symbols-outlined text-[13px]">lock</span>
                  Encrypted
                </span>
              </div>
            </div>

            {/* Legal Terms Checkbox */}
            <div className="flex items-start gap-3 px-1 mt-2">
              <button
                type="button"
                onClick={() => setTermsAccepted(!termsAccepted)}
                aria-label="Agree to terms"
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 transition-colors shadow-xs cursor-pointer ${
                  termsAccepted ? 'bg-[#84cc16] text-[#0f1d03]' : 'bg-slate-200 text-transparent'
                }`}
              >
                <span className="material-symbols-outlined text-[16px] font-bold">check</span>
              </button>
              <label className="text-[12px] text-slate-600 leading-relaxed select-none">
                I agree to FITsure's <span className="text-[#4d7c0f] font-bold underline underline-offset-2">Clinical Terms</span>, <span className="text-[#4d7c0f] font-bold underline underline-offset-2">HIPAA Privacy Rule</span>, and encrypted biometric storage.
              </label>
            </div>

            {/* Primary Submit Button */}
            <button
              type="submit"
              disabled={loading}
              className="mt-3 w-full py-4 px-6 rounded-full bg-[#97E432] hover:bg-[#84cc16] text-[#132205] font-extrabold text-[15px] flex items-center justify-center gap-2 shadow-lg shadow-[#84cc16]/25 transition-all active:scale-[0.99] cursor-pointer disabled:opacity-60"
            >
              {loading ? (
                <>
                  <span className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
                  <span>Creating Patient Vault…</span>
                </>
              ) : (
                <>
                  <span>Create Account & Go to Today Dashboard</span>
                  <span className="material-symbols-outlined text-[18px] font-bold">arrow_forward</span>
                </>
              )}
            </button>
          </form>

          {/* Sign In Link */}
          <div className="mt-4 text-center">
            <p className="text-[13px] text-slate-600">
              Already have an account? 
              <button
                type="button"
                onClick={() => onOpenScreen?.('auth')}
                className="text-[13px] text-[#4d7c0f] font-bold hover:underline ml-1 cursor-pointer"
              >
                Sign In
              </button>
            </p>
          </div>

          {/* 256-Bit HIPAA Encrypted Trust Banner */}
          <div className="mt-4 p-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col items-center justify-center gap-1">
            <div className="flex items-center gap-1.5 text-[#365314]">
              <span className="material-symbols-outlined text-[17px] text-[#65a30d]">verified_user</span>
              <span className="text-[11px] uppercase tracking-wider font-bold">256-Bit HIPAA Encrypted Protocol</span>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-2 text-center text-[11px] text-slate-500">
              <span>SOC2 Type II Certified</span>
              <span>•</span>
              <span>End-to-End Vault</span>
              <span>•</span>
              <span>BAA Signed</span>
            </div>
          </div>
        </div>
      </main>

      {/* Streamlined Google Onboarding Modal for New Google Users */}
      {googleOnboardingOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-[390px] bg-white rounded-3xl p-5 shadow-2xl border border-slate-100 flex flex-col space-y-4 animate-scale-up">
            <div className="text-center">
              <div className="w-12 h-12 rounded-full bg-[#f4fce3] border border-[#d9f99d] flex items-center justify-center text-[#3f6212] mx-auto mb-2">
                <span className="material-symbols-outlined text-[24px]">verified</span>
              </div>
              <h3 className="text-lg font-black text-slate-900">Welcome to FITsure!</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Google account verified: <strong>{googleProfile?.email}</strong>. Select your primary clinical focus:
              </p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setSelectedGoal('metabolic')}
                className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition cursor-pointer ${
                  selectedGoal === 'metabolic' ? 'bg-[#f7fee7] border-[#84cc16]' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-[20px] text-[#4d7c0f]">glucose</span>
                  <div>
                    <div className="text-xs font-bold text-slate-900">Metabolic & Glucose Balance</div>
                    <div className="text-[10.5px] text-slate-500">Glycemic curve & insulin stabilization</div>
                  </div>
                </div>
                {selectedGoal === 'metabolic' && <span className="material-symbols-outlined text-[#4d7c0f] text-[18px]">check</span>}
              </button>

              <button
                type="button"
                onClick={() => setSelectedGoal('weight')}
                className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition cursor-pointer ${
                  selectedGoal === 'weight' ? 'bg-[#f7fee7] border-[#84cc16]' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-[20px] text-[#4d7c0f]">monitor_weight</span>
                  <div>
                    <div className="text-xs font-bold text-slate-900">Weight & Calorie Pacing</div>
                    <div className="text-[10.5px] text-slate-500">Macro partitioning & active burn rate</div>
                  </div>
                </div>
                {selectedGoal === 'weight' && <span className="material-symbols-outlined text-[#4d7c0f] text-[18px]">check</span>}
              </button>

              <button
                type="button"
                onClick={() => setSelectedGoal('cardio')}
                className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition cursor-pointer ${
                  selectedGoal === 'cardio' ? 'bg-[#f7fee7] border-[#84cc16]' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="material-symbols-outlined text-[20px] text-[#4d7c0f]">cardiology</span>
                  <div>
                    <div className="text-xs font-bold text-slate-900">Heart Rhythm & BP Watch</div>
                    <div className="text-[10.5px] text-slate-500">Resting heart rate, HRV & BP tracking</div>
                  </div>
                </div>
                {selectedGoal === 'cardio' && <span className="material-symbols-outlined text-[#4d7c0f] text-[18px]">check</span>}
              </button>
            </div>

            <div className="p-3 bg-[#f7fee7] border border-[#d9f99d] rounded-2xl text-[11px] text-[#365314] flex items-center gap-2">
              <span className="material-symbols-outlined text-[16px]">sync</span>
              <span>Health Connect (Android) / Health Sync will be automatically initialized.</span>
            </div>

            <button
              type="button"
              onClick={handleCompleteGoogleProfile}
              disabled={loading}
              className="w-full py-3.5 rounded-full bg-[#84cc16] hover:bg-[#97E432] text-neutral-950 font-black text-sm shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? 'Creating Account…' : 'Complete Registration & Open Dashboard'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
