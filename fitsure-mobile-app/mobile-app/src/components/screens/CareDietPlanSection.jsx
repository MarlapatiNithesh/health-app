import React, { useEffect, useState } from 'react';
import { api } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';

const PREF_OPTIONS = [
  { key: 'veg', label: 'Veg' },
  { key: 'egg', label: 'Egg' },
  { key: 'non_veg', label: 'Non-Veg' },
];

const SHORT_TIME = (hhmm) => {
  if (!hhmm) return '';
  const [hStr, mStr] = String(hhmm).split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
};

export function CareDietPlanSection({ onToast }) {
  const [open, setOpen] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState('all');
  const [saving, setSaving] = useState(false);
  const [loggingSlot, setLoggingSlot] = useState(null);
  const [loggedSlots, setLoggedSlots] = useState({});
  const [manualForm, setManualForm] = useState({
    calorieTarget: '',
    proteinG: '',
    carbsG: '',
    fatG: '',
    fiberG: '',
    waterTargetGlasses: '8',
  });

  const { data, loading, reload } = useLiveData(async () => api.getNutritionPlans());

  const current = data?.current ?? {};
  const day = data?.day ?? {};
  const dietPlan = day?.dietPlan ?? {};
  const plans = data?.plans ?? [];
  const categories = data?.categories ?? [
    { key: 'all', label: 'All Plans (12)' },
    { key: 'clinical', label: 'Clinical & Organ Care' },
    { key: 'acute', label: 'Fever & Recovery' },
    { key: 'fitness', label: 'Body & Wellness' },
  ];
  const timeline = dietPlan?.timelineRoadmap ?? [];
  const dietaryPref = current?.dietaryPreference ?? dietPlan?.dietaryPreference ?? 'veg';
  const targetMode = current?.targetMode ?? dietPlan?.targetMode ?? 'auto';
  const activeKey = current?.activeDietPlanKey ?? dietPlan?.activeDietPlanKey ?? null;

  useEffect(() => {
    const m = current?.manualMacroTargets ?? current?.macroTargets ?? dietPlan?.macroTargets ?? {};
    const kcal = current?.manualCalorieTarget ?? current?.calorieTarget ?? dietPlan?.calorieTarget ?? '';
    setManualForm({
      calorieTarget: kcal !== '' && kcal != null ? String(Math.round(Number(kcal))) : '',
      proteinG: m?.proteinG != null ? String(Math.round(Number(m.proteinG))) : '',
      carbsG: m?.carbsG != null ? String(Math.round(Number(m.carbsG))) : '',
      fatG: m?.fatG != null ? String(Math.round(Number(m.fatG))) : '',
      fiberG: m?.fiberG != null ? String(Math.round(Number(m.fiberG))) : '28',
      waterTargetGlasses: String(current?.waterTargetGlasses ?? dietPlan?.waterTargetGlasses ?? 8),
    });
  }, [current?.calorieTarget, current?.manualCalorieTarget, current?.targetMode, current?.activeDietPlanKey, current?.waterTargetGlasses]);

  const notifySync = () => {
    window.dispatchEvent(new Event('fitsure:care-updated'));
  };

  const handleSelectPreset = async (planKey) => {
    setSaving(true);
    try {
      await api.saveNutritionPlan({
        mode: 'preset',
        planKey,
        dietaryPreference: dietaryPref,
      });
      setModalOpen(false);
      setManualOpen(false);
      notifySync();
      await reload();
      const picked = plans.find((p) => p.key === planKey);
      onToast?.(`✓ Applied ${picked?.title || 'diet plan'} targets & roadmap`);
    } catch (err) {
      onToast?.(err?.message || 'Could not update diet plan');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePreference = async (prefKey) => {
    if (prefKey === dietaryPref || saving) return;
    setSaving(true);
    try {
      if (targetMode === 'preset' && activeKey) {
        await api.saveNutritionPlan({ mode: 'preset', planKey: activeKey, dietaryPreference: prefKey });
      } else if (targetMode === 'manual') {
        await api.saveNutritionPlan({ mode: 'manual', dietaryPreference: prefKey });
      } else {
        await api.saveNutritionPlan({ mode: 'auto', dietaryPreference: prefKey });
      }
      notifySync();
      await reload();
      onToast?.(`Switched meal suggestions to ${PREF_OPTIONS.find((p) => p.key === prefKey)?.label}`);
    } catch (err) {
      onToast?.(err?.message || 'Could not update food preference');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveManual = async (e) => {
    e.preventDefault();
    const p = Number(manualForm.proteinG);
    const c = Number(manualForm.carbsG);
    const f = Number(manualForm.fatG);
    const fib = Number(manualForm.fiberG || 28);
    const water = Number(manualForm.waterTargetGlasses || 8);
    let kcal = Number(manualForm.calorieTarget);
    if (!Number.isFinite(p) || p < 20 || !Number.isFinite(c) || c < 20 || !Number.isFinite(f) || f < 10) {
      onToast?.('Enter valid Protein (>=20g), Carbs (>=20g), and Fat (>=10g) targets.');
      return;
    }
    if (!Number.isFinite(kcal) || kcal < 800) {
      kcal = Math.round(p * 4 + c * 4 + f * 9);
    }
    setSaving(true);
    try {
      await api.saveNutritionPlan({
        mode: 'manual',
        dietaryPreference: dietaryPref,
        calorieTarget: Math.round(kcal),
        waterTargetGlasses: Math.min(24, Math.max(4, Math.round(water))),
        macroTargets: {
          proteinG: Math.round(p),
          carbsG: Math.round(c),
          fatG: Math.round(f),
          fiberG: Math.min(100, Math.max(5, Math.round(fib))),
        },
      });
      setManualOpen(false);
      notifySync();
      await reload();
      onToast?.(`✓ Saved manual targets (${Math.round(kcal)} kcal · ${Math.round(p)}g P)`);
    } catch (err) {
      onToast?.(err?.message || 'Could not save manual targets');
    } finally {
      setSaving(false);
    }
  };

  const handleResetAuto = async () => {
    setSaving(true);
    try {
      await api.saveNutritionPlan({ mode: 'auto', dietaryPreference: dietaryPref });
      setManualOpen(false);
      notifySync();
      await reload();
      onToast?.('Reset to FitSure auto-calculated targets');
    } catch (err) {
      onToast?.(err?.message || 'Could not reset targets');
    } finally {
      setSaving(false);
    }
  };

  const handleLogSlot = async (slot) => {
    setLoggingSlot(slot.slotKey);
    try {
      const res = await api.logNutritionMeal({
        mealType: slot.mealType,
        title: slot.title,
        calories: slot.targetCalories,
        proteinG: slot.macroTargets?.proteinG ?? 0,
        carbsG: slot.macroTargets?.carbsG ?? 0,
        fatG: slot.macroTargets?.fatG ?? 0,
        fiberG: slot.macroTargets?.fiberG ?? 0,
        notes: `Logged from ${slot.label} roadmap`,
        source: 'manual',
      });
      setLoggedSlots((prev) => ({ ...prev, [slot.slotKey]: true }));
      notifySync();
      await reload();
      const warn = res?.warnings?.[0]?.message;
      onToast?.(warn ? `Logged ${slot.label} · ${warn}` : `✓ ${slot.label} logged (${slot.targetCalories} kcal)`);
    } catch (err) {
      onToast?.(err?.message || 'Could not log meal');
    } finally {
      setLoggingSlot(null);
    }
  };

  const energy = day?.energy ?? {};
  const macros = day?.macros ?? {};
  const consumedKcal = Math.round(energy.consumedKcal ?? 0);
  const targetKcal = Math.round(energy.targetKcal ?? dietPlan.calorieTarget ?? 0);
  const pct = targetKcal > 0 ? Math.min(100, Math.round((consumedKcal / targetKcal) * 100)) : 0;

  const loggedByType = new Set(
    (day?.sections ?? []).filter((s) => (s.meals?.length ?? 0) > 0).map((s) => s.mealType),
  );

  const visiblePlans = activeCategory === 'all'
    ? plans
    : plans.filter((p) => p.category === activeCategory);

  const headerTitle = targetMode === 'preset' && dietPlan.activeDietPlanTitle
    ? dietPlan.activeDietPlanTitle
    : targetMode === 'manual'
      ? 'Custom Manual Diet Targets'
      : 'Personalized Diet Plan & Roadmap';

  const heroImage = dietPlan?.heroImage || '/images/diets/dash-balanced-thali.jpg';

  return (
    <>
      <section className="rounded-2xl shadow-soft border bg-white border-neutral-100 overflow-hidden">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="w-full flex items-center justify-between gap-2 px-3.5 py-3 cursor-pointer text-left"
        >
          <div className="min-w-0">
            <h4 className="text-xs font-bold text-neutral-900 truncate">🥗 Therapeutic Diet & Meal Roadmap</h4>
            <p className="text-[10px] font-semibold text-neutral-500 truncate mt-0.5">
              {loading && !data ? 'Loading diet targets...' : `${headerTitle}${targetKcal ? ` · ${targetKcal} kcal` : ''}`}
            </p>
          </div>
          <span className="flex items-center gap-2 text-[10px] font-semibold text-neutral-500 shrink-0">
            {targetKcal > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-limeSoft text-emerald-950 font-extrabold">
                {pct}% today
              </span>
            )}
            <span>{open ? '▲' : '▼'}</span>
          </span>
        </button>

        {open && (
          <div className="px-3.5 pb-4 space-y-3 border-t border-neutral-100 pt-3">
            {/* Active Diet Plan Overview Banner */}
            <div className="rounded-2xl bg-limeSoft/70 border border-limeBright/30 p-3 space-y-2.5">
              <div className="flex items-start gap-3">
                <img
                  src={heroImage}
                  alt={headerTitle}
                  className="w-14 h-14 rounded-xl object-cover border border-white shadow-sm shrink-0 bg-white"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-900">
                      {targetMode === 'preset' ? 'Active Condition Plan' : targetMode === 'manual' ? 'Manual Targets Mode' : 'Auto Personalized'}
                    </span>
                    {dietPlan.activeDietPlanBadge && (
                      <span className="text-[9px] font-extrabold px-2 py-0.5 rounded-full bg-white text-emerald-900 border border-emerald-200 shrink-0">
                        {dietPlan.activeDietPlanBadge}
                      </span>
                    )}
                  </div>
                  <h5 className="text-sm font-black text-neutral-900 leading-snug mt-0.5">{headerTitle}</h5>
                  <p className="text-[11px] font-semibold text-neutral-600 mt-0.5">
                    {consumedKcal} / {targetKcal || '—'} kcal today
                    {dietPlan.evidenceSource ? ` · ${dietPlan.evidenceSource}` : ''}
                  </p>
                </div>
              </div>

              {/* 4 Macro Pill Strip */}
              <div className="grid grid-cols-5 gap-1.5 bg-white/85 rounded-xl p-2 text-center border border-emerald-100">
                {[
                  ['Protein', `${Math.round(macros?.protein?.grams ?? 0)}g`, macros?.protein?.targetGrams ?? dietPlan?.macroTargets?.proteinG],
                  ['Carbs', `${Math.round(macros?.carbs?.grams ?? 0)}g`, macros?.carbs?.targetGrams ?? dietPlan?.macroTargets?.carbsG],
                  ['Fat', `${Math.round(macros?.fat?.grams ?? 0)}g`, macros?.fat?.targetGrams ?? dietPlan?.macroTargets?.fatG],
                  ['Fiber', `${Math.round(macros?.fiber?.grams ?? 0)}g`, macros?.fiber?.targetGrams ?? dietPlan?.macroTargets?.fiberG],
                  ['Water', `${day?.water?.glasses ?? 0}`, `${dietPlan?.waterTargetGlasses ?? 8} gl`],
                ].map(([label, val, goal]) => (
                  <div key={label} className="min-w-0">
                    <span className="block text-[9px] font-bold text-neutral-400 uppercase">{label}</span>
                    <span className="block text-[11px] font-black text-neutral-900 truncate">{val}</span>
                    {goal != null && (
                      <span className="block text-[9px] font-semibold text-neutral-500 truncate">/{String(goal).includes('gl') ? goal : `${Math.round(goal)}g`}</span>
                    )}
                  </div>
                ))}
              </div>

              {/* Action Buttons + Dietary Preference Switcher */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(true)}
                  className="flex-1 min-w-[140px] py-2 px-3 rounded-xl bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-bold text-xs shadow-glow-lime flex items-center justify-center gap-1 active:scale-95 transition cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">restaurant_menu</span>
                  <span>Choose Diet Plan (12)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setManualOpen((v) => !v)}
                  className="py-2 px-3 rounded-xl bg-white border border-neutral-200 text-neutral-900 font-bold text-xs shadow-xs flex items-center gap-1 active:scale-95 transition cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">tune</span>
                  <span>{manualOpen ? 'Close Manual' : 'Manual Targets'}</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[10px] font-bold text-neutral-600">Food preference:</span>
                <div className="inline-flex bg-white rounded-xl p-0.5 border border-neutral-200">
                  {PREF_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      disabled={saving}
                      onClick={() => handleChangePreference(opt.key)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                        dietaryPref === opt.key
                          ? 'bg-neutral-900 text-white'
                          : 'text-neutral-600 hover:text-neutral-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Inline Manual Targets Editor */}
            {manualOpen && (
              <form onSubmit={handleSaveManual} className="rounded-2xl bg-neutral-50 border border-neutral-200 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <h5 className="text-xs font-black text-neutral-900">Set Your Own Manual Targets</h5>
                    <p className="text-[10px] text-neutral-500">Saved untouched — meal suggestions dynamically match your numbers.</p>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleResetAuto}
                    className="text-[10px] font-bold text-emerald-800 underline cursor-pointer shrink-0"
                  >
                    Use Auto
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {[
                    ['Calories (kcal)', 'calorieTarget', '1850'],
                    ['Protein (g)', 'proteinG', '110'],
                    ['Carbs (g)', 'carbsG', '190'],
                    ['Fat (g)', 'fatG', '55'],
                    ['Fiber (g)', 'fiberG', '30'],
                    ['Water (glasses)', 'waterTargetGlasses', '8'],
                  ].map(([lbl, key, ph]) => (
                    <label key={key} className="block">
                      <span className="text-[10px] font-bold text-neutral-600 block mb-0.5">{lbl}</span>
                      <input
                        type="number"
                        min="1"
                        placeholder={ph}
                        value={manualForm[key]}
                        onChange={(e) => setManualForm((f) => ({ ...f, [key]: e.target.value }))}
                        className="w-full rounded-xl border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-bold text-neutral-900 focus:outline-none focus:border-emerald-500"
                      />
                    </label>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const k = Math.round(
                        (Number(manualForm.proteinG) || 0) * 4 +
                        (Number(manualForm.carbsG) || 0) * 4 +
                        (Number(manualForm.fatG) || 0) * 9,
                      );
                      if (k > 0) setManualForm((f) => ({ ...f, calorieTarget: String(k) }));
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-neutral-200 text-[10px] font-bold text-neutral-700 cursor-pointer"
                  >
                    Calc kcal from macros
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-1.5 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-xs shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save Manual Targets'}
                  </button>
                </div>
              </form>
            )}

            {/* Clinical Safety & Contraindication Banner */}
            {(dietPlan?.prescriptionNotes?.length > 0 || dietPlan?.foodsToLimit?.length > 0) && (
              <div className="rounded-2xl bg-[#FFF0ED] border border-red-200/80 p-3 space-y-1.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-[#D94833] block">
                  Safety & Clinical Guidance
                </span>
                {dietPlan.prescriptionNotes?.slice(0, 3).map((note, idx) => (
                  <p key={idx} className="text-[11px] font-semibold text-neutral-800 leading-snug">
                    ⚠️ {note}
                  </p>
                ))}
                {dietPlan.foodsToLimit?.length > 0 && (
                  <p className="text-[10px] font-semibold text-[#D94833]">
                    Limit: {dietPlan.foodsToLimit.slice(0, 2).join(' · ')}
                  </p>
                )}
              </div>
            )}

            {/* 7-Node Visual Meal Timeline Roadmap */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <h5 className="text-xs font-black text-neutral-900">Daily Meal Timeline Roadmap</h5>
                <span className="text-[10px] font-bold text-neutral-500">{timeline.length} stops · Tap + Log</span>
              </div>

              <div className="relative pl-4 space-y-2.5 before:content-[''] before:absolute before:left-[6px] before:top-2 before:bottom-2 before:w-[2px] before:bg-lime-300/80">
                {timeline.map((slot) => {
                  const isMainSlotDone =
                    (['breakfast', 'lunch', 'dinner'].includes(slot.slotKey) && loggedByType.has(slot.mealType)) ||
                    Boolean(loggedSlots[slot.slotKey]);
                  const isBusy = loggingSlot === slot.slotKey;
                  return (
                    <div key={slot.slotKey} className="relative">
                      <span
                        className={`absolute -left-4 top-3.5 w-3.5 h-3.5 rounded-full border-2 border-white shadow-xs ${
                          isMainSlotDone ? 'bg-emerald-600' : 'bg-[#97E432]'
                        }`}
                      />
                      <div className={`rounded-2xl border p-2.5 transition ${isMainSlotDone ? 'bg-emerald-50/50 border-emerald-200' : 'bg-white border-neutral-100 shadow-xs'}`}>
                        <div className="flex items-start gap-2.5">
                          <img
                            src={slot.image || '/images/diets/dash-balanced-thali.jpg'}
                            alt={slot.label}
                            className="w-12 h-12 rounded-xl object-cover border border-neutral-100 shrink-0 bg-neutral-100"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[11px] font-black text-neutral-900">{slot.label}</span>
                                <span className="text-[10px] font-semibold text-neutral-400 shrink-0">
                                  {SHORT_TIME(slot.start)}
                                </span>
                              </div>
                              <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full shrink-0 ${
                                isMainSlotDone ? 'bg-emerald-100 text-emerald-800' : 'bg-limeSoft text-emerald-950'
                              }`}>
                                {isMainSlotDone ? 'Logged ✓' : `${slot.targetCalories} kcal`}
                              </span>
                            </div>

                            <p className="text-[11px] font-semibold text-neutral-800 leading-snug mt-1">
                              {slot.title}
                            </p>

                            <div className="flex items-center justify-between gap-2 mt-1.5">
                              <div className="flex flex-wrap items-center gap-1 text-[9px] font-bold text-neutral-500">
                                <span className="px-1.5 py-0.5 rounded-md bg-neutral-100 text-neutral-700">{slot.macroTargets?.proteinG ?? 0}g P</span>
                                <span className="px-1.5 py-0.5 rounded-md bg-neutral-100 text-neutral-700">{slot.macroTargets?.carbsG ?? 0}g C</span>
                                <span className="px-1.5 py-0.5 rounded-md bg-neutral-100 text-neutral-700">{slot.macroTargets?.fatG ?? 0}g F</span>
                                {slot.macroTargets?.fiberG > 0 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-neutral-100 text-neutral-700">{slot.macroTargets.fiberG}g Fib</span>
                                )}
                              </div>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleLogSlot(slot)}
                                className="px-2.5 py-1 rounded-lg bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-bold text-[10px] shrink-0 active:scale-95 transition cursor-pointer disabled:opacity-50"
                              >
                                {isBusy ? '...' : isMainSlotDone ? '+ Again' : '+ Log'}
                              </button>
                            </div>
                            {slot.tip && (
                              <p className="text-[10px] text-emerald-800 font-medium mt-1">💡 {slot.tip}</p>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Diet Plan Selector Modal (12 Therapeutic & Goal Plans + Manual Mode) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-appBg w-full max-w-[430px] max-h-[88vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-neutral-200">
            <header className="bg-white px-4 py-3.5 border-b border-neutral-100 flex items-center justify-between gap-2 shrink-0">
              <div>
                <h3 className="text-sm font-black text-neutral-900">Choose Your Diet Plan</h3>
                <p className="text-[11px] font-medium text-neutral-500">Medical, organ care & fitness plans or manual targets</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-700 cursor-pointer"
                aria-label="Close diet plans"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </header>

            {/* Category + Veg Preference Filter Bar */}
            <div className="bg-white px-4 py-2.5 border-b border-neutral-100 space-y-2 shrink-0">
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                {categories.map((cat) => (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setActiveCategory(cat.key)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap cursor-pointer transition ${
                      activeCategory === cat.key
                        ? 'bg-neutral-900 text-white'
                        : 'bg-neutral-100 text-neutral-700'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => { setModalOpen(false); setManualOpen(true); setOpen(true); }}
                  className="text-[11px] font-extrabold text-emerald-900 bg-limeSoft px-3 py-1 rounded-full border border-emerald-200 cursor-pointer"
                >
                  ✏️ Enter Manual Targets Instead
                </button>
                <div className="inline-flex bg-neutral-100 rounded-lg p-0.5">
                  {PREF_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      disabled={saving}
                      onClick={() => handleChangePreference(opt.key)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer ${
                        dietaryPref === opt.key ? 'bg-white text-neutral-900 shadow-xs' : 'text-neutral-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Plan List */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
              {visiblePlans.map((p) => {
                const isSelected = targetMode === 'preset' && activeKey === p.key;
                return (
                  <div
                    key={p.key}
                    className={`rounded-2xl p-3 bg-white border transition space-y-2 ${
                      isSelected ? 'border-emerald-500 ring-2 ring-[#97E432]/60' : 'border-neutral-100 shadow-soft'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <img
                        src={p.heroImage}
                        alt={p.title}
                        className="w-16 h-16 rounded-xl object-cover border border-neutral-100 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-limeSoft text-emerald-950">
                            {p.badge}
                          </span>
                          <span className="text-[11px] font-black text-neutral-900 shrink-0">{p.calorieTarget} kcal</span>
                        </div>
                        <h4 className="text-sm font-black text-neutral-900 mt-1 leading-tight">{p.title}</h4>
                        <p className="text-[11px] text-neutral-600 leading-snug mt-0.5">{p.summary}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-neutral-100">
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-bold text-neutral-600">
                        <span>P {p.macroTargets?.proteinG}g</span>
                        <span>· C {p.macroTargets?.carbsG}g</span>
                        <span>· F {p.macroTargets?.fatG}g</span>
                        <span>· Fib {p.macroTargets?.fiberG}g</span>
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSelectPreset(p.key)}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer active:scale-95 transition shrink-0 ${
                          isSelected
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#97E432] hover:bg-limeAccent text-neutral-950'
                        }`}
                      >
                        {isSelected ? 'Active ✓' : 'Select Plan'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
