import React, { useEffect, useState, useCallback } from 'react';
import { api } from '../../services/api';

const TRIGGER_LABELS = {
  missed_medication: { label: 'Missed Medication Alert', desc: 'Alert guardians if dose is untaken after cutoff (default 60 min)' },
  missed_meal: { label: 'Missed Meal Alert', desc: 'Alert guardians if scheduled meal is missed (default 60 min)' },
  low_medicine: { label: 'Medicine Shortage Alert', desc: 'Notify guardians when medicine supply drops to threshold days' },
  biometric_vitals: { label: 'Critical Vitals Alert', desc: 'Immediate alert on dangerous BP, glucose, or SpO2' },
  dehydration: { label: 'Severe Dehydration Alert', desc: 'Alert if hydration stays too low by 5 PM' },
};

export default function GuardianSetupScreen({ onOpenScreen, onOpenSos }) {
  const [guardians, setGuardians] = useState([]);
  const [triggers, setTriggers] = useState([]);
  const [addresses, setAddresses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [form, setForm] = useState({
    name: '',
    phone: '',
    email: '',
    relationship: 'Family',
    accessLevel: 'clinical',
  });
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [addrForm, setAddrForm] = useState({
    label: 'Home',
    recipientName: '',
    recipientPhone: '',
    line1: '',
    city: '',
    state: '',
    pincode: '',
  });

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 2800);
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [gRes, aRes] = await Promise.all([
        api.getGuardians(),
        api.getMyAddresses().catch(() => ({ items: [] })),
      ]);
      setGuardians(gRes?.guardians ?? []);
      setTriggers(gRes?.triggers ?? []);
      setAddresses(aRes?.items ?? []);
    } catch (err) {
      showToast(err?.message || 'Could not load guardian circle');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleEnrol = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || (!form.phone.trim() && !form.email.trim())) {
      return showToast('Enter name plus phone number or email');
    }
    setBusy(true);
    try {
      const res = await api.addGuardian({
        name: form.name.trim(),
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        relationship: form.relationship.trim() || 'Family',
        accessLevel: form.accessLevel,
        alertChannels: ['email', 'push'],
      });
      setShowAddForm(false);
      setForm({ name: '', phone: '', email: '', relationship: 'Family', accessLevel: 'clinical' });
      showToast(res?.invite?.hasAccount ? 'Guardian linked to their FitSure account!' : 'Guardian enrolled & invited!');
      await load();
    } catch (err) {
      showToast(err?.message || 'Could not add guardian');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id, name) => {
    setBusy(true);
    try {
      await api.removeGuardian(id);
      showToast(`Removed ${name} from guardians`);
      await load();
    } catch (err) {
      showToast(err?.message || 'Could not remove guardian');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTrigger = async (key, currentEnabled) => {
    try {
      await api.setGuardianTriggers({ [key]: { enabled: !currentEnabled } });
      setTriggers((prev) => prev.map((t) => (t.key === key ? { ...t, enabled: !currentEnabled } : t)));
      showToast('Trigger rule updated');
    } catch (err) {
      showToast(err?.message || 'Could not update trigger');
    }
  };

  const handleAddAddress = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.addMyAddress({ ...addrForm, isDefault: true });
      setShowAddressForm(false);
      setAddrForm({ label: 'Home', recipientName: '', recipientPhone: '', line1: '', city: '', state: '', pincode: '' });
      showToast('Delivery address saved for Guardian refills');
      await load();
    } catch (err) {
      showToast(err?.message || 'Check required address fields');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#f9faf7] text-[#16240d] flex flex-col justify-between font-sans select-none overflow-x-hidden">
      <header className="sticky top-0 z-40 bg-[#f9faf7]/90 backdrop-blur-md border-b border-[#edf2e6]/70 shrink-0">
        <div className="flex items-center justify-between px-5 h-16">
          <button
            type="button"
            onClick={() => onOpenScreen?.('more')}
            aria-label="Go back"
            className="w-10 h-10 rounded-full bg-white border border-[#e8efe0] flex items-center justify-center text-[#16240d] shadow-xs cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">arrow_back</span>
          </button>
          <div className="text-center">
            <h1 className="text-[17px] font-bold text-[#16240d] tracking-tight">CloseOne Guardian</h1>
            <p className="text-[11px] font-semibold text-[#6a795f]">Emergency, Missed-Dose & Refill Circle</p>
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#eaf8d6] border border-[#d6f0b0]">
            <span className="w-2 h-2 rounded-full bg-[#7ec416] animate-pulse"></span>
            <span className="text-[10px] font-bold text-[#2d5209] uppercase">Live</span>
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col px-5 pt-3 pb-28 space-y-4 max-w-md mx-auto w-full overflow-y-auto">
        <div className="rounded-[24px] p-4 bg-gradient-to-br from-[#dcf4b8] via-[#d0f0a5] to-[#c1ea8e] border border-[#cbeaa0] shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[16px] font-extrabold text-[#172d05]">Guardian Safety Shield</h2>
              <p className="text-[11px] text-[#2f4912] mt-0.5">
                Alerts your close ones on Emergency SOS, 60m missed dose/meal, or medicine shortage.
              </p>
            </div>
            <div className="px-2.5 py-1 rounded-full bg-[#1b3306] text-[#cbf492] text-[11px] font-bold shrink-0">
              {guardians.length} / 5
            </div>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">Enrolled Guardians</h3>
            <button
              type="button"
              onClick={() => setShowAddForm(!showAddForm)}
              className="text-xs font-bold text-lime-700 hover:underline cursor-pointer"
            >
              {showAddForm ? 'Cancel' : '+ Add Guardian'}
            </button>
          </div>

          {showAddForm && (
            <form onSubmit={handleEnrol} className="p-3.5 rounded-2xl bg-white border border-[#dbe8cc] space-y-2.5">
              <input
                required
                placeholder="Guardian Full Name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full p-2.5 rounded-xl border border-slate-200 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="Phone (+91...)"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="p-2.5 rounded-xl border border-slate-200 text-xs"
                />
                <input
                  type="email"
                  placeholder="Email address"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="p-2.5 rounded-xl border border-slate-200 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  placeholder="Relationship (e.g. Son)"
                  value={form.relationship}
                  onChange={(e) => setForm({ ...form, relationship: e.target.value })}
                  className="p-2.5 rounded-xl border border-slate-200 text-xs"
                />
                <select
                  value={form.accessLevel}
                  onChange={(e) => setForm({ ...form, accessLevel: e.target.value })}
                  className="p-2.5 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  <option value="clinical">Full Patient Info (Clinical)</option>
                  <option value="primary">Lead Guardian (Primary)</option>
                  <option value="standard">Alerts & Refill Only</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-[#97E432] text-[#142804] font-black text-xs cursor-pointer"
              >
                {busy ? 'Enrolling...' : 'Enrol CloseOne Guardian'}
              </button>
            </form>
          )}

          {loading ? (
            <div className="text-xs text-slate-500 p-3">Loading guardians...</div>
          ) : guardians.length === 0 ? (
            <div className="p-4 rounded-2xl bg-white border border-[#edf2e6] text-xs text-slate-600">
              No guardians enrolled yet. Tap <strong>+ Add Guardian</strong> to connect a spouse, parent, or adult child by phone or email.
            </div>
          ) : (
            guardians.map((g) => (
              <div key={g.id} className="p-3.5 rounded-2xl bg-white border border-[#edf2e6] shadow-xs flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-[#eaf8d6] text-[#244605] font-black flex items-center justify-center text-xs shrink-0">
                    {String(g.name || 'G').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h4 className="text-xs font-bold text-slate-900 truncate">{g.name}</h4>
                      <span className="px-1.5 py-0.2 bg-[#eaf8d6] text-[#2d5209] text-[9px] font-black rounded-full capitalize">
                        {g.relationship || 'Family'} · {g.accessLevel}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">{g.phone || g.email}</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleRemove(g.id, g.name)}
                  className="text-[11px] font-bold text-red-600 px-2 py-1 rounded-lg hover:bg-red-50 cursor-pointer shrink-0"
                >
                  Remove
                </button>
              </div>
            ))
          )}
        </div>

        {triggers.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 px-1">Automatic Alert Rules</h3>
            {triggers.filter((t) => TRIGGER_LABELS[t.key]).map((t) => {
              const info = TRIGGER_LABELS[t.key];
              return (
                <div key={t.key} className="p-3 rounded-2xl bg-white border border-[#edf2e6] flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-900">{info.label} ({t.threshold} {t.unit})</p>
                    <p className="text-[10px] text-slate-500">{info.desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleTrigger(t.key, t.enabled)}
                    className={`w-11 h-6 rounded-full p-0.5 flex items-center transition-colors shrink-0 cursor-pointer ${
                      t.enabled ? 'bg-[#84cc16]' : 'bg-slate-300'
                    }`}
                  >
                    <div className={`w-5 h-5 rounded-full bg-white shadow-xs transform transition-transform ${t.enabled ? 'translate-x-5' : 'translate-x-0'}`} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">Medicine Delivery Address</h3>
            <button
              type="button"
              onClick={() => setShowAddressForm(!showAddressForm)}
              className="text-xs font-bold text-lime-700 cursor-pointer"
            >
              {showAddressForm ? 'Cancel' : '+ Add Address'}
            </button>
          </div>
          {showAddressForm && (
            <form onSubmit={handleAddAddress} className="p-3.5 rounded-2xl bg-white border border-[#dbe8cc] space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="Recipient Name" value={addrForm.recipientName} onChange={(e) => setAddrForm({ ...addrForm, recipientName: e.target.value })} className="p-2 rounded-xl border border-slate-200 text-xs" />
                <input required placeholder="Mobile Phone" value={addrForm.recipientPhone} onChange={(e) => setAddrForm({ ...addrForm, recipientPhone: e.target.value })} className="p-2 rounded-xl border border-slate-200 text-xs" />
              </div>
              <input required placeholder="Flat / House / Street" value={addrForm.line1} onChange={(e) => setAddrForm({ ...addrForm, line1: e.target.value })} className="w-full p-2 rounded-xl border border-slate-200 text-xs" />
              <div className="grid grid-cols-3 gap-2">
                <input required placeholder="City" value={addrForm.city} onChange={(e) => setAddrForm({ ...addrForm, city: e.target.value })} className="p-2 rounded-xl border border-slate-200 text-xs" />
                <input required placeholder="State" value={addrForm.state} onChange={(e) => setAddrForm({ ...addrForm, state: e.target.value })} className="p-2 rounded-xl border border-slate-200 text-xs" />
                <input required placeholder="Pincode" value={addrForm.pincode} onChange={(e) => setAddrForm({ ...addrForm, pincode: e.target.value })} className="p-2 rounded-xl border border-slate-200 text-xs" />
              </div>
              <button type="submit" disabled={busy} className="w-full py-2 rounded-xl bg-[#97E432] text-[#142804] font-black text-xs cursor-pointer">
                Save Delivery Address
              </button>
            </form>
          )}
          {addresses.map((a) => (
            <div key={a.id} className="p-3 rounded-2xl bg-white border border-[#edf2e6] text-xs">
              <p className="font-bold text-slate-900">{a.label} · {a.recipientName} ({a.recipientPhone})</p>
              <p className="text-[11px] text-slate-600">{a.line1}, {a.city}, {a.state} - {a.pincode}</p>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenSos || (() => onOpenScreen?.('sos'))}
          className="w-full py-2.5 px-4 rounded-2xl bg-red-50 border border-red-200 text-red-700 font-bold text-xs cursor-pointer"
        >
          Test / Open Emergency SOS Beacon
        </button>
      </main>

      {toastMessage && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-full bg-[#17260c] text-white shadow-xl flex items-center gap-2 text-[12px] font-semibold z-50">
          <span className="material-symbols-outlined text-[#97E432] text-[16px]">check_circle</span>
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
