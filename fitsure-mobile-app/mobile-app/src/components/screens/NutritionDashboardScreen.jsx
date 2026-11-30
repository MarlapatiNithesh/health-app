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
  const dateRef = useRef(null);

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3000);
  };

  const { data: day, error, reload } = useLiveData(() => api.getNutritionDay(selectedDate), [selectedDate]);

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
  // every meal of the day, oldest first
  const meals = (day?.sections ?? []).flatMap((s) => s.meals ?? []).sort((a, b) => new Date(a.loggedAt) - new Date(b.loggedAt));

  const handleDelete = async (meal) => {
    if (!(await confirm({ title: 'Remove this meal?', message: `"${meal.title}" will be taken out of your log.`, confirmLabel: 'Yes, remove it', cancelLabel: 'Keep it', danger: true }))) return;
    try {
      await api.deleteNutritionMeal(meal.id);
      showToast('Meal removed');
    } catch (err) {
      showToast(err.message || 'Could not remove the meal');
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
          <button type="button" onClick={() => onOpenScreen?.('food_ocr_scanner')} className="px-3 py-1.5 rounded-xl bg-[#97E432] text-neutral-950 font-bold text-xs shadow-xs active:scale-95 transition cursor-pointer flex items-center space-x-1">
            <span className="material-symbols-outlined text-[16px]">photo_camera</span>
            <span>Log</span>
          </button>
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
            {[['Protein', macros.protein?.grams], ['Carbs', macros.carbs?.grams], ['Fat', macros.fat?.grams], ['Fibre', macros.fiber?.grams], ['Sugar', day?.sugarG]].map(([label, grams]) => (
              <div key={label}>
                <span className="text-[10px] font-semibold text-slate-400">{label}</span>
                <p className="text-xs font-black text-slate-800 mt-0.5">{Math.round(grams ?? 0)}g</p>
              </div>
            ))}
          </div>
        </div>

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
                  <p className="text-[11px] font-semibold text-slate-400 capitalize">{clock(meal.loggedAt)} · {meal.mealType}</p>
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
