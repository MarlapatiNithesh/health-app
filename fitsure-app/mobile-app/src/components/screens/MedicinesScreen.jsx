import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../services/api';

export function MedicinesScreen({ openAddMedModal, onOpenScreen }) {
  const [scheduleData, setScheduleData] = useState({
    schedule: [],
    groupedTimeSlots: [],
    groupedByDaySegment: { Morning: [], Afternoon: [], Evening: [], Bedtime: [] },
  });
  const [medications, setMedications] = useState([]);
  const [lowStockMeds, setLowStockMeds] = useState([]);
  const [history, setHistory] = useState([]);
  
  // 4 Primary Sections: 'TODAY', 'ALL_MEDS', 'RUNNING_LOW', 'HISTORY'
  const [activeSection, setActiveSection] = useState('TODAY');
  
  // Selected medicine for detailed inspection modal
  const [selectedMedicine, setSelectedMedicine] = useState(null);
  
  const [toastMsg, setToastMsg] = useState('');
  const [actionLoading, setActionLoading] = useState({});
  const [loading, setLoading] = useState(true);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 4000);
  };

  const loadData = useCallback(async () => {
    try {
      const [schedRes, medsRes, lowStockRes, histRes] = await Promise.allSettled([
        api.getTodaySchedule(),
        api.getMedications(),
        api.getLowStockMedications(),
        api.getMedicationHistory(14),
      ]);

      if (schedRes.status === 'fulfilled' && schedRes.value) {
        setScheduleData({
          schedule: schedRes.value.schedule || [],
          groupedTimeSlots: schedRes.value.groupedTimeSlots || [],
          groupedByDaySegment: schedRes.value.groupedByDaySegment || { Morning: [], Afternoon: [], Evening: [], Bedtime: [] },
        });
      }
      if (medsRes.status === 'fulfilled' && Array.isArray(medsRes.value?.medications)) {
        setMedications(medsRes.value.medications);
      }
      if (lowStockRes.status === 'fulfilled' && Array.isArray(lowStockRes.value?.lowStockMeds)) {
        setLowStockMeds(lowStockRes.value.lowStockMeds);
      }
      if (histRes.status === 'fulfilled' && Array.isArray(histRes.value?.history)) {
        setHistory(histRes.value.history);
      }
    } catch (err) {
      console.warn('MedicinesScreen load error:', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Take single dose with duplicate prevention
  const handleTakeDose = async (dose) => {
    const key = `dose-${dose.medicationId}-${dose.scheduledTime}`;
    if (actionLoading[key]) return;
    setActionLoading((prev) => ({ ...prev, [key]: true }));

    try {
      await api.logMedicationDose(dose.medicationId, {
        scheduledTime: dose.scheduledTime,
        status: 'TAKEN',
      });
      showToast(`✓ Confirmed: ${dose.name} (${dose.dosage}) taken. Stock updated!`);
      loadData();
      if (selectedMedicine && selectedMedicine.id === dose.medicationId) {
        setSelectedMedicine((prev) => prev ? { ...prev, stock_count: Math.max(0, prev.stock_count - 1) } : null);
      }
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      setActionLoading((prev) => ({ ...prev, [key]: false }));
    }
  };

  // Take all in slot (Group Confirmation)
  const handleTakeAllInSlot = async (slot) => {
    const key = `slot-${slot.scheduledTime}`;
    if (actionLoading[key]) return;
    setActionLoading((prev) => ({ ...prev, [key]: true }));

    try {
      const items = slot.medicines
        .filter((m) => m.status !== 'TAKEN')
        .map((m) => ({
          medicationId: m.medicationId,
          scheduledTime: m.scheduledTime,
          status: 'TAKEN',
        }));

      if (items.length === 0) {
        showToast('All medicines in this time slot are already recorded.');
        return;
      }

      await api.batchLogMedications({
        scheduledTime: slot.scheduledTime,
        status: 'TAKEN',
        items,
      });

      showToast(`✓ Confirmed: All ${items.length} medicines at ${slot.scheduledTime} taken together!`);
      loadData();
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      setActionLoading((prev) => ({ ...prev, [key]: false }));
    }
  };

  // Snooze
  const handleSnooze = async (dose) => {
    const key = `dose-${dose.medicationId}-${dose.scheduledTime}`;
    if (actionLoading[key]) return;
    setActionLoading((prev) => ({ ...prev, [key]: true }));

    try {
      await api.logMedicationDose(dose.medicationId, {
        scheduledTime: dose.scheduledTime,
        status: 'SNOOZED',
        notes: 'Snoozed 15 mins by user',
      });
      showToast(`⏱ ${dose.name} snoozed for 15 minutes.`);
      loadData();
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      setActionLoading((prev) => ({ ...prev, [key]: false }));
    }
  };

  // Refill
  const handleRefill = async (med) => {
    try {
      const res = await api.refillMedication(med.id, 30);
      showToast(`✓ ${res?.message || `Refilled 30 doses of ${med.name}`}`);
      loadData();
      if (selectedMedicine && selectedMedicine.id === med.id) {
        setSelectedMedicine((prev) => prev ? { ...prev, stock_count: (prev.stock_count || 0) + 30 } : null);
      }
    } catch (err) {
      showToast(`Refill error: ${err.message}`);
    }
  };

  const sections = [
    { id: 'TODAY', label: "Today's Schedule", icon: 'schedule' },
    { id: 'ALL_MEDS', label: 'All Medicines', icon: 'format_list_bulleted' },
    { id: 'RUNNING_LOW', label: `Running Low (${lowStockMeds.length})`, icon: 'warning' },
    { id: 'HISTORY', label: 'Medicine History', icon: 'history' },
  ];

  return (
    <div className="p-4 space-y-4 pb-28 select-none text-charcoal bg-appBg min-h-full font-sans">
      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white text-sm font-bold px-5 py-3 rounded-2xl shadow-2xl border-2 border-[#97E432] animate-fade-in flex items-center space-x-2 max-w-[90%]">
          <span className="material-symbols-outlined text-[20px] text-[#97E432] shrink-0">check_circle</span>
          <span className="leading-snug">{toastMsg}</span>
        </div>
      )}

      {/* Screen Header */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-neutral-900 tracking-tight">Prescribed Medicines</h2>
          <p className="text-xs sm:text-sm text-neutral-600 font-medium">Daily Schedule, Stock & Auto-Refills</p>
        </div>
        <button
          onClick={openAddMedModal}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center space-x-1.5 shadow-md active:scale-95 transition cursor-pointer shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]">add</span>
          <span>+ Add Med</span>
        </button>
      </div>

      {/* 4 Separate Sections Navigation Tabs (Requirement 6) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {sections.map((sec) => {
          const isActive = activeSection === sec.id;
          return (
            <button
              key={sec.id}
              onClick={() => setActiveSection(sec.id)}
              className={`min-h-[48px] px-3 py-2.5 rounded-2xl text-xs font-black transition cursor-pointer flex flex-col items-center justify-center text-center shadow-xs ${
                isActive
                  ? 'bg-neutral-900 text-white shadow-md'
                  : 'bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              <span className={`material-symbols-outlined text-[20px] mb-0.5 ${isActive ? 'text-[#97E432]' : 'text-neutral-500'}`}>
                {sec.icon}
              </span>
              <span>{sec.label}</span>
            </button>
          );
        })}
      </div>

      {/* ─────────────────────────────────────────────────────────────
          SECTION 1: TODAY'S SCHEDULE (Grouped by time slot & day segment)
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'TODAY' && (
        <div className="space-y-4">
          {scheduleData.groupedTimeSlots.length === 0 ? (
            <div className="bg-white rounded-3xl p-8 text-center border-2 border-dashed border-neutral-300">
              <span className="material-symbols-outlined text-4xl text-neutral-400">medication</span>
              <h3 className="text-base font-bold text-neutral-900 mt-2">No medicines scheduled for today</h3>
              <p className="text-xs text-neutral-500 mt-1">Tap + Add Med above to set up your prescriptions.</p>
            </div>
          ) : (
            scheduleData.groupedTimeSlots.map((slot) => {
              const isMulti = slot.medicines.length > 1;
              return (
                <div
                  key={slot.scheduledTime}
                  className="bg-white rounded-3xl p-4 shadow-soft border border-neutral-100 space-y-3"
                >
                  {/* Slot Header */}
                  <div className="flex justify-between items-center pb-2.5 border-b border-neutral-100">
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="text-base font-black text-neutral-900">
                          {slot.timeOfDay} – {slot.scheduledTime}
                        </span>
                        <span
                          className={`text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase ${
                            slot.allTaken
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {slot.allTaken ? '✓ All Taken' : `${slot.pendingCount} Due Now`}
                        </span>
                      </div>
                      <span className="text-xs text-neutral-500 font-medium mt-0.5 block">
                        {slot.medicines.length} {slot.medicines.length === 1 ? 'medicine' : 'medicines'} prescribed together
                      </span>
                    </div>

                    {/* Group Confirmation "Take All" button */}
                    {isMulti && !slot.allTaken && (
                      <button
                        onClick={() => handleTakeAllInSlot(slot)}
                        disabled={actionLoading[`slot-${slot.scheduledTime}`]}
                        className="min-h-[44px] px-4 py-2 bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black text-xs rounded-xl shadow-glow-lime active:scale-95 transition cursor-pointer disabled:opacity-50"
                      >
                        Take All ({slot.pendingCount})
                      </button>
                    )}
                  </div>

                  {/* Medicines in Slot */}
                  <div className="space-y-2.5">
                    {slot.medicines.map((med) => {
                      const isTaken = med.status === 'TAKEN';
                      const isSnoozed = med.status === 'SNOOZED';
                      const isMissed = med.status === 'MISSED';
                      const actionKey = `dose-${med.medicationId}-${med.scheduledTime}`;

                      return (
                        <div
                          key={med.medicationId}
                          onClick={() => {
                            const fullMed = medications.find((m) => m.id === med.medicationId) || med;
                            setSelectedMedicine(fullMed);
                          }}
                          className={`p-3.5 rounded-2xl border transition cursor-pointer hover:border-emerald-300 ${
                            isTaken
                              ? 'bg-emerald-50/60 border-emerald-200/80'
                              : isSnoozed
                              ? 'bg-blue-50/60 border-blue-200/80'
                              : isMissed
                              ? 'bg-red-50/60 border-red-200/80'
                              : 'bg-neutral-50/80 border-neutral-200'
                          }`}
                        >
                          <div className="flex justify-between items-start mb-2">
                            <div>
                              <div className="flex items-center space-x-2">
                                <h4 className="text-sm sm:text-base font-black text-neutral-900">
                                  {med.name} {med.dosage}
                                </h4>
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
                              <p className="text-xs text-neutral-600 mt-0.5 font-medium">
                                {med.instructions || 'Take with food and full glass of water'}
                              </p>
                              <span className="text-[11px] text-neutral-500 block mt-1">
                                Stock: <strong>{med.stockCount} doses remaining</strong> · Tap for details
                              </span>
                            </div>
                          </div>

                          {/* Elderly Action Buttons (48dp target) */}
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="flex space-x-2 pt-2 border-t border-neutral-200/60"
                          >
                            <button
                              onClick={() => handleTakeDose(med)}
                              disabled={actionLoading[actionKey]}
                              className={`flex-1 min-h-[48px] py-2 font-black text-xs rounded-xl shadow-xs active:scale-95 transition cursor-pointer flex items-center justify-center space-x-1.5 ${
                                isTaken
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-[#97E432] hover:bg-limeAccent text-neutral-950'
                              }`}
                            >
                              <span className="material-symbols-outlined text-[18px]">
                                {isTaken ? 'check_circle' : 'medication'}
                              </span>
                              <span>{isTaken ? 'Taken ✓' : 'Mark Taken'}</span>
                            </button>

                            {!isTaken && (
                              <button
                                onClick={() => handleSnooze(med)}
                                disabled={actionLoading[actionKey]}
                                className="min-h-[48px] px-4 py-2 bg-white border border-neutral-300 text-neutral-800 font-bold text-xs rounded-xl hover:bg-neutral-100 active:scale-95 transition cursor-pointer"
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
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          SECTION 2: ALL MEDICINES (Complete Prescriptions Catalog)
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'ALL_MEDS' && (
        <div className="space-y-3">
          <div className="flex justify-between items-center px-1">
            <span className="text-xs font-black uppercase tracking-wider text-neutral-500">
              Total Prescriptions: {medications.length}
            </span>
            <span className="text-xs text-neutral-500">Tap any medicine to view full details</span>
          </div>

          {medications.length === 0 ? (
            <div className="bg-white rounded-3xl p-8 text-center text-sm text-neutral-500">
              No medications in your active prescription profile.
            </div>
          ) : (
            medications.map((med) => {
              const isLow = (med.stock_count || 0) <= (med.low_stock_threshold || 5);
              return (
                <div
                  key={med.id}
                  onClick={() => setSelectedMedicine(med)}
                  className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100 hover:border-emerald-300 transition cursor-pointer flex flex-col justify-between space-y-2"
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="flex items-center space-x-2">
                        <h4 className="text-sm sm:text-base font-black text-neutral-900">
                          {med.name} {med.dosage}
                        </h4>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-700">
                          {med.category || 'Prescription'}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-600 mt-1 font-medium">{med.instructions}</p>
                    </div>

                    <span
                      className={`text-[10px] font-black px-2.5 py-1 rounded-full ${
                        isLow ? 'bg-red-100 text-red-800' : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {med.stock_count} in stock
                    </span>
                  </div>

                  <div className="pt-2 border-t border-neutral-100 flex items-center justify-between text-xs text-neutral-500">
                    <span>
                      Schedule: <strong>{(med.scheduled_times || ['09:00']).join(', ')}</strong> ({med.frequency})
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRefill(med);
                      }}
                      className="px-3 py-1 bg-limeSoft hover:bg-limeBright text-neutral-950 font-bold rounded-lg transition"
                    >
                      + Refill
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          SECTION 3: RUNNING LOW (Dedicated Stock & Pharmacy Screen)
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'RUNNING_LOW' && (
        <div className="space-y-4">
          <div className="bg-red-50 border-2 border-red-200 rounded-3xl p-4 space-y-3">
            <div className="flex items-center space-x-2">
              <span className="w-3 h-3 rounded-full bg-red-600 animate-pulse"></span>
              <h3 className="text-sm sm:text-base font-black text-red-700">
                {lowStockMeds.length} {lowStockMeds.length === 1 ? 'Medicine' : 'Medicines'} Running Low
              </h3>
            </div>
            <p className="text-xs text-neutral-700 leading-snug">
              To avoid missed doses, refill before your stock runs out. Tap below to add doses or order from your preferred pharmacy.
            </p>
          </div>

          {lowStockMeds.length === 0 ? (
            <div className="bg-white rounded-3xl p-8 text-center text-sm font-bold text-emerald-800 border border-emerald-200">
              ✓ All medicines have healthy stock levels!
            </div>
          ) : (
            lowStockMeds.map((med) => (
              <div
                key={med.id}
                onClick={() => setSelectedMedicine(med)}
                className="bg-white rounded-2xl p-4 shadow-soft border-2 border-red-200 space-y-3 cursor-pointer hover:border-red-400 transition"
              >
                <div className="flex justify-between items-start">
                  <div>
                    <h4 className="text-base font-black text-neutral-900">
                      {med.name} {med.dosage}
                    </h4>
                    <span className="text-xs font-bold text-red-700 block mt-0.5">
                      Only {med.stock_count} doses left (Approx {med.days_remaining || 2} days remaining)
                    </span>
                    <span className="text-xs text-neutral-500 block mt-0.5">
                      Refill Pharmacy: <strong>{med.refill_pharmacy || 'CVS Health #4829'}</strong>
                    </span>
                  </div>

                  <span className="px-2.5 py-1 rounded-full bg-red-100 text-red-800 text-[10px] font-black uppercase">
                    Critical Stock
                  </span>
                </div>

                <div
                  onClick={(e) => e.stopPropagation()}
                  className="flex space-x-2 pt-2 border-t border-neutral-100"
                >
                  <button
                    onClick={() => handleRefill(med)}
                    className="flex-1 min-h-[48px] py-2 bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black text-xs rounded-xl shadow-sm active:scale-95 transition cursor-pointer flex items-center justify-center space-x-1"
                  >
                    <span className="material-symbols-outlined text-[18px]">add_shopping_cart</span>
                    <span>Quick Refill (+30 Doses)</span>
                  </button>
                </div>
              </div>
            ))
          )}

          {/* Quick Pharmacy Links */}
          <div className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100 space-y-2">
            <h4 className="text-xs font-black text-neutral-800 uppercase tracking-wide">
              Direct Pharmacy Express Partners
            </h4>
            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() => showToast('Order placed with 1mg Express (2 hrs delivery scheduled).')}
                className="min-h-[50px] bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-xl p-2 text-center active:scale-95 transition cursor-pointer"
              >
                <span className="text-xs font-black text-neutral-900 block">1mg</span>
                <span className="text-[10px] text-emerald-700 font-bold">⚡ 2 hrs dispatch</span>
              </button>
              <button
                onClick={() => showToast('Order initiated via Amazon Pharmacy Prime.')}
                className="min-h-[50px] bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-xl p-2 text-center active:scale-95 transition cursor-pointer"
              >
                <span className="text-xs font-black text-neutral-900 block">Amazon Rx</span>
                <span className="text-[10px] text-neutral-600 font-bold">Prime Delivery</span>
              </button>
              <button
                onClick={() => showToast('Order dispatched via Apollo Pharmacy 90m instant.')}
                className="min-h-[50px] bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-xl p-2 text-center active:scale-95 transition cursor-pointer"
              >
                <span className="text-xs font-black text-neutral-900 block">Apollo</span>
                <span className="text-[10px] text-emerald-700 font-bold">Instant 90m</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          SECTION 4: MEDICINE HISTORY (Audit trail & Confirmation log)
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'HISTORY' && (
        <div className="space-y-3">
          <h3 className="text-xs font-black text-neutral-700 uppercase tracking-wide px-1">
            Past 14 Days Dose Confirmation History
          </h3>

          {history.length === 0 ? (
            <div className="bg-white rounded-3xl p-8 text-center text-sm text-neutral-500 border border-neutral-200">
              No historical dose logs recorded in the last 14 days.
            </div>
          ) : (
            history.map((log) => (
              <div
                key={log.id}
                className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 flex items-center justify-between"
              >
                <div className="flex items-center space-x-3">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-white font-bold text-xs shrink-0 ${
                      log.status === 'TAKEN'
                        ? 'bg-emerald-600'
                        : log.status === 'SNOOZED'
                        ? 'bg-blue-600'
                        : 'bg-red-600'
                    }`}
                  >
                    {log.status === 'TAKEN' ? '✓' : log.status === 'SNOOZED' ? '⏱' : '✕'}
                  </div>
                  <div>
                    <strong className="text-sm font-black text-neutral-900 block">
                      {log.name} {log.dosage}
                    </strong>
                    <span className="text-xs text-neutral-500 font-medium">
                      Scheduled {log.scheduled_time} on {log.scheduled_date}
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <span
                    className={`text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase ${
                      log.status === 'TAKEN'
                        ? 'bg-emerald-100 text-emerald-800'
                        : log.status === 'SNOOZED'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-red-100 text-red-800'
                    }`}
                  >
                    {log.status}
                  </span>
                  {log.taken_at && (
                    <span className="text-[10px] text-neutral-400 block mt-0.5">
                      {new Date(log.taken_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          MEDICINE DETAILS MODAL (Elderly-Friendly Complete Info View)
          ───────────────────────────────────────────────────────────── */}
      {selectedMedicine && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-[430px] bg-white rounded-t-3xl sm:rounded-3xl p-6 max-h-[90vh] overflow-y-auto space-y-4 animate-slide-up select-none">
            {/* Modal Header */}
            <div className="flex justify-between items-start border-b border-neutral-100 pb-3">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full">
                  {selectedMedicine.category || 'Prescription Drug'}
                </span>
                <h3 className="text-xl font-black text-neutral-900 mt-1">
                  {selectedMedicine.name} {selectedMedicine.dosage}
                </h3>
              </div>
              <button
                onClick={() => setSelectedMedicine(null)}
                className="w-9 h-9 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-600 hover:bg-neutral-200 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {/* Complete Details List */}
            <div className="space-y-3 text-xs sm:text-sm">
              <div className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200 space-y-1">
                <span className="text-neutral-500 font-bold block text-[11px]">Instructions</span>
                <p className="text-neutral-900 font-semibold">{selectedMedicine.instructions || 'Take with water and meal'}</p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200">
                  <span className="text-neutral-500 font-bold block text-[11px]">Frequency</span>
                  <strong className="text-neutral-900">{selectedMedicine.frequency || 'Once daily'}</strong>
                </div>
                <div className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200">
                  <span className="text-neutral-500 font-bold block text-[11px]">Scheduled Times</span>
                  <strong className="text-neutral-900">{(selectedMedicine.scheduled_times || ['09:00']).join(', ')}</strong>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200 flex justify-between items-center">
                <div>
                  <span className="text-neutral-500 font-bold block text-[11px]">Current Stock</span>
                  <strong className="text-base text-neutral-900">{selectedMedicine.stock_count} Doses Remaining</strong>
                  <span className="text-[11px] text-neutral-500 block">Alert threshold: {selectedMedicine.low_stock_threshold || 5} doses</span>
                </div>
                {(selectedMedicine.stock_count || 0) <= (selectedMedicine.low_stock_threshold || 5) && (
                  <span className="px-2.5 py-1 rounded-full bg-red-100 text-red-800 text-[10px] font-black uppercase">
                    Running Low
                  </span>
                )}
              </div>

              <div className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200">
                <span className="text-neutral-500 font-bold block text-[11px]">Refill Pharmacy</span>
                <p className="text-neutral-900 font-semibold">{selectedMedicine.refill_pharmacy || 'CVS Health #4829'}</p>
              </div>
            </div>

            {/* Modal Actions (48dp touch targets) */}
            <div className="pt-2 space-y-2">
              <button
                onClick={() => handleRefill(selectedMedicine)}
                className="w-full min-h-[48px] py-3 rounded-2xl bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black text-xs shadow-md active:scale-95 transition cursor-pointer flex items-center justify-center space-x-1"
              >
                <span className="material-symbols-outlined text-[18px]">add_shopping_cart</span>
                <span>Refill 30 Doses Now</span>
              </button>
              <button
                onClick={() => setSelectedMedicine(null)}
                className="w-full min-h-[48px] py-3 rounded-2xl bg-neutral-100 hover:bg-neutral-200 text-neutral-700 font-bold text-xs transition cursor-pointer"
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
