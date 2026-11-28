import React, { useState } from 'react';
import { api } from '../../services/api';

export default function ForgotPasswordScreen({ onOpenScreen }) {
  const [step, setStep] = useState('request'); // 'request' | 'reset' | 'success'
  const [email, setEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [devCode, setDevCode] = useState('');

  // Step 1: Request Password Reset Token / Link
  const handleRequestReset = async (e) => {
    if (e) e.preventDefault();
    setError('');

    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please provide a valid registered clinical email.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.forgotPassword({ email: cleanEmail });
      if (res.devResetToken) {
        setDevCode(res.devResetToken);
        setResetToken(res.devResetToken);
      }
      setStep('reset');
    } catch (err) {
      setError(err.message || 'Unable to process reset request. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Submit New Password with Reset Token
  const handleCompleteReset = async (e) => {
    if (e) e.preventDefault();
    setError('');

    if (!resetToken.trim()) {
      setError('Please enter the verification reset token.');
      return;
    }
    if (!newPassword || newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match. Please re-enter.');
      return;
    }

    setLoading(true);
    try {
      await api.resetPassword({ token: resetToken.trim(), newPassword });
      setStep('success');
    } catch (err) {
      setError(err.message || 'Invalid or expired reset token. Please request a new one.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#faf8ff] text-[#131b2e] flex flex-col justify-between font-sans select-none">
      {/* Top Header */}
      <header className="h-14 px-4 flex items-center justify-between shrink-0 z-40 bg-white/90 backdrop-blur-md border-b border-slate-100">
        <button
          type="button"
          onClick={() => onOpenScreen?.('auth')}
          aria-label="Back"
          className="w-10 h-10 flex items-center justify-center rounded-full text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
        >
          <span className="material-symbols-outlined text-[20px]">arrow_back</span>
        </button>
        <h1 className="text-[17px] font-bold tracking-tight text-slate-900">Account Recovery</h1>
        <div className="w-10"></div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-5 pt-4 pb-20 space-y-4">
        {/* Top Sub-Bar & HIPAA Node */}
        <div className="flex items-center justify-between">
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 shadow-xs">
            <span className="w-2 h-2 rounded-full bg-lime-500 animate-pulse"></span>
            <span className="text-[11px] text-slate-600 uppercase tracking-wider font-semibold">HIPAA Identity Node</span>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-lime-50 text-lime-800 border border-lime-200">
            <span className="material-symbols-outlined text-[15px]" style={{ fontVariationSettings: "'FILL' 1" }}>verified_user</span>
            <span className="text-[11px] font-bold">Secure Recovery</span>
          </div>
        </div>

        {/* Center Shield Graphic */}
        <div className="flex flex-col items-center justify-center pt-2">
          <div className="relative flex items-center justify-center">
            <div className="absolute w-24 h-24 rounded-full bg-lime-400/30 blur-xl animate-pulse"></div>
            <div className="relative w-20 h-20 rounded-full bg-[#ecfccb] flex items-center justify-center shadow-md">
              <div className="w-14 h-14 rounded-full bg-white/90 backdrop-blur-md flex items-center justify-center shadow-xs">
                <div className="relative flex items-center justify-center">
                  <span className="material-symbols-outlined text-lime-700 text-[28px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                    enhanced_encryption
                  </span>
                  <span className="material-symbols-outlined text-[#365314] text-[13px] absolute -bottom-1 -right-1 bg-[#bef264] rounded-full p-0.5 shadow-xs">
                    key
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Header Typography */}
        <div className="text-center space-y-1">
          <h2 className="text-[22px] font-black text-slate-900 tracking-tight">
            {step === 'success' ? 'Password Updated!' : step === 'reset' ? 'Create New Password' : 'Reset Medical Password'}
          </h2>
          <p className="text-[13px] text-slate-500 max-w-xs mx-auto leading-relaxed">
            {step === 'success'
              ? 'Your medical vault credentials have been encrypted and saved.'
              : step === 'reset'
              ? 'Enter the verification token sent to your email along with your new password.'
              : 'Enter your registered clinical email to receive an authorization token.'}
          </p>
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold p-3 rounded-2xl flex items-start gap-2 shadow-xs">
            <span className="material-symbols-outlined text-[17px] text-red-600 shrink-0 mt-0.5">warning</span>
            <span>{error}</span>
          </div>
        )}

        {/* STEP 1: Request Reset */}
        {step === 'request' && (
          <form onSubmit={handleRequestReset} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-[12px] text-slate-700 font-bold px-1">Registered Clinical Email</label>
              <div className="relative flex items-center">
                <span className="material-symbols-outlined absolute left-3.5 text-slate-400 text-[18px]">alternate_email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="patient@fitsure.health"
                  required
                  className="w-full pl-11 pr-4 py-3 bg-white rounded-2xl text-[14px] text-slate-900 shadow-xs border border-slate-200 focus:border-[#84cc16] focus:ring-2 focus:ring-[#bef264]/40 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 px-6 rounded-full bg-[#97E432] hover:bg-[#84cc16] text-[#132205] font-extrabold text-[15px] flex items-center justify-center gap-2 shadow-md cursor-pointer disabled:opacity-60"
            >
              {loading ? 'Transmitting Token…' : 'Send Recovery Token'}
              <span className="material-symbols-outlined text-[18px]">send</span>
            </button>
          </form>
        )}

        {/* STEP 2: Enter Token & New Password */}
        {step === 'reset' && (
          <form onSubmit={handleCompleteReset} className="space-y-4">
            {devCode && (
              <div className="p-3 bg-[#f4fce3] border border-[#d9f99d] rounded-2xl text-xs text-[#365314]">
                <div className="font-bold flex items-center gap-1 mb-0.5">
                  <span className="material-symbols-outlined text-[15px]">code</span>
                  <span>Dev Reset Code Auto-Detected:</span>
                </div>
                <code className="bg-white/80 px-2 py-0.5 rounded font-mono text-[11px] block select-all">
                  {devCode}
                </code>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-[12px] text-slate-700 font-bold px-1">Verification Token / Code</label>
              <input
                type="text"
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                placeholder="Enter token from email"
                required
                className="w-full px-4 py-3 bg-white rounded-2xl text-[14px] font-mono text-slate-900 shadow-xs border border-slate-200 focus:border-[#84cc16] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-[12px] text-slate-700 font-bold px-1">New Password (Key)</label>
              <div className="relative flex items-center">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  required
                  className="w-full pl-4 pr-11 py-3 bg-white rounded-2xl text-[14px] text-slate-900 shadow-xs border border-slate-200 focus:border-[#84cc16] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 text-neutral-400 hover:text-neutral-700 p-1"
                >
                  <span className="material-symbols-outlined text-[18px]">
                    {showPassword ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[12px] text-slate-700 font-bold px-1">Confirm New Password</label>
              <input
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                required
                className="w-full px-4 py-3 bg-white rounded-2xl text-[14px] text-slate-900 shadow-xs border border-slate-200 focus:border-[#84cc16] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 px-6 rounded-full bg-[#97E432] hover:bg-[#84cc16] text-[#132205] font-extrabold text-[15px] flex items-center justify-center gap-2 shadow-md cursor-pointer disabled:opacity-60"
            >
              {loading ? 'Updating Credentials…' : 'Update Password & Re-Encrypt Vault'}
              <span className="material-symbols-outlined text-[18px]">lock_reset</span>
            </button>
          </form>
        )}

        {/* STEP 3: Success Screen */}
        {step === 'success' && (
          <div className="p-5 rounded-3xl bg-[#f7fee7] border border-[#d9f99d] text-center space-y-3.5">
            <div className="w-14 h-14 rounded-full bg-[#84cc16] text-[#0f1d03] mx-auto flex items-center justify-center shadow-md">
              <span className="material-symbols-outlined text-[28px] font-bold">check</span>
            </div>
            <h3 className="text-lg font-bold text-slate-900">Password Reset Complete</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Your credentials have been securely updated. You can now log into your FITsure medical portal.
            </p>
            <button
              type="button"
              onClick={() => onOpenScreen?.('auth')}
              className="w-full py-3.5 bg-[#84cc16] hover:bg-[#97E432] text-neutral-900 font-black rounded-full text-sm shadow-md transition cursor-pointer"
            >
              Sign In to FITsure
            </button>
          </div>
        )}

        {/* Footer Back Link */}
        <div className="text-center pt-2">
          <button
            type="button"
            onClick={() => onOpenScreen?.('auth')}
            className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            Remember your credentials? <span className="font-bold text-lime-800 underline">Log In</span>
          </button>
        </div>
      </main>
    </div>
  );
}
