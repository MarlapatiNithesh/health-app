import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import {
  BigButton, Card, ErrorBox, Loading, SectionTitle,
} from '../ui/senior';

const WHO_TOLD = {
  sent: (n) => ({ icon: 'check_circle', text: `${n.name} was told by email`, tone: 'text-green-800' }),
  no_email: (n) => ({ icon: 'error', text: `${n.name} has no email address saved, so they were not told`, tone: 'text-red-800' }),
  not_configured: (n) => ({ icon: 'error', text: `Email is not set up, so ${n.name} could not be told`, tone: 'text-red-800' }),
  failed: (n) => ({ icon: 'error', text: `We could not reach ${n.name}`, tone: 'text-red-800' }),
};

/** Where the person is right now, if the phone allows it. Never blocks the alert for long. */
function currentLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyMeters: Math.round(pos.coords.accuracy || 0) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 },
    );
  });
}

function Protocol({ protocol }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="!p-0 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full min-h-[64px] items-center gap-3 p-4 text-left"
      >
        <span className="flex-1">
          <span className="block text-xl font-bold">{protocol.title}</span>
          <span className="block text-lg text-slate-700">{protocol.subtitle}</span>
        </span>
        <span className="material-symbols-outlined text-[30px]" aria-hidden="true">{open ? 'expand_less' : 'expand_more'}</span>
      </button>
      {open && (
        <div className="border-t-2 border-slate-200 p-4">
          <ol className="space-y-3">
            {protocol.steps.map((step, i) => (
              <li key={step.text} className="flex gap-3 text-xl">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-lg font-bold text-white">{i + 1}</span>
                <span>{step.text}</span>
              </li>
            ))}
          </ol>
          {protocol.warning && (
            <div className="mt-4 rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-lg text-red-900">
              <p className="font-bold">{protocol.warning.title}</p>
              <p>{protocol.warning.text}</p>
            </div>
          )}
          {protocol.attribution && <p className="mt-3 text-base text-slate-600">{protocol.attribution}</p>}
        </div>
      )}
    </Card>
  );
}

export function EmergencySosModal({ isOpen, onClose }) {
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [step, setStep] = useState('home'); // 'home' | 'confirm' | 'sending' | 'sent'
  const [result, setResult] = useState(null);
  const [sendError, setSendError] = useState('');

  const load = useCallback(async () => {
    try {
      setInfo(await api.getEmergency());
      setLoadError('');
    } catch (err) {
      setLoadError(err.message || 'Could not load your emergency details.');
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setStep('home');
    setResult(null);
    setSendError('');
    load();
  }, [isOpen, load]);

  if (!isOpen) return null;

  const sendAlert = async () => {
    setStep('sending');
    setSendError('');
    try {
      const location = await currentLocation();
      setResult(await api.raiseEmergencyAlert({ kind: 'sos', ...(location ? { location } : {}) }));
      setStep('sent');
    } catch (err) {
      setSendError(err.message || 'The alert could not be sent. Please call for help now.');
      setStep('home');
    }
  };

  const call = info?.call;
  const targets = info?.alertTargets ?? [];

  return (
    <div className="fixed inset-0 z-[60] flex justify-center bg-black/70" role="dialog" aria-modal="true" aria-label="Emergency help">
      <div className="h-full w-full max-w-[430px] overflow-y-auto bg-white px-5 pb-10 pt-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="text-[28px] font-extrabold text-red-800">Emergency help</h1>
          <button type="button" onClick={onClose} className="min-h-[52px] rounded-xl border-2 border-slate-400 px-5 text-lg font-bold">Close</button>
        </div>

        {step === 'sent' && result ? (
          <div className="space-y-5">
            <Card className="!border-green-400 bg-green-50">
              <p className="text-2xl font-extrabold text-green-900">Your alert was sent</p>
              <p className="mt-1 text-lg text-green-900">
                {result.reachedAnyone ? 'Here is who was told:' : 'Nobody could be told by email. Please call for help now.'}
              </p>
            </Card>
            {result.warning === 'no_contacts' ? (
              <Card><p className="text-xl">You have no emergency contacts yet. Add a family member or carer in <strong>More</strong> so they can be told next time.</p></Card>
            ) : (
              <ul className="space-y-3">
                {result.notified.map((n) => {
                  const line = (WHO_TOLD[n.status] ?? WHO_TOLD.failed)(n);
                  return (
                    <li key={n.contactId} className={`flex items-start gap-3 text-xl font-semibold ${line.tone}`}>
                      <span className="material-symbols-outlined text-[30px]" aria-hidden="true">{line.icon}</span>
                      <span>{line.text}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {call && <a href={`tel:${call.number}`} className="flex min-h-[72px] w-full items-center justify-center gap-3 rounded-2xl border-2 border-red-900 bg-red-700 text-2xl font-extrabold text-white"><span className="material-symbols-outlined text-[34px]" aria-hidden="true">call</span>Call {call.number}</a>}
            <BigButton variant="secondary" onClick={onClose}>Done</BigButton>
          </div>
        ) : (
          <div className="space-y-6">
            {loadError && <ErrorBox message={loadError} onRetry={load} />}
            {!info && !loadError && <Loading />}

            {call && (
              <section>
                <a
                  href={`tel:${call.number}`}
                  className="flex min-h-[88px] w-full items-center justify-center gap-3 rounded-3xl border-2 border-red-900 bg-red-700 text-3xl font-extrabold text-white active:scale-[0.99]"
                >
                  <span className="material-symbols-outlined text-[40px]" aria-hidden="true">call</span>
                  Call {call.number}
                </a>
                <p className="mt-2 text-center text-lg text-slate-700">{call.label}: {call.hint}</p>
              </section>
            )}

            {info && (
              <section className="space-y-3">
                <SectionTitle>Tell my people</SectionTitle>
                {targets.length === 0 ? (
                  <Card><p className="text-xl">You have not added anyone yet. Add a family member, carer or doctor in <strong>More</strong> so they can be told in an emergency.</p></Card>
                ) : (
                  <>
                    <p className="text-lg text-slate-800">
                      We will email {targets.map((t) => t.name).join(', ')} that you need help, with your location if your phone shares it.
                    </p>
                    <ErrorBox message={sendError} />
                    {step === 'home' && (
                      <BigButton variant="danger" icon="notifications_active" onClick={() => setStep('confirm')}>Send alert to my contacts</BigButton>
                    )}
                    {step === 'confirm' && (
                      <Card className="!border-red-400 space-y-3">
                        <p className="text-xl font-bold">Send the alert now?</p>
                        <BigButton variant="danger" onClick={sendAlert}>Yes, send it</BigButton>
                        <BigButton variant="secondary" onClick={() => setStep('home')}>No, go back</BigButton>
                      </Card>
                    )}
                    {step === 'sending' && <Loading text="Sending your alert…" />}
                  </>
                )}
              </section>
            )}

            {info?.protocols?.length > 0 && (
              <section className="space-y-3">
                <SectionTitle>What to do if you feel unwell</SectionTitle>
                {info.protocols.map((p) => <Protocol key={p.key} protocol={p} />)}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
