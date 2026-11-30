import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';

export function GuardianOrderPortalModal({ token, initialData = null, onClose, onOrderConfirmed }) {
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(!initialData && Boolean(token));
  const [error, setError] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [selectedChannel, setSelectedChannel] = useState('jan_aushadhi');
  const [eta, setEta] = useState('Tomorrow');
  const [ordering, setOrdering] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    if (!token || initialData) return;
    setLoading(true);
    api.getGuardianRefillByToken(token)
      .then((res) => {
        setData(res);
        if (res.status === 'ordered') setConfirmed(true);
      })
      .catch((err) => setError(err?.message || 'Could not load refill order details.'))
      .finally(() => setLoading(false));
  }, [token, initialData]);

  const handleConfirmOrder = async () => {
    if (!token && !data?.token) {
      // Simulation mode
      setConfirmed(true);
      onOrderConfirmed?.({ channel: selectedChannel, eta });
      return;
    }

    setOrdering(true);
    setError('');
    try {
      const activeToken = token || data.token;
      await api.confirmGuardianRefillOrder(activeToken, {
        orderedByName: guardianName.trim() || 'Guardian',
        orderedChannel: selectedChannel,
        deliveryEta: eta,
      });
      setConfirmed(true);
      onOrderConfirmed?.({ channel: selectedChannel, eta });
    } catch (err) {
      setError(err?.message || 'Failed to update order status. Please try again.');
    } finally {
      setOrdering(false);
    }
  };

  const patientName = data?.patientName || 'Family Member';
  const urgency = data?.urgency || 'moderate';
  const medicines = data?.medicines || [];

  const urgencyBadge = {
    critical: { label: 'Urgent: Supply Running Out', tone: 'bg-red-100 text-red-800 border-red-300' },
    moderate: { label: 'Refill Needed This Week', tone: 'bg-amber-100 text-amber-800 border-amber-300' },
    routine: { label: 'Routine Restock', tone: 'bg-blue-100 text-blue-800 border-blue-300' },
  }[urgency] || { label: 'Refill Request', tone: 'bg-slate-100 text-slate-800 border-slate-300' };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl bg-white text-slate-900 shadow-2xl p-5 border border-slate-200 flex flex-col space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Top Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-[#97E432]/25 text-[#244605] flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]">local_pharmacy</span>
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">CloseOne Guardian Care</span>
                <span className="px-2 py-0.2 rounded-full text-[9px] font-black border uppercase tracking-wider bg-emerald-50 text-emerald-800 border-emerald-200">Live Relay</span>
              </div>
              <h2 className="text-sm font-bold text-slate-900">Order Medicines for {patientName}</h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center cursor-pointer"
          >
            ✕
          </button>
        </div>

        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading prescription and medicine status...</div>
        ) : error ? (
          <div className="py-4 text-center text-xs text-red-600 bg-red-50 rounded-2xl p-3">{error}</div>
        ) : (
          <>
            {/* Urgency Notification Banner */}
            <div className={`p-3 rounded-2xl border flex items-center justify-between ${urgencyBadge.tone}`}>
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px]">emergency_heat</span>
                <span className="text-xs font-bold">{urgencyBadge.label}</span>
              </div>
              <span className="text-[10px] font-semibold">{medicines.length} Medicines</span>
            </div>

            {/* List of Medicines Needed */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide px-1">Prescription Items to Order</h3>
              <div className="space-y-2">
                {medicines.map((m) => {
                  const daysLeft = m.daysLeft ?? (m.remaining ? Math.round(m.remaining / (m.perDose || 1)) : 2);
                  const isLow = daysLeft <= 3;
                  return (
                    <div key={m.id || m.name} className="p-3 rounded-2xl bg-slate-50 border border-slate-100 flex flex-col space-y-2">
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="text-xs font-bold text-slate-900">{m.name} {m.dosage ? `(${m.dosage})` : ''}</p>
                          <p className="text-[11px] text-slate-500">{m.instructions || 'Take as prescribed'}</p>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          isLow ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'
                        }`}>
                          {daysLeft} days left
                        </span>
                      </div>

                      {/* Jan Aushadhi Government Generic Alternative & Price Comparison */}
                      <div className="p-2 rounded-xl bg-emerald-50/70 border border-emerald-100 flex items-center justify-between text-[11px]">
                        <div>
                          <span className="font-bold text-emerald-900">Jan Aushadhi (PMBJP) Generic: </span>
                          <span className="text-emerald-800">{m.janAushadhiGeneric || m.name}</span>
                        </div>
                        <div className="text-right">
                          <span className="font-extrabold text-emerald-950">~₹{m.estimatedJanAushadhiPriceInr || 25}</span>
                          <span className="text-[9px] text-slate-400 line-through ml-1.5">₹{m.estimatedBrandPriceInr || 120}</span>
                        </div>
                      </div>

                      {/* 1-Click Ordering Action Chips */}
                      <div className="pt-1 flex flex-wrap gap-1.5">
                        <a
                          href={m.links?.oneMg || `https://www.1mg.com/search/all?name=${encodeURIComponent(m.name)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[10px] font-bold text-rose-700 hover:bg-rose-50 flex items-center gap-1 shadow-2xs"
                        >
                          <span className="material-symbols-outlined text-[13px]">shopping_cart</span>
                          <span>Order on 1mg</span>
                        </a>
                        <a
                          href={m.links?.apollo || `https://www.apollopharmacy.in/search-medicines/${encodeURIComponent(m.name)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[10px] font-bold text-sky-700 hover:bg-sky-50 flex items-center gap-1 shadow-2xs"
                        >
                          <span className="material-symbols-outlined text-[13px]">storefront</span>
                          <span>Apollo Pharmacy</span>
                        </a>
                        <a
                          href={m.links?.whatsappChemist || `https://wa.me/?text=${encodeURIComponent(`Please deliver: ${m.name} (${m.dosage}) for ${patientName}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[10px] font-bold text-emerald-700 hover:bg-emerald-50 flex items-center gap-1 shadow-2xs"
                        >
                          <span className="material-symbols-outlined text-[13px]">chat</span>
                          <span>WhatsApp Chemist</span>
                        </a>
                        <a
                          href={m.links?.janAushadhiLocator || 'https://janaushadhi.gov.in/KendraDetails.aspx'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[10px] font-bold text-amber-700 hover:bg-amber-50 flex items-center gap-1 shadow-2xs"
                        >
                          <span className="material-symbols-outlined text-[13px]">near_me</span>
                          <span>Find PMBJP Kendra</span>
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Guardian Confirmation Section */}
            {!confirmed ? (
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <h4 className="text-xs font-bold text-slate-900">Did you order these medicines?</h4>
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label className="text-[10px] font-bold text-slate-500 uppercase">Your Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Sarah (Daughter)"
                        value={guardianName}
                        onChange={(e) => setGuardianName(e.target.value)}
                        className="w-full mt-1 p-2 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#97E432]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500 uppercase">Estimated Delivery</label>
                      <select
                        value={eta}
                        onChange={(e) => setEta(e.target.value)}
                        className="w-full mt-1 p-2 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#97E432]"
                      >
                        <option value="Today Evening">Today Evening</option>
                        <option value="Tomorrow">Tomorrow</option>
                        <option value="In 2 Days">In 2 Days</option>
                        <option value="Picked Up from Store">Picked Up from Store</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-500 uppercase">Channel Ordered Through</label>
                    <div className="grid grid-cols-3 gap-1.5 mt-1">
                      <button
                        type="button"
                        onClick={() => setSelectedChannel('jan_aushadhi')}
                        className={`py-1.5 px-2 rounded-xl text-[10px] font-bold border transition ${
                          selectedChannel === 'jan_aushadhi'
                            ? 'bg-emerald-100 border-emerald-400 text-emerald-950'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        Jan Aushadhi
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedChannel('online_pharmacy')}
                        className={`py-1.5 px-2 rounded-xl text-[10px] font-bold border transition ${
                          selectedChannel === 'online_pharmacy'
                            ? 'bg-sky-100 border-sky-400 text-sky-950'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        1mg / Apollo
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedChannel('local_chemist')}
                        className={`py-1.5 px-2 rounded-xl text-[10px] font-bold border transition ${
                          selectedChannel === 'local_chemist'
                            ? 'bg-amber-100 border-amber-400 text-amber-950'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        Local Chemist
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmOrder}
                    disabled={ordering}
                    className="w-full py-3 px-4 rounded-2xl bg-[#97E432] hover:bg-[#85d422] text-neutral-950 font-black text-xs shadow-sm flex items-center justify-center gap-1.5 active:scale-98 transition cursor-pointer disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[18px]">verified</span>
                    <span>{ordering ? 'Saving Order...' : 'Confirm: I Have Ordered These Medicines'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-1.5 animate-in fade-in">
                <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-800 mx-auto flex items-center justify-center">
                  <span className="material-symbols-outlined text-[24px]">check_circle</span>
                </div>
                <h4 className="text-xs font-black text-emerald-950">Order Status Logged!</h4>
                <p className="text-[11px] text-emerald-800 leading-snug">
                  {patientName} has been notified that you have placed the order ({eta}).
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default GuardianOrderPortalModal;
