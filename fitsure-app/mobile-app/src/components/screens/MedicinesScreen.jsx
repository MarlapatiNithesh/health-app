import React, { useState } from 'react';
import { api } from '../../services/api';
import {
  BigButton, Card, Empty, ErrorBox, LabeledInput, Loading, Page, Segmented, SectionTitle, Sheet, StatusBadge, Title, useLoad, useToast,
} from '../ui/senior';

const STATUS_WORDS = {
  taken: 'Taken', due: 'Time to take', upcoming: 'Later today', snoozed: 'Reminding you later', skipped: 'Skipped', missed: 'Missed',
};

function DoseCard({ dose, busy, confirmSkip, onTake, onSnooze, onSkipAsk, onSkipConfirm, onSkipCancel }) {
  const open = ['due', 'upcoming', 'snoozed'].includes(dose.status);
  return (
    <Card className={dose.status === 'due' ? 'border-amber-400 bg-amber-50' : ''}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[32px] font-extrabold leading-none">{dose.time}</p>
          <p className="mt-2 text-2xl font-bold">{dose.name}</p>
          {dose.note && <p className="text-lg text-slate-700">{dose.note}</p>}
        </div>
        <StatusBadge level={dose.status}>{STATUS_WORDS[dose.status] ?? dose.status}</StatusBadge>
      </div>
      {dose.status === 'taken' && dose.takenTime && <p className="mt-3 text-lg font-semibold text-green-900">Taken at {dose.takenTime}</p>}
      {open && (
        <div className="mt-4 space-y-3">
          <BigButton icon="check" disabled={busy} onClick={() => onTake(dose.id)}>{busy ? 'Saving…' : 'I took it'}</BigButton>
          {confirmSkip === dose.id ? (
            <div className="rounded-2xl border-2 border-slate-400 p-3">
              <p className="mb-2 text-lg font-semibold">Skip this medicine today?</p>
              <div className="grid grid-cols-2 gap-3">
                <BigButton variant="secondary" onClick={onSkipCancel}>No, keep</BigButton>
                <BigButton variant="dark" onClick={() => onSkipConfirm(dose.id)}>Yes, skip</BigButton>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <BigButton variant="secondary" icon="snooze" onClick={() => onSnooze(dose.id)}>Later</BigButton>
              <BigButton variant="secondary" onClick={() => onSkipAsk(dose.id)}>Skip</BigButton>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function TodayTab({ toast }) {
  const { data, error, loading, reload } = useLoad(() => api.getCarePlan());
  const [busyId, setBusyId] = useState(null);
  const [confirmSkip, setConfirmSkip] = useState(null);

  const act = async (id, call, done) => {
    setBusyId(id);
    try {
      await call();
      toast(done);
      await reload();
    } catch (err) {
      toast(err.message || 'Could not save that. Please try again.');
    } finally {
      setBusyId(null);
      setConfirmSkip(null);
    }
  };

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;

  const doses = data.medication.items;
  const refills = data.refillAlerts ?? [];
  const appointments = data.appointments.items.filter((a) => a.status !== 'cancelled');
  return (
    <div className="space-y-5">
      <Card>
        <p className="text-xl text-slate-700">Today you have taken</p>
        <p className="text-[40px] font-extrabold leading-tight">{data.medication.taken} of {data.medication.total}</p>
        <div className="mt-2 h-4 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
          <div className="h-full bg-[#65a30d]" style={{ width: `${data.medication.total ? (data.medication.taken / data.medication.total) * 100 : 0}%` }} />
        </div>
        {data.medication.total > 0 && data.medication.taken === data.medication.total && (
          <p className="mt-3 text-xl font-bold text-green-900">All done for today. Well done!</p>
        )}
      </Card>

      {doses.length === 0 ? (
        <Empty icon="medication" title="No medicines today" text="When you add a medicine, your times will appear here." />
      ) : doses.map((dose) => (
        <DoseCard
          key={dose.id}
          dose={dose}
          busy={busyId === dose.id}
          confirmSkip={confirmSkip}
          onTake={(id) => act(id, () => api.takeDose(id), 'Saved. Marked as taken.')}
          onSnooze={(id) => act(id, () => api.snoozeDose(id, 15), 'We will remind you in 15 minutes.')}
          onSkipAsk={setConfirmSkip}
          onSkipCancel={() => setConfirmSkip(null)}
          onSkipConfirm={(id) => act(id, () => api.skipDose(id), 'Skipped for today.')}
        />
      ))}

      {refills.map((r) => (
        <Card key={r.medicationId} className="border-amber-400 bg-amber-50">
          <p className="text-xl font-bold">{r.title}</p>
          <p className="text-lg text-slate-800">{r.message}</p>
          {r.requested
            ? <p className="mt-3 text-lg font-bold text-green-900">Refill asked for. We will let you know.</p>
            : <BigButton className="mt-3" icon="local_pharmacy" disabled={busyId === r.medicationId} onClick={() => act(r.medicationId, () => api.requestRefill(r.medicationId), 'Refill asked for.')}>Ask for a refill</BigButton>}
        </Card>
      ))}

      <section className="space-y-3">
        <SectionTitle>Doctor visits</SectionTitle>
        {appointments.length === 0 ? (
          <Empty icon="event" title="No visits planned" text="Your next doctor visit will show here." />
        ) : appointments.map((a) => (
          <Card key={a.id}>
            <p className="text-lg font-bold text-slate-700">{a.weekday} {a.day} {a.month}{a.time ? ` · ${a.time}` : ''}</p>
            <p className="text-2xl font-bold">{a.displayTitle}</p>
            {a.reminderSummary && <p className="text-lg text-slate-700">{a.reminderSummary}</p>}
          </Card>
        ))}
      </section>
    </div>
  );
}

function AddMedicineSheet({ open, onClose, onAdded }) {
  const [name, setName] = useState('');
  const [dose, setDose] = useState('');
  const [times, setTimes] = useState(['08:00']);
  const [remaining, setRemaining] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const setTime = (i, v) => setTimes((t) => t.map((x, idx) => (idx === i ? v : x)));

  const save = async () => {
    setError('');
    if (!name.trim()) return setError('Please type the name of the medicine.');
    const clean = [...new Set(times.filter(Boolean))];
    if (clean.length === 0) return setError('Choose at least one time to take it.');
    setSaving(true);
    try {
      await api.createMedication({
        name: name.trim(),
        dose: dose.trim() || undefined,
        frequency: clean.length === 1 ? 'once daily' : `${clean.length} times daily`,
        schedule: clean.map((time) => ({ time })),
        ...(remaining !== '' ? { supply: { remaining: Number(remaining) } } : {}),
      });
      setName(''); setDose(''); setTimes(['08:00']); setRemaining('');
      onAdded();
    } catch (err) {
      setError(err.message || 'Could not add the medicine. Please try again.');
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <Sheet open={open} title="Add a medicine" onClose={onClose}>
      <div className="space-y-4">
        <LabeledInput label="Name of the medicine" value={name} onChange={setName} placeholder="For example: Metformin" />
        <LabeledInput label="Strength (optional)" value={dose} onChange={setDose} placeholder="For example: 500 mg" />
        <div>
          <p className="mb-1 text-lg font-bold">What time do you take it?</p>
          <div className="space-y-2">
            {times.map((t, i) => (
              <input key={i} type="time" value={t} onChange={(e) => setTime(i, e.target.value)} aria-label={`Time ${i + 1}`}
                className="h-14 w-full rounded-2xl border-2 border-slate-400 px-4 text-xl" />
            ))}
          </div>
          {times.length < 4 && (
            <BigButton variant="secondary" className="mt-2" icon="add" onClick={() => setTimes((t) => [...t, '20:00'])}>Add another time</BigButton>
          )}
        </div>
        <LabeledInput label="Tablets left (optional)" hint="We will tell you before they run out." value={remaining} onChange={(v) => setRemaining(v.replace(/\D/g, ''))} inputMode="numeric" maxLength={4} />
        <ErrorBox message={error} />
        <BigButton disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save medicine'}</BigButton>
      </div>
    </Sheet>
  );
}

function MyMedicinesTab({ toast }) {
  const { data, error, loading, reload } = useLoad(() => api.listMedications());
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const refill = async (id) => {
    setBusyId(id);
    try {
      await api.requestRefill(id);
      toast('Refill asked for.');
      await reload();
    } catch (err) {
      toast(err.message || 'Could not ask for a refill.');
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  const items = data.items;

  return (
    <div className="space-y-4">
      <BigButton icon="add" onClick={() => setAdding(true)}>Add a medicine</BigButton>
      {items.length === 0 ? (
        <Empty icon="medication" title="No medicines yet" text="Add the medicines you take, and we will remind you at the right times." />
      ) : items.map((m) => {
        const days = m.supply?.daysLeft;
        const low = days != null && days <= 7;
        return (
          <Card key={m.id}>
            <p className="text-2xl font-extrabold">{m.label}</p>
            {m.purpose && <p className="text-lg text-slate-700">For: {m.purpose}</p>}
            <p className="mt-2 text-lg text-slate-800">Take at: {m.schedule.map((s) => s.time).join(', ')}</p>
            {days != null && (
              <p className="mt-2 flex items-center gap-2 text-lg font-semibold">
                <StatusBadge level={low ? 'watch' : 'good'}>{low ? 'Running low' : 'Enough left'}</StatusBadge>
                about {days} {days === 1 ? 'day' : 'days'} left
              </p>
            )}
            {m.refillRequested
              ? <p className="mt-3 text-lg font-bold text-green-900">Refill asked for.</p>
              : low && <BigButton className="mt-3" variant="secondary" icon="local_pharmacy" disabled={busyId === m.id} onClick={() => refill(m.id)}>Ask for a refill</BigButton>}
          </Card>
        );
      })}
      <AddMedicineSheet open={adding} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); toast('Medicine added.'); reload(); }} />
    </div>
  );
}

function HistoryTab() {
  const [days, setDays] = useState(14);
  const { data, error, loading, reload } = useLoad(() => api.getDoseHistory(days), [days]);

  return (
    <div className="space-y-4">
      <Segmented value={days} onChange={setDays} options={[{ value: 7, label: '7 days' }, { value: 14, label: '14 days' }, { value: 30, label: '30 days' }]} />
      {loading && !data ? <Loading /> : error && !data ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          <Card>
            {data.summary.percent == null ? (
              <p className="text-xl font-bold">No finished doses in this time yet.</p>
            ) : (
              <>
                <p className="text-xl text-slate-700">You took your medicines</p>
                <p className="text-[40px] font-extrabold leading-tight">{data.summary.percent}%</p>
                <p className="text-lg text-slate-800">{data.summary.taken} taken, {data.summary.missed} missed, out of {data.summary.total}</p>
              </>
            )}
          </Card>
          {data.days.length === 0 && <Empty icon="history" title="Nothing here yet" text="Your taken and missed medicines will be listed here, day by day." />}
          {data.days.map((day) => (
            <Card key={day.date}>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-2xl font-extrabold">{day.label}</p>
                <p className="text-lg font-bold text-slate-700">{day.taken} of {day.total}</p>
              </div>
              <ul className="divide-y-2 divide-slate-100">
                {day.items.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-xl font-bold">{item.name}</p>
                      <p className="text-lg text-slate-700">{item.time}{item.note ? ` · ${item.note}` : ''}</p>
                    </div>
                    <StatusBadge level={item.status}>{item.statusLabel}</StatusBadge>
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

export function MedicinesScreen() {
  const [tab, setTab] = useState('today');
  const [toast, toastNode] = useToast();
  return (
    <Page>
      <Title sub="Take your medicines on time and see how you are doing.">Medicines</Title>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'today', label: 'Today' }, { value: 'mine', label: 'My medicines' }, { value: 'history', label: 'History' }]} />
      {tab === 'today' && <TodayTab toast={toast} />}
      {tab === 'mine' && <MyMedicinesTab toast={toast} />}
      {tab === 'history' && <HistoryTab />}
      {toastNode}
    </Page>
  );
}
