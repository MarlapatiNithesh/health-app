import React, { useState } from 'react';
import { api } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';
import { partOfDay, tidyLabel, to12h } from '../../utils/clock';
import { useDialog } from '../common/AppDialog';
import { VoiceAlertModal } from '../common/VoiceAlertModal';
import { GuardianOrderPortalModal } from './GuardianOrderPortalModal';
import { CareDietPlanSection } from './CareDietPlanSection';

// Care in the same look as Home, kept to one screen: everything is folded and opens when tapped.
const LOW_DAYS = 7;
const PARTS = [
  { key: 'Morning', hours: 'before 12 noon' },
  { key: 'Afternoon', hours: '12 noon to 5 PM' },
  { key: 'Evening', hours: '5 PM to 9 PM' },
  { key: 'Night', hours: 'after 9 PM' },
];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const niceDay = (key) => new Date(`${key}T00:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });

const foodRule = (note) => {
  const text = String(note || '').toLowerCase();
  if (text.includes('before')) return 'before food';
  if (text.includes('after')) return 'after food';
  if (text.includes('empty')) return 'empty stomach';
  if (text.includes('food') || text.includes('with') || text.includes('meal')) return 'with food';
  return null;
};

const Fold = ({ title, right, open, onToggle, children, tone = 'bg-white border-neutral-100' }) => (
  <section className={`rounded-2xl shadow-soft border ${tone}`}>
    <button type="button" onClick={onToggle} className="w-full flex items-center justify-between gap-2 px-3.5 py-3 cursor-pointer text-left">
      <h4 className="text-xs font-bold text-neutral-900">{title}</h4>
      <span className="flex items-center gap-2 text-[10px] font-semibold text-neutral-500 shrink-0">{right}<span>{open ? '▲' : '▼'}</span></span>
    </button>
    {open && <div className="px-3.5 pb-3.5 space-y-2">{children}</div>}
  </section>
);

export function CareScreen({ openAddMedModal, onOpenScreen }) {
  const { confirm } = useDialog();
  const [busyId, setBusyId] = useState(null);
  const [toastMessage, setToastMessage] = useState('');
  const [openPart, setOpenPart] = useState(null);     // which part of the day is open (null = the one with the next dose)
  const [showMeds, setShowMeds] = useState(false);
  const [showLow, setShowLow] = useState(false);
  const [openMed, setOpenMed] = useState(null);       // one medicine's details
  const [openDoseId, setOpenDoseId] = useState(null); // clicked dose in Today's doses
  const [editing, setEditing] = useState(null);
  const [countText, setCountText] = useState('');
  const [renewTarget, setRenewTarget] = useState(null); // { med, durationDays, quantity, doctorConfirmed }
  const [showCompleted, setShowCompleted] = useState(false);
  const [voiceAlertTarget, setVoiceAlertTarget] = useState(null); // { type, title, subtitle, dose }
  const [guardianPortalData, setGuardianPortalData] = useState(null); // { token, initialData }

  const { data, setData, loading, error, reload } = useLiveData(async () => {
    const [plan, meds, watching] = await Promise.all([
      api.getCarePlan(),
      api.listCareMedications().catch(() => null),
      api.getGuardedPatients().catch(() => null),
    ]);
    return { plan, medicines: meds?.items ?? [], watching: watching?.patients ?? [] };
  }, [], { cacheKey: 'care_plan_screen' });
  const plan = data?.plan ?? null;
  const medicines = data?.medicines ?? [];
  const watching = data?.watching ?? [];
  const doses = plan?.medication?.items ?? [];
  const taken = plan?.medication?.taken ?? 0;
  const total = plan?.medication?.total ?? 0;
  const percentDone = total > 0 ? Math.round((taken / total) * 100) : 0;

  const showToast = (msg) => { setToastMessage(msg); setTimeout(() => setToastMessage(''), 3500); };
  const act = async (id, run, message, optimistic = null) => {
    const prev = data;
    if (typeof optimistic === 'function') setData((cur) => (cur ? optimistic(cur) : cur));
    try {
      setBusyId(id);
      await run();
      showToast(message);
    } catch (err) {
      if (prev && typeof optimistic === 'function') setData(prev);
      showToast(err?.message || 'Could not save. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const rows = medicines.map((med) => {
    const remaining = med.supply?.remaining ?? null;
    const daysLeft = med.supply?.daysLeft ?? null;
    const presc = med.prescription || {};
    const finished = remaining != null && remaining <= 0 && presc.courseStatus !== 'COMPLETED';
    const low = Boolean(presc.needsLowStockWarning) && !finished;
    const mine = doses.filter((d) => d.medicationId === med.id);
    return {
      med, label: tidyLabel(med.label), remaining, daysLeft, tracks: med.tracksStock !== false,
      unit: med.supply?.unit || 'tablet', perDose: med.supply?.perDose ?? 1,
      times: (med.schedule ?? []).map((s) => s.time),
      rule: foodRule((med.schedule ?? []).find((s) => foodRule(s.note))?.note),
      presc,
      state: finished ? 'finished' : low ? 'low' : presc.needsEndingSoonNotice ? 'ending_soon' : remaining == null ? 'unknown' : 'ok',
      taken: mine.filter((d) => d.status === 'taken').length, total: mine.length,
    };
  });
  const lowRows = rows.filter((r) => r.tracks && (r.state === 'finished' || r.state === 'low')).sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0));
  const courseNotices = plan?.courseNotices ?? [];
  const topCourseNotices = courseNotices.filter((n) => n.type !== 'duration_unconfirmed');
  const unconfirmedDurationIds = new Set(courseNotices.filter((n) => n.type === 'duration_unconfirmed').map((n) => n.medicationId));
  const completedCourses = plan?.completedCourses ?? [];
  const byId = Object.fromEntries(rows.map((r) => [r.med.id, r]));
  const nextDose = doses.find((d) => d.status === 'due' || d.status === 'snoozed') ?? doses.find((d) => d.status === 'upcoming') ?? null;
  const defaultPart = nextDose ? partOfDay(nextDose.time) : null;
  const expandedPart = openPart === undefined ? defaultPart : (openPart ?? defaultPart);

  const handleTake = (dose) => act(
    dose.id,
    () => api.takeCareDose(dose.id),
    `✓ ${tidyLabel(dose.name)} marked as taken`,
    (cur) => {
      const nextItems = (cur.plan?.medication?.items || []).map((d) => (d.id === dose.id ? { ...d, status: 'taken' } : d));
      return { ...cur, plan: cur.plan ? { ...cur.plan, medication: { ...cur.plan.medication, items: nextItems, taken: nextItems.filter((d) => d.status === 'taken').length } } : cur.plan };
    },
  );
  const handleSnooze = (dose) => act(
    dose.id,
    () => api.snoozeCareDose(dose.id, 15),
    'We will remind you again in 15 minutes',
    (cur) => {
      const nextItems = (cur.plan?.medication?.items || []).map((d) => (d.id === dose.id ? { ...d, status: 'snoozed' } : d));
      return { ...cur, plan: cur.plan ? { ...cur.plan, medication: { ...cur.plan.medication, items: nextItems } } : cur.plan };
    },
  );
  const handleRefill = (row) => act(`refill:${row.med.id}`, () => api.requestMedicationRefill(row.med.id), `Refill requested for ${row.med.name}`);
  const handleStop = async (row) => {
    const yes = await confirm({ title: `Do you stop taking ${row.label}?`, message: 'It will be removed from your medicines and its reminders will stop. Your history stays.', confirmLabel: 'Yes, remove it', cancelLabel: 'No, keep it', danger: true });
    if (!yes) return;
    act(`stop:${row.med.id}`, () => api.stopCareMedication(row.med.id), `${row.label} removed`);
  };
  const saveCount = (row) => {
    const value = Number(countText);
    if (!Number.isFinite(value) || value < 0) { showToast('Type how many are in the bottle, for example 30.'); return; }
    act(`count:${row.med.id}`, () => api.updateCareMedication(row.med.id, { supply: { remaining: value, perDose: row.perDose, unit: row.unit } }), `Saved: ${plural(value, row.unit)} left`).then(() => setEditing(null));
  };

  const handleOpenVoice = (dose) => {
    setVoiceAlertTarget({
      type: 'medicine',
      title: tidyLabel(dose.name),
      subtitle: foodRule(dose.note) || 'Take with water',
      dose,
    });
  };

  const handleTestVoiceAlert = () => {
    const targetDose = nextDose || doses[0] || { name: 'Metformin 500mg', note: 'Take after breakfast', id: 'test-dose' };
    setVoiceAlertTarget({
      type: 'medicine',
      title: tidyLabel(targetDose.name),
      subtitle: 'Take after your meal with a glass of water',
      dose: targetDose,
    });
  };

  const handleGuardianRefill = async (row, urgency = 'critical') => {
    try {
      setBusyId(`guardian:${row.med.id}`);
      const res = await api.dispatchGuardianRefill({
        medicineIds: [row.med.id],
        urgency,
        notes: `Refill requested by patient. Remaining: ${row.remaining ?? 0} ${row.unit}s (${row.daysLeft ?? 0} days left).`,
      });
      showToast('✓ Refill & urgency dispatched to CloseOne Guardian!');
      setGuardianPortalData({ token: res.token, initialData: res });
    } catch (err) {
      showToast(err?.message || 'Could not dispatch refill to guardian.');
      // Open portal simulation with local med details
      setGuardianPortalData({
        token: null,
        initialData: {
          patientName: 'You',
          urgency,
          medicines: [{
            name: row.label,
            daysLeft: row.daysLeft,
            remaining: row.remaining,
            unit: row.unit,
            janAushadhi: { genericName: row.label, estimatedPriceInr: 35, savingsPercent: 82 },
          }],
        },
      });
    } finally {
      setBusyId(null);
    }
  };

  const todayLabel = new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();
  const chip = (dose) => {
    if (dose.status === 'taken') return { text: `Taken ${to12h(dose.takenTime)}`, tone: 'bg-emerald-100 text-emerald-800' };
    if (dose.status === 'skipped') return { text: 'Skipped', tone: 'bg-neutral-200 text-neutral-700' };
    if (dose.status === 'snoozed') return { text: 'Later', tone: 'bg-amber-100 text-amber-800' };
    if (dose.status === 'due') return { text: 'Due now', tone: 'bg-amber-100 text-amber-800' };
    return { text: 'Coming up', tone: 'bg-neutral-100 text-neutral-500' };
  };

  return (
    <div className="p-4 space-y-3 pb-28 select-none text-charcoal bg-appBg min-h-full">
      {toastMessage && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white text-xs font-semibold px-4 py-2.5 rounded-full shadow-2xl border border-neutral-700 flex items-center space-x-2 max-w-[90vw]">
          <span className="material-symbols-outlined text-[18px] text-[#97E432]">check_circle</span>
          <span className="truncate">{toastMessage}</span>
        </div>
      )}

      {error && !plan && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-center justify-between">
          <span className="text-xs font-bold text-red-800">Could not reach FitSure. Check your internet.</span>
          <button onClick={reload} className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer">Try again</button>
        </div>
      )}

      {/* Banner */}
      <div className="bg-limeSoft rounded-2xl p-3.5 shadow-soft border border-limeBright/30">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-black text-emerald-900 tracking-wider uppercase">CARE PLAN · {todayLabel}</span>
          <span className="px-2.5 py-0.5 rounded-full bg-white text-emerald-900 font-bold text-[11px] shadow-sm">{percentDone}% Done</span>
        </div>
        <h3 className="text-sm font-bold text-neutral-900 mt-1">{plural(rows.length, 'medicine')} · {taken} of {total} doses taken today</h3>
        <div className="w-full bg-white/70 h-1.5 rounded-full mt-2 overflow-hidden">
          <div className="bg-emerald-600 h-full rounded-full transition-all duration-500" style={{ width: `${percentDone}%` }}></div>
        </div>
        <div className="flex gap-2 mt-2.5">
          <button onClick={openAddMedModal} className="flex-1 py-2 rounded-xl bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-bold text-xs shadow-glow-lime flex items-center justify-center space-x-1.5 active:scale-95 transition cursor-pointer">
            <span className="material-symbols-outlined text-[16px]">add</span><span>Add Medicine</span>
          </button>
          <button onClick={handleTestVoiceAlert} className="px-3.5 py-2 rounded-xl bg-white border border-emerald-200 text-emerald-900 font-bold text-xs shadow-sm flex items-center space-x-1.5 active:scale-95 transition cursor-pointer" title="Test Two-Way Spoken Voice Reminder">
            <span>🔊</span><span>Voice Reminder</span>
          </button>
        </div>
      </div>

      {/* People You Guard: synced alerts & refills for anyone who added you as Guardian */}
      {watching.length > 0 && (
        <section className="space-y-2">
          {watching.map((p) => {
            const hasLow = (p.lowMedicines?.length ?? 0) > 0;
            const hasMissed = (p.overdueDoses?.length ?? 0) > 0;
            return (
              <div key={p.patientId} className={`rounded-2xl p-3.5 shadow-soft border ${hasLow || hasMissed || p.openRefill ? 'bg-amber-50/90 border-amber-200' : 'bg-white border-neutral-100'}`}>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="min-w-0">
                    <h4 className="text-xs font-black text-neutral-900 truncate">🛡️ Caring for {p.patientName}</h4>
                    <p className="text-[10px] text-neutral-500 capitalize">Guardian ({p.relationship || 'family'})</p>
                  </div>
                  <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full shrink-0 ${hasLow ? 'bg-red-100 text-red-700' : hasMissed ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                    {hasLow ? `${p.lowMedicines.length} refill${p.lowMedicines.length === 1 ? '' : 's'} needed` : hasMissed ? 'Dose overdue' : 'All clear'}
                  </span>
                </div>
                {hasLow && (
                  <div className="space-y-1 mb-2">
                    {p.lowMedicines.map((m) => (
                      <div key={m.id} className="flex items-center justify-between text-[11px] bg-white rounded-lg px-2.5 py-1.5 border border-amber-100">
                        <span className="font-bold text-neutral-900 truncate">{m.name}{m.dosage ? ` ${m.dosage}` : ''}</span>
                        <span className="font-semibold text-red-600 shrink-0">{m.remaining != null ? `${m.remaining} ${m.unit} left` : 'Low'}{m.daysLeft != null ? ` · ~${m.daysLeft}d` : ''}</span>
                      </div>
                    ))}
                  </div>
                )}
                {hasMissed && (
                  <p className="text-[11px] font-semibold text-amber-900 bg-white rounded-lg px-2.5 py-1.5 border border-amber-100 mb-2">
                    ⏰ {p.overdueDoses[0].detail}
                  </p>
                )}
                {(hasLow || p.openRefill) && (
                  <button
                    type="button"
                    disabled={busyId === `watch:${p.patientId}`}
                    onClick={async () => {
                      try {
                        setBusyId(`watch:${p.patientId}`);
                        const res = p.openRefill?.token
                          ? await api.getGuardianRefillByToken(p.openRefill.token)
                          : await api.startGuardianOrderForPatient(p.patientId, { urgency: 'critical' });
                        setGuardianPortalData({ token: res.token, initialData: res });
                      } catch (err) {
                        showToast(err?.message || 'Could not open refill portal');
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="w-full py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer"
                  >
                    {busyId === `watch:${p.patientId}` ? 'Loading…' : `Order Refill for ${p.patientName}`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('fitsure:open-guardian-mode', { detail: { patientId: p.patientId } }))}
                  className="w-full mt-1.5 py-2 rounded-xl bg-[#1b3306] text-[#cbf492] font-bold text-[11px] cursor-pointer"
                >
                  Open {p.patientName}&apos;s Full Guardian View →
                </button>
              </div>
            );
          })}
        </section>
      )}

      {/* Next dose: the one thing to act on */}
      {nextDose && (
        <section className={`rounded-2xl p-3.5 shadow-soft border ${nextDose.status === 'due' ? 'bg-amber-50/70 border-amber-200' : 'bg-white border-neutral-100'}`}>
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-neutral-900">{nextDose.status === 'due' ? 'Take now' : 'Next dose'}</h4>
            <span className="text-[10px] font-bold text-neutral-500">{to12h(nextDose.time)}</span>
          </div>
          <p className="text-xs font-black text-neutral-900 mt-1">{tidyLabel(nextDose.name)}</p>
          <p className="text-[10px] text-neutral-600">{foodRule(nextDose.note) ?? 'Take as directed'}</p>
          {(nextDose.status === 'due' || nextDose.status === 'snoozed') && (
            <div className="flex space-x-2 mt-2">
              <button disabled={busyId === nextDose.id} onClick={() => handleTake(nextDose)} className="flex-1 py-1.5 font-bold text-xs rounded-lg shadow-glow-lime bg-[#97E432] text-neutral-950 active:scale-95 transition cursor-pointer">{busyId === nextDose.id ? 'Saving…' : 'Take'}</button>
              <button disabled={busyId === nextDose.id || nextDose.status === 'snoozed'} onClick={() => handleSnooze(nextDose)} className="px-3 py-1.5 bg-white border border-neutral-300 text-neutral-700 font-semibold text-xs rounded-lg cursor-pointer">{nextDose.status === 'snoozed' ? 'Later ✓' : 'Snooze'}</button>
              <button onClick={() => handleOpenVoice(nextDose)} className="px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-xs rounded-lg flex items-center gap-1 active:scale-95 transition cursor-pointer" title="Listen and speak to confirm">
                <span>🔊</span><span>Voice</span>
              </button>
            </div>
          )}
        </section>
      )}

      {/* Prescription course continuation / ending soon notices in FitSure lime/amber palette (duration selection lives inside each medicine card) */}
      {topCourseNotices.length > 0 && (
        <section className="space-y-2">
          {topCourseNotices.map((notice) => (
            <div key={`${notice.medicationId}:${notice.type}`} className="bg-amber-50/90 border border-amber-200 rounded-2xl p-3.5 space-y-2 shadow-soft">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-neutral-900">{notice.title}</h4>
                  <p className="text-[11px] text-neutral-600 mt-0.5 leading-snug">{notice.message}</p>
                </div>
              </div>
              {notice.continuationPrompt?.options && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {notice.continuationPrompt.options.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      disabled={busyId === `cont:${notice.medicationId}`}
                      onClick={() => {
                        if (opt.key === 'doctor_advised_continue') {
                          const medObj = rows.find((r) => r.med.id === notice.medicationId)?.med || { id: notice.medicationId, name: notice.name, dose: notice.dose };
                          act(`cont:${notice.medicationId}`, () => api.respondCareMedicationContinuation(notice.medicationId, { decision: opt.key }), 'Please confirm the new prescription details below');
                          setRenewTarget({ med: medObj, durationDays: String(medObj.durationDays || 5), quantity: '', doctorConfirmed: false });
                        } else {
                          act(
                            `cont:${notice.medicationId}`,
                            () => api.respondCareMedicationContinuation(notice.medicationId, { decision: opt.key }),
                            opt.key === 'consult_doctor' ? 'Please contact your prescribing doctor before continuing or stopping.' : 'Course set to end as prescribed.',
                          );
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-white border border-amber-300 text-neutral-900 font-bold text-[11px] cursor-pointer hover:bg-limeSoft transition"
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Explicit doctor-confirmed prescription renewal form (never auto-extended) */}
      {renewTarget && (
        <section className="bg-white border-2 border-emerald-300 rounded-2xl p-3.5 space-y-2.5 shadow-soft">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-black text-neutral-900">Confirm New Prescription: {tidyLabel(renewTarget.med.label || renewTarget.med.name)}</h4>
            <button type="button" onClick={() => setRenewTarget(null)} className="text-xs font-bold text-neutral-500 cursor-pointer">✕</button>
          </div>
          <p className="text-[11px] text-neutral-600">New reminders will only start after you confirm your updated medical advice or prescription.</p>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min="1"
              max="365"
              value={renewTarget.durationDays}
              onChange={(e) => setRenewTarget((p) => ({ ...p, durationDays: e.target.value }))}
              placeholder="New duration (days)"
              className="px-3 py-1.5 rounded-xl border border-neutral-300 text-xs font-bold"
            />
            <input
              type="number"
              min="1"
              max="1000"
              value={renewTarget.quantity}
              onChange={(e) => setRenewTarget((p) => ({ ...p, quantity: e.target.value }))}
              placeholder="New quantity (optional)"
              className="px-3 py-1.5 rounded-xl border border-neutral-300 text-xs font-bold"
            />
          </div>
          <label className="flex items-center gap-2 text-[11px] font-semibold text-neutral-800 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(renewTarget.doctorConfirmed)}
              onChange={(e) => setRenewTarget((p) => ({ ...p, doctorConfirmed: e.target.checked }))}
            />
            <span>I have confirmed this continuation with my prescribing doctor</span>
          </label>
          <button
            type="button"
            disabled={!renewTarget.doctorConfirmed || busyId === 'renew-submit'}
            onClick={() => {
              const daysNum = Number(renewTarget.durationDays);
              if (!Number.isInteger(daysNum) || daysNum < 1) { showToast('Enter valid number of days'); return; }
              const qtyNum = renewTarget.quantity ? Number(renewTarget.quantity) : undefined;
              act('renew-submit', () => api.renewCareMedication(renewTarget.med.id, {
                doctorConfirmed: true,
                durationDays: daysNum,
                ...(qtyNum ? { prescribedQuantity: qtyNum, supply: { remaining: qtyNum, perDose: renewTarget.med.supply?.perDose || 1, unit: renewTarget.med.supply?.unit || 'tablet' } } : {}),
              }), 'New prescription confirmed and scheduled').then(() => setRenewTarget(null));
            }}
            className="w-full py-2 rounded-xl bg-[#97E432] disabled:opacity-50 text-neutral-950 font-extrabold text-xs cursor-pointer"
          >
            Confirm & Start New Schedule
          </button>
        </section>
      )}

      {/* Running low / insufficient for course: one line, opens to the list */}
      {lowRows.length > 0 && (
        <Fold
          tone="bg-red-50/90 border-red-200"
          title={<span className="text-red-700">{plural(lowRows.length, 'medicine')} {lowRows.some((r) => r.presc?.stockStatus === 'INSUFFICIENT_FOR_COURSE') ? 'short for course' : lowRows.some((r) => r.state === 'finished') ? 'finished or low' : 'running low'}</span>}
          open={showLow}
          onToggle={() => setShowLow((v) => !v)}
        >
          {lowRows.map((row) => (
            <div key={row.med.id} className="bg-white border border-red-100 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-neutral-900 truncate">{row.label}</p>
                <p className="text-[10px] font-semibold text-red-600">
                  {row.presc?.stockStatus === 'INSUFFICIENT_FOR_COURSE'
                    ? `${plural(row.remaining, row.unit)} available · ${row.presc.requiredRemainingQuantity} needed for remaining course`
                    : row.state === 'finished'
                      ? 'No tablets left'
                      : `${plural(row.remaining, row.unit)} left · about ${plural(row.daysLeft, 'day')}`}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button onClick={() => handleGuardianRefill(row, 'critical')} disabled={busyId === `guardian:${row.med.id}`} className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[11px] shadow-sm flex items-center gap-1 active:scale-95 transition cursor-pointer" title="Ask CloseOne Guardian to Order">
                  <span>🛡️</span><span>Guardian</span>
                </button>
                <button onClick={() => handleRefill(row)} disabled={row.med.refillRequested || busyId === `refill:${row.med.id}`} className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-bold text-xs disabled:opacity-60 cursor-pointer">
                  {row.med.refillRequested ? 'Requested ✓' : 'Refill'}
                </button>
              </div>
            </div>
          ))}
        </Fold>
      )}

      {/* Today's doses, by part of the day: only the part with the next dose is open */}
      <section className="space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <h4 className="text-xs font-bold text-neutral-900">Today's doses</h4>
          <span className="text-[10px] text-neutral-400 font-medium">{taken} of {total} taken</span>
        </div>
        {doses.length === 0 && (
          <div className="p-4 rounded-2xl bg-white border border-neutral-100 text-center text-xs text-neutral-500">{loading ? 'Loading your doses…' : 'No doses today. Tap Add Medicine to add one.'}</div>
        )}
        {PARTS.map((part) => {
          const list = doses.filter((d) => partOfDay(d.time) === part.key);
          if (list.length === 0) return null;
          const done = list.filter((d) => d.status === 'taken').length;
          const open = expandedPart === part.key;
          return (
            <Fold
              key={part.key}
              title={<>{part.key} <span className="font-medium text-neutral-400">· {part.hours}</span></>}
              right={<span className={done === list.length ? 'text-emerald-700 font-bold' : ''}>{done} of {list.length} taken</span>}
              open={open}
              onToggle={() => setOpenPart(open ? '' : part.key)}
            >
              {list.map((dose) => {
                const c = chip(dose);
                const needs = dose.status === 'due' || dose.status === 'snoozed';
                const info = byId[dose.medicationId];
                const doseExpanded = openDoseId === dose.id;
                const needsDuration = Boolean(info && (unconfirmedDurationIds.has(info.med.id) || info.presc?.durationConfirmed === false));
                return (
                  <div key={dose.id} className={`p-2.5 rounded-xl border ${needs ? 'bg-amber-50/70 border-amber-200' : dose.status === 'taken' ? 'bg-emerald-50 border-emerald-100' : 'bg-neutral-50/80 border-neutral-100'}`}>
                    <button
                      type="button"
                      onClick={() => setOpenDoseId(doseExpanded ? null : dose.id)}
                      className="w-full flex items-start justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-neutral-900 truncate">{tidyLabel(dose.name)}</p>
                        <p className="text-[10px] text-neutral-500">
                          {to12h(dose.time)}
                          {info ? ` · ${plural(info.perDose, info.unit)}` : ''}
                          {foodRule(dose.note) ? ` · ${foodRule(dose.note)}` : ''}
                          {info?.med?.durationDays ? ` · ${info.med.durationDays}d course` : ''}
                        </p>
                      </div>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${c.tone}`}>{c.text}</span>
                    </button>
                    {doseExpanded && info && (
                      <div className="mt-2 pt-2 border-t border-neutral-200/70 space-y-2">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="font-bold text-neutral-700">
                            {info.med.courseType === 'ongoing'
                              ? 'Ongoing prescription'
                              : info.med.durationDays
                                ? `${info.med.durationDays}-day course${info.med.courseDaysLeft != null ? ` (${plural(info.med.courseDaysLeft, 'day')} left)` : ''}`
                                : 'Confirm prescription duration'}
                          </span>
                          {(info.remaining != null || info.med.supply?.unitsPerPack != null) && (
                            <span className="font-semibold text-neutral-600">
                              {info.remaining != null ? `${plural(info.remaining, info.unit)} left` : ''}
                              {info.med.supply?.unitsPerPack != null
                                ? `${info.remaining != null ? ' · ' : ''}${info.med.supply.unitsPerPack}/sheet`
                                : ''}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {[5, 7, 14].map((d) => {
                            const activeDur = info.med.courseType !== 'ongoing' && Number(info.med.durationDays) === d && !needsDuration;
                            return (
                              <button
                                key={d}
                                type="button"
                                disabled={busyId === `dur:${info.med.id}`}
                                onClick={() => act(`dur:${info.med.id}`, () => api.updateCareMedication(info.med.id, { durationDays: d, courseType: 'fixed', durationConfirmed: true }), `Saved ${d}-day prescription duration`)}
                                className={`px-2.5 py-1 rounded-lg border font-bold text-[11px] cursor-pointer transition ${activeDur ? 'bg-[#97E432] border-emerald-500 text-neutral-950' : 'bg-white border-neutral-200 text-neutral-800 hover:border-emerald-400'}`}
                              >
                                {d} days
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            disabled={busyId === `dur:${info.med.id}`}
                            onClick={() => act(`dur:${info.med.id}`, () => api.updateCareMedication(info.med.id, { courseType: 'ongoing', durationConfirmed: true }), 'Marked as ongoing prescription')}
                            className={`px-2.5 py-1 rounded-lg border font-bold text-[11px] cursor-pointer transition ${info.med.courseType === 'ongoing' && !needsDuration ? 'bg-[#97E432] border-emerald-500 text-neutral-950' : 'bg-white border-neutral-200 text-neutral-800 hover:border-emerald-400'}`}
                          >
                            Ongoing
                          </button>
                        </div>
                      </div>
                    )}
                    {needs && (
                      <div className="flex space-x-2 mt-2">
                        <button disabled={busyId === dose.id} onClick={() => handleTake(dose)} className="flex-1 py-1.5 font-bold text-xs rounded-lg shadow-glow-lime bg-[#97E432] text-neutral-950 active:scale-95 transition cursor-pointer">{busyId === dose.id ? 'Saving…' : 'Take'}</button>
                        <button disabled={busyId === dose.id || dose.status === 'snoozed'} onClick={() => handleSnooze(dose)} className="px-3.5 py-1.5 bg-white border border-neutral-300 text-neutral-700 font-semibold text-xs rounded-lg cursor-pointer">{dose.status === 'snoozed' ? 'Later ✓' : 'Snooze'}</button>
                        <button onClick={() => handleOpenVoice(dose)} className="px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-xs rounded-lg flex items-center gap-1 active:scale-95 transition cursor-pointer" title="Speak to confirm dose">
                          <span>🔊</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </Fold>
          );
        })}
      </section>

      {/* My medicines: folded; a tap on one shows its times, tablets left and the stop button */}
      {rows.length > 0 && (
        <Fold title="My medicines" right={<span>{rows.length}</span>} open={showMeds} onToggle={() => setShowMeds((v) => !v)}>
          {rows.map((row) => {
            const open = openMed === row.med.id;
            return (
              <div key={row.med.id} className={`rounded-xl border ${row.state === 'low' || row.state === 'finished' ? 'bg-red-50/60 border-red-100' : 'bg-neutral-50/80 border-neutral-100'}`}>
                <button type="button" onClick={() => setOpenMed(open ? null : row.med.id)} className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left cursor-pointer">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-neutral-900 truncate">{row.label}</p>
                    <p className="text-[10px] text-neutral-500">{row.times.length ? row.times.map(to12h).join(' · ') : 'As needed'}{row.rule ? ` · ${row.rule}` : ''}</p>
                  </div>
                  <span className="text-[10px] font-semibold text-neutral-400 shrink-0">{row.total > 0 ? `${row.taken}/${row.total} today` : ''} {open ? '▲' : '▼'}</span>
                </button>
                {open && (
                  <div className="px-3 pb-3 space-y-2 border-t border-neutral-100 pt-2">
                    {row.med.endsOn && <p className="text-[10px] font-bold text-emerald-800">Course ends {niceDay(row.med.endsOn)}{row.med.courseDaysLeft != null ? ` · ${plural(row.med.courseDaysLeft, 'day')} left` : ''}</p>}
                    <div className="rounded-xl bg-white border border-neutral-200 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <p className="text-[10px] font-bold text-neutral-700">Course duration</p>
                        <span className="text-[10px] font-semibold text-emerald-700">
                          {row.med.courseType === 'ongoing'
                            ? 'Ongoing'
                            : row.med.durationDays
                              ? `${row.med.durationDays} days`
                              : 'Select duration'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[5, 7, 14].map((d) => {
                          const activeDur = row.med.courseType !== 'ongoing' && Number(row.med.durationDays) === d && !unconfirmedDurationIds.has(row.med.id);
                          return (
                            <button
                              key={d}
                              type="button"
                              disabled={busyId === `dur:${row.med.id}`}
                              onClick={() => act(`dur:${row.med.id}`, () => api.updateCareMedication(row.med.id, { durationDays: d, courseType: 'fixed', durationConfirmed: true }), `Saved ${d}-day prescription duration`)}
                              className={`px-2.5 py-1 rounded-lg border font-bold text-[11px] cursor-pointer transition ${activeDur ? 'bg-[#97E432] border-emerald-500 text-neutral-950' : 'bg-neutral-50 border-neutral-200 text-neutral-800 hover:border-emerald-400'}`}
                            >
                              {d} days
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          disabled={busyId === `dur:${row.med.id}`}
                          onClick={() => act(`dur:${row.med.id}`, () => api.updateCareMedication(row.med.id, { courseType: 'ongoing', durationConfirmed: true }), 'Marked as ongoing prescription')}
                          className={`px-2.5 py-1 rounded-lg border font-bold text-[11px] cursor-pointer transition ${row.med.courseType === 'ongoing' && !unconfirmedDurationIds.has(row.med.id) ? 'bg-[#97E432] border-emerald-500 text-neutral-950' : 'bg-neutral-50 border-neutral-200 text-neutral-800 hover:border-emerald-400'}`}
                        >
                          Ongoing
                        </button>
                      </div>
                    </div>
                    {row.tracks && (editing === row.med.id ? (
                      <div className="flex items-center gap-2">
                        <input type="number" inputMode="numeric" min="0" autoFocus value={countText} onChange={(e) => setCountText(e.target.value)} className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-neutral-300 text-xs font-bold" placeholder="How many are left?" />
                        <button onClick={() => saveCount(row)} className="px-3 py-1.5 rounded-lg bg-[#97E432] text-neutral-950 font-bold text-xs cursor-pointer">Save</button>
                        <button onClick={() => setEditing(null)} className="px-2.5 py-1.5 rounded-lg bg-white border border-neutral-300 text-neutral-600 font-semibold text-xs cursor-pointer">✕</button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className={`text-xs font-bold ${row.state === 'low' || row.state === 'finished' ? 'text-red-600' : 'text-neutral-900'}`}>
                            {row.remaining == null
                              ? (row.med.supply?.unitsPerPack != null ? `${plural(row.med.supply.unitsPerPack, row.unit)} per sheet` : 'Pack count not set')
                              : `${plural(row.remaining, row.unit)} left`}
                            {row.daysLeft != null && row.remaining > 0 && <span className="text-[10px] font-semibold text-neutral-500"> · about {plural(row.daysLeft, 'day')}</span>}
                          </p>
                          {(row.med.supply?.unitsPerPack != null || row.med.supply?.prescribedQuantity != null) && (
                            <p className="text-[10px] text-neutral-500">
                              {[
                                row.med.supply?.unitsPerPack != null ? `Sheet size: ${plural(row.med.supply.unitsPerPack, row.unit)}` : null,
                                row.med.supply?.prescribedQuantity != null ? `Prescribed: ${row.med.supply.prescribedQuantity}` : null,
                              ].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                        <button onClick={() => { setEditing(row.med.id); setCountText(row.remaining != null ? String(row.remaining) : (row.med.supply?.unitsPerPack != null ? String(row.med.supply.unitsPerPack) : '')); }} className="text-[10px] font-bold text-emerald-700 cursor-pointer shrink-0">{row.remaining != null ? 'Correct' : 'Set count'}</button>
                      </div>
                    ))}
                    <button onClick={() => handleGuardianRefill(row, row.state === 'low' || row.state === 'finished' ? 'critical' : 'routine')} disabled={busyId === `guardian:${row.med.id}`} className="w-full py-2 rounded-xl bg-gradient-to-r from-emerald-50 to-lime-50 border border-emerald-200 text-emerald-950 font-bold text-xs flex items-center justify-center gap-1.5 hover:shadow-xs active:scale-98 transition cursor-pointer">
                      <span>🛡️</span><span>Ask CloseOne Guardian to Order</span>
                    </button>
                    <button onClick={() => handleStop(row)} className="w-full py-1.5 rounded-lg bg-white border border-neutral-300 text-neutral-600 hover:text-red-600 font-bold text-xs cursor-pointer">I do not take this medicine</button>
                  </div>
                )}
              </div>
            );
          })}
        </Fold>
      )}

      {/* Completed prescriptions (reminders stopped; renew only with doctor confirmation) */}
      {completedCourses.length > 0 && (
        <Fold title="Completed courses" right={<span>{completedCourses.length}</span>} open={showCompleted} onToggle={() => setShowCompleted((v) => !v)}>
          {completedCourses.map((c) => (
            <div key={c.id} className="rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-neutral-900 truncate">{tidyLabel(c.label || c.name)}</p>
                <p className="text-[10px] text-emerald-700 font-semibold">Course completed{c.endsOn ? ` on ${niceDay(c.endsOn)}` : ''} · Reminders stopped</p>
              </div>
              <button
                type="button"
                onClick={() => setRenewTarget({ med: c, durationDays: String(c.durationDays || 5), quantity: '', doctorConfirmed: false })}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-900 font-bold text-[10px] shrink-0 cursor-pointer"
              >
                Renew with Rx
              </button>
            </div>
          ))}
        </Fold>
      )}

      {/* Therapeutic Diet Plan selector, manual macro targets, and 7-slot meal timeline roadmap (below medicines) */}
      <CareDietPlanSection onToast={showToast} onOpenScreen={onOpenScreen} />

      {/* Two-Way Audio Alert Modal */}
      {voiceAlertTarget && (
        <VoiceAlertModal
          isOpen={Boolean(voiceAlertTarget)}
          type={voiceAlertTarget.type || 'medicine'}
          title={voiceAlertTarget.title}
          subtitle={voiceAlertTarget.subtitle}
          onTake={() => {
            if (voiceAlertTarget.dose && voiceAlertTarget.dose.id !== 'test-dose') {
              return handleTake(voiceAlertTarget.dose);
            }
            showToast('✓ Test dose marked as taken!');
          }}
          onNotTaken={() => {
            if (voiceAlertTarget.dose && voiceAlertTarget.dose.id !== 'test-dose') {
              return handleSnooze(voiceAlertTarget.dose);
            }
            showToast('⏰ Marked not taken — reminder set for 15 minutes.');
          }}
          onSnooze={() => {
            if (voiceAlertTarget.dose && voiceAlertTarget.dose.id !== 'test-dose') {
              return handleSnooze(voiceAlertTarget.dose);
            }
            showToast('⏰ Reminder snoozed for 15 minutes.');
          }}
          onSkip={() => {
            if (voiceAlertTarget.dose && voiceAlertTarget.dose.id !== 'test-dose') {
              return act(voiceAlertTarget.dose.id, () => api.skipCareDose(voiceAlertTarget.dose.id), `${tidyLabel(voiceAlertTarget.dose.name)} skipped`);
            }
            showToast('Dose skipped for today.');
          }}
          onClose={() => setVoiceAlertTarget(null)}
        />
      )}

      {/* Guardian Refill Order Portal Modal */}
      {guardianPortalData && (
        <GuardianOrderPortalModal
          token={guardianPortalData.token}
          initialData={guardianPortalData.initialData}
          onClose={() => setGuardianPortalData(null)}
          onOrderConfirmed={({ channel, eta }) => {
            showToast(`✓ Order confirmed via ${channel.toUpperCase()}! ETA: ${eta}`);
            setGuardianPortalData(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
