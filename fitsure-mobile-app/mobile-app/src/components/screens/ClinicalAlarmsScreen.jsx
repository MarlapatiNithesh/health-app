import React, { useState, useEffect } from 'react';
import { api } from '../../services/api';
import { VoiceAlertModal } from '../common/VoiceAlertModal';
import { voiceAlertService, VOICE_SETTINGS_EVENT } from '../../services/voiceAlertService';

const DEFAULT_WINDOWS = {
  breakfast: { start: '08:00', end: '09:30' },
  lunch: { start: '12:30', end: '14:00' },
  snack: { start: '16:30', end: '17:30' },
  dinner: { start: '19:30', end: '21:00' },
};

export default function ClinicalAlarmsScreen({ onOpenScreen }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [masterAlarms, setMasterAlarms] = useState(true);
  const [preReminderMinutes, setPreReminderMinutes] = useState(15);
  const [mealWindows, setMealWindows] = useState(DEFAULT_WINDOWS);
  const [sleepSchedule, setSleepSchedule] = useState({
    enabled: true,
    fastingStartsAt: '21:30',
    bedtime: '22:30',
    wakeTime: '07:00',
    quietHoursEnabled: true,
  });
  const [medEscalationEnabled, setMedEscalationEnabled] = useState(true);
  const [medEscalationMinutes, setMedEscalationMinutes] = useState(60);
  const [mealEscalationEnabled, setMealEscalationEnabled] = useState(true);
  const [mealEscalationMinutes, setMealEscalationMinutes] = useState(60);
  const [medicationAlarms, setMedicationAlarms] = useState([]);
  const [nextUp, setNextUp] = useState(null);

  const [voiceSettings, setVoiceSettings] = useState(() => voiceAlertService.getSettings());
  const [voiceAlertTarget, setVoiceAlertTarget] = useState(null);
  const [toastText, setToastText] = useState('');

  useEffect(() => {
    const sync = (e) => setVoiceSettings(e?.detail || voiceAlertService.getSettings());
    window.addEventListener(VOICE_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(VOICE_SETTINGS_EVENT, sync);
  }, []);

  useEffect(() => {
    let active = true;
    api.getAlarms()
      .then((res) => {
        const alarms = res?.alarms || res;
        if (!active || !alarms) return;
        setMasterAlarms(alarms.smartChimes ?? true);
        setPreReminderMinutes(alarms.preReminderMinutes ?? 15);
        if (alarms.mealWindows) {
          setMealWindows({
            breakfast: { start: alarms.mealWindows.breakfast?.start || '08:00', end: alarms.mealWindows.breakfast?.end || '09:30' },
            lunch: { start: alarms.mealWindows.lunch?.start || '12:30', end: alarms.mealWindows.lunch?.end || '14:00' },
            snack: { start: alarms.mealWindows.snack?.start || '16:30', end: alarms.mealWindows.snack?.end || '17:30' },
            dinner: { start: alarms.mealWindows.dinner?.start || '19:30', end: alarms.mealWindows.dinner?.end || '21:00' },
          });
        }
        if (alarms.sleepSchedule) {
          setSleepSchedule((prev) => ({ ...prev, ...alarms.sleepSchedule }));
        }
        if (alarms.escalation) {
          setMedEscalationEnabled(alarms.escalation.enabled ?? true);
          setMedEscalationMinutes(alarms.escalation.afterMinutes ?? 60);
        }
        if (alarms.missedMealEscalation) {
          setMealEscalationEnabled(alarms.missedMealEscalation.enabled ?? true);
          setMealEscalationMinutes(alarms.missedMealEscalation.afterMinutes ?? 60);
        }
        setMedicationAlarms(alarms.medicationAlarms || []);
        setNextUp(alarms.nextUp || null);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const updateVoice = (patch) => {
    setVoiceSettings(voiceAlertService.saveSettings(patch));
  };

  const showToast = (msg) => {
    setToastText(msg);
    setTimeout(() => setToastText(''), 2800);
  };

  const handleSaveAlarms = async () => {
    setSaving(true);
    try {
      await api.updateAlarms({
        smartChimes: masterAlarms,
        preReminderMinutes,
        mealWindows: {
          breakfast: { ...mealWindows.breakfast, reminderMinutesBefore: preReminderMinutes },
          lunch: { ...mealWindows.lunch, reminderMinutesBefore: preReminderMinutes },
          snack: { ...mealWindows.snack, reminderMinutesBefore: preReminderMinutes },
          dinner: { ...mealWindows.dinner, reminderMinutesBefore: preReminderMinutes },
        },
        sleepSchedule,
        escalation: {
          enabled: medEscalationEnabled,
          afterMinutes: medEscalationMinutes,
        },
        missedMealEscalation: {
          enabled: mealEscalationEnabled,
          afterMinutes: mealEscalationMinutes,
        },
      });
      showToast('✓ Schedule, sleep & 1-hr guardian alerts saved!');
    } catch (err) {
      showToast(err?.message || 'Could not save schedule. Check times.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="relative w-full max-w-[430px] mx-auto min-h-screen bg-[#faf8ff] text-[#131b2e] flex flex-col justify-between font-sans select-none overflow-x-hidden">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-xl border-b border-slate-100 shadow-xs">
        <div className="h-16 px-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenScreen?.('care')}
              aria-label="Back"
              className="w-10 h-10 rounded-full flex items-center justify-center text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[24px]">arrow_back</span>
            </button>
            <h1 className="text-[17px] font-bold text-slate-900 tracking-tight">Alarms &amp; Daily Schedule</h1>
          </div>
          <button
            type="button"
            onClick={() => onOpenScreen?.('more')}
            className="w-8 h-8 rounded-full bg-[#97E432] text-black font-bold flex items-center justify-center text-xs shadow-xs cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">settings</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-4 pt-3 pb-28 space-y-4">
        {/* Master Control Card */}
        <div className="bg-white rounded-3xl p-4 shadow-xs border border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#ecfccb] flex items-center justify-center">
                <span className="material-symbols-outlined text-[20px] text-[#4d7c0f]">notifications_active</span>
              </div>
              <div>
                <p className="text-xs font-bold text-slate-900">Smart Scheduled Chimes &amp; Push</p>
                <p className="text-[11px] text-slate-500">Systematic alerts for meds, meals &amp; sleep</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setMasterAlarms(!masterAlarms)}
              className={`w-12 h-6 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                masterAlarms ? 'bg-[#97E432]' : 'bg-slate-300'
              }`}
            >
              <div className={`w-5 h-5 rounded-full bg-white shadow-xs transform transition-transform ${
                masterAlarms ? 'translate-x-6' : 'translate-x-0'
              }`}></div>
            </button>
          </div>

          {/* Pre-reminder selector */}
          <div className="pt-2 border-t border-slate-100">
            <p className="text-[11px] font-bold text-slate-800 mb-1.5">
              Advance Reminder Before Meds &amp; Meals
            </p>
            <div className="grid grid-cols-3 gap-2">
              {[0, 10, 15].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setPreReminderMinutes(mins)}
                  className={`py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition ${
                    preReminderMinutes === mins
                      ? 'border-[#97E432] bg-[#ecfccb] text-slate-900'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  {mins === 0 ? 'At due time' : `${mins}m before`}
                </button>
              ))}
            </div>
          </div>

          {/* Next Up Alert Pill */}
          <div className="bg-gradient-to-r from-[#ecfccb] to-lime-50 rounded-2xl p-3 flex items-center gap-3 border border-[#bef264]/40">
            <div className="w-8 h-8 rounded-full bg-[#97E432] text-black flex items-center justify-center shrink-0 shadow-xs">
              <span className="material-symbols-outlined text-[18px]">alarm</span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-[#3f6212] font-black uppercase tracking-wider">
                  {nextUp ? `Next Up • in ${nextUp.inMinutes}m` : loading ? 'Loading schedule…' : 'Today Complete'}
                </span>
                <span className="text-[11px] text-slate-600 font-bold">{nextUp?.time || ''}</span>
              </div>
              <p className="text-xs text-slate-800 font-bold truncate mt-0.5">
                {nextUp ? nextUp.title : 'All scheduled alarms completed for today'}
              </p>
            </div>
          </div>
        </div>

        {/* Section: Two-Way Spoken Voice Reminders */}
        <section className="bg-white rounded-3xl p-4 shadow-xs border border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-800 flex items-center justify-center">
                <span className="material-symbols-outlined text-[22px]">record_voice_over</span>
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900">Two-Way Voice Alarms</h3>
                <p className="text-[11px] text-slate-500">Audio chime, spoken instructions &amp; voice replies</p>
              </div>
            </div>
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${voiceSettings.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>
              {voiceSettings.enabled ? 'Active' : 'Muted'}
            </span>
          </div>

          <div className="space-y-2 pt-1 border-t border-slate-100">
            <div className="py-1">
              <p className="text-xs font-bold text-slate-800 mb-1.5">Voice Language</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => updateVoice({ language: 'en' })}
                  className={`py-2 px-3 rounded-xl border text-xs font-bold cursor-pointer transition ${
                    voiceSettings.language === 'en'
                      ? 'border-[#97E432] bg-[#ecfccb] text-slate-900'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  English (India)
                </button>
                <button
                  type="button"
                  onClick={() => updateVoice({ language: 'hi' })}
                  className={`py-2 px-3 rounded-xl border text-xs font-bold cursor-pointer transition ${
                    voiceSettings.language === 'hi'
                      ? 'border-[#97E432] bg-[#ecfccb] text-slate-900'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  हिंदी (Hindi)
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <p className="text-xs font-bold text-slate-800">Spoken Voice Instructions</p>
                <p className="text-[10px] text-slate-400">Natural voice speaks medicine or meal prompt</p>
              </div>
              <button
                type="button"
                onClick={() => updateVoice({ enabled: !voiceSettings.enabled })}
                className={`w-10 h-5 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                  voiceSettings.enabled ? 'bg-[#97E432]' : 'bg-slate-300'
                }`}
              >
                <div className={`w-4 h-4 rounded-full bg-white shadow-xs transform transition-transform ${
                  voiceSettings.enabled ? 'translate-x-5' : 'translate-x-0'
                }`}></div>
              </button>
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <p className="text-xs font-bold text-slate-800">Auto-Listen for Reply (8s)</p>
                <p className="text-[10px] text-slate-400">Say &ldquo;Taken&rdquo;, &ldquo;Not taken&rdquo;, or &ldquo;ले लिया&rdquo;</p>
              </div>
              <button
                type="button"
                onClick={() => updateVoice({ autoListen: !voiceSettings.autoListen })}
                className={`w-10 h-5 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                  voiceSettings.autoListen ? 'bg-[#97E432]' : 'bg-slate-300'
                }`}
              >
                <div className={`w-4 h-4 rounded-full bg-white shadow-xs transform transition-transform ${
                  voiceSettings.autoListen ? 'translate-x-5' : 'translate-x-0'
                }`}></div>
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setVoiceAlertTarget({
                type: 'medicine',
                title: medicationAlarms[0]?.label || 'Metformin 500mg',
                subtitle: voiceSettings.language === 'hi'
                  ? 'नाश्ते के बाद पानी के साथ लें'
                  : 'Take with a glass of water after breakfast',
              });
            }}
            className="w-full py-2.5 rounded-xl bg-[#97E432] hover:bg-limeAccent text-slate-950 font-black text-xs shadow-sm flex items-center justify-center gap-1.5 active:scale-98 transition cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">volume_up</span>
            <span>{voiceSettings.language === 'hi' ? 'वॉइस अलार्म टेस्ट करें' : 'Test Two-Way Voice Alarm'}</span>
          </button>
        </section>

        {/* Section: CloseOne Guardian 1-Hour Safety Escalation */}
        <section className="bg-white rounded-3xl p-4 shadow-xs border border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-red-600 text-[20px]">shield_person</span>
              <h3 className="text-xs font-bold text-slate-900">CloseOne Guardian 1-Hour Alerts</h3>
            </div>
            <span className="text-[10px] font-bold bg-red-50 text-red-700 px-2 py-0.5 rounded-full border border-red-200">
              Email Escalation
            </span>
          </div>
          <p className="text-[11px] text-slate-500 leading-snug">
            If a scheduled medicine or meal is still not taken/logged <strong>1 hour (60 mins)</strong> after its scheduled time (even if snoozed), an email alert is sent to your CloseOne Guardians.
          </p>

          <div className="space-y-2 pt-1 border-t border-slate-100">
            <div className="flex items-center justify-between py-1">
              <div>
                <p className="text-xs font-bold text-slate-800">Missed Medicine Alert ({medEscalationMinutes}m)</p>
                <p className="text-[10px] text-slate-400">Emails guardians 1 hour past due dose</p>
              </div>
              <button
                type="button"
                onClick={() => setMedEscalationEnabled(!medEscalationEnabled)}
                className={`w-10 h-5 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                  medEscalationEnabled ? 'bg-[#97E432]' : 'bg-slate-300'
                }`}
              >
                <div className={`w-4 h-4 rounded-full bg-white shadow-xs transform transition-transform ${
                  medEscalationEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}></div>
              </button>
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <p className="text-xs font-bold text-slate-800">Missed Meal Alert ({mealEscalationMinutes}m)</p>
                <p className="text-[10px] text-slate-400">Emails guardians 1 hour past scheduled meal</p>
              </div>
              <button
                type="button"
                onClick={() => setMealEscalationEnabled(!mealEscalationEnabled)}
                className={`w-10 h-5 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                  mealEscalationEnabled ? 'bg-[#97E432]' : 'bg-slate-300'
                }`}
              >
                <div className={`w-4 h-4 rounded-full bg-white shadow-xs transform transition-transform ${
                  mealEscalationEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}></div>
              </button>
            </div>
          </div>
        </section>

        {/* Section: Scheduled Meal Windows */}
        <section className="bg-white rounded-3xl p-4 shadow-xs border border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-lime-700 text-[20px]">restaurant</span>
              <h3 className="text-xs font-bold text-slate-900">Meal Schedule &amp; Reminders</h3>
            </div>
            <span className="text-[10px] font-bold bg-lime-100 text-lime-900 px-2 py-0.5 rounded-full">
              {preReminderMinutes}m pre-cue
            </span>
          </div>

          <div className="space-y-2">
            {[
              ['breakfast', 'Breakfast'],
              ['lunch', 'Lunch'],
              ['snack', 'Evening Snack'],
              ['dinner', 'Dinner'],
            ].map(([key, label]) => (
              <div key={key} className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-50 border border-slate-100">
                <span className="text-xs font-bold text-slate-800 w-20">{label}</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="time"
                    value={mealWindows[key]?.start || '08:00'}
                    onChange={(e) => setMealWindows((prev) => ({
                      ...prev,
                      [key]: { ...prev[key], start: e.target.value },
                    }))}
                    className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-900"
                  />
                  <span className="text-[10px] text-slate-400 font-bold">to</span>
                  <input
                    type="time"
                    value={mealWindows[key]?.end || '09:30'}
                    onChange={(e) => setMealWindows((prev) => ({
                      ...prev,
                      [key]: { ...prev[key], end: e.target.value },
                    }))}
                    className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-900"
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Section: Sleep & Fasting Schedule */}
        <section className="bg-white rounded-3xl p-4 shadow-xs border border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="material-symbols-outlined text-slate-700 text-[20px]">bedtime</span>
              <h3 className="text-xs font-bold text-slate-900">Sleep &amp; Fasting Guard</h3>
            </div>
            <button
              type="button"
              onClick={() => setSleepSchedule((s) => ({ ...s, enabled: !s.enabled }))}
              className={`w-10 h-5 rounded-full p-0.5 flex items-center transition-colors cursor-pointer ${
                sleepSchedule.enabled ? 'bg-[#97E432]' : 'bg-slate-300'
              }`}
            >
              <div className={`w-4 h-4 rounded-full bg-white shadow-xs transform transition-transform ${
                sleepSchedule.enabled ? 'translate-x-5' : 'translate-x-0'
              }`}></div>
            </button>
          </div>
          <p className="text-[10px] text-slate-500">
            Pauses step &amp; hydration prompts overnight while keeping bedtime medicines &amp; critical alerts active.
          </p>

          <div className="grid grid-cols-3 gap-2">
            <label className="p-2 rounded-2xl bg-slate-50 border border-slate-100 text-center">
              <span className="text-[10px] text-slate-400 font-semibold block">Fasting</span>
              <input
                type="time"
                value={sleepSchedule.fastingStartsAt || '21:30'}
                onChange={(e) => setSleepSchedule((s) => ({ ...s, fastingStartsAt: e.target.value }))}
                className="mt-1 w-full bg-white rounded-lg border border-slate-200 px-1 py-1 text-xs font-black text-slate-900 text-center"
              />
            </label>
            <label className="p-2 rounded-2xl bg-slate-50 border border-slate-100 text-center">
              <span className="text-[10px] text-slate-400 font-semibold block">Bedtime</span>
              <input
                type="time"
                value={sleepSchedule.bedtime || '22:30'}
                onChange={(e) => setSleepSchedule((s) => ({ ...s, bedtime: e.target.value }))}
                className="mt-1 w-full bg-white rounded-lg border border-slate-200 px-1 py-1 text-xs font-black text-slate-900 text-center"
              />
            </label>
            <label className="p-2 rounded-2xl bg-slate-50 border border-slate-100 text-center">
              <span className="text-[10px] text-slate-400 font-semibold block">Wake-Up</span>
              <input
                type="time"
                value={sleepSchedule.wakeTime || '07:00'}
                onChange={(e) => setSleepSchedule((s) => ({ ...s, wakeTime: e.target.value }))}
                className="mt-1 w-full bg-white rounded-lg border border-slate-200 px-1 py-1 text-xs font-black text-slate-900 text-center"
              />
            </label>
          </div>
        </section>

        {/* Active Medication Alarms Preview */}
        {medicationAlarms.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">Scheduled Medications</h3>
              <span className="text-[10px] font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">
                {medicationAlarms.length} Active
              </span>
            </div>
            {medicationAlarms.map((alarm, idx) => (
              <div key={`${alarm.medicationId}-${alarm.time}-${idx}`} className="bg-white rounded-2xl p-3 shadow-xs border border-slate-100 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">{alarm.label}</p>
                  <p className="text-[10px] text-slate-500 truncate">{alarm.note || 'Scheduled dose'}</p>
                </div>
                <span className="text-xs font-black text-emerald-900 bg-[#ecfccb] px-2.5 py-1 rounded-xl shrink-0">
                  {alarm.time}
                </span>
              </div>
            ))}
          </section>
        )}

        {/* Save Action Button */}
        <div className="pt-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveAlarms}
            className="w-full py-3.5 bg-[#97E432] hover:bg-limeAccent text-neutral-950 font-extrabold text-sm rounded-full shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 active:scale-98 transition"
          >
            <span className="material-symbols-outlined text-[18px]">alarm_on</span>
            <span>{saving ? 'Saving Schedule…' : 'Save Alarm & Guardian Schedules'}</span>
          </button>
        </div>
      </main>

      {/* Toast */}
      {toastText && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-full bg-slate-900 text-white text-xs font-bold shadow-xl flex items-center gap-2 z-50 max-w-[90vw]">
          <span className="material-symbols-outlined text-lime-400 text-[18px]">verified</span>
          <span className="truncate">{toastText}</span>
        </div>
      )}

      {/* Two-Way Audio Alert Modal */}
      {voiceAlertTarget && (
        <VoiceAlertModal
          isOpen={Boolean(voiceAlertTarget)}
          type={voiceAlertTarget.type || 'medicine'}
          title={voiceAlertTarget.title}
          subtitle={voiceAlertTarget.subtitle}
          onTake={() => showToast('✓ "Taken" confirmed via voice recognition!')}
          onNotTaken={() => showToast('⏰ "Not Taken" logged — reminder set for 15 minutes.')}
          onSnooze={() => showToast('⏰ "Snooze" confirmed via voice recognition!')}
          onSkip={() => showToast('Dose skipped for today.')}
          onClose={() => setVoiceAlertTarget(null)}
        />
      )}
    </div>
  );
}
