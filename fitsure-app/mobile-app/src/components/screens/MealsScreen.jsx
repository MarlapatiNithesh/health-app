import React, { useState } from 'react';
import { api } from '../../services/api';
import {
  BigButton, Card, Empty, ErrorBox, LabeledInput, Loading, Page, Segmented, Sheet, SubHeader, useLoad, useToast,
} from '../ui/senior';

const MEAL_TYPES = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'snack', label: 'Snack' },
];

const timeOf = (iso) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

const guessMealType = () => {
  const h = new Date().getHours();
  return h < 11 ? 'breakfast' : h < 15 ? 'lunch' : h < 18 ? 'snack' : 'dinner';
};

function AddMealSheet({ open, onClose, onSaved }) {
  const [mealType, setMealType] = useState(guessMealType);
  const [title, setTitle] = useState('');
  const [calories, setCalories] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const search = async () => {
    if (title.trim().length < 2) return setError('Type what you ate first, then tap Find.');
    setError('');
    setSearching(true);
    try {
      const res = await api.searchFoods(title.trim());
      setResults(res.items.slice(0, 5));
      if (res.items.length === 0) setError('Nothing found. You can type the calories yourself.');
    } catch {
      setResults(null);
      setError('The food list is not available right now. You can type the calories yourself.');
    } finally {
      setSearching(false);
    }
    return undefined;
  };

  const pick = (food) => {
    setTitle(food.name);
    setCalories(String(Math.round(food.calories ?? 0)));
    setResults(null);
  };

  const save = async () => {
    setError('');
    if (!title.trim()) return setError('Please type what you ate.');
    const kcal = Number(calories);
    if (calories === '' || Number.isNaN(kcal) || kcal < 0) return setError('Please type the calories. A guess is fine.');
    setSaving(true);
    try {
      const res = await api.logMeal({ title: title.trim(), mealType, calories: kcal });
      setTitle(''); setCalories(''); setResults(null);
      onSaved(res.warnings ?? []);
    } catch (err) {
      setError(err.message || 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <Sheet open={open} title="Add a meal" onClose={onClose}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {MEAL_TYPES.map((m) => (
            <button key={m.value} type="button" onClick={() => setMealType(m.value)} aria-pressed={mealType === m.value}
              className={`min-h-[56px] rounded-2xl border-2 text-lg font-bold ${mealType === m.value ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-400'}`}>
              {m.label}
            </button>
          ))}
        </div>
        <LabeledInput label="What did you eat?" value={title} onChange={(v) => { setTitle(v); setResults(null); }} placeholder="For example: boiled eggs and toast" />
        <BigButton variant="secondary" icon="search" disabled={searching} onClick={search}>{searching ? 'Looking…' : 'Find it in the food list'}</BigButton>
        {results && results.length > 0 && (
          <ul className="space-y-2">
            {results.map((f, i) => (
              <li key={`${f.name}-${i}`}>
                <button type="button" onClick={() => pick(f)} className="w-full rounded-2xl border-2 border-slate-300 p-3 text-left">
                  <span className="block text-lg font-bold">{f.name}</span>
                  <span className="block text-base text-slate-700">about {Math.round(f.calories ?? 0)} calories{f.servingGrams ? ` per ${f.servingGrams} g` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <LabeledInput label="Calories" hint="A rough number is fine." value={calories} onChange={(v) => setCalories(v.replace(/\D/g, ''))} inputMode="numeric" maxLength={5} />
        <ErrorBox message={error} />
        <BigButton disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save meal'}</BigButton>
      </div>
    </Sheet>
  );
}

function TodayView({ toast }) {
  const { data, error, loading, reload } = useLoad(() => api.getNutritionDay());
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState(null);

  const addWater = async () => {
    setBusy(true);
    try {
      await api.logWater(1);
      toast('Added a glass of water.');
      await reload();
    } catch (err) {
      toast(err.message || 'Could not save that.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id) => {
    try {
      await api.deleteMeal(id);
      toast('Meal removed.');
      setConfirmId(null);
      await reload();
    } catch (err) {
      toast(err.message || 'Could not remove that.');
    }
  };

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBox message={error} onRetry={reload} />;
  const { energy, water, sections, allergies } = data;
  const eaten = sections.filter((s) => s.meals.length > 0);

  return (
    <div className="space-y-5">
      <Card>
        <p className="text-xl text-slate-700">You have eaten today</p>
        <p className="text-[40px] font-extrabold leading-tight">{energy.consumedKcal} <span className="text-xl font-bold text-slate-700">calories</span></p>
        {energy.targetKcal != null && (
          <p className="text-lg text-slate-800">Your daily goal is {energy.targetKcal}. {Math.max(0, energy.targetKcal - energy.consumedKcal)} left.</p>
        )}
        {allergies.length > 0 && <p className="mt-2 text-lg font-semibold text-red-800">Avoid: {allergies.join(', ')}</p>}
      </Card>

      <Card>
        <p className="text-xl font-bold">Water</p>
        <p className="text-[40px] font-extrabold leading-tight">{water.glasses} <span className="text-xl font-bold text-slate-700">of {water.targetGlasses} glasses</span></p>
        <div className="mt-2 h-4 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
          <div className="h-full bg-sky-600" style={{ width: `${Math.min(100, (water.glasses / water.targetGlasses) * 100)}%` }} />
        </div>
        <BigButton className="mt-3" icon="water_drop" disabled={busy} onClick={addWater}>{busy ? 'Saving…' : 'I drank a glass'}</BigButton>
      </Card>

      <BigButton icon="add" onClick={() => setAdding(true)}>Add a meal</BigButton>

      {eaten.length === 0 ? (
        <Empty icon="restaurant" title="No meals added today" text="Tap Add a meal to write down what you ate." />
      ) : eaten.map((section) => (
        <Card key={section.mealType}>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-2xl font-extrabold capitalize">{section.mealType}</p>
            <p className="text-lg font-bold text-slate-700">{Math.round(section.calories)} calories</p>
          </div>
          <ul className="divide-y-2 divide-slate-100">
            {section.meals.map((m) => (
              <li key={m.id} className="py-3">
                <p className="text-xl font-bold">{m.title}</p>
                <p className="text-lg text-slate-700">{Math.round(m.calories)} calories · {timeOf(m.loggedAt)}</p>
                {confirmId === m.id ? (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <BigButton variant="secondary" onClick={() => setConfirmId(null)}>Keep it</BigButton>
                    <BigButton variant="danger" onClick={() => remove(m.id)}>Remove</BigButton>
                  </div>
                ) : <button type="button" onClick={() => setConfirmId(m.id)} className="mt-1 min-h-[44px] text-lg font-semibold text-red-800 underline">Remove this meal</button>}
              </li>
            ))}
          </ul>
        </Card>
      ))}

      <AddMealSheet open={adding} onClose={() => setAdding(false)} onSaved={(warnings) => {
        setAdding(false);
        toast(warnings.length ? `Saved. Careful: ${warnings[0].message}` : 'Meal saved.');
        reload();
      }}
      />
    </div>
  );
}

function HistoryView() {
  const [days, setDays] = useState(14);
  const { data, error, loading, reload } = useLoad(() => api.getNutritionHistory(days), [days]);
  return (
    <div className="space-y-4">
      <Segmented value={days} onChange={setDays} options={[{ value: 7, label: '7 days' }, { value: 14, label: '14 days' }, { value: 30, label: '30 days' }]} />
      {loading && !data ? <Loading /> : error && !data ? <ErrorBox message={error} onRetry={reload} /> : (
        <>
          {data.summary.daysLogged > 0 && (
            <Card>
              <p className="text-xl text-slate-700">On the days you wrote meals down, you ate about</p>
              <p className="text-[40px] font-extrabold leading-tight">{data.summary.averageKcal} <span className="text-xl font-bold text-slate-700">calories a day</span></p>
              <p className="text-lg text-slate-800">{data.summary.mealCount} meals on {data.summary.daysLogged} {data.summary.daysLogged === 1 ? 'day' : 'days'}</p>
            </Card>
          )}
          {data.days.length === 0 && <Empty icon="history" title="No meals in this time" text="Meals you add are listed here, day by day." />}
          {data.days.map((day) => (
            <Card key={day.date}>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-2xl font-extrabold">{day.label}</p>
                <p className="text-lg font-bold text-slate-700">{day.calories} calories</p>
              </div>
              <ul className="divide-y-2 divide-slate-100">
                {day.meals.map((m) => (
                  <li key={m.id} className="py-3">
                    <p className="text-xl font-bold">{m.mealLabel}: {m.title}</p>
                    <p className="text-lg text-slate-700">{m.calories} calories · {m.time}</p>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-lg text-slate-800">Water: {day.waterGlasses} glasses</p>
            </Card>
          ))}
        </>
      )}
    </div>
  );
}

export function MealsScreen({ onBack }) {
  const [view, setView] = useState('today');
  const [toast, toastNode] = useToast();
  return (
    <Page>
      <SubHeader title="Meals and water" sub="Write down what you eat and drink, and look back at past days." onBack={onBack} />
      <Segmented value={view} onChange={setView} options={[{ value: 'today', label: 'Today' }, { value: 'history', label: 'History' }]} />
      {view === 'today' ? <TodayView toast={toast} /> : <HistoryView />}
      {toastNode}
    </Page>
  );
}
