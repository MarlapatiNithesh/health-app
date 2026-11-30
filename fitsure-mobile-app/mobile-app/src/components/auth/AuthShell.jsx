import React from 'react';

// One look for every getting-started screen: big plain text, one thing per screen, a clear "Step n of 5" and a back arrow.
export const TOTAL_STEPS = 5;

export function AuthShell({ step, title, subtitle, onBack, children }) {
  return (
    <div className="min-h-full flex-1 w-full max-w-[430px] mx-auto bg-[#F7F8FA] text-neutral-900 select-none flex flex-col">
      <div className="px-5 pt-5 pb-2">
        <div className="flex items-center gap-3">
          {onBack ? (
            <button type="button" onClick={onBack} aria-label="Back" className="w-10 h-10 rounded-full bg-white border border-neutral-200 flex items-center justify-center cursor-pointer active:scale-95">
              <span className="material-symbols-outlined text-[22px]">arrow_back</span>
            </button>
          ) : <span className="w-10 h-10" />}
          {step ? (
            <div className="flex-1">
              <p className="text-[11px] font-bold text-[#4d7c0f]">Step {step} of {TOTAL_STEPS}</p>
              <div className="mt-1 flex gap-1.5">
                {Array.from({ length: TOTAL_STEPS }, (_, i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < step ? 'bg-[#97E432]' : 'bg-neutral-200'}`} />)}
              </div>
            </div>
          ) : <div className="flex-1" />}
        </div>
        <h1 className="text-2xl font-black text-neutral-900 mt-5 leading-tight">{title}</h1>
        {subtitle && <p className="text-sm text-neutral-500 leading-snug mt-1.5">{subtitle}</p>}
      </div>
      <div className="px-5 pb-10 pt-3 space-y-4 flex-1">{children}</div>
    </div>
  );
}

export function Field({ label, icon, type = 'text', value, onChange, placeholder, autoComplete, inputMode, right }) {
  return (
    <label className="block bg-white rounded-2xl border border-neutral-200 px-4 py-3 focus-within:border-[#97E432] focus-within:ring-2 focus-within:ring-[#97E432]/20">
      <span className="block text-xs font-bold text-neutral-500 mb-1">{label}</span>
      <span className="flex items-center gap-3">
        {icon && <span className="material-symbols-outlined text-[22px] text-neutral-400">{icon}</span>}
        <input
          type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete={autoComplete} inputMode={inputMode}
          autoCapitalize={type === 'email' ? 'none' : undefined}
          className="w-full bg-transparent text-base font-semibold text-neutral-900 placeholder:text-neutral-300 focus:outline-none"
        />
        {right}
      </span>
    </label>
  );
}

export const ErrorNote = ({ message }) => (message ? (
  <p className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm font-bold text-red-700 leading-snug">{message}</p>
) : null);

export const PrimaryButton = ({ children, loading, disabled, onClick, type = 'submit' }) => (
  <button type={type} onClick={onClick} disabled={loading || disabled} className="w-full h-14 rounded-2xl bg-[#97E432] text-neutral-950 font-black text-base flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition disabled:opacity-50">
    {loading ? 'Please wait…' : children}
  </button>
);
