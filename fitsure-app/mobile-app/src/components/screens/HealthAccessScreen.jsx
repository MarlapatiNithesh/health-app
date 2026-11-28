import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../services/api';
import { isNative, toNative } from '../../native/nativeBridge';
import { useAuth } from '../../context/AuthContext';
import { AuthShell, ErrorNote } from '../auth/AuthShell';
import { ESSENTIAL_METRICS as ESSENTIALS, enabledMetrics } from '../../utils/healthAccess';

const ROW_HELP = {
  steps: { on: 'Counting your steps', off: 'Not allowed yet' },
  heart_rate: { on: 'Reading your heart rate', off: 'Needs a smart watch or Health Connect' },
  distance: { on: 'Working out how far you walk', off: 'Follows your steps' },
};

/**
 * Step 3 of sign-up. We cannot switch permissions on for the member, and we never pretend to:
 * one big button shows the phone's own "Allow" box, and if the member said "Don't allow" we guide them
 * to the phone setting in plain words, then check again as soon as they come back.
 */
export function HealthAccessScreen({ onContinue }) {
  const { member, nativeTelemetry } = useAuth();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [asked, setAsked] = useState(false);

  const enabled = useMemo(() => enabledMetrics(nativeTelemetry), [nativeTelemetry]);
  const platform = nativeTelemetry?.platform === 'ios' ? 'ios' : 'android';
  const stepsOn = enabled.includes('steps');
  // true in the FitSure app (Health Connect / Apple Health); false in Expo Go, where only the step sensor can be allowed.
  const healthStore = nativeTelemetry?.healthStoreAvailable === true;
  const denied = nativeTelemetry?.healthStatus === 'permission_denied' || nativeTelemetry?.permissionGranted === false;

  // Only re-ask on return from settings when the member had said "Don't allow", so the phone's own box is never re-opened by accident.
  const deniedRef = useRef(false);
  deniedRef.current = denied;

  const askPhone = useCallback(() => {
    setAsked(true);
    toNative('REQUEST_HEALTH_PERMISSIONS', { memberId: member?.id, permissions: ESSENTIALS.map((e) => e.metric) });
  }, [member?.id]);

  // Coming back from the phone's settings: ask the phone again what is allowed now.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && deniedRef.current) {
        toNative('REQUEST_HEALTH_PERMISSIONS', { memberId: member?.id, permissions: ESSENTIALS.map((e) => e.metric) });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    toNative('REQUEST_NATIVE_TELEMETRY');
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [member?.id]);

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

  return (
    <AuthShell
      step="Step 3 of 3"
      title="Let FitSure see your health"
      subtitle="This lets us show your steps, heart rate and distance on your Home page. We only read them. You can turn this off at any time."
    >
      <ul className="mb-6 space-y-3">
        {ESSENTIALS.map((e) => {
          const on = enabled.includes(e.metric);
          return (
            <li key={e.metric} className="flex items-center gap-3 rounded-2xl border border-slate-200 p-4">
              <span className="material-symbols-outlined text-[30px] text-[#4d7c0f]">{e.icon}</span>
              <span className="flex-1">
                <span className="block text-lg font-semibold text-slate-900">{e.label}</span>
                <span className="block text-sm text-slate-600">{on ? ROW_HELP[e.metric].on : ROW_HELP[e.metric].off}</span>
              </span>
              <span className={`flex items-center gap-1 text-base font-bold ${on ? 'text-[#3f6212]' : 'text-slate-500'}`}>
                <span className="material-symbols-outlined text-[22px]">{on ? 'check_circle' : 'radio_button_unchecked'}</span>
                {on ? 'On' : 'Off'}
              </span>
            </li>
          );
        })}
      </ul>

      {isNative ? (
        <div className="space-y-4">
          {!stepsOn && !denied && (
            <>
              <ol className="space-y-2 rounded-2xl bg-slate-50 p-4 text-base text-slate-700">
                <li><b>1.</b> Tap the green button below.</li>
                <li><b>2.</b> A box from your phone will appear.</li>
                <li><b>3.</b> Tap <b>Allow all</b> (or switch on Steps, Heart rate and Distance), then <b>Allow</b>.</li>
              </ol>
              <button type="button" onClick={askPhone} className="h-16 w-full rounded-full bg-[#84cc16] text-xl font-bold text-[#132205]">
                Allow health access
              </button>
            </>
          )}

          {!stepsOn && denied && (
            <>
              <div className="rounded-2xl bg-amber-50 p-4 text-base text-amber-900">
                <p className="font-bold">Your phone did not allow it yet.</p>
                {healthStore ? (
                  <ol className="mt-2 space-y-1">
                    <li><b>1.</b> Tap <b>Open Health Connect</b> below.</li>
                    <li><b>2.</b> Switch on <b>Allow all</b>.</li>
                    <li><b>3.</b> Come back here. We will check by ourselves.</li>
                  </ol>
                ) : (
                  <ol className="mt-2 space-y-1">
                    <li><b>1.</b> Tap <b>Open phone settings</b> below.</li>
                    <li><b>2.</b> Tap <b>Permissions</b>.</li>
                    <li><b>3.</b> Tap <b>Physical activity</b>, then <b>Allow</b>.</li>
                    <li><b>4.</b> Come back here. We will check by ourselves.</li>
                  </ol>
                )}
              </div>
              <button type="button" onClick={() => toNative(healthStore ? 'OPEN_HEALTH_SETUP' : 'OPEN_APP_SETTINGS')} className="h-16 w-full rounded-full bg-[#84cc16] text-xl font-bold text-[#132205]">
                {healthStore ? 'Open Health Connect' : 'Open phone settings'}
              </button>
              <button type="button" onClick={askPhone} className="h-14 w-full rounded-full border border-slate-300 text-lg font-semibold text-slate-700">
                I did it, check again
              </button>
            </>
          )}

          {stepsOn && (
            <p className="rounded-2xl bg-[#f7fee7] p-4 text-lg font-semibold text-[#365314]">
              Steps are on. Thank you.
            </p>
          )}

          {stepsOn && !enabled.includes('heart_rate') && (
            <div className="rounded-2xl border border-slate-200 p-4 text-base text-slate-700">
              <p className="font-semibold text-slate-900">Want your heart rate too?</p>
              <p className="mt-1">{healthStore ? 'Open Health Connect and switch on Heart rate for FitSure. A smart watch or Fit app must be saving it.' : 'Connect a smart watch, or open Health Connect and allow heart rate for FitSure.'}</p>
              <button type="button" onClick={() => toNative('OPEN_HEALTH_SETUP')} className="mt-3 h-12 w-full rounded-full border border-slate-300 text-base font-semibold text-slate-700">
                Open Health Connect
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-base text-slate-600">
          Phone health data is only available in the FitSure phone app. You can continue and connect your phone later.
        </p>
      )}

      <div className="mt-6 space-y-3">
        <ErrorNote message={error} />
        <button
          type="button"
          onClick={proceed}
          disabled={(isNative && !stepsOn) || saving}
          className="h-14 w-full rounded-full bg-slate-900 text-lg font-bold text-white disabled:opacity-40"
        >
          {saving ? 'Please wait…' : 'Continue to Home'}
        </button>
        {isNative && !stepsOn && (
          <button type="button" onClick={onContinue} className="min-h-[44px] w-full text-center text-base text-slate-600 underline">
            {asked || denied ? 'Not now. I will do this later' : 'Skip for now'}
          </button>
        )}
      </div>
    </AuthShell>
  );
}
