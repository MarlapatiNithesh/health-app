import React, { useCallback, useEffect, useState } from 'react';

// Shared pieces for screens used mostly by people over 60: big text, big buttons, high contrast,
// plain words, and every status shown as an icon AND a word (never colour alone).

/** Loads data once, lets the screen reload it, and keeps loading/error state in one place. */
export function useLoad(fetcher, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fetcher());
      setError('');
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

export const Page = ({ children }) => <div className="px-5 pt-5 pb-10 space-y-6 text-slate-900">{children}</div>;

export function Title({ children, sub }) {
  return (
    <header>
      <h1 className="text-[28px] leading-tight font-extrabold">{children}</h1>
      {sub && <p className="mt-1 text-lg text-slate-700">{sub}</p>}
    </header>
  );
}

/** Top of a screen opened from another screen: a big Back button and the title. */
export function SubHeader({ title, sub, onBack }) {
  return (
    <header className="space-y-3">
      <button type="button" onClick={onBack} className="flex min-h-[52px] items-center gap-2 rounded-2xl border-2 border-slate-400 px-4 text-lg font-bold">
        <span className="material-symbols-outlined text-[26px]" aria-hidden="true">arrow_back</span>
        Back
      </button>
      <Title sub={sub}>{title}</Title>
    </header>
  );
}

export const SectionTitle = ({ children }) => <h2 className="text-[22px] font-bold">{children}</h2>;

export const Card = ({ children, className = '' }) => (
  <section className={`rounded-3xl border-2 border-slate-200 bg-white p-5 ${className}`}>{children}</section>
);

const BUTTON_STYLES = {
  primary: 'bg-[#84cc16] text-[#132205] border-[#65a30d]',
  secondary: 'bg-white text-slate-900 border-slate-400',
  danger: 'bg-red-700 text-white border-red-800',
  dark: 'bg-slate-900 text-white border-slate-900',
};

export function BigButton({ variant = 'primary', icon, children, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`min-h-[56px] w-full rounded-2xl border-2 px-5 text-lg font-bold flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] ${BUTTON_STYLES[variant]} ${className}`}
      {...props}
    >
      {icon && <span className="material-symbols-outlined text-[26px]" aria-hidden="true">{icon}</span>}
      {children}
    </button>
  );
}

const LEVELS = {
  good: { icon: 'check_circle', cls: 'bg-green-100 text-green-900 border-green-300' },
  watch: { icon: 'warning', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  high: { icon: 'arrow_upward', cls: 'bg-orange-100 text-orange-900 border-orange-400' },
  low: { icon: 'arrow_downward', cls: 'bg-blue-100 text-blue-900 border-blue-300' },
  urgent: { icon: 'error', cls: 'bg-red-100 text-red-900 border-red-400' },
  taken: { icon: 'check_circle', cls: 'bg-green-100 text-green-900 border-green-300' },
  missed: { icon: 'cancel', cls: 'bg-red-100 text-red-900 border-red-300' },
  skipped: { icon: 'remove_circle', cls: 'bg-slate-100 text-slate-800 border-slate-300' },
  due: { icon: 'notifications_active', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
  upcoming: { icon: 'schedule', cls: 'bg-slate-100 text-slate-800 border-slate-300' },
  snoozed: { icon: 'snooze', cls: 'bg-blue-100 text-blue-900 border-blue-300' },
  info: { icon: 'info', cls: 'bg-slate-100 text-slate-800 border-slate-300' },
};

/** A status as icon + words, so it never relies on colour alone. */
export function StatusBadge({ level = 'info', children }) {
  const style = LEVELS[level] ?? LEVELS.info;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3 py-1 text-base font-bold ${style.cls}`}>
      <span className="material-symbols-outlined text-[20px]" aria-hidden="true">{style.icon}</span>
      {children}
    </span>
  );
}

export function Loading({ text = 'Loading…' }) {
  return <p className="py-10 text-center text-lg text-slate-700" role="status">{text}</p>;
}

export function ErrorBox({ message, onRetry }) {
  if (!message) return null;
  return (
    <div role="alert" className="rounded-2xl border-2 border-red-300 bg-red-50 p-4 text-lg text-red-900">
      <p className="font-semibold">{message}</p>
      {onRetry && <BigButton variant="secondary" className="mt-3" onClick={onRetry}>Try again</BigButton>}
    </div>
  );
}

export function Empty({ icon = 'inbox', title, text, action }) {
  return (
    <div className="rounded-3xl border-2 border-dashed border-slate-300 p-6 text-center">
      <span className="material-symbols-outlined text-[44px] text-slate-500" aria-hidden="true">{icon}</span>
      <p className="mt-2 text-xl font-bold">{title}</p>
      {text && <p className="mt-1 text-lg text-slate-700">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Large pill buttons to switch between a few views. */
export function Segmented({ value, onChange, options }) {
  return (
    <div role="tablist" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-[52px] rounded-2xl border-2 text-lg font-bold ${value === o.value ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-900 border-slate-400'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A bottom sheet for forms and confirmations, with a large close button. */
export function Sheet({ open, title, onClose, children }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-[430px] max-h-[92vh] overflow-y-auto rounded-t-[32px] bg-white p-5 pb-8">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-2xl font-extrabold">{title}</h2>
          <button type="button" onClick={onClose} className="min-h-[48px] rounded-xl border-2 border-slate-400 px-4 text-lg font-bold">Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function LabeledInput({ label, hint, value, onChange, type = 'text', inputMode, placeholder, maxLength }) {
  return (
    <label className="block">
      <span className="mb-1 block text-lg font-bold">{label}</span>
      {hint && <span className="mb-1 block text-base text-slate-700">{hint}</span>}
      <input
        type={type}
        inputMode={inputMode}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        className="h-14 w-full rounded-2xl border-2 border-slate-400 bg-white px-4 text-xl text-slate-900 outline-none focus:border-[#4d7c0f]"
      />
    </label>
  );
}

export function useToast() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return undefined;
    const t = setTimeout(() => setMessage(''), 3500);
    return () => clearTimeout(t);
  }, [message]);
  const toast = message ? (
    <div role="status" className="fixed bottom-24 left-1/2 z-50 w-[calc(100%-40px)] max-w-[390px] -translate-x-1/2 rounded-2xl bg-slate-900 px-5 py-4 text-center text-lg font-semibold text-white shadow-xl">
      {message}
    </div>
  ) : null;
  return [setMessage, toast];
}
