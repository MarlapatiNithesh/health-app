import React, { useRef, useState } from 'react';
import { api } from '../../services/api';
import { parseClockTime } from '../../utils/clock';

export default function AddMedicineScreen({ onBack, onOpenScreen, onAddSuccess }) {
  const [medName, setMedName] = useState('');
  const [dosage, setDosage] = useState('');
  const [time, setTime] = useState('08:00 AM');
  const [daysLeft, setDaysLeft] = useState('');
  const [instructions, setInstructions] = useState('');
  const [durationDays, setDurationDays] = useState('');
  const [courseType, setCourseType] = useState('fixed');
  const [quantity, setQuantity] = useState('');
  const [toastText, setToastText] = useState('');
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scan, setScan] = useState(null);
  const fileRef = useRef(null);

  const handlePhoto = async (file) => {
    if (!file) return;
    setScanning(true);
    try {
      const res = await api.scanMedicineLabel(file);
      setScan(res);
      if (res?.draft?.name) setMedName(res.draft.name);
      if (res?.draft?.strength) setDosage(`${res.draft.strength.value} ${res.draft.strength.unit}`);
      if (res?.draft?.durationDays) {
        setCourseType('fixed');
        setDurationDays(String(res.draft.durationDays));
      }
      if (res?.draft?.quantity != null) setQuantity(String(res.draft.quantity));
    } catch (err) {
      setScan(null);
      setToastText(err?.message || 'The photo could not be read. Enter the medicine by hand.');
      setTimeout(() => setToastText(''), 3500);
    } finally {
      setScanning(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const clock = parseClockTime(time);
    if (!clock) {
      setToastText('Enter the time like 08:00 AM or 20:00');
      setTimeout(() => setToastText(''), 3500);
      return;
    }
    const parsedDuration = courseType === 'fixed' && durationDays.trim() !== '' ? Number(durationDays) : null;
    const parsedQty = quantity.trim() !== '' ? Number(quantity) : null;
    setSaving(true);
    try {
      const remaining = Number(daysLeft);
      await api.createCareMedication({
        name: medName.trim(),
        ...(dosage.trim() ? { dose: dosage.trim() } : {}),
        schedule: [{ time: clock, ...(instructions.trim() ? { note: instructions.trim() } : {}) }],
        ...(parsedDuration ? { durationDays: parsedDuration, courseType: 'fixed', durationConfirmed: true } : { courseType: courseType === 'ongoing' ? 'ongoing' : 'unconfirmed', durationConfirmed: courseType === 'ongoing' }),
        ...((parsedQty != null && parsedQty > 0)
          ? { prescribedQuantity: parsedQty, supply: { remaining: parsedQty, perDose: 1, unit: 'tablet' } }
          : (Number.isFinite(remaining) && remaining > 0
            ? { supply: { remaining: Math.round(remaining), perDose: 1, unit: 'tablet' } }
            : {})),
      });
      setToastText('Medicine added to your daily plan');
      setTimeout(() => {
        if (onAddSuccess) onAddSuccess();
        else if (onOpenScreen) onOpenScreen('care');
      }, 1200);
    } catch (err) {
      setToastText(err?.message || 'Could not save the medicine. Please try again.');
      setTimeout(() => setToastText(''), 3500);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#faf8ff] text-[#131b2e] flex flex-col justify-between font-sans select-none overflow-x-hidden">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-xl border-b border-slate-100 flex items-center justify-between px-4 h-16 shadow-xs">
        <button
          type="button"
          onClick={onBack || (() => onOpenScreen?.('care'))}
          aria-label="Back"
          className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-800"
        >
          <span className="material-symbols-outlined text-[20px]">arrow_back</span>
        </button>
        <div className="flex flex-col text-center">
          <h1 className="text-base font-bold text-slate-900 leading-tight">Add Medicine & OCR</h1>
          <span className="text-[11px] text-slate-500">Rx Label Verification</span>
        </div>
        <div className="w-10"></div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-4 pt-3 pb-28 space-y-3.5">
        {/* OCR Verification Banner Card */}
        <div className="bg-white rounded-3xl p-4 shadow-xs border border-slate-100 space-y-3">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => { handlePhoto(e.target.files?.[0]); e.target.value = ''; }}
          />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-[#ecfccb] text-[#365314] flex items-center justify-center font-bold">
                <span className="material-symbols-outlined text-[22px]">center_focus_strong</span>
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900 leading-tight">Prescription Bottle OCR Scan</h3>
                <p className="text-[11px] text-slate-500">
                  {scanning ? 'Reading your photo…' : scan ? scan.message : 'Take a photo of the medicine label'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={scanning}
              className="px-2 py-0.5 rounded-full bg-[#ecfccb] text-[#365314] text-[10px] font-bold cursor-pointer"
            >
              {scan ? 'Scan again' : 'Scan label'}
            </button>
          </div>

          {/* Checks against the member's own medicines and allergies */}
          {scan && (
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">Checked Against Your Records</span>
              </div>
              {scan.checks?.length ? (
                scan.checks.map((c, i) => <p key={i} className="font-semibold text-red-700">{c.message}</p>)
              ) : (
                <p className="text-slate-600">No repeat medicine, allergy or expiry problem found.</p>
              )}
            </div>
          )}

          {/* Drug interaction safety: stated plainly, never implied as cleared */}
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-2.5">
            <div className="w-7 h-7 rounded-xl bg-amber-400 text-black flex items-center justify-center font-bold shrink-0 mt-0.5">
              <span className="material-symbols-outlined text-[17px]">shield</span>
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-xs font-bold text-amber-950">Drug interactions are not checked</h4>
              <p className="text-[11px] text-amber-900 mt-0.5 leading-snug">
                {scan?.interactionCheck?.reason || 'Ask your pharmacist or doctor whether this medicine is safe with the ones you already take.'}
              </p>
            </div>
          </div>
        </div>

        {/* Schedule & Intake Rules Form */}
        <form onSubmit={handleSave} className="bg-white rounded-3xl p-4 shadow-xs border border-slate-100 space-y-3.5">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-500 px-1">
            Schedule & Intake Rules
          </h3>

          <div>
            <label className="text-[11px] text-slate-600 font-bold block mb-1">
              Prescribed Medication Name
            </label>
            <input
              type="text"
              value={medName}
              placeholder="e.g. Metformin"
              onChange={(e) => setMedName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-lime-500"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-slate-600 font-bold block mb-1">Dosage</label>
              <input
                type="text"
                value={dosage}
                placeholder="500 mg"
                onChange={(e) => setDosage(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-lime-500"
                required
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-600 font-bold block mb-1">Alarm Time</label>
              <input
                type="text"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-lime-500"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-slate-600 font-bold block mb-1">Days / Tablets Left</label>
              <input
                type="number"
                inputMode="numeric"
                min="1"
                value={daysLeft}
                placeholder="e.g. 3 (low stock)"
                onChange={(e) => setDaysLeft(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-lime-500"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-600 font-bold block mb-1">Clinical Instructions</label>
              <input
                type="text"
                value={instructions}
                placeholder="After food"
                onChange={(e) => setInstructions(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-lime-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-slate-600 font-bold block mb-1">Course Days</label>
              <input
                type="number"
                min="1"
                max="365"
                value={durationDays}
                onChange={(e) => { setDurationDays(e.target.value); if (e.target.value) setCourseType('fixed'); }}
                placeholder="e.g. 5"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-lime-500"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-600 font-bold block mb-1">Total Quantity</label>
              <input
                type="number"
                min="0"
                max="10000"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="e.g. 15"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-lime-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3.5 bg-[#84cc16] hover:bg-[#78b814] text-neutral-900 font-extrabold text-sm rounded-full shadow-md flex items-center justify-center gap-2 cursor-pointer mt-2"
          >
            <span className="material-symbols-outlined text-[18px]">verified</span>
            <span>{saving ? 'Saving…' : 'Confirm & Add to Chrono-Regimen'}</span>
          </button>
        </form>
      </main>

      {/* Toast */}
      {toastText && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-full bg-slate-900 text-white text-xs font-bold shadow-xl flex items-center gap-2 z-50">
          <span className="material-symbols-outlined text-lime-400 text-[18px]">check_circle</span>
          <span>{toastText}</span>
        </div>
      )}
    </div>
  );
}

