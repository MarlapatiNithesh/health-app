import React, { useState } from 'react';
import { api, DATA_CHANGED_EVENT, localDateKey } from '../../services/api';
import { to12h } from '../../utils/clock';

const FOOD = { before_meal: 'before food', after_meal: 'after food', with_food: 'with food', empty_stomach: 'empty stomach' };
const STATUS = {
  taking: ['Taking', 'bg-emerald-100 text-emerald-800'],
  not_taking: ['Not taking', 'bg-neutral-100 text-neutral-600'],
  stopped: ['Stopped', 'bg-neutral-100 text-neutral-600'],
  course_over: ['Course over', 'bg-neutral-100 text-neutral-600'],
};
const addDays = (key, n) => { const d = new Date(`${key}T00:00:00`); d.setDate(d.getDate() + n); return localDateKey(d); };
const total = (m) => (/^(tablet|capsule|tab|cap)/i.test(m.form || '') && m.timesPerDay && m.durationDays ? Math.round(m.timesPerDay * m.durationDays) : null);
const when = (n) => ({ 1: 'morning', 2: 'morning and night', 3: 'morning, afternoon and night', 4: 'four times a day' }[n] ?? null);
const niceDate = (key) => (key ? new Date(`${key}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** The same shape the day view gives, built from one reading (used right after an upload). */
export function prescriptionFromReading(row) {
  const r = row.reading ?? {};
  return {
    documentId: row.documentId, title: row.title, date: row.date, kind: row.kind,
    clinic: r.clinic ?? null, doctorName: r.doctorName ?? null,
    patient: { name: r.patientName ?? null, age: r.patientAge ?? null, sex: r.patientSex ?? null },
    vitals: r.vitals ?? null, complaints: r.complaints ?? [], history: r.history ?? [], diagnoses: r.diagnoses ?? [],
    testsAdvised: r.testsAdvised ?? [], medicines: (r.medicines ?? []).map((m, index) => ({ ...m, index })),
    advice: r.advice ?? [], plan: r.plan ?? null, followUp: r.followUp ?? null, unclear: r.unclear ?? [],
  };
}

// One prescription: what the doctor wrote, the tests advised (not results) and each medicine on its own line.
// The person chooses which medicines they really take; only those reach My Medicines, Home and the reminders.
export default function PrescriptionCard({ p, onChanged, onAddMedicine }) {
  const today = localDateKey();
  const unsaved = p.medicines.every((m) => !m.status || m.status === 'prescribed');
  const [editing, setEditing] = useState(unsaved);
  const [rows, setRows] = useState(() => p.medicines.map((m) => {
    const start = p.date; // the course starts the day the paper was added
    const endDay = m.durationDays && start ? addDays(start, m.durationDays - 1) : null;
    const over = Boolean(endDay && endDay < today);
    return { index: m.index, name: m.name, take: m.status ? m.status === 'taking' : !over, stillTaking: false, over, endDay };
  }));
  const [statuses, setStatuses] = useState(() => p.medicines.map((m) => m.status));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [again, setAgain] = useState(false);
  const [showMeds, setShowMeds] = useState(unsaved); // a saved prescription is folded: one line until tapped
  const [showTests, setShowTests] = useState(false);

  const setRow = (i, patch) => setRows((rs) => rs.map((r, n) => (n === i ? { ...r, ...patch } : r)));

  const save = async () => {
    setSaving(true); setError('');
    try {
      const res = await api.confirmRecordMedicines(p.documentId, rows.map((r) => ({
        index: r.index, take: r.over ? r.stillTaking : r.take, ...(r.stillTaking ? { stillTaking: true } : {}),
        ...(r.name.trim() && r.name.trim() !== p.medicines[r.index]?.name ? { name: r.name.trim() } : {}),
      })));
      setStatuses((res.medicines ?? []).map((m) => m.status));
      window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { endpoint: 'documents', method: 'POST' } }));
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
      setSavedNotice('Saved to My Medicines & Guardian view');
      setEditing(false);
      onChanged?.();
    } catch (err) {
      setError(err?.message || 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const reread = async () => {
    setAgain(true); setError('');
    try {
      await api.rereadRecord(p.documentId);
      window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { endpoint: 'documents', method: 'POST' } }));
      onChanged?.();
    } catch (err) {
      setError(err?.message || 'Could not read it again. Please try later.');
    } finally {
      setAgain(false);
    }
  };

  const v = p.vitals ?? {};
  const vitals = [['Pulse', v.pulse], ['BP', v.bp], ['SpO2', v.spo2], ['Temp', v.temperatureText], ['Weight', v.weightKg && `${v.weightKg}${/kg/i.test(v.weightKg) ? '' : ' kg'}`]].filter(([, x]) => x);
  const who = [p.patient?.name, p.patient?.age, p.patient?.sex].filter(Boolean).join(' · ');

  return (
    <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2.5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-bold text-neutral-900">Prescription</h4>
          <span className="text-[10px] font-semibold text-neutral-400">{niceDate(p.date)}{p.time ? ` · ${p.time}` : ''}</span>
        </div>
        <p className="text-[11px] font-semibold text-neutral-700">{[p.clinic, p.doctorName].filter(Boolean).join(' · ') || p.title}</p>
        {who && <p className="text-[10px] text-neutral-500">{who}</p>}
        {p.printedDate && p.printedDate !== p.date && <p className="text-[10px] text-neutral-400">Written on the paper: {niceDate(p.printedDate)}</p>}
      </div>

      {(p.complaints.length > 0 || p.history.length > 0 || p.diagnoses.length > 0) && (
        <div className="space-y-0.5 text-[11px] text-neutral-700">
          {p.complaints.length > 0 && <p><span className="font-bold">Problem:</span> {p.complaints.join('; ')}</p>}
          {p.history.length > 0 && <p><span className="font-bold">History:</span> {p.history.join('; ')}</p>}
          {p.diagnoses.length > 0 && <p><span className="font-bold">Diagnosis:</span> {p.diagnoses.join('; ')}</p>}
        </div>
      )}

      {vitals.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {vitals.map(([k, x]) => <span key={k} className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-700">{k} {x}</span>)}
        </div>
      )}

      {p.testsAdvised.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowTests((v) => !v)} className="w-full flex items-center justify-between cursor-pointer">
            <span className="text-[10px] font-bold uppercase tracking-wide text-neutral-500">{p.testsAdvised.length} tests advised · no results yet</span>
            <span className="text-[10px] text-neutral-400">{showTests ? '▲' : '▼'}</span>
          </button>
          {showTests && (
            <div className="flex flex-wrap gap-1.5 mt-1">
              {p.testsAdvised.map((t) => <span key={t} className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-50 border border-sky-100 text-sky-900">{t}</span>)}
            </div>
          )}
        </div>
      )}

      {p.medicines.length > 0 ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <button type="button" onClick={() => setShowMeds((v) => !v)} className="text-[10px] font-bold uppercase tracking-wide text-neutral-500 cursor-pointer">
              {p.medicines.length} {p.medicines.length === 1 ? 'medicine' : 'medicines'}{!editing ? ` · ${statuses.filter((x) => x === 'taking').length} taking` : ''} {showMeds || editing ? '▲' : '▼'}
            </button>
            {!editing && showMeds && <button type="button" onClick={() => setEditing(true)} className="text-[10px] font-bold text-emerald-700 cursor-pointer">Change</button>}
          </div>
          {editing && <p className="text-[11px] font-bold text-neutral-900">Tick the medicines you take. Only those are added to My Medicines.</p>}

          {(showMeds || editing) && p.medicines.map((m, i) => {
            const row = rows[i];
            const how = [m.timesPerDay ? `${m.timesPerDay} ${m.timesPerDay === 1 ? 'time' : 'times'} a day${when(m.timesPerDay) && m.timesPerDay <= 3 ? ` (${when(m.timesPerDay)})` : ''}` : null, m.durationDays ? `for ${m.durationDays} days` : null, FOOD[m.mealRule], m.form && m.form !== 'tablet' ? m.form : null].filter(Boolean).join(' · ') || 'How to take it was not written';
            const count = total(m);
            const doubtful = (m.legibility < 0.7 || m.seenByOne) && !m.userCorrected;
            return (
              <div key={m.index} className={`rounded-xl border px-3 py-2 ${editing && (row.over ? row.stillTaking : row.take) ? 'bg-lime-50/60 border-lime-200' : 'bg-neutral-50 border-neutral-100'}`}>
                <div className="flex items-start gap-2">
                  {editing && (
                    <input
                      type="checkbox"
                      checked={row.over ? row.stillTaking : row.take}
                      onChange={(e) => (row.over ? setRow(i, { stillTaking: e.target.checked }) : setRow(i, { take: e.target.checked }))}
                      aria-label={`I take ${m.name}`}
                      className="mt-1 w-4 h-4 accent-lime-600 shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    {editing ? (
                      <input
                        type="text"
                        value={row.name}
                        onChange={(e) => setRow(i, { name: e.target.value })}
                        className="w-full bg-transparent text-xs font-bold text-neutral-900 focus:outline-none border-b border-transparent focus:border-neutral-300"
                      />
                    ) : (
                      <p className="text-xs font-bold text-neutral-900 truncate">{m.name}</p>
                    )}
                    <p className="text-[10px] text-neutral-600">{[m.strength, how].filter(Boolean).join(' · ')}</p>
                    {(m.unitsPerPack || m.prescribedQuantity || count || m.usedFor) && (
                      <p className="text-[10px] text-neutral-500">
                        {[
                          m.unitsPerPack && `${m.unitsPerPack} ${m.unitLabel || (m.form && /capsule/i.test(m.form) ? 'capsules' : 'tablets')} per sheet`,
                          (m.prescribedQuantity || count) && `${m.prescribedQuantity || count} prescribed`,
                          m.usedFor && `Usually for ${m.usedFor}`,
                        ].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {!editing && statuses[i] === 'taking' && (m.takeTimes ?? []).length > 0 && (
                      <p className="text-[10px] font-bold text-emerald-800">Take at {m.takeTimes.map(to12h).join(', ')}{m.takeUntil ? ` · until ${niceDate(m.takeUntil)}` : ''}</p>
                    )}
                    {editing && (m.alternatives ?? []).length > 0 && (m.legibility < 0.8) && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span className="text-[10px] text-neutral-500">Or:</span>
                        {m.alternatives.map((alt) => <button key={alt} type="button" onClick={() => setRow(i, { name: alt })} className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-neutral-300 text-neutral-700 cursor-pointer">{alt}</button>)}
                      </div>
                    )}
                    {doubtful && <p className="text-[10px] font-bold text-amber-700">{m.seenByOne ? 'Only one of our two readers saw this one. Please check it.' : 'The handwriting was hard to read. Please check the name.'}</p>}
                    {editing && row.over && <p className="text-[10px] font-semibold text-neutral-500">This course ended on {niceDate(row.endDay)}. Tick only if you still take it.</p>}
                  </div>
                  {!editing && STATUS[statuses[i]] && <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${STATUS[statuses[i]][1]}`}>{STATUS[statuses[i]][0]}</span>}
                </div>
              </div>
            );
          })}

          {savedNotice && <p className="text-[11px] font-bold text-emerald-700">{savedNotice}</p>}
          {error && <p className="text-[11px] font-bold text-red-700">{error}</p>}
          {editing && (
            <button type="button" disabled={saving} onClick={save} className="w-full py-2.5 rounded-xl bg-[#97E432] text-neutral-950 font-black text-xs active:scale-95 transition cursor-pointer disabled:opacity-60">
              {saving ? 'Saving…' : 'Save my medicines'}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-1.5">
          <p className="text-[11px] text-neutral-500">No medicine was found on this paper.</p>
          {onAddMedicine && (
            <button type="button" onClick={onAddMedicine} className="px-3 py-1.5 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-[11px] cursor-pointer">
              Add medicine manually in Care
            </button>
          )}
        </div>
      )}

      {(p.advice.length > 0 || p.plan || p.followUp) && (
        <div className="text-[11px] text-neutral-700 space-y-0.5 border-t border-neutral-100 pt-2">
          {p.advice.map((a) => <p key={a}>• {a}</p>)}
          {p.plan && <p><span className="font-bold">Plan:</span> {p.plan}</p>}
          {p.followUp && <p><span className="font-bold">Come back:</span> {p.followUp}</p>}
        </div>
      )}
      {p.unclear.length > 0 && <p className="text-[10px] text-amber-700">Hard to read: {p.unclear.join('; ')}</p>}

      <button type="button" disabled={again} onClick={reread} className="text-[10px] font-bold text-neutral-400 hover:text-neutral-700 cursor-pointer">
        {again ? 'Reading again…' : 'Not right? Read this paper again'}
      </button>
    </section>
  );
}
