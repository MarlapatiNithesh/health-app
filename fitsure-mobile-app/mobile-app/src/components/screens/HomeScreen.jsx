import React, { useEffect, useState } from 'react';
import { api, localDateKey } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';
import { tidyLabel, to12h } from '../../utils/clock';
import { useAuth } from '../../context/AuthContext';
import { useDialog } from '../common/AppDialog';
import { isNative } from '../../native/nativeBridge';
import { VoiceAlertModal } from '../common/VoiceAlertModal';
import { GuardianOrderPortalModal } from './GuardianOrderPortalModal';

export function HomeScreen({
  openLogVitals,
  openSosModal,
  openOcrModal,
  openPdfModal,
  openNotificationsModal,
  navigateToTab,
  onOpenScreen,
}) {
  const { nativeTelemetry, member } = useAuth();
  const { confirm } = useDialog();
  const [showAllLowModal, setShowAllLowModal] = useState(false);
  const [refillLoading, setRefillLoading] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState(null);

  const [selectedDate, setSelectedDate] = useState(() => localDateKey());
  const [progressTab, setProgressTab] = useState('meds'); // 'meds' | 'steps' | 'meals'
  const [showAllMeals, setShowAllMeals] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [mealToast, setMealToast] = useState('');
  const [countEdit, setCountEdit] = useState(null); // { id, text } while typing a tablet count in My Medicines
  const [voiceAlertItem, setVoiceAlertItem] = useState(null);
  const [guardianPortalData, setGuardianPortalData] = useState(null);
  const [bleLive, setBleLive] = useState({ bpm: null, spo2: null, ts: 0 });

  useEffect(() => {
    if (!isNative) return undefined;
    const onBle = (e) => {
      const { event, data } = e.detail || {};
      if (event === 'heartRate' && data?.bpm) {
        setBleLive((prev) => ({ ...prev, bpm: data.bpm, ts: data.ts || Date.now() }));
      } else if (event === 'spo2' && data?.percent != null) {
        setBleLive((prev) => ({ ...prev, spo2: data.percent, ts: data.ts || Date.now() }));
      } else if (event === 'state' && data?.state === 'disconnected') {
        setBleLive({ bpm: null, spo2: null, ts: 0 });
      }
    };
    window.addEventListener('nativeBle', onBle);
    return () => window.removeEventListener('nativeBle', onBle);
  }, []);

  const showToast = (msg) => {
    setMealToast(msg);
    setTimeout(() => setMealToast(''), 3500);
  };

  // Today's dashboard and the care plan come straight from the server and reload after every change.
  const { data: live, setData: setLive, error: loadError, reload: fetchDashboardData } = useLiveData(async () => {
    const [dashboard, carePlan, meds, stats, history, summary, watching] = await Promise.all([
      api.getTodayDashboard(),
      api.getCarePlan().catch(() => null),
      api.listCareMedications().catch(() => null),
      api.getNutritionStats(7).catch(() => null),
      api.getCareHistory(7).catch(() => null),
      api.getDailySummary().catch(() => null),
      api.getGuardedPatients().catch(() => null),
    ]);
    return {
      dashboard,
      carePlan,
      medicines: meds?.items ?? [],
      stats,
      history,
      summary: summary?.data ?? null,
      watching: watching?.patients ?? [],
    };
  }, [], { cacheKey: 'home_dashboard' });

  useEffect(() => {
    let timer = null;
    const onCareUpdated = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; fetchDashboardData?.(); }, 100);
    };
    window.addEventListener('fitsure:care-updated', onCareUpdated);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('fitsure:care-updated', onCareUpdated);
    };
  }, [fetchDashboardData]);
  const dashboard = live?.dashboard ?? null;

  // Meals, protein and doses for the day picked in the calendar
  const { data: dayView } = useLiveData(async () => {
    const nutrition = await api.getNutritionDay(selectedDate).catch(() => null);
    return { nutrition };
  }, [selectedDate], { cacheKey: `home_day_${selectedDate}` });
  const carePlan = live?.carePlan ?? null;
  const medicineById = Object.fromEntries((live?.medicines ?? []).map((m) => [m.id, m]));
  const waterGlasses = dashboard?.nutrition?.water?.glasses ?? dashboard?.recentActivity?.water ?? 0;
  const waterTarget = dashboard?.nutrition?.water?.targetGlasses || 8;

  // Take dose action with instant optimistic UI + real database persistence
  const handleTakeDose = async (doseId, name) => {
    const prev = live;
    setLive((cur) => {
      if (!cur) return cur;
      const updateDoses = (list) => (Array.isArray(list) ? list.map((d) => (d.id === doseId ? { ...d, status: 'taken' } : d)) : list);
      const nextCareItems = updateDoses(cur.carePlan?.medication?.items);
      const nextEssentials = (cur.dashboard?.essentials?.items || []).map((it) => (it.id === doseId ? { ...it, status: 'done' } : it));
      const nextAttention = (cur.dashboard?.needsAttention?.items || []).filter((it) => it.id !== doseId);
      return {
        ...cur,
        carePlan: cur.carePlan ? { ...cur.carePlan, medication: { ...cur.carePlan.medication, items: nextCareItems, taken: nextCareItems.filter((d) => d.status === 'taken').length } } : cur.carePlan,
        dashboard: cur.dashboard ? {
          ...cur.dashboard,
          essentials: { ...cur.dashboard.essentials, items: nextEssentials, done: nextEssentials.filter((i) => i.status === 'done').length },
          needsAttention: { ...cur.dashboard.needsAttention, items: nextAttention, count: nextAttention.length },
        } : cur.dashboard,
      };
    });
    showToast(`✓ ${name || 'Medication'} marked as taken!`);
    try {
      setActionLoadingId(doseId);
      await api.takeCareDose(doseId);
    } catch (err) {
      if (prev) setLive(prev);
      showToast(err?.message || 'Could not update dose');
    } finally {
      setActionLoadingId(null);
    }
  };

  // Snooze dose action with instant optimistic UI + real database persistence
  const handleSnoozeDose = async (doseId, name) => {
    const prev = live;
    setLive((cur) => {
      if (!cur) return cur;
      const nextCareItems = (cur.carePlan?.medication?.items || []).map((d) => (d.id === doseId ? { ...d, status: 'snoozed' } : d));
      const nextAttention = (cur.dashboard?.needsAttention?.items || []).filter((it) => it.id !== doseId);
      return {
        ...cur,
        carePlan: cur.carePlan ? { ...cur.carePlan, medication: { ...cur.carePlan.medication, items: nextCareItems } } : cur.carePlan,
        dashboard: cur.dashboard ? { ...cur.dashboard, needsAttention: { ...cur.dashboard.needsAttention, items: nextAttention, count: nextAttention.length } } : cur.dashboard,
      };
    });
    showToast(`⏰ ${name || 'Dose'} snoozed for 15 minutes.`);
    try {
      setActionLoadingId(doseId);
      await api.snoozeCareDose(doseId, 15);
    } catch (err) {
      if (prev) setLive(prev);
      showToast(err?.message || 'Could not snooze dose');
    } finally {
      setActionLoadingId(null);
    }
  };

  // Which "log a reading" window an essential or alert should open
  const readingTypeFor = (item) => (item?.action?.metric === 'blood_pressure' || /pressure/i.test(item?.title || '') ? 'bp' : 'glucose');

  // Tapping a card opens the tab where that thing is really handled (nothing is ticked or added by the tap itself)
  const goTo = (item) => {
    const metric = item?.action?.metric;
    if (item?.kind === 'medication' || item?.kind === 'stock') { navigateToTab?.('care'); return; }
    if (item?.kind === 'meal') { onOpenScreen?.('nutrition_dashboard'); return; }
    if (/water/i.test(`${metric || ''} ${item?.title || ''}`)) {
      try { sessionStorage.setItem('fitsure:vitals-focus', 'water'); } catch { /* ignore */ } window.dispatchEvent(new Event('fitsure:vitals-focus'));
      navigateToTab?.('vitals');
      return;
    }
    if (metric === 'blood_glucose' || metric === 'blood_pressure' || /glucose|sugar|pressure/i.test(item?.title || '')) { openLogVitals(readingTypeFor(item)); return; }
    navigateToTab?.('vitals');
  };

  // Reorder low medications
  const handleOrderRefill = async (medicationId, pharmacyName) => {
    try {
      setRefillLoading(true);
      if (medicationId) {
        await api.requestMedicationRefill(medicationId);
      } else if (carePlan?.refillAlerts?.length > 0) {
        const ids = carePlan.refillAlerts.map(a => a.medicationId);
        await api.requestRefills(ids);
      }
      showToast(`📦 Refill requested${pharmacyName ? ` · ${pharmacyName}` : ''}`);
      await fetchDashboardData();
    } catch (err) {
      showToast(err?.message || 'Could not request the refill');
    } finally {
      setRefillLoading(false);
    }
  };

  // Dispatch low stock refill and urgency directly to CloseOne Guardians
  const handleGuardianOrder = async (item) => {
    try {
      setRefillLoading(true);
      const medId = item?.medicationId || item?.id;
      const res = await api.dispatchGuardianRefill({
        medicineIds: medId ? [medId] : [],
        urgency: item?.finished ? 'critical' : 'moderate',
        notes: `Refill requested: ${item?.title || 'Medication'} is running low.`,
      });
      showToast('✓ Refill & urgency dispatched to CloseOne Guardian!');
      setGuardianPortalData({ token: res.token, initialData: res });
    } catch (err) {
      showToast(err?.message || 'Could not dispatch to guardian');
      setGuardianPortalData({
        token: null,
        initialData: {
          patientName: member?.name || 'You',
          urgency: item?.finished ? 'critical' : 'moderate',
          medicines: [{
            name: item?.title || 'Prescription Medicine',
            daysLeft: item?.daysLeft || 3,
            remaining: item?.remaining || 5,
            janAushadhi: { genericName: item?.title || 'Generic Alternative', estimatedPriceInr: 25, savingsPercent: 80 },
          }],
        },
      });
    } finally {
      setRefillLoading(false);
    }
  };

  // Save how many tablets are in the bottle (stored as stock, counts down as doses are taken)
  const saveCount = async (row) => {
    const value = Number(countEdit?.text);
    if (!Number.isFinite(value) || value < 0 || countEdit?.text === '') {
      showToast('Type how many are in the bottle, for example 30.');
      return;
    }
    try {
      await api.updateCareMedication(row.med.id, { supply: { remaining: value, perDose: row.perDose, unit: row.unit } });
      setCountEdit(null);
      showToast(`Saved: ${value} ${row.unit}${value === 1 ? '' : 's'} left`);
    } catch (err) {
      showToast(err?.message || 'Could not save. Please try again.');
    }
  };

  // The next dose still to come today (shown when nothing needs attention)
  const todaysDoses = carePlan?.medication?.items ?? [];
  const nextDose = todaysDoses.find((d) => d.status === 'upcoming' || d.status === 'snoozed') ?? null;
  const dosesTotal = carePlan?.medication?.total ?? 0;
  const dosesTaken = carePlan?.medication?.taken ?? 0;

  // Every medicine with tablets left, running-out ones first (the list that opens when the supply card is tapped)
  const allMedicines = Object.values(medicineById)
    .map((med) => {
      const left = med.supply?.remaining ?? null;
      const days = med.supply?.daysLeft ?? null;
      const state = med.tracksStock === false ? 'untracked' : left != null && left <= 0 ? 'finished' : days != null && days <= 7 ? 'low' : left == null ? 'unknown' : 'ok';
      const mine = todaysDoses.filter((d) => d.medicationId === med.id);
      return {
        med,
        left,
        days,
        state,
        unit: med.supply?.unit || 'tablet',
        perDose: med.supply?.perDose ?? 1,
        times: (med.schedule ?? []).map((s) => s.time).filter(Boolean),
        takenToday: mine.filter((d) => d.status === 'taken').length,
        totalToday: mine.length,
      };
    })
    .sort((a, b) => {
      const rank = { finished: 0, low: 1, ok: 2, unknown: 3, untracked: 4 };
      return rank[a.state] - rank[b.state] || (a.left ?? 1e9) - (b.left ?? 1e9);
    });

  // Real Alerts and Doses
  const refillAlerts = carePlan?.refillAlerts || (carePlan?.refillAlert ? [carePlan.refillAlert] : []);
  const allMedicationsCount = carePlan?.medication?.total ?? 0;
  
  // Real Needs Attention items from backend
  const attentionItems = dashboard?.needsAttention?.items || [];
  
  // Real Essentials items from backend
  const essentialsItems = dashboard?.essentials?.items || [];
  const essentialsDone = dashboard?.essentials?.done ?? 0;
  const essentialsTotal = dashboard?.essentials?.total ?? (essentialsItems.length || 0);
  const percentDone = essentialsTotal > 0 ? Math.round((essentialsDone / essentialsTotal) * 100) : 0;

  // Real telemetry metrics (DB + live native Health Connect / BLE bridge overlay for today)
  const telemetry = dashboard?.recentActivity || {};
  const nativeTodaySteps = Number(nativeTelemetry?.today?.steps ?? nativeTelemetry?.health?.steps?.today ?? 0) || 0;
  const nativeTodayCal = Number(nativeTelemetry?.today?.activeCalories ?? nativeTelemetry?.health?.calories?.activeToday ?? 0) || 0;
  const nativeTodayDist = Number(nativeTelemetry?.today?.distanceM ?? nativeTelemetry?.health?.distance?.todayMeters ?? 0) || 0;
  const nativeTodayHr = nativeTelemetry?.health?.heartRate?.latest ?? nativeTelemetry?.today?.heartRate?.latest ?? null;
  const stepsCount = Math.max(telemetry.steps || 0, nativeTodaySteps);
  const caloriesBurned = Math.max(telemetry.calories || 0, nativeTodayCal);
  const heartRateBpm = bleLive.bpm || dashboard?.heartRate?.bpm || nativeTodayHr || null;
  const stepsGoal = dashboard?.weeklyProgress?.stepsGoal || 8000;

  // Everything that needs attention in one list: due doses and readings first, then medicines running low or finished
  const stockAlerts = refillAlerts.map((a) => {
    const med = medicineById[a.medicationId];
    const left = med?.supply?.remaining;
    const finished = left != null && left <= 0;
    return {
      id: `stock:${a.medicationId}`,
      kind: 'stock',
      medicationId: a.medicationId,
      status: 'pending',
      requested: a.requested,
      finished,
      title: a.alertType === 'insufficient_supply'
        ? `${tidyLabel(`${a.name} ${a.dose || ''}`)} supply may be insufficient`
        : `${tidyLabel(`${a.name} ${a.dose || ''}`)} ${finished ? 'is finished' : 'is running low'}`,
      subtitle: a.alertType === 'insufficient_supply'
        ? `${a.availableQuantity ?? left ?? 0} available · ${a.requiredRemainingQuantity ?? '?'} needed for course`
        : (finished ? 'No tablets left' : `${left != null ? `${left} left · ` : ''}about ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'}`),
    };
  });
  const alertList = [...attentionItems, ...stockAlerts];

  // The day picked in the calendar (today by default)
  const todayKey = localDateKey();
  const isToday = selectedDate === todayKey;
  const weekDays = dashboard?.weeklyProgress?.days ?? [];
  const pickedDay = weekDays.find((d) => d.date === selectedDate) ?? null;
  const summaryDays = live?.summary?.history ?? [];
  const summaryDay = summaryDays.find((d) => d.date === selectedDate) ?? null; // steps, calories, distance, heart rate for any synced day
  const shownSteps = isToday ? Math.max(stepsCount, summaryDay?.steps ?? 0) : (summaryDay?.steps ?? pickedDay?.steps ?? 0);
  const shownCalories = isToday ? Math.max(caloriesBurned, Math.round(summaryDay?.calories ?? 0)) : Math.round(summaryDay?.calories ?? pickedDay?.calories ?? 0);
  const shownWater = dayView?.nutrition?.water?.glasses ?? (isToday ? waterGlasses : (pickedDay?.waterGlasses ?? 0));
  const shownMeters = isToday ? Math.max(telemetry.distanceMeters ?? 0, nativeTodayDist, summaryDay?.distance ?? 0) : (summaryDay?.distance ?? pickedDay?.distanceMeters ?? 0);
  const shownKm = (shownMeters / 1000).toFixed(1);
  const shownHeartRate = isToday ? heartRateBpm : (summaryDay?.heartRate ? Math.round(summaryDay.heartRate) : null);
  const lastStepsDay = [...summaryDays].filter((d) => d.steps > 0 && d.date < selectedDate).sort((x, y) => y.date.localeCompare(x.date))[0] ?? null;
  const lastStepsLabel = lastStepsDay ? new Date(`${lastStepsDay.date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short' }) : '';
  const pickedNutrition = dayView?.nutrition ?? null;
  const pickedMeals = (pickedNutrition?.sections ?? []).flatMap((sec) => sec.meals ?? []).sort((a, b) => new Date(a.loggedAt) - new Date(b.loggedAt));
  const pickedKcal = Math.round(pickedNutrition?.energy?.consumedKcal ?? 0);
  const pickedTarget = pickedNutrition?.energy?.targetKcal ?? null;
  const pickedDateLabel = new Date(`${selectedDate}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

  // Date banner formatting
  const todayDateStr = (dashboard?.date || carePlan?.date)
    ? new Date((dashboard?.date || carePlan?.date) + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()
    : new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();

  return (
    <div className="p-4 space-y-3.5 pb-28 select-none text-charcoal bg-appBg min-h-full">
      {/* Toast Notification with large high-contrast senior-friendly badge */}
      {mealToast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white text-xs font-semibold px-4 py-2.5 rounded-full shadow-2xl border border-neutral-700 animate-fade-in flex items-center space-x-2 max-w-[90vw]">
          <span className="material-symbols-outlined text-[18px] text-[#97E432]">check_circle</span>
          <span className="truncate">{mealToast}</span>
        </div>
      )}

      {loadError && !dashboard && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-center justify-between">
          <span className="text-xs font-bold text-red-800">Could not reach FitSure. Check your internet.</span>
          <button
            onClick={fetchDashboardData}
            className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold active:scale-95 transition cursor-pointer"
          >
            Try again
          </button>
        </div>
      )}

      {/* 1. Daily Care Plan Banner */}
      <div className="bg-limeSoft rounded-2xl p-3.5 shadow-soft border border-limeBright/30">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center space-x-1.5">
            <span className="material-symbols-outlined text-[18px] text-emerald-800">verified</span>
            <span className="text-[10px] font-black text-emerald-900 tracking-wider uppercase">
              DAILY CARE PLAN · {todayDateStr}
            </span>
          </div>
          <span className="px-2.5 py-0.5 rounded-full bg-white text-emerald-900 font-bold text-[11px] shadow-sm">
            {percentDone}% Done
          </span>
        </div>
        {allMedicationsCount > 0 && refillAlerts.length === 0 && (
          <button type="button" onClick={() => setShowAllLowModal(true)} className="text-[10px] font-bold text-emerald-800 mt-1 cursor-pointer">
            ✓ Medicines in stock · see all ›
          </button>
        )}
        <h3 className="text-sm font-bold text-neutral-900 mt-0.5">
          {dashboard?.carePlan?.title || 'Alerts and daily goals'}
        </h3>
        <p className="text-[11px] text-neutral-700 mt-0.5 leading-snug">
          {dashboard?.carePlan?.subtitle || 'Your essentials for living well'} ({essentialsDone} of {essentialsTotal} completed)
        </p>
        <div className="w-full bg-white/70 h-2 rounded-full mt-2.5 overflow-hidden">
          <div 
            className="bg-emerald-600 h-full rounded-full transition-all duration-500 ease-out"
            style={{ width: `${percentDone}%` }}
          ></div>
        </div>
      </div>

      {/* 2. Medication Supply (Real Data Only; Clean Empty State when 0 medications added) */}
      {allMedicationsCount === 0 && refillAlerts.length === 0 ? (
        <section className="bg-white border border-slate-200/80 rounded-2xl p-4 shadow-soft">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center font-bold">
                <span className="material-symbols-outlined text-[22px]">medication</span>
              </div>
              <div>
                <h5 className="text-xs font-black text-neutral-900">No Medications Added</h5>
                <p className="text-[10px] text-slate-500 mt-0.5">Add your prescriptions to track refills and doses.</p>
              </div>
            </div>
            <button
              onClick={() => onOpenScreen?.('add_medicine')}
              className="px-3 py-1.5 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-xs shadow-xs active:scale-95 transition cursor-pointer"
            >
              + Add
            </button>
          </div>
        </section>
      ) : null}

      {/* Guardian Care Watch: synced alerts when someone who added you as their guardian needs a refill or missed a dose */}
      {(live?.watching ?? []).length > 0 && (
        <section className="space-y-2">
          {(live?.watching ?? []).map((p) => {
            const hasLow = (p.lowMedicines?.length ?? 0) > 0;
            const hasMissed = (p.overdueDoses?.length ?? 0) > 0;
            const needsAction = hasLow || hasMissed || Boolean(p.openRefill);
            return (
              <div
                key={p.patientId}
                className={`rounded-2xl p-3.5 shadow-soft border ${needsAction ? 'bg-amber-50/90 border-amber-200' : 'bg-white border-neutral-100'}`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-base">🛡️</span>
                    <div className="min-w-0">
                      <h5 className="text-xs font-black text-neutral-900 truncate">
                        Caring for {p.patientName}
                      </h5>
                      <p className="text-[10px] text-neutral-500 capitalize">
                        Guardian ({p.relationship || 'family'})
                      </p>
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${needsAction ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>
                    {hasLow ? `${p.lowMedicines.length} Low Stock` : hasMissed ? 'Dose Overdue' : p.latestOrdered ? 'Refill Ordered ✓' : 'All Clear'}
                  </span>
                </div>

                {hasLow && (
                  <div className="space-y-1 mb-2">
                    {p.lowMedicines.slice(0, 3).map((m) => (
                      <div key={m.id} className="flex items-center justify-between text-[11px] bg-white/90 rounded-lg px-2.5 py-1.5 border border-amber-100">
                        <span className="font-bold text-neutral-900 truncate">{m.name}{m.dosage ? ` ${m.dosage}` : ''}</span>
                        <span className="font-bold text-red-600 shrink-0">
                          {m.remaining != null ? `${m.remaining} left` : 'Low'}{m.daysLeft != null ? ` · ~${m.daysLeft}d` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {hasMissed && (
                  <p className="text-[11px] font-semibold text-amber-900 bg-white/80 rounded-lg px-2.5 py-1.5 border border-amber-100 mb-2">
                    ⏰ {p.overdueDoses[0].detail}
                  </p>
                )}

                {!hasLow && !hasMissed && p.latestOrdered && (
                  <p className="text-[10px] font-semibold text-emerald-800 mb-1.5">
                    ✓ Refill ordered via {String(p.latestOrdered.orderedChannel || '').replaceAll('_', ' ')} (ETA: {p.latestOrdered.deliveryEta || '1-2 Days'})
                  </p>
                )}

                {(hasLow || p.openRefill) && (
                  <button
                    type="button"
                    disabled={actionLoadingId === `guard-order:${p.patientId}`}
                    onClick={async () => {
                      try {
                        setActionLoadingId(`guard-order:${p.patientId}`);
                        const res = p.openRefill?.token
                          ? await api.getGuardianRefillByToken(p.openRefill.token)
                          : await api.startGuardianOrderForPatient(p.patientId, { urgency: 'critical' });
                        setGuardianPortalData({ token: res.token, initialData: res });
                      } catch (err) {
                        showToast(err?.message || 'Could not open guardian refill portal');
                      } finally {
                        setActionLoadingId(null);
                      }
                    }}
                    className="w-full py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs shadow-xs active:scale-95 transition cursor-pointer"
                  >
                    {actionLoadingId === `guard-order:${p.patientId}` ? 'Opening refill…' : 'Order Refill for ' + p.patientName}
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

      {allMedicationsCount === 0 && refillAlerts.length === 0 ? null : refillAlerts.length > 0 ? (
        <section className="bg-red-50/95 border-2 border-red-200 rounded-2xl p-3.5 shadow-soft">
          <div
            role="button"
            onClick={() => setShowAllLowModal(true)}
            className="cursor-pointer"
          >
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center space-x-2">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse"></span>
                <span className="text-xs font-black text-red-700 uppercase tracking-wide">
                  {refillAlerts.length > 1
                    ? `${refillAlerts.length} Medicines Running Low`
                    : 'Medicine Running Low'}
                </span>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-extrabold text-[10px]">
                {refillAlerts.length > 1 ? `+${refillAlerts.length - 1} more · See all >` : 'See all >'}
              </span>
            </div>

            {(() => {
              const alert = refillAlerts[0];
              const med = medicineById[alert.medicationId];
              const left = med?.supply?.remaining;
              return (
                <div className="bg-white/90 border border-red-100 rounded-xl p-3 mb-2.5 shadow-xs flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h5 className="text-sm font-extrabold text-neutral-900">
                      {tidyLabel(`${alert.name} ${alert.dose || ''}`)}
                    </h5>
                    <p className="text-[11px] font-semibold text-red-600 mt-0.5">
                      {left != null && left <= 0
                        ? 'Finished · no tablets left'
                        : `${left != null ? `${left} left · ` : ''}${alert.daysLeft != null ? `about ${alert.daysLeft} day${alert.daysLeft === 1 ? '' : 's'}` : alert.message}`}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 font-extrabold text-[10px] shrink-0">
                    {alert.requested ? 'Requested ✓' : left != null && left <= 0 ? 'Finished' : 'Low'}
                  </span>
                </div>
              );
            })()}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button 
              disabled={refillLoading}
              onClick={() => handleOrderRefill(refillAlerts[0]?.medicationId, '1mg Express (2 hrs delivery)')}
              className="bg-white border-2 border-red-100 hover:border-red-400 rounded-xl py-2 px-1 text-center active:scale-95 transition cursor-pointer shadow-sm"
            >
              <span className="text-[11px] font-black text-neutral-900 block">1mg</span>
              <span className="text-[9px] text-emerald-700 font-bold block">⚡ 2 hrs delivery</span>
            </button>
            <button 
              disabled={refillLoading}
              onClick={() => handleOrderRefill(refillAlerts[0]?.medicationId, 'Amazon Pharmacy Prime')}
              className="bg-white border-2 border-red-100 hover:border-red-400 rounded-xl py-2 px-1 text-center active:scale-95 transition cursor-pointer shadow-sm"
            >
              <span className="text-[11px] font-black text-neutral-900 block">Amazon Rx</span>
              <span className="text-[9px] text-neutral-600 font-bold block">Prime Delivery</span>
            </button>
            <button 
              disabled={refillLoading}
              onClick={() => handleOrderRefill(refillAlerts[0]?.medicationId, 'Apollo Pharmacy (Instant)')}
              className="bg-white border-2 border-red-100 hover:border-red-400 rounded-xl py-2 px-1 text-center active:scale-95 transition cursor-pointer shadow-sm"
            >
              <span className="text-[11px] font-black text-neutral-900 block">Apollo</span>
              <span className="text-[9px] text-emerald-700 font-bold block">Instant 90m</span>
            </button>
          </div>

        </section>
      ) : null}

      {/* 3. Needs Attention (High Priority) - Directly connected to server database data */}
      <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center space-x-1.5">
            <h4 className="text-xs font-bold text-neutral-900">Needs Attention</h4>
            {alertList.length > 0 && <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>}
          </div>
          <span className="text-[10px] font-bold text-red-600">
            {alertList.length > 0 ? `${alertList.length} Pending` : 'All Clear'}
          </span>
        </div>

        <div className="space-y-2">
          {alertList.length > 0 ? (
            alertList.slice(0, 2).map((item) => {
              const isLoading = actionLoadingId === item.id;
              return (
                <div key={item.id} onClick={() => goTo(item)} className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer">
                  <div className="flex items-start justify-between mb-1">
                    <div>
                      <div className="flex items-center space-x-1.5">
                        <span className="text-xs font-black text-neutral-900">{tidyLabel(item.title)}</span>
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                          {item.kind === 'stock' ? (item.finished ? 'Finished' : 'Low stock') : item.isMed || item.status === 'due' ? 'Due Now' : 'Required'}
                        </span>
                      </div>
                      {item.subtitle && (
                        <span className="text-[10px] text-neutral-600 block mt-0.5">
                          {item.subtitle}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex space-x-2 mt-2" onClick={(e) => e.stopPropagation()}>
                    {item.kind === 'stock' ? (
                      <div className="flex items-center gap-2">
                        <button
                          disabled={refillLoading || item.requested}
                          onClick={() => handleOrderRefill(item.medicationId)}
                          className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-sm active:scale-95 transition cursor-pointer disabled:opacity-70"
                        >
                          {item.requested ? 'Refill requested ✓' : 'Refill'}
                        </button>
                        <button
                          disabled={refillLoading}
                          onClick={() => handleGuardianOrder(item)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-sm active:scale-95 transition cursor-pointer flex items-center gap-1"
                          title="Ask CloseOne Guardian to Order"
                        >
                          <span>🛡️</span><span>Guardian</span>
                        </button>
                      </div>
                    ) : item.kind === 'medication' ? (
                      <>
                        <button 
                          disabled={isLoading}
                          onClick={() => handleTakeDose(item.id, item.title)}
                          className="flex-1 py-1.5 font-bold text-xs rounded-lg shadow-glow-lime bg-[#97E432] hover:bg-limeAccent text-neutral-950 active:scale-95 transition cursor-pointer"
                        >
                          {isLoading ? 'Saving...' : 'Take'}
                        </button>
                        <button 
                          disabled={isLoading}
                          onClick={() => handleSnoozeDose(item.id, item.title)}
                          className="px-3.5 py-1.5 bg-white border border-neutral-300 text-neutral-700 font-semibold text-xs rounded-lg active:scale-95 transition cursor-pointer"
                        >
                          Snooze
                        </button>
                        <button
                          onClick={() => setVoiceAlertItem({
                            type: 'medicine',
                            title: tidyLabel(item.title),
                            subtitle: item.subtitle || 'Take with a glass of water',
                            item,
                          })}
                          className="px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-xs rounded-lg flex items-center gap-1 active:scale-95 transition cursor-pointer"
                          title="Speak to confirm dose"
                        >
                          <span>🔊</span>
                        </button>
                      </>
                    ) : (
                      <button 
                        onClick={() => goTo(item)}
                        className="px-4 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold shadow-sm active:scale-95 transition cursor-pointer"
                      >
                        {item.actionLabel || 'Log Now'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <>
              <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200/60 flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <span className="material-symbols-outlined text-[18px] text-emerald-600">done_all</span>
                  <span className="text-xs font-bold text-emerald-950">No urgent items need attention!</span>
                </div>
                <span className="text-[10px] text-emerald-800 font-bold">Up to date</span>
              </div>
              {/* What is coming next, so this card is never an empty box */}
              <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-100 flex items-center justify-between">
                <div className="flex items-center space-x-2 min-w-0">
                  <span className="material-symbols-outlined text-[18px] text-neutral-500">schedule</span>
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold text-neutral-400 uppercase block">
                      {nextDose ? 'Next dose' : 'Medicines today'}
                    </span>
                    <span className="text-xs font-bold text-neutral-900 block truncate">
                      {nextDose
                        ? `${to12h(nextDose.time)} · ${tidyLabel(nextDose.name)}`
                        : dosesTotal > 0
                          ? `All ${dosesTotal} dose${dosesTotal === 1 ? '' : 's'} taken today`
                          : 'No doses scheduled today'}
                    </span>
                  </div>
                </div>
                <span className="text-[10px] text-neutral-500 font-bold shrink-0">
                  {dosesTotal > 0 ? `${dosesTaken} of ${dosesTotal} taken` : ''}
                </span>
              </div>
            </>
          )}
          {alertList.length > 2 && (
            <button
              type="button"
              onClick={() => setShowAlerts(true)}
              className="w-full text-[10px] font-bold text-red-600 text-center pt-0.5 cursor-pointer"
            >
              +{alertList.length - 2} more waiting · See all {alertList.length} alerts &gt;
            </button>
          )}
        </div>
      </section>

      {/* 4. Today's Essentials Grid */}
      <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100">
        <div className="flex items-center justify-between mb-2.5">
          <h4 className="text-xs font-bold text-neutral-900">Today's Essentials</h4>
          <span className="text-[10px] text-neutral-400 font-medium">
            {essentialsDone} of {essentialsTotal} Completed
          </span>
        </div>
        {essentialsItems.length > 0 ? (
          (() => {
            const shownAbove = new Set(alertList.slice(0, 2).map((a) => a.id));
            const waiting = essentialsItems.filter((i) => i.status !== 'done' && !shownAbove.has(i.id));
            const finished = essentialsItems.filter((i) => i.status === 'done');
            const windowItems = waiting.slice(0, 4); // the window holds four; a finished one leaves and the next comes in
            const tile = (item) => {
              const isDone = item.status === 'done';
              const isLoading = actionLoadingId === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => goTo(item)}
                  className={`p-2.5 rounded-xl border flex items-center justify-between transition cursor-pointer ${
                    isDone ? 'bg-emerald-50 border-emerald-100' : 'bg-neutral-50/80 border-neutral-100'
                  }`}
                >
                  <div className="pr-1 overflow-hidden">
                    <span className="text-xs font-bold text-neutral-900 block truncate">{tidyLabel(item.title)}</span>
                    <span className={`text-[10px] font-semibold block truncate ${isDone ? 'text-emerald-700' : item.status === 'due' || item.status === 'missing' ? 'text-red-600' : 'text-neutral-500'}`}>
                      {item.kind === 'medication'
                        ? `${isDone ? 'Taken' : item.status === 'due' ? 'Take now' : 'At'} ${to12h(item.time)}`
                        : (item.statusLabel || (isDone ? 'Completed' : 'Pending'))}
                    </span>
                    {item.subtitle && (
                      <span className="text-[9px] font-medium block truncate text-neutral-400">{item.subtitle}</span>
                    )}
                  </div>
                  <span className={`w-5 h-5 rounded-full flex-shrink-0 flex items-center justify-center font-bold text-[10px] ${
                    isDone ? 'bg-emerald-500 text-white' : 'bg-neutral-200 text-neutral-600'
                  }`}>
                    {isLoading ? '…' : isDone ? '✓' : '›'}
                  </span>
                </div>
              );
            };
            return (
              <>
                {windowItems.length > 0 ? (
                  <div className="grid grid-cols-2 gap-2 text-[11px]">{windowItems.map(tile)}</div>
                ) : (
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-100 text-center">
                    <div className="text-xs font-black text-emerald-900">All essentials done for today ✓</div>
                    <div className="text-[10px] text-emerald-700 mt-0.5">New ones will appear here</div>
                  </div>
                )}
                {waiting.length > 4 && (
                  <p className="text-[10px] font-bold text-neutral-500 text-center mt-2">
                    +{waiting.length - 4} more waiting · each one comes up as you finish one
                  </p>
                )}
                {finished.length > 0 && (
                  <div className="mt-2">
                    <button
                      type="button"
                      onClick={() => setShowDone(!showDone)}
                      className="text-[10px] font-bold text-emerald-700 cursor-pointer"
                    >
                      {showDone ? 'Hide' : 'Show'} {finished.length} done ✓
                    </button>
                    {showDone && <div className="grid grid-cols-2 gap-2 text-[11px] mt-2">{finished.map(tile)}</div>}
                  </div>
                )}
              </>
            );
          })()
        ) : (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 text-center text-xs text-slate-500">
            No essentials configured for today.
          </div>
        )}
      </section>

      {/* 5. Calendar Date Strip: pick a day to see its meals and steps below */}
      <section className="bg-white rounded-2xl p-3 shadow-soft border border-neutral-100">
        <div className="flex justify-between items-center mb-2">
          <h4 className="text-xs font-bold text-neutral-900">Schedule & Calendar</h4>
          <span className="text-[10px] font-semibold text-emerald-700">{isToday ? 'Today' : pickedDateLabel}</span>
        </div>
        <div className="flex items-center justify-between px-1">
          {Array.from({ length: 7 }, (_, i) => {
            const d = new Date();
            d.setDate(d.getDate() - (6 - i));
            const key = localDateKey(d);
            const dayNum = d.getDate().toString().padStart(2, '0');
            const dayLetter = d.toLocaleDateString('en-US', { weekday: 'narrow' });
            const isActive = selectedDate === key;
            return (
              <button
                key={key}
                onClick={() => setSelectedDate(key)}
                className={`flex flex-col items-center p-1.5 rounded-xl transition cursor-pointer min-w-[38px] ${
                  isActive
                    ? 'bg-[#97E432] shadow-glow-lime text-neutral-950 font-bold'
                    : 'text-neutral-700 hover:bg-neutral-50'
                }`}
              >
                <span className={`text-[9px] font-medium ${isActive ? 'text-neutral-900 font-bold' : 'text-neutral-400'}`}>
                  {dayLetter}
                </span>
                <span className={`text-xs mt-0.5 ${isActive ? 'font-black' : 'font-semibold'}`}>
                  {dayNum}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 6. Chrono-Meal Log: the meals of the picked day, with protein, carbs and fat */}
      <section className="space-y-2">
        <div className="flex justify-between items-center">
          <button type="button" onClick={() => onOpenScreen?.('nutrition_dashboard')} className="text-xs font-bold text-neutral-900 uppercase tracking-wider cursor-pointer flex items-center gap-1">
            <span>My Meals</span>
            <span className="text-neutral-400">›</span>
          </button>
          <div className="flex items-center space-x-2">
            <span className="text-[10px] font-semibold text-neutral-500">
              {pickedTarget ? `${pickedKcal} / ${pickedTarget}` : pickedKcal} kcal
            </span>
            {isToday && (
              <button
                type="button"
                onClick={() => onOpenScreen?.('food_ocr_scanner')}
                className="px-3 py-1.5 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-xs shadow-xs active:scale-95 transition cursor-pointer flex items-center space-x-1"
              >
                <span className="material-symbols-outlined text-[14px]">photo_camera</span>
                <span>Log</span>
              </button>
            )}
          </div>
        </div>

        {pickedNutrition?.dietPlan && (
          <button
            type="button"
            onClick={() => onOpenScreen?.('nutrition_dashboard')}
            className="w-full text-left bg-lime-50/80 border border-lime-200 rounded-2xl px-3 py-2 flex items-center justify-between gap-2 cursor-pointer"
          >
            <div className="min-w-0">
              <span className="text-[10px] font-black text-emerald-900 uppercase block truncate">
                {pickedNutrition.dietPlan.goalLabel}
              </span>
              <span className="text-[11px] font-semibold text-neutral-700 truncate block">
                {pickedTarget ? `${pickedNutrition.dietPlan.shortfall?.caloriesLeft ?? 0} kcal left · ` : ''}
                Protein {Math.round(pickedNutrition.macros?.protein?.grams ?? 0)}/{pickedNutrition.macros?.protein?.targetGrams ?? '—'}g
              </span>
            </div>
            <span className="text-[10px] font-bold text-emerald-800 shrink-0">Diet Plan ›</span>
          </button>
        )}

        {pickedKcal > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {[['Protein', pickedNutrition?.macros?.protein?.grams], ['Carbs', pickedNutrition?.macros?.carbs?.grams], ['Fat', pickedNutrition?.macros?.fat?.grams]].map(([label, grams]) => (
              <div key={label} className="bg-white rounded-xl py-2 text-center shadow-soft border border-neutral-100">
                <div className="text-xs font-black text-neutral-900">{Math.round(grams ?? 0)}g</div>
                <div className="text-[9px] font-semibold text-neutral-400">{label}</div>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2">
          {pickedMeals.length > 0 ? (
            (showAllMeals ? pickedMeals : pickedMeals.slice(0, 2)).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onOpenScreen?.('nutrition_dashboard')}
                className="w-full bg-white rounded-2xl p-3 shadow-soft border border-neutral-100 flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <h5 className="text-xs font-bold text-neutral-900 truncate">{m.title}</h5>
                  <span className="text-[10px] text-neutral-500 block mt-0.5">
                    Protein {Math.round(m.proteinG ?? 0)}g · Carbs {Math.round(m.carbsG ?? 0)}g · Fat {Math.round(m.fatG ?? 0)}g
                  </span>
                </div>
                <span className="text-xs font-bold text-neutral-900 shrink-0 flex items-center">{Math.round(m.calories)} kcal <span className="text-neutral-400 ml-1">›</span></span>
              </button>
            ))
          ) : null}
          {pickedMeals.length > 2 && (
            <button type="button" onClick={() => setShowAllMeals((v) => !v)} className="w-full py-2 rounded-xl bg-white border border-neutral-200 text-[11px] font-bold text-neutral-700 cursor-pointer">
              {showAllMeals ? 'Show fewer meals' : `Show ${pickedMeals.length - 2} more ${pickedMeals.length - 2 === 1 ? 'meal' : 'meals'}`}
            </button>
          )}
          {pickedMeals.length === 0 && (
            <div className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100">
              <h5 className="text-xs font-bold text-neutral-900">{isToday ? 'No meals logged today' : 'No meals logged this day'}</h5>
              <p className="text-[10px] text-neutral-500 mt-0.5">{isToday ? 'Tap Log and take a photo of your food' : pickedDateLabel}</p>
            </div>
          )}
        </div>
      </section>

      {/* 7. Weekly Progress: medicines, steps and meals for the last 7 days; tap a bar to open that day */}
      {(() => {
        const wp = dashboard?.weeklyProgress ?? {};
        const stats = live?.stats ?? null;
        const careDays = live?.history?.days ?? [];
        const goal = wp.stepsGoal || 8000;
        const target = stats?.targetKcal ?? null;
        let view;
        if (progressTab === 'steps') {
          const percent = goal ? Math.min(100, Math.round(((wp.avgSteps ?? 0) / goal) * 100)) : 0;
          view = {
            percent,
            title: `Weekly Steps: ${(wp.avgSteps ?? 0).toLocaleString()} a day`,
            sub: `${wp.daysMetGoal ?? 0} of 7 days reached ${goal.toLocaleString()} steps`,
            bars: (wp.days ?? []).map((d) => ({ date: d.date, letter: d.weekday?.[0], ratio: goal ? d.steps / goal : 0, label: d.steps >= 1000 ? `${(d.steps / 1000).toFixed(1)}k` : String(d.steps || 0), tip: `${d.steps.toLocaleString()} steps` })),
          };
        } else if (progressTab === 'meals') {
          const series = stats?.series ?? [];
          const peak = Math.max(1, ...series.map((d) => d.calories));
          const logged = series.filter((d) => d.calories > 0).length;
          const percent = target && stats?.averageKcal ? Math.min(100, Math.round((stats.averageKcal / target) * 100)) : Math.round((logged / 7) * 100);
          view = {
            percent,
            title: `Weekly Meals: ${(stats?.averageKcal ?? 0).toLocaleString()} kcal a day`,
            sub: `${logged} of 7 days logged${target ? ` · goal ${target.toLocaleString()} kcal` : ''}`,
            bars: series.map((d) => ({ date: d.date, letter: d.weekday?.[0], ratio: target ? d.calories / target : d.calories / peak, label: String(Math.round(d.calories || 0)), tip: `${d.calories} kcal` })),
          };
        } else {
          const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (6 - i)); return localDateKey(d); });
          view = {
            percent: wp.adherencePercent ?? 0,
            title: `Weekly Adherence: ${wp.adherencePercent != null ? `${wp.adherencePercent}%` : 'N/A'}`,
            sub: `${wp.dosesTaken ?? 0} of ${wp.dosesScheduled ?? 0} doses completed`,
            bars: week.map((key) => {
              const cd = careDays.find((x) => x.date === key);
              return { date: key, letter: new Date(`${key}T00:00:00`).toLocaleDateString('en-US', { weekday: 'narrow' }), ratio: cd && cd.total > 0 ? cd.taken / cd.total : 0, label: cd && cd.total > 0 ? `${cd.taken}/${cd.total}` : '–', tip: cd ? `${cd.taken} of ${cd.total} doses` : 'No doses' };
            }),
          };
        }
        return (
          <section className="bg-limeSoft rounded-2xl p-4 shadow-soft space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <span className="inline-flex items-center space-x-1 bg-white/70 px-2 py-0.5 rounded-full text-[10px] font-semibold text-neutral-700 mb-1.5">
                  <span>⚡</span>
                  <span>Your Weekly Progress</span>
                </span>
                <h3 className="text-sm font-bold text-neutral-900">{view.title}</h3>
                <p className="text-[11px] text-neutral-600 mt-0.5">{view.sub}</p>
              </div>
              <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
                <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
                  <circle cx="50" cy="50" r="38" fill="transparent" stroke="rgba(255, 255, 255, 0.8)" strokeWidth="12" />
                  <circle
                    cx="50"
                    cy="50"
                    r="38"
                    fill="transparent"
                    stroke="#97E432"
                    strokeWidth="12"
                    strokeDasharray={238.7}
                    strokeDashoffset={238.7 * (1 - Math.min(100, view.percent || 0) / 100)}
                    strokeLinecap="round"
                  />
                </svg>
                <span className="absolute text-xs font-black text-neutral-900">{view.percent || 0}%</span>
              </div>
            </div>

            {/* Medicines / Steps / Meals */}
            <div className="flex items-center bg-white/60 p-0.5 rounded-full">
              {[['meds', 'Medicines'], ['steps', 'Steps'], ['meals', 'Meals']].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setProgressTab(key)}
                  className={`flex-1 py-1 rounded-full text-[11px] font-bold transition cursor-pointer ${progressTab === key ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-600'}`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* The last 7 days: tap a bar to open that day above */}
            
            <div className="flex items-end justify-between h-[72px] px-1">
              {view.bars.map((bar) => {
                const picked = bar.date === selectedDate;
                return (
                  <button
                    key={bar.date}
                    type="button"
                    onClick={() => setSelectedDate(bar.date)}
                    title={bar.tip}
                    className="flex flex-col items-center flex-1 cursor-pointer"
                  >
                    <span className={`text-[9px] mb-0.5 ${picked ? 'font-black text-neutral-900' : 'font-bold text-neutral-600'}`}>{bar.label}</span>
                    <div className="w-6 h-8 flex items-end">
                      <div
                        className={`w-full rounded-t ${picked ? 'bg-emerald-600' : 'bg-white/90'}`}
                        style={{ height: `${Math.max(4, Math.min(100, Math.round(bar.ratio * 100)))}%`, opacity: bar.ratio > 0 ? 1 : 0.5 }}
                      ></div>
                    </div>
                    <span className={`text-[9px] mt-0.5 ${picked ? 'font-black text-neutral-900' : 'font-semibold text-neutral-500'}`}>{bar.letter}</span>
                  </button>
                );
              })}
            </div>
          </section>
        );
      })()}

      {/* Health sharing is off or not allowed on the phone: asked at sign-up, reminded here until it is on */}
      {isNative && (() => {
        const status = nativeTelemetry?.healthStatus;
        const expoGo = nativeTelemetry?.healthReason === 'NATIVE_MODULE_MISSING';
        let sharedTypes = null;
        try { sharedTypes = JSON.parse(localStorage.getItem(`health_permissions_selected:${encodeURIComponent(member?.id ?? '')}`) || 'null'); } catch { /* ignore */ }
        const off = Array.isArray(sharedTypes) && sharedTypes.length === 0;
        if (!expoGo && !off && !['permission_denied', 'no_data'].includes(status)) return null;
        const msg = expoGo
          ? { title: 'Open the FitSure app', body: 'Expo Go cannot read your phone health data. Open the installed FitSure app to see steps, calories and heart rate.' }
          : status === 'no_data'
            ? { title: 'No steps found yet', body: 'Allow Steps in Health Connect and make sure Google Fit or your watch writes to it.' }
            : { title: 'Turn on health data', body: 'Allow Steps, heart rate and sleep so Home shows your real numbers. You can choose exactly what to share.' };
        return (
          <section className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 space-y-1.5">
            <h4 className="text-xs font-bold text-amber-950">{msg.title}</h4>
            <p className="text-[11px] text-amber-900 leading-snug">{msg.body}</p>
            {!expoGo && (
              <button type="button" onClick={() => window.dispatchEvent(new Event('fitsure:open-health-permissions'))} className="px-3 py-1.5 rounded-lg bg-[#97E432] text-neutral-950 font-bold text-xs shadow-glow-lime cursor-pointer">
                {status === 'no_data' ? 'Open health settings' : 'Turn on'}
              </button>
            )}
          </section>
        );
      })()}

      {/* 8. 2x2 Real Telemetry Grid */}
      <section className="grid grid-cols-2 gap-2.5">
        {/* Step to walk */}
        <div
          onClick={() => navigateToTab?.('vitals')}
          className="bg-white p-3 rounded-2xl shadow-soft border border-neutral-100 cursor-pointer active:scale-95 transition"
        >
          <div className="flex justify-between items-center text-neutral-500 mb-1">
            <span className="text-[10px] font-semibold">Step to walk</span>
            <span className="material-symbols-outlined text-[11px] text-orange-500">directions_walk</span>
          </div>
          <div className="text-base font-bold text-neutral-900">
            {shownSteps.toLocaleString()} <span className="text-[10px] font-normal text-neutral-400">/ {Math.round(stepsGoal / 100) / 10}k</span>
          </div>
          <div className="w-full bg-neutral-100 h-1.5 rounded-full mt-1.5 overflow-hidden">
            <div className="bg-orange-400 h-full rounded-full" style={{ width: `${Math.min(100, (shownSteps / stepsGoal) * 100)}%` }}></div>
          </div>
          <span className="text-[9px] text-neutral-500 font-medium block mt-1">
            {shownSteps > 0
              ? `${shownKm} km walked`
              : lastStepsDay ? `${isToday ? 'None yet' : 'No steps'} · last: ${Math.round(lastStepsDay.steps).toLocaleString()} on ${lastStepsLabel}` : 'No steps recorded yet'}
          </span>
        </div>

        {/* Drink Water */}
        <div 
          onClick={() => { try { sessionStorage.setItem('fitsure:vitals-focus', 'water'); } catch { /* ignore */ } window.dispatchEvent(new Event('fitsure:vitals-focus')); navigateToTab?.('vitals'); }}
          className="bg-white p-3 rounded-2xl shadow-soft border border-neutral-100 cursor-pointer active:scale-95 transition"
        >
          <div className="flex justify-between items-center text-neutral-500 mb-1">
            <span className="text-[10px] font-semibold">Drink Water</span>
            <span className="material-symbols-outlined text-[11px] text-sky-500">water_drop</span>
          </div>
          <div className="text-base font-bold text-neutral-900">
            {shownWater} <span className="text-[10px] font-normal text-neutral-400">/ {waterTarget} glasses</span>
          </div>
          <div className="w-full bg-neutral-100 h-1.5 rounded-full mt-1.5 overflow-hidden">
            <div className="bg-sky-400 h-full rounded-full" style={{ width: `${Math.min(100, (shownWater / waterTarget) * 100)}%` }}></div>
          </div>
        </div>

        {/* Calories */}
        <div 
          onClick={() => onOpenScreen ? onOpenScreen('nutrition_dashboard') : navigateToTab?.('vitals')}
          className="bg-white p-3 rounded-2xl shadow-soft border border-neutral-100 cursor-pointer active:scale-95 transition"
        >
          <div className="flex justify-between items-center text-neutral-500 mb-1">
            <span className="text-[10px] font-semibold">Calories</span>
            <span className="material-symbols-outlined text-[11px] text-amber-500">local_fire_department</span>
          </div>
          <div className="text-base font-bold text-neutral-900">
            {shownCalories} <span className="text-[10px] font-normal text-neutral-400">kcal burned</span>
          </div>
          <div className="w-full bg-neutral-100 h-1.5 rounded-full mt-1.5 overflow-hidden">
            <div className="bg-amber-500 h-full rounded-full" style={{ width: `${Math.min(100, (shownCalories / 2000) * 100)}%` }}></div>
          </div>
        </div>

        {/* Heart Rate / BPM */}
        <div 
          onClick={() => onOpenScreen ? onOpenScreen('vitals') : navigateToTab?.('vitals')}
          className="bg-white p-3 rounded-2xl shadow-soft border border-neutral-100 cursor-pointer active:scale-95 transition"
        >
          <div className="flex justify-between items-center text-neutral-500 mb-1">
            <span className="text-[10px] font-semibold">Heart Rate</span>
            <span className="material-symbols-outlined text-[11px] text-red-500 animate-pulse">favorite</span>
          </div>
          <div className="text-base font-bold text-neutral-900">
            {shownHeartRate ? `${shownHeartRate} bpm` : (isToday ? 'Unavailable' : 'None')}
          </div>
          <span className="text-[9px] text-emerald-600 font-medium block mt-1">
            {shownHeartRate
              ? (bleLive.bpm ? 'Live over BLE' : (isToday ? `Recorded ${dashboard?.heartRate?.at ? new Date(dashboard.heartRate.at).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'earlier'}` : 'Average that day'))
              : 'No heart rate recorded'}
          </span>
        </div>
      </section>

      {/* 9. Doctor Appointment: one row */}
      <section className="bg-gradient-to-br from-white to-sky-50/60 rounded-2xl px-3.5 py-3 shadow-soft border border-neutral-100 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className="text-[9px] font-bold uppercase tracking-wider text-sky-700">Next doctor visit</span>
          <h4 className="text-xs font-bold text-neutral-900 truncate">{dashboard?.appointment?.doctorName || 'No visit booked'}</h4>
          <p className="text-[10px] text-neutral-500 truncate">{dashboard?.appointment ? `${dashboard.appointment.timeLabel || ''} ${dashboard.appointment.specialty ? `· ${dashboard.appointment.specialty}` : ''}` : 'Share your health summary any time'}</p>
        </div>
        <button onClick={() => (openPdfModal ? openPdfModal() : null)} className="px-3 py-1.5 rounded-xl bg-white border border-neutral-200 text-[11px] font-bold text-neutral-800 shadow-sm active:scale-95 transition cursor-pointer shrink-0">Share summary</button>
      </section>

      {/* Every alert in one list */}
      {showAlerts && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 max-h-[85vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100">
              <div>
                <h3 className="text-base font-black text-neutral-900">All alerts</h3>
                <p className="text-xs text-neutral-500 font-medium">{alertList.length} need your attention</p>
              </div>
              <button onClick={() => setShowAlerts(false)} className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 flex items-center justify-center font-bold hover:bg-neutral-200 transition cursor-pointer">✕</button>
            </div>
            <div className="overflow-y-auto py-3 space-y-2.5 flex-1">
              {alertList.map((item) => (
                <div key={item.id} className={`p-3.5 rounded-2xl border flex items-center justify-between gap-2 ${item.kind === 'stock' ? 'bg-red-50/70 border-red-200' : 'bg-amber-50/70 border-amber-200'}`}>
                  <div className="min-w-0">
                    <h4 className="text-sm font-black text-neutral-900">{tidyLabel(item.title)}</h4>
                    {item.subtitle && <p className="text-xs font-semibold text-neutral-600 mt-0.5">{item.subtitle}</p>}
                  </div>
                  {item.kind === 'stock' ? (
                    <button disabled={refillLoading || item.requested} onClick={() => handleOrderRefill(item.medicationId)} className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-bold text-xs shrink-0 disabled:opacity-70 cursor-pointer">
                      {item.requested ? 'Requested ✓' : 'Refill'}
                    </button>
                  ) : item.kind === 'medication' ? (
                    <button onClick={() => handleTakeDose(item.id, item.title)} className="px-3 py-1.5 rounded-lg bg-[#97E432] text-neutral-950 font-bold text-xs shrink-0 cursor-pointer">Take</button>
                  ) : (
                    <button onClick={() => { setShowAlerts(false); openLogVitals(readingTypeFor(item)); }} className="px-3 py-1.5 rounded-lg bg-neutral-900 text-white font-bold text-xs shrink-0 cursor-pointer">{item.actionLabel || 'Log Now'}</button>
                  )}
                </div>
              ))}
            </div>
            <button onClick={() => setShowAlerts(false)} className="w-full mt-2 py-2.5 rounded-2xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-bold text-xs cursor-pointer">Close</button>
          </div>
        </div>
      )}

      {/* All medicines and how many tablets are left of each */}
      {showAllLowModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 max-h-[85vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100">
              <div className="flex items-center space-x-2">
                <span className="material-symbols-outlined text-emerald-700 text-[24px]">medication</span>
                <div>
                  <h3 className="text-base font-black text-neutral-900">My Medicines</h3>
                  <p className="text-xs text-neutral-500 font-medium">
                    {allMedicines.length} in total · running out first
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAllLowModal(false)}
                className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 flex items-center justify-center font-bold hover:bg-neutral-200 transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="overflow-y-auto py-3 space-y-2.5 flex-1">
              {allMedicines.length === 0 && (
                <p className="text-sm text-neutral-500 text-center py-6">No medicines added yet.</p>
              )}
              {allMedicines.map((row) => {
                const { med, left, days, state, unit, times, takenToday, totalToday } = row;
                const red = state === 'finished' || state === 'low';
                const editing = countEdit?.id === med.id;
                return (
                  <div key={med.id} className={`p-3.5 rounded-2xl border space-y-2 ${red ? 'bg-red-50/70 border-red-200' : 'bg-neutral-50 border-neutral-100'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-sm font-black text-neutral-900 truncate">{tidyLabel(med.label)}</h4>
                        <p className="text-[11px] font-semibold text-neutral-600 mt-0.5">
                          {times.length ? `${times.length} time${times.length === 1 ? '' : 's'} a day` : 'As needed'}
                          {totalToday > 0 ? ` · taken today ${takenToday} of ${totalToday}` : ''}
                        </p>
                      </div>
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${state === 'finished' ? 'bg-red-600 text-white' : state === 'low' ? 'bg-red-100 text-red-700' : state === 'ok' || state === 'untracked' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        {state === 'finished' ? 'FINISHED' : state === 'low' ? 'RUNNING LOW' : state === 'ok' ? 'GOOD STOCK' : state === 'untracked' ? 'IN USE' : 'COUNTING…'}
                      </span>
                    </div>

                    {times.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {times.map((t, i) => (
                          <span key={i} className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-neutral-200 text-neutral-700">{to12h(t)}</span>
                        ))}
                      </div>
                    )}

                    {state !== 'untracked' && <p className={`text-xs font-bold ${red ? 'text-red-600' : left == null ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {left == null
                        ? 'FitSure is finding the tablet count for this medicine'
                        : state === 'finished'
                          ? `Finished · 0 ${unit}s left`
                          : `${left} ${unit}${left === 1 ? '' : 's'} left${days != null ? ` · about ${days} day${days === 1 ? '' : 's'}` : ''}`}
                    </p>}

                    {editing ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          autoFocus
                          value={countEdit.text}
                          onChange={(e) => setCountEdit({ id: med.id, text: e.target.value })}
                          placeholder="For example 30"
                          className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-neutral-300 text-sm font-bold"
                        />
                        <button onClick={() => saveCount(row)} className="px-3 py-2 rounded-xl bg-[#97E432] text-neutral-950 font-black text-xs cursor-pointer">Save</button>
                        <button onClick={() => setCountEdit(null)} className="px-3 py-2 rounded-xl bg-neutral-100 text-neutral-700 font-bold text-xs cursor-pointer">Cancel</button>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        {red && (
                          <button
                            disabled={refillLoading || med.refillRequested}
                            onClick={() => handleOrderRefill(med.id)}
                            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-xs active:scale-95 transition cursor-pointer disabled:opacity-70"
                          >
                            {med.refillRequested ? 'Requested ✓' : 'Refill'}
                          </button>
                        )}
                        {left != null && <button
                          onClick={() => setCountEdit({ id: med.id, text: String(left) })}
                          className="px-3 py-1.5 rounded-lg bg-white border border-neutral-300 text-neutral-800 font-bold text-xs active:scale-95 transition cursor-pointer"
                        >
                          Correct count
                        </button>}
                        <button
                          onClick={async () => {
                            const yes = await confirm({ title: `Do you stop taking ${tidyLabel(med.label)}?`, message: 'It will be removed from your medicines and its reminders will stop. Your history stays.', confirmLabel: 'Yes, remove it', cancelLabel: 'No, keep it', danger: true });
                            if (!yes) return;
                            try { await api.stopCareMedication(med.id); showToast(`${tidyLabel(med.label)} removed`); await fetchDashboardData(); } catch (err) { showToast(err?.message || 'Could not remove it'); }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-white border border-neutral-200 text-neutral-500 hover:text-red-600 font-semibold text-xs active:scale-95 transition cursor-pointer"
                        >
                          I do not take this
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="pt-3 border-t border-neutral-100 space-y-2">
              <button
                onClick={() => { setShowAllLowModal(false); navigateToTab?.('care'); }}
                className="w-full py-3 rounded-2xl bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black text-sm shadow-glow-lime active:scale-95 transition cursor-pointer"
              >
                Open Medicines
              </button>
              <button
                onClick={() => setShowAllLowModal(false)}
                className="w-full py-2.5 rounded-2xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-bold text-xs active:scale-95 transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Two-Way Audio Alert Modal */}
      {voiceAlertItem && (
        <VoiceAlertModal
          isOpen={Boolean(voiceAlertItem)}
          type={voiceAlertItem.type || 'medicine'}
          title={voiceAlertItem.title}
          subtitle={voiceAlertItem.subtitle}
          onTake={() => {
            if (voiceAlertItem.item?.id) {
              return handleTakeDose(voiceAlertItem.item.id, voiceAlertItem.item.title);
            }
            showToast('✓ Dose marked as taken!');
          }}
          onNotTaken={() => {
            if (voiceAlertItem.item?.id) {
              return handleSnoozeDose(voiceAlertItem.item.id, voiceAlertItem.item.title);
            }
            showToast('⏰ Marked not taken — reminder set for 15 minutes.');
          }}
          onSnooze={() => {
            if (voiceAlertItem.item?.id) {
              return handleSnoozeDose(voiceAlertItem.item.id, voiceAlertItem.item.title);
            }
            showToast('⏰ Dose snoozed for 15 minutes.');
          }}
          onSkip={async () => {
            if (voiceAlertItem.item?.id) {
              await api.skipCareDose(voiceAlertItem.item.id);
              showToast(`${voiceAlertItem.item.title || 'Dose'} skipped for today.`);
              await fetchDashboardData();
            } else {
              showToast('Dose skipped for today.');
            }
          }}
          onClose={() => setVoiceAlertItem(null)}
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
            fetchDashboardData();
          }}
        />
      )}
    </div>
  );
}
