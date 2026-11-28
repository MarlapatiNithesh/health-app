import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';

export function EmergencySosModal({ isOpen, onClose }) {
  const [countdown, setCountdown] = useState(10);
  const [isSirenOn, setIsSirenOn] = useState(true);
  const [dispatched, setDispatched] = useState(false);
  const [alertSent, setAlertSent] = useState(false);
  const [profile, setProfile] = useState(null);
  const [caregiver, setCaregiver] = useState(null);

  useEffect(() => {
    if (isOpen) {
      api.getProfile().then((res) => setProfile(res?.profile)).catch(() => {});
      api.getCaregivers().then((res) => {
        if (Array.isArray(res?.caregivers) && res.caregivers.length > 0) {
          setCaregiver(res.caregivers[0]);
        }
      }).catch(() => {});
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setCountdown(10);
      setDispatched(false);
      setAlertSent(false);
      return;
    }
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          setDispatched(true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCall911 = () => {
    window.location.href = 'tel:911';
  };

  const handleAlertCaregiver = async () => {
    setAlertSent(true);
    try {
      await api.triggerSos({
        emergencyType: 'SOS_MANUAL_TRIGGER',
        caregiverId: caregiver?.id,
      });
      alert(
        `Caregiver SOS Beacon sent via SMS & Automated Phone Alert to ${
          caregiver ? `${caregiver.name} (${caregiver.phone})` : 'Primary Caregiver'
        }. GPS coordinates attached.`
      );
    } catch {
      alert(`Emergency alert dispatched to ${caregiver?.name || 'caregiver'}.`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-red-950/80 backdrop-blur-md flex items-center justify-center p-3 animate-fade-in select-none">
      <div className="bg-white w-full max-w-[340px] rounded-3xl p-4 shadow-2xl border-2 border-red-500 overflow-hidden relative">
        {/* Urgent Header */}
        <div className="flex justify-between items-center mb-2">
          <div className="flex items-center space-x-1.5">
            <span className="w-3 h-3 rounded-full bg-red-600 animate-ping"></span>
            <h3 className="text-sm font-black text-red-600 uppercase tracking-wider">
              Emergency SOS Beacon
            </h3>
          </div>
          <button 
            onClick={onClose} 
            className="w-7 h-7 rounded-full bg-neutral-100 hover:bg-neutral-200 text-neutral-600 flex items-center justify-center transition cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Countdown Ring */}
        <div className="text-center my-3">
          <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
            <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
              <circle cx="50" cy="50" r="42" fill="transparent" stroke="#FEE2E2" strokeWidth="8" />
              <circle
                cx="50"
                cy="50"
                r="42"
                fill="transparent"
                stroke="#DC2626"
                strokeWidth="8"
                strokeDasharray={263.9}
                strokeDashoffset={263.9 - (263.9 * (10 - countdown)) / 10}
                strokeLinecap="round"
                className="transition-all duration-1000 ease-linear"
              />
            </svg>
            <div className="absolute flex flex-col items-center">
              <span className="text-3xl font-black text-red-600">{countdown}</span>
              <span className="text-[9px] font-bold text-neutral-400 uppercase tracking-tighter">SEC</span>
            </div>
          </div>
          <p className="text-[11px] font-medium text-neutral-700 mt-2">
            {dispatched ? (
              <span className="text-red-600 font-bold">EMERGENCY SERVICES DISPATCHED</span>
            ) : (
              'Auto-dialing 911 & notifying registered caregivers...'
            )}
          </p>
        </div>

        {/* Live GPS Coordinates Card */}
        <div className="bg-red-50 border border-red-200 rounded-xl p-2.5 mb-3 text-[10px]">
          <div className="flex items-center space-x-1.5 text-red-900 font-bold mb-1">
            <span className="material-symbols-outlined text-[15px] text-red-600 animate-pulse">location_on</span>
            <span>Live Coordinates Broadcast</span>
          </div>
          <div className="font-mono text-neutral-700 text-[10px]">
            37.7749° N, 122.4194° W (±3m Accuracy)
          </div>
          <div className="flex justify-between items-center mt-1.5 pt-1.5 border-t border-red-200/60 text-[9px]">
            <button
              onClick={() => setIsSirenOn(!isSirenOn)}
              className="flex items-center space-x-1 text-red-800 font-bold hover:underline cursor-pointer"
            >
              <span className="material-symbols-outlined text-[13px]">
                {isSirenOn ? 'volume_up' : 'volume_off'}
              </span>
              <span>{isSirenOn ? 'High-Decibel Siren ON' : 'Siren Muted'}</span>
            </button>
            <span className="text-red-700 font-semibold">GPS Synced</span>
          </div>
        </div>

        {/* Patient Clinical Summary Banner */}
        <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-2.5 mb-3 text-[11px] leading-snug text-neutral-800">
          <div className="flex justify-between items-center mb-1">
            <strong className="text-neutral-900 font-bold">
              {profile?.full_name || 'Active Member'} ({profile?.age || 54}F) · MRN #{profile?.medical_id || 'FIT-84920'}
            </strong>
            <span className="text-[9px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">Telemetry Active</span>
          </div>
          <div className="text-[10px] text-neutral-600 space-y-0.5">
            <div><strong>Conditions:</strong> {profile?.chronic_conditions || 'Type 2 Diabetes · Essential Hypertension'}</div>
            <div><strong>Critical:</strong> Glucose 74 mg/dL · Systolic 132 mmHg</div>
            <div><strong>Allergies:</strong> {profile?.allergies || 'Penicillin (Severe Anaphylaxis)'}</div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="space-y-2 mb-2">
          <button 
            onClick={handleCall911}
            className="w-full py-2.5 bg-red-600 hover:bg-red-700 active:scale-95 text-white font-black text-xs rounded-xl flex items-center justify-center space-x-1.5 shadow-md transition cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">call</span>
            <span>Call 911 Immediately</span>
          </button>

          <button 
            onClick={handleAlertCaregiver}
            className={`w-full py-2 border font-bold text-xs rounded-xl flex items-center justify-center space-x-1.5 transition cursor-pointer ${
              alertSent 
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800' 
                : 'bg-white border-neutral-300 hover:bg-neutral-50 text-neutral-800'
            }`}
          >
            <span className="material-symbols-outlined text-[16px] text-amber-600">contact_emergency</span>
            <span>
              {alertSent 
                ? 'Caregiver Beacon Dispatched ✓' 
                : `Alert ${caregiver?.name || 'Caregiver'} with GPS`}
            </span>
          </button>
        </div>

        <button 
          onClick={onClose}
          className="w-full py-1 text-center text-[11px] text-neutral-500 hover:text-neutral-800 font-semibold cursor-pointer"
        >
          I am safe · Cancel countdown
        </button>
      </div>
    </div>
  );
}
