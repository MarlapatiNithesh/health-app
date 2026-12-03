import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { pickMedia } from '../../native/nativeMedia';
import { useDialog } from '../common/AppDialog';

// Log a meal: the phone's camera opens by itself (back lens) or a gallery photo is chosen,
// the person checks the photo (rotate / retake), the AI reads the food, then they correct the portions and confirm.
const num = (value) => (value === '' || value == null ? 0 : Number(value) || 0);
const r1 = (v) => Math.round(v * 10) / 10;
const MAX_SIDE = 1024;

// Turn the picked photo into a sharp, reasonably small JPEG, rotated if the person asked for it
function prepareImage(file, quarterTurns) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const turn = ((quarterTurns % 4) + 4) % 4;
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.round(img.naturalWidth * scale);
        const h = Math.round(img.naturalHeight * scale);
        const canvas = document.createElement('canvas');
        canvas.width = turn % 2 ? h : w;
        canvas.height = turn % 2 ? w : h;
        const ctx = canvas.getContext('2d');
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((turn * Math.PI) / 2);
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url);
          resolve(blob || file);
        }, 'image/jpeg', 0.82);
      } catch {
        URL.revokeObjectURL(url);
        resolve(file);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

// Fast on-device clarity & center-framing check so users know right away if their camera shot is blurry, dark, or off-center
function inspectCapturedPhoto(file) {
  return new Promise((resolve) => {
    if (!file) { resolve(null); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const w0 = img.naturalWidth || 0;
        const h0 = img.naturalHeight || 0;
        if (Math.min(w0, h0) < 400) {
          URL.revokeObjectURL(url);
          resolve({ ok: false, tip: 'Photo resolution is too small. Move slightly closer and use the main rear camera.' });
          return;
        }
        const scale = Math.min(1, 240 / Math.max(w0, h0));
        const w = Math.max(24, Math.round(w0 * scale));
        const h = Math.max(24, Math.round(h0 * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const rgba = ctx.getImageData(0, 0, w, h).data;
        const lum = new Float32Array(w * h);
        let sum = 0; let sumSq = 0; let blown = 0;
        for (let i = 0; i < w * h; i += 1) {
          const p = i * 4;
          const v = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
          lum[i] = v;
          sum += v; sumSq += v * v;
          if (v >= 245) blown += 1;
        }
        const n = w * h;
        const mean = sum / n;
        const contrast = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
        const blownShare = blown / n;

        const cx0 = Math.floor(w * 0.2); const cx1 = Math.ceil(w * 0.8);
        const cy0 = Math.floor(h * 0.2); const cy1 = Math.ceil(h * 0.8);
        let cSum = 0; let cSq = 0; let cCount = 0;
        let lapSum = 0; let lapSq = 0; let lapCount = 0;
        for (let y = cy0; y < cy1; y += 1) {
          for (let x = cx0; x < cx1; x += 1) {
            const idx = y * w + x;
            const v = lum[idx];
            cSum += v; cSq += v * v; cCount += 1;
            if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
              const lap = 4 * v - lum[idx - 1] - lum[idx + 1] - lum[idx - w] - lum[idx + w];
              lapSum += lap; lapSq += lap * lap; lapCount += 1;
            }
          }
        }
        const cMean = cCount ? cSum / cCount : 0;
        const cContrast = cCount ? Math.sqrt(Math.max(0, cSq / cCount - cMean * cMean)) : 0;
        const lapMean = lapCount ? lapSum / lapCount : 0;
        const cSharpness = lapCount ? lapSq / lapCount - lapMean * lapMean : 0;

        URL.revokeObjectURL(url);
        if (mean < 30) return resolve({ ok: false, tip: 'Photo looks very dark. Turn on flash or move to brighter light.' });
        if (mean > 238 || blownShare > 0.78) return resolve({ ok: false, tip: 'Very strong glare hides the food. Tilt the camera slightly.' });
        if (contrast < 10 || cContrast < 8) return resolve({ ok: false, tip: 'Center of frame looks empty. Place the plate clearly inside the ring.' });
        if (cSharpness < 6) return resolve({ ok: false, tip: 'Photo looks quite blurry. Hold steady and tap to focus.' });
        resolve({ ok: true, tip: 'Photo looks sharp & ready for fast 3D portion scan' });
      } catch {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

// Nutrition of an item at its (possibly corrected) weight
const at = (item, key) => ((item.per100g?.[key] ?? 0) * (item.grams || 0)) / 100;
const FOOD_TYPE_LABELS = {
  protein: 'Protein',
  grain_starch: 'Grain / Starch',
  vegetable: 'Vegetable',
  fruit: 'Fruit',
  dairy: 'Dairy',
  fat_oil: 'Fats & Oils',
  sweet_dessert: 'Sweet',
  beverage: 'Beverage',
  mixed_dish: 'Mixed Dish',
  other: 'Food',
};

export default function FoodOcrScannerScreen({ onOpenScreen, onMealLogged }) {
  const { notify } = useDialog();
  const [stage, setStage] = useState('camera'); // 'camera' | 'preview' | 'analyzing' | 'review'
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [turns, setTurns] = useState(0);
  const [hint, setHint] = useState('');
  const [scan, setScan] = useState(null);
  const [items, setItems] = useState([]);
  const [problem, setProblem] = useState('');
  const [title, setTitle] = useState('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [fiber, setFiber] = useState('');
  const [byHand, setByHand] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [opening, setOpening] = useState(false);
  const [cameraMessage, setCameraMessage] = useState('');
  const [previewCheck, setPreviewCheck] = useState(null);
  const started = useRef(false);

  const back = () => onOpenScreen?.('nutrition_dashboard');

  const choosePhoto = (picked) => {
    if (!picked) return;
    if (preview) URL.revokeObjectURL(preview);
    setFile(picked);
    setPreview(URL.createObjectURL(picked));
    setPreviewCheck(null);
    setTurns(0);
    setProblem(''); setSaveError(''); setByHand(false);
    setStage('preview');
    inspectCapturedPhoto(picked).then((res) => { if (res) setPreviewCheck(res); });
  };

  // The phone app opens its own camera (back lens) and asks for permission the first time
  const openCamera = async () => {
    setCameraMessage('');
    setOpening(true);
    try {
      choosePhoto(await pickMedia('camera'));
    } catch (err) {
      setCameraMessage(err.code === 'denied'
        ? 'The camera is off for FitSure. Please allow it: Phone Settings › Apps › FitSure › Permissions › Camera.'
        : (err.message || 'The camera could not be opened.'));
      setStage('camera');
    } finally {
      setOpening(false);
    }
  };
  const openGallery = async () => {
    setCameraMessage('');
    try {
      choosePhoto(await pickMedia('gallery'));
    } catch (err) {
      setCameraMessage(err.message || 'Could not open your photos.');
      setStage('camera');
    }
  };

  // Open the camera as soon as the screen opens
  useEffect(() => {
    if (started.current) return undefined;
    started.current = true;
    const t = setTimeout(openCamera, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  const retake = () => {
    setStage('camera'); setFile(null); setPreview(null); setPreviewCheck(null); setScan(null); setItems([]); setProblem(''); setByHand(false);
    setTitle(''); setCalories(''); setProtein(''); setCarbs(''); setFat(''); setFiber(''); setSaveError(''); setHint(''); setTurns(0);
    setTimeout(openCamera, 200);
  };

  // Put the totals boxes in line with the foods and their weights
  const syncTotals = (list) => {
    setCalories(Math.round(list.reduce((s, i) => s + at(i, 'calories'), 0)));
    setProtein(r1(list.reduce((s, i) => s + at(i, 'proteinG'), 0)));
    setCarbs(r1(list.reduce((s, i) => s + at(i, 'carbsG'), 0)));
    setFat(r1(list.reduce((s, i) => s + at(i, 'fatG'), 0)));
    setFiber(r1(list.reduce((s, i) => s + at(i, 'fiberG'), 0)));
  };

  // Send the (rotated, compressed) photo to the AI; an optional note says what the food is
  const analyze = async (overrideHint = null) => {
    const activeHint = (typeof overrideHint === 'string' ? overrideHint : hint).trim();
    if (!file) return;
    if (typeof overrideHint === 'string') setHint(overrideHint);
    setProblem(''); setSaveError('');
    setStage('analyzing');
    try {
      const ready = file ? await prepareImage(file, turns) : null;
      const res = await api.scanFoodPhoto(ready, activeHint);
      if (res?.status === 'needs_review' && res.nutrition) {
        const list = (res.items ?? []).map((i) => ({ ...i, original: i.grams }));
        setScan(res);
        setItems(list);
        setTitle(res.dish?.name || activeHint || '');
        if (list.length && list.every((i) => i.per100g)) syncTotals(list);
        else {
          setCalories(res.nutrition.calories ?? ''); setProtein(res.nutrition.proteinG ?? '');
          setCarbs(res.nutrition.carbsG ?? ''); setFat(res.nutrition.fatG ?? ''); setFiber(res.nutrition.fiberG ?? '');
        }
      } else {
        setScan(null); setItems([]);
        setProblem(res?.message || 'We could not identify the plate automatically. Type what you ate below to calculate calories.');
      }
    } catch (err) {
      setScan(null); setItems([]);
      const rawMsg = String(err?.message || '');
      const cleanMsg = /not set up|server|vision_unavailable/i.test(rawMsg)
        ? 'Type what food is in this photo below (or tap a quick item) to calculate calories and nutrients.'
        : (rawMsg || 'We could not read this photo. Please try again or type the food name below.');
      setProblem(cleanMsg);
    }
    setStage('review');
  };

  const setGrams = (index, value) => {
    const next = items.map((i, n) => (n === index ? { ...i, grams: value === '' ? '' : Math.max(0, Math.min(3000, Number(value) || 0)) } : i));
    setItems(next);
    syncTotals(next);
  };
  const setItemName = (index, name) => {
    setItems((prev) => prev.map((i, n) => (n === index ? { ...i, name } : i)));
  };
  const addBlankItem = () => {
    const empty = { name: '', grams: 100, original: 100, foodType: 'other', per100g: { calories: 130, proteinG: 4, carbsG: 20, fatG: 3, fiberG: 2, sugarG: 1, sodiumMg: 120 }, source: { type: 'manual' } };
    const next = [...items, empty];
    setItems(next);
    syncTotals(next);
  };
  const recalculateEditedItems = async () => {
    const valid = items.filter((i) => i.name?.trim() && Number(i.grams) > 0);
    if (!valid.length) return;
    try {
      const calc = await api.calculateFoodNutrition(valid.map((i) => ({ name: i.name.trim(), grams: Math.round(Number(i.grams)) })));
      if (calc?.items?.length) {
        const merged = valid.map((orig, idx) => {
          const hit = calc.items[idx];
          if (!hit?.matched) return orig;
          return { ...orig, name: hit.name, grams: hit.grams, per100g: hit.per100g, source: hit.source };
        });
        setItems(merged);
        syncTotals(merged);
      }
    } catch {
      syncTotals(items);
    }
  };
  const nudge = (index, factor) => setGrams(index, Math.max(1, Math.round((Number(items[index].grams) || 0) * factor)));
  const removeItem = (index) => {
    const next = items.filter((_, n) => n !== index);
    setItems(next);
    syncTotals(next);
  };

  const handleConfirm = async () => {
    setSaveError('');
    if (!title.trim()) { setSaveError('Please give the meal a name.'); return; }
    const payloadItems = items
      .filter((i) => i.name && Number(i.grams) > 0)
      .map((i) => ({ name: i.name, grams: Math.round(Number(i.grams)), calories: Math.round(at(i, 'calories')) }));
    setSaving(true);
    try {
      // no meal type is sent: the server files it under breakfast, lunch, dinner or snack by the time of day
      const saved = await api.logNutritionMeal({
        title: title.trim(),
        calories: num(calories),
        proteinG: num(protein),
        carbsG: num(carbs),
        fatG: num(fat),
        fiberG: num(fiber),
        source: scan ? 'food_photo' : 'manual',
        ...(payloadItems.length ? { items: payloadItems } : {}),
        ...(scan?.photoUrl ? { photoUrl: scan.photoUrl } : {}),
      });
      const warning = saved?.warnings?.[0]?.message;
      if (warning) await notify({ title: 'Please note', message: warning });
      if (onMealLogged) onMealLogged(); else back();
    } catch (err) {
      setSaveError(err?.message || 'Could not save the meal. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const showForm = stage === 'review' && (scan || byHand);
  const edited = items.some((i) => Number(i.grams) !== Number(i.original));
  const totalWeightG = Math.round(items.reduce((sum, i) => sum + (Number(i.grams) || 0), 0)) || scan?.totalWeightG || 0;
  const range = scan?.range?.calories;
  const unsure = scan && scan.confidence < 0.55;

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#f7f8fb] text-[#131b2e] flex flex-col font-sans select-none overflow-x-hidden">
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-100 px-4 h-14 flex items-center space-x-2.5">
        <button type="button" onClick={back} aria-label="Back" className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer">
          <span className="material-symbols-outlined text-[20px]">arrow_back</span>
        </button>
        <div>
          <h1 className="text-sm font-bold text-slate-900 leading-tight">Log a meal</h1>
          <p className="text-[11px] text-slate-500 leading-tight">
            {stage === 'preview' ? 'Check your photo' : stage === 'review' ? 'Check the foods and amounts' : 'Take a photo of your food'}
          </p>
        </div>
      </header>

      <main className="flex-1 px-4 pt-3 pb-8 space-y-3">
        {/* 1. The camera opens by itself; these are for opening it again or choosing a photo instead */}
        {stage === 'camera' && (
          <>
            <div className="relative rounded-3xl bg-slate-900 overflow-hidden aspect-[4/3.4] flex items-center justify-center">
              <div className="absolute inset-6 pointer-events-none">
                <div className="absolute top-0 left-0 w-9 h-9 border-t-4 border-l-4 border-[#97E432] rounded-tl-2xl"></div>
                <div className="absolute top-0 right-0 w-9 h-9 border-t-4 border-r-4 border-[#97E432] rounded-tr-2xl"></div>
                <div className="absolute bottom-0 left-0 w-9 h-9 border-b-4 border-l-4 border-[#97E432] rounded-bl-2xl"></div>
                <div className="absolute bottom-0 right-0 w-9 h-9 border-b-4 border-r-4 border-[#97E432] rounded-br-2xl"></div>
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="w-44 h-44 rounded-full border-2 border-dashed border-[#97E432]/65" />
                </div>
              </div>
              <div className="text-center px-8 relative z-10">
                <span className="material-symbols-outlined text-[44px] text-[#97E432]">restaurant</span>
                <p className="text-white text-sm font-bold leading-snug mt-1">{opening ? 'Opening the camera…' : 'Center your plate inside the ring'}</p>
                <p className="text-slate-300 text-xs mt-1">{opening ? 'Allow the camera if asked' : 'Hold at a slight ~35° angle so food height is clear'}</p>
              </div>
            </div>

            <div className="rounded-2xl bg-white border border-slate-100 p-3 text-[11px] font-semibold text-slate-600 space-y-1">
              <p>🎯 Fit the whole plate or bowl inside the center ring (~35° angle shows 3D mound height).</p>
              <p>💡 Bright indoor light and a steady hand keep textures crisp — avoid glare or shadows.</p>
              <p>🥄 Include a spoon, bowl rim, or cup edge for accurate weight & volume scaling.</p>
            </div>

            {cameraMessage && (
              <p className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs font-bold text-amber-950 leading-snug">{cameraMessage}</p>
            )}
            <button type="button" disabled={opening} onClick={openCamera} className="w-full py-3.5 rounded-2xl bg-[#97E432] hover:bg-[#8edb29] text-slate-950 font-black text-base shadow-glow-lime flex items-center justify-center space-x-2 active:scale-[0.98] transition cursor-pointer">
              <span className="material-symbols-outlined text-[24px]">photo_camera</span>
              <span>{opening ? 'Opening…' : 'Open camera'}</span>
            </button>
            <button type="button" onClick={openGallery} className="w-full py-3 rounded-2xl bg-white border border-slate-200 text-slate-700 font-bold text-sm flex items-center justify-center space-x-2 active:scale-[0.98] transition cursor-pointer">
              <span className="material-symbols-outlined text-[20px]">photo_library</span>
              <span>Upload from gallery</span>
            </button>
          </>
        )}

        {/* 2. Look at the photo before it is sent: turn it, take it again, or say what the food is */}
        {stage === 'preview' && preview && (
          <>
            <div className="rounded-3xl overflow-hidden bg-slate-900 border border-slate-100 shadow-sm flex items-center justify-center aspect-[4/3.4]">
              <img src={preview} alt="Your meal" className="max-w-full max-h-full object-contain transition-transform" style={{ transform: `rotate(${turns * 90}deg)${turns % 2 ? ' scale(0.75)' : ''}` }} />
            </div>
            {previewCheck && (
              <div className={`rounded-2xl px-3 py-2 border text-xs font-bold flex items-center gap-2 ${
                previewCheck.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}>
                <span className="material-symbols-outlined text-[18px]">
                  {previewCheck.ok ? 'verified' : 'warning'}
                </span>
                <span>{previewCheck.tip}</span>
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <button type="button" onClick={() => setTurns((t) => (t + 1) % 4)} className="py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center space-x-1 cursor-pointer">
                <span className="material-symbols-outlined text-[18px]">rotate_right</span><span>Rotate</span>
              </button>
              <button type="button" onClick={retake} className="py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center space-x-1 cursor-pointer">
                <span className="material-symbols-outlined text-[18px]">photo_camera</span><span>Retake</span>
              </button>
              <button type="button" onClick={openGallery} className="py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center space-x-1 cursor-pointer">
                <span className="material-symbols-outlined text-[18px]">photo_library</span><span>Gallery</span>
              </button>
            </div>
            <div className="rounded-2xl bg-white border border-slate-100 p-3 space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">What is it? (optional)</label>
              <input
                type="text"
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                placeholder="For example: pumpkin seeds, 1 small bowl"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold text-slate-900 focus:outline-none focus:border-[#7cc81f]"
              />
              <p className="text-[10px] font-medium text-slate-500">If you know the food or the amount, tell us. It makes the estimate better.</p>
            </div>
            <button type="button" onClick={() => analyze()} className="w-full py-3.5 rounded-2xl bg-[#97E432] hover:bg-[#8edb29] text-slate-950 font-black text-base shadow-glow-lime flex items-center justify-center space-x-2 active:scale-[0.98] transition cursor-pointer">
              <span className="material-symbols-outlined text-[22px]">check_circle</span>
              <span>Use this photo</span>
            </button>
          </>
        )}

        {/* 3. The AI is reading the meal */}
        {stage === 'analyzing' && (
          <div className="rounded-3xl bg-white border border-slate-100 shadow-sm overflow-hidden">
            <div className="relative aspect-[4/3]">
              {preview && <img src={preview} alt="Your meal" className="w-full h-full object-cover" style={{ transform: `rotate(${turns * 90}deg)${turns % 2 ? ' scale(0.75)' : ''}` }} />}
              <div className="absolute inset-x-6 top-[45%] h-[3px] bg-gradient-to-r from-transparent via-[#a3e635] to-transparent shadow-[0_0_16px_#a3e635] animate-pulse"></div>
            </div>
            <div className="p-4 text-center">
              <p className="text-sm font-bold text-slate-900">Reading your meal…</p>
              <p className="text-xs text-slate-500 mt-0.5">Finding each food and how much there is</p>
            </div>
          </div>
        )}

        {/* 4. Check it, correct the amounts and confirm */}
        {stage === 'review' && (
          <>
            {preview && (
              <div className="rounded-3xl overflow-hidden bg-white border border-slate-100 shadow-sm">
                <img src={preview} alt="Your meal" className="w-full h-44 object-cover" style={turns ? { transform: `rotate(${turns * 90}deg) scale(${turns % 2 ? 0.75 : 1})` } : undefined} />
              </div>
            )}

            {problem && !byHand && (
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 space-y-2.5">
                <p className="text-sm font-bold text-amber-950">{problem}</p>
                <div className="space-y-2 pt-0.5">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={hint}
                      onChange={(e) => setHint(e.target.value)}
                      placeholder="e.g. pumpkin seeds, 1 bowl or 2 idlis"
                      className="flex-1 px-3 py-2 rounded-xl bg-white border border-amber-200 text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#7cc81f]"
                    />
                    <button
                      type="button"
                      disabled={!hint.trim()}
                      onClick={() => analyze(hint)}
                      className="px-3.5 py-2 rounded-xl bg-[#97E432] text-slate-950 font-black text-xs cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      Calculate
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {['Pumpkin seeds', 'Dal & Rice', 'Roti & Sabzi', 'Idli Sambar', 'Oats bowl', 'Boiled eggs'].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => analyze(chip)}
                        className="px-2.5 py-1 rounded-full bg-white border border-amber-200 text-[11px] font-bold text-slate-800 cursor-pointer"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                </div>
                <button type="button" onClick={retake} className="w-full py-2.5 rounded-xl bg-neutral-900 text-white font-bold text-sm active:scale-95 transition cursor-pointer">Take another photo</button>
                <button type="button" onClick={() => setStage('preview')} className="w-full py-2 rounded-xl bg-white border border-slate-300 text-slate-700 font-semibold text-xs cursor-pointer">Try this photo again</button>
                <button type="button" onClick={() => setByHand(true)} className="w-full py-2 rounded-xl bg-white border border-slate-300 text-slate-700 font-semibold text-xs cursor-pointer">Enter the meal by hand</button>
              </div>
            )}

            {showForm && (
              <div className="space-y-2.5">
                {scan && (
                  <div className={`rounded-2xl px-3.5 py-2.5 border ${unsure ? 'bg-amber-50 border-amber-200' : 'bg-limeSoft border-limeBright/40'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <p className={`text-sm font-bold ${unsure ? 'text-amber-950' : 'text-emerald-950'}`}>
                        {unsure
                          ? 'Low confidence — please review foods & weights.'
                          : `Found ${items.length} ${items.length === 1 ? 'item' : 'items'} · Est. ${totalWeightG} g`}
                      </p>
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${
                        unsure ? 'bg-amber-200/80 text-amber-950' : 'bg-white text-emerald-900'
                      }`}>
                        {Math.round((scan.confidence ?? 0.5) * 100)}% confidence
                      </span>
                    </div>
                    <p className="text-[11px] font-semibold text-slate-600 mt-0.5">
                      2D photo estimate (not scale-measured){' · '}
                      {range && range[0] !== range[1] ? `est. ${range[0]}–${range[1]} kcal` : `est. ${calories} kcal`}. Edit names or grams if needed.
                    </p>
                  </div>
                )}

                {scan && (
                  <div className="rounded-2xl bg-white border border-slate-200 p-3 space-y-2">
                    <p className="text-xs font-bold text-slate-800">
                      {unsure ? 'What is this food, and how much is there?' : 'Wrong food detected? Tell FitSure & re-check'}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {['Dal & Rice', 'Roti & Sabzi', 'Idli Sambar', 'Paneer curry', 'Oats bowl', 'Salad'].map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={async () => {
                            setHint(chip);
                            setProblem(''); setSaveError('');
                            setStage('analyzing');
                            try {
                              const ready = await prepareImage(file, turns);
                              const res = await api.scanFoodPhoto(ready, chip);
                              if (res?.status === 'needs_review' && res.nutrition) {
                                const list = (res.items ?? []).map((it) => ({ ...it, original: it.grams }));
                                setScan(res); setItems(list); setTitle(res.dish?.name || chip);
                                if (list.length && list.every((it) => it.per100g)) syncTotals(list);
                                else {
                                  setCalories(res.nutrition.calories ?? ''); setProtein(res.nutrition.proteinG ?? '');
                                  setCarbs(res.nutrition.carbsG ?? ''); setFat(res.nutrition.fatG ?? ''); setFiber(res.nutrition.fiberG ?? '');
                                }
                              } else {
                                setScan(null); setItems([]);
                                setProblem(res?.message || 'Could not re-analyze this photo.');
                              }
                            } catch (err) {
                              setProblem(err?.message || 'Could not re-analyze this photo.');
                            }
                            setStage('review');
                          }}
                          className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-[#97E432]/30 text-[11px] font-bold text-slate-800 cursor-pointer"
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={hint}
                        onChange={(e) => setHint(e.target.value)}
                        placeholder="e.g. roasted oats, 1 small bowl"
                        className="flex-1 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold focus:outline-none focus:border-[#7cc81f]"
                      />
                      <button type="button" onClick={() => analyze()} className="px-3.5 py-2 rounded-xl bg-neutral-900 text-white font-bold text-xs cursor-pointer shrink-0">Re-check</button>
                    </div>
                  </div>
                )}

                {(scan?.warnings ?? []).map((w, i) => (
                  <p key={i} className="rounded-2xl bg-red-50 border border-red-200 p-3 text-sm font-bold text-red-700">{w.message}</p>
                ))}

                <div className="rounded-3xl bg-white border border-slate-100 shadow-sm p-3.5 space-y-3">
                  <div>
                    <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Meal name</label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="For example: Rice and dal"
                      className="w-full mt-1 px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-bold text-slate-900 focus:outline-none focus:border-[#7cc81f]"
                    />
                  </div>

                  {/* every food found, one by one: edit name or weight (grams) and nutrients follow */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                        On the plate {totalWeightG > 0 ? `· ${totalWeightG} g total` : ''}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {items.length > 0 && (
                          <button type="button" onClick={recalculateEditedItems} className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 cursor-pointer">
                            Recalculate
                          </button>
                        )}
                        <button type="button" onClick={addBlankItem} className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-lime-100 text-emerald-900 cursor-pointer">
                          + Add food
                        </button>
                      </div>
                    </div>
                    {items.length > 0 && (
                      <div className="space-y-1.5">
                        {items.map((i, idx) => (
                          <div key={idx} className="bg-slate-50 rounded-xl px-3 py-2 border border-slate-100">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <input
                                    type="text"
                                    value={i.name}
                                    onChange={(e) => setItemName(idx, e.target.value)}
                                    onBlur={() => { if (i.name?.trim()) recalculateEditedItems(); }}
                                    placeholder="Food name (e.g. Chapati)"
                                    className="text-xs font-bold text-slate-900 bg-transparent border-b border-transparent focus:border-lime-500 focus:bg-white rounded px-1 py-0.5 w-full min-w-0 outline-none"
                                  />
                                  {i.foodType && (
                                    <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 shrink-0">
                                      {FOOD_TYPE_LABELS[i.foodType] || i.foodType}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] font-semibold text-slate-500 mt-0.5">
                                  {i.household ? `${i.household} · ` : ''}
                                  P {r1(at(i, 'proteinG'))}g · C {r1(at(i, 'carbsG'))}g · F {r1(at(i, 'fatG'))}g · Fibre {r1(at(i, 'fiberG'))}g ·{' '}
                                  {i.source?.type === 'usda' ? 'USDA DB' : i.source?.type === 'indian_food_db' ? 'Indian Food DB' : 'AI 2D estimate'}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-xs font-black text-slate-800">{Math.round(at(i, 'calories'))} kcal</span>
                                <button type="button" onClick={() => removeItem(idx)} aria-label={`Remove ${i.name}`} className="w-6 h-6 rounded-full bg-white border border-slate-200 text-slate-500 text-xs cursor-pointer">✕</button>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 mt-1.5">
                              <button type="button" onClick={() => nudge(idx, 0.8)} aria-label="Less" className="w-8 h-8 rounded-lg bg-white border border-slate-200 text-base font-black text-slate-700 cursor-pointer">−</button>
                              <div className="flex items-center flex-1 min-w-0 bg-white border border-slate-200 rounded-lg px-2 h-8">
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  value={i.grams}
                                  onChange={(e) => setGrams(idx, e.target.value)}
                                  className="w-full min-w-0 bg-transparent text-sm font-black text-slate-900 focus:outline-none"
                                />
                                <span className="text-[10px] font-bold text-slate-400 ml-1">grams</span>
                              </div>
                              <button type="button" onClick={() => nudge(idx, 1.25)} aria-label="More" className="w-8 h-8 rounded-lg bg-white border border-slate-200 text-base font-black text-slate-700 cursor-pointer">+</button>
                            </div>
                          </div>
                        ))}
                        <p className="text-[10px] font-medium text-slate-500 mt-1.5">
                          {edited ? 'Amounts updated — nutrition recalculated automatically.' : 'Tap any food name or adjust grams before logging.'}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-5 gap-1.5">
                    {[['Calories', calories, setCalories, 'kcal', 'bg-slate-50 border-slate-200'], ['Protein', protein, setProtein, 'g', 'bg-emerald-50 border-emerald-200'], ['Carbs', carbs, setCarbs, 'g', 'bg-sky-50 border-sky-200'], ['Fat', fat, setFat, 'g', 'bg-violet-50 border-violet-200'], ['Fibre', fiber, setFiber, 'g', 'bg-amber-50 border-amber-200']].map(([label, value, set, unit, tone]) => (
                      <div key={label} className={`rounded-xl border px-1.5 py-2 ${tone}`}>
                        <div className="text-[9px] font-bold text-slate-500 truncate">{label}</div>
                        <input
                          type="number"
                          inputMode="decimal"
                          value={value}
                          onChange={(e) => set(e.target.value)}
                          className="w-full bg-transparent text-sm font-black text-slate-900 focus:outline-none"
                        />
                        <div className="text-[9px] font-semibold text-slate-400">{unit}</div>
                      </div>
                    ))}
                  </div>
                  {scan?.composition?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {scan.composition.map((c) => (
                        <span key={c.type} className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {FOOD_TYPE_LABELS[c.type] || c.type}: {c.percent}% ({c.calories} kcal)
                        </span>
                      ))}
                      {scan?.nutrition?.glycemicIndex != null && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                          GI {scan.nutrition.glycemicIndex}
                        </span>
                      )}
                    </div>
                  )}
                  {scan?.reliability?.note && <p className="text-[10px] font-medium text-slate-500">{scan.reliability.note}</p>}
                </div>

                {saveError && <p className="text-sm font-bold text-red-700 text-center">{saveError}</p>}

                <button
                  type="button"
                  disabled={saving}
                  onClick={handleConfirm}
                  className="w-full py-3.5 rounded-2xl bg-[#97E432] hover:bg-[#8edb29] text-slate-950 font-black text-base shadow-glow-lime flex items-center justify-center space-x-2 active:scale-[0.98] transition cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[22px]">check_circle</span>
                  <span>{saving ? 'Saving…' : 'Yes, log this meal'}</span>
                </button>
                <button type="button" onClick={retake} className="w-full py-2.5 rounded-2xl bg-white border border-slate-300 text-slate-700 font-bold text-sm cursor-pointer">Take another photo</button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
