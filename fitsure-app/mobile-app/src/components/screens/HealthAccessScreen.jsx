import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../services/api';
import { isNative, toNative } from '../../native/nativeBridge';
import { useAuth } from '../../context/AuthContext';
import { AuthShell, ErrorNote } from '../auth/AuthShell';
import { ESSENTIAL_METRICS as ESSENTIALS, enabledMetrics } from '../../utils/healthAccess';

/**
 * Shown right after sign-in. We cannot switch permissions on for the member: we open the phone's
 * Health settings, they turn the data on themselves, and we check again when they come back.
 */
export function HealthAccessScreen({ onContinue }) {
  const { member, nativeTelemetry } = useAuth();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const enabled = useMemo(() => enabledMetrics(nativeTelemetry), [nativeTelemetry]);
  const platform = nativeTelemetry?.platform === 'ios' ? 'ios' : 'android';

  const recheck = useCallback(() => {
    toNative('REQUEST_HEALTH_PERMISSIONS', { memberId: member?.id, permissions: ESSENTIALS.map((e) => e.metric) });
    toNative('REQUEST_NATIVE_TELEMETRY');
  }, [member?.id]);

  // Check again whenever the member returns from the phone's settings.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') toNative('REQUEST_NATIVE_TELEMETRY'); };
    document.addEventListener('visibilitychange', onVisible);
    toNative('REQUEST_NATIVE_TELEMETRY');
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const openSettings = () => toNative('OPEN_HEALTH_SETUP');

  const proceed = async () => {
    setError('');
    setSaving(true);
    try {
      if (enabled.length > 0) {
        await api.updatePhoneHealthConnection({
          provider: platform === 'ios' ? 'apple_health' : 'health_connect',
          platform,
          permissions: enabled,
        });
      }
      onContinue();
    } catch (err) {
      setError(err.message || 'Could not save your choice. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const canContinue = enabled.length > 0 || !isNative;
  return (
    <AuthShell
      step="Step 3 of 3"
      title="Share your health data"
      subtitle="Turn on steps, heart rate and distance in your phone's Health settings. You stay in control and can change this any time."
    >
      <ul className="space-y-2 mb-5">
        {ESSENTIALS.map((e) => {
          const on = enabled.includes(e.metric);
          return (
            <li key={e.metric} className="flex items-center gap-3 rounded-2xl border border-slate-200 p-3">
              <span className="material-symbols-outlined text-[24px] text-[#4d7c0f]">{e.icon}</span>
              <span className="flex-1 font-medium text-slate-900">{e.label}</span>
              <span className={`text-xs font-semibold ${on ? 'text-[#4d7c0f]' : 'text-slate-400'}`}>{on ? 'On' : 'Not on yet'}</span>
            </li>
          );
        })}
      </ul>

      {isNative ? (
        <div className="space-y-3">
          <button type="button" onClick={openSettings} className="w-full h-12 rounded-full bg-[#84cc16] text-[#132205] font-bold">
            Open Health settings
          </button>
          <button type="button" onClick={recheck} className="w-full h-12 rounded-full border border-slate-200 text-slate-700 font-semibold">
            I turned them on, check again
          </button>
        </div>
      ) : (
        <p className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm text-slate-600">
          Phone health data is only available in the FitSure phone app. You can continue and connect your phone later.
        </p>
      )}

      <div className="mt-4 space-y-3">
        <ErrorNote message={error} />
        <button
          type="button"
          onClick={proceed}
          disabled={!canContinue || saving}
          className="w-full h-12 rounded-full bg-slate-900 text-white font-bold disabled:opacity-40"
        >
          {saving ? 'Please wait…' : 'Continue to Home'}
        </button>
        {isNative && enabled.length === 0 && (
          <button type="button" onClick={onContinue} className="w-full text-center text-sm text-slate-500 underline">
            Skip for now
          </button>
        )}
      </div>
    </AuthShell>
  );
}
