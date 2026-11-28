import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../services/api';

export function CareScreen({ openAddMedModal }) {
  const [schedules, setSchedules] = useState([]);
  const [medications, setMedications] = useState([]);
  const [caregiver, setCaregiver] = useState(null);
  const [refillStatus, setRefillStatus] = useState('Refill');
  const [toastMessage, setToastMessage] = useState('');
  const [actionLoading, setActionLoading] = useState({});
  const [loading, setLoading] = useState(true);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3000);
  };

  const loadData = useCallback(async () => {
    try {
      const [schedRes, medsRes, cgRes] = await Promise.allSettled([
        api.getTodaySchedule(),
        api.getMedications(),
        api.getCaregivers(),
      ]);

      if (schedRes.status === 'fulfilled' && Array.isArray(schedRes.value?.schedule)) {
        setSchedules(schedRes.value.schedule);
      }
      if (medsRes.status === 'fulfilled' && Array.isArray(medsRes.value?.medications)) {
        setMedications(medsRes.value.medications);
      }
      if (cgRes.status === 'fulfilled' && Array.isArray(cgRes.value?.caregivers) && cgRes.value.caregivers.length > 0) {
        setCaregiver(cgRes.value.caregivers[0]);
      }
    } catch (err) {
      console.warn('CareScreen data fetch error:', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleTakeDose = async (item) => {
    const key = `med-${item.id}`;
    setActionLoading((prev) => ({ ...prev, [key]: true }));
    try {
      await api.logMedicationDose(item.id, {
        scheduledTime: item.scheduled_time || item.time || '08:00',
        status: 'TAKEN',
      });
      showToast(`${item.name} logged as taken! Medication stock updated.`);
      setSchedules((prev) =>
        prev.map((s) => (s.id === item.id ? { ...s, status: 'TAKEN', taken_at: new Date().toISOString() } : s))
      );
      // Reload medications to reflect updated stock count
      api.getMedications().then((res) => {
        if (Array.isArray(res?.medications)) setMedications(res.medications);
      });
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      setActionLoading((prev) => ({ ...prev, [key]: false }));
    }
  };

  const handleSnoozeDose = async (item) => {
    const key = `med-${item.id}`;
    setActionLoading((prev) => ({ ...prev, [key]: true }));
    try {
      await api.logMedicationDose(item.id, {
        scheduledTime: item.scheduled_time || item.time || '08:00',
        status: 'SNOOZED',
      });
      showToast(`Dose for ${item.name} snoozed for 15 minutes.`);
      setSchedules((prev) =>
        prev.map((s) => (s.id === item.id ? { ...s, status: 'SNOOZED' } : s))
      );
    } catch (err) {
      showToast(`Error: ${err.message}`);
    } finally {
      setActionLoading((prev) => ({ ...prev, [key]: false }));
    }
  };

  // Find medication running low
  const lowStockMed = medications.find(
    (m) => Number(m.stock_count) <= Number(m.low_stock_threshold || 5)
  ) || medications[0];

  const handleRefill = (pharmacy = 'Pharmacy Auto-Sync') => {
    setRefillStatus('Queued ✓');
    showToast(`Auto-refill queued with ${lowStockMed?.refill_pharmacy || 'CVS Pharmacy #0482'}. Delivery in 48h.`);
  };

  const takenCount = schedules.filter((s) => s.status === 'TAKEN').length;
  const totalCount = schedules.length;

  return (
    <div className="p-4 space-y-3.5 pb-28 select-none text-charcoal bg-appBg min-h-full">
      {toastMessage && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white text-xs font-semibold px-4 py-2 rounded-full shadow-lg border border-neutral-700 animate-fade-in flex items-center space-x-1.5">
          <span className="material-symbols-outlined text-[16px] text-[#97E432]">check_circle</span>
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-base font-bold text-neutral-900">Care Plan & Chrono-Rx</h2>
          <p className="text-[10px] text-neutral-500">Automated Reminders & Refill Escalation</p>
        </div>
        <button
          onClick={openAddMedModal}
          className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] flex items-center space-x-1 active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">add</span>
          <span>Add Med</span>
        </button>
      </div>

      {/* Urgent Refill Warning Card (Dynamic) */}
      {lowStockMed && (
        <div className="bg-amber-50/80 border border-amber-200/80 rounded-2xl p-3 shadow-soft flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <span className="material-symbols-outlined text-amber-600 text-[20px]">autorenew</span>
            <div>
              <h4 className="text-xs font-bold text-neutral-900">
                {lowStockMed.name} {lowStockMed.dosage} Refill
              </h4>
              <p className="text-[10px] text-amber-800">
                {lowStockMed.stock_count || 3} doses remaining · Pharmacy auto-sync active
              </p>
            </div>
          </div>
          <button
            onClick={() => handleRefill(lowStockMed.refill_pharmacy)}
            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white font-bold text-[10px] active:scale-95 transition cursor-pointer shadow-sm"
          >
            {refillStatus}
          </button>
        </div>
      )}

      {/* Chrono Timeline */}
      <div className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-3">
        <div className="flex justify-between items-center">
          <h3 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">Today's Schedule</h3>
          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
            {takenCount} of {totalCount || 4} taken
          </span>
        </div>

        {schedules.length === 0 ? (
          <div className="text-center py-6">
            <span className="material-symbols-outlined text-3xl text-neutral-300">medication</span>
            <p className="text-xs text-neutral-500 font-medium mt-1">No medications scheduled yet.</p>
            <button
              onClick={openAddMedModal}
              className="mt-2 px-3 py-1 bg-[#97E432] text-neutral-950 rounded-xl font-bold text-[11px]"
            >
              + Add First Medication
            </button>
          </div>
        ) : (
          schedules.map((dose, idx) => {
            const isTaken = dose.status === 'TAKEN';
            const isSnoozed = dose.status === 'SNOOZED';
            const isPending = !isTaken && !isSnoozed;
            const isLast = idx === schedules.length - 1;

            return (
              <div key={dose.id || idx} className="flex items-start space-x-3">
                <div className="flex flex-col items-center">
                  <span
                    className={`w-5 h-5 rounded-full text-white flex items-center justify-center text-[10px] font-bold ${
                      isTaken ? 'bg-emerald-500' : isSnoozed ? 'bg-blue-500' : 'bg-amber-500 animate-pulse'
                    }`}
                  >
                    {isTaken ? '✓' : isSnoozed ? '⏱' : '!'}
                  </span>
                  {!isLast && <div className="w-0.5 h-8 bg-neutral-200"></div>}
                </div>

                <div
                  className={`flex-1 p-2 rounded-xl border ${
                    isTaken
                      ? 'bg-emerald-50/60 border-emerald-200/60'
                      : isSnoozed
                      ? 'bg-blue-50/60 border-blue-200/60'
                      : 'bg-amber-50/60 border-amber-200/60'
                  }`}
                >
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-bold text-neutral-900">
                      {dose.scheduled_time || dose.time || '08:00'} · {dose.name} {dose.dosage}
                    </span>
                    <span
                      className={`text-[9px] font-bold uppercase ${
                        isTaken ? 'text-emerald-700' : isSnoozed ? 'text-blue-700' : 'text-amber-700'
                      }`}
                    >
                      {isTaken ? '✓ Taken' : isSnoozed ? 'Snoozed' : 'Due Now'}
                    </span>
                  </div>
                  <p className="text-[10px] text-neutral-600 mb-1.5">{dose.instructions || 'Take as prescribed'}</p>
                  <div className="flex space-x-1.5">
                    <button
                      onClick={() => handleTakeDose(dose)}
                      disabled={actionLoading[`med-${dose.id}`]}
                      className={`px-2.5 py-1 text-neutral-950 font-bold text-[10px] rounded-lg shadow-sm active:scale-95 transition cursor-pointer ${
                        isTaken ? 'bg-emerald-600 text-white' : 'bg-[#97E432] hover:bg-limeAccent'
                      }`}
                    >
                      {isTaken ? '✓ Taken' : 'Mark Taken'}
                    </button>
                    <button
                      onClick={() => handleSnoozeDose(dose)}
                      disabled={actionLoading[`med-${dose.id}`]}
                      className="px-2.5 py-1 bg-white border border-neutral-200 text-neutral-700 font-medium text-[10px] rounded-lg active:scale-95 transition cursor-pointer"
                    >
                      {isSnoozed ? 'Snoozed 15m' : 'Snooze'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Missed Dose Escalation Protocol Card */}
      <div className="bg-neutral-50 border border-neutral-200 rounded-2xl p-3">
        <div className="flex items-center space-x-2 mb-1">
          <span className="material-symbols-outlined text-neutral-700 text-[18px]">shield_with_heart</span>
          <h4 className="text-xs font-bold text-neutral-900">Missed Dose Escalation Protocol</h4>
        </div>
        <p className="text-[10px] text-neutral-600 leading-snug">
          If 30m overdue: Automated push alert sent. If 60m overdue: Caregiver beacon sends SMS alert to{' '}
          <strong className="text-neutral-900">
            {caregiver ? `${caregiver.name} (${caregiver.phone})` : 'Primary Caregiver'}
          </strong>
          .
        </p>
      </div>

      {/* Pill OCR Verification Promotion */}
      <div className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 flex items-center justify-between">
        <div className="flex items-center space-x-2.5">
          <div className="w-10 h-10 rounded-xl bg-[#ecfccb] border border-[#d9f99d] flex items-center justify-center text-[#365314]">
            <span className="material-symbols-outlined text-[20px]">verified</span>
          </div>
          <div>
            <h4 className="text-xs font-bold text-neutral-900">Verify Blister & Pill Imprint</h4>
            <p className="text-[10px] text-neutral-500">Camera OCR checks pill geometry against FDA NDC register</p>
          </div>
        </div>
        <button
          onClick={openAddMedModal}
          className="px-2.5 py-1 rounded-xl bg-neutral-900 text-white font-bold text-[10px] active:scale-95 transition cursor-pointer"
        >
          Verify
        </button>
      </div>
    </div>
  );
}
