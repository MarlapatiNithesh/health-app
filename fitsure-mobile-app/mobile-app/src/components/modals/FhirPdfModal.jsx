import React, { useState } from 'react';
import { api, localDateKey } from '../../services/api';
import { isNative, toNative } from '../../native/nativeBridge';
import { to12h } from '../../utils/clock';

const dayOffset = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localDateKey(d); };
const QUICK = [['Last 7 days', 6], ['Last 30 days', 29], ['Last 3 months', 89], ['This year', null]];

// Summary for the doctor: pick a start and an end date, see what was saved in that period, then download it or share it.
// (The file keeps its old name so the rest of the app does not change.)
export function FhirPdfModal({ isOpen, onClose }) {
  const [from, setFrom] = useState(() => dayOffset(-29));
  const [to, setTo] = useState(() => dayOffset(0));
  const [summary, setSummary] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [doctor, setDoctor] = useState({ name: '', email: '' });
  const [showDoctor, setShowDoctor] = useState(false);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!isOpen) return null;

  const quick = (days) => {
    setTo(dayOffset(0));
    setFrom(days == null ? `${new Date().getFullYear()}-01-01` : dayOffset(-days));
    setSummary(null);
  };

  const make = async () => {
    setError(''); setNotice('');
    if (from > to) { setError('The start date must be before the end date.'); return; }
    setBusy(true);
    try {
      setSummary((await api.getRecordsRangeSummary(from, to)).summary);
    } catch (err) {
      setSummary(null);
      setError(err?.message || 'Could not make the summary. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const link = async () => (await api.createRecordsSummaryLink(from, to)).url;

  // Save the PDF on the phone (Downloads folder). In a browser it downloads the file the usual way.
  const download = async () => {
    setError(''); setNotice(''); setSaving(true);
    const filename = `FitSure-health-summary-${from}-to-${to}.pdf`;
    try {
      const blob = await api.downloadRecordsPdf(from, to);
      if (isNative) {
        const base64 = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]); r.onerror = reject; r.readAsDataURL(blob); });
        const id = Date.now();
        const done = await new Promise((resolve) => {
          const on = (e) => { if (e.detail?.id === id) { window.removeEventListener('nativeFileSaved', on); resolve(e.detail); } };
          window.addEventListener('nativeFileSaved', on);
          toNative('SAVE_FILE', { id, filename, mime: 'application/pdf', base64 });
          setTimeout(() => { window.removeEventListener('nativeFileSaved', on); resolve({ status: 'error', message: 'The phone did not save the file. Update the FitSure app on your phone, then try again.' }); }, 12000);
        });
        if (done.status === 'ok') setNotice(`Saved to your phone's Downloads folder as ${filename}`); else setError(done.message || 'Could not save the PDF.');
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        setNotice(`Saved as ${filename}`);
      }
    } catch (err) { setError(err?.message || 'Could not save the PDF.'); } finally { setSaving(false); }
  };

  // Last resort: open the same PDF from its private link (works for 24 hours)
  const openInBrowser = async () => { try { const url = await link(); if (isNative) toNative('OPEN_URL', { url }); else window.open(url, '_blank'); } catch (err) { setError(err?.message || 'Could not open the PDF.'); } };

  const share = async () => {
    setError(''); setNotice('');
    try {
      const url = await link();
      const message = `${summary.text}\n\nFull report (PDF, opens for 24 hours): ${url}`;
      if (isNative) toNative('SHARE_TEXT', { message, title: 'My health summary' });
      else if (navigator.share) await navigator.share({ title: 'My health summary', text: message });
      else { await navigator.clipboard?.writeText(message); setNotice('Copied. Paste it in a message or email to your doctor.'); }
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err?.message || 'Could not share the summary.');
    }
  };

  // Email the summary to the doctor the member names
  const sendToDoctor = async () => {
    setError(''); setNotice('');
    if (!doctor.name.trim()) { setError("Please type the doctor's name."); return; }
    if (!/^\S+@\S+\.\S+$/.test(doctor.email.trim())) { setError("Please type the doctor's email address, for example doctor@clinic.com."); return; }
    setSending(true);
    try {
      const res = await api.sendRecordsSummary({ from, to, name: doctor.name.trim(), email: doctor.email.trim() });
      if (res.delivery === 'sent') { setNotice(`Sent to ${doctor.name.trim()} (${doctor.email.trim()}). The link works for 24 hours.`); setShowDoctor(false); }
      else setError('The email could not be sent. Use Share with doctor instead, or try again later.');
    } catch (err) {
      setError(err?.message || 'Could not send the summary.');
    } finally {
      setSending(false);
    }
  };

  const close = () => { setSummary(null); setError(''); setNotice(''); setShowDoctor(false); onClose(); };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in select-none">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-4 max-h-[92vh] flex flex-col shadow-2xl">
        <div className="flex items-center justify-between pb-2.5 border-b border-neutral-100 shrink-0">
          <div>
            <h3 className="text-sm font-bold text-neutral-900">Summary for my doctor</h3>
            <p className="text-[10px] text-neutral-500">Choose the dates, then download or share it</p>
          </div>
          <button onClick={close} aria-label="Close" className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 flex items-center justify-center cursor-pointer">✕</button>
        </div>

        <div className="overflow-y-auto py-3 space-y-3 flex-1">
          <div className="flex flex-wrap gap-1.5">
            {QUICK.map(([label, days]) => (
              <button key={label} type="button" onClick={() => quick(days)} className="px-3 py-1.5 rounded-full bg-neutral-100 text-neutral-700 text-[11px] font-bold cursor-pointer">{label}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[['From', from, setFrom], ['To', to, setTo]].map(([label, value, set]) => (
              <label key={label} className="block">
                <span className="text-[10px] font-bold uppercase tracking-wide text-neutral-500">{label}</span>
                <input
                  type="date"
                  value={value}
                  max={dayOffset(0)}
                  onChange={(e) => { set(e.target.value); setSummary(null); }}
                  className="w-full mt-1 px-3 py-2.5 rounded-xl bg-neutral-50 border border-neutral-200 text-sm font-bold text-neutral-900"
                />
              </label>
            ))}
          </div>
          <button onClick={make} disabled={busy || !from || !to} className="w-full py-3 rounded-2xl bg-[#97E432] text-neutral-950 font-black text-sm active:scale-[0.98] transition cursor-pointer disabled:opacity-60">
            {busy ? 'Making your summary…' : 'Make summary'}
          </button>

          {error && <p className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs font-bold text-amber-950">{error}</p>}
          {error && /did not save|Could not save/.test(error) && <button type="button" onClick={openInBrowser} className="text-xs font-bold text-neutral-800 underline cursor-pointer">Open the PDF in the browser instead</button>}
          {notice && <p className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 text-xs font-bold text-emerald-900">{notice}</p>}

          {summary && <SummaryView summary={summary} />}
        </div>

        {summary && showDoctor && (
          <div className="pt-3 border-t border-neutral-100 shrink-0 space-y-2">
            <p className="text-[11px] font-bold text-neutral-900">Send to my doctor by email</p>
            <input type="text" value={doctor.name} onChange={(e) => setDoctor({ ...doctor, name: e.target.value })} placeholder="Doctor's name" className="w-full px-3 py-2.5 rounded-xl bg-neutral-50 border border-neutral-200 text-sm font-semibold" />
            <input type="email" inputMode="email" value={doctor.email} onChange={(e) => setDoctor({ ...doctor, email: e.target.value })} placeholder="Doctor's email" className="w-full px-3 py-2.5 rounded-xl bg-neutral-50 border border-neutral-200 text-sm font-semibold" />
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setShowDoctor(false)} className="py-2.5 rounded-xl bg-white border border-neutral-300 text-neutral-700 font-bold text-xs cursor-pointer">Back</button>
              <button onClick={sendToDoctor} disabled={sending} className="py-2.5 rounded-xl bg-[#97E432] text-neutral-950 font-black text-xs cursor-pointer disabled:opacity-60">{sending ? 'Sending…' : 'Send email'}</button>
            </div>
          </div>
        )}

        {summary && !showDoctor && (
          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-neutral-100 shrink-0">
            <button onClick={download} disabled={saving} className="py-3 rounded-2xl bg-neutral-900 text-white font-bold text-xs flex items-center justify-center space-x-1.5 active:scale-95 transition cursor-pointer">
              <span className="material-symbols-outlined text-[18px]">download</span><span>{saving ? 'Saving…' : 'Download'}</span>
            </button>
            <button onClick={share} className="py-3 rounded-2xl bg-white border border-neutral-300 text-neutral-800 font-bold text-xs flex items-center justify-center space-x-1.5 active:scale-95 transition cursor-pointer">
              <span className="material-symbols-outlined text-[18px]">share</span><span>Share</span>
            </button>
            <button onClick={() => { setShowDoctor(true); setError(''); setNotice(''); }} className="py-3 rounded-2xl bg-[#97E432] text-neutral-950 font-black text-xs flex items-center justify-center space-x-1.5 active:scale-95 transition cursor-pointer">
              <span className="material-symbols-outlined text-[18px]">forward_to_inbox</span><span>Email doctor</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const FOOD = { before_meal: 'before food', after_meal: 'after food', with_food: 'with food', empty_stomach: 'on an empty stomach' };
const STATE = { taking: ['taking', 'text-emerald-700'], stopped: ['not taking', 'text-neutral-400'], not_taking: ['not taking', 'text-neutral-400'], course_over: ['course over', 'text-neutral-400'], prescribed: ['not confirmed', 'text-amber-700'] };
const TONE = { above_target: 'text-amber-700', below_target: 'text-amber-700', in_range: 'text-emerald-700' };

const Section = ({ title, children }) => (
  <div className="space-y-1">
    <p className="text-[10px] font-bold uppercase tracking-wide text-neutral-500">{title}</p>
    {children}
  </div>
);

// What a doctor needs, in the order they need it: who, what stands out, the prescription history (newest first),
// the medicines taken now, conditions, and lab values only when there are some
const doctorName = (n) => String(n ?? '').replace(/^dr\.?\s+/i, '');
const when = (p) => {
  const today = new Date().toLocaleDateString('en-CA');
  const day = p.date === today ? 'Today' : new Date(`${p.date}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${day}${p.time ? ` · ${to12h(p.time)}` : ''}`;
};

function SummaryView({ summary: s }) {
  const who = [s.patient?.name, s.patient?.age, s.patient?.sex].filter(Boolean).join(' · ');
  return (
    <div className="rounded-2xl bg-white border border-neutral-200 p-3.5 space-y-3 text-[11px] text-neutral-800">
      <div>
        <p className="text-xs font-black text-neutral-900">{who || 'Patient'}</p>
        <p className="text-neutral-500">{s.from} to {s.to} · {s.days} days</p>
      </div>
      <div className="rounded-xl bg-lime-50 border border-lime-100 px-3 py-2 space-y-0.5">
        <p className="text-[10px] font-bold uppercase tracking-wide text-[#4d7c0f]">In short</p>
        <p>{s.prescriptions.length ? `${s.prescriptions.length} ${s.prescriptions.length === 1 ? 'prescription' : 'prescriptions'} saved` : 'No prescription saved in these dates'}{s.labReports.length ? ` · ${s.labReports.length} lab ${s.labReports.length === 1 ? 'report' : 'reports'}` : ''}</p>
        <p>{s.medicinesNow.length ? `Taking ${s.medicinesNow.length} ${s.medicinesNow.length === 1 ? 'medicine' : 'medicines'} now` : 'No medicine is being taken now'}{s.adherence ? ` · ${s.adherence.percent}% of doses taken` : ''}</p>
        {s.highlights.filter((h) => !/^Taking \d/.test(h)).map((h) => <p key={h} className="text-amber-800 font-semibold">• {h}</p>)}
      </div>

      {s.highlights.length > 0 && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 space-y-1">
          <p className="text-[10px] font-bold uppercase tracking-wide text-amber-800">Key points</p>
          {s.highlights.map((h, i) => <p key={i} className="text-amber-950">• {h}</p>)}
        </div>
      )}

      <Section title={`Prescription history · newest first${s.prescriptions.length ? ` (${s.prescriptions.length})` : ''}`}>
        {s.prescriptions.length === 0 && <p className="text-neutral-500">No prescriptions were added in this period.</p>}
        {s.prescriptions.map((p, idx) => (
          <div key={p.documentId} className={`rounded-xl border p-2.5 space-y-1 ${idx === 0 ? 'bg-lime-50/60 border-lime-200' : 'bg-neutral-50 border-neutral-100'}`}>
            <div className="flex items-center justify-between gap-2">
              <p className="font-bold text-neutral-900">{when(p)}</p>
              {p.printedDate && p.printedDate !== p.date && <span className="text-[10px] text-neutral-400">written {p.printedDate}</span>}
            </div>
            <p className="text-neutral-600">{[p.doctor && `Dr ${doctorName(p.doctor)}`, p.clinic].filter(Boolean).join(' · ')}</p>
            {p.complaints.length > 0 && <p><span className="font-bold">Problem:</span> {p.complaints.join('; ')}</p>}
            {p.diagnoses.length > 0 && <p><span className="font-bold">Diagnosis:</span> {p.diagnoses.join('; ')}</p>}
            {p.medicines.map((m, i) => {
              const [label, tone] = STATE[m.status] ?? STATE.prescribed;
              return (
                <p key={i}>• <span className="font-bold">{[m.name, m.strength].filter(Boolean).join(' ')}</span>{m.timesPerDay ? ` · ${m.timesPerDay} a day` : ''}{m.durationDays ? ` · ${m.durationDays} days` : ''}{FOOD[m.mealRule] ? ` · ${FOOD[m.mealRule]}` : ''} <span className={`font-bold ${tone}`}>({label})</span></p>
              );
            })}
            {p.testsAdvised.length > 0 && <p><span className="font-bold">Tests advised:</span> {p.testsAdvised.join(', ')}</p>}
            {(p.advice.length > 0 || p.plan) && <p><span className="font-bold">Advice:</span> {[...p.advice, p.plan].filter(Boolean).join('; ')}</p>}
            {p.followUp && <p><span className="font-bold">Follow-up:</span> {p.followUp}</p>}
          </div>
        ))}
      </Section>

      <Section title="Health numbers for these dates">
        {(() => {
          const a = s.activity ?? {};
          const tiles = [
            ['Weight', a.body?.weightKg ? `${a.body.weightKg} kg${a.body.bmi ? ` · BMI ${a.body.bmi}` : ''}` : null],
            ['Steps a day', a.steps ? `${a.steps.averagePerDay.toLocaleString()} (best ${a.steps.bestDay.toLocaleString()})` : null],
            ['Heart rate', a.heartRate ? `${a.heartRate.average} bpm (${a.heartRate.lowest} to ${a.heartRate.highest})` : null],
            ['Blood pressure', a.bloodPressure ? `${a.bloodPressure.systolic}/${a.bloodPressure.diastolic} mmHg` : null],
            ['Blood sugar', a.glucose ? `${a.glucose.average} (${a.glucose.lowest} to ${a.glucose.highest})` : null],
            ['Blood oxygen', a.oxygen ? `${a.oxygen.average}% (lowest ${a.oxygen.lowest}%)` : null],
            ['Sleep', a.sleep ? `${a.sleep.averageHours} hours a night` : null],
            ['Water', a.water ? `${a.water.glassesPerDay} glasses a day` : null],
            ['Food a day', a.nutrition ? `${a.nutrition.averageCaloriesPerDay} kcal` : null],
            ['Protein · carbs · fat', a.nutrition ? `${a.nutrition.averageProteinG} · ${a.nutrition.averageCarbsG} · ${a.nutrition.averageFatG} g` : null],
          ];
          return (
            <div className="grid grid-cols-2 gap-1.5">
              {tiles.map(([k, v]) => (
                <div key={k} className="rounded-xl bg-neutral-50 border border-neutral-100 px-2.5 py-2">
                  <p className="text-[10px] font-semibold text-neutral-400">{k}</p>
                  <p className={`text-xs font-bold ${v ? 'text-neutral-900' : 'text-neutral-300'}`}>{v ?? 'nothing saved'}</p>
                </div>
              ))}
            </div>
          );
        })()}
      </Section>

      <Section title="Medicines taken now">
        {s.medicinesNow.length ? s.medicinesNow.map((m, i) => (
          <p key={i}><span className="font-bold">{[m.name, m.dose].filter(Boolean).join(' ')}</span> · {m.frequency}{m.times.length ? ` (${m.times.map(to12h).join(', ')})` : ''}{m.food ? ` · ${m.food}` : ''}{m.endsOn ? ` · until ${m.endsOn}` : ''}{m.tabletsLeft != null ? ` · ${m.tabletsLeft} tablets left` : ''}</p>
        )) : <p className="text-neutral-500">None</p>}
        {s.adherence && <p className="text-neutral-600">Doses taken: {s.adherence.taken} of {s.adherence.total} ({s.adherence.percent}%)</p>}
      </Section>

      <Section title="Conditions">
        {s.conditions.active.length ? s.conditions.active.map((c, i) => <p key={i}><span className="font-bold">{c.name}</span>{c.since ? ` · since ${c.since}` : ''}{c.source ? ` · ${c.source}` : ''}</p>) : <p className="text-neutral-500">None saved</p>}
      </Section>

      {s.labReports.length > 0 && (
        <Section title="Lab results">
          {s.labReports.map((r) => (
            <div key={r.documentId} className="space-y-0.5">
              <p className="font-bold text-neutral-900">{r.date} · {r.title}</p>
              {r.results.map((x, i) => (
                <p key={i} className="flex justify-between gap-2">
                  <span>{x.name}{x.target ? <span className="text-neutral-400"> · {x.target}</span> : null}</span>
                  <span className={`font-bold shrink-0 ${TONE[x.status] ?? ''}`}>{x.value} {x.unit}</span>
                </p>
              ))}
            </div>
          ))}
        </Section>
      )}
    </div>
  );
}
