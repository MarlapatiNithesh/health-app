import React from 'react';

/** Shared frame for the sign-in, sign-up and password-reset screens. */
export function AuthShell({ title, subtitle, step, onBack, children }) {
  return (
    <div className="min-h-full bg-white px-6 pt-6 pb-10 flex flex-col">
      {onBack ? (
        <button type="button" onClick={onBack} className="self-start mb-4 flex min-h-[44px] items-center gap-1 text-base text-slate-600" aria-label="Back">
          <span className="material-symbols-outlined text-[20px]">arrow_back</span> Back
        </button>
      ) : <div className="h-6" />}
      <div className="mb-6">
        <div className="w-12 h-12 rounded-2xl bg-[#84cc16] flex items-center justify-center mb-4">
          <span className="material-symbols-outlined text-[#132205] text-[26px]">favorite</span>
        </div>
        {step && <p className="mb-1 text-sm font-semibold text-[#4d7c0f]">{step}</p>}
        <h1 className="text-3xl font-bold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-2 text-base text-slate-600">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function Field({ label, type = 'text', value, onChange, autoComplete, placeholder, inputMode, maxLength, right }) {
  return (
    <label className="block">
      <span className="block mb-1 text-sm font-semibold text-slate-700">{label}</span>
      <div className="relative">
        <input
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          inputMode={inputMode}
          maxLength={maxLength}
          className="w-full h-14 rounded-xl border border-slate-300 bg-slate-50 px-4 pr-12 text-lg text-slate-900 outline-none focus:border-[#84cc16] focus:bg-white"
        />
        {right && <div className="absolute inset-y-0 right-3 flex items-center">{right}</div>}
      </div>
    </label>
  );
}

export function PrimaryButton({ loading, children, ...props }) {
  return (
    <button
      type="submit"
      disabled={loading || props.disabled}
      className="w-full h-14 rounded-full bg-[#84cc16] text-[#132205] font-bold text-lg disabled:opacity-60"
      {...props}
    >
      {loading ? 'Please wait…' : children}
    </button>
  );
}

export function ErrorNote({ message }) {
  if (!message) return null;
  return <p role="alert" className="rounded-xl bg-red-50 border border-red-100 px-3 py-2 text-base text-red-700">{message}</p>;
}

export function Divider({ children }) {
  return (
    <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
      <span className="h-px flex-1 bg-slate-200" />{children}<span className="h-px flex-1 bg-slate-200" />
    </div>
  );
}
