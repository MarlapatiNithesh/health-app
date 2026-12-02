import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';

export function GuardianOrderPortalModal({ token, initialData = null, onClose, onOrderConfirmed }) {
  const [data, setData] = useState(initialData);
  const [loading, setLoading] = useState(!initialData && Boolean(token));
  const [error, setError] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [selectedChannel, setSelectedChannel] = useState('local_chemist');
  const [eta, setEta] = useState('Today Evening');
  const [ordering, setOrdering] = useState(false);
  const [delivering, setDelivering] = useState(false);
  const [confirmed, setConfirmed] = useState(initialData?.status === 'ordered');
  const [delivered, setDelivered] = useState(initialData?.status === 'delivered');
  const [restockedItems, setRestockedItems] = useState([]);
  const [copiedBasket, setCopiedBasket] = useState(false);

  useEffect(() => {
    if (!token || initialData) return;
    setLoading(true);
    api.getGuardianRefillByToken(token)
      .then((res) => {
        setData(res);
        if (res.status === 'ordered') setConfirmed(true);
        if (res.status === 'delivered') {
          setConfirmed(true);
          setDelivered(true);
        }
      })
      .catch((err) => setError(err?.message || 'Could not load refill order details.'))
      .finally(() => setLoading(false));
  }, [token, initialData]);

  const handleConfirmOrder = async () => {
    const activeToken = token || data?.token;
    if (!activeToken) {
      setConfirmed(true);
      onOrderConfirmed?.({ channel: selectedChannel, eta });
      return;
    }

    setOrdering(true);
    setError('');
    try {
      await api.confirmGuardianRefillOrder(activeToken, {
        orderedByName: guardianName.trim() || 'Guardian',
        orderedChannel: selectedChannel,
        deliveryEta: eta,
      });
      setConfirmed(true);
      onOrderConfirmed?.({ channel: selectedChannel, eta, status: 'ordered' });
    } catch (err) {
      setError(err?.message || 'Failed to update order status. Please try again.');
    } finally {
      setOrdering(false);
    }
  };

  const handleMarkDelivered = async () => {
    const activeToken = token || data?.token;
    if (!activeToken) return;
    setDelivering(true);
    setError('');
    try {
      const res = await api.deliverGuardianRefillOrder(activeToken);
      setDelivered(true);
      setRestockedItems(res?.delivered?.restocked || []);
      onOrderConfirmed?.({ channel: selectedChannel, eta, status: 'delivered', restocked: res?.delivered?.restocked });
    } catch (err) {
      setError(err?.message || 'Could not mark delivered.');
    } finally {
      setDelivering(false);
    }
  };

  const handleCopyBasket = async () => {
    const text = data?.basketLinks?.clipboardText
      || (data?.medicines || []).map((m) => `${m.name} ${m.dosage || ''} x ${m.packQuantity || 1}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBasket(true);
      setTimeout(() => setCopiedBasket(false), 2000);
    } catch {}
  };

  const patientName = data?.patientName || 'Family Member';
  const urgency = data?.urgency || 'moderate';
  const medicines = data?.medicines || [];
  const address = data?.deliveryAddress || null;
  const rx = data?.prescription || null;
  const preferredStores = data?.preferredStores || [];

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
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-[#97E432]/25 text-[#244605] flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]">local_pharmacy</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Guardian Refill Cart</span>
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
          <div className="py-8 text-center text-xs text-slate-500">Loading medicines, formulary & delivery details...</div>
        ) : error ? (
          <div className="py-3 text-center text-xs text-red-600 bg-red-50 rounded-2xl p-3">{error}</div>
        ) : (
          <>
            <div className={`p-3 rounded-2xl border flex items-center justify-between ${urgencyBadge.tone}`}>
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px]">emergency_heat</span>
                <span className="text-xs font-bold">{urgencyBadge.label}</span>
              </div>
              <span className="text-[10px] font-semibold">{medicines.length} Item{medicines.length === 1 ? '' : 's'}</span>
            </div>

            {/* Delivery Address & Prescription Status */}
            <div className="grid grid-cols-1 gap-2">
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Patient Delivery Address</span>
                  {address?.pincode && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                      PIN {address.pincode}
                    </span>
                  )}
                </div>
                {address?.line1 ? (
                  <p className="text-[11px] text-slate-800 font-medium leading-snug">
                    {address.recipientName} ({address.recipientPhone}) · {address.line1}{address.landmark ? `, ${address.landmark}` : ''}, {address.city}, {address.state}
                  </p>
                ) : (
                  <p className="text-[11px] text-amber-700 font-semibold">
                    No delivery address saved yet — add {patientName}&apos;s address inside Guardian Mode → Refills.
                  </p>
                )}
              </div>

              {(data?.requiresPrescription || rx) && (
                <div className="p-2.5 rounded-2xl bg-sky-50 border border-sky-200 flex items-center justify-between gap-2 text-[11px]">
                  <div>
                    <p className="font-bold text-sky-900">
                      {rx ? `Rx Attached: ${rx.title || 'Prescription'}` : 'Schedule H/H1 Medicine: Rx Required'}
                    </p>
                    <p className="text-sky-700 text-[10px]">
                      {rx ? `Dated ${rx.documentDate || 'Recent'} — keep handy when ordering.` : 'Ask patient to upload prescription photo in Records.'}
                    </p>
                  </div>
                  {rx?.fileUrl && (
                    <a
                      href={rx.fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded-xl bg-sky-700 text-white font-bold text-[10px] shrink-0"
                    >
                      View Rx
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Full Basket Quick Actions (Tata 1mg / Apollo / WhatsApp Chemist) */}
            <div className="p-3 rounded-2xl bg-[#f7fbea] border border-[#dcefb6] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-[#2a5006]">1-Click Full Basket Actions</span>
                <button
                  type="button"
                  onClick={handleCopyBasket}
                  className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-white border border-[#cbe697] text-[#2a5006] cursor-pointer"
                >
                  {copiedBasket ? 'Copied Basket ✓' : 'Copy Full Basket'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <a
                  href={data?.basketLinks?.whatsappBasket || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-2 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center justify-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[15px]">chat</span>
                  <span>WhatsApp Basket</span>
                </a>
                <a
                  href={data?.basketLinks?.janAushadhiLocator || 'https://janaushadhi.gov.in/KendraDetails.aspx'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-2 px-3 rounded-xl bg-white border border-amber-300 text-amber-900 text-[11px] font-bold flex items-center justify-center gap-1.5"
                >
                  <span className="material-symbols-outlined text-[15px]">near_me</span>
                  <span>PMBJP Kendra</span>
                </a>
              </div>
              {preferredStores.length > 0 && (
                <div className="pt-1 space-y-1">
                  <p className="text-[10px] font-bold text-slate-600">Saved Neighborhood Chemists:</p>
                  {preferredStores.slice(0, 2).map((st) => (
                    <div key={st.id} className="flex items-center justify-between bg-white rounded-xl px-2.5 py-1.5 border border-slate-200 text-[11px]">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 truncate">{st.storeName}</p>
                        <p className="text-[10px] text-slate-500 truncate">{st.address || st.pincode}</p>
                      </div>
                      {st.phone && (
                        <a href={`tel:${st.phone}`} className="px-2 py-1 rounded-lg bg-slate-100 font-bold text-[10px] text-slate-800 shrink-0">
                          Call
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Prescription Items List */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide px-1">Medicines Needed</h3>
              <div className="space-y-2">
                {medicines.map((m) => {
                  const daysLeft = m.daysLeft ?? (m.remaining ? Math.round(m.remaining / (m.dailyRate || 1)) : null);
                  const isLow = daysLeft != null && daysLeft <= 3;
                  return (
                    <div key={m.id || m.name} className="p-3 rounded-2xl bg-slate-50 border border-slate-100 flex flex-col space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="text-xs font-bold text-slate-900">{m.name} {m.dosage ? `(${m.dosage})` : ''}</p>
                            {m.cdscoSchedule && m.cdscoSchedule !== 'OTC' && (
                              <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-900 text-[9px] font-black">{m.cdscoSchedule}</span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500">{m.instructions || 'Take as prescribed'}</p>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          isLow ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'
                        }`}>
                          {daysLeft != null ? `${daysLeft}d left` : 'Refill'}
                        </span>
                      </div>

                      <div className="p-2 rounded-xl bg-emerald-50/70 border border-emerald-100 flex items-center justify-between text-[11px]">
                        <div className="min-w-0 pr-2">
                          <span className="font-bold text-emerald-900">PMBJP Generic: </span>
                          <span className="text-emerald-800">{m.janAushadhiGeneric || m.name}</span>
                          {m.janAushadhiCode && <span className="ml-1 text-[9px] text-emerald-700 font-semibold">({m.janAushadhiCode})</span>}
                        </div>
                        {m.estimatedJanAushadhiPriceInr != null && (
                          <div className="text-right shrink-0">
                            <span className="font-extrabold text-emerald-950">₹{m.estimatedJanAushadhiPriceInr}</span>
                            {m.estimatedBrandPriceInr != null && (
                              <span className="text-[9px] text-slate-400 line-through ml-1">₹{m.estimatedBrandPriceInr}</span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="pt-0.5 flex flex-wrap gap-1.5">
                        <a
                          href={m.links?.oneMg || `https://www.1mg.com/search/all?name=${encodeURIComponent(m.name)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[10px] font-bold text-rose-700 hover:bg-rose-50 flex items-center gap-1"
                        >
                          <span className="material-symbols-outlined text-[13px]">shopping_cart</span>
                          <span>Tata 1mg</span>
                        </a>
                        <a
                          href={m.links?.apollo || `https://www.apollopharmacy.in/search-medicines/${encodeURIComponent(m.name)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-[10px] font-bold text-sky-700 hover:bg-sky-50 flex items-center gap-1"
                        >
                          <span className="material-symbols-outlined text-[13px]">storefront</span>
                          <span>Apollo Pharmacy</span>
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Order Confirmation -> Delivery + Auto-Restock State Machine */}
            {!confirmed ? (
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <h4 className="text-xs font-bold text-slate-900">Log Order Placement</h4>
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label className="text-[10px] font-bold text-slate-500 uppercase">Your Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Rahul (Son)"
                        value={guardianName}
                        onChange={(e) => setGuardianName(e.target.value)}
                        className="w-full mt-1 p-2 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#97E432]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500 uppercase">Delivery ETA</label>
                      <select
                        value={eta}
                        onChange={(e) => setEta(e.target.value)}
                        className="w-full mt-1 p-2 rounded-xl bg-white border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-[#97E432]"
                      >
                        <option value="Within 2 Hours">Within 2 Hours</option>
                        <option value="Today Evening">Today Evening</option>
                        <option value="Tomorrow">Tomorrow</option>
                        <option value="Picked Up from Store">Picked Up</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-500 uppercase">Ordered Through</label>
                    <div className="grid grid-cols-4 gap-1.5 mt-1">
                      {[
                        { id: 'local_chemist', label: 'Local Store' },
                        { id: '1mg', label: 'Tata 1mg' },
                        { id: 'apollo', label: 'Apollo' },
                        { id: 'jan_aushadhi', label: 'PMBJP' },
                      ].map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => setSelectedChannel(ch.id)}
                          className={`py-1.5 px-1.5 rounded-xl text-[10px] font-bold border transition cursor-pointer ${
                            selectedChannel === ch.id
                              ? 'bg-[#eaf8d6] border-[#84cc16] text-[#172d05]'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          {ch.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleConfirmOrder}
                    disabled={ordering}
                    className="w-full py-3 px-4 rounded-2xl bg-[#97E432] hover:bg-[#85d422] text-neutral-950 font-black text-xs shadow-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[18px]">verified</span>
                    <span>{ordering ? 'Saving Order...' : 'Confirm: I Ordered These Medicines'}</span>
                  </button>
                </div>
              </div>
            ) : !delivered ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-2.5">
                <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-800 mx-auto flex items-center justify-center">
                  <span className="material-symbols-outlined text-[24px]">local_shipping</span>
                </div>
                <h4 className="text-xs font-black text-emerald-950">Order Placed!</h4>
                <p className="text-[11px] text-emerald-800 leading-snug">
                  {patientName} was notified ({data?.deliveryEta || eta}). Once delivered, tap below to auto-restock their tablet count:
                </p>
                <button
                  type="button"
                  onClick={handleMarkDelivered}
                  disabled={delivering}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                >
                  {delivering ? 'Updating Stock...' : 'Mark Delivered & Auto-Restock Stock'}
                </button>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-1.5">
                <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-800 mx-auto flex items-center justify-center">
                  <span className="material-symbols-outlined text-[24px]">check_circle</span>
                </div>
                <h4 className="text-xs font-black text-emerald-950">Delivered & Auto-Restocked!</h4>
                <p className="text-[11px] text-emerald-800 leading-snug">
                  {restockedItems.length > 0
                    ? `Updated ${restockedItems.map((r) => `${r.name} (+${r.addedUnits} = ${r.newRemaining} left)`).join(', ')}.`
                    : `${patientName}'s medication inventory has been updated.`}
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
