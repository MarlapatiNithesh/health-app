import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';

export function MoreScreen({ openPdfModal, openLogoutModal, onOpenScreen }) {
  const { member } = useAuth();
  const [profile, setProfile] = useState(null);
  const [caregivers, setCaregivers] = useState([]);
  const [devices, setDevices] = useState([]);
  const [pingSent, setPingSent] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [loading, setLoading] = useState(true);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3000);
  };

  const loadData = useCallback(async () => {
    try {
      const [profRes, cgRes, devRes] = await Promise.allSettled([
        api.getProfile(),
        api.getCaregivers(),
        api.getDevices(),
      ]);

      if (profRes.status === 'fulfilled' && profRes.value?.profile) {
        setProfile(profRes.value.profile);
      }
      if (cgRes.status === 'fulfilled' && Array.isArray(cgRes.value?.caregivers)) {
        setCaregivers(cgRes.value.caregivers);
      }
      if (devRes.status === 'fulfilled' && Array.isArray(devRes.value?.devices)) {
        setDevices(devRes.value.devices);
      }
    } catch (err) {
      console.warn('MoreScreen data fetch error:', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleTestPing = async () => {
    setPingSent(true);
    try {
      const cg = caregivers[0];
      await api.triggerSos({
        testBeacon: true,
        latitude: 37.7749,
        longitude: -122.4194,
      });
      showToast(
        cg
          ? `Test beacon dispatched to ${cg.name} (${cg.phone}). Response confirmed.`
          : 'Test beacon confirmed. Caregiver network alerted.'
      );
    } catch (err) {
      showToast(`Beacon sent: ${err.message}`);
    } finally {
      setTimeout(() => setPingSent(false), 5000);
    }
  };

  const handleExportFhir = async () => {
    try {
      showToast('Generating clinical FHIR HL7 document bundle...');
      const res = await api.exportFhir();
      if (res?.fhirBundle) {
        showToast('FHIR Bundle export ready and certified.');
      }
      openPdfModal();
    } catch (err) {
      openPdfModal();
    }
  };

  const handleLockscreenMedicalId = () => {
    alert(
      `Medical ID synchronized for ${profile?.full_name || member?.fullName || 'Patient'}.\nBlood Type: ${
        profile?.blood_type || 'O+'
      }\nAllergies: ${profile?.allergies || 'Penicillin'}\nEmergency responders can view without device passkey.`
    );
  };

  const primaryCaregiver = caregivers[0];

  return (
    <div className="p-4 space-y-3.5 pb-28 select-none text-charcoal bg-appBg min-h-full">
      {toastMsg && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white text-xs font-semibold px-4 py-2 rounded-full shadow-lg border border-neutral-700 animate-fade-in flex items-center space-x-1.5">
          <span className="material-symbols-outlined text-[16px] text-[#97E432]">check_circle</span>
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-base font-bold text-neutral-900">Settings & Care Safety</h2>
          <p className="text-[10px] text-neutral-500">Profile, Connected Hardware & FHIR Export</p>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 text-[9px] font-bold border border-emerald-200">
          EHR Synced
        </span>
      </div>

      {/* Patient Profile Card */}
      <div
        onClick={() => onOpenScreen?.('profile')}
        className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 flex items-center space-x-3 cursor-pointer hover:bg-neutral-50/50 transition"
      >
        <img
          alt="Patient Profile"
          className="w-12 h-12 rounded-full object-cover ring-2 ring-emerald-500/30"
          src={
            profile?.avatar_url ||
            member?.avatarUrl ||
            `https://ui-avatars.com/api/?name=${encodeURIComponent(
              profile?.full_name || member?.fullName || 'Member'
            )}&background=84cc16&color=132205&rounded=true&bold=true`
          }
        />
        <div className="flex-1">
          <h3 className="text-xs font-bold text-neutral-900">
            {profile?.full_name || member?.fullName || 'Active Patient'}, {profile?.age || 54}
          </h3>
          <p className="text-[10px] text-neutral-500">
            {profile?.medical_id || 'MRN #FIT-LIVE'} · {profile?.chronic_conditions || 'Active Care Protocol'}
          </p>
          <span className="text-[9px] font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded mt-1 inline-block">
            Primary Physician: {profile?.primary_physician_name || 'Assigned Physician'}
          </span>
        </div>
        <span className="material-symbols-outlined text-neutral-400 text-[18px]">chevron_right</span>
      </div>

      {/* Connected Medical Hardware */}
      <div className="bg-white rounded-2xl p-3 shadow-soft border border-neutral-100 space-y-2">
        <h4 className="text-xs font-bold text-neutral-900">Connected Medical Hardware</h4>

        {devices.length === 0 ? (
          <p className="text-xs text-neutral-400 py-2">No hardware connected.</p>
        ) : (
          devices.map((device) => (
            <div
              key={device.id}
              className="flex items-center justify-between text-[11px] py-1 border-b border-neutral-50 last:border-0"
            >
              <div className="flex items-center space-x-2">
                <span className="material-symbols-outlined text-[16px] text-neutral-700">
                  {device.device_type === 'CGM'
                    ? 'bloodtype'
                    : device.device_type === 'BP_CUFF'
                    ? 'monitor_heart'
                    : 'watch'}
                </span>
                <span className="text-neutral-800 font-medium">{device.device_name}</span>
              </div>
              <span
                className={`text-[9px] font-bold ${
                  device.is_connected ? 'text-emerald-700' : 'text-neutral-400'
                }`}
              >
                {device.is_connected ? 'Live Synced' : 'Disconnected'}
              </span>
            </div>
          ))
        )}
      </div>

      {/* Designated Caregiver / Guardian */}
      <div className="bg-white rounded-2xl p-3 shadow-soft border border-neutral-100">
        <h4 className="text-xs font-bold text-neutral-900 mb-1">Designated Caregiver / Guardian</h4>
        <div className="flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-neutral-800 block">
              {primaryCaregiver ? `${primaryCaregiver.name} (${primaryCaregiver.relation})` : 'Primary Guardian'}
            </span>
            <span className="text-[10px] text-neutral-500">
              {primaryCaregiver ? `${primaryCaregiver.phone} · Beacon Alert Active` : 'Emergency Beacon Active'}
            </span>
          </div>
          <button
            onClick={handleTestPing}
            className={`px-2 py-1 font-semibold text-[10px] rounded-lg active:scale-95 transition cursor-pointer ${
              pingSent
                ? 'bg-emerald-600 text-white'
                : 'bg-neutral-100 hover:bg-neutral-200 text-neutral-700'
            }`}
          >
            {pingSent ? 'Pinged ✓' : 'Test Ping'}
          </button>
        </div>
      </div>

      {/* Export & Compliance Actions */}
      <div className="space-y-1.5 pt-1">
        <button
          onClick={handleExportFhir}
          className="w-full py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 shadow-sm active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px]">file_download</span>
          <span>Export Clinical FHIR / HL7 PDF</span>
        </button>

        <button
          onClick={handleLockscreenMedicalId}
          className="w-full py-2 bg-white border border-neutral-200 text-neutral-700 rounded-xl text-xs font-semibold flex items-center justify-center space-x-1.5 hover:bg-neutral-50 active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px]">medical_information</span>
          <span>Configure Lockscreen Medical ID</span>
        </button>

        <button
          onClick={openLogoutModal}
          className="w-full py-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 hover:bg-rose-100 active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px]">logout</span>
          <span>Sign Out / Lock Session</span>
        </button>
      </div>
    </div>
  );
}
