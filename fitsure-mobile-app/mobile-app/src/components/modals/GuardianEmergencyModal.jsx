import React, { useState } from 'react';
import { api } from '../../services/api';

function computeAgeLabel(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return dob;
  const age = Math.floor((Date.now() - d.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
  return age >= 0 && age < 130 ? `${age} yrs (${dob})` : dob;
}

export default function GuardianEmergencyModal({
  open,
  onClose,
  patient,
  defaultAddress = null,
  latestSos = null,
  doctors = [],
  vitals = {},
  guardianName = 'Guardian',
  onAcknowledged = null,
}) {
  const [busyAck, setBusyAck] = useState(false);
  const [copied, setCopied] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  if (!open || !patient) return null;

  const firstName = String(patient.name || 'Patient').split(' ')[0];
  const fullAddress = defaultAddress
    ? `${defaultAddress.line1}${defaultAddress.landmark ? `, ${defaultAddress.landmark}` : ''}, ${defaultAddress.city}, ${defaultAddress.state} - ${defaultAddress.pincode}`
    : null;

  const bpText = vitals?.blood_pressure_systolic
    ? `${Math.round(vitals.blood_pressure_systolic.value)}/${Math.round(vitals.blood_pressure_diastolic?.value ?? 80)} mmHg`
    : null;
  const glucoseText = vitals?.blood_glucose
    ? `${Math.round(vitals.blood_glucose.value)} ${vitals.blood_glucose.unit || 'mg/dL'}`
    : null;
  const spo2Text = vitals?.spo2 ? `${Math.round(vitals.spo2.value)}%` : null;

  const dispatchSummary = [
    `EMERGENCY DISPATCH SUMMARY — ${patient.name}`,
    patient.phone ? `Patient Phone: ${patient.phone}` : null,
    patient.bloodGroup ? `Blood Group: ${patient.bloodGroup}` : 'Blood Group: Unknown',
    patient.dob ? `Age/DOB: ${computeAgeLabel(patient.dob)}` : null,
    patient.allergies?.length ? `Allergies: ${patient.allergies.join(', ')}` : 'Allergies: None recorded',
    patient.conditions?.length ? `Conditions: ${patient.conditions.join(', ')}` : null,
    bpText || glucoseText || spo2Text
      ? `Latest Vitals: ${[bpText && `BP ${bpText}`, glucoseText && `Sugar ${glucoseText}`, spo2Text && `SpO2 ${spo2Text}`].filter(Boolean).join(', ')}`
      : null,
    fullAddress ? `Home Address: ${fullAddress}` : null,
    latestSos?.location?.lat
      ? `GPS Pin: https://www.google.com/maps?q=${latestSos.location.lat},${latestSos.location.lng}`
      : null,
  ]
    .filter(Boolean)
    .join('\n');

  const handleCopy = async (label, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(''), 2200);
    } catch {
      setStatusMsg('Copy failed — please read details directly on screen.');
    }
  };

  const handleAcknowledgeEmergency = async () => {
    if (!patient?.id) return;
    setBusyAck(true);
    try {
      await api.acknowledgeGuardianAlert(patient.id, {
        alertKey: 'emergency_sos',
        note: `${guardianName} initiated ambulance / doctor emergency check`,
      });
      setStatusMsg('Family & care team notified that you are handling the emergency.');
      if (onAcknowledged) await onAcknowledged();
    } catch (err) {
      setStatusMsg(err?.message || 'Could not record acknowledgement.');
    } finally {
      setBusyAck(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Guardian Emergency Dispatch"
    >
      <div className="w-full max-w-[430px] max-h-[92vh] overflow-y-auto bg-appBg rounded-t-3xl sm:rounded-3xl shadow-2xl border border-peachBorder no-scrollbar">
        {/* Emergency Header */}
        <div className="bg-peachSoft border-b border-peachBorder px-5 py-4 flex items-center justify-between sticky top-0 z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-peachText text-white flex items-center justify-center shrink-0 shadow-sm">
              <span className="material-symbols-outlined text-[22px]">ambulance</span>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-wider text-peachText">
                High-Emergency Dispatch
              </p>
              <h2 className="text-base font-black text-charcoal truncate">
                Emergency Help for {patient.name}
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white text-charcoal flex items-center justify-center border border-peachBorder hover:bg-peachSoft cursor-pointer shrink-0"
            aria-label="Close emergency modal"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          {/* 1. Primary Action: Call Ambulance */}
          <div className="p-4 rounded-3xl bg-white shadow-soft border border-peachBorder space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black uppercase tracking-wide text-peachText">
                1. Call Ambulance Immediately
              </h3>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-peachSoft text-peachText">
                Emergency 24x7
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <a
                href="tel:108"
                className="py-3.5 px-3 rounded-2xl bg-peachText hover:opacity-95 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm"
              >
                <span className="material-symbols-outlined text-[18px]">ambulance</span>
                <span>Call 108 Ambulance</span>
              </a>
              <a
                href="tel:112"
                className="py-3.5 px-3 rounded-2xl bg-charcoal hover:opacity-95 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm"
              >
                <span className="material-symbols-outlined text-[18px]">emergency</span>
                <span>Call 112 Helpline</span>
              </a>
            </div>

            {/* Dispatch Info for Ambulance Operator */}
            <div className="p-3 rounded-2xl bg-appBg border border-black/5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-black uppercase tracking-wider text-mutedText">
                  Share With Ambulance Operator
                </p>
                <button
                  type="button"
                  onClick={() => handleCopy('dispatch', dispatchSummary)}
                  className="text-[11px] font-bold text-charcoal bg-limeSoft px-2.5 py-0.5 rounded-full cursor-pointer"
                >
                  {copied === 'dispatch' ? 'Copied ✓' : 'Copy Details'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <span className="text-[10px] text-mutedText block">Blood Group</span>
                  <span className="font-black text-charcoal">{patient.bloodGroup || 'Unknown'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-mutedText block">Age / DOB</span>
                  <span className="font-bold text-charcoal">{computeAgeLabel(patient.dob) || 'Not set'}</span>
                </div>
              </div>
              <div>
                <span className="text-[10px] text-mutedText block">Critical Allergies & Conditions</span>
                <span className="font-semibold text-charcoal">
                  Allergies: {patient.allergies?.length ? patient.allergies.join(', ') : 'None recorded'}
                  {patient.conditions?.length ? ` · Conditions: ${patient.conditions.join(', ')}` : ''}
                </span>
              </div>
              {(bpText || glucoseText || spo2Text) && (
                <div>
                  <span className="text-[10px] text-mutedText block">Latest Recorded Vitals</span>
                  <span className="font-bold text-charcoal">
                    {[bpText && `BP ${bpText}`, glucoseText && `Sugar ${glucoseText}`, spo2Text && `SpO2 ${spo2Text}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
              )}
              <div>
                <span className="text-[10px] text-mutedText block">Patient Location / Home Address</span>
                {fullAddress ? (
                  <p className="font-semibold text-charcoal leading-snug">{fullAddress}</p>
                ) : (
                  <p className="text-peachText font-semibold">No home address saved on patient profile.</p>
                )}
              </div>
              {latestSos?.location?.lat && (
                <a
                  href={`https://www.google.com/maps?q=${latestSos.location.lat},${latestSos.location.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 mt-1 px-3 py-1.5 rounded-xl bg-white border border-peachBorder text-peachText font-bold text-[11px]"
                >
                  <span className="material-symbols-outlined text-[15px]">location_on</span>
                  <span>Open Live SOS GPS Pin on Maps</span>
                </a>
              )}
            </div>
          </div>

          {/* 2. Call Patient's Doctor */}
          <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black uppercase tracking-wide text-charcoal">
                2. Call {firstName}&apos;s Doctor
              </h3>
              <button
                type="button"
                onClick={() => handleCopy('doctor', dispatchSummary)}
                className="text-[11px] font-bold text-charcoal bg-appBg px-2.5 py-1 rounded-full border border-black/10 cursor-pointer"
              >
                {copied === 'doctor' ? 'Copied Summary ✓' : 'Copy Medical Brief'}
              </button>
            </div>

            {doctors.length > 0 ? (
              <div className="space-y-2">
                {doctors.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex items-center justify-between p-3 rounded-2xl bg-appBg border border-black/5 gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-black text-charcoal truncate">{doc.name}</p>
                      <p className="text-[11px] text-mutedText truncate">
                        {doc.specialty || 'Treating Physician'}
                      </p>
                    </div>
                    {doc.phone ? (
                      <a
                        href={`tel:${doc.phone}`}
                        className="px-3.5 py-2 rounded-xl bg-limeBright text-charcoal text-xs font-black flex items-center gap-1 shrink-0 shadow-sm"
                      >
                        <span className="material-symbols-outlined text-[15px]">call</span>
                        <span>Call Doctor</span>
                      </a>
                    ) : (
                      <span className="text-[10px] text-mutedText font-semibold">No phone saved</span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-mutedText leading-relaxed">
                No doctor contact saved for {patient.name} yet. Use <strong>Copy Medical Brief</strong> above when speaking to an emergency doctor or hospital desk.
              </p>
            )}
          </div>

          {/* 3. Call Patient Directly & Family Acknowledgement */}
          <div className="p-3.5 rounded-3xl bg-white shadow-soft border border-black/5 grid grid-cols-2 gap-2">
            {patient.phone ? (
              <a
                href={`tel:${patient.phone}`}
                className="py-2.5 px-3 rounded-2xl bg-limeSoft text-charcoal font-black text-xs flex items-center justify-center gap-1.5 border border-limeBright"
              >
                <span className="material-symbols-outlined text-[16px]">call</span>
                <span>Call {firstName}</span>
              </a>
            ) : (
              <div className="py-2.5 px-3 rounded-2xl bg-appBg text-mutedText font-bold text-xs flex items-center justify-center">
                No Patient Phone
              </div>
            )}
            <button
              type="button"
              disabled={busyAck}
              onClick={handleAcknowledgeEmergency}
              className="py-2.5 px-3 rounded-2xl bg-charcoal text-white font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <span className="material-symbols-outlined text-[16px]">verified_user</span>
              <span>{busyAck ? 'Saving...' : "I'm Handling This"}</span>
            </button>
          </div>

          {statusMsg && (
            <p className="text-center text-xs font-bold text-charcoal bg-limeSoft py-2 px-3 rounded-2xl">
              {statusMsg}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
