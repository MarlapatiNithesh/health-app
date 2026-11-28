import React, { useState } from 'react';
import { api } from '../../services/api';
import {
  BigButton, Card, Empty, ErrorBox, LabeledInput, Loading, Page, Segmented, Sheet, StatusBadge, Title, useLoad, useToast,
} from '../ui/senior';

const MEASURES = [
  { id: 'blood_pressure', label: 'Blood pressure', icon: 'bloodtype', unit: 'mmHg' },
  { id: 'blood_glucose', label: 'Blood sugar', icon: 'glucose', unit: 'mg/dL' },
  { id: 'heart_rate', label: 'Heart rate', icon: 'cardiology', unit: 'beats/min' },
  { id: 'spo2', label: 'Oxygen level', icon: 'air', unit: '%' },
  { id: 'weight', label: 'Weight', icon: 'monitor_weight', unit: 'kg' },
];

const TREND_WORDS = { rising: 'Going up lately', falling: 'Going down lately', steady: 'Staying steady' };

function Tile({ icon, label, value, unit, status, note }) {
  return (
    <Card>
      <div className="flex items-center gap-2 text-slate-800">
        <span className="material-symbols-outlined text-[28px]" aria-hidden="true">{icon}</span>
        <p className="text-xl font-bold">{label}</p>
      </div>
      {value == null ? (
        <p className="mt-2 text-xl text-slate-700">No reading yet</p>
      ) : (
        <>
          <p className="mt-1 text-[40px] font-extrabold leading-tight">{value} <span className="text-xl font-bold text-slate-700">{unit}</span></p>
          {status && <StatusBadge level={status.level}>{status.label}</StatusBadge>}
          {note && <p className="mt-2 text-lg text-slate-700">{note}</p>}
        </>
      )}
    </Card>
  );
}

function AddReadingSheet({ open, onClose, onSaved }) {
  const [measure, setMeasure] = useState('blood_pressure');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [context, setContext] = useState('fasting');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [advice, setAdvice] = useState(null);

  const reset = () => { setA(''); setB(''); setError(''); setAdvice(null); };
  const choose = (id) => { setMeasure(id); reset(); };

  const save = async () => {
    setError('');
    const n = (v) => Number(String(v).replace(',', '.'));
    let payload;
    if (measure === 'blood_pressure') {
      if (!a || !b) return setError('Please type both numbers: the top one and the bottom one.');
      payload = { metric: 'blood_pressure', systolic: n(a), diastolic: n(b) };
    } else if (!a) {
      return setError('Please type your number.');
    } else if (measure === 'blood_glucose') {
      payload = { metric: 'blood_glucose', value: n(a), unit: 'mg/dL', context };
    } else if (measure === 'weight') {
      payload = { metric: 'weight', value: n(a), unit: 'kg' };
    } else {
      payload = { metric: measure, value: n(a) };
    }
    setSaving(true);
    try {
      const res = await api.logReading(payload);
      if (res.advice) {
        setAdvice(res.advice);
        onSaved(true);
      } else {
        reset();
        onSaved(false);
      }
    } catch (err) {
      setError(err.message || 'Could not save that. Please check the number and try again.');
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  const current = MEASURES.find((m) => m.id === measure);
  return (
    <Sheet open={open} title="Add a reading" onClose={() => { reset(); onClose(); }}>
      {advice ? (
        <div className="space-y-4">
          <div role="alert" className="rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-xl font-bold text-red-900">{advice.message}</div>
          <BigButton variant="secondary" onClick={() => { reset(); onClose(); }}>Done</BigButton>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            {MEASURES.map((m) => (
              <button key={m.id} type="button" onClick={() => choose(m.id)} aria-pressed={measure === m.id}
                className={`min-h-[56px] rounded-2xl border-2 px-2 text-lg font-bold ${measure === m.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-400'}`}>
                {m.label}
              </button>
            ))}
          </div>
          {measure === 'blood_pressure' ? (
            <>
              <LabeledInput label="Top number" hint="The bigger number, for example 130" value={a} onChange={(v) => setA(v.replace(/\D/g, ''))} inputMode="numeric" maxLength={3} />
              <LabeledInput label="Bottom number" hint="The smaller number, for example 80" value={b} onChange={(v) => setB(v.replace(/\D/g, ''))} inputMode="numeric" maxLength={3} />
            </>
          ) : (
            <LabeledInput label={`${current.label} (${current.unit})`} value={a} onChange={(v) => setA(v.replace(/[^\d.,]/g, ''))} inputMode="decimal" maxLength={6} />
          )}
          {measure === 'blood_glucose' && (
            <Segmented value={context} onChange={setContext} options={[{ value: 'fasting', label: 'Before eating' }, { value: 'after_meal', label: 'After eating' }]} />
          )}
          <ErrorBox message={error} />
          <BigButton disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save reading'}</BigButton>
        </div>
      )}
    </Sheet>
  );
}

function TodayView({ toast }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [vitals, bp, sugar] = await Promise.all([
      api.getVitals(),
      api.getVitalsHistory('blood_pressure', 30),
      api.getVitalsHistory('blood_glucose', 30),
    ]);
    return { vitals, bp: bp.summary.latest, sugar: sugar.summary.latest };
  });
  const [adding, setAdding] = useState(false);
  const [accepting, setAccepting] = useState(false);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  const { vitals, bp, sugar } = data;
  const watch = vitals.watch ?? {};
  const insight = vitals.insight;

  const accept = async () => {
    setAccepting(true);
    try {
      await api.acceptVitalsInsight(insight.suggestion.key);
      toast('Added to your list for today.');
      await reload();
    } catch (err) {
      toast(err.message || 'Could not add that.');
    } finally {
      setAccepting(false);
    }
  };

  return (
    <div className="space-y-5">
      <BigButton icon="add" onClick={() => setAdding(true)}>Add a reading</BigButton>

      {insight && (
        <Card className="border-[#65a30d] bg-[#f7fee7]">
          <p className="text-2xl font-extrabold">{insight.title}</p>
          <p className="mt-1 text-lg text-slate-800">{insight.body}</p>
          {insight.suggestion && !insight.accepted && (
            <BigButton className="mt-3" variant="dark" disabled={accepting} onClick={accept}>{insight.suggestion.label}: add to today</BigButton>
          )}
        </Card>
      )}

      <Tile icon="bloodtype" label="Blood pressure" value={bp?.value} unit="mmHg" status={bp && { level: bp.status, label: bp.statusLabel }} note={bp && `${bp.day}, ${bp.time}`} />
      <Tile icon="glucose" label="Blood sugar" value={sugar?.value} unit="mg/dL" status={sugar && { level: sugar.status, label: sugar.statusLabel }} note={sugar && `${sugar.day}, ${sugar.time}`} />
      <Tile icon="cardiology" label="Resting heart rate" value={watch.restingHeartRate?.value} unit="beats/min" status={watch.restingHeartRate && { level: watch.restingHeartRate.status === 'in_range' ? 'good' : 'watch', label: watch.restingHeartRate.status === 'in_range' ? 'Good' : 'Check with your doctor' }} />
      <Tile icon="air" label="Oxygen level" value={watch.spo2?.value} unit="%" status={watch.spo2 && { level: watch.spo2.status === 'in_range' ? 'good' : 'watch', label: watch.spo2.status === 'in_range' ? 'Good' : 'A little low' }} />
      <Tile icon="directions_walk" label="Steps today" value={watch.steps?.value?.toLocaleString()} unit="steps" note={watch.steps && `Goal ${watch.steps.goal.toLocaleString()} (${watch.steps.percent}% done)`} />
      <Tile icon="bedtime" label="Last night's sleep" value={watch.sleep?.label} unit="" note={watch.sleep && `Goal ${watch.sleep.goalLabel}`} />
      {!watch.steps && !watch.sleep && !watch.restingHeartRate && (
        <p className="text-lg text-slate-700">Steps, heart rate and sleep appear here when your phone or watch shares them. You can turn this on under More, then Health data.</p>
      )}

      <AddReadingSheet open={adding} onClose={() => setAdding(false)} onSaved={(keepOpen) => { if (!keepOpen) { setAdding(false); toast('Reading saved.'); } reload(); }} />
    </div>
  );
}

function HistoryView() {
  const [metric, setMetric] = useState('blood_pressure');
  const [days, setDays] = useState(30);
  const { data, error, loading, reload } = useLoad(() => api.getVitalsHistory(metric, days), [metric, days]);
  const m = MEASURES.find((x) => x.id === metric);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        {MEASURES.map((x) => (
          <button key={x.id} type="button" onClick={() => setMetric(x.id)} aria-pressed={metric === x.id}
            className={`min-h-[56px] rounded-2xl border-2 px-2 text-lg font-bold ${metric === x.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-400'}`}>
            {x.label}
          </button>
        ))}
      </div>
      <Segmented value={days} onChange={setDays} options={[{ value: 7, label: '7 days' }, { value: 30, label: '30 days' }, { value: 90, label: '90 days' }]} />

      {loading && !data ? <Loading /> : error && !data ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          {data.summary.count === 0 ? (
            <Empty icon="monitor_heart" title="No readings yet" text={`Add your ${m.label.toLowerCase()} on the Today tab and it will be listed here.`} />
          ) : (
            <Card>
              <p className="text-xl text-slate-700">Last reading</p>
              <p className="text-[40px] font-extrabold leading-tight">{data.summary.latest.value} <span className="text-xl font-bold text-slate-700">{data.summary.latest.unit}</span></p>
              {data.summary.latest.statusLabel && <StatusBadge level={data.summary.latest.status}>{data.summary.latest.statusLabel}</StatusBadge>}
              <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
                {[['Average', data.summary.average], ['Lowest', data.summary.lowest], ['Highest', data.summary.highest]].map(([k, v]) => (
                  <div key={k} className="rounded-2xl bg-slate-100 p-3">
                    <dt className="text-base font-semibold text-slate-700">{k}</dt>
                    <dd className="text-2xl font-extrabold">{v}</dd>
                  </div>
                ))}
              </dl>
              {data.summary.trend && <p className="mt-3 text-lg font-semibold">{TREND_WORDS[data.summary.trend]}</p>}
            </Card>
          )}
          {data.days.map((day) => (
            <Card key={day.date}>
              <p className="mb-2 text-2xl font-extrabold">{day.label}</p>
              <ul className="divide-y-2 divide-slate-100">
                {day.items.map((r, i) => (
                  <li key={`${r.recordedAt}-${i}`} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-2xl font-bold">{r.value} <span className="text-lg text-slate-700">{r.unit}</span></p>
                      <p className="text-lg text-slate-700">{r.time} · {r.source}</p>
                    </div>
                    {r.statusLabel && <StatusBadge level={r.status}>{r.statusLabel}</StatusBadge>}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </>
      )}
    </div>
  );
}

export function VitalsScreen() {
  const [view, setView] = useState('today');
  const [toast, toastNode] = useToast();
  return (
    <Page>
      <Title sub="Your numbers in plain words, and how they changed.">My health</Title>
      <Segmented value={view} onChange={setView} options={[{ value: 'today', label: 'Today' }, { value: 'history', label: 'History' }]} />
      {view === 'today' ? <TodayView toast={toast} /> : <HistoryView />}
      {toastNode}
    </Page>
  );
}
