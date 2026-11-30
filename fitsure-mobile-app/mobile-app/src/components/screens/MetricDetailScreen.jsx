import React, { useState } from 'react';
import { api, localDateKey } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';
import { useDialog } from '../common/AppDialog';

// The history of one health number: Day, Week, Month, 3 Months and Year, with earlier and later periods.
// Same look as the rest of the app; the numbers come from what the phone and your own readings saved.
const RANGES = [['D', 'Day'], ['W', 'Week'], ['M', 'Month'], ['3M', '3 Months'], ['Y', 'Year']];
const num = (n) => (n == null ? '–' : Math.round(n).toLocaleString());
const hm = (min) => (min == null ? '–' : `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`);

export const METRICS = {
  steps: { title: 'Steps', icon: 'directions_walk', tone: 'text-orange-500', bar: '#fb923c', unit: 'steps', fmt: num, kind: 'total' },
  calories: { title: 'Calories burned', icon: 'local_fire_department', tone: 'text-amber-500', bar: '#f59e0b', unit: 'kcal', fmt: num, kind: 'total' },
  distance: { title: 'Distance', icon: 'route', tone: 'text-teal-500', bar: '#14b8a6', unit: 'km', fmt: (v) => (v == null ? '–' : (v / 1000).toFixed(1)), kind: 'total' },
  sleep: { title: 'Sleep', icon: 'bedtime', tone: 'text-indigo-500', bar: '#818cf8', unit: '', fmt: hm, kind: 'total' },
  heart_rate: { title: 'Heart rate', icon: 'favorite', tone: 'text-red-500', bar: '#f87171', unit: 'bpm', fmt: num, kind: 'reading' },
  blood_glucose: { title: 'Blood glucose', icon: 'bloodtype', tone: 'text-violet-500', bar: '#a78bfa', unit: 'mg/dL', fmt: num, kind: 'reading', log: 'glucose' },
  hydration: { title: 'Water', icon: 'water_drop', tone: 'text-sky-500', bar: '#38bdf8', unit: 'glasses', fmt: (v) => (v == null ? '–' : (Math.round((v / 250) * 10) / 10).toString()), kind: 'total', water: true },
  spo2: { title: 'Blood oxygen', icon: 'air', tone: 'text-sky-500', bar: '#38bdf8', unit: '%', fmt: num, kind: 'reading' },
};

const niceMax = (v) => {
  if (!v || v <= 0) return 10;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
};
const dayLabel = (key) => new Date(`${key}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });

function periodLabel(r, today) {
  if (!r) return '';
  if (r.range === 'D') return r.anchor === today ? 'Today' : new Date(`${r.anchor}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' });
  if (r.range === 'M') return new Date(`${r.from}T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  if (r.range === 'Y') return `${new Date(`${r.from}T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })} to ${new Date(`${r.to}T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`;
  return `${dayLabel(r.from)} to ${dayLabel(r.to > today ? today : r.to)}`;
}

function Chart({ r, spec, picked, onPick }) {
  const W = 340; const H = 150; const padB = 18; const padR = 30; const top = 6;
  const bs = r.buckets;
  const peak = Math.max(0, ...bs.map((b) => (spec.kind === 'reading' ? (b.max ?? 0) : (b.value ?? 0))), r.range === 'D' || !r.summary.goal ? 0 : r.summary.goal);
  const max = niceMax(peak);
  const lo = spec.kind === 'reading' ? Math.max(0, Math.min(...bs.filter((b) => b.min != null).map((b) => b.min), max) * 0.7) : 0;
  const y = (v) => top + (H - padB - top) * (1 - (v - lo) / (max - lo || 1));
  const slot = (W - padR) / bs.length;
  const every = bs.length > 24 ? 6 : bs.length > 13 ? 5 : bs.length > 7 ? 3 : 1;
  const ticks = [lo, lo + (max - lo) / 2, max];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-40" role="img" aria-label={`${spec.title} chart`}>
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1="0" x2={W - padR} y1={y(t)} y2={y(t)} stroke="#e5e7eb" strokeWidth="1" strokeDasharray={i === 0 ? '' : '3 3'} />
          <text x={W - padR + 4} y={y(t) + 3} fontSize="9" fill="#9ca3af">{spec.kind === 'reading' || spec.unit === 'steps' || spec.unit === 'kcal' ? num(t) : spec.fmt(t)}</text>
        </g>
      ))}
      {r.summary.goal && r.range !== 'D' && spec.kind === 'total' && r.summary.goal <= max && (
        <line x1="0" x2={W - padR} y1={y(r.summary.goal)} y2={y(r.summary.goal)} stroke="#84cc16" strokeWidth="1" strokeDasharray="4 3" />
      )}
      {bs.map((b, i) => {
        const cx = i * slot + slot / 2;
        const w = Math.max(3, slot * 0.58);
        const active = picked === b.key;
        if (b.value == null) return <rect key={b.key} x={cx - w / 2} y={H - padB - 2} width={w} height="2" rx="1" fill="#e5e7eb" />;
        return (
          <g key={b.key} onClick={() => onPick(active ? null : b.key)} className="cursor-pointer">
            <rect x={cx - slot / 2} y="0" width={slot} height={H - padB} fill="transparent" />
            {spec.kind === 'reading' ? (
              <>
                <rect x={cx - w / 2} y={y(b.max)} width={w} height={Math.max(3, y(b.min) - y(b.max))} rx={w / 2} fill={active ? spec.bar : `${spec.bar}66`} />
                <circle cx={cx} cy={y(b.value)} r={Math.max(2.5, w / 2.4)} fill={spec.bar} />
              </>
            ) : (
              <rect x={cx - w / 2} y={y(b.value)} width={w} height={Math.max(2, H - padB - y(b.value))} rx={Math.min(4, w / 2)} fill={spec.bar} opacity={picked && !active ? 0.45 : 1} />
            )}
          </g>
        );
      })}
      {bs.map((b, i) => (i % every === 0 ? <text key={`l${b.key}`} x={i === 0 ? 0 : i * slot + slot / 2} y={H - 4} fontSize="9" textAnchor={i === 0 ? "start" : "middle"} fill="#9ca3af">{b.label}</text> : null))}
    </svg>
  );
}

export function MetricDetailScreen({ metric, onBack, openLogVitals }) {
  const spec = METRICS[metric];
  const today = localDateKey();
  const [range, setRange] = useState('D');
  const [anchor, setAnchor] = useState(today);
  const [picked, setPicked] = useState(null);
  const { notify } = useDialog();
  const [waterMl, setWaterMl] = useState('');
  const addWater = async (amount) => {
    try { await api.logNutritionWater(amount.glasses ?? 1, amount.ml ?? null); setWaterMl(''); } catch (err) { notify({ title: 'Could not save the water', message: err?.message || 'Please try again.' }); }
  };
  const { data: r, loading, error } = useLiveData(() => api.getVitalsSeries(metric, range, anchor), [metric, range, anchor]);

  const changeRange = (next) => { setRange(next); setAnchor(today); setPicked(null); };
  const go = (to) => { if (to) { setAnchor(to); setPicked(null); } };
  const sum = r?.summary;
  const pickedBucket = r?.buckets?.find((b) => b.key === picked) ?? null;
  const headline = pickedBucket ? pickedBucket.value : sum?.headline;
  const caption = pickedBucket
    ? `${r.range === 'D' ? `${pickedBucket.label}` : r.range === '3M' ? `week of ${pickedBucket.label}` : pickedBucket.label}${spec.kind === 'total' && r.range !== 'W' && r.range !== 'M' && r.range !== 'D' ? ' · average per day' : ''}`
    : (sum?.headlineLabel ?? '');
  const goalText = sum?.goal && !pickedBucket && r?.range === 'D' ? (metric === 'sleep' ? `of ${hm(sum.goal)}` : `of ${num(sum.goal)} ${spec.unit}`) : null;

  return (
    <div className="p-4 space-y-3 pb-28 select-none text-charcoal bg-appBg min-h-full">
      {/* Back and the name of the number */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={onBack} aria-label="Back" className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer">
            <span className="material-symbols-outlined text-[20px]">arrow_back</span>
          </button>
          <div>
            <h2 className="text-sm font-bold text-neutral-900 flex items-center gap-1.5"><span className={`material-symbols-outlined text-[18px] ${spec.tone}`}>{spec.icon}</span>{spec.title}</h2>
            <p className="text-[10px] text-neutral-500">From your phone and the readings you logged</p>
          </div>
        </div>
        {spec.log && openLogVitals && (
          <button type="button" onClick={() => openLogVitals(spec.log)} className="px-3 py-1.5 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-xs shadow-xs cursor-pointer">+ Log</button>
        )}
      </div>

      {/* Day / Week / Month / 3 Months / Year */}
      <div className="flex items-center bg-white p-0.5 rounded-full border border-slate-200">
        {RANGES.map(([key, label]) => (
          <button key={key} type="button" onClick={() => changeRange(key)} title={label} className={`flex-1 py-1.5 rounded-full text-[11px] font-bold cursor-pointer transition ${range === key ? 'bg-[#97E432] text-neutral-950' : 'text-neutral-600'}`}>{key}</button>
        ))}
      </div>

      {/* Earlier / later */}
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-neutral-900">{periodLabel(r, today) || '…'}</p>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => go(r?.prev)} aria-label="Earlier" className="w-8 h-8 rounded-full bg-white border border-slate-200 text-slate-600 cursor-pointer">‹</button>
          <button type="button" onClick={() => go(r?.next)} disabled={!r?.next} aria-label="Later" className="w-8 h-8 rounded-full bg-white border border-slate-200 text-slate-600 cursor-pointer disabled:opacity-30">›</button>
          {anchor !== today && <button type="button" onClick={() => go(today)} className="px-2.5 h-8 rounded-full bg-white border border-slate-200 text-[10px] font-bold text-neutral-700 cursor-pointer">Now</button>}
        </div>
      </div>

      {/* Water: pick how much you drank. Nothing is added on its own. */}
      {spec.water && (
        <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2">
          <p className="text-xs font-bold text-neutral-900">How much did you drink?</p>
          <div className="grid grid-cols-4 gap-1.5">
            {[['1 glass', { glasses: 1 }], ['2 glasses', { glasses: 2 }], ['250 ml', { ml: 250 }], ['500 ml', { ml: 500 }]].map(([label, amount]) => (
              <button key={label} type="button" onClick={() => addWater(amount)} className="py-2 rounded-xl bg-sky-50 text-sky-700 font-bold text-[11px] border border-sky-100 active:scale-95 transition cursor-pointer">{label}</button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <input type="number" inputMode="numeric" min="1" value={waterMl} onChange={(e) => setWaterMl(e.target.value)} placeholder="Other amount in ml" className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold" />
            <button type="button" disabled={!(Number(waterMl) > 0)} onClick={() => addWater({ ml: Math.round(Number(waterMl)) })} className="px-4 py-2 rounded-xl bg-sky-500 text-white font-bold text-xs disabled:opacity-40 cursor-pointer">Add</button>
          </div>
        </section>
      )}

      {/* The number */}
      <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100">
        <div className="flex items-baseline gap-1.5">
          <span className="text-xl font-black text-neutral-900">{headline == null ? '–' : spec.fmt(headline)}</span>
          <span className="text-[11px] font-semibold text-neutral-400">{spec.unit}</span>
          {goalText && <span className="text-[11px] text-neutral-500">{goalText}{sum.goalPercent != null ? ` · ${sum.goalPercent}%` : ''}</span>}
        </div>
        <p className="text-[10px] text-neutral-500 mb-1">{caption}</p>

        {loading && !r && <p className="text-xs text-neutral-400 text-center py-10">Loading…</p>}
        {error && !r && <p className="text-xs text-red-600 text-center py-10">Could not load this. Please try again.</p>}
        {r && (r.hasData ? (
          <>
            <Chart r={r} spec={spec} picked={picked} onPick={setPicked} />
            {r.range === 'D' && spec.kind === 'total' && !r.hourly && <p className="text-[10px] text-neutral-400">Hour by hour is not saved for this day, only the total.</p>}
          </>
        ) : (
          <div className="py-8 text-center space-y-1">
            <p className="text-xs font-bold text-neutral-900">No {spec.title.toLowerCase()} for this period</p>
            <p className="text-[10px] text-neutral-500">{metric === 'blood_glucose' ? 'Tap + Log to add a reading.' : 'It appears here after your phone or watch shares it.'}</p>
          </div>
        ))}
      </section>

      {/* Lowest, average, highest */}
      {r?.hasData && (
        <div className="grid grid-cols-3 gap-2">
          {[
            [spec.kind === 'reading' ? 'Lowest' : 'Least', sum.min],
            [spec.kind === 'reading' ? 'Average' : (r.range === 'D' ? 'Total' : 'Total'), spec.kind === 'reading' ? sum.headline : (sum.total ?? sum.headline)],
            [spec.kind === 'reading' ? 'Highest' : 'Most', sum.max],
          ].map(([label, value]) => (
            <div key={label} className="bg-white rounded-xl py-2 text-center shadow-soft border border-neutral-100">
              <div className="text-xs font-black text-neutral-900">{value == null ? '–' : spec.fmt(value)}</div>
              <div className="text-[9px] font-semibold text-neutral-400">{label}{spec.unit && spec.kind === 'reading' ? ` ${spec.unit}` : ''}</div>
            </div>
          ))}
        </div>
      )}

      {r?.hasData && sum.latest && spec.kind === 'reading' && (
        <div className="bg-white rounded-2xl px-3.5 py-3 shadow-soft border border-neutral-100 flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-neutral-400">Latest reading</p>
            <p className="text-xs font-bold text-neutral-900">{spec.fmt(sum.latest.value)} {spec.unit}</p>
          </div>
          <p className="text-[10px] text-neutral-500">{new Date(sum.latest.at).toLocaleString('en-US', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>
        </div>
      )}
      {r?.hasData && spec.kind === 'total' && sum.days && r.range !== 'D' && (
        <p className="text-[10px] text-neutral-500 text-center">{sum.days} {sum.days === 1 ? 'day' : 'days'} with data in this period</p>
      )}
    </div>
  );
}
