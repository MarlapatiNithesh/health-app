import React, { useRef, useState } from 'react';
import { api, localDateKey } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';
import { to12h } from '../../utils/clock';
import PrescriptionCard from '../records/PrescriptionCard';

// Records, laid out like the Meal Log: pick a day and see what was saved on that day.
// A paper is filed on the day it was added; the date written on it is shown on the paper itself.
const dayKey = (offset) => { const d = new Date(); d.setDate(d.getDate() - offset); return localDateKey(d); };
const niceDate = (key) => new Date(`${key}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const shortLabel = (key, offset) => (offset === 0 ? 'Today' : offset === 1 ? 'Yest.' : new Date(`${key}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' }));
const dayNumber = (key) => new Date(`${key}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
const TONE = {
  above_target: ['bg-amber-50/80 border-amber-100', 'text-amber-700'],
  below_target: ['bg-amber-50/80 border-amber-100', 'text-amber-700'],
  in_range: ['bg-emerald-50 border-emerald-100', 'text-emerald-700'],
};

const Card = ({ title, children, right }) => (
  <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2">
    <div className="flex items-center justify-between">
      <h4 className="text-xs font-bold text-neutral-900">{title}</h4>
      {right}
    </div>
    {children}
  </section>
);

export function RecordsScreen({ openOcrModal, openPdfModal, onOpenScreen }) {
  const [selectedDate, setSelectedDate] = useState(() => localDateKey());
  const [showAll, setShowAll] = useState(false);
  const [rereading, setRereading] = useState(null);
  const dateRef = useRef(null);
  const today = dayKey(0);

  const { data, error, reload } = useLiveData(async () => {
    const [day, overview, calendar] = await Promise.all([
      api.getRecordsDay(selectedDate),
      api.getRecordsOverview(),
      api.getRecordsCalendar(dayKey(90), today),
    ]);
    return { day, overview, marks: calendar.days ?? {} };
  }, [selectedDate], { cacheKey: `records_day_${selectedDate}` });

  const days = [0, 1, 2, 3, 4].map((o) => ({ key: dayKey(o), offset: o }));
  const pickedFromCalendar = !days.some((d) => d.key === selectedDate);
  const marks = data?.marks ?? {};
  const day = data?.day;
  const activeConditions = data?.overview?.conditions?.items ?? [];
  const isToday = selectedDate === today;

  const docs = day?.documents ?? [];
  const labs = day?.labReports ?? [];
  const rx = day?.prescriptions ?? [];
  const legacy = docs.filter((d) => d.needsReread && !labs.some((r) => r.documentId === d.id));
  const plain = docs.filter((d) => !d.needsReread && d.kind !== 'lab_report' && !rx.some((p) => p.documentId === d.id));
  const conditions = day?.conditions ?? [];
  const empty = day && docs.length === 0 && conditions.length === 0;

  const reread = async (id) => {
    setRereading(id);
    try { await api.rereadRecord(id); } catch { /* the card stays so it can be tried again */ }
    setRereading(null);
    reload();
  };

  const chip = (key, top, bottom, active) => (
    <button
      key={key}
      type="button"
      onClick={() => setSelectedDate(key)}
      className={`relative min-w-0 px-1 py-1.5 rounded-xl text-center transition cursor-pointer ${active ? 'bg-[#97E432] text-neutral-950 shadow-glow-lime' : 'bg-white border border-slate-200 text-slate-600'}`}
    >
      <span className="block text-[11px] font-bold leading-tight">{top}</span>
      <span className="block text-[9px] font-medium opacity-70 leading-tight">{bottom}</span>
      {marks[key] && <span className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${active ? 'bg-neutral-900' : 'bg-emerald-500'}`}></span>}
    </button>
  );

  return (
    <div className="p-4 space-y-3.5 pb-28 select-none text-charcoal bg-appBg min-h-full">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-neutral-900">My Records</h2>
          <p className="text-[10px] text-neutral-500">Reports, medicines and conditions</p>
        </div>
        <button
          type="button"
          onClick={openOcrModal}
          className="px-3 py-1.5 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-xs shadow-xs active:scale-95 transition cursor-pointer flex items-center space-x-1"
        >
          <span className="material-symbols-outlined text-[16px]">photo_camera</span>
          <span>Add report</span>
        </button>
      </div>

      {error && !data && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-center justify-between">
          <span className="text-xs font-bold text-red-800">Could not reach FitSure. Check your internet.</span>
          <button type="button" onClick={reload} className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer">Try again</button>
        </div>
      )}

      {/* The last five days in one row, and a calendar for any other date. A dot means something was added that day. */}
      <div className="grid grid-cols-6 gap-1 relative">
        {days.map(({ key, offset }) => chip(key, shortLabel(key, offset), dayNumber(key), selectedDate === key))}
        <button
          type="button"
          onClick={() => (dateRef.current?.showPicker ? dateRef.current.showPicker() : dateRef.current?.click())}
          aria-label="Pick another date"
          className={`rounded-xl flex flex-col items-center justify-center cursor-pointer ${pickedFromCalendar ? 'bg-[#97E432] text-neutral-950 shadow-glow-lime' : 'bg-white border border-slate-200 text-slate-600'}`}
        >
          <span className="material-symbols-outlined text-[18px]">calendar_month</span>
          <span className="text-[9px] font-bold leading-tight">{pickedFromCalendar ? dayNumber(selectedDate) : 'Pick'}</span>
        </button>
        <input ref={dateRef} type="date" max={today} value={selectedDate} onChange={(e) => e.target.value && setSelectedDate(e.target.value)} className="absolute opacity-0 pointer-events-none w-0 h-0" tabIndex={-1} />
      </div>

      <h4 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">{isToday ? 'Today' : niceDate(selectedDate)}</h4>

      {empty && (
        <div className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100">
          <h5 className="text-xs font-bold text-neutral-900">Nothing was added on this day</h5>
          <p className="text-[10px] text-neutral-500 mt-0.5">{isToday ? 'Tap Add report to save a lab report or a prescription.' : 'Pick another day, or see all your conditions below.'}</p>
        </div>
      )}

      {/* Blood report: only papers that really hold measured values */}
      {labs.map((r) => (
        <Card key={r.documentId} title="Blood report" right={<span className="text-[10px] font-bold text-sky-700 bg-sky-50 px-2 py-0.5 rounded-full">{r.results.length} results</span>}>
          <p className="text-xs font-semibold text-neutral-800">{r.title}</p>
          <p className="text-[10px] text-neutral-500">
            {[r.printedDate && `Report dated ${r.printedDate}`, r.orderedBy?.name && `Ordered by ${r.orderedBy.name}`, r.summary?.headline].filter(Boolean).join(' · ')}
          </p>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            {r.results.map((x) => {
              const [box, text] = TONE[x.status] ?? ['bg-neutral-50 border-neutral-100', 'text-neutral-800'];
              return (
                <div key={x.id} className={`p-2 rounded-xl border ${box}`}>
                  <span className="text-neutral-600 block text-[10px]">{x.plainName || x.name}</span>
                  <span className={`text-xs font-bold ${text}`}>{x.valueLabel ?? '—'} {x.unit}</span>
                  {x.target?.label && <span className="text-[9px] text-neutral-500 block">{x.target.label}</span>}
                  {x.previous?.label && <span className="text-[9px] text-neutral-400 block">Before: {x.previous.label}</span>}
                </div>
              );
            })}
          </div>
        </Card>
      ))}

      {/* Prescriptions: what the doctor wrote, tests advised, and each medicine with how to take it */}
      {rx.map((p) => (
        <PrescriptionCard
          key={`${p.documentId}:${p.medicines.map((m) => `${m.name}${m.status ?? ''}`).join('|')}`}
          p={p}
          onChanged={reload}
          onAddMedicine={onOpenScreen ? () => onOpenScreen('add_medicine') : undefined}
        />
      ))}

      {legacy.map((d) => (
        <Card key={d.id} title={d.typeLabel}>
          <p className="text-xs font-semibold text-neutral-800">{d.title}</p>
          <p className="text-[10px] text-neutral-500 leading-snug">
            {d.errorCode === 'vision_key_missing'
              ? 'Printed clinic details were saved. Handwritten medicines could not be read automatically — tap Add in Care to add your medicines.'
              : 'Could not extract medicines or test results from this paper yet. Tap Read again or add medicines manually in Care.'}
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={rereading === d.id} onClick={() => reread(d.id)} className="flex-1 py-2 rounded-xl bg-neutral-900 text-white font-bold text-xs cursor-pointer disabled:opacity-60">
              {rereading === d.id ? 'Reading…' : 'Read this paper again'}
            </button>
            {onOpenScreen && d.kind !== 'lab_report' && (
              <button type="button" onClick={() => onOpenScreen('add_medicine')} className="px-3 py-2 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-xs cursor-pointer">
                Add in Care
              </button>
            )}
          </div>
        </Card>
      ))}

      {plain.map((d) => (
        <Card key={d.id} title={d.typeLabel}>
          <p className="text-xs font-semibold text-neutral-800">{d.title}</p>
          {d.summary && <p className="text-[10px] text-neutral-500 leading-snug">{d.summary}</p>}
        </Card>
      ))}

      {/* Conditions found in the papers added on this day */}
      {conditions.length > 0 && (
        <Card title="Conditions" right={<span className="text-[10px] font-bold text-violet-700 bg-violet-50 px-2 py-0.5 rounded-full">{conditions.length} noted</span>}>
          {conditions.map((c) => (
            <div key={c.id} className="bg-neutral-50 rounded-xl px-3 py-2 border border-neutral-100">
              <p className="text-xs font-bold text-neutral-900">{c.name}</p>
              <p className="text-[10px] text-neutral-500">{[c.diagnosedYear && `Since ${c.diagnosedYear}`, c.status, c.source && `From ${c.source}`].filter(Boolean).join(' · ')}</p>
            </div>
          ))}
        </Card>
      )}

      {/* Timeline of this day, oldest first */}
      {docs.length > 0 && (
        <Card title="Timeline">
          <div className="space-y-2.5 border-l-2 border-neutral-100 ml-1.5 pl-3">
            {[...docs].reverse().map((d) => {
              const meds = d.medicines?.length ?? 0;
              const bits = d.kind === 'lab_report'
                ? [`${labs.find((r) => r.documentId === d.id)?.results.length ?? 0} results`]
                : [meds ? `${meds} ${meds === 1 ? 'medicine' : 'medicines'}` : null, d.reading?.testsAdvised?.length ? `${d.reading.testsAdvised.length} tests advised` : null, d.reading?.diagnoses?.length ? d.reading.diagnoses.join(', ') : null];
              return (
                <div key={d.id} className="relative">
                  <span className="absolute -left-[18px] top-1 w-2 h-2 rounded-full bg-emerald-500"></span>
                  <span className="text-xs font-bold text-neutral-900 block">{d.title}</span>
                  <span className="text-[10px] text-neutral-500">
                    {[d.time && to12h(d.time), d.typeLabel, d.printedDate && d.printedDate !== d.date ? `written ${d.printedDate}` : null, ...bits].filter(Boolean).join(' · ')}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* All conditions, whatever the day */}
      <button type="button" onClick={() => setShowAll((v) => !v)} className="w-full flex items-center justify-between bg-white rounded-2xl px-3.5 py-3 shadow-soft border border-neutral-100 cursor-pointer">
        <span className="text-xs font-bold text-neutral-900">All my conditions</span>
        <span className="text-[10px] font-bold text-neutral-500">{activeConditions.length} {showAll ? '▲' : '▼'}</span>
      </button>
      {showAll && (
        <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2">
          {activeConditions.length > 0 ? activeConditions.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-neutral-800">{c.name}</span>
              <span className="text-[10px] text-neutral-500 shrink-0">{c.subtitle}</span>
            </div>
          )) : <p className="text-[11px] text-neutral-500">No conditions saved yet. They are added when a paper you save mentions a diagnosis.</p>}
        </section>
      )}

      <button
        type="button"
        onClick={openPdfModal}
        className="w-full py-3 bg-neutral-900 hover:bg-neutral-800 text-white rounded-2xl text-xs font-bold flex items-center justify-center space-x-1.5 shadow-sm active:scale-95 transition cursor-pointer"
      >
        <span className="material-symbols-outlined text-[16px]">summarize</span>
        <span>Summary for my doctor</span>
      </button>
    </div>
  );
}
