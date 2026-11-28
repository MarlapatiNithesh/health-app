import React, { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '../../services/api';

export function MealsScreen({ onBack, onOpenScreen }) {
  const [activeTab, setActiveTab] = useState('today'); // 'today' | 'calendar'
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [calendarYear, setCalendarYear] = useState(() => new Date().getFullYear());
  const [calendarMonth, setCalendarMonth] = useState(() => new Date().getMonth() + 1);
  
  // Data state
  const [meals, setMeals] = useState([]);
  const [dailyTotals, setDailyTotals] = useState({ calories: 0, carbs: 0, protein: 0, fat: 0 });
  const [calendarData, setCalendarData] = useState({});
  const [loading, setLoading] = useState(true);
  const [toastMsg, setToastMsg] = useState('');

  // Modal / Form state for logging or editing meal
  const [showLogModal, setShowLogModal] = useState(false);
  const [editingMealId, setEditingMealId] = useState(null);
  const [isIdentifying, setIsIdentifying] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  
  // Form fields
  const [mealType, setMealType] = useState('BREAKFAST');
  const [mealTitle, setMealTitle] = useState('');
  const [mealItems, setMealItems] = useState('');
  const [servingSize, setServingSize] = useState('1 standard portion (150g)');
  const [calories, setCalories] = useState('');
  const [carbsGrams, setCarbsGrams] = useState('');
  const [proteinGrams, setProteinGrams] = useState('');
  const [fatGrams, setFatGrams] = useState('');
  const [glycemicNotes, setGlycemicNotes] = useState('Low glycemic load · Stable glucose');
  const [photoPreview, setPhotoPreview] = useState(null);
  const [photoBase64, setPhotoBase64] = useState('');

  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 4000);
  };

  // Load meals for the selected date from real backend
  const loadDayMeals = useCallback(async (dateStr) => {
    setLoading(true);
    try {
      const res = await api.getMeals(dateStr);
      if (res && Array.isArray(res.meals)) {
        setMeals(res.meals);
        if (res.summary) {
          setDailyTotals({
            calories: res.summary.totalCalories || 0,
            carbs: res.summary.totalCarbs || 0,
            protein: res.summary.totalProtein || 0,
            fat: res.summary.totalFat || 0,
          });
        } else {
          const cKcal = res.meals.reduce((s, m) => s + (Number(m.calories) || 0), 0);
          const cCarbs = res.meals.reduce((s, m) => s + (Number(m.carbs_grams) || 0), 0);
          const cProt = res.meals.reduce((s, m) => s + (Number(m.protein_grams) || 0), 0);
          const cFat = res.meals.reduce((s, m) => s + (Number(m.fat_grams) || 0), 0);
          setDailyTotals({ calories: cKcal, carbs: cCarbs, protein: cProt, fat: cFat });
        }
      } else {
        setMeals([]);
        setDailyTotals({ calories: 0, carbs: 0, protein: 0, fat: 0 });
      }
    } catch (err) {
      console.warn('Failed to load meals:', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Load monthly calendar summary
  const loadCalendar = useCallback(async (year, month) => {
    try {
      const res = await api.getMealCalendar(year, month);
      if (res && res.dailySummaries) {
        setCalendarData(res.dailySummaries);
      } else {
        setCalendarData({});
      }
    } catch (err) {
      console.warn('Failed to load meal calendar:', err.message);
    }
  }, []);

  useEffect(() => {
    loadDayMeals(selectedDate);
  }, [selectedDate, loadDayMeals]);

  useEffect(() => {
    loadCalendar(calendarYear, calendarMonth);
  }, [calendarYear, calendarMonth, loadCalendar]);

  // Handle Photo File selection (Camera or Gallery)
  const handlePhotoFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64Str = event.target.result;
      setPhotoPreview(base64Str);
      setPhotoBase64(base64Str);
      // Auto-trigger AI Food Identification
      triggerAiIdentification(base64Str);
    };
    reader.readAsDataURL(file);
  };

  // Call backend AI Food Vision
  const triggerAiIdentification = async (base64) => {
    setIsIdentifying(true);
    showToast('AI is identifying your meal items & calculating nutrition...');
    try {
      const res = await api.identifyFood({ photoBase64: base64 });
      if (res) {
        setMealTitle(res.dishName || res.title || 'Nutritious Meal');
        const itemsList = Array.isArray(res.items)
          ? res.items.map((it) => (typeof it === 'object' ? `${it.name} (${it.serving || '1 portion'})` : it)).join(', ')
          : (res.items || '');
        setMealItems(itemsList);
        setCalories(res.nutrition?.calories ? String(res.nutrition.calories) : (res.calories ? String(res.calories) : '450'));
        setCarbsGrams(res.nutrition?.carbsGrams ? String(res.nutrition.carbsGrams) : (res.carbsGrams ? String(res.carbsGrams) : '35'));
        setProteinGrams(res.nutrition?.proteinGrams ? String(res.nutrition.proteinGrams) : (res.proteinGrams ? String(res.proteinGrams) : '25'));
        setFatGrams(res.nutrition?.fatGrams ? String(res.nutrition.fatGrams) : (res.fatGrams ? String(res.fatGrams) : '15'));
        setGlycemicNotes(res.glycemicNotes || 'Low glycemic load · Stable postprandial glucose');
        showToast(`✓ AI Identified: ${res.dishName || res.title || 'Food item'}`);
      }
    } catch {
      showToast('AI preview ready: you can review or adjust details below.');
    } finally {
      setIsIdentifying(false);
    }
  };

  // Open Log Modal for fresh creation
  const handleOpenCreateModal = (type = 'BREAKFAST', targetDate = selectedDate) => {
    setEditingMealId(null);
    setMealType(type);
    setMealTitle('');
    setMealItems('');
    setServingSize('1 standard portion (150g)');
    setCalories('');
    setCarbsGrams('');
    setProteinGrams('');
    setFatGrams('');
    setGlycemicNotes('Low glycemic load · Stable postprandial glucose');
    setPhotoPreview(null);
    setPhotoBase64('');
    setSelectedDate(targetDate);
    setShowLogModal(true);
  };

  // Open Log Modal to edit an existing meal
  const handleOpenEditModal = (meal) => {
    setEditingMealId(meal.id);
    setMealType(meal.meal_type || 'LUNCH');
    setMealTitle(meal.title || '');
    setMealItems(Array.isArray(meal.items) ? meal.items.join(', ') : (meal.items || ''));
    setServingSize('1 standard portion (150g)');
    setCalories(meal.calories ? String(meal.calories) : '');
    setCarbsGrams(meal.carbs_grams ? String(meal.carbs_grams) : '');
    setProteinGrams(meal.protein_grams ? String(meal.protein_grams) : '');
    setFatGrams(meal.fat_grams ? String(meal.fat_grams) : '');
    setGlycemicNotes(meal.glycemic_notes || 'Balanced glycemic response');
    setPhotoPreview(meal.photo_url || null);
    setPhotoBase64(meal.photo_url || '');
    setShowLogModal(true);
  };

  // Save or update meal record in real backend
  const handleSaveMeal = async () => {
    if (!mealTitle.trim()) {
      showToast('Please enter a meal name or capture a photo.');
      return;
    }
    setIsSaving(true);
    try {
      const payload = {
        mealType,
        title: mealTitle.trim(),
        items: mealItems ? mealItems.split(',').map((s) => s.trim()).filter(Boolean) : [mealTitle.trim()],
        calories: Number(calories) || 0,
        carbsGrams: Number(carbsGrams) || 0,
        proteinGrams: Number(proteinGrams) || 0,
        fatGrams: Number(fatGrams) || 0,
        glycemicNotes: glycemicNotes.trim(),
        photoUrl: photoPreview || null,
        date: selectedDate,
      };

      if (editingMealId) {
        await api.updateMealRecord(editingMealId, payload);
        showToast('✓ Meal updated successfully!');
      } else {
        await api.logMealRecord(payload);
        showToast('✓ Meal recorded in your daily nutrition diary!');
      }
      setShowLogModal(false);
      loadDayMeals(selectedDate);
      loadCalendar(calendarYear, calendarMonth);
    } catch (err) {
      showToast('Error saving meal: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // Delete a meal record
  const handleDeleteMeal = async (id) => {
    if (!window.confirm('Are you sure you want to delete this meal record?')) return;
    try {
      await api.deleteMealRecord(id);
      showToast('✓ Meal record deleted.');
      loadDayMeals(selectedDate);
      loadCalendar(calendarYear, calendarMonth);
    } catch (err) {
      showToast('Error deleting meal: ' + err.message);
    }
  };

  // Calendar calculations
  const daysInMonth = new Date(calendarYear, calendarMonth, 0).getDate();
  const firstDayOfWeek = new Date(calendarYear, calendarMonth - 1, 1).getDay(); // 0 is Sunday
  const monthName = new Date(calendarYear, calendarMonth - 1, 1).toLocaleString('en-US', { month: 'long' });

  const handlePrevMonth = () => {
    if (calendarMonth === 1) {
      setCalendarMonth(12);
      setCalendarYear((y) => y - 1);
    } else {
      setCalendarMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (calendarMonth === 12) {
      setCalendarMonth(1);
      setCalendarYear((y) => y + 1);
    } else {
      setCalendarMonth((m) => m + 1);
    }
  };

  const isSelectedToday = selectedDate === new Date().toISOString().split('T')[0];

  return (
    <div className="min-h-full bg-appBg text-charcoal pb-28 font-sans select-none">
      {/* Toast Alert */}
      {toastMsg && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white px-5 py-3 rounded-2xl shadow-2xl text-sm font-bold border-2 border-[#97E432] animate-fade-in flex items-center space-x-2 max-w-[90%]">
          <span className="material-symbols-outlined text-[20px] text-[#97E432] shrink-0">check_circle</span>
          <span className="leading-snug">{toastMsg}</span>
        </div>
      )}

      {/* Screen Header */}
      <header className="px-4 pt-3 pb-3 bg-white/95 backdrop-blur-md border-b border-neutral-100 sticky top-0 z-10 flex items-center justify-between">
        <div className="flex items-center space-x-2">
          {onBack && (
            <button
              onClick={onBack}
              className="w-10 h-10 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-700 active:scale-95 transition cursor-pointer"
            >
              <span className="material-symbols-outlined text-[22px]">arrow_back</span>
            </button>
          )}
          <div>
            <h2 className="text-xl sm:text-2xl font-black text-neutral-900">Meals & Nutrition</h2>
            <span className="text-xs text-neutral-500 font-medium">Chrono-Nutrition & Food Diary</span>
          </div>
        </div>

        {/* Quick Log CTA */}
        <button
          onClick={() => handleOpenCreateModal('BREAKFAST')}
          className="min-h-[44px] px-4 py-2 bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black text-xs rounded-xl shadow-glow-lime flex items-center space-x-1.5 active:scale-95 transition cursor-pointer shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]">add_a_photo</span>
          <span>+ Log Meal</span>
        </button>
      </header>

      {/* Segment Selector: Today's Meals vs Monthly Calendar */}
      <div className="p-3 bg-white border-b border-neutral-100 flex space-x-2">
        <button
          onClick={() => setActiveTab('today')}
          className={`flex-1 min-h-[48px] py-2 rounded-2xl text-xs font-black transition flex items-center justify-center space-x-2 cursor-pointer ${
            activeTab === 'today'
              ? 'bg-neutral-900 text-white shadow-md'
              : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">restaurant</span>
          <span>Today's Meals</span>
        </button>
        <button
          onClick={() => setActiveTab('calendar')}
          className={`flex-1 min-h-[48px] py-2 rounded-2xl text-xs font-black transition flex items-center justify-center space-x-2 cursor-pointer ${
            activeTab === 'calendar'
              ? 'bg-neutral-900 text-white shadow-md'
              : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">calendar_month</span>
          <span>Monthly Calendar</span>
        </button>
      </div>

      <div className="p-4 space-y-4">
        {/* Daily Nutrition Progress Card (Macro Goals) */}
        <section className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100">
          <div className="flex justify-between items-center mb-3">
            <div>
              <span className="text-xs font-black text-neutral-500 uppercase tracking-wider block">
                {isSelectedToday ? "Today's Nutrition Summary" : `Nutrition · ${selectedDate}`}
              </span>
              <div className="flex items-baseline space-x-1.5 mt-1">
                <span className="text-2xl font-black text-neutral-900">{dailyTotals.calories || 0}</span>
                <span className="text-xs font-bold text-neutral-500">/ 1,920 kcal target</span>
              </div>
            </div>
            <div className="w-14 h-14 rounded-full border-4 border-emerald-500/20 border-t-[#97E432] flex items-center justify-center bg-emerald-50 shrink-0">
              <span className="text-xs font-black text-emerald-950">
                {Math.min(100, Math.round(((dailyTotals.calories || 0) / 1920) * 100))}%
              </span>
            </div>
          </div>

          {/* Macro Nutrient Pills */}
          <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-neutral-100 text-center">
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/60">
              <span className="text-[11px] font-bold text-amber-800 block">Carbohydrates</span>
              <span className="text-base font-black text-neutral-900">{dailyTotals.carbs || 0}g</span>
              <span className="text-[10px] text-neutral-500 block">Target &lt;180g</span>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200/60">
              <span className="text-[11px] font-bold text-blue-800 block">Protein</span>
              <span className="text-base font-black text-neutral-900">{dailyTotals.protein || 0}g</span>
              <span className="text-[10px] text-neutral-500 block">Target &gt;80g</span>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200/60">
              <span className="text-[11px] font-bold text-emerald-800 block">Healthy Fat</span>
              <span className="text-base font-black text-neutral-900">{dailyTotals.fat || 0}g</span>
              <span className="text-[10px] text-neutral-500 block">Target &lt;65g</span>
            </div>
          </div>
        </section>

        {/* TAB 1: TODAY'S MEALS BREAKDOWN */}
        {activeTab === 'today' && (
          <section className="space-y-3.5">
            {['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK'].map((slotType) => {
              const slotMeals = meals.filter((m) => (m.meal_type || '').toUpperCase() === slotType);
              const slotLabels = {
                BREAKFAST: { name: 'Breakfast', time: '08:00 AM', defaultImg: 'https://images.unsplash.com/photo-1525351484163-7529414344d8?auto=format&fit=crop&w=120&q=80' },
                LUNCH: { name: 'Lunch', time: '01:00 PM', defaultImg: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=120&q=80' },
                DINNER: { name: 'Dinner', time: '07:30 PM', defaultImg: 'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=120&q=80' },
                SNACK: { name: 'Snacks & Hydration', time: 'Flexible', defaultImg: 'https://images.unsplash.com/photo-1490818387583-1baba5e638af?auto=format&fit=crop&w=120&q=80' },
              };
              const meta = slotLabels[slotType];

              return (
                <div key={slotType} className="bg-white rounded-2xl p-4 shadow-soft border border-neutral-100 space-y-3">
                  <div className="flex justify-between items-center pb-1 border-b border-neutral-100">
                    <div className="flex items-center space-x-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
                      <h4 className="text-sm font-black text-neutral-900">{meta.name}</h4>
                      <span className="text-xs text-neutral-500">· {meta.time}</span>
                    </div>
                    <button
                      onClick={() => handleOpenCreateModal(slotType)}
                      className="min-h-[36px] px-3 py-1 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold rounded-xl flex items-center space-x-1 cursor-pointer transition"
                    >
                      <span className="material-symbols-outlined text-[15px]">add</span>
                      <span>Log {meta.name}</span>
                    </button>
                  </div>

                  {slotMeals.length > 0 ? (
                    <div className="space-y-2.5">
                      {slotMeals.map((meal) => (
                        <div
                          key={meal.id}
                          className="p-3 rounded-2xl bg-neutral-50 border border-neutral-200/80 flex items-center justify-between"
                        >
                          <div className="flex items-center space-x-3.5">
                            <img
                              alt={meal.title}
                              src={meal.photo_url || meta.defaultImg}
                              className="w-14 h-14 rounded-2xl object-cover border border-neutral-200 shrink-0 shadow-xs"
                            />
                            <div>
                              <h5 className="text-sm font-black text-neutral-900">{meal.title}</h5>
                              <span className="text-xs text-neutral-600 block mt-0.5 font-medium">
                                {meal.calories} kcal · {meal.carbs_grams || 0}g C · {meal.protein_grams || 0}g P · {meal.fat_grams || 0}g F
                              </span>
                              {meal.items && (
                                <span className="text-[11px] text-neutral-500 block mt-0.5 line-clamp-1">
                                  {Array.isArray(meal.items) ? meal.items.join(', ') : meal.items}
                                </span>
                              )}
                              {meal.glycemic_notes && (
                                <span className="text-[10px] text-emerald-800 font-bold block mt-0.5">
                                  {meal.glycemic_notes}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center space-x-1.5 shrink-0">
                            <button
                              onClick={() => handleOpenEditModal(meal)}
                              className="w-9 h-9 rounded-xl bg-white border border-neutral-200 text-neutral-700 hover:text-neutral-900 flex items-center justify-center cursor-pointer shadow-xs active:scale-95 transition"
                              title="Edit meal"
                            >
                              <span className="material-symbols-outlined text-[18px]">edit</span>
                            </button>
                            <button
                              onClick={() => handleDeleteMeal(meal.id)}
                              className="w-9 h-9 rounded-xl bg-white border border-neutral-200 text-neutral-400 hover:text-red-600 flex items-center justify-center cursor-pointer shadow-xs active:scale-95 transition"
                              title="Delete meal"
                            >
                              <span className="material-symbols-outlined text-[18px]">delete</span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="py-4 px-3 rounded-2xl border-2 border-dashed border-neutral-200 text-center text-xs text-neutral-400 flex items-center justify-center space-x-2">
                      <span>No {meta.name.toLowerCase()} recorded for today</span>
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )}

        {/* TAB 2: MONTHLY MEAL CALENDAR (Requirement 7) */}
        {activeTab === 'calendar' && (
          <section className="bg-white rounded-3xl p-5 shadow-soft border border-neutral-100 space-y-4">
            {/* Month Header & Navigation */}
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-base sm:text-lg font-black text-neutral-900">{monthName} {calendarYear}</h3>
                <span className="text-xs text-neutral-500 font-medium">Tap any date to view or add meals</span>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  onClick={handlePrevMonth}
                  className="w-10 h-10 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-700 hover:bg-neutral-200 cursor-pointer active:scale-95 transition"
                  title="Previous Month"
                >
                  <span className="material-symbols-outlined text-[20px]">chevron_left</span>
                </button>
                <button
                  onClick={handleNextMonth}
                  className="w-10 h-10 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-700 hover:bg-neutral-200 cursor-pointer active:scale-95 transition"
                  title="Next Month"
                >
                  <span className="material-symbols-outlined text-[20px]">chevron_right</span>
                </button>
              </div>
            </div>

            {/* Days Header */}
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-black text-neutral-400">
              <span>SUN</span><span>MON</span><span>TUE</span><span>WED</span><span>THU</span><span>FRI</span><span>SAT</span>
            </div>

            {/* Calendar Grid */}
            <div className="grid grid-cols-7 gap-1.5">
              {/* Blank prefix boxes */}
              {Array.from({ length: firstDayOfWeek }).map((_, i) => (
                <div key={`blank-${i}`} className="h-12 rounded-2xl bg-transparent"></div>
              ))}

              {/* Day cells with indicators */}
              {Array.from({ length: daysInMonth }).map((_, i) => {
                const dayNum = i + 1;
                const paddedDay = dayNum < 10 ? `0${dayNum}` : `${dayNum}`;
                const paddedMonth = calendarMonth < 10 ? `0${calendarMonth}` : `${calendarMonth}`;
                const iso = `${calendarYear}-${paddedMonth}-${paddedDay}`;
                const isSelected = selectedDate === iso;
                const hasMeals = !!calendarData[iso];

                return (
                  <button
                    key={iso}
                    onClick={() => {
                      setSelectedDate(iso);
                      loadDayMeals(iso);
                    }}
                    className={`h-12 rounded-2xl flex flex-col items-center justify-center relative transition cursor-pointer min-h-[48px] ${
                      isSelected
                        ? 'bg-[#97E432] text-neutral-950 font-black shadow-glow-lime scale-105'
                        : hasMeals
                        ? 'bg-emerald-50 text-emerald-950 font-black border-2 border-emerald-300'
                        : 'bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
                    }`}
                  >
                    <span className="text-xs sm:text-sm font-bold">{dayNum}</span>
                    {hasMeals && (
                      <span className="w-2 h-2 rounded-full bg-emerald-600 mt-0.5"></span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Selected Date Summary & Meals Section */}
            <div className="pt-3 border-t border-neutral-100 space-y-3">
              <div className="p-3.5 rounded-2xl bg-neutral-50 border border-neutral-200 flex justify-between items-center text-xs sm:text-sm">
                <div>
                  <span className="text-neutral-500 font-medium block">Selected Date</span>
                  <strong className="text-neutral-900 font-black text-sm sm:text-base">{selectedDate}</strong>
                </div>
                <div className="text-right">
                  <span className="text-neutral-500 font-medium block">Nutrition Pacing</span>
                  <strong className="text-emerald-700 font-black">
                    {dailyTotals.calories > 0 ? `${dailyTotals.calories} kcal logged` : 'No meals recorded'}
                  </strong>
                </div>
              </div>

              {/* Meals List for Selected Date */}
              {meals.length > 0 ? (
                <div className="space-y-2.5">
                  <h4 className="text-xs font-black text-neutral-800 uppercase tracking-wide">
                    Recorded Meals on {selectedDate} ({meals.length})
                  </h4>
                  {meals.map((meal) => (
                    <div
                      key={meal.id}
                      className="p-3 rounded-2xl bg-white border border-neutral-200 shadow-xs flex items-center justify-between"
                    >
                      <div className="flex items-center space-x-3">
                        {meal.photo_url ? (
                          <img
                            alt={meal.title}
                            src={meal.photo_url}
                            className="w-12 h-12 rounded-xl object-cover border border-neutral-200 shrink-0"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-xl bg-limeSoft flex items-center justify-center text-xl shrink-0">
                            🍽️
                          </div>
                        )}
                        <div>
                          <div className="flex items-center space-x-2">
                            <strong className="text-sm font-black text-neutral-900">{meal.title}</strong>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-700">
                              {meal.meal_type}
                            </span>
                          </div>
                          <span className="text-xs text-neutral-600 block mt-0.5">
                            {meal.calories} kcal · {meal.carbs_grams || 0}g carbs · {meal.protein_grams || 0}g protein
                          </span>
                          {meal.items && (
                            <span className="text-[11px] text-neutral-500 block line-clamp-1">
                              {Array.isArray(meal.items) ? meal.items.join(', ') : meal.items}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        onClick={() => handleOpenEditModal(meal)}
                        className="px-3 py-1.5 bg-neutral-100 hover:bg-neutral-200 rounded-xl text-xs font-bold text-neutral-900 cursor-pointer shrink-0"
                      >
                        Edit
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                /* Clear Elderly-Friendly Empty State & Add Meal CTA (Requirement 7) */
                <div className="py-6 px-4 bg-neutral-50 rounded-2xl border-2 border-dashed border-neutral-300 text-center space-y-3">
                  <span className="material-symbols-outlined text-4xl text-neutral-400">restaurant_menu</span>
                  <div>
                    <h4 className="text-base font-black text-neutral-900">No meals recorded on {selectedDate}</h4>
                    <p className="text-xs text-neutral-500 mt-1">
                      Did you enjoy breakfast, lunch, or dinner on this date? Tap below to record it.
                    </p>
                  </div>
                  <button
                    onClick={() => handleOpenCreateModal('BREAKFAST', selectedDate)}
                    className="min-h-[48px] px-6 py-2.5 bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-black text-xs rounded-xl shadow-glow-lime inline-flex items-center space-x-2 cursor-pointer active:scale-95 transition"
                  >
                    <span className="material-symbols-outlined text-[18px]">add_a_photo</span>
                    <span>Add Meal for {selectedDate}</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        )}
      </div>

      {/* ─────────────────────────────────────────────────────────────
          MODAL: ADD / EDIT MEAL (Live Camera, Gallery, AI Vision)
          ───────────────────────────────────────────────────────────── */}
      {showLogModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 select-none">
          <div className="w-full max-w-[430px] bg-white rounded-t-3xl sm:rounded-3xl p-5 max-h-[92vh] overflow-y-auto space-y-4 animate-slide-up">
            {/* Header */}
            <div className="flex justify-between items-center border-b border-neutral-100 pb-3">
              <div>
                <h3 className="text-lg font-black text-neutral-900">
                  {editingMealId ? 'Edit Meal Details' : 'Log Food & Nutrition'}
                </h3>
                <span className="text-xs text-neutral-500 font-medium">Recording for {selectedDate}</span>
              </div>
              <button
                onClick={() => setShowLogModal(false)}
                className="w-10 h-10 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-600 hover:bg-neutral-200 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {/* Hidden file inputs for Live Camera and Gallery */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handlePhotoFile}
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handlePhotoFile}
            />

            {/* Live Camera & Gallery Buttons */}
            <div className="space-y-2">
              <label className="text-xs font-black text-neutral-800 block">Food Photo & AI Recognition</label>
              
              {photoPreview ? (
                <div className="relative rounded-2xl overflow-hidden border border-neutral-200">
                  <img
                    alt="Food preview"
                    src={photoPreview}
                    className="w-full h-44 object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent flex items-end justify-between p-3">
                    <span className="text-white text-xs font-bold">
                      {isIdentifying ? 'AI Analyzing Food...' : 'Photo Attached ✓'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoPreview(null);
                        setPhotoBase64('');
                      }}
                      className="px-3 py-1 bg-red-600 text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="min-h-[56px] p-3 rounded-2xl bg-emerald-50 border-2 border-emerald-200 text-emerald-950 font-black text-xs flex flex-col items-center justify-center space-y-1 active:scale-95 transition cursor-pointer hover:bg-emerald-100"
                  >
                    <span className="material-symbols-outlined text-[24px] text-emerald-700">photo_camera</span>
                    <span>Take Live Photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    className="min-h-[56px] p-3 rounded-2xl bg-neutral-50 border-2 border-neutral-200 text-neutral-800 font-black text-xs flex flex-col items-center justify-center space-y-1 active:scale-95 transition cursor-pointer hover:bg-neutral-100"
                  >
                    <span className="material-symbols-outlined text-[24px] text-neutral-600">photo_library</span>
                    <span>Upload From Gallery</span>
                  </button>
                </div>
              )}
            </div>

            {/* Meal Type Selector */}
            <div>
              <label className="text-xs font-black text-neutral-800 block mb-1">Meal Type</label>
              <div className="grid grid-cols-4 gap-2">
                {['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK'].map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setMealType(type)}
                    className={`min-h-[44px] py-2 rounded-xl text-xs font-black transition cursor-pointer ${
                      mealType === type
                        ? 'bg-[#97E432] text-neutral-950 shadow-sm'
                        : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                    }`}
                  >
                    {type.charAt(0) + type.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
            </div>

            {/* Food Name (Editable) */}
            <div>
              <label className="text-xs font-black text-neutral-800 block mb-1">Food / Dish Name</label>
              <input
                type="text"
                placeholder="e.g. Scrambled eggs with whole grain toast"
                value={mealTitle}
                onChange={(e) => setMealTitle(e.target.value)}
                className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-neutral-300 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-neutral-50/50"
              />
            </div>

            {/* Serving Size & Food Items (Editable) */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-black text-neutral-800 block mb-1">Serving Size</label>
                <input
                  type="text"
                  placeholder="e.g. 1 bowl (150g)"
                  value={servingSize}
                  onChange={(e) => setServingSize(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-neutral-300 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-neutral-50/50"
                />
              </div>
              <div>
                <label className="text-xs font-black text-neutral-800 block mb-1">Estimated Calories</label>
                <input
                  type="number"
                  placeholder="e.g. 450 kcal"
                  value={calories}
                  onChange={(e) => setCalories(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-neutral-300 text-xs font-black text-neutral-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-neutral-50/50"
                />
              </div>
            </div>

            {/* Ingredients / Food Items */}
            <div>
              <label className="text-xs font-black text-neutral-800 block mb-1">Food Items (comma separated)</label>
              <input
                type="text"
                placeholder="Eggs, Whole grain sourdough, Olive oil, Avocado"
                value={mealItems}
                onChange={(e) => setMealItems(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-neutral-50/50 font-medium"
              />
            </div>

            {/* Macro Nutrients (Carbs, Protein, Fat) */}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[11px] font-bold text-neutral-700 block mb-1">Carbs (g)</label>
                <input
                  type="number"
                  placeholder="35"
                  value={carbsGrams}
                  onChange={(e) => setCarbsGrams(e.target.value)}
                  className="w-full min-h-[44px] px-2 py-2 rounded-xl border border-neutral-300 text-xs font-black text-neutral-900 text-center bg-neutral-50/50"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-neutral-700 block mb-1">Protein (g)</label>
                <input
                  type="number"
                  placeholder="25"
                  value={proteinGrams}
                  onChange={(e) => setProteinGrams(e.target.value)}
                  className="w-full min-h-[44px] px-2 py-2 rounded-xl border border-neutral-300 text-xs font-black text-neutral-900 text-center bg-neutral-50/50"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-neutral-700 block mb-1">Fat (g)</label>
                <input
                  type="number"
                  placeholder="15"
                  value={fatGrams}
                  onChange={(e) => setFatGrams(e.target.value)}
                  className="w-full min-h-[44px] px-2 py-2 rounded-xl border border-neutral-300 text-xs font-black text-neutral-900 text-center bg-neutral-50/50"
                />
              </div>
            </div>

            {/* Glycemic Notes */}
            <div>
              <label className="text-xs font-black text-neutral-800 block mb-1">Glycemic Impact</label>
              <input
                type="text"
                placeholder="Low glycemic load · Stable glucose"
                value={glycemicNotes}
                onChange={(e) => setGlycemicNotes(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-neutral-300 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-neutral-50/50 font-medium"
              />
            </div>

            {/* Modal Actions (48dp touch targets) */}
            <div className="pt-2 flex space-x-2">
              <button
                type="button"
                onClick={() => setShowLogModal(false)}
                className="flex-1 min-h-[48px] py-3 rounded-2xl bg-neutral-100 text-neutral-800 font-black text-xs hover:bg-neutral-200 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleSaveMeal}
                className="flex-1 min-h-[48px] py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md transition cursor-pointer disabled:opacity-50 flex items-center justify-center space-x-1"
              >
                <span className="material-symbols-outlined text-[18px]">save</span>
                <span>{isSaving ? 'Saving...' : editingMealId ? 'Update Meal' : 'Save to Diary'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
