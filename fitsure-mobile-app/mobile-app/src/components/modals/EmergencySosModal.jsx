import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';

// SOS from the member's own record: who to call, who is told, and the medical ID a responder needs.
// Nothing is sent by itself; the person chooses.
export function EmergencySosModal({ isOpen, onClose }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!isOpen) { setResult(null); setError(''); return undefined; }
    let alive = true;
    api.getEmergency().then((r) => { if (alive) setInfo(r); }).catch(() => { if (alive) setError('Could not load your emergency details.'); });
    return () => { alive = false; };
  }, [isOpen]);

  if (!isOpen) return null;

  const id = info?.medicalId;
  const targets = info?.alertTargets ?? [];
  const number = info?.call?.number || '112';

  // the phone's location when it allows it, so the people told can find you
  const place = () => new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyMeters: Math.round(pos.coords.accuracy || 0) }),
      () => resolve(null),
      { timeout: 6000, maximumAge: 60000 },
    );
  });

  const alertPeople = async () => {
    setSending(true); setError('');
    try {
      const location = await place();
      const res = await api.sendEmergencyAlert({ kind: 'sos', ...(location ? { location } : {}) });
      setResult(res);
    } catch (err) {
      setError(err?.message || 'Could not send the alert. Please call for help.');
    } finally {
      setSending(false);
    }
  };

  const sent = (result?.notified ?? []).filter((n) => n.status === 'sent');

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in select-none">
      <div className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl p-4 shadow-2xl border border-red-200 max-h-[92vh] overflow-y-auto space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-extrabold text-red-600 uppercase tracking-wider">Emergency</p>
            <h3 className="text-sm font-bold text-neutral-900">Do you need help now?</h3>
          </div>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 cursor-pointer">✕</button>
        </div>

        <a href={`tel:${number}`} className="block w-full py-3.5 rounded-2xl bg-red-600 text-white text-center font-black text-sm active:scale-[0.98] transition">
          Call {number}
          <span className="block text-[10px] font-semibold opacity-90">{info?.call?.hint || 'for chest pain, fainting, trouble breathing'}</span>
        </a>

        <div className="rounded-2xl bg-red-50 border border-red-100 p-3 space-y-2">
          <p className="text-xs font-bold text-neutral-900">Tell my caregivers</p>
          {targets.length > 0 ? (
            <>
              <p className="text-[11px] text-neutral-600">{targets.map((t) => t.name).join(', ')} will get an email with where you are and your medical details.</p>
              {!result && (
                <button onClick={alertPeople} disabled={sending} className="w-full py-2.5 rounded-xl bg-neutral-900 text-white font-bold text-xs cursor-pointer disabled:opacity-60">{sending ? 'Sending…' : 'Send the alert'}</button>
              )}
              {result && (
                <p className={`text-[11px] font-bold ${sent.length ? 'text-emerald-700' : 'text-amber-800'}`}>
                  {sent.length ? `Alert sent to ${sent.map((n) => n.name).join(', ')}.` : 'The alert is saved, but no email could be sent. Please call for help.'}
                </p>
              )}
            </>
          ) : (
            <p className="text-[11px] text-neutral-600">No caregiver is saved yet. Add one in More so they can be told in an emergency.</p>
          )}
        </div>

        {error && <p className="text-[11px] font-bold text-red-700">{error}</p>}

        {id && (
          <div className="rounded-2xl bg-neutral-50 border border-neutral-100 p-3 space-y-1 text-[11px] text-neutral-800">
            <p className="text-[10px] font-bold uppercase tracking-wide text-neutral-500">My medical ID (show this to a helper)</p>
            <p className="font-bold text-neutral-900">{[id.patient?.name, id.patient?.ageLabel, id.patient?.bloodGroup && `Blood ${id.patient.bloodGroup}`].filter(Boolean).join(' · ')}</p>
            <p><span className="font-bold">Conditions:</span> {id.conditions?.length ? id.conditions.join(', ') : 'none saved'}</p>
            <p><span className="font-bold">Allergies:</span> {id.allergies?.length ? id.allergies.join(', ') : 'none saved'}</p>
            <p><span className="font-bold">Medicines:</span> {id.medications?.length ? id.medications.join(', ') : 'none'}</p>
            {id.contacts?.length > 0 && <p><span className="font-bold">Contacts:</span> {id.contacts.map((c) => c.label || c.name).join(' · ')}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
