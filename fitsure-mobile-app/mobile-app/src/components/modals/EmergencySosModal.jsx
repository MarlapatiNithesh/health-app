import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { isNative, toNative } from '../../native/nativeBridge';
import { voiceAlertService } from '../../services/voiceAlertService';

// SOS from the member's own record: dial 112, alert/call/SMS caregivers with live GPS,
// inspect symptom triage steps (spoken aloud on demand), and show Medical ID.
export function EmergencySosModal({ isOpen, onClose }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);
  const [selectedSymptom, setSelectedSymptom] = useState('');
  const [addingCaregiver, setAddingCaregiver] = useState(false);
  const [savingCaregiver, setSavingCaregiver] = useState(false);
  const [cgForm, setCgForm] = useState({ name: '', phone: '', email: '', relationship: 'Family' });
  const [cgMsg, setCgMsg] = useState('');
  const [lastCoords, setLastCoords] = useState(null);

  const loadEmergency = async () => {
    try {
      const r = await api.getEmergency();
      setInfo(r);
    } catch {
      setError('Could not load your emergency details.');
    }
  };

  useEffect(() => {
    if (!isOpen) {
      setResult(null);
      setError('');
      setCgMsg('');
      setAddingCaregiver(false);
      voiceAlertService.stopSpeaking();
      return undefined;
    }
    loadEmergency();
    return undefined;
  }, [isOpen]);

  if (!isOpen) return null;

  const id = info?.medicalId;
  const targets = info?.alertTargets ?? [];
  const protocols = info?.protocols ?? [];
  const activeProtocol = protocols.find((p) => p.key === selectedSymptom) || null;
  const number = info?.call?.number || '112';

  const getCoords = () => new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: Math.round(pos.coords.accuracy || 0),
        };
        setLastCoords(coords);
        resolve(coords);
      },
      () => resolve(null),
      { timeout: 5500, maximumAge: 60000, enableHighAccuracy: true },
    );
  });

  const buildShareText = (coords = lastCoords) => {
    const patient = id?.patient?.name || 'FitSure Member';
    const symptomLabel = activeProtocol?.title || 'Emergency SOS';
    const maps = coords ? `https://www.google.com/maps?q=${coords.lat},${coords.lng}` : 'Location unavailable';
    const parts = [
      `FITSURE EMERGENCY SOS (${symptomLabel})`,
      `Patient: ${[patient, id?.patient?.ageLabel, id?.patient?.bloodGroup && `Blood ${id.patient.bloodGroup}`].filter(Boolean).join(' · ')}`,
      id?.conditions?.length ? `Conditions: ${id.conditions.join(', ')}` : null,
      id?.allergies?.length ? `Allergies: ${id.allergies.join(', ')}` : null,
      id?.medications?.length ? `Medicines: ${id.medications.join(', ')}` : null,
      `Location: ${maps}`,
    ].filter(Boolean);
    return parts.join('\n');
  };

  const alertPeople = async () => {
    setSending(true);
    setError('');
    voiceAlertService.playChime('emergency');
    try {
      const location = await getCoords();
      const res = await api.sendEmergencyAlert({
        kind: 'sos',
        ...(selectedSymptom ? { symptom: selectedSymptom } : {}),
        ...(location ? { location } : {}),
      });
      setResult(res);
      if (res?.spokenMessage) {
        voiceAlertService.speak(res.spokenMessage).catch(() => {});
      }
      const serverPlacedCall = (res?.notified || []).some((n) => n.channel === 'call' && n.status === 'called');
      if (!serverPlacedCall && res?.autoDialPhone && typeof window !== 'undefined') {
        try {
          window.location.href = `tel:${res.autoDialPhone}`;
        } catch {}
      }
    } catch (err) {
      setError(err?.message || 'Could not send server alert. Please call or SMS your caregiver directly.');
    } finally {
      setSending(false);
    }
  };

  const shareLocationAndId = async () => {
    const coords = await getCoords();
    const message = buildShareText(coords);
    if (isNative) {
      toNative('SHARE_TEXT', { title: 'FitSure Emergency SOS', message });
      return;
    }
    if (navigator.share) {
      navigator.share({ title: 'FitSure Emergency SOS', text: message }).catch(() => {});
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(message).catch(() => {});
      setCgMsg('Emergency message copied to clipboard.');
    }
  };

  const saveQuickCaregiver = async () => {
    const name = cgForm.name.trim();
    const email = cgForm.email.trim();
    const phone = cgForm.phone.trim();
    if (!name || (!email && !phone)) {
      setError('Enter caregiver name and a phone number or email.');
      return;
    }
    if (email && !/^\S+@\S+\.\S+$/.test(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    setSavingCaregiver(true);
    setError('');
    try {
      await api.addGuardian({
        name,
        ...(email ? { email } : {}),
        ...(phone ? { phone } : {}),
        relationship: cgForm.relationship.trim() || 'Family',
        alertChannels: email ? ['email'] : ['sms'],
      });
      setCgForm({ name: '', phone: '', email: '', relationship: 'Family' });
      setAddingCaregiver(false);
      setCgMsg(`${name} saved as your emergency caregiver.`);
      await loadEmergency();
    } catch (err) {
      setError(err?.message || 'Could not save caregiver.');
    } finally {
      setSavingCaregiver(false);
    }
  };

  const speakProtocol = () => {
    if (activeProtocol) {
      const stepsText = activeProtocol.steps.map((s, idx) => `Step ${idx + 1}: ${s.text}`).join('. ');
      voiceAlertService.speak(`FitSure Emergency Guidance for ${activeProtocol.title}. ${stepsText}`);
    } else {
      voiceAlertService.playChime('emergency');
      voiceAlertService.speak(`Emergency mode active. Call ${number} if needed, or tap Send SOS Alert to notify your caregivers with your GPS location.`);
    }
  };

  const sent = (result?.notified ?? []).filter((n) => n.status === 'sent');
  const firstPhone = targets.find((t) => t.phone)?.phone || '';

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in select-none">
      <div className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl p-4 shadow-2xl border border-red-200 max-h-[92vh] overflow-y-auto space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-extrabold text-red-600 uppercase tracking-wider">FitSure Emergency</p>
            <h3 className="text-sm font-black text-neutral-900">Do you need help now?</h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={speakProtocol}
              title="Speak emergency instructions aloud"
              className="px-2.5 py-1.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[14px]">volume_up</span>
              <span>Voice</span>
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 font-bold cursor-pointer">✕</button>
          </div>
        </div>

        {/* Direct Dial 112 */}
        <a href={`tel:${number}`} className="block w-full py-3.5 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-center font-black text-sm shadow-sm active:scale-[0.98] transition">
          Call {number}
          <span className="block text-[10px] font-semibold opacity-90">{info?.call?.hint || 'for chest pain, fainting, trouble breathing'}</span>
        </a>

        {/* Quick Symptom Selector for Guided Steps */}
        {protocols.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wide text-neutral-500">What is happening? (optional)</p>
            <div className="flex flex-wrap gap-1.5">
              {protocols.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => setSelectedSymptom(selectedSymptom === p.key ? '' : p.key)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                    selectedSymptom === p.key
                      ? 'bg-red-600 text-white border-red-600'
                      : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:border-red-300'
                  }`}
                >
                  {p.title}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeProtocol && (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 space-y-1.5 text-[11px] text-amber-950">
            <div className="flex items-center justify-between gap-2">
              <p className="font-black text-xs">{activeProtocol.title} — First Steps</p>
              <button type="button" onClick={speakProtocol} className="text-[10px] font-bold underline cursor-pointer">Read aloud</button>
            </div>
            <ol className="list-decimal list-inside space-y-1">
              {activeProtocol.steps.map((s, idx) => (
                <li key={idx} className="leading-snug">{s.text}</li>
              ))}
            </ol>
            {activeProtocol.warning && (
              <p className="font-bold text-red-700 pt-1 border-t border-amber-200">{activeProtocol.warning.title}: {activeProtocol.warning.text}</p>
            )}
          </div>
        )}

        {/* Caregivers Section */}
        <div className="rounded-2xl bg-red-50 border border-red-100 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-neutral-900">Tell my caregivers</p>
            {!addingCaregiver && (
              <button type="button" onClick={() => setAddingCaregiver(true)} className="text-[11px] font-bold text-red-700 underline cursor-pointer">
                {targets.length > 0 ? '+ Add another' : '+ Add caregiver'}
              </button>
            )}
          </div>

          {targets.length > 0 ? (
            <>
              <div className="space-y-1.5">
                {targets.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-2 bg-white rounded-xl border border-red-100 px-2.5 py-1.5">
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-neutral-900 truncate">{t.name}</p>
                      <p className="text-[10px] text-neutral-500 capitalize">{t.role}{t.phone ? ` · ${t.phone}` : t.canEmail ? ' · Email ready' : ''}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {t.phone && (
                        <>
                          <a href={`tel:${t.phone}`} className="px-2 py-1 rounded-lg bg-[#97E432] text-neutral-950 font-bold text-[10px]">Call</a>
                          <a href={`sms:${t.phone}?body=${encodeURIComponent(buildShareText())}`} className="px-2 py-1 rounded-lg bg-neutral-100 text-neutral-800 font-bold text-[10px]">SMS</a>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex gap-2">
                <button onClick={alertPeople} disabled={sending} className="flex-1 py-2.5 rounded-xl bg-neutral-900 text-white font-bold text-xs cursor-pointer disabled:opacity-60">
                  {sending ? 'Sending with GPS…' : result ? 'Send Again' : 'Send SOS Alert (Email + GPS)'}
                </button>
                <button type="button" onClick={shareLocationAndId} className="px-3 py-2.5 rounded-xl bg-white border border-red-200 text-red-700 font-bold text-xs cursor-pointer">
                  Share
                </button>
              </div>

              {result && (
                <p className={`text-[11px] font-bold ${sent.length ? 'text-emerald-700' : 'text-amber-800'}`}>
                  {sent.length
                    ? `Alert sent with your medical details to ${sent.map((n) => n.name).join(', ')}.${lastCoords ? ' Live GPS attached.' : ''}`
                    : `Emergency record saved.${firstPhone ? ' Tap Call or SMS above, or Share via WhatsApp.' : ' Use Share below to send over WhatsApp/SMS.'}`}
                </p>
              )}
            </>
          ) : !addingCaregiver ? (
            <div className="space-y-2">
              <p className="text-[11px] text-neutral-600">No caregiver saved yet. Add a family member right here or share your Medical ID & GPS location immediately.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => setAddingCaregiver(true)} className="flex-1 py-2 rounded-xl bg-neutral-900 text-white font-bold text-xs cursor-pointer">+ Add Caregiver Now</button>
                <button type="button" onClick={shareLocationAndId} className="px-3 py-2 rounded-xl bg-white border border-red-200 text-red-700 font-bold text-xs cursor-pointer">Share GPS</button>
              </div>
            </div>
          ) : null}

          {addingCaregiver && (
            <div className="bg-white rounded-xl border border-red-200 p-2.5 space-y-2">
              <input className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 text-xs" placeholder="Caregiver name *" value={cgForm.name} onChange={(e) => setCgForm({ ...cgForm, name: e.target.value })} />
              <input className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 text-xs" placeholder="Phone number (for Call & SMS)" type="tel" value={cgForm.phone} onChange={(e) => setCgForm({ ...cgForm, phone: e.target.value })} />
              <input className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 text-xs" placeholder="Email (optional, for SOS email)" type="email" value={cgForm.email} onChange={(e) => setCgForm({ ...cgForm, email: e.target.value })} />
              <div className="flex gap-2">
                <button type="button" onClick={() => setAddingCaregiver(false)} className="flex-1 py-1.5 rounded-lg bg-neutral-100 text-neutral-700 text-xs font-bold cursor-pointer">Cancel</button>
                <button type="button" disabled={savingCaregiver} onClick={saveQuickCaregiver} className="flex-1 py-1.5 rounded-lg bg-[#97E432] text-neutral-950 text-xs font-bold cursor-pointer disabled:opacity-50">{savingCaregiver ? 'Saving…' : 'Save Caregiver'}</button>
              </div>
            </div>
          )}

          {cgMsg && <p className="text-[11px] font-bold text-emerald-700">{cgMsg}</p>}
        </div>

        {error && <p className="text-[11px] font-bold text-red-700">{error}</p>}

        {id && (
          <div className="rounded-2xl bg-neutral-50 border border-neutral-100 p-3 space-y-1 text-[11px] text-neutral-800">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-bold uppercase tracking-wide text-neutral-500">My medical ID (show to a helper)</p>
              <button type="button" onClick={shareLocationAndId} className="text-[10px] font-bold text-emerald-700 underline cursor-pointer">Copy / Share ID</button>
            </div>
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
