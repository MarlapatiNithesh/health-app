import React, { useState, useEffect, useRef } from 'react';
import { api } from '../../services/api';
import { voiceAlertService } from '../../services/voiceAlertService';

/**
 * Live Emergency SOS & Guardian Auto-Dispatch screen.
 * Automatically dispatches verified email alerts + outbound guardian call triggers,
 * speaks the emergency status aloud via FitSure AI voice, and renders real Medical ID & GPS.
 */
export default function EmergencyCrisisScreen({ onBack, onOpenScreen, symptom = 'emergency_sos' }) {
  const [seconds, setSeconds] = useState(5);
  const [cancelled, setCancelled] = useState(false);
  const [dispatched, setDispatched] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [voiceActive, setVoiceActive] = useState(true);
  const [overview, setOverview] = useState(null);
  const [dispatchResult, setDispatchResult] = useState(null);
  const [coords, setCoords] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const dispatchedRef = useRef(false);

  // Load real Medical ID, emergency number, and care contacts/guardians
  useEffect(() => {
    api.getEmergency()
      .then((res) => setOverview(res))
      .catch(() => {});

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => setCoords({ lat: Number(pos.coords.latitude.toFixed(5)), lng: Number(pos.coords.longitude.toFixed(5)) }),
        () => {},
        { enableHighAccuracy: true, timeout: 4000 },
      );
    }
  }, []);

  const runAutomaticDispatch = async () => {
    if (dispatchedRef.current || cancelled) return;
    dispatchedRef.current = true;
    setDispatching(true);
    setDispatched(true);
    setErrorMsg('');

    try {
      const res = await api.sendEmergencyAlert({
        kind: 'sos',
        symptom,
        ...(coords ? { location: coords } : {}),
      });
      setDispatchResult(res);

      // FitSure AI automatically speaks aloud what emergency was raised and who was called/emailed
      if (voiceActive) {
        voiceAlertService.playChime('emergency');
        const spoken = res?.spokenMessage
          || `Emergency alert sent. Reaching out to your guardian by automated call and verified email now.`;
        voiceAlertService.speak(spoken).catch(() => {});
      }

      // If no server Twilio FROM number is configured yet, trigger device dialer for primary guardian call
      const serverPlacedCall = (res?.notified || []).some((n) => n.channel === 'call' && n.status === 'called');
      if (!serverPlacedCall && res?.autoDialPhone && typeof window !== 'undefined') {
        try {
          window.location.href = `tel:${res.autoDialPhone}`;
        } catch {}
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Could not reach emergency relay.');
    } finally {
      setDispatching(false);
    }
  };

  useEffect(() => {
    if (cancelled || dispatchedRef.current) return undefined;
    if (seconds > 0) {
      const timer = setTimeout(() => setSeconds((s) => s - 1), 1000);
      return () => clearTimeout(timer);
    }
    runAutomaticDispatch();
    return undefined;
  }, [seconds, cancelled]);

  const handleCancel = () => {
    setCancelled(true);
    voiceAlertService.stopSpeech?.();
    if (onBack) onBack();
    else if (onOpenScreen) onOpenScreen('home');
  };

  const emergencyNum = overview?.call?.number || '112';
  const patient = overview?.medicalId?.patient;
  const conditions = overview?.medicalId?.conditions || [];
  const allergies = overview?.medicalId?.allergies || [];
  const targets = overview?.alertTargets || [];
  const notifiedRows = dispatchResult?.notified || [];
  const primaryGuardianPhone = dispatchResult?.autoDialPhone || targets.find((t) => t.phone)?.phone || null;

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-appBg text-charcoal flex flex-col justify-between font-sans select-none overflow-x-hidden">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-xl border-b border-red-100 flex items-center justify-between px-4 h-16 shadow-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Cancel SOS"
            className="w-10 h-10 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-800 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">arrow_back</span>
          </button>
          <div className="flex flex-col">
            <h1 className="text-base font-bold text-red-600 leading-tight">Emergency SOS</h1>
            <span className="text-[11px] text-neutral-500">Auto Email, Guardian Call & AI Voice</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const next = !voiceActive;
              setVoiceActive(next);
              if (!next) voiceAlertService.stopSpeech?.();
              else if (dispatchResult?.spokenMessage) voiceAlertService.speak(dispatchResult.spokenMessage).catch(() => {});
            }}
            className={`w-9 h-9 rounded-full flex items-center justify-center shadow-xs transition-colors cursor-pointer ${
              voiceActive ? 'bg-red-500 text-white animate-pulse' : 'bg-neutral-200 text-neutral-600'
            }`}
            title={voiceActive ? 'Mute FitSure AI voice' : 'Speak alert aloud'}
          >
            <span className="material-symbols-outlined text-[18px]">
              {voiceActive ? 'volume_up' : 'volume_off'}
            </span>
          </button>
          <a
            href={`tel:${emergencyNum}`}
            className="px-3 py-1.5 rounded-full bg-red-600 text-white font-extrabold text-xs shadow-md flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-[15px]">e911_emergency</span>
            <span>{emergencyNum}</span>
          </a>
        </div>
      </header>

      {/* Main Crisis Body */}
      <main className="flex-1 overflow-y-auto px-4 pt-3 pb-28 space-y-3.5">
        <div className="bg-red-600 rounded-2xl p-3.5 text-white shadow-md flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-3 w-3 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-white"></span>
            </span>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-red-100">Priority Level 1</span>
              <h2 className="text-[14px] font-black leading-tight">
                {dispatched ? 'EMERGENCY RELAY ACTIVE' : 'AUTOMATIC SOS DISPATCH'}
              </h2>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-red-700 text-white font-bold text-[10px]">
            {dispatching ? 'Sending…' : dispatched ? 'Sent' : 'Arming'}
          </span>
        </div>

        {/* Countdown / Immediate Trigger Gauge */}
        <div className="bg-white rounded-3xl p-5 shadow-soft border border-red-100 flex flex-col items-center text-center">
          <div className="relative w-36 h-36 flex items-center justify-center">
            <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120">
              <circle cx="60" cy="60" r="50" fill="none" stroke="#fee2e2" strokeWidth="8" />
              <circle
                cx="60"
                cy="60"
                r="50"
                fill="none"
                stroke="#dc2626"
                strokeWidth="8"
                strokeDasharray="314.159"
                strokeDashoffset={dispatched ? 0 : (314.159 * (seconds / 5))}
                strokeLinecap="round"
                className="transition-all duration-1000"
              />
            </svg>
            <div className="absolute flex flex-col items-center">
              <span className="text-[10px] uppercase font-bold text-red-600">
                {dispatched ? 'Dispatched' : 'Auto Dispatch In'}
              </span>
              <span className="text-3xl font-black text-red-600 leading-tight">
                {dispatched ? 'SOS ON' : `${seconds}s`}
              </span>
              <span className="text-[10px] text-neutral-500 font-semibold">Email & Guardian Call</span>
            </div>
          </div>

          {!dispatched && (
            <button
              type="button"
              onClick={runAutomaticDispatch}
              className="mt-3 px-4 py-2 rounded-full bg-red-600 text-white text-xs font-bold shadow-sm cursor-pointer"
            >
              Send & Call Guardian Now
            </button>
          )}

          {primaryGuardianPhone && (
            <a
              href={`tel:${primaryGuardianPhone}`}
              className="mt-3 w-full py-2.5 rounded-full bg-[#97E432] text-neutral-950 font-black text-xs flex items-center justify-center gap-1.5 shadow-glow-lime"
            >
              <span className="material-symbols-outlined text-[16px]">call</span>
              <span>Call Guardian ({primaryGuardianPhone})</span>
            </a>
          )}

          {errorMsg && (
            <p className="text-xs text-red-700 font-semibold mt-2">{errorMsg}</p>
          )}
        </div>

        {/* Real Medical ID & Location */}
        <div className="bg-white rounded-3xl p-4 shadow-soft border border-neutral-100 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px] text-red-600">location_on</span>
              <h3 className="text-xs font-bold text-neutral-900">Medical ID & Live Location</h3>
            </div>
            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
              {coords ? 'GPS Ready' : 'Medical ID'}
            </span>
          </div>
          <div className="bg-neutral-50 p-2.5 rounded-2xl text-xs space-y-1">
            <div className="flex justify-between gap-2">
              <span className="text-neutral-500">Patient:</span>
              <strong className="text-neutral-800 text-right">{patient?.name || 'Member'}</strong>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-neutral-500">Coordinates:</span>
              <strong className="text-neutral-800 text-right">{coords ? `${coords.lat}, ${coords.lng}` : 'Waiting for GPS…'}</strong>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-neutral-500">Medical ID:</span>
              <strong className="text-neutral-800 text-right">
                {[
                  patient?.bloodGroup ? `Blood ${patient.bloodGroup}` : null,
                  allergies.length ? `Allergies: ${allergies.join(', ')}` : null,
                  conditions.length ? conditions.join(', ') : null,
                ].filter(Boolean).join(' · ') || 'Saved in FitSure'}
              </strong>
            </div>
          </div>
        </div>

        {/* Real Guardian / Doctor Responders Notified */}
        <div className="space-y-2">
          <h3 className="text-xs font-black uppercase tracking-wider text-neutral-500 px-1">
            Guardians & Care Team
          </h3>

          {(notifiedRows.length > 0 ? notifiedRows : targets).map((item, idx) => {
            const label = item.name || 'Guardian';
            const sub = item.channel === 'call'
              ? `Automated voice call (${item.phone || 'dialer ready'})`
              : item.channel === 'email'
                ? 'Verified email alert'
                : `${item.role || 'caregiver'}${item.phone ? ` · ${item.phone}` : ''}`;
            const statusText = item.status === 'called'
              ? 'Called'
              : item.status === 'sent'
                ? 'Emailed'
                : item.status === 'skipped_unverified'
                  ? 'Email unverified'
                  : item.status === 'needs_from_number'
                    ? 'Dial Ready'
                    : dispatched ? (item.status || 'Queued') : 'Standby';
            const tone = (item.status === 'sent' || item.status === 'called')
              ? 'text-emerald-700 bg-emerald-50'
              : item.status === 'skipped_unverified'
                ? 'text-amber-700 bg-amber-50'
                : 'text-neutral-700 bg-neutral-100';
            return (
              <div key={`${item.contactId || label}:${item.channel || idx}`} className="bg-white p-3 rounded-2xl border border-neutral-100 shadow-soft flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-neutral-900 truncate">{label}</h4>
                  <p className="text-[10px] text-neutral-500 truncate">{sub}</p>
                </div>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${tone}`}>
                  {statusText}
                </span>
              </div>
            );
          })}

          {notifiedRows.length === 0 && targets.length === 0 && (
            <div className="bg-white p-3 rounded-2xl border border-neutral-100 text-xs text-neutral-500">
              No guardian added yet. Add a guardian in More → CloseOne Guardians so SOS automatically calls and emails them.
            </div>
          )}
        </div>

        {/* Cancel Button */}
        <div className="pt-2">
          <button
            type="button"
            onClick={handleCancel}
            className="w-full py-3.5 bg-neutral-900 hover:bg-black text-white font-black text-xs rounded-full shadow-md flex items-center justify-center gap-2 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">cancel</span>
            <span>{dispatched ? 'Close Emergency Screen' : 'I Am Safe · Cancel Emergency'}</span>
          </button>
        </div>
      </main>
    </div>
  );
}
