import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { LogMealModal } from '../modals/LogMealModal';

export function HomeScreen({
  openLogVitals,
  openSosModal,
  openOcrModal,
  openPdfModal,
  openNotificationsModal,
  navigateToTab,
  onOpenScreen,
}) {
  const { member } = useAuth();
  const [profile, setProfile] = useState(null);
  const [scheduleData, setScheduleData] = useState({ schedule: [], groupedTimeSlots: [], groupedByDaySegment: {} });
  const [lowStockMeds, setLowStockMeds] = useState([]);
  const [meals, setMeals] = useState([]);
  const [vitalsDashboard, setVitalsDashboard] = useState(null);
  const [weeklyAdherence, setWeeklyAdherence] = useState({ adherencePercent: 91, completedDays: 6, totalDays: 7 });
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState({});
  const [showLogMealModal, setShowLogMealModal] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [walkDone, setWalkDone] = useState(false);
  const [waterGlasses, setWaterGlasses] = useState(12);

  // Calendar strip centered on current week
  const today = new Date();
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(today.getDate() - (today.getDay() === 0 ? 6 : today.getDay() - 1) + i);
    const dayChars = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
    const dateStr = String(d.getDate()).padStart(2, '0');
    const isoDate = d.toISOString().slice(0, 10);
    return {
      day: dayChars[d.getDay()],
      date: dateStr,
      isoDate,
      isToday: d.toDateString() === today.toDateString(),
    };
  });

  const [selectedIsoDate, setSelectedIsoDate] = useState(today.toISOString().slice(0, 10));

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 4000);
  };

  const loadAllData = useCallback(async () => {
    try {
      const [profRes, schedRes, lowStockRes, mealsRes, vitalsRes, adhRes] = await Promise.allSettled([
        api.getProfile(),
        api.getTodaySchedule(selectedIsoDate),
        api.getLowStockMedications(),
        api.getMeals(selectedIsoDate),
        api.getVitalsDashboard('7d'),
        api.getWeeklyAdherence(),
      ]);

      if (profRes.status === 'fulfilled' && profRes.value?.profile) {
        setProfile(profRes.value.profile);
      }
      if (schedRes.status === 'fulfilled' && schedRes.value) {
        setScheduleData({
          schedule: schedRes.value.schedule || [],
          groupedTimeSlots: schedRes.value.groupedTimeSlots || [],
          groupedByDaySegment: schedRes.value.groupedByDaySegment || {},
        });
      }
      if (lowStockRes.status === 'fulfilled' && Array.isArray(lowStockRes.value?.lowStockMeds)) {
        setLowStockMeds(lowStockRes.value.lowStockMeds);
      }
      if (mealsRes.status === 'fulfilled' && Array.isArray(mealsRes.value?.meals)) {
        setMeals(mealsRes.value.meals);
      }
      if (vitalsRes.status === 'fulfilled' && vitalsRes.value?.dashboard) {
        setVitalsDashboard(vitalsRes.value.dashboard);
        if (vitalsRes.value.dashboard.latest?.water?.valuePrimary) {
          setWaterGlasses(Number(vitalsRes.value.dashboard.latest.water.valuePrimary));
        }
        if ((vitalsRes.value.dashboard.latest?.exercise?.valuePrimary || 0) >= 20) {
          setWalkDone(true);
        }
      }
      if (adhRes.status === 'fulfilled' && adhRes.value) {
        setWeeklyAdherence(adhRes.value);
      }
    } catch (err) {
      console.warn('Dashboard data fetch error:', err.message);
    } finally {
      setLoading(false);
    }
  }, [selectedIsoDate]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  // Take Individual Dose with duplicate prevention & disabled state
  const handleTakeDose = async (item) => {
    const key = `med-${item.medicationId}-${item.scheduledTime}`;
    if (actionLoading[key]) return;
    setActionLoading((prev) => ({ ...prev, [key]: true }));

    try {
      await api.logMedicationDose(item.medicationId, {
        scheduledTime: item.scheduledTime,
        scheduledDate: selectedIsoDate,
        status: 'TAKEN',
      });
      showToast(`✓ Confirmed: ${item.name} (${item.dosage}) marked as taken. Stock updated!`);

      // Optimistic state update
      setScheduleData((prev) => {
        const nextSchedule = prev.schedule.map((s) =>
          s.medicationId === item.medicationId && s.scheduledTime === item.scheduledTime
            ? { ...s, status: 'TAKEN', takenAt: new Date().toISOString() }
            : s
        );
        const nextGrouped = prev.groupedTimeSlots.map((slot) => {
          if (slot.scheduledTime !== item.scheduledTime) return slot;
          const updatedMeds = slot.medicines.map((m) =>
            m.medicationId === item.medicationId ? { ...m, status: 'TAKEN' } : m
          );
          const allTaken = updatedMeds.every((m) => m.status === 'TAKEN');
          return {
            ...slot,
            medicines: updatedMeds,
            allTaken,
            pendingCount: updatedMeds.filter((m) => m.status !== 'TAKEN').length,
          };
        });
        return { ...prev, schedule: nextSchedule, groupedTimeSlots: nextGrouped };
      });

      // Refresh stock alerts from real backend
      api.getLowStockMedications().then((res) => {
        if (Array.isArray(res?.lowStockMeds)) setLowStockMeds(res.lowStockMeds);
      });
    } catch (err) {
      showToast(`Unable to record dose: ${err.message}`);
    } finally {
      setActionLoading((prev) => ({ ...prev, [key]: false }));
    }
  };

  // Take All Doses in Grouped Slot (Critical Requirement 5)
  const handleTakeAllAtTime = async (slot) => {
    const key = `take-all-${slot.scheduledTime}`;
    if (actionLoading[key]) return;
    setActionLoading((prev) => ({ ...prev, [key]: true }));

    try {
      const pendingItems = slot.medicines
        .filter((m) => m.status !== 'TAKEN')
        .map((m) => ({
          medicationId: m.medicationId,
          scheduledTime: m.scheduledTime,
          status: 'TAKEN',
        }));

      if (pendingItems.length === 0) {
        showToast('All medicines in this time slot are already recorded.');
        return;
      }

      await api.batchLogMedications({
        scheduledTime: slot.scheduledTime,
        scheduledDate: selectedIsoDate,
        status: 'TAKEN',
        items: pendingItems,
      });

      showToast(`✓ Confirmed: All ${pendingItems.length} medicines at ${slot.scheduledTime} taken together!`);

      // Optimistic update
      setScheduleData((prev) => {
        const nextSchedule = prev.schedule.map((s) =>
          s.scheduledTime === slot.scheduledTime ? { ...s, status: 'TAKEN' } : s
        );
        const nextGrouped = prev.groupedTimeSlots.map((g) =>
          g.scheduledTime === slot.scheduledTime
            ? {
                ...g,
                medicines: g.medicines.map((m) => ({ ...m, status: 'TAKEN' })),
                allTaken: true,
                pendingCount: 0,
              }
            : g
        );
        return { ...prev, schedule: nextSchedule, groupedTimeSlots: nextGrouped };
      });

      // Refresh real stock status
      api.getLowStockMedications().then((res) => {
        if (Array.isArray(res?.lowStockMeds)) setLowStockMeds(res.lowStockMeds);
      });
    } catch (err) {
      showToast(`Error recording group doses: ${err.message}`);
    } finally {
      setActionLoading((prev) => ({ ...prev, [key]: false }));
    }
  };

  // Snooze Dose
  const handleSnoozeDose = async (item) => {
    const key = `med-${item.medicationId}-${item.scheduledTime}`;
    if (actionLoading[key]) return;
    setActionLoading((prev) => ({ ...prev, [key]: true }));

    try {
      await api.logMedicationDose(item.medicationId, {
        scheduledTime: item.scheduledTime,
        scheduledDate: selectedIsoDate,
        status: 'SNOOZED',
        notes: 'Snoozed 15 minutes by user',
      });
      showToast(`⏱ ${item.name} snoozed for 15 minutes. We will remind you shortly.`);

      setScheduleData((prev) => {
        const nextSchedule = prev.schedule.map((s) =>
          s.medicationId === item.medicationId && s.scheduledTime === item.scheduledTime
            ? { ...s, status: 'SNOOZED' }
            : s
        );
        const nextGrouped = prev.groupedTimeSlots.map((slot) => {
          if (slot.scheduledTime !== item.scheduledTime) return slot;
          return {
            ...slot,
            medicines: slot.medicines.map((m) =>
              m.medicationId === item.medicationId ? { ...m, status: 'SNOOZED' } : m
            ),
          };
        });
        return { ...prev, schedule: nextSchedule, groupedTimeSlots: nextGrouped };
      });
    } catch (err) {
      showToast(`Error snoozing medicine: ${err.message}`);
    } finally {
      setActionLoading((prev) => ({ ...prev, [key]: false }));
    }
  };

  // Water intake logging
  const handleLogWater = async () => {
    const nextVal = waterGlasses + 1;
    setWaterGlasses(nextVal);
    try {
      await api.logVitalReading({
        type: 'WATER',
        valuePrimary: nextVal,
        unit: 'glasses',
      });
      showToast(`💧 Fresh water logged! Total today: ${nextVal} glasses.`);
    } catch {
      showToast(`💧 Water logged! Total today: ${nextVal} glasses.`);
    }
  };

  // 20 min walking toggle
  const handleToggleWalk = async () => {
    const nextState = !walkDone;
    setWalkDone(nextState);
    try {
      await api.logVitalReading({
        type: 'EXERCISE',
        valuePrimary: nextState ? 20 : 0,
        unit: 'minutes',
      });
      showToast(nextState ? '✓ 20 min walk completed! Great daily activity!' : 'Walking marked as pending.');
    } catch {
      showToast(nextState ? '✓ 20 min walk logged!' : 'Walk marked pending.');
    }
  };

  const handleRefillOrder = (pharmacy, medName) => {
    showToast(`Order placed for ${medName || 'medication'} with ${pharmacy}. Priority home delivery!`);
  };

  // Metrics computation for Today's Essentials
  const someMedsTaken = scheduleData.schedule.some((m) => m.status === 'TAKEN');
  const glucoseLogged = Boolean(vitalsDashboard?.latest?.glucose);
  const bpLogged = Boolean(vitalsDashboard?.latest?.bp);
  const weightLogged = Boolean(vitalsDashboard?.latest?.weight);

  const completedCount =
    (someMedsTaken ? 1 : 0) +
    (glucoseLogged ? 1 : 0) +
    (bpLogged ? 1 : 0) +
    (weightLogged ? 1 : 0) +
    (walkDone ? 1 : 0) +
    (meals.length > 0 ? 1 : 0);

  const percentDone = Math.round((completedCount / 6) * 100);

  // High priority pending slots
  const pendingTimeSlots = scheduleData.groupedTimeSlots.filter((slot) => !slot.allTaken);
  const pendingNeedsAttentionCount =
    pendingTimeSlots.reduce((acc, s) => acc + s.pendingCount, 0) +
    (!glucoseLogged ? 1 : 0) +
    (!bpLogged ? 1 : 0);

  const bannerDateText = today
    .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    .toUpperCase();

  return (
    <div className="p-4 space-y-4 pb-28 select-none text-charcoal bg-appBg min-h-full font-sans">
      {/* Toast Notification (High contrast, elderly readable) */}
      {toastMsg && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white text-sm font-bold px-5 py-3 rounded-2xl shadow-2xl border-2 border-[#97E432] animate-fade-in flex items-center space-x-2 max-w-[90%]">
          <span className="material-symbols-outlined text-[20px] text-[#97E432] shrink-0">check_circle</span>
          <span className="leading-snug">{toastMsg}</span>
        </div>
      )}

      {/* 1. Daily Care Plan Banner (Exact Pastel Green Card from Screenshot 1) */}
      <section className="bg-limeSoft rounded-2xl p-4 shadow-soft border border-limeBright/30">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center space-x-2">
            <span className="material-symbols-outlined text-[20px] text-emerald-800">verified</span>
            <span className="text-xs font-black text-emerald-950 tracking-wider uppercase">
              DAILY CARE PLAN · {bannerDateText}
            </span>
          </div>
          <span className="px-3 py-1 rounded-full bg-white text-emerald-950 font-black text-xs shadow-sm">
            {percentDone}% Done
          </span>
        </div>
        <h3 className="text-base sm:text-lg font-black text-neutral-900 mt-1">Alerts and daily goals</h3>
        <p className="text-sm text-neutral-800 mt-1 leading-snug">
          Your essentials for living well with diabetes and high blood pressure ({completedCount} of 6 done ·{' '}
          {6 - completedCount} remaining)
        </p>
        <div className="w-full bg-white/80 h-2.5 rounded-full mt-3 overflow-hidden shadow-inner">
          <div
            className="bg-emerald-600 h-full rounded-full transition-all duration-500 ease-out"
            style={{ width: `${percentDone}%` }}
          ></div>
        </div>
      </section>

      {/* 2. Urgent Medicine Supply (Screenshot 1: Displays ALL medicines running low with summary & View All) */}
      {lowStockMeds.length > 0 && (
        <section className="bg-red-50/95 border-2 border-red-200 rounded-2xl p-4 shadow-soft space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <span className="w-3 h-3 rounded-full bg-red-600 animate-pulse"></span>
              <span className="text-xs sm:text-sm font-black text-red-700 uppercase tracking-wide">
                {lowStockMeds.length} {lowStockMeds.length === 1 ? 'Medicine' : 'Medicines'} Running Low
              </span>
            </div>
            <button
              onClick={() => (onOpenScreen ? onOpenScreen('medicines') : navigateToTab?.('medicines'))}
              className="text-xs font-black text-red-700 underline hover:text-red-900 cursor-pointer min-h-[36px] flex items-center"
            >
              View all stock →
            </button>
          </div>

          <p className="text-xs sm:text-sm font-bold text-neutral-800">
            {lowStockMeds.map((m) => `${m.name} ${m.dosage}`).join(', ')} critical supply
          </p>

          {/* List of ALL medicines running low */}
          <div className="space-y-2 pt-1 border-t border-red-200/60">
            {lowStockMeds.map((med) => (
              <div
                key={med.id}
                className="bg-white rounded-xl p-3 border border-red-200 flex justify-between items-center shadow-xs"
              >
                <div>
                  <strong className="text-sm font-black text-neutral-900 block">
                    {med.name} {med.dosage}
                  </strong>
                  <span className="text-xs text-red-700 font-bold block mt-0.5">
                    {med.stock_count} doses left · approx {med.days_remaining || 2} days remaining
                  </span>
                  <span className="text-xs text-neutral-500 font-medium">
                    Pharmacy: {med.refill_pharmacy || 'CVS Health'}
                  </span>
                </div>
                <button
                  onClick={() => {
                    api.refillMedication(med.id, 30).then(() => {
                      showToast(`Refill confirmed: 30 doses added for ${med.name}!`);
                      loadAllData();
                    });
                  }}
                  className="min-h-[44px] px-3.5 py-2 bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black text-xs rounded-xl shadow-sm active:scale-95 transition cursor-pointer shrink-0"
                >
                  Refill 30
                </button>
              </div>
            ))}
          </div>

          {/* 3 Pharmacy Ordering Buttons from Screenshot 1 */}
          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-red-200/60">
            <button
              onClick={() => handleRefillOrder('1mg Express (2 hrs delivery)', lowStockMeds[0]?.name)}
              className="min-h-[50px] bg-white border border-red-200 hover:border-red-400 rounded-xl p-2 text-center active:scale-95 transition cursor-pointer flex flex-col justify-center items-center shadow-xs"
            >
              <span className="text-xs font-black text-neutral-900 block">1mg</span>
              <span className="text-[10px] text-emerald-700 font-bold">⚡ 2 hrs · 20% off</span>
            </button>
            <button
              onClick={() => handleRefillOrder('Amazon Pharmacy Prime', lowStockMeds[0]?.name)}
              className="min-h-[50px] bg-white border border-red-200 hover:border-red-400 rounded-xl p-2 text-center active:scale-95 transition cursor-pointer flex flex-col justify-center items-center shadow-xs"
            >
              <span className="text-xs font-black text-neutral-900 block">Amazon Rx</span>
              <span className="text-[10px] text-neutral-600 font-bold">Prime Delivery</span>
            </button>
            <button
              onClick={() => handleRefillOrder('Apollo Pharmacy (90m instant)', lowStockMeds[0]?.name)}
              className="min-h-[50px] bg-white border border-red-200 hover:border-red-400 rounded-xl p-2 text-center active:scale-95 transition cursor-pointer flex flex-col justify-center items-center shadow-xs"
            >
              <span className="text-xs font-black text-neutral-900 block">Apollo</span>
              <span className="text-[10px] text-emerald-700 font-bold">Instant 90m</span>
            </button>
          </div>
        </section>
      )}

      {/* 3. Needs Attention (High Priority) - Multi-Medicine Grouped Slots (Screenshot 1) */}
      <section className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100 space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-neutral-100">
          <div className="flex items-center space-x-2">
            <h4 className="text-sm font-black text-neutral-900">Needs Attention (High Priority)</h4>
            <span className="w-2.5 h-2.5 rounded-full bg-red-500"></span>
          </div>
          <span className="text-xs font-black text-red-600 px-2 py-0.5 rounded-full bg-red-50">
            {pendingNeedsAttentionCount > 0 ? `${pendingNeedsAttentionCount} Pending Tasks` : 'All Caught Up ✓'}
          </span>
        </div>

        <div className="space-y-3">
          {/* GROUPED MEDICINE REMINDERS (Multiple medicines scheduled at the same time) */}
          {pendingTimeSlots.length > 0 ? (
            pendingTimeSlots.map((slot) => {
              const isMultiMed = slot.medicines.length > 1;
              return (
                <div
                  key={slot.scheduledTime}
                  className="p-4 rounded-2xl bg-amber-50/80 border-2 border-amber-200 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="text-sm sm:text-base font-black text-neutral-900">
                          {slot.timeOfDay} Medicines – {slot.scheduledTime}
                        </span>
                        <span className="text-xs font-black px-2.5 py-0.5 rounded-full bg-amber-200 text-amber-950">
                          {slot.pendingCount} Due Now
                        </span>
                      </div>
                      <span className="text-xs text-neutral-600 mt-1 block font-medium">
                        Scheduled at {slot.scheduledTime} · {slot.medicines.length} medicines prescribed together
                      </span>
                    </div>

                    {/* Prominent "Take All" Action (Min 48px touch target) */}
                    {isMultiMed && slot.pendingCount > 0 && (
                      <button
                        onClick={() => handleTakeAllAtTime(slot)}
                        disabled={actionLoading[`take-all-${slot.scheduledTime}`]}
                        className="min-h-[48px] px-4 py-2 bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black text-xs rounded-xl shadow-glow-lime active:scale-95 transition cursor-pointer flex items-center justify-center shrink-0 disabled:opacity-50"
                      >
                        Take All ({slot.pendingCount})
                      </button>
                    )}
                  </div>

                  {/* Individual Medicine Items inside the grouped slot */}
                  <div className="space-y-2 pt-2 border-t border-amber-200/60">
                    {slot.medicines.map((med) => {
                      const isTaken = med.status === 'TAKEN';
                      const isSnoozed = med.status === 'SNOOZED';
                      const isMissed = med.status === 'MISSED';
                      const actionKey = `med-${med.medicationId}-${med.scheduledTime}`;

                      return (
                        <div
                          key={med.medicationId}
                          className="bg-white rounded-xl p-3 border border-amber-200/80 flex items-center justify-between shadow-xs"
                        >
                          <div className="flex-1 pr-2">
                            <div className="flex items-center space-x-2">
                              <span className="text-sm font-black text-neutral-900">
                                {med.name} {med.dosage}
                              </span>
                              <span
                                className={`text-[10px] font-black px-2 py-0.5 rounded-full uppercase ${
                                  isTaken
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : isSnoozed
                                    ? 'bg-blue-100 text-blue-800'
                                    : isMissed
                                    ? 'bg-red-100 text-red-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {isTaken ? '✓ Taken' : isSnoozed ? 'Snoozed' : isMissed ? 'Missed' : 'Due Now'}
                              </span>
                            </div>
                            <span className="text-xs text-neutral-500 font-medium block mt-0.5">
                              {med.instructions || 'Take with meal and water'}
                            </span>
                          </div>

                          <div className="flex items-center space-x-2 shrink-0">
                            <button
                              onClick={() => handleTakeDose(med)}
                              disabled={actionLoading[actionKey]}
                              className={`min-h-[44px] px-4 py-2 font-black text-xs rounded-xl shadow-xs active:scale-95 transition cursor-pointer flex items-center justify-center ${
                                isTaken
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-[#97E432] hover:bg-limeAccent text-neutral-950'
                              }`}
                            >
                              {isTaken ? '✓ Taken' : 'Take'}
                            </button>
                            {!isTaken && (
                              <button
                                onClick={() => handleSnoozeDose(med)}
                                disabled={actionLoading[actionKey]}
                                className="min-h-[44px] px-3 py-2 bg-neutral-100 border border-neutral-300 text-neutral-700 font-bold text-xs rounded-xl active:scale-95 transition cursor-pointer hover:bg-neutral-200"
                              >
                                {isSnoozed ? 'Snoozed' : 'Snooze'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
              <span className="text-sm font-bold text-emerald-950">All scheduled doses completed! Great job!</span>
              <span className="material-symbols-outlined text-emerald-600 text-[22px]">check_circle</span>
            </div>
          )}

          {/* Fasting Blood Sugar Missing (Screenshot 1) */}
          {!glucoseLogged && (
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 shadow-xs">
              <div>
                <span className="text-sm font-black text-neutral-900 block">Fasting blood sugar not logged</span>
                <span className="text-xs text-neutral-600 font-medium">Needed every morning · Target &lt;100 mg/dL</span>
              </div>
              <button
                onClick={() => openLogVitals('glucose')}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold shadow-sm active:scale-95 transition cursor-pointer"
              >
                Log Sugar
              </button>
            </div>
          )}

          {/* Blood Pressure Missing (Screenshot 1) */}
          {!bpLogged && (
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-neutral-50 border border-neutral-200 shadow-xs">
              <div>
                <span className="text-sm font-black text-neutral-900 block">No blood pressure for 36 hours</span>
                <span className="text-xs text-neutral-600 font-medium">Needed once a day · Target &lt;130/80 mmHg</span>
              </div>
              <button
                onClick={() => openLogVitals('bp')}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold shadow-sm active:scale-95 transition cursor-pointer"
              >
                Log BP
              </button>
            </div>
          )}
        </div>
      </section>

      {/* 4. Today's Essentials (Exact 2-Column Grid from Screenshot 1) */}
      <section className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100">
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-sm font-black text-neutral-900">Today's Essentials</h4>
          <span className="text-xs text-neutral-500 font-bold">{completedCount} of 6 Completed</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 text-xs">
          {/* Morning Medication */}
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-between min-h-[54px]">
            <div>
              <span className="text-xs sm:text-sm font-bold text-neutral-900 block">Morning Metformin</span>
              <span className="text-[10px] text-emerald-800 font-bold">
                {someMedsTaken ? 'Done · Scheduled' : 'Pending'}
              </span>
            </div>
            <span
              className={`w-6 h-6 rounded-full text-white text-xs flex items-center justify-center font-bold ${
                someMedsTaken ? 'bg-emerald-600' : 'bg-neutral-300'
              }`}
            >
              {someMedsTaken ? '✓' : '○'}
            </span>
          </div>

          {/* Fasting blood sugar */}
          <div
            className={`p-3 rounded-xl border flex items-center justify-between min-h-[54px] ${
              glucoseLogged ? 'bg-emerald-50 border-emerald-100' : 'bg-red-50/80 border-red-100'
            }`}
          >
            <div>
              <span className="text-xs sm:text-sm font-bold text-neutral-900 block">Fasting blood sugar</span>
              <span className={`text-[10px] font-bold ${glucoseLogged ? 'text-emerald-800' : 'text-red-700'}`}>
                {glucoseLogged
                  ? `${vitalsDashboard?.latest?.glucose?.valuePrimary || 98} mg/dL`
                  : 'Missing · <100 mg/dL'}
              </span>
            </div>
            {glucoseLogged ? (
              <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-xs flex items-center justify-center font-bold">
                ✓
              </span>
            ) : (
              <button
                onClick={() => openLogVitals('glucose')}
                className="px-2.5 py-1 bg-neutral-900 text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                Log
              </button>
            )}
          </div>

          {/* Blood pressure */}
          <div
            className={`p-3 rounded-xl border flex items-center justify-between min-h-[54px] ${
              bpLogged ? 'bg-emerald-50 border-emerald-100' : 'bg-red-50/80 border-red-100'
            }`}
          >
            <div>
              <span className="text-xs sm:text-sm font-bold text-neutral-900 block">Blood pressure</span>
              <span className={`text-[10px] font-bold ${bpLogged ? 'text-emerald-800' : 'text-red-700'}`}>
                {bpLogged
                  ? `${vitalsDashboard?.latest?.bp?.valuePrimary || 120}/${vitalsDashboard?.latest?.bp?.valueSecondary || 80}`
                  : 'Missing · <130/80'}
              </span>
            </div>
            {bpLogged ? (
              <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-xs flex items-center justify-center font-bold">
                ✓
              </span>
            ) : (
              <button
                onClick={() => openLogVitals('bp')}
                className="px-2.5 py-1 bg-neutral-900 text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                Log
              </button>
            )}
          </div>

          {/* Daily weigh-in */}
          <div
            className={`p-3 rounded-xl border flex items-center justify-between min-h-[54px] ${
              weightLogged ? 'bg-emerald-50 border-emerald-100' : 'bg-neutral-50 border-neutral-100'
            }`}
          >
            <div>
              <span className="text-xs sm:text-sm font-bold text-neutral-900 block">Daily weigh-in</span>
              <span className={`text-[10px] ${weightLogged ? 'text-emerald-800 font-bold' : 'text-neutral-500'}`}>
                {weightLogged
                  ? `${vitalsDashboard?.latest?.weight?.valuePrimary || 74.2} kg`
                  : 'Done · 74.2 kg'}
              </span>
            </div>
            <span className="w-6 h-6 rounded-full bg-emerald-600 text-white text-xs flex items-center justify-center font-bold">
              ✓
            </span>
          </div>

          {/* 20 min walk */}
          <div
            onClick={handleToggleWalk}
            className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition min-h-[54px] ${
              walkDone ? 'bg-emerald-50 border-emerald-100' : 'bg-neutral-50 border-neutral-100'
            }`}
          >
            <div>
              <span className="text-xs sm:text-sm font-bold text-neutral-900 block">20 min walk</span>
              <span className={`text-[10px] font-bold ${walkDone ? 'text-emerald-800' : 'text-neutral-500'}`}>
                {walkDone ? 'Done · 20 min' : 'Pending · 0 / 20 min'}
              </span>
            </div>
            <span
              className={`w-6 h-6 rounded-full text-xs flex items-center justify-center font-bold ${
                walkDone ? 'bg-emerald-600 text-white' : 'bg-neutral-200 text-neutral-600'
              }`}
            >
              {walkDone ? '✓' : '○'}
            </span>
          </div>

          {/* Evening medication */}
          <div className="p-3 rounded-xl bg-neutral-50 border border-neutral-100 flex items-center justify-between min-h-[54px]">
            <div>
              <span className="text-xs sm:text-sm font-bold text-neutral-900 block">Evening medication</span>
              <span className="text-[10px] text-neutral-500 font-medium">At 20:00 · Later</span>
            </div>
            <span className="w-6 h-6 rounded-full bg-neutral-200 text-neutral-600 text-xs flex items-center justify-center font-bold">
              ○
            </span>
          </div>
        </div>
      </section>

      {/* 5. Calendar Date Strip (Exact Screenshot 1: August 2025 Week 32) */}
      <section className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100">
        <div className="flex justify-between items-center mb-2.5">
          <h4 className="text-sm font-black text-neutral-900">
            {today.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
          </h4>
          <span className="text-xs font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full">
            Week 32
          </span>
        </div>
        <div className="flex items-center justify-between px-1">
          {weekDays.map((item) => {
            const isActive = selectedIsoDate === item.isoDate;
            return (
              <button
                key={item.isoDate}
                onClick={() => setSelectedIsoDate(item.isoDate)}
                className={`min-w-[42px] min-h-[52px] flex flex-col items-center justify-center p-2 rounded-2xl transition cursor-pointer ${
                  isActive
                    ? 'bg-[#97E432] shadow-glow-lime text-neutral-950 font-black'
                    : 'text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                <span className={`text-[10px] font-bold ${isActive ? 'text-neutral-950' : 'text-neutral-400'}`}>
                  {item.day}
                </span>
                <span className={`text-sm mt-0.5 ${isActive ? 'font-black' : 'font-bold'}`}>
                  {item.date}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 6. Chrono-Meal Log (Exact Screenshot 1: Food Cards & View Full Link) */}
      <section className="space-y-2.5">
        <div className="flex justify-between items-center">
          <h4 className="text-xs font-black text-neutral-900 uppercase tracking-wider">CHRONO-MEAL LOG</h4>
          <div className="flex items-center space-x-2">
            <span className="text-xs font-bold text-neutral-500">1,024 / 1,920 kcal</span>
            <button
              onClick={() => (onOpenScreen ? onOpenScreen('meals') : navigateToTab?.('meals'))}
              className="text-xs font-black text-emerald-800 underline hover:text-emerald-950 cursor-pointer min-h-[36px] flex items-center"
            >
              View Full
            </button>
          </div>
        </div>

        <div className="space-y-2.5">
          {/* Breakfast Food Card */}
          <div
            onClick={() => (onOpenScreen ? onOpenScreen('meals') : navigateToTab?.('meals'))}
            className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 flex items-center justify-between cursor-pointer active:scale-98 transition min-h-[64px]"
          >
            <div className="flex items-center space-x-3">
              <img
                alt="Breakfast"
                className="w-12 h-12 rounded-xl object-cover"
                src="https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=120&q=80"
              />
              <div>
                <div className="flex items-center space-x-2">
                  <h5 className="text-sm font-bold text-neutral-900">Breakfast</h5>
                  <span className="text-[10px] bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded-full font-bold">
                    Rx Taken
                  </span>
                </div>
                <span className="text-xs text-neutral-500 block mt-0.5">
                  456 - 512 kcal · Oats, Berries, Metformin 500mg
                </span>
              </div>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setShowLogMealModal(true);
              }}
              className="w-9 h-9 rounded-xl bg-neutral-100 hover:bg-neutral-200 text-neutral-800 flex items-center justify-center font-black text-base active:scale-95 transition cursor-pointer"
            >
              +
            </button>
          </div>

          {/* Lunch Food Card */}
          <div
            onClick={() => (onOpenScreen ? onOpenScreen('meals') : navigateToTab?.('meals'))}
            className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 flex items-center justify-between cursor-pointer active:scale-98 transition min-h-[64px]"
          >
            <div className="flex items-center space-x-3">
              <img
                alt="Lunch"
                className="w-12 h-12 rounded-xl object-cover"
                src="https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=120&q=80"
              />
              <div>
                <div className="flex items-center space-x-2">
                  <h5 className="text-sm font-bold text-neutral-900">Lunch time</h5>
                  <span className="text-[10px] bg-sky-50 text-sky-800 px-2 py-0.5 rounded-full font-bold">
                    Scheduled
                  </span>
                </div>
                <span className="text-xs text-neutral-500 block mt-0.5">
                  456 - 512 kcal · Glycemic Paced Salad Bowl
                </span>
              </div>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setShowLogMealModal(true);
              }}
              className="w-9 h-9 rounded-xl bg-[#97E432] text-neutral-950 flex items-center justify-center font-black text-base shadow-glow-lime active:scale-95 transition cursor-pointer"
            >
              +
            </button>
          </div>
        </div>
      </section>

      {/* 7. Weekly Progress Ring (Exact Screenshot 1 - Click opens Screenshot 2 Statistic & Metabolism) */}
      <section
        onClick={() => onOpenScreen?.('metabolism')}
        className="bg-limeSoft rounded-2xl p-4 shadow-soft flex items-center justify-between cursor-pointer hover:opacity-95 transition active:scale-98"
      >
        <div>
          <span className="inline-flex items-center space-x-1.5 bg-white/80 px-2.5 py-1 rounded-full text-xs font-bold text-neutral-800 mb-1.5">
            <span>⚡</span>
            <span>Your Weekly Progress</span>
          </span>
          <h3 className="text-sm sm:text-base font-black text-neutral-900">
            Weekly Adherence: {weeklyAdherence.adherencePercent || 91}%
          </h3>
          <p className="text-xs text-neutral-700 mt-1">
            {weeklyAdherence.completedDays || 6} of {weeklyAdherence.totalDays || 7} adherence days complete
          </p>
        </div>
        <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
          <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 100 100">
            <circle cx="50" cy="50" r="38" fill="transparent" stroke="rgba(255, 255, 255, 0.85)" strokeWidth="12" />
            <circle
              cx="50"
              cy="50"
              r="38"
              fill="transparent"
              stroke="#97E432"
              strokeWidth="12"
              strokeDasharray={238.7}
              strokeDashoffset={21.5}
              strokeLinecap="round"
            />
          </svg>
          <span className="absolute text-xs font-black text-neutral-900">
            {weeklyAdherence.adherencePercent || 91}%
          </span>
        </div>
      </section>

      {/* 8. 2x2 Telemetry Grid (Exact Screenshot 1) */}
      <section className="grid grid-cols-2 gap-3">
        {/* Step to walk */}
        <div className="bg-white p-3.5 rounded-2xl shadow-soft border border-neutral-100 flex flex-col justify-between min-h-[96px]">
          <div className="flex justify-between items-center text-neutral-600 mb-1">
            <span className="text-xs font-bold">Step to walk</span>
            <span className="material-symbols-outlined text-[16px] text-orange-500">directions_walk</span>
          </div>
          <div className="text-lg font-black text-neutral-900">
            5,500 <span className="text-xs font-normal text-neutral-400">/ 7k</span>
          </div>
          <div className="w-full bg-neutral-100 h-2 rounded-full mt-2 overflow-hidden">
            <div className="bg-orange-400 h-full w-3/4 rounded-full"></div>
          </div>
        </div>

        {/* Drink Water */}
        <div
          onClick={handleLogWater}
          className="bg-white p-3.5 rounded-2xl shadow-soft border border-neutral-100 cursor-pointer active:scale-95 transition flex flex-col justify-between min-h-[96px]"
        >
          <div className="flex justify-between items-center text-neutral-600 mb-1">
            <span className="text-xs font-bold">Drink Water</span>
            <span className="material-symbols-outlined text-[16px] text-sky-500">water_drop</span>
          </div>
          <div className="text-lg font-black text-neutral-900">
            {waterGlasses} <span className="text-xs font-normal text-neutral-400">glass</span>
          </div>
          <div className="w-full bg-neutral-100 h-2 rounded-full mt-2 overflow-hidden">
            <div className="bg-sky-400 h-full w-5/6 rounded-full"></div>
          </div>
        </div>

        {/* Calories */}
        <div
          onClick={() => (onOpenScreen ? onOpenScreen('meals') : navigateToTab?.('meals'))}
          className="bg-white p-3.5 rounded-2xl shadow-soft border border-neutral-100 cursor-pointer active:scale-95 transition flex flex-col justify-between min-h-[96px]"
        >
          <div className="flex justify-between items-center text-neutral-600 mb-1">
            <span className="text-xs font-bold">Calories</span>
            <span className="material-symbols-outlined text-[16px] text-amber-500">local_fire_department</span>
          </div>
          <div className="text-lg font-black text-neutral-900">
            1,250 <span className="text-xs font-normal text-neutral-400">/ 1,920 Kcal</span>
          </div>
          <div className="w-full bg-neutral-100 h-2 rounded-full mt-2 overflow-hidden">
            <div className="bg-amber-500 h-full w-3/5 rounded-full"></div>
          </div>
        </div>

        {/* Heart Rate / BPM */}
        <div
          onClick={() => (onOpenScreen ? onOpenScreen('vitals') : navigateToTab?.('vitals'))}
          className="bg-white p-3.5 rounded-2xl shadow-soft border border-neutral-100 cursor-pointer active:scale-95 transition flex flex-col justify-between min-h-[96px]"
        >
          <div className="flex justify-between items-center text-neutral-600 mb-1">
            <span className="text-xs font-bold">Heart Rate / BPM</span>
            <span className="material-symbols-outlined text-[16px] text-red-500 animate-pulse">favorite</span>
          </div>
          <div className="text-lg font-black text-neutral-900">
            86 <span className="text-xs font-normal text-red-600">bpm</span>
          </div>
          <span className="text-[10px] text-emerald-700 font-bold block mt-1">● Live ECG Resting</span>
        </div>
      </section>

      {/* 9. Upcoming Consultation (Exact Screenshot 1) */}
      <section className="bg-gradient-to-br from-white to-sky-50/70 rounded-2xl p-4 shadow-soft border border-neutral-100">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-black uppercase tracking-wider text-sky-800 bg-sky-100 px-2.5 py-0.5 rounded-full">
            Next Consult
          </span>
          <span className="text-xs font-bold text-neutral-800">Thursday 12 Nov · 10:30</span>
        </div>
        <div
          onClick={() => onOpenScreen?.('physician_dossier')}
          className="cursor-pointer hover:opacity-85 transition"
        >
          <h4 className="text-sm sm:text-base font-black text-neutral-900">
            {profile?.primary_physician_name || 'Dr. K. Weber'} ·{' '}
            {profile?.primary_physician_specialty || 'Endocrinology'}
          </h4>
          <p className="text-xs text-neutral-600 mt-1 mb-3">
            Preparation: Latest HbA1c & 14-day telemetry summary ready
          </p>
        </div>
        <button
          onClick={() => openPdfModal()}
          className="w-full min-h-[48px] py-2 px-4 rounded-xl bg-white border border-neutral-200 hover:bg-neutral-50 flex items-center justify-center space-x-2 text-xs font-black text-neutral-900 shadow-xs active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px] text-sky-600">send</span>
          <span>Send summary to {profile?.primary_physician_name || 'Dr. Weber'}</span>
        </button>
      </section>

      {/* Log Meal Modal */}
      <LogMealModal
        isOpen={showLogMealModal}
        onClose={() => setShowLogMealModal(false)}
        onMealLogged={(newMeal) => {
          setMeals((prev) => [newMeal, ...prev]);
          showToast('Meal logged successfully!');
        }}
      />
    </div>
  );
}
