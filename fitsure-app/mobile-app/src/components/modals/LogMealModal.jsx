import React, { useState } from 'react';
import { api } from '../../services/api';

export function LogMealModal({ isOpen, onClose, onMealLogged }) {
  const [mealType, setMealType] = useState('BREAKFAST');
  const [title, setTitle] = useState('');
  const [items, setItems] = useState('');
  const [calories, setCalories] = useState('');
  const [carbsGrams, setCarbsGrams] = useState('');
  const [proteinGrams, setProteinGrams] = useState('');
  const [glycemicNotes, setGlycemicNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Please provide a meal title or description.');
      return;
    }
    setLoading(true);
    setError('');

    try {
      const payload = {
        mealType,
        title: title.trim(),
        items: items ? items.split(',').map((s) => s.trim()).filter(Boolean) : [title.trim()],
        calories: Number(calories) || 0,
        carbsGrams: Number(carbsGrams) || 0,
        proteinGrams: Number(proteinGrams) || 0,
        glycemicNotes: glycemicNotes.trim() || undefined,
        status: 'LOGGED',
      };
      const res = await api.logMealRecord(payload);
      if (onMealLogged) {
        onMealLogged(res?.meal || payload);
      }
      onClose();
    } catch (err) {
      setError(err?.message || 'Failed to save meal record.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 animate-fade-in select-none">
      <div className="bg-white w-full max-w-[360px] rounded-3xl p-5 shadow-2xl border border-neutral-100">
        <div className="flex justify-between items-center mb-4">
          <div className="flex items-center space-x-2">
            <span className="material-symbols-outlined text-[20px] text-[#97E432]">restaurant</span>
            <h3 className="text-sm font-bold text-neutral-900">Log Chrono-Meal</h3>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-500 hover:text-neutral-800 transition"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>

        {error && (
          <div className="mb-3 p-2 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {/* Meal Type Pills */}
          <div>
            <label className="text-[10px] font-bold text-neutral-500 uppercase tracking-wider block mb-1">
              Meal Window
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK'].map((t) => (
                <button
                  type="button"
                  key={t}
                  onClick={() => setMealType(t)}
                  className={`py-1.5 rounded-xl text-[10px] font-bold transition ${
                    mealType === t
                      ? 'bg-[#97E432] text-neutral-950 shadow-sm'
                      : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                  }`}
                >
                  {t.slice(0, 5)}
                </button>
              ))}
            </div>
          </div>

          {/* Title */}
          <div>
            <label className="text-[10px] font-bold text-neutral-500 uppercase tracking-wider block mb-1">
              Meal Title / Foods
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Avocado Toast with Poached Egg"
              className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-medium text-neutral-900 focus:outline-none focus:border-emerald-500"
            />
          </div>

          {/* Caloric & Macronutrients */}
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="text-[9px] font-bold text-neutral-500 uppercase block mb-1">
                Calories (kcal)
              </label>
              <input
                type="number"
                value={calories}
                onChange={(e) => setCalories(e.target.value)}
                placeholder="450"
                className="w-full px-2.5 py-1.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-medium text-neutral-900 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-[9px] font-bold text-neutral-500 uppercase block mb-1">
                Carbs (g)
              </label>
              <input
                type="number"
                value={carbsGrams}
                onChange={(e) => setCarbsGrams(e.target.value)}
                placeholder="35"
                className="w-full px-2.5 py-1.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-medium text-neutral-900 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="text-[9px] font-bold text-neutral-500 uppercase block mb-1">
                Protein (g)
              </label>
              <input
                type="number"
                value={proteinGrams}
                onChange={(e) => setProteinGrams(e.target.value)}
                placeholder="22"
                className="w-full px-2.5 py-1.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-medium text-neutral-900 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Glycemic Notes */}
          <div>
            <label className="text-[10px] font-bold text-neutral-500 uppercase tracking-wider block mb-1">
              Glycemic / Insulin Notes
            </label>
            <input
              type="text"
              value={glycemicNotes}
              onChange={(e) => setGlycemicNotes(e.target.value)}
              placeholder="e.g. Low GI, fiber-rich, post-meal 15m walk planned"
              className="w-full px-3 py-1.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-medium text-neutral-900 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="pt-2 flex space-x-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-bold rounded-xl transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-2 bg-[#97E432] hover:bg-limeAccent text-neutral-950 text-xs font-bold rounded-xl shadow-glow-lime transition flex items-center justify-center space-x-1"
            >
              {loading ? (
                <span>Saving...</span>
              ) : (
                <>
                  <span className="material-symbols-outlined text-[16px]">check</span>
                  <span>Save Meal</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
