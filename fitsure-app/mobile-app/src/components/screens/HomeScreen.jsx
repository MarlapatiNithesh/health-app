import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import {
  BigButton, Card, Empty, ErrorBox, Loading, Page, SectionTitle, StatusBadge, useLoad, useToast,
} from '../ui/senior';

const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
};

const distance = (meters) => (meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${meters} m`);

const DOSE_WORDS = {
  done: 'Taken', due: 'Time to take', upcoming: 'Later today', snoozed: 'Reminding you later', skipped: 'Skipped', missing: 'Missed', pending: 'Later today',
};
const DOSE_LEVEL = { done: 'taken', missing: 'missed', pending: 'upcoming' };

function Big({ icon, label, value, note }) {
  return (
    <Card>
      <div className="flex items-center gap-2">
        <span className="material-symbols-outlined text-[30px] text-[#365314]" aria-hidden="true">{icon}</span>
        <p className="text-xl font-bold">{label}</p>
      </div>
      <p className="mt-1 text-[38px] font-extrabold leading-tight">{value}</p>
      {note && <p className="text-lg text-slate-700">{note}</p>}
    </Card>
  );
}

export function HomeScreen({ onOpenScreen }) {
  const { member } = useAuth();
  const { data: today, error, loading, reload } = useLoad(() => api.getToday());
  const [takingId, setTakingId] = useState(null);
  const [toast, toastNode] = useToast();

  // Refresh when the member comes back to the app, so numbers are never stale.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);

  const take = async (doseId) => {
    setTakingId(doseId);
    try {
      await api.takeDose(doseId);
      toast('Saved. Marked as taken.');
      await reload();
    } catch (err) {
      toast(err.message || 'Could not save that. Please try again.');
    } finally {
      setTakingId(null);
    }
  };

  const firstName = (member?.fullName || '').trim().split(/\s+/)[0];
  const items = today?.essentials?.items ?? [];
  const doses = items.filter((i) => i.kind === 'medication');
  const others = items.filter((i) => i.kind !== 'medication');
  const taken = doses.filter((d) => d.status === 'done').length;
  const enabled = today?.healthAccess?.enabledMetrics ?? [];
  const nextAppointment = today?.appointment;

  return (
    <Page>
      <header>
        <p className="text-xl text-slate-700">{greeting()}</p>
        <h1 className="text-[32px] font-extrabold leading-tight">{firstName || 'Welcome'}</h1>
      </header>

      {loading && !today ? <Loading text="Getting your day ready…" /> : error && !today ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          <Card className={doses.length > 0 && taken === doses.length ? 'border-[#65a30d] bg-[#f7fee7]' : ''}>
            <SectionTitle>Your medicines today</SectionTitle>
            {doses.length === 0 ? (
              <div className="mt-3">
                <p className="text-lg text-slate-800">No medicines are planned for today.</p>
                <BigButton className="mt-3" variant="secondary" icon="add" onClick={() => onOpenScreen?.('medicines')}>Add a medicine</BigButton>
              </div>
            ) : (
              <>
                <p className="mt-1 text-[40px] font-extrabold leading-tight">{taken} of {doses.length} taken</p>
                <div className="mt-2 h-4 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
                  <div className="h-full bg-[#65a30d]" style={{ width: `${(taken / doses.length) * 100}%` }} />
                </div>
                <ul className="mt-3 divide-y-2 divide-slate-100">
                  {doses.map((d) => (
                    <li key={d.id} className="py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-2xl font-bold">{d.title}</p>
                          <p className="text-lg text-slate-700">{[d.time, d.subtitle].filter(Boolean).join(' · ')}</p>
                        </div>
                        <StatusBadge level={DOSE_LEVEL[d.status] ?? d.status}>{DOSE_WORDS[d.status] ?? d.status}</StatusBadge>
                      </div>
                      {d.action?.type === 'take_dose' && (
                        <BigButton className="mt-3" icon="check" disabled={takingId === d.id} onClick={() => take(d.id)}>
                          {takingId === d.id ? 'Saving…' : 'I took it'}
                        </BigButton>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>

          {today.refill && (
            <Card className="border-amber-400 bg-amber-50">
              <p className="text-xl font-bold">{today.refill.title}</p>
              <p className="text-lg text-slate-800">{today.refill.summary}</p>
              <BigButton className="mt-3" variant="secondary" onClick={() => onOpenScreen?.('medicines')}>Go to my medicines</BigButton>
            </Card>
          )}

          <section className="space-y-3">
            <SectionTitle>More things you can do</SectionTitle>
            <BigButton variant="secondary" icon="restaurant" onClick={() => onOpenScreen?.('meals')}>Meals and water</BigButton>
            <BigButton variant="secondary" icon="smart_toy" onClick={() => onOpenScreen?.('medibot')}>Ask MediBot a question</BigButton>
            <BigButton variant="secondary" icon="shield_person" onClick={() => onOpenScreen?.('guardians')}>My guardians</BigButton>
          </section>

          <section className="space-y-3">
            <SectionTitle>Your numbers today</SectionTitle>
            {enabled.length === 0 ? (
              <Empty
                icon="monitor_heart"
                title="Share your steps and heart rate"
                text="Turn them on in your phone's Health settings and they will appear here."
                action={<BigButton icon="settings" onClick={() => onOpenScreen?.('health_access')}>Turn on health data</BigButton>}
              />
            ) : (
              <>
                {enabled.includes('steps') && (
                  <Big icon="directions_walk" label="Steps" value={today.recentActivity.steps.toLocaleString()} note={`Goal: ${today.weeklyProgress.stepsGoal.toLocaleString()} steps`} />
                )}
                {enabled.includes('heart_rate') && (
                  <Big icon="cardiology" label="Heart rate" value={today.heartRate ? `${today.heartRate.bpm} beats/min` : 'No reading yet'} note={today.heartRate ? undefined : 'We will show it when your phone shares one.'} />
                )}
                {enabled.includes('distance') && (
                  <Big icon="route" label="Distance walked" value={distance(today.recentActivity.distanceMeters)} />
                )}
              </>
            )}
          </section>

          {nextAppointment && (
            <Card>
              <p className="text-xl font-bold text-slate-700">Next doctor visit</p>
              <p className="text-2xl font-extrabold">{nextAppointment.doctorName}</p>
              <p className="text-lg text-slate-800">{nextAppointment.timeLabel}</p>
            </Card>
          )}

          {others.length > 0 && (
            <Card>
              <SectionTitle>Also today</SectionTitle>
              <ul className="mt-2 divide-y-2 divide-slate-100">
                {others.map((o) => (
                  <li key={o.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-xl font-bold">{o.title}</p>
                      {o.subtitle && <p className="text-lg text-slate-700">{o.subtitle}</p>}
                    </div>
                    <StatusBadge level={o.status === 'done' ? 'taken' : 'upcoming'}>{o.statusLabel || (o.status === 'done' ? 'Done' : 'To do')}</StatusBadge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
      {toastNode}
    </Page>
  );
}
