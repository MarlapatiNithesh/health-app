import React, { useEffect, useState, useCallback } from 'react';
import { api } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { GuardianOrderPortalModal } from './GuardianOrderPortalModal';
import GuardianEmergencyModal from '../modals/GuardianEmergencyModal';

function mealBadgeMeta(status) {
  switch (status) {
    case 'logged':
      return { label: 'Taken', cls: 'bg-limeSoft text-limeAccent border-limeBright/50' };
    case 'missed':
      return { label: 'Missed', cls: 'bg-peachSoft text-peachText border-peachBorder' };
    case 'pending':
      return { label: 'Due Now', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'upcoming':
      return { label: 'Upcoming', cls: 'bg-appBg text-charcoal border-black/10' };
    case 'skipped':
      return { label: 'Skipped', cls: 'bg-appBg text-mutedText border-black/10' };
    default:
      return { label: 'Not set', cls: 'bg-appBg text-mutedText border-black/5' };
  }
}

export default function GuardianDashboardScreen({
  initialPatientId = null,
  quickAction = null,
  onExitGuardianMode = null,
  onOpenNotifications = null,
  onOpenLogout = null,
  unreadNotifCount = 0,
}) {
  const { member } = useAuth();
  const isGuardianOnly = member?.primaryRole === 'guardian';

  const [watching, setWatching] = useState([]);
  const [selectedPatientId, setSelectedPatientId] = useState(initialPatientId);
  const [overview, setOverview] = useState(null);
  const [nearbyStores, setNearbyStores] = useState([]);
  const [subTab, setSubTab] = useState('alerts'); // 'alerts' | 'pharmacy' | 'dossier'
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState(null);
  const [toast, setToast] = useState('');
  const [portalData, setPortalData] = useState(null);
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [showAddAddress, setShowAddAddress] = useState(false);
  const [addrForm, setAddrForm] = useState({
    label: 'Home',
    recipientName: '',
    recipientPhone: '',
    line1: '',
    landmark: '',
    city: '',
    state: '',
    pincode: '',
  });
  const [showAddChemist, setShowAddChemist] = useState(false);
  const [chemistForm, setChemistForm] = useState({
    storeName: '',
    phone: '',
    whatsappNumber: '',
    address: '',
    pincode: '',
  });

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2800);
  };

  useEffect(() => {
    if (!quickAction?.type) return;
    if (quickAction.patientId) setSelectedPatientId(quickAction.patientId);
    if (quickAction.type === 'sos') {
      setShowEmergencyModal(true);
    } else if (quickAction.type === 'pharmacy') {
      setSubTab('pharmacy');
    } else if (quickAction.type === 'alerts') {
      setSubTab('alerts');
    }
  }, [quickAction]);

  const loadPatients = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getGuardedPatients();
      const list = res?.patients ?? [];
      setWatching(list);
      const nextId = (selectedPatientId && list.some((p) => p.patientId === selectedPatientId))
        ? selectedPatientId
        : (list[0]?.patientId ?? null);
      setSelectedPatientId(nextId);
      if (nextId) {
        const [ov, near] = await Promise.all([
          api.getGuardianPatientOverview(nextId),
          api.getNearbyPharmacies(nextId).catch(() => ({ stores: [] })),
        ]);
        setOverview(ov);
        setNearbyStores(near?.stores ?? []);
      } else {
        setOverview(null);
        setNearbyStores([]);
      }
    } catch (err) {
      showToast(err?.message || 'Could not load guarded patient');
    } finally {
      setLoading(false);
    }
  }, [selectedPatientId]);

  useEffect(() => {
    loadPatients();
  }, [loadPatients]);

  // Keep patient's live Today Summary synchronized periodically & on focus/care events
  useEffect(() => {
    const refreshActive = async () => {
      if (!selectedPatientId) return;
      try {
        const [ov, near] = await Promise.all([
          api.getGuardianPatientOverview(selectedPatientId),
          api.getNearbyPharmacies(selectedPatientId).catch(() => ({ stores: [] })),
        ]);
        setOverview(ov);
        setNearbyStores(near?.stores ?? []);
      } catch {}
    };
    const timer = setInterval(refreshActive, 30_000);
    const onVisible = () => { if (!document.hidden) refreshActive(); };
    window.addEventListener('fitsure:care-updated', refreshActive);
    window.addEventListener('focus', refreshActive);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('fitsure:care-updated', refreshActive);
      window.removeEventListener('focus', refreshActive);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [selectedPatientId]);

  const selectPatient = async (patientId) => {
    setSelectedPatientId(patientId);
    setLoading(true);
    try {
      const [ov, near] = await Promise.all([
        api.getGuardianPatientOverview(patientId),
        api.getNearbyPharmacies(patientId).catch(() => ({ stores: [] })),
      ]);
      setOverview(ov);
      setNearbyStores(near?.stores ?? []);
    } catch (err) {
      showToast(err?.message || 'Could not load patient view');
    } finally {
      setLoading(false);
    }
  };

  const handleAcknowledge = async (alertKey, note) => {
    if (!selectedPatientId) return;
    setBusyKey(`ack:${alertKey}`);
    try {
      await api.acknowledgeGuardianAlert(selectedPatientId, { alertKey, note });
      showToast('Acknowledged — family & patient notified');
      await selectPatient(selectedPatientId);
    } catch (err) {
      showToast(err?.message || 'Could not acknowledge alert');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssistedTakeDose = async (doseId) => {
    if (!selectedPatientId) return;
    setBusyKey(`dose:${doseId}`);
    try {
      await api.assistedTakeDose(selectedPatientId, doseId);
      showToast('Marked dose taken & reassured patient');
      window.dispatchEvent(new CustomEvent('fitsure:care-updated'));
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      await selectPatient(selectedPatientId);
    } catch (err) {
      showToast(err?.message || 'Could not update dose');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssistedCompleteMeal = async (mealId) => {
    if (!selectedPatientId) return;
    setBusyKey(`meal:${mealId}`);
    try {
      await api.assistedCompleteMeal(selectedPatientId, mealId);
      showToast('Meal check-in recorded');
      window.dispatchEvent(new CustomEvent('fitsure:notifications-updated'));
      await selectPatient(selectedPatientId);
    } catch (err) {
      showToast(err?.message || 'Could not record meal');
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenRefillCart = async () => {
    if (!selectedPatientId) return;
    setBusyKey('refill:open');
    try {
      const res = await api.startGuardianOrderForPatient(selectedPatientId, { urgency: 'critical' });
      setPortalData({ token: res.token, initialData: res });
    } catch (err) {
      showToast(err?.message || 'Could not open refill cart');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeliverOrder = async (refillId) => {
    if (!selectedPatientId) return;
    setBusyKey(`deliver:${refillId}`);
    try {
      const res = await api.deliverWatchingRefill(selectedPatientId, refillId);
      const count = res?.delivered?.restocked?.length || 0;
      showToast(count ? `Marked delivered & auto-restocked ${count} medicine(s)` : 'Marked delivered');
      await selectPatient(selectedPatientId);
    } catch (err) {
      showToast(err?.message || 'Could not mark delivered');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveAddress = async (e) => {
    e.preventDefault();
    if (!selectedPatientId) return;
    setBusyKey('addr:save');
    try {
      await api.addPatientAddressAsGuardian(selectedPatientId, { ...addrForm, isDefault: true });
      setShowAddAddress(false);
      setAddrForm({ label: 'Home', recipientName: '', recipientPhone: '', line1: '', landmark: '', city: '', state: '', pincode: '' });
      showToast('Patient delivery address saved');
      await selectPatient(selectedPatientId);
    } catch (err) {
      showToast(err?.message || 'Check required address fields');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveChemist = async (e) => {
    e.preventDefault();
    if (!selectedPatientId) return;
    setBusyKey('chem:save');
    try {
      await api.savePatientPharmacy(selectedPatientId, {
        ...chemistForm,
        storeType: 'local_chemist',
        isFavorite: true,
      });
      setShowAddChemist(false);
      setChemistForm({ storeName: '', phone: '', whatsappNumber: '', address: '', pincode: '' });
      showToast('Saved neighborhood chemist');
      await selectPatient(selectedPatientId);
    } catch (err) {
      showToast(err?.message || 'Store name is required');
    } finally {
      setBusyKey(null);
    }
  };

  const patient = overview?.patient;
  const todaySummary = overview?.todaySummary;
  const breached = overview?.alerts?.breached ?? [];
  const acks = overview?.alerts?.acknowledgements ?? [];
  const latestSos = overview?.alerts?.latestSos ?? null;
  const meds = overview?.medications?.items ?? [];
  const doses = overview?.medications?.doses ?? [];
  const pendingRx = overview?.medications?.pendingPrescriptions ?? [];
  const lowStock = overview?.medications?.lowStock ?? [];
  const mealTasks = overview?.meals?.tasks ?? [];
  const vitals = overview?.vitals ?? {};
  const addresses = overview?.addresses ?? [];
  const defaultAddress = addresses[0] ?? null;
  const refills = overview?.refills ?? [];
  const clinicalSummary = overview?.clinicalSummary ?? null;
  const doctors = overview?.doctors ?? [];

  const hasEmergency =
    breached.some((b) => b.key === 'biometric_vitals') ||
    Boolean(latestSos && (Date.now() - new Date(latestSos.createdAt).getTime()) < 6 * 3600 * 1000);

  const summaryStatusPill = (() => {
    if (todaySummary?.status === 'attention') {
      return { text: todaySummary.statusLabel || 'Needs attention now', cls: 'bg-peachSoft text-peachText border-peachBorder' };
    }
    if (todaySummary?.status === 'watch') {
      return { text: todaySummary.statusLabel || 'Keep an eye on today', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    }
    return { text: todaySummary?.statusLabel || 'All good today', cls: 'bg-limeSoft text-limeAccent border-limeBright/50' };
  })();

  const firstName = String(patient?.name || 'Patient').split(' ')[0];

  return (
    <div className="min-h-screen bg-[#ECEEF2] flex flex-col items-center justify-center p-0 sm:py-6 select-none font-sans text-charcoal">
      <main className="w-full max-w-[430px] min-h-screen sm:min-h-0 sm:h-[874px] sm:max-h-[94vh] bg-appBg flex flex-col overflow-hidden relative shadow-2xl rounded-none sm:rounded-[36px] border-x border-black/10 sm:border-2 sm:border-slate-300">
        {/* Top Guardian Header — strictly patient-scoped, FitSure surface styling */}
        <header className="px-4 py-3 bg-white border-b border-black/5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-limeBright text-charcoal flex items-center justify-center shrink-0 shadow-glow-lime">
              <span className="material-symbols-outlined text-[20px]">shield_person</span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="text-sm font-black text-charcoal truncate">CloseOne Guardian</h1>
                <span className="px-1.5 py-0.5 rounded-full bg-limeSoft text-limeAccent text-[9px] font-black uppercase">
                  Patient Only
                </span>
              </div>
              <p className="text-[11px] text-mutedText truncate">
                {patient ? `Watching ${patient.name} (${patient.relationship})` : 'Caregiver Monitoring'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenNotifications && (
              <button
                type="button"
                onClick={onOpenNotifications}
                className="w-8 h-8 rounded-full bg-appBg hover:bg-black/5 text-charcoal flex items-center justify-center relative cursor-pointer"
                title="Guardian Notifications"
              >
                <span className="material-symbols-outlined text-[18px]">notifications</span>
                {unreadNotifCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-peachText text-white text-[9px] font-black flex items-center justify-center border border-white">
                    {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                  </span>
                )}
              </button>
            )}

            {patient && (
              <button
                type="button"
                onClick={() => setShowEmergencyModal(true)}
                className={`px-2.5 py-1 rounded-full bg-red-500 hover:bg-red-600 text-white font-black text-[11px] shadow-sm flex items-center gap-1 cursor-pointer transition ${
                  hasEmergency ? 'animate-pulse' : ''
                }`}
                title="Ambulance & Doctor Emergency Dispatch"
              >
                <span className="material-symbols-outlined text-[13px]">emergency</span>
                <span>SOS</span>
              </button>
            )}

            {!isGuardianOnly && onExitGuardianMode ? (
              <button
                type="button"
                onClick={onExitGuardianMode}
                className="px-2.5 py-1 rounded-full bg-charcoal text-white text-[10px] font-bold cursor-pointer"
              >
                My Health
              </button>
            ) : (
              onOpenLogout && (
                <button
                  type="button"
                  onClick={onOpenLogout}
                  className="w-8 h-8 rounded-full bg-appBg hover:bg-black/5 text-charcoal flex items-center justify-center cursor-pointer"
                  title="Account & Sign Out"
                >
                  <span className="material-symbols-outlined text-[17px]">logout</span>
                </button>
              )
            )}
          </div>
        </header>

        {/* Guarded Patient Switcher */}
        {watching.length > 0 && (
          <div className="px-4 py-2 bg-white/90 border-b border-black/5 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
            {watching.map((w) => {
              const active = w.patientId === selectedPatientId;
              return (
                <button
                  key={w.patientId}
                  type="button"
                  onClick={() => selectPatient(w.patientId)}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-bold shrink-0 flex items-center gap-1.5 border cursor-pointer transition ${
                    active
                      ? 'bg-limeBright text-charcoal border-limeBright shadow-xs'
                      : 'bg-appBg text-charcoal border-black/10 hover:bg-white'
                  }`}
                >
                  <span>{w.patientName}</span>
                  {w.breachedCount > 0 && (
                    <span className="px-1.5 rounded-full bg-peachText text-white text-[9px] font-black">{w.breachedCount}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Main Scrollable Content (100% Guarded Patient Info Only) */}
        <div className="flex-1 overflow-y-auto px-4 pt-3 pb-24 space-y-3.5 no-scrollbar">
          {loading ? (
            <div className="py-12 text-center text-xs text-mutedText">Loading patient care details...</div>
          ) : !patient ? (
            <div className="p-5 rounded-3xl bg-white shadow-soft border border-black/5 text-center space-y-3 mt-4">
              <div className="w-12 h-12 rounded-2xl bg-limeSoft text-limeAccent mx-auto flex items-center justify-center">
                <span className="material-symbols-outlined text-[26px]">diversity_1</span>
              </div>
              <h2 className="text-sm font-black text-charcoal">No Patient Linked Yet</h2>
              <p className="text-xs text-mutedText leading-relaxed">
                Ask your family member to add your email (<strong>{member?.email}</strong>) or mobile number inside their FitSure app under <strong>More → CloseOne Guardian</strong>. Once added, their live alerts, today&apos;s summary, and refill cart appear automatically here.
              </p>
              <button
                type="button"
                onClick={loadPatients}
                className="px-4 py-2 rounded-full bg-limeBright text-charcoal font-black text-xs cursor-pointer shadow-glow-lime"
              >
                Refresh Link Status
              </button>
            </div>
          ) : (
            <>
              {/* High-Emergency Banner (when active SOS or critical vitals breach) */}
              {hasEmergency && (
                <div className="p-4 rounded-3xl bg-peachSoft border-2 border-peachBorder space-y-2.5 shadow-soft">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="px-2 py-0.5 rounded-full bg-peachText text-white text-[9px] font-black uppercase tracking-wider">
                        High Emergency Alert
                      </span>
                      <h2 className="text-sm font-black text-charcoal mt-1">
                        {patient.name} needs immediate emergency help
                      </h2>
                      <p className="text-[11px] text-peachText font-semibold">
                        {latestSos?.symptom
                          ? `Trigger: ${latestSos.symptom.replaceAll('_', ' ')}`
                          : breached.find((b) => b.key === 'biometric_vitals')?.detail}
                        {patient.bloodGroup ? ` · Blood Group ${patient.bloodGroup}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <a
                      href="tel:108"
                      className="py-2 rounded-xl bg-peachText text-white text-[11px] font-black flex items-center justify-center gap-1"
                    >
                      <span className="material-symbols-outlined text-[14px]">ambulance</span>
                      <span>Call 108</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => setShowEmergencyModal(true)}
                      className="py-2 rounded-xl bg-white border border-peachBorder text-charcoal text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[14px]">medical_services</span>
                      <span>Doctor & Info</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'ack:emergency_sos'}
                      onClick={() => handleAcknowledge('emergency_sos', `${member?.fullName || 'Guardian'} initiated emergency help`)}
                      className="py-2 rounded-xl bg-charcoal text-white text-[11px] font-bold cursor-pointer"
                    >
                      I&apos;m On It
                    </button>
                  </div>
                </div>
              )}

              {/* Patient Summary & Full Today Scorecard (FitSure White Card + Lime/Peach Accents) */}
              <section className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${summaryStatusPill.cls}`}>
                        {summaryStatusPill.text}
                      </span>
                      <span className="text-[10px] font-bold text-mutedText uppercase tracking-wide">
                        {patient.accessLevel} scope
                      </span>
                    </div>
                    <h2 className="text-base font-black text-charcoal mt-1 truncate">
                      {firstName}&apos;s Today Summary
                    </h2>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {patient.phone && (
                      <a
                        href={`tel:${patient.phone}`}
                        className="px-3 py-1.5 rounded-full bg-limeBright text-charcoal font-black text-[11px] flex items-center gap-1 shadow-xs"
                      >
                        <span className="material-symbols-outlined text-[14px]">call</span>
                        <span>Call</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* 4-Metric Quick Summary Strip */}
                <div className="grid grid-cols-4 gap-1.5 text-center">
                  <div className="p-2 rounded-2xl bg-appBg border border-black/5">
                    <p className="text-[10px] text-mutedText font-semibold">Taken</p>
                    <p className="text-sm font-black text-limeAccent">
                      {todaySummary?.meds?.taken ?? overview.medications.adherence.taken}/{todaySummary?.meds?.total ?? overview.medications.adherence.total}
                    </p>
                  </div>
                  <div className={`p-2 rounded-2xl border ${(todaySummary?.meds?.missed || 0) > 0 ? 'bg-peachSoft border-peachBorder' : 'bg-appBg border-black/5'}`}>
                    <p className="text-[10px] text-mutedText font-semibold">Missed</p>
                    <p className={`text-sm font-black ${(todaySummary?.meds?.missed || 0) > 0 ? 'text-peachText' : 'text-charcoal'}`}>
                      {todaySummary?.meds?.missed ?? 0}
                    </p>
                  </div>
                  <div className="p-2 rounded-2xl bg-appBg border border-black/5">
                    <p className="text-[10px] text-mutedText font-semibold">Meals</p>
                    <p className="text-sm font-black text-charcoal">
                      {todaySummary?.meals?.loggedCount ?? 0}/4
                    </p>
                  </div>
                  <div className="p-2 rounded-2xl bg-appBg border border-black/5">
                    <p className="text-[10px] text-mutedText font-semibold">Water</p>
                    <p className="text-sm font-black text-charcoal">
                      {todaySummary?.hydration?.glasses ?? 0}/{todaySummary?.hydration?.targetGlasses ?? 8}
                    </p>
                  </div>
                </div>

                {/* Live Patient Daily Metrics: Calories, Steps & Daily Essentials */}
                {(todaySummary?.nutrition || todaySummary?.activity || todaySummary?.essentials) && (
                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    <div className="p-2 rounded-2xl bg-appBg border border-black/5">
                      <p className="text-[10px] text-mutedText font-semibold">Calories</p>
                      <p className="text-xs font-black text-charcoal">
                        {todaySummary?.nutrition?.consumedKcal ?? 0}
                        {todaySummary?.nutrition?.targetKcal ? ` / ${todaySummary.nutrition.targetKcal}` : ' kcal'}
                      </p>
                    </div>
                    <div className="p-2 rounded-2xl bg-appBg border border-black/5">
                      <p className="text-[10px] text-mutedText font-semibold">Steps</p>
                      <p className="text-xs font-black text-charcoal">
                        {Number(todaySummary?.activity?.steps ?? 0).toLocaleString()}
                      </p>
                    </div>
                    <div className="p-2 rounded-2xl bg-appBg border border-black/5">
                      <p className="text-[10px] text-mutedText font-semibold">Daily Plan</p>
                      <p className="text-xs font-black text-charcoal">
                        {todaySummary?.essentials ? `${todaySummary.essentials.done}/${todaySummary.essentials.total}` : '--'}
                      </p>
                    </div>
                  </div>
                )}

                {/* Breakdown: Meals Today */}
                <div className="pt-1 border-t border-black/5">
                  <p className="text-[10px] font-black uppercase tracking-wider text-mutedText mb-1.5">
                    Meals Today ({todaySummary?.date || 'Today'})
                  </p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { key: 'breakfast', label: 'Breakfast' },
                      { key: 'lunch', label: 'Lunch' },
                      { key: 'dinner', label: 'Dinner' },
                      { key: 'snack', label: 'Snack' },
                    ].map(({ key, label }) => {
                      const slot = todaySummary?.meals?.[key];
                      const badge = mealBadgeMeta(slot?.status);
                      return (
                        <div key={key} className={`p-2 rounded-2xl border text-center ${badge.cls}`}>
                          <p className="text-[10px] font-bold truncate">{label}</p>
                          <p className="text-[10px] font-black mt-0.5">{badge.label}</p>
                          {slot?.scheduledTime && slot?.status !== 'logged' && (
                            <p className="text-[9px] opacity-80 truncate">{slot.scheduledTime}</p>
                          )}
                          {slot?.status === 'logged' && slot?.calories != null && (
                            <p className="text-[9px] opacity-80 truncate">{slot.calories} kcal</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Breakdown: Missed / Taken / Upcoming Medicine Chips */}
                {((todaySummary?.meds?.missedItems?.length || 0) > 0
                  || (todaySummary?.meds?.takenItems?.length || 0) > 0
                  || (todaySummary?.meds?.upcomingItems?.length || 0) > 0) && (
                  <div className="pt-1 border-t border-black/5 space-y-1.5">
                    {todaySummary?.meds?.missedItems?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 items-center">
                        <span className="text-[10px] font-black text-peachText uppercase">Missed:</span>
                        {todaySummary.meds.missedItems.map((m) => (
                          <span key={m.id} className="px-2 py-0.5 rounded-full bg-peachSoft text-peachText border border-peachBorder text-[10px] font-bold">
                            {m.name} ({m.time})
                          </span>
                        ))}
                      </div>
                    )}
                    {todaySummary?.meds?.takenItems?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 items-center">
                        <span className="text-[10px] font-black text-limeAccent uppercase">Taken:</span>
                        {todaySummary.meds.takenItems.map((m) => (
                          <span key={m.id} className="px-2 py-0.5 rounded-full bg-limeSoft text-limeAccent text-[10px] font-bold">
                            ✓ {m.name} ({m.time})
                          </span>
                        ))}
                      </div>
                    )}
                    {todaySummary?.meds?.upcomingItems?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 items-center">
                        <span className="text-[10px] font-black text-mutedText uppercase">Upcoming:</span>
                        {todaySummary.meds.upcomingItems.map((m) => (
                          <span key={m.id} className="px-2 py-0.5 rounded-full bg-appBg border border-black/10 text-charcoal text-[10px] font-semibold">
                            {m.name} ({m.time})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {todaySummary?.nextAppointment && (
                  <div className="p-2.5 rounded-2xl bg-appBg border border-black/5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black text-mutedText uppercase">Upcoming Appointment</p>
                      <p className="font-bold text-charcoal truncate">{todaySummary.nextAppointment.doctorName}</p>
                    </div>
                    <span className="text-[10px] font-bold text-limeAccent shrink-0">
                      {todaySummary.nextAppointment.timeLabel || todaySummary.nextAppointment.time}
                    </span>
                  </div>
                )}

                {/* Quick Emergency & Refill Strip */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowEmergencyModal(true)}
                    className="py-2 px-3 rounded-2xl bg-peachSoft border border-peachBorder text-peachText font-black text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">ambulance</span>
                    <span>Ambulance / Doctor</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('pharmacy')}
                    className="py-2 px-3 rounded-2xl bg-limeSoft text-charcoal border border-limeBright/50 font-black text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">local_pharmacy</span>
                    <span>Refill ({lowStock.length} Low)</span>
                  </button>
                </div>
              </section>

              {/* TAB 1: Care & Alerts */}
              {subTab === 'alerts' && (
                <div className="space-y-3">
                  {/* Active Breaches & Sibling Acknowledgements */}
                  {breached.length > 0 && (
                    <div className="p-3.5 rounded-3xl bg-peachSoft/60 border border-peachBorder space-y-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-black text-peachText uppercase tracking-wide">Needs Your Attention</h3>
                        {acks[0] && (
                          <span className="text-[10px] font-bold text-limeAccent bg-limeSoft px-2 py-0.5 rounded-full">
                            {acks[0].guardianName}: {acks[0].note || 'Handling'}
                          </span>
                        )}
                      </div>
                      {breached.map((b, idx) => (
                        <div key={`${b.key}-${idx}`} className="p-3 rounded-2xl bg-white border border-black/5 space-y-2 shadow-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-xs font-black text-charcoal">{b.plainTitle || b.title}</p>
                              <p className="text-[11px] text-mutedText">{b.detail}</p>
                            </div>
                            <button
                              type="button"
                              disabled={busyKey === `ack:${b.key}`}
                              onClick={() => handleAcknowledge(b.key, `Checking on ${b.plainTitle || b.title}`)}
                              className="px-2.5 py-1 rounded-xl bg-charcoal text-white text-[10px] font-bold shrink-0 cursor-pointer"
                            >
                              Ack
                            </button>
                          </div>
                          {b.key === 'missed_medication' && b.subject && (
                            <button
                              type="button"
                              disabled={busyKey === `dose:${b.subject}`}
                              onClick={() => handleAssistedTakeDose(b.subject)}
                              className="w-full py-1.5 rounded-xl bg-limeSoft border border-limeBright/50 text-charcoal text-[11px] font-bold cursor-pointer"
                            >
                              Spoke to {firstName} — Mark Dose Taken
                            </button>
                          )}
                          {b.key === 'low_medicine' && (
                            <button
                              type="button"
                              onClick={handleOpenRefillCart}
                              className="w-full py-1.5 rounded-xl bg-limeBright text-charcoal text-[11px] font-black cursor-pointer"
                            >
                              Order Medicine Now →
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Latest Patient Vitals */}
                  {Object.keys(vitals).length > 0 && (
                    <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2">
                      <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">Latest Vitals</h3>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        {vitals.blood_pressure_systolic && (
                          <div className="p-2.5 rounded-2xl bg-appBg border border-black/5">
                            <p className="text-[10px] text-mutedText font-bold">Blood Pressure</p>
                            <p className="text-sm font-black text-charcoal">
                              {Math.round(vitals.blood_pressure_systolic.value)}/{Math.round(vitals.blood_pressure_diastolic?.value ?? 80)} mmHg
                            </p>
                          </div>
                        )}
                        {vitals.blood_glucose && (
                          <div className="p-2.5 rounded-2xl bg-appBg border border-black/5">
                            <p className="text-[10px] text-mutedText font-bold">Blood Sugar</p>
                            <p className="text-sm font-black text-charcoal">{Math.round(vitals.blood_glucose.value)} {vitals.blood_glucose.unit || 'mg/dL'}</p>
                          </div>
                        )}
                        {vitals.spo2 && (
                          <div className="p-2.5 rounded-2xl bg-appBg border border-black/5">
                            <p className="text-[10px] text-mutedText font-bold">SpO2</p>
                            <p className="text-sm font-black text-charcoal">{Math.round(vitals.spo2.value)}%</p>
                          </div>
                        )}
                        {vitals.heart_rate && (
                          <div className="p-2.5 rounded-2xl bg-appBg border border-black/5">
                            <p className="text-[10px] text-mutedText font-bold">Heart Rate</p>
                            <p className="text-sm font-black text-charcoal">{Math.round(vitals.heart_rate.value)} bpm</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Patient's Today Doses */}
                  <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2">
                    <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">{patient.name}&apos;s Medicine Schedule</h3>
                    {doses.length === 0 ? (
                      <div className="space-y-1.5">
                        <p className="text-xs text-mutedText">
                          {pendingRx.length > 0
                            ? `${patient.name} uploaded a prescription; waiting for them to confirm medicines in My Records.`
                            : 'No scheduled doses today.'}
                        </p>
                        {pendingRx.map((rx, idx) => (
                          <div key={rx.documentId || idx} className="p-2.5 rounded-2xl bg-amber-50/70 border border-amber-200 text-xs space-y-1">
                            <p className="font-bold text-charcoal">{rx.title || 'Uploaded Prescription'}{rx.date ? ` · ${rx.date}` : ''}</p>
                            {rx.pendingMedicines.length > 0 && (
                              <p className="text-[10px] text-amber-900">
                                Pending confirmation: {rx.pendingMedicines.map((m) => `${m.name}${m.strength ? ` ${m.strength}` : ''}`).join(', ')}
                              </p>
                            )}
                            {rx.pendingMedicines.length === 0 && rx.unclear?.length > 0 && (
                              <p className="text-[10px] text-amber-900">{rx.unclear.join('; ')}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      doses.map((d) => (
                        <div key={d.id} className="flex items-center justify-between p-2.5 rounded-2xl bg-appBg border border-black/5 gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-charcoal truncate">{d.name}</p>
                            <p className="text-[10px] text-mutedText">
                              {d.time}{d.status === 'due' ? ` · ${d.minutesOverdue}m overdue` : ''}{d.note ? ` · ${d.note}` : ''}
                            </p>
                          </div>
                          {d.status === 'taken' ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-limeSoft text-limeAccent text-[10px] font-black shrink-0">Taken</span>
                          ) : (
                            <button
                              type="button"
                              disabled={busyKey === `dose:${d.id}`}
                              onClick={() => handleAssistedTakeDose(d.id)}
                              className="px-2.5 py-1 rounded-full bg-limeBright text-charcoal text-[10px] font-black shrink-0 cursor-pointer"
                            >
                              Mark Taken
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  {/* Patient's Today Meal Tasks */}
                  {mealTasks.length > 0 && (
                    <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2">
                      <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">{patient.name}&apos;s Meal Tasks</h3>
                      {mealTasks.map((m) => (
                        <div key={m.id} className="flex items-center justify-between p-2.5 rounded-2xl bg-appBg border border-black/5 gap-2">
                          <div>
                            <p className="text-xs font-bold text-charcoal">{m.title}</p>
                            <p className="text-[10px] text-mutedText">{m.subtitle || 'Scheduled meal'}</p>
                          </div>
                          {m.status === 'done' ? (
                            <span className="px-2.5 py-0.5 rounded-full bg-limeSoft text-limeAccent text-[10px] font-black">Logged</span>
                          ) : (
                            <button
                              type="button"
                              disabled={busyKey === `meal:${m.id}`}
                              onClick={() => handleAssistedCompleteMeal(m.id)}
                              className="px-2.5 py-1 rounded-full bg-white border border-black/10 text-charcoal text-[10px] font-bold cursor-pointer"
                            >
                              Mark Done
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: Refills & Nearby Pharmacies */}
              {subTab === 'pharmacy' && (
                <div className="space-y-3">
                  {/* Patient Delivery Address */}
                  <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">Patient Delivery Address</h3>
                      <button
                        type="button"
                        onClick={() => setShowAddAddress(!showAddAddress)}
                        className="text-xs font-bold text-limeAccent cursor-pointer"
                      >
                        {showAddAddress ? 'Cancel' : '+ Add Address'}
                      </button>
                    </div>
                    {defaultAddress ? (
                      <div className="p-3 rounded-2xl bg-appBg border border-black/5 text-xs">
                        <p className="font-bold text-charcoal">{defaultAddress.label} · {defaultAddress.recipientName} ({defaultAddress.recipientPhone})</p>
                        <p className="text-[11px] text-mutedText">
                          {defaultAddress.line1}{defaultAddress.landmark ? `, ${defaultAddress.landmark}` : ''}, {defaultAddress.city}, {defaultAddress.state} - <strong>{defaultAddress.pincode}</strong>
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-peachText font-semibold">No home address saved yet for {patient.name}. Add one so chemists & 1mg/Apollo know where to deliver.</p>
                    )}

                    {showAddAddress && (
                      <form onSubmit={handleSaveAddress} className="space-y-2 pt-1">
                        <div className="grid grid-cols-2 gap-2">
                          <input required placeholder="Recipient Name" value={addrForm.recipientName} onChange={(e) => setAddrForm({ ...addrForm, recipientName: e.target.value })} className="p-2 rounded-xl border border-black/10 text-xs bg-appBg" />
                          <input required placeholder="Recipient Phone" value={addrForm.recipientPhone} onChange={(e) => setAddrForm({ ...addrForm, recipientPhone: e.target.value })} className="p-2 rounded-xl border border-black/10 text-xs bg-appBg" />
                        </div>
                        <input required placeholder="House / Flat / Street (Line 1)" value={addrForm.line1} onChange={(e) => setAddrForm({ ...addrForm, line1: e.target.value })} className="w-full p-2 rounded-xl border border-black/10 text-xs bg-appBg" />
                        <div className="grid grid-cols-3 gap-2">
                          <input required placeholder="City" value={addrForm.city} onChange={(e) => setAddrForm({ ...addrForm, city: e.target.value })} className="p-2 rounded-xl border border-black/10 text-xs bg-appBg" />
                          <input required placeholder="State" value={addrForm.state} onChange={(e) => setAddrForm({ ...addrForm, state: e.target.value })} className="p-2 rounded-xl border border-black/10 text-xs bg-appBg" />
                          <input required placeholder="Pincode" value={addrForm.pincode} onChange={(e) => setAddrForm({ ...addrForm, pincode: e.target.value })} className="p-2 rounded-xl border border-black/10 text-xs bg-appBg" />
                        </div>
                        <button type="submit" disabled={busyKey === 'addr:save'} className="w-full py-2.5 rounded-2xl bg-limeBright text-charcoal font-black text-xs cursor-pointer">
                          Save Patient Delivery Address
                        </button>
                      </form>
                    )}
                  </div>

                  {/* Medicine Shortage + Open Refill Cart */}
                  <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">Medicine Stock & Refill</h3>
                      <span className="text-[10px] font-bold text-mutedText">{meds.length} Active</span>
                    </div>
                    {meds.length === 0 && pendingRx.length > 0 && (
                      <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl p-2.5">
                        {patient.name} has {pendingRx.length} uploaded prescription{pendingRx.length === 1 ? '' : 's'} not yet confirmed into active medicines.
                      </p>
                    )}
                    {meds.map((m) => {
                      const days = m.supply?.daysLeft;
                      const isLow = days != null && days <= 7;
                      return (
                        <div key={m.id} className={`flex items-center justify-between p-2.5 rounded-2xl border text-xs ${isLow ? 'bg-peachSoft border-peachBorder' : 'bg-appBg border-black/5'}`}>
                          <div>
                            <p className="font-bold text-charcoal">{m.name} {m.dose || ''}</p>
                            <p className="text-[10px] text-mutedText">{m.purpose || m.frequency || 'Active medication'}</p>
                          </div>
                          <span className={`font-black text-[11px] ${isLow ? 'text-peachText' : 'text-limeAccent'}`}>
                            {m.supply?.remaining != null ? `${m.supply.remaining} left` : 'Tracked'}{days != null ? ` (${days}d)` : ''}
                          </span>
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      disabled={busyKey === 'refill:open' || meds.length === 0}
                      onClick={handleOpenRefillCart}
                      className="w-full py-3 rounded-2xl bg-limeBright hover:brightness-95 text-charcoal font-black text-xs cursor-pointer disabled:opacity-50 shadow-glow-lime"
                    >
                      {busyKey === 'refill:open' ? 'Preparing Cart...' : 'Open Refill Cart (Tata 1mg / Apollo / Local Store)'}
                    </button>
                  </div>

                  {/* Nearby Medical Stores */}
                  <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">Nearby Medical Stores</h3>
                      <button
                        type="button"
                        onClick={() => setShowAddChemist(!showAddChemist)}
                        className="text-xs font-bold text-limeAccent cursor-pointer"
                      >
                        {showAddChemist ? 'Cancel' : '+ Save Local Chemist'}
                      </button>
                    </div>
                    {showAddChemist && (
                      <form onSubmit={handleSaveChemist} className="space-y-2 p-3 rounded-2xl bg-appBg border border-black/5">
                        <input required placeholder="Chemist / Medical Store Name" value={chemistForm.storeName} onChange={(e) => setChemistForm({ ...chemistForm, storeName: e.target.value })} className="w-full p-2 rounded-xl border border-black/10 text-xs bg-white" />
                        <div className="grid grid-cols-2 gap-2">
                          <input placeholder="Phone / WhatsApp (+91...)" value={chemistForm.phone} onChange={(e) => setChemistForm({ ...chemistForm, phone: e.target.value, whatsappNumber: e.target.value })} className="p-2 rounded-xl border border-black/10 text-xs bg-white" />
                          <input placeholder="Pincode" value={chemistForm.pincode} onChange={(e) => setChemistForm({ ...chemistForm, pincode: e.target.value })} className="p-2 rounded-xl border border-black/10 text-xs bg-white" />
                        </div>
                        <input placeholder="Address / Landmark" value={chemistForm.address} onChange={(e) => setChemistForm({ ...chemistForm, address: e.target.value })} className="w-full p-2 rounded-xl border border-black/10 text-xs bg-white" />
                        <button type="submit" disabled={busyKey === 'chem:save'} className="w-full py-2.5 rounded-2xl bg-limeBright text-charcoal font-black text-xs cursor-pointer">
                          Save Family Chemist
                        </button>
                      </form>
                    )}

                    {nearbyStores.length === 0 ? (
                      <p className="text-xs text-mutedText">Save the patient&apos;s delivery address or add their trusted neighborhood chemist above.</p>
                    ) : (
                      nearbyStores.slice(0, 6).map((st, i) => (
                        <div key={st.id || st.externalPlaceId || i} className="p-2.5 rounded-2xl bg-appBg border border-black/5 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="font-bold text-charcoal truncate">{st.storeName}</p>
                              {st.isFavorite && <span className="px-1.5 py-0.2 rounded-full bg-limeSoft text-limeAccent text-[9px] font-black">Saved</span>}
                            </div>
                            <p className="text-[10px] text-mutedText truncate">
                              {st.distanceKm != null ? `${st.distanceKm} km · ` : ''}{st.address || st.pincode || st.storeType}
                            </p>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {st.phone && (
                              <a href={`tel:${st.phone}`} className="px-2.5 py-1 rounded-xl bg-white border border-black/10 text-[10px] font-bold text-charcoal">Call</a>
                            )}
                            {!st.isFavorite && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await api.savePatientPharmacy(selectedPatientId, {
                                    storeName: st.storeName,
                                    storeType: st.storeType || 'local_chemist',
                                    phone: st.phone,
                                    whatsappNumber: st.whatsappNumber || st.phone,
                                    address: st.address,
                                    pincode: st.pincode,
                                    lat: st.lat,
                                    lng: st.lng,
                                    externalPlaceId: st.externalPlaceId,
                                  });
                                  showToast(`Saved ${st.storeName}`);
                                  selectPatient(selectedPatientId);
                                }}
                                className="px-2.5 py-1 rounded-xl bg-limeSoft text-limeAccent text-[10px] font-bold cursor-pointer"
                              >
                                Save
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Active / Past Refill Orders */}
                  {refills.length > 0 && (
                    <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2">
                      <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">Refill Order History</h3>
                      {refills.slice(0, 4).map((r) => (
                        <div key={r.id} className="p-2.5 rounded-2xl bg-appBg border border-black/5 space-y-1.5 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-charcoal">
                              {(r.medicines || []).map((m) => m.name).slice(0, 2).join(', ') || 'Medicine Refill'}
                            </span>
                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                              r.status === 'delivered' ? 'bg-limeSoft text-limeAccent'
                                : r.status === 'ordered' ? 'bg-sky-100 text-sky-800'
                                  : 'bg-peachSoft text-peachText'
                            }`}>
                              {r.status}
                            </span>
                          </div>
                          {r.status === 'ordered' && (
                            <button
                              type="button"
                              disabled={busyKey === `deliver:${r.id}`}
                              onClick={() => handleDeliverOrder(r.id)}
                              className="w-full py-1.5 rounded-xl bg-limeBright text-charcoal text-[10px] font-black cursor-pointer"
                            >
                              Mark Delivered & Auto-Restock Stock
                            </button>
                          )}
                          {(r.status === 'pending' || r.status === 'viewed') && (
                            <button
                              type="button"
                              onClick={() => setPortalData({ token: r.token })}
                              className="w-full py-1.5 rounded-xl bg-white border border-black/10 text-charcoal text-[10px] font-bold cursor-pointer"
                            >
                              Continue Refill Order →
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: Patient Clinical Dossier & Emergency ID */}
              {subTab === 'dossier' && (
                <div className="space-y-3">
                  <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2">
                    <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">Emergency Medical ID</h3>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2.5 rounded-2xl bg-appBg">
                        <p className="text-[10px] text-mutedText font-bold">Blood Group</p>
                        <p className="font-black text-charcoal">{patient.bloodGroup || 'Not recorded'}</p>
                      </div>
                      <div className="p-2.5 rounded-2xl bg-appBg">
                        <p className="text-[10px] text-mutedText font-bold">Date of Birth</p>
                        <p className="font-black text-charcoal">{patient.dob || 'Not recorded'}</p>
                      </div>
                    </div>
                    {(patient.allergies?.length > 0 || patient.conditions?.length > 0) && (
                      <div className="p-2.5 rounded-2xl bg-appBg text-xs space-y-1">
                        {patient.allergies?.length > 0 && (
                          <p><strong className="text-peachText">Allergies:</strong> {patient.allergies.join(', ')}</p>
                        )}
                        {patient.conditions?.length > 0 && (
                          <p><strong className="text-charcoal">Conditions:</strong> {patient.conditions.join(', ')}</p>
                        )}
                      </div>
                    )}
                  </div>

                  {clinicalSummary ? (
                    <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2">
                      <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">Patient Clinical Summary</h3>
                      {(clinicalSummary.lines || []).map((line, i) => (
                        <div key={i} className="p-2.5 rounded-2xl bg-appBg border border-black/5 text-xs">
                          <p className="text-[10px] font-black text-limeAccent uppercase">{line.label}</p>
                          <p className="text-charcoal mt-0.5 leading-snug">{line.text}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 text-xs text-mutedText">
                      Your current access level is <strong>{patient.accessLevel}</strong>. Ask {patient.name} to set your access level to <strong>Clinical</strong> to view full lab & dossier history.
                    </div>
                  )}

                  {doctors.length > 0 && (
                    <div className="p-4 rounded-3xl bg-white shadow-soft border border-black/5 space-y-2">
                      <h3 className="text-xs font-black text-mutedText uppercase tracking-wide">Patient&apos;s Doctors</h3>
                      {doctors.map((doc) => (
                        <div key={doc.id} className="flex items-center justify-between p-2.5 rounded-2xl bg-appBg text-xs">
                          <div>
                            <p className="font-bold text-charcoal">{doc.name}</p>
                            <p className="text-[10px] text-mutedText">{doc.specialty || 'Doctor'}</p>
                          </div>
                          {doc.phone && (
                            <a href={`tel:${doc.phone}`} className="px-3 py-1 rounded-xl bg-limeBright text-charcoal font-black text-[10px]">Call</a>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Guardian Mode Bottom Tabs (Patient-Scoped Only — matches FitSure light/lime bar) */}
        <div className="w-full bg-white/95 backdrop-blur-md border-t border-black/5 pt-1.5 pb-3 px-4 z-30 shrink-0">
          <nav className="grid grid-cols-3 gap-2">
            {[
              { id: 'alerts', icon: 'shield_with_heart', label: 'Today & Alerts' },
              { id: 'pharmacy', icon: 'local_pharmacy', label: 'Refills & Stores' },
              { id: 'dossier', icon: 'medical_information', label: 'Patient Dossier' },
            ].map((t) => {
              const active = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSubTab(t.id)}
                  className={`flex flex-col items-center py-1.5 rounded-2xl cursor-pointer transition ${
                    active ? 'text-limeAccent font-black bg-limeSoft' : 'text-mutedText hover:text-charcoal'
                  }`}
                >
                  <span className="material-symbols-outlined text-[20px]">{t.icon}</span>
                  <span className="text-[10px] mt-0.5">{t.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {toast && (
          <div className="fixed bottom-20 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-charcoal text-white text-xs font-bold shadow-xl z-50">
            {toast}
          </div>
        )}
      </main>

      {portalData && (
        <GuardianOrderPortalModal
          token={portalData.token}
          initialData={portalData.initialData || null}
          onClose={() => setPortalData(null)}
          onOrderConfirmed={() => selectedPatientId && selectPatient(selectedPatientId)}
        />
      )}

      <GuardianEmergencyModal
        open={showEmergencyModal}
        onClose={() => setShowEmergencyModal(false)}
        patient={patient}
        defaultAddress={defaultAddress}
        latestSos={latestSos}
        doctors={doctors}
        vitals={vitals}
        guardianName={member?.fullName || 'Guardian'}
        onAcknowledged={() => selectedPatientId && selectPatient(selectedPatientId)}
      />
    </div>
  );
}
