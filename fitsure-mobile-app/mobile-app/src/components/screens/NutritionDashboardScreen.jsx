import React, { useRef, useState } from 'react';
import { api, localDateKey } from '../../services/api';
import { useLiveData } from '../../hooks/useLiveData';
import { to12h } from '../../utils/clock';
import { useDialog } from '../common/AppDialog';

// Meal log: pick a day (today, yesterday, the day before, or any date from the calendar)
// and see the food photos taken that day with what was on the plate and its nutrition.
const dayKey = (offset) => { const d = new Date(); d.setDate(d.getDate() - offset); return localDateKey(d); };
const niceDate = (key) => new Date(`${key}T00:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

export default function NutritionDashboardScreen({ onOpenScreen }) {
  const { confirm } = useDialog();
  const [selectedDate, setSelectedDate] = useState(() => localDateKey());
  const [toastMessage, setToastMessage] = useState('');
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [quickResults, setQuickResults] = useState([]);
  const [searchingFood, setSearchingFood] = useState(false);
  const [loggingFood, setLoggingFood] = useState(false);
  const [manualForm, setManualForm] = useState({ title: '', calories: '', proteinG: '', carbsG: '', fatG: '' });
  const dateRef = useRef(null);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3200);
  };

  const { data: day, error, reload } = useLiveData(() => api.getNutritionDay(selectedDate), [selectedDate], { cacheKey: `nutrition_day_${selectedDate}` });

  const today = dayKey(0);
  const isToday = selectedDate === today;
  const quick = [
    { key: dayKey(0), label: 'Today' },
    { key: dayKey(1), label: 'Yesterday' },
    { key: dayKey(2), label: niceDate(dayKey(2)).split(',')[0] },
  ];
  const pickedFromCalendar = !quick.some((q) => q.key === selectedDate);

  const energy = day?.energy ?? {};
  const kcal = Math.round(energy.consumedKcal ?? 0);
  const target = energy.targetKcal ?? null;
  const macros = day?.macros ?? {};
  const dietPlan = day?.dietPlan ?? null;
  const shortfall = dietPlan?.shortfall ?? {};
  // every meal of the day, oldest first
  const meals = (day?.sections ?? []).flatMap((s) => s.meals ?? []).sort((a, b) => new Date(a.loggedAt) - new Date(b.loggedAt));

  const handleDelete = async (meal) => {
    if (!(await confirm({ title: 'Remove this meal?', message: `"${meal.title}" will be taken out of your log.`, confirmLabel: 'Yes, remove it', cancelLabel: 'Keep it', danger: true }))) return;
    try {
      await api.deleteNutritionMeal(meal.id);
      showToast('Meal removed');
      window.dispatchEvent(new Event('fitsure:care-updated'));
      await reload();
    } catch (err) {
      showToast(err.message || 'Could not remove the meal');
    }
  };

  const handleSearchFood = async () => {
    const q = quickQuery.trim();
    if (q.length < 2) { showToast('Type at least 2 letters to search foods'); return; }
    setSearchingFood(true);
    try {
      const res = await api.searchFoodDatabase(q);
      setQuickResults(res?.items ?? []);
      if (!(res?.items?.length)) showToast('No USDA match found — you can enter calories below.');
    } catch (err) {
      showToast(err?.message || 'Could not search food database');
    } finally {
      setSearchingFood(false);
    }
  };

  const handleQuickLogItem = async (item) => {
    setLoggingFood(true);
    try {
      const g = item.servingGrams || 100;
      const saved = await api.logNutritionMeal({
        title: item.name,
        calories: Math.round(((item.calories ?? item.per100g?.calories ?? 0) * g) / 100),
        proteinG: Math.round(((item.proteinG ?? item.per100g?.proteinG ?? 0) * g) / 10) / 10,
        carbsG: Math.round(((item.carbsG ?? item.per100g?.carbsG ?? 0) * g) / 10) / 10,
        fatG: Math.round(((item.fatG ?? item.per100g?.fatG ?? 0) * g) / 10) / 10,
        fiberG: Math.round(((item.fiberG ?? item.per100g?.fiberG ?? 0) * g) / 10) / 10,
        sugarG: Math.round(((item.sugarG ?? item.per100g?.sugarG ?? 0) * g) / 10) / 10,
        sodiumMg: Math.round(((item.sodiumMg ?? item.per100g?.sodiumMg ?? 0) * g) / 100),
        items: [{ name: item.name, grams: g, calories: Math.round(((item.calories ?? 0) * g) / 100) }],
        source: 'manual',
      });
      setQuickOpen(false);
      setQuickQuery(''); setQuickResults([]);
      const warn = saved?.warnings?.[0]?.message;
      showToast(warn ? `Logged · ${warn}` : `✓ Logged ${item.name}`);
      window.dispatchEvent(new Event('fitsure:care-updated'));
      await reload();
    } catch (err) {
      showToast(err?.message || 'Could not log meal');
    } finally {
      setLoggingFood(false);
    }
  };

  const handleManualLog = async (e) => {
    e.preventDefault();
    if (!manualForm.title.trim() || manualForm.calories === '') {
      showToast('Enter meal name and calories.');
      return;
    }
    setLoggingFood(true);
    try {
      const saved = await api.logNutritionMeal({
        title: manualForm.title.trim(),
        calories: Number(manualForm.calories) || 0,
        proteinG: Number(manualForm.proteinG) || 0,
        carbsG: Number(manualForm.carbsG) || 0,
        fatG: Number(manualForm.fatG) || 0,
        source: 'manual',
      });
      setManualForm({ title: '', calories: '', proteinG: '', carbsG: '', fatG: '' });
      setQuickOpen(false);
      const warn = saved?.warnings?.[0]?.message;
      showToast(warn ? `Logged · ${warn}` : '✓ Meal logged');
      window.dispatchEvent(new Event('fitsure:care-updated'));
      await reload();
    } catch (err) {
      showToast(err?.message || 'Could not save meal');
    } finally {
      setLoggingFood(false);
    }
  };

  const handleAddWater = async () => {
    try {
      await api.logNutritionWater(1);
      showToast('💧 +1 glass (250ml) logged');
      window.dispatchEvent(new Event('fitsure:care-updated'));
      await reload();
    } catch (err) {
      showToast(err?.message || 'Could not log water');
    }
  };

  const clock = (iso) => to12h(new Date(iso).toTimeString().slice(0, 5));

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#f8f9fa] text-[#131b2e] flex flex-col font-sans select-none overflow-x-hidden">
      {toastMessage && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white text-xs font-semibold px-4 py-2.5 rounded-full shadow-2xl border border-neutral-700 flex items-center space-x-2 max-w-[90vw]">
          <span className="material-symbols-outlined text-[18px] text-[#97E432]">check_circle</span>
          <span className="truncate">{toastMessage}</span>
        </div>
      )}

      {/* Header: title and the one Log button, on the same row */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-neutral-100 shadow-xs">
        <div className="flex items-center justify-between px-4 h-14">
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={() => onOpenScreen?.('home')} aria-label="Back" className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 hover:bg-slate-200 transition cursor-pointer">
              <span className="material-symbols-outlined text-[18px]">arrow_back</span>
            </button>
            <div>
              <span className="text-xs font-bold text-neutral-900 leading-tight block">Meal Log</span>
              <span className="text-[11px] text-neutral-400 font-medium">Food you have logged</span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {isToday && (
              <button type="button" onClick={() => setQuickOpen((v) => !v)} className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer flex items-center gap-1">
                <span className="material-symbols-outlined text-[16px]">edit_note</span>
                <span>Quick Add</span>
              </button>
            )}
            <button type="button" onClick={() => onOpenScreen?.('food_ocr_scanner')} className="px-3 py-1.5 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-xs shadow-xs active:scale-95 transition cursor-pointer flex items-center space-x-1">
              <span className="material-symbols-outlined text-[16px]">photo_camera</span>
              <span>Photo</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 pt-3 pb-24 space-y-3.5">
        {error && !day && (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-center justify-between">
            <span className="text-xs font-bold text-red-800">Could not reach FitSure. Check your internet.</span>
            <button type="button" onClick={reload} className="px-3 py-1 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer">Try again</button>
          </div>
        )}

        {/* Day row */}
        <div className="flex flex-wrap items-center gap-1.5 relative">
          {quick.map((q) => (
            <button
              key={q.key}
              type="button"
              onClick={() => setSelectedDate(q.key)}
              className={`px-3 py-1.5 rounded-xl text-center transition cursor-pointer ${selectedDate === q.key ? 'bg-[#97E432] text-neutral-950 shadow-glow-lime' : 'bg-white border border-slate-200 text-slate-600'}`}
            >
              <span className="block text-xs font-bold leading-tight">{q.label}</span>
              <span className="block text-[10px] font-medium opacity-70 leading-tight">{niceDate(q.key).replace(/^[A-Za-z]+, /, '')}</span>
            </button>
          ))}
          {pickedFromCalendar && (
            <div className="px-3 py-1.5 rounded-xl text-center bg-[#97E432] text-neutral-950 shadow-glow-lime">
              <span className="block text-xs font-bold leading-tight">{niceDate(selectedDate).split(',')[0]}</span>
              <span className="block text-[10px] font-medium opacity-70 leading-tight">{niceDate(selectedDate).replace(/^[A-Za-z]+, /, '')}</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => (dateRef.current?.showPicker ? dateRef.current.showPicker() : dateRef.current?.click())}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-bold flex items-center space-x-1 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">calendar_month</span>
            <span>Pick date</span>
          </button>
          <input ref={dateRef} type="date" max={today} value={selectedDate} onChange={(e) => e.target.value && setSelectedDate(e.target.value)} className="absolute opacity-0 pointer-events-none w-0 h-0" tabIndex={-1} />
        </div>

        {/* Nutrition for the day */}
        <div className="p-4 rounded-3xl bg-white border border-slate-100 shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">{isToday ? "Today's nutrition" : niceDate(selectedDate)}</span>
              <div className="flex items-baseline gap-1 mt-0.5">
                <span className="text-2xl font-black text-slate-900">{kcal}</span>
                <span className="text-xs font-bold text-slate-400">{target ? `/ ${target} kcal` : 'kcal'}</span>
              </div>
            </div>
            <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
              {meals.length} {meals.length === 1 ? 'meal' : 'meals'}
            </span>
          </div>
          {target && (
            <div className="w-full bg-slate-100 h-2 rounded-full mt-3 overflow-hidden">
              <div className="bg-[#84cc16] h-full rounded-full transition-all duration-500" style={{ width: `${Math.min(100, Math.round((kcal / target) * 100))}%` }}></div>
            </div>
          )}
          <div className="grid grid-cols-5 gap-1 mt-3 pt-3 border-t border-slate-100 text-center">
            {[
              ['Protein', macros.protein?.grams, macros.protein?.targetGrams],
              ['Carbs', macros.carbs?.grams, macros.carbs?.targetGrams],
              ['Fat', macros.fat?.grams, macros.fat?.targetGrams],
              ['Fibre', macros.fiber?.grams, macros.fiber?.targetGrams],
              ['Sugar', day?.sugarG, day?.sugarMaxG],
            ].map(([label, grams, goalG]) => (
              <div key={label}>
                <span className="text-[10px] font-semibold text-slate-400">{label}</span>
                <p className="text-xs font-black text-slate-800 mt-0.5">{Math.round(grams ?? 0)}g</p>
                {goalG != null && <span className="text-[9px] font-semibold text-slate-400">/{Math.round(goalG)}g</span>}
              </div>
            ))}
          </div>

          {/* Water row + Quick Add */}
          {isToday && (
            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="font-bold text-sky-900">
                💧 {day?.water?.glasses ?? 0} / {day?.water?.targetGlasses ?? 8} glasses ({day?.water?.ml ?? 0} ml)
              </span>
              <button type="button" onClick={handleAddWater} className="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 text-sky-800 font-bold text-[11px] cursor-pointer">
                +1 Glass
              </button>
            </div>
          )}
        </div>

        {/* Personalized Diet Plan based on age, weight, goal & prescriptions */}
        {dietPlan && (
          <div className="p-3.5 rounded-3xl bg-lime-50/70 border border-lime-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-900">
                    {dietPlan.activeDietPlanTitle || 'Personalized Diet Plan'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenScreen?.('care')}
                    className="text-[10px] font-bold text-emerald-800 bg-white px-2 py-0.5 rounded-full border border-emerald-200 cursor-pointer"
                  >
                    Change in Care ›
                  </button>
                </div>
                <h4 className="text-xs font-black text-slate-900 truncate mt-0.5">
                  {dietPlan.goalLabel}{dietPlan.age ? ` · ${dietPlan.age} yrs` : ''}{dietPlan.weightKg ? ` · ${dietPlan.weightKg} kg` : ''}
                </h4>
                {dietPlan.activityLabel && (
                  <p className="text-[10px] font-semibold text-slate-600 truncate">
                    Activity: {dietPlan.activityLabel}{dietPlan.tdee ? ` · TDEE ${dietPlan.tdee} kcal` : ''}
                  </p>
                )}
              </div>
              {target != null && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                  shortfall.caloriesLeft === 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
                }`}>
                  {shortfall.caloriesLeft === 0 ? 'Target Met ✓' : `${shortfall.caloriesLeft} kcal left`}
                </span>
              )}
            </div>
            {dietPlan.mealSchedule?.length > 0 && (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {dietPlan.mealSchedule.map((slot) => {
                  const sec = (day?.sections ?? []).find((s) => s.mealType === slot.mealType);
                  const done = (sec?.meals?.length ?? 0) > 0;
                  return (
                    <div key={slot.mealType} className={`rounded-xl px-2.5 py-1.5 border ${done ? 'bg-emerald-50/90 border-emerald-200' : 'bg-white/85 border-lime-200/80'}`}>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] font-black text-slate-900 truncate">{slot.label}</span>
                        <span className={`text-[9px] font-bold ${done ? 'text-emerald-700' : 'text-slate-500'}`}>
                          {done ? '✓ Logged' : slot.start}
                        </span>
                      </div>
                      <p className="text-[10px] font-semibold text-slate-600 mt-0.5">
                        {slot.targetCalories} kcal · {slot.macroTargets?.proteinG ?? 0}g P
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
            {dietPlan.prescriptionNotes?.map((note, idx) => (
              <p key={idx} className="text-[11px] font-semibold text-amber-950 bg-white/80 border border-amber-200 rounded-xl px-2.5 py-1.5">
                💊 {note}
              </p>
            ))}
            {dietPlan.recommendedFoods?.length > 0 && (
              <div>
                <p className="text-[10px] font-bold text-emerald-900 mb-1">Recommended today:</p>
                <div className="flex flex-wrap gap-1">
                  {dietPlan.recommendedFoods.map((f) => (
                    <span key={f} className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white text-emerald-900 border border-emerald-200">{f}</span>
                  ))}
                </div>
              </div>
            )}
            {dietPlan.foodsToLimit?.length > 0 && (
              <p className="text-[10px] font-semibold text-slate-600">
                Watch/limit: {dietPlan.foodsToLimit.join(' · ')}
              </p>
            )}
          </div>
        )}

        {/* Quick Food Search & Manual Entry Panel */}
        {isToday && quickOpen && (
          <div className="p-3.5 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-slate-900">Quick Log Meal or Search Food</span>
              <button type="button" onClick={() => setQuickOpen(false)} className="text-xs font-bold text-slate-400 cursor-pointer">✕</button>
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleSearchFood(); }}
                placeholder="Search food (e.g. oats, paneer, idli, eggs)"
                className="flex-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
              />
              <button type="button" disabled={searchingFood} onClick={handleSearchFood} className="px-3 py-2 rounded-xl bg-neutral-900 text-white text-xs font-bold cursor-pointer">
                {searchingFood ? '…' : 'Search'}
              </button>
            </div>
            {quickResults.length > 0 && (
              <div className="space-y-1 max-h-40 overflow-y-auto">
                {quickResults.slice(0, 5).map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={loggingFood}
                    onClick={() => handleQuickLogItem(item)}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 hover:bg-lime-50 border border-slate-100 text-left cursor-pointer"
                  >
                    <span className="text-xs font-bold text-slate-800 truncate pr-2">{item.name}</span>
                    <span className="text-[11px] font-black text-emerald-800 shrink-0">{Math.round(item.calories ?? item.per100g?.calories ?? 0)} kcal / 100g +</span>
                  </button>
                ))}
              </div>
            )}
            <form onSubmit={handleManualLog} className="space-y-2 pt-2 border-t border-slate-100">
              <input
                type="text"
                value={manualForm.title}
                onChange={(e) => setManualForm({ ...manualForm, title: e.target.value })}
                placeholder="Or type meal name (e.g. Oats with milk)"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
              />
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  ['calories', 'kcal'],
                  ['proteinG', 'Prot g'],
                  ['carbsG', 'Carb g'],
                  ['fatG', 'Fat g'],
                ].map(([field, ph]) => (
                  <input
                    key={field}
                    type="number"
                    inputMode="decimal"
                    value={manualForm[field]}
                    onChange={(e) => setManualForm({ ...manualForm, [field]: e.target.value })}
                    placeholder={ph}
                    className="px-2 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-center"
                  />
                ))}
              </div>
              <button type="submit" disabled={loggingFood} className="w-full py-2.5 rounded-xl bg-[#97E432] text-neutral-950 font-black text-xs cursor-pointer">
                {loggingFood ? 'Saving…' : 'Log Meal Now'}
              </button>
            </form>
          </div>
        )}

        {/* The food photos taken that day */}
        <div className="flex items-center justify-between px-1">
          <h3 className="text-xs font-black text-slate-900">{isToday ? "Today's meals" : 'Meals'} ({meals.length})</h3>
        </div>

        {meals.length === 0 && (
          <div className="p-5 rounded-2xl bg-white border border-dashed border-slate-200 text-center space-y-1.5">
            <span className="material-symbols-outlined text-slate-300 text-[32px]">restaurant</span>
            <p className="text-xs font-bold text-slate-700">{isToday ? 'No meals logged today' : 'No meals logged this day'}</p>
            {isToday && <p className="text-[10px] text-slate-400">Tap Log and take a photo of your food</p>}
          </div>
        )}

        {meals.map((meal) => (
          <div key={meal.id} className="rounded-3xl bg-white border border-slate-100 shadow-xs overflow-hidden">
            {meal.photoUrl ? (
              <img src={meal.photoUrl} alt={meal.title} className="w-full h-44 object-cover" />
            ) : (
              <div className="w-full h-24 bg-lime-50 flex items-center justify-center text-lime-700">
                <span className="material-symbols-outlined text-[36px]">restaurant</span>
              </div>
            )}
            <div className="p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-black text-slate-900 leading-tight">{meal.title}</h4>
                  <p className="text-[11px] font-semibold text-slate-400 capitalize">
                    {clock(meal.loggedAt)} · {meal.mealType === 'snack' ? 'Evening Snack' : meal.mealType}
                    {meal.items?.some((it) => it.grams) ? ` · ${Math.round(meal.items.reduce((s, it) => s + (Number(it.grams) || 0), 0))} g` : ''}
                  </p>
                </div>
                <span className="text-sm font-black text-slate-900 shrink-0">{Math.round(meal.calories)} kcal</span>
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-center">
                {[['Protein', meal.proteinG, 'bg-emerald-50 text-emerald-800'], ['Carbs', meal.carbsG, 'bg-sky-50 text-sky-800'], ['Fat', meal.fatG, 'bg-violet-50 text-violet-800']].map(([label, g, tone]) => (
                  <div key={label} className={`rounded-lg py-1.5 ${tone}`}>
                    <div className="text-xs font-black">{Math.round(g ?? 0)}g</div>
                    <div className="text-[10px] font-semibold opacity-80">{label}</div>
                  </div>
                ))}
              </div>

              {(meal.items ?? []).length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">On the plate</div>
                  {meal.items.map((it, idx) => (
                    <div key={idx} className="flex items-center justify-between bg-slate-50 rounded-lg px-3 py-1.5 border border-slate-100">
                      <span className="text-xs font-bold text-slate-800 truncate">{it.name}</span>
                      <span className="text-[11px] font-semibold text-slate-500 shrink-0 ml-2">
                        {it.grams ? `${it.grams} g` : ''}{it.calories ? ` · ${Math.round(it.calories)} kcal` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <button type="button" onClick={() => handleDelete(meal)} className="text-[11px] font-bold text-red-500 flex items-center space-x-1 cursor-pointer">
                <span className="material-symbols-outlined text-[15px]">delete</span>
                <span>Remove</span>
              </button>
            </div>
          </div>
        ))}
      </main>
    </div>
  );
}
