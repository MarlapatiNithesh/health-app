import React, { useState } from 'react';
import { api } from '../../services/api';
import { pickMedia } from '../../native/nativeMedia';
import { to12h } from '../../utils/clock';

// Add a medicine, written for older readers: two clear ways to start, numbered steps, big buttons,
// the phone's own time picker, and plain words for how and when to take it.
const FREQUENCIES = {
  'Once Daily': { title: 'Once a day', times: ['08:00'], labels: ['Take at'], notes: null },
  'Twice Daily': { title: 'Twice a day', times: ['08:00', '20:00'], labels: ['Morning dose', 'Evening dose'], notes: null },
  'With Meals': { title: '3 times a day (with meals)', times: ['08:00', '13:00', '19:00'], labels: ['Breakfast dose', 'Lunch dose', 'Dinner dose'], notes: ['With breakfast', 'With lunch', 'With dinner'] },
  'PRN / As Needed': { title: 'Only when needed', times: ['08:00'], labels: ['Usual time'], notes: ['As needed'] },
};
const FOOD = [
  { key: 'With Food / Dinner', label: 'With food', icon: 'restaurant' },
  { key: 'Before Meal (30m)', label: 'Before food', icon: 'restaurant_menu' },
  { key: 'After Meal', label: 'After food', icon: 'dinner_dining' },
  { key: 'Empty Stomach', label: 'Empty stomach', icon: 'no_meals' },
];
const DOSE_CHOICES = ['250 mg', '500 mg', '1000 mg'];
const FORMS = ['Tablet', 'Capsule', 'Injection', 'Drops'];

const Step = ({ n, title, children }) => (
  <section className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100 space-y-2.5">
    <div className="flex items-center space-x-2">
      <span className="w-6 h-6 rounded-full bg-[#97E432] text-slate-950 font-black text-xs flex items-center justify-center shrink-0">{n}</span>
      <h3 className="text-xs font-bold text-neutral-900 leading-tight">{title}</h3>
    </div>
    {children}
  </section>
);

export function AddMedicineModal({ isOpen, onClose, onAddSuccess }) {
  const [mode, setMode] = useState('manual'); // 'scan' | 'manual'
  const [medName, setMedName] = useState('');
  const [dosage, setDosage] = useState(''); // nothing is pre-selected: a dose is only saved if the person picks or types it
  const [customDose, setCustomDose] = useState('');
  const [form, setForm] = useState('Tablet');
  const [frequency, setFrequency] = useState('Once Daily');
  const [times, setTimes] = useState(FREQUENCIES['Once Daily'].times);
  const [mealRule, setMealRule] = useState('With Food / Dinner');
  const [courseMode, setCourseMode] = useState('fixed'); // 'fixed' | 'ongoing' | 'unconfirmed'
  const [durationDays, setDurationDays] = useState('');
  const [startedOn, setStartedOn] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [quantityText, setQuantityText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scan, setScan] = useState(null);
  const [picked, setPicked] = useState(0); // which medicine of a prescription is filled in
  // The phone app opens the camera or its file picker itself (and asks for permission)
  const choose = async (kind) => {
    setError('');
    try {
      const file = await pickMedia(kind);
      if (file) handlePhoto(file);
    } catch (err) {
      setError(err.code === 'denied'
        ? 'The camera is off for FitSure. Please allow it: Phone Settings › Apps › FitSure › Permissions › Camera.'
        : (err.message || 'Could not open it.'));
    }
  };

  if (!isOpen) return null;

  const doseText = dosage === 'Other' ? customDose.trim() : dosage;
  const plan = FREQUENCIES[frequency];

  const chooseFrequency = (freq) => {
    setFrequency(freq);
    setTimes(FREQUENCIES[freq].times);
  };
  const setTimeAt = (index, value) => setTimes((prev) => prev.map((t, i) => (i === index ? value : t)));

  // Fill the form from what the AI read: name, strength, kind, how many a day, before/after food, and how many tablets there are
  const applyDraft = (d) => {
    if (!d) return;
    if (d.name) setMedName(d.name);
    if (d.strength) {
      const text = `${d.strength.value} ${d.strength.unit}`;
      if (DOSE_CHOICES.includes(text)) setDosage(text);
      else { setDosage('Other'); setCustomDose(text); }
    }
    const kind = FORMS.find((f) => f.toLowerCase() === String(d.form || '').toLowerCase());
    if (kind) setForm(kind);
    if (d.frequency?.timesPerDay === 1) chooseFrequency('Once Daily');
    else if (d.frequency?.timesPerDay === 2) chooseFrequency('Twice Daily');
    else if (d.frequency?.timesPerDay === 3) chooseFrequency('With Meals');
    if (d.durationDays) {
      setCourseMode('fixed');
      setDurationDays(String(d.durationDays));
    }
    const q = d.quantity ?? d.packSize?.count;
    if (q != null && Number(q) > 0) setQuantityText(String(q));
    const rule = { with_food: 'With Food / Dinner', before_meal: 'Before Meal (30m)', after_meal: 'After Meal', empty_stomach: 'Empty Stomach' }[d.mealRule];
    if (rule) setMealRule(rule);
  };

  // Send a photo or a PDF to the AI reader and fill the form from it
  const handlePhoto = async (file) => {
    if (!file) return;
    setError('');
    setScanning(true);
    try {
      const res = await api.scanMedicineLabel(file);
      setScan(res);
      setPicked(0);
      applyDraft(res?.medicines?.[0] ?? res?.draft);
    } catch (err) {
      setScan(null);
      setError(err?.message || 'The file could not be read. Please type the medicine instead.');
    } finally {
      setScanning(false);
    }
  };

  const pickMedicine = (index) => {
    setPicked(index);
    applyDraft(scan?.medicines?.[index]);
  };

  const handleSave = async () => {
    setError('');
    const name = medName.trim();
    if (!name) { setError('Please type the medicine name (step 1).'); return; }
    if (times.some((t) => !/^\d{2}:\d{2}$/.test(t))) { setError('Please choose the time for every dose (step 4).'); return; }
    if (new Set(times).size !== times.length) { setError('Each dose needs a different time.'); return; }
    const schedule = times.map((t, i) => ({ time: t, note: plan.notes ? plan.notes[i] : FOOD.find((f) => f.key === mealRule)?.label }));

    // the pack count comes from the photo or the AI, never typed: a photo's count is sent, otherwise the server finds it
    const parsedDuration = courseMode === 'fixed' ? Number(durationDays) : null;
    if (courseMode === 'fixed' && (!Number.isInteger(parsedDuration) || parsedDuration < 1 || parsedDuration > 365)) {
      setError('Enter how many days this prescription lasts (e.g. 5 days), or choose Ongoing / Confirm later.');
      return;
    }
    const parsedQty = quantityText.trim() !== '' ? Number(quantityText) : (Number((scan?.medicines?.[picked] ?? scan?.draft)?.packSize?.count) || 0);
    const payload = {
      name,
      ...(doseText ? { dose: doseText } : {}),
      frequency: frequency.toLowerCase(),
      route: form === 'Tablet' || form === 'Capsule' ? 'oral' : 'other',
      schedule,
      ...(startedOn ? { startedOn } : {}),
      ...(courseMode === 'fixed' && parsedDuration ? { durationDays: parsedDuration, courseType: 'fixed', durationConfirmed: true } : { courseType: courseMode, durationConfirmed: courseMode === 'ongoing' }),
      ...(parsedQty > 0 ? { prescribedQuantity: parsedQty, supply: { remaining: parsedQty, perDose: 1, unit: form.toLowerCase() } } : {}),
    };

    setSaving(true);
    try {
      await api.createCareMedication(payload);
    } catch (err) {
      setError(err?.message || 'Could not save the medicine. Please try again.');
      setSaving(false);
      return;
    }
    setSaving(false);
    if (onAddSuccess) onAddSuccess({ name, dosage: doseText, form, frequency, time: times.map(to12h).join(', '), mealRule });
    // start fresh next time
    setMedName(''); setDosage(''); setCustomDose(''); setScan(null); setDurationDays(''); setQuantityText(''); setCourseMode('fixed'); chooseFrequency('Once Daily');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 animate-fade-in select-none">
      <div className="bg-[#FAF8FF] text-[#131b2e] w-full max-w-[420px] h-[94vh] max-h-[860px] rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden relative">
        {/* Header */}
        <header className="shrink-0 bg-white px-4 h-14 flex items-center space-x-2.5 border-b border-slate-100">
          <button
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-800 transition cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">arrow_back</span>
          </button>
          <h1 className="text-sm font-bold text-slate-900 leading-tight">Add a Medicine</h1>
        </header>

        <main className="flex-1 overflow-y-auto px-4 pt-3 pb-4 space-y-2.5 no-scrollbar">
          {/* Two clear ways to start */}
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => { setMode('scan'); choose('camera'); }}
              className={`rounded-2xl p-3 border text-center transition active:scale-95 cursor-pointer ${mode === 'scan' ? 'bg-[#97E432] border-[#7cc81f] text-slate-950' : 'bg-white border-slate-200 text-slate-800'}`}
            >
              <span className="material-symbols-outlined text-[28px] block">photo_camera</span>
              <span className="text-xs font-bold block leading-tight mt-1">Scan the label</span>
              <span className="text-[10px] font-semibold block opacity-80">Use the camera</span>
            </button>
            <button
              onClick={() => setMode('manual')}
              className={`rounded-2xl p-3 border text-center transition active:scale-95 cursor-pointer ${mode === 'manual' ? 'bg-[#97E432] border-[#7cc81f] text-slate-950' : 'bg-white border-slate-200 text-slate-800'}`}
            >
              <span className="material-symbols-outlined text-[28px] block">edit_note</span>
              <span className="text-xs font-bold block leading-tight mt-1">Type it myself</span>
              <span className="text-[10px] font-semibold block opacity-80">Fill in the steps</span>
            </button>
          </div>

          {/* Scan result */}
          {mode === 'scan' && (
            <section className="bg-white rounded-2xl p-3.5 border border-amber-200 space-y-2.5">
              {scanning && <p className="text-sm font-bold text-slate-800">Reading your file… please wait</p>}
              {!scanning && !scan && (
                <>
                  <p className="text-xs font-semibold text-slate-700">Take a photo of the medicine box or label, or choose a photo or a PDF prescription from your phone.</p>
                  <button onClick={() => choose('camera')} className="w-full py-3 rounded-2xl bg-neutral-900 text-white font-bold text-sm active:scale-95 transition cursor-pointer">
                    Open camera
                  </button>
                  <button onClick={() => choose('document')} className="w-full py-2.5 rounded-2xl bg-white border border-slate-300 text-slate-800 font-bold text-xs cursor-pointer">
                    Upload a photo or PDF
                  </button>
                </>
              )}
              {!scanning && scan && (
                <>
                  <p className="text-xs font-bold text-slate-900">{scan.message}</p>

                  {(scan.medicines ?? []).length > 1 && (
                    <div className="flex flex-wrap gap-2">
                      {scan.medicines.map((m, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => pickMedicine(i)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${picked === i ? 'bg-[#97E432] text-slate-950 ring-2 ring-[#7cc81f]' : 'bg-slate-100 text-slate-700'}`}
                        >
                          {m.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {(() => {
                    const d = scan.medicines?.[picked] ?? scan.draft;
                    return d ? (
                      <div className="bg-slate-50 rounded-2xl p-3 border border-slate-200 space-y-0.5">
                        <div className="text-[10px] font-bold text-slate-500 uppercase">We read this</div>
                        <div className="text-sm font-black text-slate-900">{d.name || 'Name not read'}</div>
                        <div className="text-xs font-semibold text-slate-700">
                          {[d.strength && `${d.strength.value} ${d.strength.unit}`, d.form].filter(Boolean).join(' · ') || 'Strength not read'}
                        </div>
                        {d.quantity != null && <div className="text-xs font-bold text-emerald-800">{d.quantity} {d.form || 'tablet'}s in this pack</div>}
                        {d.frequency && <div className="text-xs font-semibold text-slate-700">{d.frequency.label}{d.mealRule ? ` · ${String(d.mealRule).replace('_', ' ')}` : ''}</div>}
                        {d.expiry && <div className="text-xs font-semibold text-slate-700">Expires {String(d.expiry.month).padStart(2, '0')}/{d.expiry.year}</div>}
                      </div>
                    ) : null;
                  })()}

                  {((scan.medicines?.[picked]?.checks) ?? scan.checks ?? []).map((c, i) => (
                    <p key={i} className="text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">{c.message}</p>
                  ))}
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => choose('camera')} className="py-2.5 rounded-2xl bg-white border border-slate-300 text-slate-800 font-bold text-xs cursor-pointer">Camera again</button>
                    <button onClick={() => choose('document')} className="py-2.5 rounded-2xl bg-white border border-slate-300 text-slate-800 font-bold text-xs cursor-pointer">Choose a file</button>
                  </div>
                  <p className="text-[11px] font-semibold text-slate-600">Please check the steps below against the label before saving.</p>
                </>
              )}
            </section>
          )}

          <Step n="1" title="What is the medicine called?">
            <input
              type="text"
              value={medName}
              placeholder="For example: Metformin"
              onChange={(e) => setMedName(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-bold text-slate-900 focus:outline-none focus:border-[#7cc81f]"
            />
          </Step>

          <Step n="2" title="How strong is it? (the mg on the label)">
            <div className="grid grid-cols-2 gap-2">
              {[...DOSE_CHOICES, 'Other'].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setDosage(dosage === s ? '' : s)}
                  className={`py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${dosage === s ? 'bg-[#97E432] text-slate-950 ring-2 ring-[#7cc81f]' : 'bg-slate-50 border border-slate-200 text-slate-700'}`}
                >
                  {s === 'Other' ? 'Other…' : s}
                </button>
              ))}
            </div>
            {dosage === 'Other' && (
              <input
                type="text"
                value={customDose}
                onChange={(e) => setCustomDose(e.target.value)}
                placeholder="For example: 5 mg"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-bold text-slate-900 focus:outline-none focus:border-[#7cc81f]"
              />
            )}
            <p className="text-[11px] font-semibold text-slate-500">You can skip this if you are not sure.</p>
          </Step>

          <Step n="3" title="What kind is it?">
            <div className="grid grid-cols-2 gap-2">
              {FORMS.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setForm(f)}
                  className={`py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${form === f ? 'bg-neutral-900 text-white' : 'bg-slate-50 border border-slate-200 text-slate-700'}`}
                >
                  {f}
                </button>
              ))}
            </div>
          </Step>

          <Step n="4" title="How many times a day?">
            <div className="grid grid-cols-1 gap-2.5">
              {Object.entries(FREQUENCIES).map(([key, f]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => chooseFrequency(key)}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold text-left transition cursor-pointer flex items-center justify-between ${frequency === key ? 'bg-emerald-600 text-white' : 'bg-slate-50 border border-slate-200 text-slate-800'}`}
                >
                  <span>{f.title}</span>
                  {frequency === key && <span className="material-symbols-outlined text-[18px]">check_circle</span>}
                </button>
              ))}
            </div>

            <div className="space-y-2 pt-1">
              <div className="text-xs font-bold text-slate-800">At what time?</div>
              {times.map((value, index) => (
                <label key={index} className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-xs font-bold text-slate-900">{plan.labels[index]}</div>
                    <div className="text-[11px] font-semibold text-slate-500">{value ? to12h(value) : 'Choose a time'}</div>
                  </div>
                  <input
                    type="time"
                    value={value}
                    onChange={(e) => setTimeAt(index, e.target.value)}
                    className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-bold text-slate-900 focus:outline-none focus:border-[#7cc81f]"
                  />
                </label>
              ))}
            </div>
          </Step>

          <Step n="5" title="Before or after food?">
            <div className="grid grid-cols-2 gap-2">
              {FOOD.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setMealRule(f.key)}
                  className={`py-2.5 rounded-xl font-bold text-xs transition cursor-pointer flex flex-col items-center space-y-1 ${mealRule === f.key ? 'bg-[#97E432] text-slate-950 ring-2 ring-[#7cc81f]' : 'bg-slate-50 border border-slate-200 text-slate-700'}`}
                >
                  <span className="material-symbols-outlined text-[20px]">{f.icon}</span>
                  <span>{f.label}</span>
                </button>
              ))}
            </div>
            {plan.notes && <p className="text-[11px] font-semibold text-slate-500">Each dose is marked: {plan.notes.join(', ').toLowerCase()}.</p>}
          </Step>

          <Step n="6" title="How long is this prescribed for?">
            <div className="grid grid-cols-3 gap-2">
              {[
                { key: 'fixed', label: 'Fixed days' },
                { key: 'ongoing', label: 'Ongoing' },
                { key: 'unconfirmed', label: 'Ask me later' },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setCourseMode(opt.key)}
                  className={`py-2 px-2 rounded-xl text-[11px] font-bold transition cursor-pointer ${courseMode === opt.key ? 'bg-neutral-900 text-white' : 'bg-slate-50 border border-slate-200 text-slate-700'}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {courseMode === 'fixed' && (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap gap-1.5">
                  {[3, 5, 7, 10, 14, 30].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDurationDays(String(d))}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${Number(durationDays) === d ? 'bg-[#97E432] text-neutral-950' : 'bg-slate-100 text-slate-700'}`}
                    >
                      {d} days
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[10px] font-bold text-slate-600 block mb-0.5">Total days</span>
                    <input
                      type="number"
                      min="1"
                      max="365"
                      value={durationDays}
                      onChange={(e) => setDurationDays(e.target.value)}
                      placeholder="e.g. 5"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] font-bold text-slate-600 block mb-0.5">Start date</span>
                    <input
                      type="date"
                      value={startedOn}
                      onChange={(e) => setStartedOn(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900"
                    />
                  </label>
                </div>
              </div>
            )}
            <label className="block pt-1">
              <span className="text-[10px] font-bold text-slate-600 block mb-0.5">Available / prescribed quantity (optional)</span>
              <input
                type="number"
                min="0"
                max="10000"
                value={quantityText}
                onChange={(e) => setQuantityText(e.target.value)}
                placeholder={`e.g. ${courseMode === 'fixed' && Number(durationDays) > 0 ? Number(durationDays) * times.length : 15}`}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900"
              />
            </label>
          </Step>

          <section className="bg-lime-50 rounded-2xl p-3.5 border border-lime-200 flex items-start space-x-2.5">
            <span className="material-symbols-outlined text-[20px] text-emerald-700">inventory_2</span>
            <div>
              <h5 className="text-xs font-bold text-neutral-900">We count the tablets for you</h5>
              <p className="text-[11px] text-neutral-600 leading-snug mt-0.5">
                {(() => {
                  const ps = (scan?.medicines?.[picked] ?? scan?.draft)?.packSize;
                  if (ps) return `${ps.count} ${form.toLowerCase()}s in this pack (${ps.source === 'printed' ? 'read from the pack' : 'usual pack size, found by AI'}). It goes down each time you take one, and we warn you before it runs out.`;
                  return 'When you save, FitSure finds how many tablets a normal pack of this medicine holds. It goes down each time you take one, and we warn you before it runs out. You do not need to type it.';
                })()}
              </p>
            </div>
          </section>

          <div className="bg-amber-50 rounded-2xl p-3.5 border border-amber-200 flex items-start space-x-2.5">
            <span className="material-symbols-outlined text-[20px] text-amber-700">shield</span>
            <div>
              <h5 className="text-xs font-bold text-amber-950">Ask your pharmacist too</h5>
              <p className="text-[11px] font-medium text-amber-900 leading-snug">
                {scan?.interactionCheck?.reason || 'FitSure does not check if medicines are safe together. Please ask your pharmacist or doctor.'}
              </p>
            </div>
          </div>
        </main>

        {/* Save */}
        <footer className="shrink-0 bg-white border-t border-slate-100 p-3.5 space-y-2">
          {error && <p className="text-xs font-bold text-red-700 text-center">{error}</p>}
          <button
            onClick={handleSave}
            disabled={saving}
            className="w-full py-3 rounded-2xl bg-[#97E432] hover:bg-limeAccent text-slate-950 font-black text-sm shadow-glow-lime flex items-center justify-center space-x-2 active:scale-95 transition cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">add_task</span>
            <span>{saving ? 'Saving…' : 'Save this medicine'}</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
